'use strict';

/**
 * 应用内自动更新控制器（electron-updater + GitHub Releases）。
 *
 * - 仅安装版（app.isPackaged）启用；开发模式、冒烟测试模式直接返回不支持状态。
 * - 更新源由 electron-builder 的 publish 配置写入 resources/app-update.yml；
 *   本地端到端测试可用 STUDIO_UPDATE_URL 临时覆盖更新源（仅测试用）。
 * - 下载与安装都由用户点击触发：不静默下载、不强制重启；下载完成后退出应用会自动安装。
 */

const RELEASE_NOTES_LIMIT = 1200;

function createBaseState(version) {
  return {
    supported: false,
    reason: '',
    currentVersion: String(version || ''),
    status: 'idle',
    manual: false,
    startup: false,
    availableVersion: '',
    releaseName: '',
    releaseNotes: '',
    releaseDate: '',
    progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 },
    error: '',
    lastCheckedAt: 0,
  };
}

/** 把 releaseNotes（字符串或 [{version, note}]）整理成纯净文本，渲染层仍会做 HTML 转义 */
function normalizeNoteText(raw) {
  let text = '';
  if (typeof raw === 'string') text = raw;
  else if (raw && typeof raw === 'object' && typeof raw.note === 'string') text = raw.note;
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/(p|li|div|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeReleaseNotes(notes) {
  let text = '';
  if (Array.isArray(notes)) {
    text = notes.map(normalizeNoteText).filter(Boolean).join('\n');
  } else {
    text = normalizeNoteText(notes);
  }
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  if (text.length > RELEASE_NOTES_LIMIT) text = text.slice(0, RELEASE_NOTES_LIMIT).trimEnd() + '…';
  return text;
}

/** 把更新过程的底层异常转换成用户能读懂的中文提示 */
function friendlyUpdateError(err) {
  const raw = String((err && err.message) || err || '').trim();
  if (!raw) return '检查更新失败，请稍后重试';
  if (/Cannot find latest|latest\.ya?ml|404|not found/i.test(raw)) {
    return '暂时没有可用的发布版本（最新版本可能尚未上传更新清单）';
  }
  if (/sha512|checksum|sha256/i.test(raw)) return '更新包校验失败，请稍后重试';
  if (/ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ESOCKETTIMEDOUT|net::ERR|network|socket hang up|timeout/i.test(raw)) {
    return '网络不可用或连接超时，请检查网络后重试';
  }
  return '更新失败：' + raw.slice(0, 140);
}

function sanitizeProgress(p) {
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);
  const percent = Math.max(0, Math.min(100, num(p && p.percent)));
  return {
    percent,
    transferred: num(p && p.transferred),
    total: num(p && p.total),
    bytesPerSecond: num(p && p.bytesPerSecond),
  };
}

/**
 * @param {object} opts
 * @param {object} opts.app Electron app（测试可传 { getVersion, isPackaged }）
 * @param {(channel: string, payload: any) => void} opts.send 向渲染层推送状态
 * @param {object} [opts.env] 环境变量（默认 process.env）
 * @param {object} [opts.autoUpdater] 注入的 electron-updater 实例（测试用）
 * @param {(msg: string) => void} [opts.log]
 */
function createUpdater({ app, send, env = process.env, autoUpdater = null, log = () => {} } = {}) {
  const mockMode = env && env.STUDIO_SMOKE && env.STUDIO_UPDATE_MOCK ? String(env.STUDIO_UPDATE_MOCK) : '';
  const isSmoke = Boolean(env && env.STUDIO_SMOKE);
  const updateUrl = env && env.STUDIO_UPDATE_URL ? String(env.STUDIO_UPDATE_URL) : '';
  const isPackaged = Boolean(app && app.isPackaged);
  const supported = mockMode ? true : Boolean(isPackaged && (!isSmoke || updateUrl));
  const reason = mockMode ? 'mock' : !isPackaged ? 'dev' : isSmoke && !updateUrl ? 'smoke' : '';

  let state = createBaseState(app && typeof app.getVersion === 'function' ? app.getVersion() : '0.0.0');
  state.supported = supported;
  state.reason = reason;

  let updater = autoUpdater;
  let disposed = false;
  let checkPromise = null;
  let downloadPromise = null;
  let mockTimer = null;
  let autoTimer = null;
  let autoInterval = null;

  function snapshot() {
    const canCheck = supported && !checkPromise && ['idle', 'not-available', 'error'].includes(state.status);
    return {
      ...state,
      progress: { ...state.progress },
      canCheck,
      canDownload: supported && state.status === 'available',
      canInstall: supported && state.status === 'downloaded',
    };
  }

  function emit() {
    try {
      send('update:status', snapshot());
    } catch (e) {
      log('[updater] 推送状态失败: ' + (e && e.message ? e.message : e));
    }
  }

  function patch(p) {
    state = { ...state, ...p };
    emit();
  }

  function handleError(err, manual) {
    const isManual = manual === undefined ? Boolean(state.manual) : Boolean(manual);
    const msg = friendlyUpdateError(err);
    log('[updater] ' + String((err && err.message) || err || msg));
    patch({ status: 'error', manual: isManual, error: msg, lastCheckedAt: Date.now() });
  }

  function bindUpdaterEvents(instance) {
    instance.autoDownload = false;
    instance.autoInstallOnAppQuit = true;
    instance.allowPrerelease = false;
    if (updateUrl) {
      try { instance.setFeedURL({ provider: 'generic', url: updateUrl }); } catch (e) { log('[updater] 覆盖更新源失败: ' + e.message); }
    }
    instance.on('checking-for-update', () => {
      if (state.status !== 'checking') patch({ status: 'checking', error: '', lastCheckedAt: 0 });
    });
    instance.on('update-available', (info) => {
      patch({
        status: 'available',
        manual: Boolean(state.manual),
        availableVersion: info && info.version ? String(info.version) : '',
        releaseName: info && info.releaseName ? String(info.releaseName) : '',
        releaseNotes: normalizeReleaseNotes(info && info.releaseNotes),
        releaseDate: info && info.releaseDate ? String(info.releaseDate) : '',
        error: '',
        lastCheckedAt: Date.now(),
        progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 },
      });
    });
    instance.on('update-not-available', () => {
      patch({
        status: 'not-available',
        manual: Boolean(state.manual),
        availableVersion: '',
        releaseName: '',
        releaseNotes: '',
        releaseDate: '',
        error: '',
        lastCheckedAt: Date.now(),
        progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 },
      });
    });
    instance.on('download-progress', (p) => {
      if (state.status === 'downloading' || state.status === 'available' || state.status === 'error') {
        patch({ status: 'downloading', manual: true, error: '', progress: sanitizeProgress(p) });
      }
    });
    instance.on('update-downloaded', (info) => {
      patch({
        status: 'downloaded',
        manual: true,
        availableVersion: info && info.version ? String(info.version) : state.availableVersion,
        releaseName: info && info.releaseName ? String(info.releaseName) : state.releaseName,
        releaseNotes: normalizeReleaseNotes(info && info.releaseNotes) || state.releaseNotes,
        error: '',
        progress: { ...state.progress, percent: 100 },
      });
    });
    instance.on('error', (err) => {
      handleError(err, state.manual);
    });
  }

  function init() {
    if (!supported) return;
    if (mockMode) {
      if (mockMode === 'available') {
        state = {
          ...state,
          status: 'available',
          manual: true,
          availableVersion: '9.9.9',
          releaseName: '自动更新测试版',
          releaseNotes: '• 新增应用内自动更新\n• 优化更新检查与下载提示\n• 修复若干已知问题',
          releaseDate: new Date().toISOString(),
          lastCheckedAt: Date.now(),
        };
      } else if (mockMode === 'downloaded') {
        state = {
          ...state,
          status: 'downloaded',
          manual: true,
          availableVersion: '9.9.9',
          releaseName: '自动更新测试版',
          releaseNotes: '• 新增应用内自动更新',
          progress: { percent: 100, transferred: 137583094, total: 137583094, bytesPerSecond: 0 },
        };
      } else if (mockMode === 'downloading') {
        state = {
          ...state,
          status: 'downloading',
          manual: true,
          availableVersion: '9.9.9',
          releaseName: '自动更新测试版',
          progress: { percent: 42, transferred: 57784900, total: 137583094, bytesPerSecond: 3200000 },
        };
      } else if (mockMode === 'error') {
        state = { ...state, status: 'error', manual: true, error: '网络不可用或连接超时，请检查网络后重试', lastCheckedAt: Date.now() };
      } else if (mockMode === 'not-available') {
        state = { ...state, status: 'not-available', manual: false, lastCheckedAt: Date.now() };
      } else if (mockMode === 'startup-available') {
        // 保持 idle，等待 start() 的启动自检触发 available 状态流（冒烟测试弹窗用）
      }
      return;
    }
    if (!updater) {
      try {
        updater = require('electron-updater').autoUpdater;
      } catch (e) {
        state = { ...state, supported: false, reason: 'missing', error: '更新组件不可用' };
        log('[updater] 加载 electron-updater 失败: ' + (e && e.message ? e.message : e));
        return;
      }
    }
    bindUpdaterEvents(updater);
  }

  function mockCheckResult(manual) {
    return new Promise((resolve) => {
      mockTimer = setTimeout(() => {
        mockTimer = null;
        if (disposed) return resolve(snapshot());
        if (mockMode === 'not-available') {
          patch({ status: 'not-available', manual: Boolean(manual), error: '', availableVersion: '', lastCheckedAt: Date.now() });
        } else if (mockMode === 'error') {
          patch({ status: 'error', manual: true, error: '网络不可用或连接超时，请检查网络后重试', lastCheckedAt: Date.now() });
        } else {
          patch({
            status: 'available',
            manual: Boolean(manual),
            availableVersion: '9.9.9',
            releaseName: '自动更新测试版',
            releaseNotes: '• 新增应用内自动更新\n• 优化更新检查与下载提示\n• 修复若干已知问题',
            releaseDate: new Date().toISOString(),
            error: '',
            lastCheckedAt: Date.now(),
            progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 },
          });
        }
        resolve(snapshot());
      }, 120);
    });
  }

  async function check({ manual = false, startup = false } = {}) {
    if (!supported) return snapshot();
    if (checkPromise) {
      if (manual && !state.manual) patch({ manual: true });
      return checkPromise;
    }
    if (['downloading', 'downloaded', 'installing'].includes(state.status)) return snapshot();
    patch({
      status: 'checking',
      manual: Boolean(manual),
      startup: Boolean(startup),
      error: '',
      lastCheckedAt: 0,
      availableVersion: '',
      releaseName: '',
      releaseNotes: '',
      releaseDate: '',
      progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 },
    });
    if (mockMode) {
      checkPromise = mockCheckResult(manual).finally(() => { checkPromise = null; });
      return checkPromise;
    }
    checkPromise = (async () => {
      try {
        await updater.checkForUpdates();
        if (state.status === 'checking') {
          patch({ status: 'not-available', lastCheckedAt: Date.now() });
        }
      } catch (e) {
        handleError(e, Boolean(manual));
      } finally {
        checkPromise = null;
      }
      return snapshot();
    })();
    return checkPromise;
  }

  function startMockDownload() {
    patch({
      status: 'downloading',
      manual: true,
      error: '',
      progress: { percent: 0, transferred: 0, total: 137583094, bytesPerSecond: 3500000 },
    });
    let percent = 0;
    const tick = () => {
      if (disposed) return;
      percent = Math.min(100, percent + 35);
      const transferred = Math.round((137583094 * percent) / 100);
      patch({
        progress: { percent, transferred, total: 137583094, bytesPerSecond: percent < 100 ? 3500000 : 0 },
      });
      if (percent >= 100) {
        patch({ status: 'downloaded', progress: { percent: 100, transferred: 137583094, total: 137583094, bytesPerSecond: 0 } });
        return;
      }
      mockTimer = setTimeout(tick, 180);
    };
    mockTimer = setTimeout(tick, 180);
  }

  function download() {
    if (!supported) throw new Error('当前版本不支持应用内更新');
    if (state.status === 'downloaded' || state.status === 'downloading' || state.status === 'installing') return Promise.resolve(snapshot());
    if (state.status !== 'available' && !(state.status === 'error' && state.availableVersion)) {
      throw new Error('当前没有可下载的更新，请先检查更新');
    }
    if (mockMode) {
      startMockDownload();
      return Promise.resolve(snapshot());
    }
    patch({ status: 'downloading', manual: true, error: '', progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 } });
    if (downloadPromise) return Promise.resolve(snapshot());
    downloadPromise = updater
      .downloadUpdate()
      .then(() => {
        if (state.status === 'downloading') patch({ status: 'downloaded', progress: { ...state.progress, percent: 100 } });
      })
      .catch((e) => {
        handleError(e, true);
      })
      .finally(() => {
        downloadPromise = null;
      });
    return Promise.resolve(snapshot());
  }

  function install() {
    if (!supported) throw new Error('当前版本不支持应用内更新');
    if (state.status !== 'downloaded') throw new Error('更新尚未下载完成，请稍候');
    patch({ status: 'installing', manual: true, error: '' });
    if (mockMode) return Promise.resolve(snapshot());
    setTimeout(() => {
      try {
        updater.quitAndInstall(true, true);
      } catch (e) {
        handleError(e, true);
      }
    }, 250);
    return Promise.resolve(snapshot());
  }

  function start({ delayMs = 4000, intervalMs = 6 * 60 * 60 * 1000 } = {}) {
    if (!supported || disposed) return;
    if (autoTimer) clearTimeout(autoTimer);
    autoTimer = setTimeout(() => {
      autoTimer = null;
      if (disposed) return;
      if (state.status === 'idle' || state.status === 'not-available') check({ manual: false, startup: true }).catch(() => {});
    }, Math.max(0, Number(delayMs) || 0));
    if (autoTimer && typeof autoTimer.unref === 'function') autoTimer.unref();
    if (intervalMs > 0 && !autoInterval) {
      autoInterval = setInterval(() => {
        if (disposed) return;
        if (state.status === 'idle' || state.status === 'not-available' || state.status === 'error') {
          check({ manual: false }).catch(() => {});
        }
      }, intervalMs);
      if (autoInterval && typeof autoInterval.unref === 'function') autoInterval.unref();
    }
  }

  function dispose() {
    disposed = true;
    if (mockTimer) clearTimeout(mockTimer);
    if (autoTimer) clearTimeout(autoTimer);
    if (autoInterval) clearInterval(autoInterval);
    mockTimer = null;
    autoTimer = null;
    autoInterval = null;
  }

  init();

  return {
    snapshot,
    check,
    download,
    install,
    start,
    dispose,
    _isSupported: () => supported,
  };
}

/** 仅注册 IPC 处理器（供 electron/ipc.js 调用；不直接依赖 Electron） */
function registerUpdaterIpc(handle, updater) {
  handle('update:state', async () => updater.snapshot());
  handle('update:check', async () => updater.check({ manual: true }));
  handle('update:download', async () => updater.download());
  handle('update:install', async () => updater.install());
}

module.exports = {
  createUpdater,
  registerUpdaterIpc,
  createBaseState,
  normalizeReleaseNotes,
  friendlyUpdateError,
  sanitizeProgress,
};
