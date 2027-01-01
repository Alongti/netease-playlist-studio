'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createPlatformAdapters, platformCapabilities, registerPlatformAdapterIpc, AdapterError } = require('../electron/platform-adapters');

/** 构造假 fetch：handler 返回 { status, body }（body 为对象时序列化为 JSON，字符串原样返回） */
function makeFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts: opts || {} });
    const result = handler(url, opts || {});
    const body = typeof result.body === 'string' ? result.body : JSON.stringify(result.body || {});
    return {
      status: result.status || 200,
      ok: true,
      text: async () => body,
      headers: { get: () => 'application/json' },
    };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

function b64(text) {
  return Buffer.from(text, 'utf8').toString('base64');
}

/* ---------------- QQ 音乐 ---------------- */

test('QQ 适配器：搜索解析真实响应形状并归一化字段', async () => {
  const fetch = makeFetch(() => ({
    body: {
      code: 0,
      data: {
        song: {
          totalnum: 2,
          list: [
            { songmid: 'mid1', songname: '晴天', singer: [{ name: '周杰伦' }], albumname: '叶惠美', interval: 269, songid: 97773 },
            { songmid: 'mid2', songname: '稻香', singer: [{ name: '周杰伦' }], albumname: '魔杰座', interval: 223 },
          ],
        },
      },
    },
  }));
  const adapters = createPlatformAdapters({ fetch });
  const res = await adapters.qq.search('晴天');
  assert.equal(res.total, 2);
  const t = res.tracks[0];
  assert.equal(t.id, 'mid1');
  assert.equal(t.platform, 'qq');
  assert.equal(t.name, '晴天');
  assert.deepEqual(t.artists, ['周杰伦']);
  assert.equal(t.album, '叶惠美');
  assert.equal(t.durationMs, 269000);
});

test('QQ 适配器：歌词 base64 解码为原文与翻译', async () => {
  const raw = '[ti:晴天]\n[00:00.00]故事的小黄花';
  const trans = '[00:00.00]Flowers by the yellow wall';
  const fetch = makeFetch(() => ({ body: { retcode: 0, code: 0, lyric: b64(raw), trans: b64(trans) } }));
  const adapters = createPlatformAdapters({ fetch });
  const lrc = await adapters.qq.lyric('mid1');
  assert.equal(lrc.raw, raw);
  assert.equal(lrc.translated, trans);
});

test('QQ 适配器：播放链接 / 歌单返回中文降级错误，不伪造链接', async () => {
  const fetch = makeFetch(() => ({ body: {} }));
  const adapters = createPlatformAdapters({ fetch });
  await assert.rejects(() => adapters.qq.songUrl('mid1'), (e) => e instanceof AdapterError && e.code === 401 && /登录|会员/.test(e.message));
  await assert.rejects(() => adapters.qq.playlist('123'), (e) => e instanceof AdapterError && e.code === 501);
});

/* ---------------- 酷狗音乐 ---------------- */

test('酷狗适配器：搜索解析 songsearch v2 响应形状', async () => {
  const fetch = makeFetch(() => ({
    body: {
      status: 1,
      error_code: 0,
      data: {
        total: 1,
        lists: [
          { FileHash: 'hash1', HQFileHash: 'hq1', SongName: '晴天', SingerName: '周杰伦', AlbumName: '叶惠美', AlbumID: '8220', Duration: 269, Image: 'http://img/1.jpg' },
        ],
      },
    },
  }));
  const adapters = createPlatformAdapters({ fetch });
  const res = await adapters.kugou.search('晴天');
  assert.equal(res.total, 1);
  const t = res.tracks[0];
  assert.equal(t.id, 'hash1');
  assert.equal(t.platform, 'kugou');
  assert.equal(t.name, '晴天');
  assert.deepEqual(t.artists, ['周杰伦']);
  assert.equal(t.album, '叶惠美');
  assert.equal(t.durationMs, 269000);
  assert.equal(t.coverUrl, 'http://img/1.jpg');
});

test('酷狗适配器：匿名无 play_url 时拒绝播放，歌词 / 详情给出降级错误', async () => {
  const fetch = makeFetch(() => ({ body: { status: 0, err_code: 30020, data: { privilege: 0, play_url: '' } } }));
  const adapters = createPlatformAdapters({ fetch });
  await assert.rejects(() => adapters.kugou.songUrl('hash1'), (e) => e instanceof AdapterError && e.code === 403 && /登录|VIP/.test(e.message));
  await assert.rejects(() => adapters.kugou.lyric('hash1'), (e) => e instanceof AdapterError && e.code === 502);
  await assert.rejects(() => adapters.kugou.songDetail('hash1'), (e) => e instanceof AdapterError && e.code === 501);
});

/* ---------------- 酷我音乐 ---------------- */

const KUWO_SEARCH_BODY =
  "{'TOTAL':'2','abslist':[" +
  "{'MUSICRID':'MUSIC_51685512','SONGNAME':'晴天&nbsp;(KTV版伴奏)','ARTIST':'周杰伦','ALBUM':'叶惠美','DURATION':'269','ONLINE':'1','PAY':'0'}," +
  "{'MUSICRID':'540844','SONGNAME':'晴天','ARTIST':'周杰伦','ALBUM':'叶惠美','DURATION':'269','ONLINE':'1','PAY':'0'}]}";

test('酷我适配器：宽松解析旧版单引号文本搜索结果', async () => {
  const fetch = makeFetch(() => ({ body: KUWO_SEARCH_BODY }));
  const adapters = createPlatformAdapters({ fetch });
  const res = await adapters.kuwo.search('晴天');
  assert.equal(res.tracks.length, 2);
  const t = res.tracks[1];
  assert.equal(t.id, '540844');
  assert.equal(t.platform, 'kuwo');
  assert.equal(t.name, '晴天');
  assert.deepEqual(t.artists, ['周杰伦']);
  assert.equal(t.durationMs, 269000);
  assert.equal(res.tracks[0].name, '晴天 (KTV版伴奏)');
});

test('酷我适配器：antiserver 返回 URL 时放行，非 URL 返回 VIP / 无版权降级错误', async () => {
  const fetch = makeFetch((url) => ({ body: url.includes('MUSIC_540844') ? 'https://kw-bj.kuwo.cn/x/540844.mp3' : 'lack_track' }));
  const adapters = createPlatformAdapters({ fetch });
  const res = await adapters.kuwo.songUrl('540844');
  assert.equal(res.url, 'https://kw-bj.kuwo.cn/x/540844.mp3');
  assert.equal(res.platform, 'kuwo');
  await assert.rejects(() => adapters.kuwo.songUrl('bad- rid'), (e) => e instanceof AdapterError && e.code === 400);
  const blocked = makeFetch(() => ({ body: 'VIP ONLY' }));
  const blockedAdapters = createPlatformAdapters({ fetch: blocked });
  await assert.rejects(() => blockedAdapters.kuwo.songUrl('540844'), (e) => e instanceof AdapterError && e.code === 403 && /VIP|无版权/.test(e.message));
});

test('酷我适配器：歌词 / 详情返回中文降级错误', async () => {
  const fetch = makeFetch(() => ({ body: {} }));
  const adapters = createPlatformAdapters({ fetch });
  await assert.rejects(() => adapters.kuwo.lyric('540844'), (e) => e instanceof AdapterError && e.code === 502);
  await assert.rejects(() => adapters.kuwo.songDetail('540844'), (e) => e instanceof AdapterError && e.code === 501);
});

/* ---------------- 汽水音乐 ---------------- */

test('汽水适配器：所有能力关闭并返回 501 降级错误', async () => {
  const adapters = createPlatformAdapters({ fetch: makeFetch(() => ({ body: {} })) });
  assert.deepEqual(adapters.soda.capabilities, { search: false, songDetail: false, songUrl: false, lyric: false, playlist: false, login: false });
  await assert.rejects(() => adapters.soda.search('x'), (e) => e instanceof AdapterError && e.code === 501);
  await assert.rejects(() => adapters.soda.songUrl('1'), (e) => e instanceof AdapterError && e.code === 501);
  await assert.rejects(() => adapters.soda.lyric('1'), (e) => e instanceof AdapterError && e.code === 501);
});

/* ---------------- 错误归一化与安全约定 ---------------- */

test('适配器：网络错误 / 超时归一化为中文 AdapterError，请求不带 Cookie', async () => {
  const fetch = makeFetch(() => { throw new TypeError('fetch failed'); });
  const adapters = createPlatformAdapters({ fetch });
  await assert.rejects(() => adapters.qq.search('x'), (e) => e instanceof AdapterError && e.code === 502 && /网络连接失败/.test(e.message));

  const okFetch = makeFetch((url) => {
    if (url.includes('qq')) return { body: { code: 0, data: { song: { list: [] } } } };
    return { body: KUWO_SEARCH_BODY };
  });
  const adapters2 = createPlatformAdapters({ fetch: okFetch });
  await adapters2.qq.search('x');
  await adapters2.kuwo.search('x');
  for (const call of okFetch.calls) {
    const headers = call.opts.headers || {};
    assert.equal('cookie' in headers, false);
    assert.equal('Cookie' in headers, false);
  }
});

test('能力矩阵：与 platforms.js 元数据一致，未知平台全 false', () => {
  assert.deepEqual(platformCapabilities('qq'), { search: true, songDetail: true, songUrl: false, lyric: true, playlist: false, login: false });
  assert.deepEqual(platformCapabilities('kugou'), { search: true, songDetail: false, songUrl: false, lyric: false, playlist: false, login: false });
  assert.deepEqual(platformCapabilities('kuwo'), { search: true, songDetail: false, songUrl: true, lyric: false, playlist: false, login: false });
  assert.deepEqual(platformCapabilities('soda'), { search: false, songDetail: false, songUrl: false, lyric: false, playlist: false, login: false });
  assert.equal(platformCapabilities('unknown').search, false);
  // 内置平台从元数据兜底
  assert.equal(platformCapabilities('netease').search, true);
  assert.equal(platformCapabilities('local').songUrl, true);
});

/* ---------------- IPC 注册 ---------------- */

test('registerPlatformAdapterIpc：转发搜索 / 详情 / 链接 / 歌词，未知平台拒绝', async () => {
  const handlers = {};
  const handle = (channel, fn) => { handlers[channel] = fn; };
  const fetch = makeFetch(() => ({ body: KUWO_SEARCH_BODY }));
  const adapters = createPlatformAdapters({ fetch });
  registerPlatformAdapterIpc(handle, { adapters });

  assert.equal(typeof handlers['platform:adapterInfo'], 'function');
  const info = await handlers['platform:adapterInfo']();
  const ids = info.map((a) => a.id).sort();
  assert.deepEqual(ids, ['kugou', 'kuwo', 'qq', 'soda']);

  const res = await handlers['platform:search']({ platform: 'kuwo', keywords: '晴天' });
  assert.equal(res.tracks.length, 2);

  await assert.rejects(() => handlers['platform:search']({ platform: 'netease', keywords: 'x' }), (e) => e instanceof AdapterError && e.code === 404);
  await assert.rejects(() => handlers['platform:lyric']({ platform: 'kuwo', id: '540844' }), (e) => e instanceof AdapterError && e.code === 502);
});

/* ---------------- 主进程接线（R-028 集成） ---------------- */

test('适配器 IPC 通道已加入 preload 白名单，并在 ipc.js / player:url / player:lyric 接线', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const preload = fs.readFileSync(path.join(__dirname, '..', 'electron', 'preload.js'), 'utf8');
  const ipc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'ipc.js'), 'utf8');
  for (const ch of ['platform:adapterInfo', 'platform:search', 'platform:songDetail', 'platform:songUrl', 'platform:lyric']) {
    assert.ok(preload.includes(`'${ch}'`), `preload 缺少白名单通道 ${ch}`);
  }
  assert.match(ipc, /registerPlatformAdapterIpc\(handle/);
  // 统一播放 / 歌词入口对适配器平台走 adapterMap 转发（不再直接抛「尚未接入」）
  assert.match(ipc, /adapterMap\[platform\]\.songUrl/);
  assert.match(ipc, /adapterMap\[platform\]\.lyric/);
});
