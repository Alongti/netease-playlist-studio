'use strict';

/**
 * 第三方平台（QQ 音乐 / 酷狗 / 酷我 / 汽水）登录服务（纯 Node，无 Electron 依赖）。
 *
 * 登录方式（均只把凭据保存在本机 store，日志与返回值不包含原始 Cookie）：
 * - QQ 音乐：QQ 扫码登录（xui.ptlogin2.qq.com ptqrshow → ptqrlogin → graph check_sig →
 *   oauth2 authorize → u.y.qq.com QQLogin 换取 musicid / musickey），也支持直接导入官方 Cookie；
 * - 酷狗 / 酷我 / 汽水：导入各平台官方网页 Cookie（本项目不绕过平台签名 / 付费 DRM）。
 *
 * 安全约定：
 * - 二维码状态 / 临时 qrsig 只保存在主进程内存，不下发渲染层；
 * - IPC 返回值只包含脱敏后的昵称 / UID 与登录方式，绝不返回或记录 Cookie；
 * - 扫码交换只访问 QQ 官方域名，且严格校验每一步的跳转域名 / 路径。
 */

const crypto = require('node:crypto');
const { AdapterError } = require('./adapters/http');

const ADAPTER_LOGIN_IDS = ['qq', 'kugou', 'kuwo', 'soda'];
const LOGIN_METHODS = {
  qq: ['qr', 'cookie'],
  kugou: ['cookie'],
  kuwo: ['cookie'],
  soda: ['cookie'],
};

/* ---------------- Cookie 解析 / 脱敏 ---------------- */

/** 校验并规范化用户粘贴的 Cookie（允许带 "Cookie:" 前缀）；失败抛出中文 AdapterError(400) */
function sanitizeCookie(raw) {
  let s = String(raw === undefined || raw === null ? '' : raw).trim();
  s = s.replace(/^cookie\s*:\s*/i, '').trim();
  if (!s) throw new AdapterError('请粘贴 Cookie', 400);
  if (/[\r\n\t\0]/.test(s)) throw new AdapterError('Cookie 格式不正确：不能包含换行或控制字符', 400);
  if (s.length > 8192) throw new AdapterError('Cookie 太长（最多 8192 个字符）', 400);
  const map = new Map();
  for (const part of s.split(';')) {
    const seg = part.trim();
    if (!seg) continue;
    const eq = seg.indexOf('=');
    if (eq <= 0) throw new AdapterError('Cookie 格式不正确：每一项应为 name=value', 400);
    const name = seg.slice(0, eq).trim();
    const value = seg.slice(eq + 1).trim();
    if (!/^[A-Za-z0-9_.\-]+$/.test(name)) throw new AdapterError('Cookie 格式不正确：存在非法字段名', 400);
    if (!/^[\x21-\x3A\x3C-\x7E]*$/.test(value)) throw new AdapterError('Cookie 格式不正确：存在非法字符', 400);
    map.set(name, value);
  }
  if (!map.size) throw new AdapterError('Cookie 格式不正确：未解析到任何字段', 400);
  if (map.size > 80) throw new AdapterError('Cookie 字段过多（最多 80 项）', 400);
  return { cookie: Array.from(map, ([k, v]) => `${k}=${v}`).join('; '), map };
}

function normalizeCookie(raw) {
  return sanitizeCookie(raw).cookie;
}

function parseCookieMap(cookie) {
  const out = {};
  for (const part of String(cookie || '').split(';')) {
    const seg = part.trim();
    const eq = seg.indexOf('=');
    if (eq <= 0) continue;
    out[seg.slice(0, eq).trim()] = seg.slice(eq + 1).trim();
  }
  return out;
}

/** 账号标识脱敏：只保留首尾少量字符，中间以 *** 代替 */
function maskId(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!s) return '';
  if (s.length <= 4) return '***';
  return s.slice(0, 2) + '***' + s.slice(-2);
}

function decodeMaybe(v) {
  try {
    return decodeURIComponent(String(v || ''));
  } catch {
    return String(v || '');
  }
}

function cleanNickname(v) {
  return decodeMaybe(v).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 24);
}

/**
 * 校验某平台的 Cookie 导入并提取脱敏账号信息。
 * @returns {{cookie:string, method:'cookie', profile:{uid:string, nickname:string, avatarUrl:string}}}
 */
function importCookie(platform, raw) {
  const id = String(platform || '');
  if (!ADAPTER_LOGIN_IDS.includes(id)) throw new AdapterError('未接入登录的平台：' + id, 404);
  const { cookie, map } = sanitizeCookie(raw);
  if (id === 'qq') {
    const key = map.get('qm_keyst') || map.get('qqmusic_key') || '';
    if (!key) throw new AdapterError('QQ 音乐 Cookie 缺少登录凭证（需包含 qm_keyst 或 qqmusic_key）', 400);
    const uin = map.get('uin') || map.get('qqmusic_uin') || map.get('p_uin') || '';
    const masked = maskId(uin);
    return { cookie, method: 'cookie', profile: { uid: masked || 'qq', nickname: 'QQ 用户 ' + (masked || '已登录'), avatarUrl: '' } };
  }
  if (id === 'kugou') {
    const token = map.get('token') || '';
    const userid = map.get('userid') || map.get('user_id') || '';
    if (!token || !userid) throw new AdapterError('酷狗 Cookie 缺少登录凭证（需包含 token 与 userid）', 400);
    const masked = maskId(userid);
    return { cookie, method: 'cookie', profile: { uid: masked, nickname: '酷狗用户 ' + masked, avatarUrl: '' } };
  }
  if (id === 'kuwo') {
    if (!map.get('kw_token')) throw new AdapterError('酷我 Cookie 缺少登录凭证（需包含 kw_token）', 400);
    const uidRaw = map.get('uid') || map.get('userid') || '';
    const nick = cleanNickname(map.get('uname') || map.get('nickname') || '');
    const masked = maskId(uidRaw);
    return { cookie, method: 'cookie', profile: { uid: masked || 'kuwo', nickname: nick || '酷我用户 ' + (masked || '已登录'), avatarUrl: '' } };
  }
  // soda
  const has = ['sessionid', 'sessionid_ss', 'sid_tt', 'sid_guard', 'uid_tt'].some((k) => Boolean(map.get(k)));
  if (!has) throw new AdapterError('汽水 Cookie 缺少登录凭证（需包含 sessionid / sessionid_ss / sid_tt 等）', 400);
  const uidRaw = map.get('uid_tt') || map.get('uid_tt_ss') || '';
  const masked = maskId(uidRaw);
  return { cookie, method: 'cookie', profile: { uid: masked || 'soda', nickname: '汽水用户 ' + (masked || '已登录'), avatarUrl: '' } };
}

/* ---------------- QQ 扫码登录（ptlogin ptqrshow / ptqrlogin → QQ 音乐凭证） ---------------- */

const QQ_QR = {
  SHOW_URL: 'https://xui.ptlogin2.qq.com/ssl/ptqrshow',
  POLL_URL: 'https://xui.ptlogin2.qq.com/ssl/ptqrlogin',
  AUTHORIZE_URL: 'https://graph.qq.com/oauth2.0/authorize',
  MUSICU_URL: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
  LOGIN_JUMP: 'https://graph.qq.com/oauth2.0/login_jump',
  REDIRECT_URI: 'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https%3A%2F%2Fy.qq.com%2F',
  PTLOGIN_APP_ID: '716027609',
  CONNECT_CLIENT_ID: '100497308',
  SCOPE: 'get_user_info,get_app_friends',
  TTL_MS: 5 * 60 * 1000,
  STEP_TIMEOUT_MS: 10000,
};

/** QQ 登录页 hash33：ptqrtoken 初值 0，g_tk 初值 5381 */
function hash33(value, initial = 0) {
  let result = Number(initial) || 0;
  for (const ch of String(value || '')) {
    result += (result << 5) + ch.charCodeAt(0);
  }
  return result & 0x7fffffff;
}

/** 解析 ptuiCB('a','b',...) 为字符串数组；异常抛出中文 AdapterError(502) */
function parsePtuiCb(body) {
  const outer = /^\s*ptuiCB\((.*)\);?\s*$/s.exec(String(body || ''));
  if (!outer) throw new AdapterError('QQ 扫码登录返回内容异常，请稍后重试', 502);
  const values = [];
  let rest = outer[1].trim();
  const strRe = /^'((?:[^'\\\r\n]|\\(?:['\\nrt]|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}))*)'\s*/;
  while (rest) {
    const m = strRe.exec(rest);
    if (!m) throw new AdapterError('QQ 扫码登录返回内容异常，请稍后重试', 502);
    values.push(
      m[1].replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|['\\nrt])/g, (_, esc) => {
        if (esc.startsWith('x') || esc.startsWith('u')) return String.fromCharCode(parseInt(esc.slice(1), 16));
        return { n: '\n', r: '\r', t: '\t' }[esc] || esc;
      }),
    );
    rest = rest.slice(m[0].length);
    if (!rest) break;
    if (!rest.startsWith(',')) throw new AdapterError('QQ 扫码登录返回内容异常，请稍后重试', 502);
    rest = rest.slice(1).trim();
    if (!rest) throw new AdapterError('QQ 扫码登录返回内容异常，请稍后重试', 502);
    if (values.length > 8) throw new AdapterError('QQ 扫码登录返回内容异常，请稍后重试', 502);
  }
  if (values.length < 5 || !/^\d{1,9}$/.test(values[0])) throw new AdapterError('QQ 扫码登录返回内容异常，请稍后重试', 502);
  return values;
}

function respCookies(res) {
  const h = res && res.headers;
  if (!h) return [];
  try {
    if (typeof h.getSetCookie === 'function') {
      const arr = h.getSetCookie();
      if (Array.isArray(arr) && arr.length) return arr;
    }
  } catch {
    /* ignore */
  }
  try {
    const joined = typeof h.get === 'function' ? h.get('set-cookie') : (Array.isArray(h['set-cookie']) ? h['set-cookie'].join(', ') : h['set-cookie']);
    if (!joined) return [];
    return String(joined).split(/,(?=\s*[^;,=\s]+=)/).map((s) => s.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/** 从响应中取指定 Cookie；若 Cookie 声明了 Domain，则必须落在 domainSuffix 官方域名下 */
function cookieFromResponse(res, name, domainSuffix) {
  let found;
  for (const raw of respCookies(res)) {
    const parts = String(raw).split(';').map((p) => p.trim());
    const first = parts[0] || '';
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    if (first.slice(0, eq).trim() !== name) continue;
    const attrs = parts.slice(1);
    const domAttr = attrs.find((a) => /^domain=/i.test(a));
    if (domAttr && domainSuffix) {
      const dom = domAttr.slice(7).trim().toLowerCase().replace(/^\./, '');
      const suffix = String(domainSuffix).toLowerCase().replace(/^\./, '');
      if (!(dom === suffix || dom.endsWith('.' + suffix))) continue;
    }
    const value = first.slice(eq + 1).trim();
    const cleared = attrs.some((a) => /^max-age=0$/i.test(a));
    if (!value || cleared || !/^[\x21-\x3A\x3C-\x7E]{1,512}$/.test(value)) {
      found = undefined;
      continue;
    }
    found = value;
  }
  return found;
}

async function rawFetch(fetchImpl, url, init, timeoutMs) {
  let res;
  try {
    res = await fetchImpl(url, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const name = e && e.name;
    if (name === 'TimeoutError' || name === 'AbortError') throw new AdapterError('QQ 登录服务请求超时，请检查网络后重试', 504);
    throw new AdapterError('网络连接失败：' + ((e && e.message) || String(e)), 502);
  }
  return res;
}

async function readBytes(res) {
  if (res && typeof res.arrayBuffer === 'function') return Buffer.from(await res.arrayBuffer());
  const t = res && typeof res.text === 'function' ? await res.text() : '';
  return Buffer.from(String(t), 'utf8');
}

async function drain(res) {
  try {
    if (res && typeof res.arrayBuffer === 'function') await res.arrayBuffer();
    else if (res && typeof res.text === 'function') await res.text();
  } catch {
    /* ignore */
  }
}

/** 用 check_sig 回调地址一路换到 QQ 音乐凭证（musicid / musickey → Cookie 形式） */
async function exchangeQqCredential(fetchImpl, checkSigUrl, timeoutMs) {
  const checked = await rawFetch(fetchImpl, checkSigUrl, { method: 'GET' }, timeoutMs);
  if (checked.status !== 302) {
    await drain(checked);
    throw new AdapterError('QQ 登录凭证交换失败（check_sig 未重定向），请重试', 502);
  }
  let jump;
  try {
    jump = new URL(String((checked.headers && checked.headers.get && checked.headers.get('location')) || ''));
  } catch {
    throw new AdapterError('QQ 登录跳转地址异常，已中止', 502);
  }
  if (jump.protocol !== 'https:' || jump.hostname !== 'graph.qq.com' || jump.port || jump.pathname !== '/oauth2.0/login_jump') {
    throw new AdapterError('QQ 登录跳转地址异常，已中止', 502);
  }
  const pUin = cookieFromResponse(checked, 'p_uin', 'graph.qq.com');
  const pSkey = cookieFromResponse(checked, 'p_skey', 'graph.qq.com');
  const ptOauth = cookieFromResponse(checked, 'pt_oauth_token', 'graph.qq.com');
  if (!pUin || !pSkey || !ptOauth) throw new AdapterError('QQ 登录凭证缺失（graph cookies 不完整），请重新扫码', 502);
  // 只在这条链路内临时使用 QQ 互联 Cookie，不保存、不返回给渲染层
  const graphCookie = `p_uin=${pUin}; p_skey=${pSkey}; pt_oauth_token=${ptOauth}`;
  const jumped = await rawFetch(fetchImpl, jump.toString(), { method: 'GET', headers: { Cookie: graphCookie } }, timeoutMs);
  await drain(jumped);
  if (jumped.status !== 200) throw new AdapterError('QQ 登录跳转失败（login_jump HTTP ' + jumped.status + '）', 502);

  const state = crypto.randomBytes(16).toString('hex');
  const ui = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
  const form = new URLSearchParams({
    response_type: 'code',
    client_id: QQ_QR.CONNECT_CLIENT_ID,
    redirect_uri: QQ_QR.REDIRECT_URI,
    scope: QQ_QR.SCOPE,
    state,
    switch: '',
    from_ptlogin: '1',
    src: '1',
    update_auth: '1',
    openapi: '1010_1030',
    g_tk: String(hash33(pSkey, 5381)),
    auth_time: String(Date.now()),
    ui,
  });
  const auth = await rawFetch(
    fetchImpl,
    QQ_QR.AUTHORIZE_URL,
    {
      method: 'POST',
      headers: { Cookie: graphCookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    },
    timeoutMs,
  );
  if (auth.status !== 302) {
    await drain(auth);
    throw new AdapterError('QQ 登录授权失败（authorize 未重定向），请重试', 502);
  }
  let back;
  try {
    back = new URL(String((auth.headers && auth.headers.get && auth.headers.get('location')) || ''));
  } catch {
    throw new AdapterError('QQ 登录授权回调地址异常，已中止', 502);
  }
  if (back.protocol !== 'https:' || back.hostname !== 'y.qq.com' || back.port || back.pathname !== '/portal/wx_redirect.html') {
    throw new AdapterError('QQ 登录授权回调地址异常，已中止', 502);
  }
  const codes = back.searchParams.getAll('code');
  const states = back.searchParams.getAll('state');
  if (codes.length !== 1 || !/^[A-F0-9]{32}$/.test(codes[0]) || states.length !== 1 || states[0] !== state) {
    throw new AdapterError('QQ 登录授权码校验失败，请重试', 502);
  }
  const exchanged = await rawFetch(
    fetchImpl,
    QQ_QR.MUSICU_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: JSON.stringify({
        comm: { g_tk: 5381, platform: 'yqq', ct: 24, cv: 0 },
        req: { module: 'QQConnectLogin.LoginServer', method: 'QQLogin', param: { code: codes[0] } },
      }),
    },
    timeoutMs,
  );
  let body;
  try {
    body = JSON.parse(await exchanged.text());
  } catch {
    throw new AdapterError('QQ 音乐登录返回内容异常，请重试', 502);
  }
  const requestCode = body && body.req ? Number(body.req.code) : -1;
  const globalCode = body ? Number(body.code) : -1;
  const cred = body && body.req && body.req.data;
  if (globalCode !== 0 || requestCode !== 0 || !cred || Number(cred.loginType) !== 2 || !cred.musickey || !/^\d+$/.test(String(cred.musicid || ''))) {
    throw new AdapterError('QQ 音乐登录被拒绝或凭证无效（code ' + String(requestCode) + '），请重试', 502);
  }
  const musicid = String(cred.musicid);
  const cookie = `uin=${musicid}; qqmusic_uin=${musicid}; qm_keyst=${cred.musickey}; qqmusic_key=${cred.musickey}`;
  const masked = maskId(musicid);
  const profile = { uid: masked, nickname: 'QQ 用户 ' + masked, avatarUrl: '' };
  return { cookie, profile };
}

/**
 * QQ 扫码登录（纯内存会话，不落盘临时 qrsig）。
 * @param {object} [deps] { fetch?, timeoutMs?, now? }
 */
function createQqQrLogin(deps = {}) {
  const fetchImpl = deps.fetch || (typeof fetch === 'function' ? fetch : null);
  const timeoutMs = Number(deps.timeoutMs) || QQ_QR.STEP_TIMEOUT_MS;
  const now = typeof deps.now === 'function' ? deps.now : () => Date.now();
  if (typeof fetchImpl !== 'function') throw new AdapterError('缺少 fetch 实现', 500);
  const pending = new Map();

  function clean() {
    const t = now();
    for (const [k, v] of pending) if (v.expiresAt <= t) pending.delete(k);
  }

  async function start() {
    clean();
    pending.clear();
    const url = new URL(QQ_QR.SHOW_URL);
    url.search = new URLSearchParams({
      appid: QQ_QR.PTLOGIN_APP_ID,
      e: '2',
      l: 'M',
      s: '3',
      d: '72',
      v: '4',
      t: String(Math.random()),
      daid: '383',
      pt_3rd_aid: QQ_QR.CONNECT_CLIENT_ID,
      u1: QQ_QR.LOGIN_JUMP,
    }).toString();
    const res = await rawFetch(fetchImpl, url.toString(), { method: 'GET' }, timeoutMs);
    if (res.status !== 200) throw new AdapterError('获取 QQ 登录二维码失败（HTTP ' + res.status + '），请稍后重试', 502);
    const qrsig = cookieFromResponse(res, 'qrsig', 'ptlogin2.qq.com');
    const bytes = await readBytes(res);
    const isPng =
      bytes.length >= 32 &&
      bytes.length <= 16384 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes.readUInt32BE(8) === 13 && bytes.readUInt32BE(12) === 0x49484452;
    if (!qrsig || !isPng) throw new AdapterError('获取 QQ 登录二维码失败（返回内容不是有效二维码），请稍后重试', 502);
    const key = crypto.randomBytes(16).toString('hex');
    pending.set(key, { qrsig, expiresAt: now() + QQ_QR.TTL_MS });
    return { key, image: 'data:image/png;base64,' + bytes.toString('base64'), expiresIn: Math.floor(QQ_QR.TTL_MS / 1000) };
  }

  async function check(key) {
    clean();
    const k = String(key || '');
    const item = pending.get(k);
    if (!item) return { state: 'expired', code: 65, message: '二维码已过期，请刷新' };
    const url = new URL(QQ_QR.POLL_URL);
    url.search = new URLSearchParams({
      u1: QQ_QR.LOGIN_JUMP,
      from_ui: '1',
      aid: QQ_QR.PTLOGIN_APP_ID,
      daid: '383',
      pt_3rd_aid: QQ_QR.CONNECT_CLIENT_ID,
      ptqrtoken: String(hash33(item.qrsig, 0)),
    }).toString();
    const res = await rawFetch(fetchImpl, url.toString(), { method: 'GET', headers: { Cookie: `qrsig=${item.qrsig}` } }, timeoutMs);
    const text = await res.text();
    const args = parsePtuiCb(text);
    const code = Number(args[0]);
    if (code === 66) return { state: 'waiting', code, message: '请使用手机 QQ 扫码登录' };
    if (code === 67) return { state: 'scanned', code, message: '已扫码，请在手机上确认登录' };
    if (code === 65) {
      pending.delete(k);
      return { state: 'expired', code, message: '二维码已过期，请刷新' };
    }
    if (code !== 0) throw new AdapterError('QQ 扫码登录状态异常（错误码 ' + code + '）：' + String(args[4] || '请稍后重试'), 502);
    let checkSig;
    try {
      checkSig = new URL(String(args[2] || ''));
    } catch {
      throw new AdapterError('QQ 登录回调地址异常，已中止', 502);
    }
    if (checkSig.protocol !== 'https:' || checkSig.hostname !== 'ssl.ptlogin2.graph.qq.com' || checkSig.port || checkSig.pathname !== '/check_sig') {
      throw new AdapterError('QQ 登录回调地址异常，已中止', 502);
    }
    const result = await exchangeQqCredential(fetchImpl, checkSig.toString(), timeoutMs);
    pending.delete(k);
    return { state: 'confirmed', code: 0, message: '登录成功', cookie: result.cookie, profile: result.profile };
  }

  function cancel(key) {
    if (key !== undefined && key !== null && key !== '') pending.delete(String(key));
    else pending.clear();
  }

  return { start, check, cancel, pendingCount: () => pending.size };
}

/** 聚合登录服务（供 IPC 层使用） */
function createPlatformLogin(deps = {}) {
  const qqQr = createQqQrLogin(deps);
  return {
    startQqQr: () => qqQr.start(),
    checkQqQr: (key) => qqQr.check(key),
    cancelQqQr: (key) => qqQr.cancel(key),
  };
}

/* ---------------- IPC 注册 ---------------- */

/**
 * 注册第三方平台登录 IPC（不注册网易云，网易云继续走 auth:*）。
 * @param {Function} handle handle(channel, fn)
 * @param {object} deps { store, loginService? }
 */
function registerPlatformLoginIpc(handle, deps = {}) {
  if (typeof handle !== 'function') throw new AdapterError('缺少 IPC handle 注册函数', 500);
  const store = deps.store;
  if (!store || typeof store.getPlatformSession !== 'function' || typeof store.setPlatformSession !== 'function') {
    throw new AdapterError('缺少平台会话存储', 500);
  }
  const service = deps.loginService || createPlatformLogin(deps);
  const ensureId = (platform) => {
    const id = String(platform || '');
    if (!ADAPTER_LOGIN_IDS.includes(id)) throw new AdapterError('未接入登录的平台：' + id, 404);
    return id;
  };
  const statusOf = (id) => {
    const s = store.getPlatformSession(id);
    const cookie = (s && s.cookie) || '';
    return {
      platform: id,
      loggedIn: Boolean(cookie),
      method: (s && s.method) || '',
      profile: cookie && s && s.profile ? s.profile : null,
    };
  };

  handle('platform:loginStatus', async ({ platform } = {}) => statusOf(ensureId(platform)));

  handle('platform:loginQr', async ({ platform } = {}) => {
    const id = ensureId(platform);
    if (id !== 'qq') throw new AdapterError('该平台暂不支持扫码登录，请使用导入 Cookie 登录', 400);
    return service.startQqQr();
  });

  handle('platform:loginQrCheck', async ({ platform, key } = {}) => {
    const id = ensureId(platform);
    if (id !== 'qq') throw new AdapterError('该平台暂不支持扫码登录', 400);
    let r;
    try {
      r = await service.checkQqQr(key);
    } catch (e) {
      // 登录链路异常时统一转为可读中文提示返回给渲染层（不泄露 Cookie / 临时凭据）
      return { state: 'error', code: -1, message: (e && e.message) || 'QQ 扫码登录失败，请刷新二维码重试' };
    }
    if (r.state === 'confirmed') {
      if (!r.cookie || !r.profile) return { state: 'error', code: -1, message: 'QQ 登录凭证无效，请重试' };
      store.setPlatformSession(id, { cookie: r.cookie, profile: r.profile, method: 'qr' });
      return { state: 'confirmed', code: 0, message: '登录成功', profile: r.profile };
    }
    return { state: r.state, code: r.code, message: r.message };
  });

  handle('platform:loginCookie', async ({ platform, cookie } = {}) => {
    const id = ensureId(platform);
    const r = importCookie(id, cookie);
    store.setPlatformSession(id, { cookie: r.cookie, profile: r.profile, method: 'cookie' });
    return { ok: true, platform: id, loggedIn: true, method: 'cookie', profile: r.profile };
  });

  handle('platform:logout', async ({ platform } = {}) => {
    const id = ensureId(platform);
    store.setPlatformSession(id, null);
    return { ok: true, platform: id, loggedIn: false };
  });

  return { ADAPTER_LOGIN_IDS, LOGIN_METHODS, statusOf };
}

module.exports = {
  AdapterError,
  ADAPTER_LOGIN_IDS,
  LOGIN_METHODS,
  QQ_QR,
  sanitizeCookie,
  normalizeCookie,
  parseCookieMap,
  maskId,
  importCookie,
  hash33,
  parsePtuiCb,
  createQqQrLogin,
  createPlatformLogin,
  registerPlatformLoginIpc,
};
