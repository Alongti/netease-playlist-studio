'use strict';

// 在应用主进程内启动 NeteaseCloudMusicApi（只监听 127.0.0.1，随机挑选可用端口）。
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const DEFAULT_PORTS = [3000, 3011, 3012, 3013, 3014, 3015, 3016, 3018, 3019, 3020];

function ensureAnonymousToken() {
  const p = path.join(os.tmpdir(), 'anonymous_token');
  try {
    if (!fs.existsSync(p)) fs.writeFileSync(p, '', 'utf-8');
  } catch (e) {
    console.warn('[api] 无法创建 anonymous_token:', e && e.message);
  }
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

function waitPortOpen(port, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const tryOnce = () => {
      const sock = net.connect({ port, host: '127.0.0.1' });
      sock.once('connect', () => { sock.destroy(); resolve(true); });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() > deadline) resolve(false);
        else setTimeout(tryOnce, 200);
      });
    };
    tryOnce();
  });
}

/**
 * 启动内嵌 API 服务。
 * @param {{ports?:number[]}} [opts]
 * @returns {Promise<{port:number, app:any}>}
 */
async function startApiServer(opts = {}) {
  ensureAnonymousToken();
  try {
    const generateConfig = require('NeteaseCloudMusicApi/generateConfig');
    await generateConfig();
  } catch (e) {
    console.warn('[api] generateConfig 警告:', e && e.message);
  }
  const { serveNcmApi } = require('NeteaseCloudMusicApi/server');
  const candidates = opts.ports || DEFAULT_PORTS;
  let lastErr = null;
  for (const port of candidates) {
    // eslint-disable-next-line no-await-in-loop
    if (!(await isPortFree(port))) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const app = await serveNcmApi({ port, host: '127.0.0.1', checkVersion: false });
      // eslint-disable-next-line no-await-in-loop
      const ok = await waitPortOpen(port, 8000);
      if (ok) return { port, app };
      lastErr = new Error('端口 ' + port + ' 启动后未能连通');
      try { app.server.close(); } catch {}
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('没有可用端口启动本地接口服务');
}

module.exports = { startApiServer, DEFAULT_PORTS };