'use strict';

/**
 * 第三方平台适配器共享的 HTTP 工具（纯 Node，无 Electron 依赖）。
 *
 * 安全约定：
 * - 适配器不接收、不保存、不发送任何用户 Cookie / 登录凭据；即使调用方传入 Cookie 头也会被丢弃；
 * - 只发起匿名公开请求，日志只记录端点与错误码；
 * - 不绕过付费 / DRM：VIP、付费曲目拿不到可用链接时由适配器给出中文降级错误。
 */

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const DEFAULT_TIMEOUT_MS = 10000;
const FORBIDDEN_HEADER_RE = /^(cookie|set-cookie)$/i;

class AdapterError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'AdapterError';
    this.code = code === undefined ? -1 : code;
  }
}

/** 解析 JSON / JSONP（callback(...)）；解析失败返回 undefined */
function parseJsonp(text) {
  let t = String(text || '').trim();
  if (!t) return undefined;
  const cb = t.match(/^[\w$.]+\(([\s\S]*)\)\s*;?$/);
  if (cb) t = cb[1].trim();
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
}

/**
 * @param {object} deps
 * @param {Function} [deps.fetch] 可注入的 fetch（测试用）
 * @param {number} [deps.timeoutMs] 超时毫秒
 */
function createHttp(deps = {}) {
  const fetchImpl = deps.fetch || (typeof fetch === 'function' ? fetch : null);
  const timeoutMs = Number(deps.timeoutMs) || DEFAULT_TIMEOUT_MS;
  if (typeof fetchImpl !== 'function') throw new AdapterError('缺少 fetch 实现', 500);

  async function request(url, opts = {}) {
    const headers = {
      'User-Agent': DEFAULT_UA,
      Accept: 'application/json, text/plain, */*',
    };
    if (opts.referer) headers.Referer = opts.referer;
    // 适配器可按需覆盖 UA / 附带匿名协议头；但 Cookie / Set-Cookie 一律丢弃（适配器全程匿名）。
    if (opts.headers && typeof opts.headers === 'object') {
      for (const [key, value] of Object.entries(opts.headers)) {
        if (value === undefined || value === null) continue;
        if (FORBIDDEN_HEADER_RE.test(String(key).trim())) continue;
        headers[key] = String(value);
      }
    }
    let res;
    try {
      res = await fetchImpl(url, {
        method: opts.method || 'GET',
        headers,
        body: opts.body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const name = e && e.name;
      if (name === 'AbortError') throw new AdapterError('请求超时，请稍后重试', 504);
      throw new AdapterError('网络连接失败：' + ((e && e.message) || String(e)), 502);
    }
    const text = await res.text();
    return { status: res.status, text, ok: res.ok };
  }

  async function getJson(url, opts = {}) {
    const { status, text } = await request(url, opts);
    const json = parseJsonp(text);
    if (json === undefined) throw new AdapterError('接口返回了无法解析的内容（HTTP ' + status + '）', 502);
    if (!opts.allowError && !/^2/.test(String(status))) throw new AdapterError('接口 HTTP ' + status, status);
    return json;
  }

  async function getText(url, opts = {}) {
    const { text } = await request(url, opts);
    return text;
  }

  return { request, getJson, getText, AdapterError };
}

module.exports = { AdapterError, createHttp, DEFAULT_UA, parseJsonp };
