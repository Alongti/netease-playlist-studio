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

const SODA_TOKEN = { err_no: 0, client_token: 'tok-1', expires_time: 4102444800 };
const SODA_SEARCH = {
  err_no: 0,
  data: {
    result_groups: [
      {
        id: 'tracks',
        has_more: true,
        data: [
          {
            entity: {
              track: {
                base_info: { id: '7711446756395255843', name: '晴天（杰伦）', duration_ms: 172920 },
                related_info: {
                  artist_links: [{ id: 'a1', name: '哇欣' }],
                  album_link: { id: 'al1', name: '晴天（杰伦）' },
                },
                display_info: {
                  cover_url: {
                    uri: 'tos-cn-v-2774c002/oMIZEDr',
                    template_prefix: 'tplv-b829550vbb',
                    urls: ['https://p3-luna.douyinpic.com/img/'],
                  },
                },
              },
            },
          },
        ],
      },
    ],
  },
};
const SODA_VIDEO_MODEL_FREE = JSON.stringify({
  video_list: [
    { main_url: 'https://v95-sz-luna.douyinvod.com/a/plain-low.m4a', encrypt_info: null, video_meta: { quality: 'medium', bitrate: 65471, size: 1465177, vtype: 'm4a', codec_type: 'aac' } },
    { main_url: 'https://v95-sz-luna.douyinvod.com/a/plain-high.m4a', video_meta: { quality: 'highest', bitrate: 257505, size: 5762757, vtype: 'm4a', codec_type: 'aac' } },
  ],
});
function seoBody({ id = '7711446756395255843', duration = 172920, videoModel = SODA_VIDEO_MODEL_FREE, lyric = '[16389,3639]<0,421,0>雨<960,421,0>下<1480,331,0>了\n[20700,2000]<0,300,0>一<300,300,0>整<600,300,0>夜', limitedFree = null } = {}) {
  return {
    status_info: { log_id: 'log', now: 1798823538 },
    lyric: { content: lyric, type: 'krc' },
    seo_track: {
      track: {
        id,
        name: '晴天（杰伦）',
        duration,
        artists: [{ id: 'a1', name: '哇欣' }, { id: 'a2', name: '霖' }],
        album: { id: 'al1', name: '晴天（杰伦）', url_cover: { uri: 'tos-cn-v-2774c002/cover', template_prefix: 'tplv-b829550vbb', urls: ['https://p3-luna.douyinpic.com/img/'] } },
        limited_free_info: limitedFree,
      },
    },
    track_player: { expire_at: 1798909869, video_model: videoModel },
  };
}
function makeSodaFetch(route) {
  return makeFetch((url) => {
    if (url.includes('open.qishui.com') && url.includes('client/token/get')) return { body: SODA_TOKEN };
    if (url.includes('open.douyin.com') && url.includes('/search/')) return { body: SODA_SEARCH };
    if (url.includes('beta-luna.douyin.com')) return { body: route ? route(url) : seoBody() };
    return { body: {} };
  });
}

test('汽水适配器：匿名令牌 + 车机搜索，归一化歌名 / 歌手 / 专辑 / 封面 / 时长', async () => {
  const fetch = makeSodaFetch();
  const adapters = createPlatformAdapters({ fetch });
  assert.deepEqual(adapters.soda.capabilities, { search: true, songDetail: true, songUrl: true, lyric: true, playlist: false, login: true });
  const res = await adapters.soda.search('晴天 周杰伦', { limit: 30 });
  assert.equal(res.total, 1);
  assert.equal(res.hasMore, true);
  const t = res.tracks[0];
  assert.equal(t.id, '7711446756395255843');
  assert.equal(t.platform, 'soda');
  assert.equal(t.name, '晴天（杰伦）');
  assert.deepEqual(t.artists, ['哇欣']);
  assert.equal(t.album, '晴天（杰伦）');
  assert.equal(t.durationMs, 172920);
  assert.equal(t.coverUrl, 'https://p3-luna.douyinpic.com/img/tos-cn-v-2774c002/oMIZEDr~tplv-b829550vbb-resize:960:960.png');

  const tokenCall = fetch.calls.find((c) => c.url.includes('client/token/get'));
  assert.ok(tokenCall.url.includes('trigger_type=cold_start'));
  assert.equal(tokenCall.opts.headers['User-Agent'], 'LunaOpenSDK/1.0.10');
  const searchCall = fetch.calls.find((c) => c.url.includes('/search/'));
  assert.equal(searchCall.opts.method, 'POST');
  assert.equal(searchCall.opts.headers['access-token'], 'tok-1');
  const sent = JSON.parse(searchCall.opts.body);
  assert.equal(sent.q, '晴天 周杰伦');
  assert.equal(sent.search_type, 'track');
  assert.equal(sent.cursor, '0');
  assert.deepEqual(sent.common_params, {});
  for (const call of fetch.calls) {
    assert.equal(Object.keys(call.opts.headers || {}).some((k) => /^cookie$/i.test(k)), false);
  }
});

test('汽水适配器：seo_track 详情与逐字歌词转标准 LRC 时间轴', async () => {
  const adapters = createPlatformAdapters({ fetch: makeSodaFetch() });
  const detail = await adapters.soda.songDetail('7711446756395255843');
  assert.equal(detail.id, '7711446756395255843');
  assert.equal(detail.name, '晴天（杰伦）');
  assert.deepEqual(detail.artists, ['哇欣', '霖']);
  assert.equal(detail.album, '晴天（杰伦）');
  assert.equal(detail.albumId, 'al1');
  assert.equal(detail.durationMs, 172920);
  assert.equal(detail.coverUrl, 'https://p3-luna.douyinpic.com/img/tos-cn-v-2774c002/cover~tplv-b829550vbb-resize:960:960.png');
  assert.equal(detail.trialOnly, false);

  const lrc = await adapters.soda.lyric('7711446756395255843');
  assert.equal(lrc.raw, '[00:16.38]雨下了\n[00:20.70]一整夜');
  assert.equal(lrc.translated, '');
});

test('汽水适配器：songUrl 优选明文高码率 m4a；会员曲目标记试听片段；CENC 加密档位跳过并中文降级', async () => {
  const vipModel = JSON.stringify({
    video_list: [{ main_url: 'https://v95-sz-luna.douyinvod.com/a/trial.m4a', encrypt_info: null, video_meta: { quality: 'higher', bitrate: 129640, size: 972318, vtype: 'm4a' } }],
  });
  const encOnly = JSON.stringify({
    video_list: [{ main_url: 'https://v95-sz-luna.douyinvod.com/a/enc.m4a', encrypt_info: { encrypt: true, encryption_method: 'cenc-aes-ctr', kid: 'k1', spade_a: 'c2E' }, gear_des_key: 'gk', video_meta: { quality: 'higher', bitrate: 129640, size: 3000000 } }],
  });
  const mixed = JSON.stringify({
    video_list: [
      { main_url: 'https://v95-sz-luna.douyinvod.com/a/enc-lossless.m4a', encrypt_info: { encrypt: true, encryption_method: 'cenc-aes-ctr' }, video_meta: { quality: 'lossless', bitrate: 260000, size: 6000000 } },
      { main_url: 'https://v95-sz-luna.douyinvod.com/a/plain-ok.m4a', encrypt_info: null, video_meta: { quality: 'medium', bitrate: 65000, size: 2000000 } },
    ],
  });
  const fetch = makeSodaFetch((url) => {
    if (url.includes('track_id=7711446756395255843')) return seoBody();
    if (url.includes('track_id=7491214858278995969')) return seoBody({ id: '7491214858278995969', duration: 195000, videoModel: vipModel, limitedFree: { expire_time: 1 } });
    if (url.includes('track_id=7000000000000000001')) return seoBody({ id: '7000000000000000001', duration: 200000, videoModel: encOnly });
    if (url.includes('track_id=7000000000000000002')) return seoBody({ id: '7000000000000000002', duration: 200000, videoModel: mixed });
    if (url.includes('track_id=7000000000000000003')) return seoBody({ id: '7000000000000000003', duration: 200000, videoModel: JSON.stringify({ video_list: [] }) });
    if (url.includes('track_id=7000000000000000004')) return seoBody({ id: '7000000000000000004', duration: 200000, videoModel: JSON.stringify({ video_list: [{ main_url: 'http://evil.example.com/x.m4a', video_meta: { bitrate: 128000, size: 3000000 } }] }) });
    return seoBody();
  });
  const adapters = createPlatformAdapters({ fetch });

  const free = await adapters.soda.songUrl('7711446756395255843');
  assert.equal(free.url, 'https://v95-sz-luna.douyinvod.com/a/plain-high.m4a');
  assert.equal(free.platform, 'soda');
  assert.equal(free.quality, 'standard');
  assert.equal(free.br, 257505);
  assert.equal(free.trial, false);
  assert.equal(free.qualityLabel, '汽水 · 匿名可播 (AAC)');

  const vip = await adapters.soda.songUrl('7491214858278995969');
  assert.equal(vip.trial, true);
  assert.equal(vip.qualityLabel, '汽水 · 官方试听片段');
  assert.match(vip.trialMessage, /会员.*试听/);

  const mixedRes = await adapters.soda.songUrl('7000000000000000002');
  assert.equal(mixedRes.url, 'https://v95-sz-luna.douyinvod.com/a/plain-ok.m4a');

  await assert.rejects(() => adapters.soda.songUrl('7000000000000000001'), (e) => e instanceof AdapterError && e.code === 403 && /CENC|加密/.test(e.message));
  await assert.rejects(() => adapters.soda.songUrl('7000000000000000003'), (e) => e instanceof AdapterError && e.code === 403 && /会员|版权|公开音频/.test(e.message));
  await assert.rejects(() => adapters.soda.songUrl('7000000000000000004'), (e) => e instanceof AdapterError && e.code === 403);
});

test('汽水适配器：client_token 失效错误码自动刷新并只重试一次', async () => {
  let tokenCount = 0;
  let searchCount = 0;
  const fetch = makeFetch((url) => {
    if (url.includes('client/token/get')) {
      tokenCount += 1;
      return { body: { err_no: 0, client_token: 'tok-' + tokenCount, expires_time: 4102444800 } };
    }
    searchCount += 1;
    return { body: searchCount === 1 ? { err_no: 28001008 } : SODA_SEARCH };
  });
  const adapters = createPlatformAdapters({ fetch });
  const res = await adapters.soda.search('晴天');
  assert.equal(res.tracks.length, 1);
  assert.equal(tokenCount, 2);
  assert.equal(searchCount, 2);
  const searches = fetch.calls.filter((c) => c.url.includes('/search/'));
  assert.equal(searches[0].opts.headers['access-token'], 'tok-1');
  assert.equal(searches[1].opts.headers['access-token'], 'tok-2');

  let token2 = 0;
  let search2 = 0;
  const alwaysExpired = makeFetch((url) => {
    if (url.includes('client/token/get')) { token2 += 1; return { body: { err_no: 0, client_token: 'tok-' + token2, expires_time: 4102444800 } }; }
    search2 += 1;
    return { body: { err_no: 28001008 } };
  });
  const adapters2 = createPlatformAdapters({ fetch: alwaysExpired });
  await assert.rejects(() => adapters2.soda.search('晴天'), (e) => e instanceof AdapterError && e.code === 502 && /28001008/.test(e.message));
  assert.equal(token2, 2);
  assert.equal(search2, 2);
});

test('汽水适配器：参数校验 / 不存在曲目 / 歌单降级均返回中文 AdapterError', async () => {
  const fetch = makeSodaFetch((url) => {
    if (url.includes('track_id=9999999999999999999')) return { status_code: 1000004, status_info: { status_msg: 'ERR_INVALID_PARAM' } };
    return seoBody();
  });
  const adapters = createPlatformAdapters({ fetch });
  await assert.rejects(() => adapters.soda.search('   '), (e) => e instanceof AdapterError && e.code === 400 && /搜索关键词/.test(e.message));
  await assert.rejects(() => adapters.soda.songDetail('abc'), (e) => e instanceof AdapterError && e.code === 400);
  await assert.rejects(() => adapters.soda.songUrl('1; DROP'), (e) => e instanceof AdapterError && e.code === 400);
  await assert.rejects(() => adapters.soda.lyric('9999999999999999999'), (e) => e instanceof AdapterError && e.code === 404 && /没有找到/.test(e.message));
  await assert.rejects(() => adapters.soda.playlist('7605529263459024936'), (e) => e instanceof AdapterError && e.code === 501 && /歌单/.test(e.message));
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
  assert.deepEqual(platformCapabilities('qq'), { search: true, songDetail: true, songUrl: false, lyric: true, playlist: false, login: true });
  assert.deepEqual(platformCapabilities('kugou'), { search: true, songDetail: false, songUrl: false, lyric: false, playlist: false, login: true });
  assert.deepEqual(platformCapabilities('kuwo'), { search: true, songDetail: false, songUrl: true, lyric: false, playlist: false, login: true });
  assert.deepEqual(platformCapabilities('soda'), { search: true, songDetail: true, songUrl: true, lyric: true, playlist: false, login: true });
  assert.deepEqual(platformCapabilities('qq', { loggedIn: true }), { search: true, songDetail: true, songUrl: true, lyric: true, playlist: false, login: true });
  assert.deepEqual(platformCapabilities('kugou', { loggedIn: true }).songUrl, true);
  assert.deepEqual(platformCapabilities('soda', { loggedIn: true }).songUrl, true);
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

test('http：自定义 headers 可覆盖 UA / 附带协议头，但 Cookie / Set-Cookie 一律丢弃', async () => {
  const { createHttp } = require('../electron/adapters/http');
  let seen = null;
  const http = createHttp({
    fetch: async (url, opts) => {
      seen = opts;
      return { status: 200, ok: true, text: async () => '{}' };
    },
  });
  await http.request('https://example.com/x', {
    method: 'POST',
    body: '{}',
    headers: { Cookie: 'sid=secret', 'set-cookie': 'x=1', 'X-Custom': '1', 'User-Agent': 'UA-Custom', 'access-token': 'anon-token' },
  });
  assert.equal(seen.method, 'POST');
  assert.equal(seen.headers['User-Agent'], 'UA-Custom');
  assert.equal(seen.headers['X-Custom'], '1');
  assert.equal(seen.headers['access-token'], 'anon-token');
  assert.equal(Object.keys(seen.headers).some((k) => /^(cookie|set-cookie)$/i.test(k)), false);
});

test('汽水接入接线：渲染层在线搜索 / 歌词来源 / 平台文案与 IPC 质量文案', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const app = read('renderer/app.js');
  const html = read('renderer/index.html');
  const ipc = read('electron/ipc.js');
  assert.match(app, /ADAPTER_PLATFORM_IDS = \['qq', 'kugou', 'kuwo', 'soda'\]/);
  assert.match(app, /soda: '汽水音乐歌词'/);
  assert.match(app, /r\.trialMessage/);
  // 汽水音乐特殊性告知：切换 toast / 能力弹窗 / 音乐库在线搜索提示位 / 搜索 toast
  assert.match(app, /SODA_NOTICE_FALLBACK = '因汽水音乐平台特殊性，完整使用需登录汽水官方账号/);
  assert.match(app, /function updateLibSearchNotice\(\)/);
  assert.match(app, /p && p\.notice\) toast\(p\.notice/);
  assert.match(app, /if \(plat === 'soda'\) toast\('汽水音乐：支持搜索/);
  assert.ok(html.includes('id="lib-search-notice"'));
  assert.ok(html.includes('因汽水音乐平台特殊性，完整使用需登录汽水官方账号'));
  assert.ok(html.includes('不支持扫码登录、可导入官方 Cookie 保存账号态'));
  assert.ok(html.includes('QQ 音乐支持 QQ 扫码或导入 Cookie 登录'));
  assert.ok(!html.includes('暂不提供汽水登录'));
  assert.ok(html.includes('本地音乐免登录；网易云音乐支持扫码登录'));
  assert.ok(html.includes('酷狗、酷我、汽水音乐支持导入官方网页 Cookie 登录'));
  assert.match(ipc, /res\.qualityLabel \|\| \(res\.quality === 'standard'/);
  // 第三方平台登录接线：preload 白名单 / ipc 注册 / 渲染层按钮与弹窗
  const preload = read('electron/preload.js');
  for (const ch of ['platform:loginStatus', 'platform:loginQr', 'platform:loginQrCheck', 'platform:loginCookie', 'platform:logout']) {
    assert.ok(preload.includes(`'${ch}'`), `preload 缺少白名单通道 ${ch}`);
  }
  assert.match(ipc, /registerPlatformLoginIpc\(handle, \{ store \}\)/);
  assert.match(app, /function openAdapterLoginModal\(/);
  assert.match(app, /function adapterLogout\(/);
  assert.match(app, /data-platform-act="adapter-login"/);
  assert.match(app, /data-platform-act="adapter-logout"/);
  assert.match(app, /call\('platform:loginCookie', \{ platform: p\.id, cookie: v \}\)/);
  assert.match(app, /call\('platform:logout', \{ platform: p\.id \}\)/);
  assert.match(app, /call\('platform:loginQr', \{ platform: p\.id \}\)/);
  assert.match(app, /call\('platform:loginQrCheck', \{ platform: p\.id, key: session\.key \}\)/);
});
