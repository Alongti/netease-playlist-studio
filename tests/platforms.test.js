'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const platforms = require('../electron/platforms');
const adapterRegistry = require('../electron/platform-adapters');
const lyrics = require('../electron/lyrics');
const localLibrary = require('../electron/local-library');
const { Store } = require('../electron/store');
const netease = require('../electron/netease');
const account = require('../electron/account');

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/* ---------------- 平台元数据与主题 ---------------- */

test('平台列表覆盖网易云 / 本地 / QQ 音乐 / 酷狗 / 酷我 / 汽水，匿名适配器平台与内置平台一致', () => {
  const list = platforms.listPlatforms();
  const ids = list.map((p) => p.id);
  for (const id of ['netease', 'local', 'qq', 'kugou', 'kuwo', 'soda']) assert.ok(ids.includes(id), id);
  const byId = Object.fromEntries(list.map((p) => [p.id, p]));
  assert.equal(byId.netease.status, 'ready');
  assert.equal(byId.netease.loginMode, 'qr');
  assert.equal(byId.local.status, 'ready');
  assert.equal(byId.local.loginMode, 'none');

  // QQ / 酷狗 / 酷我 / 汽水：均已接入适配器，并支持登录（QQ 扫码 / 各平台导入官方 Cookie）
  const partial = ['qq', 'kugou', 'kuwo', 'soda'];
  const loginModes = { qq: 'qr', kugou: 'cookie', kuwo: 'cookie', soda: 'cookie' };
  for (const id of partial) {
    assert.equal(byId[id].status, 'ready');
    assert.equal(byId[id].loginMode, loginModes[id]);
    assert.equal(byId[id].capabilities.login, true);
    assert.equal(byId[id].adapter, true);
    assert.ok(byId[id].loginLabel.length > 0);
    assert.ok(Array.isArray(byId[id].loginMethods) && byId[id].loginMethods.length > 0);
    assert.ok(byId[id].color.startsWith('#'));
    assert.ok(byId[id].features.length > 0);
    assert.ok(byId[id].note.length > 0);
  }
  assert.deepEqual(byId.qq.loginMethods, ['qr', 'cookie']);
  assert.deepEqual(byId.kugou.loginMethods, ['cookie']);
  assert.equal(byId.soda.capabilities.search, true);
  assert.equal(byId.soda.capabilities.songUrl, true);
  assert.equal(byId.soda.capabilities.lyric, true);
  assert.equal(byId.soda.capabilities.login, true);
  assert.equal(byId.soda.capabilities.playlist, false);
  // 汽水音乐特殊性告知：完整使用需登录官方账号；当前支持导入官方 Cookie 保存账号态（仅本机），不支持扫码登录
  assert.match(byId.soda.note, /完整使用需登录官方账号/);
  assert.match(byId.soda.note, /导入汽水官方 Cookie/);
  assert.match(byId.soda.note, /不绕过签名/);
  assert.match(byId.soda.notice, /因汽水音乐平台特殊性/);
  assert.match(byId.soda.notice, /不支持汽水扫码登录/);
  assert.match(byId.soda.notice, /导入官方 Cookie 保存账号态/);
  assert.match(byId.soda.notice, /会员曲目仅能播放官方试听片段/);
  assert.ok(byId.soda.features.some((f) => f.includes('导入官方 Cookie')));
  assert.ok(byId.qq.features.some((f) => f.includes('QQ 扫码登录')));
  assert.ok(byId.kugou.features.some((f) => f.includes('Cookie')));
  assert.ok(byId.kuwo.features.some((f) => f.includes('Cookie')));
  assert.equal(byId.local.loginMode, 'none');
  assert.equal(byId.local.capabilities.login, false);

  // 元数据能力矩阵与适配器注册表一致（含已登录扩展能力）
  for (const p of list) {
    assert.deepEqual(p.capabilities, adapterRegistry.platformCapabilities(p.id));
    assert.deepEqual(p.capabilitiesLoggedIn || {}, adapterRegistry.LOGIN_CAPABILITIES[p.id] || {});
  }
  assert.deepEqual(adapterRegistry.platformCapabilities('qq', { loggedIn: true }).songUrl, true);
  assert.deepEqual(adapterRegistry.platformCapabilities('kugou', { loggedIn: true }).songUrl, true);
  assert.equal(adapterRegistry.platformCapabilities('qq').songUrl, false);

  // 每个平台颜色互不相同
  assert.equal(new Set(list.map((p) => p.color)).size, list.length);
  // 返回的是拷贝，不会改到常量
  const copy = platforms.listPlatforms();
  copy[0].gradient[0] = '#000000';
  copy[2].capabilities.search = false;
  assert.notEqual(platforms.listPlatforms()[0].gradient[0], '#000000');
  assert.equal(platforms.listPlatforms()[2].capabilities.search, true);
});

test('normalizePlatformId / isPlatformId / getPlatform 处理非法输入', () => {
  assert.equal(platforms.normalizePlatformId('qq'), 'qq');
  assert.equal(platforms.normalizePlatformId('unknown'), 'netease');
  assert.equal(platforms.normalizePlatformId(''), 'netease');
  assert.equal(platforms.isPlatformId('soda'), true);
  assert.equal(platforms.isPlatformId('constructor'), false);
  assert.equal(platforms.getPlatform('local').name, '本地音乐');
  assert.equal(platforms.getPlatform('nope'), null);
});

test('normalizeTheme 校验模式 / 统一平台 / 自定义颜色', () => {
  assert.deepEqual(platforms.normalizeTheme(null), { mode: 'platform', unified: 'netease', custom: { brand: '#e0352b', accent: '#4f6ef7' } });
  assert.deepEqual(platforms.normalizeTheme({ mode: 'unified', unified: 'qq' }), { mode: 'unified', unified: 'qq', custom: { brand: '#e0352b', accent: '#4f6ef7' } });
  assert.equal(platforms.normalizeTheme({ mode: 'bogus' }).mode, 'platform');
  assert.equal(platforms.normalizeTheme({ unified: 'bogus' }).unified, 'netease');
  const custom = platforms.normalizeTheme({ mode: 'custom', custom: { brand: '#12AB34', accent: 'red; background:url(x)' } });
  assert.equal(custom.mode, 'custom');
  assert.equal(custom.custom.brand, '#12ab34');
  assert.equal(custom.custom.accent, '#4f6ef7');
  assert.equal(platforms.resolveThemePlatform({ mode: 'platform' }, 'kugou'), 'kugou');
  assert.equal(platforms.resolveThemePlatform({ mode: 'unified', unified: 'soda' }, 'kugou'), 'soda');
  assert.equal(platforms.resolveThemePlatform({ mode: 'custom' }, 'kugou'), 'custom');
  assert.equal(platforms.resolveThemePlatform({ mode: 'platform' }, 'unknown'), 'netease');
});

/* ---------------- 歌词解析 ---------------- */

test('parseLrc 解析多时间标签、毫秒、元数据与 offset', () => {
  const raw = [
    '[ti:晴天]',
    '[ar:周杰伦]',
    '[offset:500]',
    '[00:00.00]故事的小黄花',
    '[00:12.50][01:20.25]从出生那年就飘着',
    '[00:20.123]童年的荡秋千',
    '',
    '没有时间标签的行会被忽略',
  ].join('\r\n');
  const { meta, lines } = lyrics.parseLrc(raw);
  assert.equal(meta.ti, '晴天');
  assert.equal(meta.ar, '周杰伦');
  assert.equal(lines.length, 4);
  assert.deepEqual(lines[0], { time: 0, text: '故事的小黄花' });
  assert.deepEqual(lines[1], { time: 12000, text: '从出生那年就飘着' });
  assert.deepEqual(lines[2], { time: 19623, text: '童年的荡秋千' });
  assert.deepEqual(lines[3], { time: 79750, text: '从出生那年就飘着' });
});

test('buildLyricBundle 合并原文与翻译，无歌词时返回空行', () => {
  const bundle = lyrics.buildLyricBundle({
    raw: '[00:01.00]Hello\n[00:03.50]World',
    translated: '[00:01.00]你好\n[00:03.50]世界',
  });
  assert.equal(bundle.synced, true);
  assert.equal(bundle.lines.length, 2);
  assert.equal(bundle.translatedLines.length, 2);
  assert.deepEqual(bundle.translatedLines[1], { time: 3500, text: '世界' });
  const empty = lyrics.buildLyricBundle({});
  assert.equal(empty.synced, false);
  assert.deepEqual(empty.lines, []);
  assert.equal(lyrics.parseLrc(null).lines.length, 0);
});

/* ---------------- 本地曲库：标签解析 ---------------- */

function synchsafe(n) {
  return Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
}
function id3Frame(id, data, ver = 3) {
  const head = Buffer.alloc(10);
  head.write(id, 0, 'latin1');
  if (ver === 4) synchsafe(data.length).copy(head, 4);
  else head.writeUInt32BE(data.length, 4);
  return Buffer.concat([head, data]);
}
function id3TextFrame(id, text, ver = 3) {
  return id3Frame(id, Buffer.concat([Buffer.from([3]), Buffer.from(text, 'utf8')]), ver);
}
function buildId3v23({ title, artist, album, cover }) {
  const frames = [];
  if (title) frames.push(id3TextFrame('TIT2', title));
  if (artist) frames.push(id3TextFrame('TPE1', artist));
  if (album) frames.push(id3TextFrame('TALB', album));
  if (cover) {
    const apic = Buffer.concat([
      Buffer.from([0]), // latin1
      Buffer.from('image/png\0', 'latin1'),
      Buffer.from([3]), // front cover
      Buffer.from([0]), // 空描述
      cover,
    ]);
    frames.push(id3Frame('APIC', apic));
  }
  const body = Buffer.concat(frames);
  return Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([3, 0, 0]), synchsafe(body.length), body]);
}

test('parseFileName 从文件名推断歌手与歌名', () => {
  assert.deepEqual(localLibrary.parseFileName('D:/music/周杰伦 - 晴天.mp3'), { artist: '周杰伦', title: '晴天' });
  assert.deepEqual(localLibrary.parseFileName('C:\\music\\01. 夜曲.flac'), { artist: '', title: '夜曲' });
  assert.deepEqual(localLibrary.parseFileName('/tmp/纯音乐.wav'), { artist: '', title: '纯音乐' });
});

test('parseId3v2 读取标题 / 歌手 / 专辑 / 内嵌封面', () => {
  const cover = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  const tag = buildId3v23({ title: '晴天', artist: '周杰伦', album: '叶惠美', cover });
  const info = localLibrary.parseId3v2(Buffer.concat([tag, Buffer.alloc(64)]));
  assert.equal(info.title, '晴天');
  assert.equal(info.artist, '周杰伦');
  assert.equal(info.album, '叶惠美');
  assert.equal(info.cover.mime, 'image/png');
  assert.deepEqual(info.cover.data, cover);
  assert.deepEqual(localLibrary.parseId3v2(Buffer.from('not id3')), { title: '', artist: '', album: '', year: '', cover: null });
});

test('parseId3v1 解析末尾 128 字节标签', () => {
  const tail = Buffer.alloc(128, 0);
  tail.write('TAG', 0, 'latin1');
  tail.write('Night Song', 3, 'latin1');
  tail.write('Tester', 33, 'latin1');
  tail.write('Album X', 63, 'latin1');
  tail.write('2024', 93, 'latin1');
  const info = localLibrary.parseId3v1(tail);
  assert.equal(info.title, 'Night Song');
  assert.equal(info.artist, 'Tester');
  assert.equal(info.album, 'Album X');
  assert.equal(info.year, '2024');
});

test('parseFlac 解析 VORBIS_COMMENT 与 PICTURE', () => {
  const vendor = Buffer.from('test', 'utf8');
  const comments = ['TITLE=海阔天空', 'ARTIST=Beyond', 'ALBUM=乐与怒', 'DATE=1993-05-01'].map((s) => {
    const b = Buffer.from(s, 'utf8');
    const len = Buffer.alloc(4);
    len.writeUInt32LE(b.length, 0);
    return Buffer.concat([len, b]);
  });
  const count = Buffer.alloc(4);
  count.writeUInt32LE(comments.length, 0);
  const vlen = Buffer.alloc(4);
  vlen.writeUInt32LE(vendor.length, 0);
  const vc = Buffer.concat([vlen, vendor, count, ...comments]);

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 9]);
  const picParts = [];
  const be = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n, 0); return b; };
  picParts.push(be(3), be(9), Buffer.from('image/png', 'latin1'), be(0), be(1), be(1), be(24), be(0), be(png.length), png);
  const pic = Buffer.concat(picParts);

  const block = (type, data, last) => {
    const head = Buffer.from([(last ? 0x80 : 0) | type, (data.length >> 16) & 0xff, (data.length >> 8) & 0xff, data.length & 0xff]);
    return Buffer.concat([head, data]);
  };
  const buf = Buffer.concat([Buffer.from('fLaC', 'latin1'), block(4, vc, false), block(6, pic, true)]);
  const info = localLibrary.parseFlac(buf);
  assert.equal(info.title, '海阔天空');
  assert.equal(info.artist, 'Beyond');
  assert.equal(info.album, '乐与怒');
  assert.equal(info.year, '1993');
  assert.equal(info.cover.mime, 'image/png');
  assert.deepEqual(info.cover.data, png);
});

test('scanFolders 扫描音频、写封面缓存并识别同名 .lrc', async () => {
  const dir = tmpDir('studio-local-');
  const music = path.join(dir, 'music');
  const covers = path.join(dir, 'covers');
  fs.mkdirSync(music, { recursive: true });
  const cover = Buffer.from([0x89, 0x50, 0x4e, 0x47, 7, 7, 7]);
  fs.writeFileSync(path.join(music, '周杰伦 - 晴天.mp3'), Buffer.concat([buildId3v23({ title: '晴天', artist: '周杰伦', album: '叶惠美', cover }), Buffer.alloc(256)]));
  fs.writeFileSync(path.join(music, '周杰伦 - 晴天.lrc'), '[00:00.00]故事的小黄花');
  fs.writeFileSync(path.join(music, 'notes.txt'), 'ignore me');

  const progress = [];
  const tracks = localLibrary.scanFolders([music], { coverDir: covers, onProgress: (p) => progress.push(p) });
  assert.equal(tracks.length, 1);
  const t = tracks[0];
  assert.equal(t.platform, 'local');
  assert.equal(t.title, '晴天');
  assert.equal(t.artist, '周杰伦');
  assert.equal(t.album, '叶惠美');
  assert.equal(t.hasLyrics, true);
  assert.equal(t.coverExt, '.png');
  assert.ok(fs.existsSync(path.join(covers, t.id + '.png')));
  assert.equal(localLibrary.readLyrics(t.path), '[00:00.00]故事的小黄花');
  assert.ok(progress.length >= 1 && progress[progress.length - 1].done === 1);
  assert.equal(localLibrary.listAudioFiles(music).length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

/* ---------------- Store：多平台会话 / 主题 / 本地曲库 ---------------- */

test('Store 旧配置（顶层 cookie/profile）自动迁移为网易云平台会话', () => {
  const dir = tmpDir('studio-store-');
  fs.writeFileSync(path.join(dir, 'studio-config.json'), JSON.stringify({
    cookie: 'MUSIC_U=abc; __csrf=csrf1',
    profile: { uid: 1, nickname: '老用户' },
    distill: { threshold: 5, length: 30 },
  }));
  const store = new Store(dir);
  assert.equal(store.loggedIn, true);
  assert.equal(store.profile.nickname, '老用户');
  assert.equal(store.platforms.active, 'netease');
  assert.equal(store.platforms.sessions.netease.cookie, 'MUSIC_U=abc; __csrf=csrf1');
  assert.equal(store.distill.threshold, 5);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Store 多平台会话相互独立，退出网易云不影响其它平台', () => {
  const dir = tmpDir('studio-store-');
  const store = new Store(dir);
  store.setSession('MUSIC_U=ne; __csrf=c', { uid: 10, nickname: 'N' });
  store.setPlatformSession('qq', { cookie: 'qq_session=1', profile: { nickname: 'QQ用户' } });
  store.setActivePlatform('qq');
  assert.equal(store.platforms.active, 'qq');
  assert.equal(store.getPlatformSession('qq').cookie, 'qq_session=1');
  assert.equal(store.getPlatformSession('netease').profile.nickname, 'N');

  store.clearSession();
  assert.equal(store.loggedIn, false);
  assert.equal(store.getPlatformSession('netease'), null);
  assert.equal(store.getPlatformSession('qq').profile.nickname, 'QQ用户');

  // 本地与网易云不能通过 setPlatformSession 写入
  store.setPlatformSession('local', { cookie: 'x' });
  assert.equal(store.getPlatformSession('local'), null);

  const reloaded = new Store(dir);
  assert.equal(reloaded.platforms.active, 'qq');
  assert.equal(reloaded.getPlatformSession('qq').cookie, 'qq_session=1');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Store 保存主题与本地曲库并容错异常数据', () => {
  const dir = tmpDir('studio-store-');
  const store = new Store(dir);
  store.setTheme({ mode: 'custom', custom: { brand: '#123456', accent: '#abcdef' } });
  assert.deepEqual(store.theme.custom, { brand: '#123456', accent: '#abcdef' });
  store.setTheme({ mode: 'unified', unified: 'kugou' });
  assert.equal(store.theme.unified, 'kugou');
  store.setTheme({ mode: 'custom', custom: { brand: 'javascript:alert(1)' } });
  assert.equal(store.theme.custom.brand, '#e0352b');

  const local = store.setLocal({
    folders: ['D:/Music', 'D:/Music', '', 123],
    tracks: [
      { id: 'abc', path: 'D:/Music/a.mp3', title: 'A', artist: 'B', extra: 'drop' },
      { id: 'bad' },
      null,
    ],
  });
  assert.deepEqual(local.folders, ['D:/Music']);
  assert.equal(local.tracks.length, 1);
  assert.equal(local.tracks[0].id, 'abc');
  assert.equal(local.tracks[0].platform, 'local');

  const reloaded = new Store(dir);
  assert.equal(reloaded.theme.mode, 'custom');
  assert.equal(reloaded.local.tracks[0].title, 'A');
  fs.rmSync(dir, { recursive: true, force: true });
});

/* ---------------- 音质档位 / 预留账号接口 ---------------- */

test('网易云音质档位包含标准 / 较高 / 极高 / 无损并容错非法值', () => {
  assert.deepEqual(Object.keys(netease.QUALITY_LEVELS), ['standard', 'higher', 'exhigh', 'lossless']);
  assert.equal(netease.QUALITY_LEVELS.standard.br, 128000);
  assert.equal(netease.QUALITY_LEVELS.lossless.level, 'lossless');
  assert.equal(netease.normalizeQuality('exhigh'), 'exhigh');
  assert.equal(netease.normalizeQuality('ultra'), 'standard');
  assert.equal(netease.normalizeQuality(undefined), 'standard');
});

test('自有账号体系处于预留状态，提供稳定接口描述', () => {
  const st = account.accountState();
  assert.equal(st.supported, false);
  assert.equal(st.reason, 'reserved');
  assert.equal(st.loggedIn, false);
  assert.ok(st.reserved.endpoints.includes('account:register'));
  assert.ok(st.reserved.syncFields.includes('platforms.sessions'));
  const err = account.accountUnsupported('注册');
  assert.equal(err.code, 501);
  assert.match(err.message, /尚未开放/);
});
