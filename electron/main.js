'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Menu, shell, dialog, protocol, net } = require('electron');
const { pathToFileURL } = require('url');
const { Readable } = require('stream');
const decoders = require('./decoders');
const { Store } = require('./store');
const { startApiServer } = require('./api-server');
const netease = require('./netease');
const { registerIpc } = require('./ipc');
const { createUpdater } = require('./updater');

let mainWindow = null;
let store = null;
let apiPort = 0;
let updater = null;

const isDev = process.argv.includes('--dev');

// 内置播放器：每日推荐歌单由用户主动点击/结束自动续播，桌面端无需额外手势
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// 本地曲库媒体协议：studio-local://track/<id> 与 studio-local://cover/<id>
// 仅映射到本地曲库索引里的文件，不暴露任意路径读取。
protocol.registerSchemesAsPrivileged([
  { scheme: 'studio-local', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

const encryptedHeaderCache = new Map();

function getEncryptedHeader(track) {
  const stat = fs.statSync(track.path);
  const kind = track.encrypted || decoders.decoderKindForPath(track.path);
  const cached = encryptedHeaderCache.get(track.path);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size && cached.kind === kind) return cached.header;
  const header = decoders.readDecryptHeader(track.path, kind || undefined);
  encryptedHeaderCache.set(track.path, { mtimeMs: stat.mtimeMs, size: stat.size, kind, header });
  if (encryptedHeaderCache.size > 24) encryptedHeaderCache.delete(encryptedHeaderCache.keys().next().value);
  return header;
}

/** 加密曲目（NCM / QMC / KGM / KWM / XM / TM）：按 Range 边读边解密，支持进度条跳转 */
function serveEncryptedTrack(track, request) {
  const header = getEncryptedHeader(track);
  const total = header.audioSize;
  if (!(total > 0)) return new Response('Range Not Satisfiable', { status: 416 });
  let start = 0;
  let end = total - 1;
  let status = 200;
  const range = request.headers.get('range');
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    if (m) {
      if (m[1] === '' && m[2] !== '') {
        const suffix = Math.max(0, Number(m[2]) || 0);
        start = Math.max(0, total - suffix);
      } else {
        start = Number(m[1]) || 0;
      }
      if (m[2] !== '') end = Math.min(total - 1, Number(m[2]));
      if (start > end || start >= total) {
        return new Response('Range Not Satisfiable', { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
      }
      status = 206;
    }
  }
  const stream = decoders.createDecryptStream(track.path, header, start, end);
  const headers = {
    'Content-Type': decoders.mimeForFormat(header.format),
    'Content-Length': String(end - start + 1),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
  return new Response(Readable.toWeb(stream), { status, headers });
}

function registerLocalMediaProtocol() {
  protocol.handle('studio-local', async (request) => {
    try {
      const url = new URL(request.url);
      const kind = url.hostname;
      const id = decodeURIComponent(url.pathname.replace(/^\//, ''));
      const track = store && store.local.tracks.find((t) => t.id === id);
      if (!track) return new Response('Not Found', { status: 404 });
      if (kind === 'track' && (track.encrypted || decoders.isEncryptedPath(track.path))) {
        if (!fs.existsSync(track.path)) return new Response('Not Found', { status: 404 });
        return serveEncryptedTrack(track, request);
      }
      let filePath = '';
      if (kind === 'track') filePath = track.path;
      else if (kind === 'cover' && track.coverExt) filePath = path.join(app.getPath('userData'), 'local-covers', track.id + track.coverExt);
      if (!filePath || !fs.existsSync(filePath)) return new Response('Not Found', { status: 404 });
      return net.fetch(pathToFileURL(filePath).toString());
    } catch (e) {
      return new Response('Error', { status: 500 });
    }
  });
}
// 测试钩子：允许用隔离目录跑冒烟测试，避免改动真实用户配置（仅本地环境变量）
if (process.env.STUDIO_USER_DATA) {
  try { app.setPath('userData', path.resolve(process.env.STUDIO_USER_DATA)); } catch { /* 忽略 */ }
}

function logLine(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try {
    console.log(line);
  } catch { /* noop */ }
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.ico');
  // 冒烟测试模式（STUDIO_SMOKE）下使用隐藏窗口，不抢占前台焦点
  const silent = Boolean(process.env.STUDIO_SMOKE);
  // 仅隐藏窗口截图时启用离屏渲染（offscreen），这样不显示窗口也能拿到真实画面
  const offscreenShot = silent && Boolean(process.env.STUDIO_SCREENSHOT);
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1080,
    minHeight: 700,
    show: !silent,
    backgroundColor: '#f4f5fa',
    title: '音乐工作台 · NeteasePlaylistStudio',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
      ...(offscreenShot ? { offscreen: true } : {}),
    },
  });
  Menu.setApplicationMenu(null);
  mainWindow.setMenuBarVisibility(false);

  const json = mainWindow.webContents;
  json.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/music\.163\.com\//.test(url) || /^https:\/\/github\.com\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  json.on('will-navigate', (ev, url) => {
    if (!url.startsWith('file://')) {
      ev.preventDefault();
      if (/^https:\/\//.test(url)) shell.openExternal(url);
    }
  });

  // 冒烟测试钩子（CI 用）：STUDIO_SMOKE=1 时加载完成后写报告并退出
  if (process.env.STUDIO_SMOKE) {
    const errors = [];
    json.on('console-message', (ev) => {
      // Electron 45+：事件对象携带 level / message（旧版为独立参数）
      const lvl = ev && ev.level === 'error' ? 3 : 0;
      if (lvl >= 3) errors.push(String(ev && ev.message !== undefined ? ev.message : ''));
    });
    json.once('did-fail-load', (_ev, code, desc) => errors.push(`did-fail-load ${code} ${desc}`));
    json.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 2500));
      let probe = null;
      try {
        probe = await json.executeJavaScript(
          'JSON.stringify({ title: document.title, tabs: document.querySelectorAll("[data-tab]").length, hasBridge: typeof window.studio === "object" })',
        );
      } catch (e) {
        errors.push('probe: ' + (e && e.message ? e.message : e));
      }
      if (process.env.STUDIO_SMOKE_TAB) {
        try {
          await json.executeJavaScript(`(() => { const b = document.querySelector('[data-tab="${String(process.env.STUDIO_SMOKE_TAB).replace(/[^a-z]/g, '')}"]'); if (b) b.click(); })()`);
          await new Promise((r) => setTimeout(r, 600));
        } catch {}
      }
      let evalResult = null;
      if (process.env.STUDIO_SMOKE_EVAL) {
        try {
          const r = await json.executeJavaScript(process.env.STUDIO_SMOKE_EVAL, true);
          evalResult = typeof r === 'string' ? r : JSON.stringify(r === undefined ? null : r);
        } catch (e) {
          errors.push('eval: ' + (e && e.message ? e.message : e));
        }
      }
      if (process.env.STUDIO_SCREENSHOT) {
        try {
          // 等一帧，避免截到异步操作收尾前的旧画面
          await new Promise((r) => setTimeout(r, 800));
          let png;
          if (mainWindow && mainWindow.isVisible()) {
            const img = await json.capturePage();
            png = img.toPNG();
          } else {
            // 隐藏窗口下普通 capturePage 在 Windows 上可能挂起：离屏渲染模式直接 capturePage 并加超时兜底
            const shot = json.capturePage().then((img) => img.toPNG());
            const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('hidden screenshot timeout')), 8000));
            png = await Promise.race([shot, timeout]);
          }
          fs.writeFileSync(process.env.STUDIO_SCREENSHOT, png);
        } catch (e) {
          errors.push('screenshot: ' + (e && e.message ? e.message : e));
        }
      }
      const report = {
        at: new Date().toISOString(),
        version: app.getVersion(),
        isPackaged: app.isPackaged,
        apiPort,
        probe: probe ? JSON.parse(probe) : null,
        ...(evalResult !== null ? { evalResult } : {}),
        errors,
      };
      const out = process.env.STUDIO_SMOKE_LOG || path.join(app.getPath('userData'), 'smoke-result.json');
      try { fs.writeFileSync(out, JSON.stringify(report, null, 2), 'utf8'); } catch {}
      app.exit(errors.length ? 1 : 0);
    });
  }

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  if (isDev && !silent) mainWindow.webContents.openDevTools({ mode: 'detach' });
  mainWindow.on('closed', () => { mainWindow = null; });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.github.neteaseplayliststudio');
    store = new Store(app.getPath('userData'));
    registerLocalMediaProtocol();
    try {
      const { port } = await startApiServer();
      apiPort = port;
      netease.setApiBase('http://127.0.0.1:' + port);
      logLine('本地接口服务已启动: http://127.0.0.1:' + port);
    } catch (e) {
      logLine('本地接口服务启动失败: ' + (e && e.message ? e.message : e));
    }
    updater = createUpdater({
      app,
      log: logLine,
      send: (channel, payload) => {
        try {
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
        } catch { /* 窗口尚未创建或已关闭 */ }
      },
    });
    registerIpc({ store, getApiPort: () => apiPort, getWindow: () => mainWindow, updater });
    createWindow();
    if (updater) updater.start({ delayMs: 4000 });
    app.on('window-all-closed', () => app.quit());
  });

  process.on('uncaughtException', (e) => {
    logLine('uncaughtException: ' + (e && e.stack ? e.stack : e));
    if (!process.env.STUDIO_SMOKE) {
      try { dialog.showErrorBox('网易云歌单工作台', '发生未预期的错误：' + (e && e.message ? e.message : e)); } catch {}
    }
  });
  process.on('unhandledRejection', (e) => {
    logLine('unhandledRejection: ' + (e && e.stack ? e.stack : e));
  });
}