'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  createUpdater,
  createBaseState,
  normalizeReleaseNotes,
  friendlyUpdateError,
  sanitizeProgress,
} = require('../electron/updater');

class FakeUpdater extends EventEmitter {
  constructor() {
    super();
    this.checkCalls = 0;
    this.downloadCalls = 0;
    this.quitCalls = [];
    this.checkImpl = async () => ({ updateInfo: { version: '1.6.0' } });
    this.downloadImpl = null;
  }
  async checkForUpdates() {
    this.checkCalls += 1;
    return this.checkImpl();
  }
  downloadUpdate() {
    this.downloadCalls += 1;
    if (this.downloadImpl) return this.downloadImpl();
    return Promise.resolve([]);
  }
  quitAndInstall(...args) {
    this.quitCalls.push(args);
  }
  setFeedURL(opts) {
    this.feedUrl = opts;
  }
}

function make(opts = {}) {
  const sent = [];
  const fake = opts.autoUpdater || new FakeUpdater();
  const updater = createUpdater({
    app: { getVersion: () => '1.5.0', isPackaged: opts.isPackaged !== undefined ? opts.isPackaged : true },
    env: opts.env || {},
    autoUpdater: fake,
    send: (channel, payload) => sent.push({ channel, payload }),
  });
  return { updater, fake, sent };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

test('normalizeReleaseNotes 支持数组和 HTML 并限制长度', () => {
  assert.equal(
    normalizeReleaseNotes('<ul><li>新增自动更新</li><li>修复 <b>问题</b></li></ul>'),
    '• 新增自动更新\n• 修复 问题',
  );
  assert.equal(
    normalizeReleaseNotes([{ version: '1.6.0', note: '<p>第一条</p><p>第二条</p>' }, { note: '补充' }]),
    '第一条\n第二条\n补充',
  );
  assert.equal(normalizeReleaseNotes(''), '');
  assert.equal(normalizeReleaseNotes(null), '');
  const long = normalizeReleaseNotes('a'.repeat(1500));
  assert.equal(long.length, 1201);
  assert.ok(long.endsWith('…'));
  assert.equal(normalizeReleaseNotes('&lt;标签&gt; &amp; &quot;引号&quot;'), '<标签> & "引号"');
});

test('friendlyUpdateError 把常见网络 / 404 / 校验错误转为中文', () => {
  assert.match(friendlyUpdateError(new Error('net::ERR_INTERNET_DISCONNECTED')), /网络不可用/);
  assert.match(friendlyUpdateError(new Error('getaddrinfo ENOTFOUND github.com')), /网络不可用/);
  assert.match(friendlyUpdateError(new Error('Cannot find latest.yml in the latest release artifacts: HttpError: 404')), /暂时没有可用的发布版本/);
  assert.match(friendlyUpdateError(new Error('sha512 checksum mismatch')), /校验失败/);
  assert.match(friendlyUpdateError(new Error('boom')), /更新失败：boom/);
  assert.equal(friendlyUpdateError(''), '检查更新失败，请稍后重试');
});

test('sanitizeProgress 清理异常数值并夹紧百分比', () => {
  assert.deepEqual(sanitizeProgress({ percent: 142.6, transferred: 100.4, total: -5, bytesPerSecond: 'x' }), {
    percent: 100,
    transferred: 100,
    total: 0,
    bytesPerSecond: 0,
  });
  assert.deepEqual(sanitizeProgress(null), { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 });
});

test('开发模式、冒烟模式与未打包环境不启用更新', async () => {
  const dev = make({ isPackaged: false, env: {} });
  assert.equal(dev.updater.snapshot().supported, false);
  assert.equal(dev.updater.snapshot().reason, 'dev');
  await dev.updater.check({ manual: true });
  assert.equal(dev.fake.checkCalls, 0);
  assert.equal(dev.updater.snapshot().status, 'idle');

  const smoke = make({ isPackaged: true, env: { STUDIO_SMOKE: '1' } });
  assert.equal(smoke.updater.snapshot().supported, false);
  assert.equal(smoke.updater.snapshot().reason, 'smoke');

  const custom = make({ isPackaged: true, env: { STUDIO_UPDATE_URL: 'http://127.0.0.1:18080' } });
  assert.equal(custom.updater.snapshot().supported, true);
  assert.deepEqual(custom.fake.feedUrl, { provider: 'generic', url: 'http://127.0.0.1:18080' });
  assert.equal(custom.fake.autoDownload, false);
  assert.equal(custom.fake.autoInstallOnAppQuit, true);
  assert.equal(custom.fake.allowPrerelease, false);
});

test('检查更新 → 发现新版本 → 下载进度 → 下载完成 → 重启安装 完整状态流', async () => {
  const { updater, fake, sent } = make({});
  assert.equal(updater.snapshot().supported, true);

  let resolveCheck;
  fake.checkImpl = () =>
    new Promise((resolve) => {
      resolveCheck = resolve;
    });
  const checking = updater.check({ manual: true });
  assert.equal(updater.snapshot().status, 'checking');
  assert.equal(updater.snapshot().manual, true);
  assert.equal(updater.snapshot().canCheck, false);
  fake.emit('update-available', {
    version: '1.6.0',
    releaseName: 'v1.6.0',
    releaseNotes: '<ul><li>新增应用内自动更新</li></ul>',
    releaseDate: '2027-01-01T00:00:00.000Z',
  });
  resolveCheck({ updateInfo: { version: '1.6.0' } });
  await checking;

  let st = updater.snapshot();
  assert.equal(st.status, 'available');
  assert.equal(st.availableVersion, '1.6.0');
  assert.equal(st.releaseName, 'v1.6.0');
  assert.equal(st.releaseNotes, '• 新增应用内自动更新');
  assert.equal(st.canDownload, true);
  assert.equal(st.canCheck, false);

  fake.downloadImpl = () =>
    new Promise((resolve) => {
      fake.resolveDownload = resolve;
    });
  await updater.download();
  assert.equal(fake.downloadCalls, 1);
  assert.equal(updater.snapshot().status, 'downloading');

  fake.emit('download-progress', { percent: 42.4, transferred: 1000, total: 2400, bytesPerSecond: 500000 });
  st = updater.snapshot();
  assert.equal(st.status, 'downloading');
  assert.equal(st.progress.percent, 42);
  assert.equal(st.progress.bytesPerSecond, 500000);

  // 下载中重复调用不会重复触发 downloadUpdate
  await updater.download();
  assert.equal(fake.downloadCalls, 1);

  fake.emit('update-downloaded', { version: '1.6.0' });
  fake.resolveDownload([]);
  await flush();
  st = updater.snapshot();
  assert.equal(st.status, 'downloaded');
  assert.equal(st.progress.percent, 100);
  assert.equal(st.canInstall, true);

  await updater.install();
  assert.equal(updater.snapshot().status, 'installing');
  await new Promise((r) => setTimeout(r, 320));
  assert.deepEqual(fake.quitCalls, [[true, true]]);
  assert.ok(sent.some((e) => e.channel === 'update:status' && e.payload.status === 'downloaded'));
});

test('无可用更新时状态为 not-available，重复检查不会并发', async () => {
  const { updater, fake } = make({});
  let release;
  fake.checkImpl = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const first = updater.check({ manual: false });
  const second = updater.check({ manual: true });
  assert.equal(fake.checkCalls, 1);
  assert.equal(updater.snapshot().manual, true);
  fake.emit('update-not-available', { version: '1.5.0' });
  release({ updateInfo: { version: '1.5.0' } });
  await Promise.all([first, second]);
  const st = updater.snapshot();
  assert.equal(st.status, 'not-available');
  assert.equal(st.availableVersion, '');
  assert.equal(st.error, '');
  assert.equal(st.canCheck, true);
});

test('检查与下载失败会转为中文错误并支持重试下载', async () => {
  const { updater, fake } = make({});
  fake.checkImpl = async () => {
    throw new Error('net::ERR_INTERNET_DISCONNECTED');
  };
  await updater.check({ manual: true });
  let st = updater.snapshot();
  assert.equal(st.status, 'error');
  assert.equal(st.manual, true);
  assert.match(st.error, /网络不可用/);
  assert.equal(st.canCheck, true);

  // 重新检查成功并进入 available
  fake.checkImpl = async () => {
    fake.emit('update-available', { version: '1.6.0' });
    return { updateInfo: { version: '1.6.0' } };
  };
  await updater.check({ manual: true });
  st = updater.snapshot();
  assert.equal(st.status, 'available');
  assert.equal(st.availableVersion, '1.6.0');

  // 下载失败：保留 availableVersion 以支持重试
  fake.downloadImpl = async () => {
    throw new Error('ECONNRESET socket hang up');
  };
  await updater.download();
  await flush();
  st = updater.snapshot();
  assert.equal(st.status, 'error');
  assert.equal(st.availableVersion, '1.6.0');
  assert.match(st.error, /网络不可用/);

  fake.downloadImpl = () => new Promise((resolve) => { fake.resolveDownload = resolve; });
  await updater.download();
  assert.equal(fake.downloadCalls, 2);
  assert.equal(updater.snapshot().status, 'downloading');
});

test('冒烟测试的模拟更新模式（available）驱动完整下载与安装状态', async () => {
  const { updater, sent } = make({
    isPackaged: false,
    env: { STUDIO_SMOKE: '1', STUDIO_UPDATE_MOCK: 'available' },
  });
  let st = updater.snapshot();
  assert.equal(st.supported, true);
  assert.equal(st.reason, 'mock');
  assert.equal(st.status, 'available');
  assert.equal(st.availableVersion, '9.9.9');
  assert.equal(st.canDownload, true);

  await updater.download();
  assert.equal(updater.snapshot().status, 'downloading');
  await new Promise((resolve) => {
    const timer = setInterval(() => {
      if (updater.snapshot().status === 'downloaded') {
        clearInterval(timer);
        resolve();
      }
    }, 40);
  });
  st = updater.snapshot();
  assert.equal(st.status, 'downloaded');
  assert.equal(st.progress.percent, 100);
  assert.ok(sent.some((e) => e.payload.status === 'downloading' && e.payload.progress.percent > 0));

  await updater.install();
  assert.equal(updater.snapshot().status, 'installing');
  updater.dispose();
});

test('每次启动自动检查版本：startup 标记随状态推送，not-available 时可供渲染层提醒', async () => {
  const { updater, fake, sent } = make({});
  fake.checkImpl = async () => {
    fake.emit('update-not-available', { version: '1.5.0' });
    return { updateInfo: { version: '1.5.0' } };
  };
  updater.start({ delayMs: 5, intervalMs: 0 });
  await new Promise((r) => setTimeout(r, 40));
  const st = updater.snapshot();
  assert.equal(fake.checkCalls, 1);
  assert.equal(st.status, 'not-available');
  assert.equal(st.startup, true);
  assert.equal(st.manual, false);
  assert.ok(st.lastCheckedAt > 0);
  assert.ok(sent.some((e) => e.channel === 'update:status' && e.payload.status === 'checking' && e.payload.startup === true));
  assert.ok(sent.some((e) => e.channel === 'update:status' && e.payload.status === 'not-available' && e.payload.startup === true));
  updater.dispose();
});

test('周期/手动检查不标记 startup；冒烟模拟 not-available 也走启动自检状态流', async () => {
  const { updater, fake } = make({});
  fake.checkImpl = async () => {
    fake.emit('update-not-available', { version: '1.5.0' });
    return { updateInfo: { version: '1.5.0' } };
  };
  await updater.check({ manual: false });
  assert.equal(updater.snapshot().startup, false);
  await updater.check({ manual: true });
  assert.equal(updater.snapshot().startup, false);
  updater.dispose();

  const mock = make({ isPackaged: false, env: { STUDIO_SMOKE: '1', STUDIO_UPDATE_MOCK: 'not-available' } });
  mock.updater.start({ delayMs: 5, intervalMs: 0 });
  await new Promise((r) => setTimeout(r, 320));
  const st = mock.updater.snapshot();
  assert.equal(st.status, 'not-available');
  assert.equal(st.startup, true);
  assert.equal(st.manual, false);
  mock.updater.dispose();

  const mockAvail = make({ isPackaged: false, env: { STUDIO_SMOKE: '1', STUDIO_UPDATE_MOCK: 'startup-available' } });
  assert.equal(mockAvail.updater.snapshot().status, 'idle');
  mockAvail.updater.start({ delayMs: 5, intervalMs: 0 });
  await new Promise((r) => setTimeout(r, 320));
  const st2 = mockAvail.updater.snapshot();
  assert.equal(st2.status, 'available');
  assert.equal(st2.startup, true);
  assert.equal(st2.manual, false);
  assert.equal(st2.availableVersion, '9.9.9');
  mockAvail.updater.dispose();
});

test('createBaseState 返回独立的进度对象', () => {
  const a = createBaseState('1.5.0');
  const b = createBaseState('1.5.0');
  a.progress.percent = 50;
  assert.equal(b.progress.percent, 0);
  assert.equal(a.currentVersion, '1.5.0');
  assert.equal(a.status, 'idle');
});
