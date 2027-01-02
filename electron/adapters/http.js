'use strict';

/**
 * 第三方平台适配器共享的 HTTP 工具（纯 Node，无 Electron 依赖）。
 *
 * 安全约定：
 * - 未登录时不发送任何 Cookie；登录凭据只保存在本机 store，由适配器通过 `opts.cookie` 显式传入；
 * - `opts.headers` 里的 Cookie / Set-Cookie 一律丢弃；`opts.cookie` 只有在请求 URL 的主机命中
 *   `opts.cookieHosts`（对应平台官方域名的后缀白名单）时才会作为 Cookie 头发送，绝不发往第三方域名；
 * - 日志只记录端点与错误码，不打印 Cookie；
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

/** 请求主机是否命中允许携带 Cookie 的官方域名后缀白名单（含子域名） */
function hostAllowedForCookie(url, cookieHosts) {
  if (!Array.isArray(cookieHosts) || !cookieHosts.length) return false;
  let host = '';
  try {
    host = new URL(String(url)).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!host) return false;
  for (const raw of cookieHosts) {
    const suffix = String(raw || '').trim().toLowerCase().replace(/^\./, '');
    if (!suffix) continue;
    if (host === suffix || host.endsWith('.' + suffix)) return true;
  }
  return false;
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
    // 适配器可按需覆盖 UA / 附带协议头；但 opts.headers 里的 Cookie / Set-Cookie 一律丢弃（只认 opts.cookie + 官方域名白名单）。
    if (opts.headers && typeof opts.headers === 'object') {
      for (const [key, value] of Object.entries(opts.headers)) {
        if (value === undefined || value === null) continue;
        if (FORBIDDEN_HEADER_RE.test(String(key).trim())) continue;
        headers[key] = String(value);
      }
    }
    // 仅当显式传入 opts.cookie 且目标主机在官方域名白名单内时才携带登录 Cookie（登录态由调用方从本机 store 读取）
    if (typeof opts.cookie === 'string' && opts.cookie && hostAllowedForCookie(url, opts.cookieHosts)) {
      const cookie = opts.cookie.trim();
      // 防御头注入：只接受单行可打印 ASCII，不含换行 / 控制字符
      if (cookie && /^[\x20-\x7E]+$/.test(cookie)) headers.Cookie = cookie;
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

module.exports = { AdapterError, createHttp, DEFAULT_UA, parseJsonp, hostAllowedForCookie };
