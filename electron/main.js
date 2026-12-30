'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const { Store } = require('./store');
const { startApiServer } = require('./api-server');
const netease = require('./netease');
const { registerIpc } = require('./ipc');

let mainWindow = null;
let store = null;
let apiPort = 0;

const isDev = process.argv.includes('--dev');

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
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1080,
    minHeight: 700,
    show: !silent,
    backgroundColor: '#f4f5fa',
    title: '网易云歌单工作台',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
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
          const img = await json.capturePage();
          fs.writeFileSync(process.env.STUDIO_SCREENSHOT, img.toPNG());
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
    try {
      const { port } = await startApiServer();
      apiPort = port;
      netease.setApiBase('http://127.0.0.1:' + port);
      logLine('本地接口服务已启动: http://127.0.0.1:' + port);
    } catch (e) {
      logLine('本地接口服务启动失败: ' + (e && e.message ? e.message : e));
    }
    registerIpc({ store, getApiPort: () => apiPort, getWindow: () => mainWindow });
    createWindow();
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