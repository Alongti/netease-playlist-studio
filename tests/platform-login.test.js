'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const login = require('../electron/platform-login');
const { Store } = require('../electron/store');
const { createPlatformAdapters, AdapterError } = require('../electron/platform-adapters');
const { createHttp, hostAllowedForCookie } = require('../electron/adapters/http');

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function mkHeaders(map = {}, setCookies = []) {
  const lower = {};
  for (const [k, v] of Object.entries(map || {})) lower[k.toLowerCase()] = v;
  return {
    get: (k) => lower[String(k).toLowerCase()] ?? null,
    getSetCookie: () => setCookies,
  };
}

/** 构造 QQ 二维码 PNG 头部（满足适配器 PNG 校验） */
function fakePng() {
  const be = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n, 0); return b; };
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    be(13),
    Buffer.from('IHDR', 'latin1'),
    be(72),
    be(72),
    Buffer.alloc(24),
  ]);
}

function makeLoginFetch() {
  const calls = [];
  let pollCount = 0;
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    const u = String(url);
    if (u.startsWith('https://xui.ptlogin2.qq.com/ssl/ptqrshow')) {
      return {
        status: 200,
        ok: true,
        headers: mkHeaders({}, ['qrsig=QRSIG-TEST-128; Domain=ptlogin2.qq.com; Path=/']),
        arrayBuffer: async () => fakePng(),
        text: async () => '',
      };
    }
    if (u.startsWith('https://xui.ptlogin2.qq.com/ssl/ptqrlogin')) {
      pollCount += 1;
      const body =
        pollCount === 1
          ? "ptuiCB('66','0','','0','二维码未失效。', '')"
          : pollCount === 2
            ? "ptuiCB('67','0','','0','二维码认证中。', '')"
            : "ptuiCB('0','0','https://ssl.ptlogin2.graph.qq.com/check_sig?pttype=1&uin=o123456789&service=xxxx&ptsigx=sig','0','登录成功！', '')";
      return { status: 200, ok: true, headers: mkHeaders(), text: async () => body };
    }
    if (u.startsWith('https://ssl.ptlogin2.graph.qq.com/check_sig')) {
      return {
        status: 302,
        ok: false,
        headers: mkHeaders(
          { location: 'https://graph.qq.com/oauth2.0/login_jump?abc=1' },
          ['p_uin=o123456789; Domain=graph.qq.com; Path=/', 'p_skey=PSKEY-TEST; Domain=graph.qq.com; Path=/', 'pt_oauth_token=OAUTH-TEST; Domain=graph.qq.com; Path=/'],
        ),
        text: async () => '',
        arrayBuffer: async () => Buffer.from(''),
      };
    }
    if (u.startsWith('https://graph.qq.com/oauth2.0/login_jump')) {
      return { status: 200, ok: true, headers: mkHeaders(), text: async () => '<html></html>', arrayBuffer: async () => Buffer.from('') };
    }
    if (u.startsWith('https://graph.qq.com/oauth2.0/authorize')) {
      const form = new URLSearchParams(String(opts.body || ''));
      const state = form.get('state');
      return {
        status: 302,
        ok: false,
        headers: mkHeaders({ location: `https://y.qq.com/portal/wx_redirect.html?code=ABCDEF0123456789ABCDEF0123456789&state=${state}` }),
        text: async () => '',
      };
    }
    if (u.startsWith('https://u.y.qq.com/cgi-bin/musicu.fcg')) {
      return {
        status: 200,
        ok: true,
        headers: mkHeaders(),
        text: async () => JSON.stringify({ code: 0, req: { code: 0, data: { musicid: '123456789', musickey: 'MUSICKEY-TEST', loginType: 2 } } }),
      };
    }
    return { status: 404, ok: false, headers: mkHeaders(), text: async () => '', arrayBuffer: async () => Buffer.from('') };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

/* ---------------- Cookie 解析与导入 ---------------- */

test('平台登录：sanitizeCookie 校验格式，屏蔽非法字符 / 过长输入并规范化前缀', () => {
  assert.equal(login.normalizeCookie('Cookie: a=1; b=2; a=3'), 'a=3; b=2');
  assert.equal(login.normalizeCookie('  token=abc==; userid=42  '), 'token=abc==; userid=42');
  assert.throws(() => login.sanitizeCookie(''), (e) => e instanceof AdapterError && e.code === 400 && /请粘贴 Cookie/.test(e.message));
  assert.throws(() => login.sanitizeCookie('a=1\nb=2'), (e) => e instanceof AdapterError && e.code === 400 && /换行|控制字符/.test(e.message));
  assert.throws(() => login.sanitizeCookie('badpair'), (e) => e instanceof AdapterError && e.code === 400 && /name=value/.test(e.message));
  assert.throws(() => login.sanitizeCookie('a b=1'), (e) => e instanceof AdapterError && e.code === 400 && /非法字段名/.test(e.message));
  assert.equal(login.maskId('123456789'), '12***89');
  assert.equal(login.maskId('1234'), '***');
  assert.equal(login.maskId(''), '');
});

test('平台登录：四个平台导入 Cookie 的凭据校验与脱敏账号信息', () => {
  const qq = login.importCookie('qq', 'Cookie: uin=o987654321; qm_keyst=QQKEY; qqmusic_key=QQKEY');
  assert.equal(qq.method, 'cookie');
  assert.equal(qq.cookie, 'uin=o987654321; qm_keyst=QQKEY; qqmusic_key=QQKEY');
  assert.equal(qq.profile.nickname, 'QQ 用户 o9***21');
  assert.equal(qq.profile.uid, 'o9***21');
  assert.ok(!JSON.stringify(qq.profile).includes('QQKEY'));

  const kg = login.importCookie('kugou', 'token=KGTOKEN; userid=778899; dfid=xyz');
  assert.equal(kg.profile.nickname, '酷狗用户 77***99');

  const kw = login.importCookie('kuwo', 'kw_token=KWTOKEN; csrf=CSRF1; uid=55667788; uname=%E5%B0%8F%E7%8E%8B');
  assert.equal(kw.profile.nickname, '小王');
  assert.equal(kw.profile.uid, '55***88');
  const kwNoName = login.importCookie('kuwo', 'kw_token=KWTOKEN');
  assert.equal(kwNoName.profile.nickname, '酷我用户 已登录');

  const sd = login.importCookie('soda', 'sessionid=SID1; uid_tt=abcdef123456');
  assert.equal(sd.profile.nickname, '汽水用户 ab***56');

  assert.throws(() => login.importCookie('qq', 'uin=1; foo=bar'), (e) => e instanceof AdapterError && e.code === 400 && /qm_keyst/.test(e.message));
  assert.throws(() => login.importCookie('kugou', 'token=only'), (e) => e instanceof AdapterError && e.code === 400 && /token 与 userid/.test(e.message));
  assert.throws(() => login.importCookie('kuwo', 'csrf=1'), (e) => e instanceof AdapterError && e.code === 400 && /kw_token/.test(e.message));
  assert.throws(() => login.importCookie('soda', 'foo=bar'), (e) => e instanceof AdapterError && e.code === 400 && /sessionid/.test(e.message));
  assert.throws(() => login.importCookie('netease', 'MUSIC_U=1'), (e) => e instanceof AdapterError && e.code === 404);
});

/* ---------------- QQ 扫码登录流程 ---------------- */

test('平台登录：QQ 扫码链路（ptqrshow → 轮询 66/67/0 → check_sig → authorize → QQLogin）换取凭证', async () => {
  assert.equal(login.hash33('abc', 0), login.hash33('abc', 0));
  assert.equal(Number.isInteger(login.hash33('QRSIG', 0)), true);
  const fetch = makeLoginFetch();
  const qr = login.createQqQrLogin({ fetch });
  const started = await qr.start();
  assert.ok(started.key.length >= 16);
  assert.ok(started.image.startsWith('data:image/png;base64,'));
  assert.equal(started.expiresIn, 300);
  const showCall = fetch.calls.find((c) => c.url.includes('ptqrshow'));
  assert.ok(showCall.url.includes('appid=716027609'));
  assert.ok(showCall.url.includes('pt_3rd_aid=100497308'));
  assert.equal(showCall.opts.redirect, 'manual');

  const w = await qr.check(started.key);
  assert.equal(w.state, 'waiting');
  assert.equal(w.code, 66);
  const pollCall = fetch.calls.find((c) => c.url.includes('ptqrlogin'));
  assert.equal(pollCall.opts.headers.Cookie, 'qrsig=QRSIG-TEST-128');
  assert.equal(pollCall.url.includes('ptqrtoken=' + login.hash33('QRSIG-TEST-128', 0)), true);

  const sc = await qr.check(started.key);
  assert.equal(sc.state, 'scanned');
  assert.equal(sc.code, 67);

  const ok = await qr.check(started.key);
  assert.equal(ok.state, 'confirmed');
  assert.equal(ok.code, 0);
  assert.equal(ok.profile.nickname, 'QQ 用户 12***89');
  assert.match(ok.cookie, /^uin=123456789; qqmusic_uin=123456789; qm_keyst=MUSICKEY-TEST; qqmusic_key=MUSICKEY-TEST$/);
  assert.equal(qr.pendingCount(), 0);

  const checkSigCall = fetch.calls.find((c) => c.url.includes('ssl.ptlogin2.graph.qq.com/check_sig'));
  assert.ok(checkSigCall);
  const jumpCall = fetch.calls.find((c) => c.url.includes('graph.qq.com/oauth2.0/login_jump'));
  assert.equal(jumpCall.opts.headers.Cookie, 'p_uin=o123456789; p_skey=PSKEY-TEST; pt_oauth_token=OAUTH-TEST');
  const authCall = fetch.calls.find((c) => c.url.includes('graph.qq.com/oauth2.0/authorize'));
  assert.equal(authCall.opts.method, 'POST');
  const authForm = new URLSearchParams(authCall.opts.body);
  assert.equal(authForm.get('client_id'), '100497308');
  assert.equal(authForm.get('g_tk'), String(login.hash33('PSKEY-TEST', 5381)));
  const musicuCall = fetch.calls.find((c) => c.url.includes('u.y.qq.com/cgi-bin/musicu.fcg'));
  const musicuBody = JSON.parse(musicuCall.opts.body);
  assert.equal(musicuBody.req.module, 'QQConnectLogin.LoginServer');
  assert.equal(musicuBody.req.method, 'QQLogin');
  assert.equal(musicuBody.req.param.code, 'ABCDEF0123456789ABCDEF0123456789');
});

test('平台登录：QQ 扫码过期 / 未知 key / 回调域名非法 / 上游拒绝均返回中文错误且不泄露凭据', async () => {
  const expiredFetch = makeLoginFetch();
  expiredFetch.calls.length = 0;
  const origExpired = expiredFetch;
  const fetchExpired = async (url, opts) => {
    const u = String(url);
    if (u.includes('ptqrshow')) return origExpired(url, opts);
    return { status: 200, ok: true, headers: mkHeaders(), text: async () => "ptuiCB('65','0','','0','二维码已失效。', '')" };
  };
  const qr = login.createQqQrLogin({ fetch: fetchExpired });
  const s = await qr.start();
  const r = await qr.check(s.key);
  assert.equal(r.state, 'expired');
  assert.equal(r.code, 65);
  assert.equal(qr.pendingCount(), 0);
  const again = await qr.check('non-existent-key');
  assert.equal(again.state, 'expired');

  // 回调地址不是官方 check_sig 域名 → 拒绝
  const evilFetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('ptqrshow')) return makeLoginFetch()(url, opts);
    if (u.includes('ptqrlogin')) return { status: 200, ok: true, headers: mkHeaders(), text: async () => "ptuiCB('0','0','https://evil.example.com/check_sig?x=1','0','登录成功', '')" };
    return { status: 404, ok: false, headers: mkHeaders(), text: async () => '' };
  };
  const qrEvil = login.createQqQrLogin({ fetch: evilFetch });
  const se = await qrEvil.start();
  await assert.rejects(() => qrEvil.check(se.key), (e) => e instanceof AdapterError && e.code === 502 && /回调地址异常/.test(e.message));

  // 上游 QQLogin 拒绝 → 中文错误
  const rejectFetch = makeLoginFetch();
  const fetchReject = async (url, opts) => {
    if (String(url).includes('u.y.qq.com/cgi-bin/musicu.fcg')) return { status: 200, ok: true, headers: mkHeaders(), text: async () => JSON.stringify({ code: 0, req: { code: 20261, data: null } }) };
    return rejectFetch(url, opts);
  };
  const qrRej = login.createQqQrLogin({ fetch: fetchReject });
  const sr = await qrRej.start();
  await qrRej.check(sr.key);
  await qrRej.check(sr.key);
  await assert.rejects(() => qrRej.check(sr.key), (e) => e instanceof AdapterError && e.code === 502 && /被拒绝|无效/.test(e.message));
});

/* ---------------- 登录 IPC 与 Store 会话 ---------------- */

test('平台登录 IPC：Cookie 导入 / 状态 / 退出登录只操作本机 store，返回值不含原始 Cookie', async () => {
  const dir = tmpDir('studio-login-');
  const store = new Store(dir);
  store.setSession('MUSIC_U=ne; __csrf=c', { uid: 1, nickname: '网易云用户' });
  const handlers = {};
  login.registerPlatformLoginIpc((ch, fn) => { handlers[ch] = fn; }, { store });

  for (const ch of ['platform:loginStatus', 'platform:loginQr', 'platform:loginQrCheck', 'platform:loginCookie', 'platform:logout']) {
    assert.equal(typeof handlers[ch], 'function', ch);
  }
  const init = await handlers['platform:loginStatus']({ platform: 'qq' });
  assert.equal(init.loggedIn, false);
  assert.equal(init.profile, null);

  const res = await handlers['platform:loginCookie']({ platform: 'kugou', cookie: 'token=SECRET-KG; userid=12345678' });
  assert.equal(res.ok, true);
  assert.equal(res.loggedIn, true);
  assert.equal(res.profile.nickname, '酷狗用户 12***78');
  assert.ok(!JSON.stringify(res).includes('SECRET-KG'));
  assert.ok(!('cookie' in res));

  const st = await handlers['platform:loginStatus']({ platform: 'kugou' });
  assert.equal(st.loggedIn, true);
  assert.equal(st.method, 'cookie');
  assert.ok(!JSON.stringify(st).includes('SECRET-KG'));

  // 只影响酷狗，不影响网易云与其它平台
  assert.equal(store.loggedIn, true);
  assert.equal(store.getPlatformSession('qq'), null);
  const reloaded = new Store(dir);
  assert.equal(reloaded.getPlatformSession('kugou').cookie, 'token=SECRET-KG; userid=12345678');
  assert.equal(reloaded.getPlatformSession('kugou').method, 'cookie');
  assert.equal(reloaded.getPlatformSession('kugou').profile.nickname, '酷狗用户 12***78');

  await assert.rejects(() => handlers['platform:loginCookie']({ platform: 'qq', cookie: 'no-key=1' }), (e) => e instanceof AdapterError && e.code === 400 && /qm_keyst/.test(e.message));
  await assert.rejects(() => handlers['platform:loginCookie']({ platform: 'netease', cookie: 'MUSIC_U=1' }), (e) => e instanceof AdapterError && e.code === 404);
  await assert.rejects(() => handlers['platform:loginQr']({ platform: 'kugou' }), (e) => e instanceof AdapterError && e.code === 400 && /不支持扫码登录/.test(e.message));
  await assert.rejects(() => handlers['platform:logout']({ platform: 'unknown' }), (e) => e instanceof AdapterError && e.code === 404);

  const out = await handlers['platform:logout']({ platform: 'kugou' });
  assert.deepEqual(out, { ok: true, platform: 'kugou', loggedIn: false });
  assert.equal(store.getPlatformSession('kugou'), null);
  assert.equal(store.loggedIn, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('平台登录 IPC：QQ 扫码确认后写入 qr 会话并只返回脱敏 profile，异常返回中文 error 状态', async () => {
  const dir = tmpDir('studio-login-');
  const store = new Store(dir);
  const fakeService = {
    startQqQr: async () => ({ key: 'k1', image: 'data:image/png;base64,AAA', expiresIn: 300 }),
    checkQqQr: async (key) => {
      if (key === 'bad') throw new AdapterError('二维码状态响应异常', 502);
      return { state: 'confirmed', code: 0, cookie: 'uin=123456789; qm_keyst=SECRET-QQ', profile: { uid: '12***89', nickname: 'QQ 用户 12***89', avatarUrl: '' } };
    },
  };
  const handlers = {};
  login.registerPlatformLoginIpc((ch, fn) => { handlers[ch] = fn; }, { store, loginService: fakeService });
  const r = await handlers['platform:loginQrCheck']({ platform: 'qq', key: 'k1' });
  assert.equal(r.state, 'confirmed');
  assert.equal(r.profile.nickname, 'QQ 用户 12***89');
  assert.ok(!JSON.stringify(r).includes('SECRET-QQ'));
  const s = store.getPlatformSession('qq');
  assert.equal(s.cookie, 'uin=123456789; qm_keyst=SECRET-QQ');
  assert.equal(s.method, 'qr');
  const err = await handlers['platform:loginQrCheck']({ platform: 'qq', key: 'bad' });
  assert.equal(err.state, 'error');
  assert.match(err.message, /二维码状态响应异常/);
  fs.rmSync(dir, { recursive: true, force: true });
});

/* ---------------- 适配器 Cookie 白名单与已登录能力 ---------------- */

test('http：opts.cookie 仅发往白名单官方域名，子域名放行、伪装域名与第三方域名不放行', async () => {
  assert.equal(hostAllowedForCookie('https://c.y.qq.com/x', ['y.qq.com']), true);
  assert.equal(hostAllowedForCookie('https://y.qq.com/x', ['y.qq.com']), true);
  assert.equal(hostAllowedForCookie('https://evil-y.qq.com/x', ['y.qq.com']), false);
  assert.equal(hostAllowedForCookie('https://example.com/x', ['y.qq.com']), false);
  assert.equal(hostAllowedForCookie('https://qq.com.evil.example/x', ['qq.com']), false);
  assert.equal(hostAllowedForCookie('not a url', ['y.qq.com']), false);

  const seen = [];
  const http = createHttp({
    fetch: async (url, opts) => {
      seen.push({ url: String(url), headers: opts.headers });
      return { status: 200, ok: true, text: async () => '{}' };
    },
  });
  await http.request('https://c.y.qq.com/a', { cookie: 'uin=1; qm_keyst=K', cookieHosts: ['y.qq.com'] });
  await http.request('https://example.com/b', { cookie: 'uin=1; qm_keyst=K', cookieHosts: ['y.qq.com'] });
  await http.request('https://c.y.qq.com/c', { cookie: 'uin=1; qm_keyst=K', cookieHosts: ['y.qq.com'], headers: { Cookie: 'evil=1' } });
  await http.request('https://c.y.qq.com/d', { cookie: 'bad\nCookie: x=1', cookieHosts: ['y.qq.com'] });
  assert.equal(seen[0].headers.Cookie, 'uin=1; qm_keyst=K');
  assert.equal('Cookie' in seen[1].headers, false);
  assert.equal(seen[2].headers.Cookie, 'uin=1; qm_keyst=K');
  assert.equal('Cookie' in seen[3].headers, false);
});

test('QQ 适配器：登录后携带 Cookie 请求 UrlGetVkey 获取播放链接，失败返回中文提示', async () => {
  const calls = [];
  const fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    return {
      status: 200,
      ok: true,
      headers: mkHeaders(),
      text: async () => JSON.stringify({ code: 0, req_0: { code: 0, data: { sip: ['https://isure.stream.qqmusic.qq.com/'], midurlinfo: [{ purl: 'M500mid1.mp3?vkey=V1&guid=1429839143' }] } } }),
    };
  };
  // 未登录：不发送 Cookie，给出登录提示
  const anon = createPlatformAdapters({ fetch });
  await assert.rejects(() => anon.qq.songUrl('mid1'), (e) => e instanceof AdapterError && e.code === 401 && /登录/.test(e.message));
  assert.equal(calls.length, 0);

  const adapters = createPlatformAdapters({ fetch, cookies: { qq: 'uin=123456789; qm_keyst=QQ-KEY-TEST' } });
  const res = await adapters.qq.songUrl('mid1', { quality: 'exhigh' });
  assert.equal(res.url, 'https://isure.stream.qqmusic.qq.com/M500mid1.mp3?vkey=V1&guid=1429839143');
  assert.equal(res.platform, 'qq');
  assert.equal(res.loginUsed, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://u.y.qq.com/cgi-bin/musicu.fcg');
  assert.equal(calls[0].opts.headers.Cookie, 'uin=123456789; qm_keyst=QQ-KEY-TEST');
  const body = JSON.parse(calls[0].opts.body);
  assert.equal(body.req_0.module, 'music.vkey.GetVkey');
  assert.equal(body.req_0.method, 'UrlGetVkey');
  assert.deepEqual(body.req_0.param.filename, ['M800mid1.mp3']);
  assert.equal(body.comm.g_tk, (() => { let h = 5381; for (const ch of 'QQ-KEY-TEST') h += (h << 5) + ch.charCodeAt(0); return h & 0x7fffffff; })());

  // 上游拒绝（登录失效）
  const rejectFetch = async () => ({ status: 200, ok: true, headers: mkHeaders(), text: async () => JSON.stringify({ code: 0, req_0: { code: 1000, data: {} } }) });
  const rej = createPlatformAdapters({ fetch: rejectFetch, cookies: { qq: 'uin=1; qm_keyst=X' } });
  await assert.rejects(() => rej.qq.songUrl('mid1'), (e) => e instanceof AdapterError && e.code === 401 && /失效|无效/.test(e.message));

  // 无 purl（会员 / 版权受限）
  const emptyFetch = async () => ({ status: 200, ok: true, headers: mkHeaders(), text: async () => JSON.stringify({ code: 0, req_0: { code: 0, data: { sip: [], midurlinfo: [{ purl: '' }] } } }) });
  const empty = createPlatformAdapters({ fetch: emptyFetch, cookies: { qq: 'uin=1; qm_keyst=X' } });
  await assert.rejects(() => empty.qq.songUrl('mid1'), (e) => e instanceof AdapterError && e.code === 403 && /VIP|版权|过期/.test(e.message));
});

test('酷狗 / 酷我 / 汽水适配器：登录 Cookie 只随官方域名请求发送并按实测返回已登录能力', async () => {
  // 酷狗：带 Cookie 请求 getdata，返回 play_url
  const kgCalls = [];
  const kgFetch = async (url, opts = {}) => {
    kgCalls.push({ url: String(url), opts });
    return { status: 200, ok: true, headers: mkHeaders(), text: async () => JSON.stringify({ status: 1, err_code: 0, data: { play_url: 'https://webfs.tx.kugou.com/xx.mp3', privilege: 8 } }) };
  };
  const kg = createPlatformAdapters({ fetch: kgFetch, cookies: { kugou: 'token=KG-TOKEN; userid=42' } });
  const kgRes = await kg.kugou.songUrl('ABC123');
  assert.equal(kgRes.url, 'https://webfs.tx.kugou.com/xx.mp3');
  assert.equal(kgRes.loginUsed, true);
  assert.equal(kgCalls[0].opts.headers.Cookie, 'token=KG-TOKEN; userid=42');
  assert.equal(kgCalls[0].url.startsWith('https://wwwapi.kugou.com/'), true);
  // 登录但无 play_url → 中文降级
  const kgEmpty = createPlatformAdapters({
    fetch: async () => ({ status: 200, ok: true, headers: mkHeaders(), text: async () => JSON.stringify({ status: 0, err_code: 30020, data: { privilege: 0, play_url: '' } }) }),
    cookies: { kugou: 'token=KG-TOKEN; userid=42' },
  });
  await assert.rejects(() => kgEmpty.kugou.songUrl('ABC123'), (e) => e instanceof AdapterError && e.code === 403 && /VIP|过期/.test(e.message));

  // 酷我：匿名歌词 502；登录后携带 Cookie + csrf 请求 getLrc
  const kwCalls = [];
  const kwFetch = async (url, opts = {}) => {
    kwCalls.push({ url: String(url), opts });
    return { status: 200, ok: true, headers: mkHeaders(), text: async () => JSON.stringify({ code: 200, data: { lrc: '[00:01.00]你好\n[00:02.50]酷我' } }) };
  };
  const kwAnon = createPlatformAdapters({ fetch: kwFetch });
  await assert.rejects(() => kwAnon.kuwo.lyric('540844'), (e) => e instanceof AdapterError && e.code === 502 && /匿名/.test(e.message));
  const kw = createPlatformAdapters({ fetch: kwFetch, cookies: { kuwo: 'kw_token=KW-TOKEN; csrf=CSRF-TEST' } });
  const kwLrc = await kw.kuwo.lyric('540844');
  assert.match(kwLrc.raw, /\[00:01\.00\]你好/);
  const kwCall = kwCalls.find((c) => c.url.includes('/api/www/lyric/getLrc'));
  assert.equal(kwCall.opts.headers.Cookie, 'kw_token=KW-TOKEN; csrf=CSRF-TEST');
  assert.equal(kwCall.opts.headers.csrf, 'CSRF-TEST');
  assert.equal(kwCall.url.startsWith('https://www.kuwo.cn/'), true);

  // 汽水：带 Cookie 搜索 / 详情请求只发往 qishui.com / douyin.com 官方域名
  const sdCalls = [];
  const sdFetch = async (url, opts = {}) => {
    sdCalls.push({ url: String(url), opts });
    const u = String(url);
    if (u.includes('client/token/get')) return { status: 200, ok: true, headers: mkHeaders(), text: async () => JSON.stringify({ err_no: 0, client_token: 'tok-1', expires_time: 4102444800 }) };
    if (u.includes('/search/')) return { status: 200, ok: true, headers: mkHeaders(), text: async () => JSON.stringify({ err_no: 0, data: { result_groups: [] } }) };
    return { status: 200, ok: true, headers: mkHeaders(), text: async () => JSON.stringify({ status_code: 0, seo_track: { track: { id: '7711446756395255843', name: '晴天', duration: 172920, artists: [], album: {} } }, track_player: { video_model: '{"video_list":[]}' } }) };
  };
  const sd = createPlatformAdapters({ fetch: sdFetch, cookies: { soda: 'sessionid=SODA-SESSION; sid_tt=TT' } });
  await sd.soda.search('晴天');
  await sd.soda.songDetail('7711446756395255843');
  assert.ok(sdCalls.length >= 3);
  for (const c of sdCalls) {
    assert.equal(c.opts.headers.Cookie, 'sessionid=SODA-SESSION; sid_tt=TT');
    const host = new URL(c.url).hostname;
    assert.ok(/(^|\.)(qishui\.com|douyin\.com)$/.test(host), host);
  }
  // 未登录汽水不发送 Cookie
  const sdAnonCalls = [];
  const sdAnon = createPlatformAdapters({ fetch: async (url, opts = {}) => { sdAnonCalls.push({ url: String(url), opts }); return { status: 200, ok: true, headers: mkHeaders(), text: async () => JSON.stringify({ err_no: 0, client_token: 'tok', expires_time: 4102444800, data: { result_groups: [] } }) }; } });
  await sdAnon.soda.search('晴天');
  for (const c of sdAnonCalls) assert.equal(Object.keys(c.opts.headers || {}).some((k) => /^cookie$/i.test(k)), false);
});
