'use strict';

// 网易云业务接口封装：读取走本地 NeteaseCloudMusicApi（127.0.0.1:3000），
// 写入（建歌单 / 加歌 / 删除）走 weapi 加密直连 music.163.com。

const { weapi } = require('./weapi');
const { parseWikiSummary, chunk } = require('./util');

let API_BASE = 'http://127.0.0.1:3000';
const MUSIC_BASE = 'https://music.163.com';
const TIMEOUT_MS = 30000;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

class NeteaseError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'NeteaseError';
    this.code = code === undefined ? -1 : code;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function requireCookie(cookie) {
  if (!cookie || !/MUSIC_U=/.test(cookie)) {
    throw new NeteaseError('需要登录：请先扫码登录网易云账号', 301);
  }
}

/**
 * 访问本地 NeteaseCloudMusicApi。
 * @param {string} route 例如 '/user/playlist'
 * @param {Record<string, string|number|undefined>} params
 * @param {string} [cookie]
 */
async function apiGet(route, params = {}, cookie = '') {
  const url = new URL(route, API_BASE);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  if (cookie) url.searchParams.set('cookie', cookie);
  if (!url.searchParams.has('timestamp')) url.searchParams.set('timestamp', String(Date.now()));
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new NeteaseError('本地接口服务不可用，请重启应用后重试（' + (e && e.message ? e.message : e) + '）', 502);
  }
  if (!res.ok) throw new NeteaseError(`本地接口 HTTP ${res.status}`, res.status);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new NeteaseError('本地接口返回了无法解析的内容: ' + text.slice(0, 120), 500);
  }
}

function getCsrf(cookie) {
  const m = String(cookie || '').match(/(?:^|;\s*)__csrf=([^;]+)/);
  return m ? m[1] : '';
}

/**
 * 直连 music.163.com 的 weapi 写接口。
 * @param {string} path 例如 'playlist/create'
 * @param {Record<string, unknown>} data
 * @param {string} cookie
 */
async function weapiPost(path, data, cookie) {
  requireCookie(cookie);
  const csrf = getCsrf(cookie);
  const enc = weapi({ ...data, csrf_token: csrf });
  const url = `${MUSIC_BASE}/weapi/${path}?csrf_token=${encodeURIComponent(csrf)}`;
  const body = `params=${encodeURIComponent(enc.params)}&encSecKey=${encodeURIComponent(enc.encSecKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: 'https://music.163.com/',
      'User-Agent': UA,
      Cookie: cookie,
    },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new NeteaseError('网易云返回了无法解析的内容（HTTP ' + res.status + '）', res.status);
  }
}

/** 账号信息（校验 Cookie 是否有效） */
async function account(cookie) {
  const j = await apiGet('/user/account', {}, cookie);
  if (j.code !== 200 || !j.account || !j.account.id) {
    throw new NeteaseError('登录状态已失效，请重新扫码登录', 301);
  }
  return {
    uid: j.account.id,
    nickname: (j.profile && j.profile.nickname) || '',
    avatarUrl: (j.profile && j.profile.avatarUrl) || '',
  };
}

/** 用户歌单（含我喜欢的音乐、自建、收藏） */
async function userPlaylists(cookie, uid) {
  requireCookie(cookie);
  const j = await apiGet('/user/playlist', { uid, limit: 1000, offset: 0 }, cookie);
  if (j.code !== 200 || !Array.isArray(j.playlist)) {
    throw new NeteaseError('获取歌单列表失败：' + (j.message || j.msg || j.code), j.code);
  }
  return j.playlist.map((p) => ({
    id: p.id,
    name: p.name,
    trackCount: p.trackCount,
    subscribed: Boolean(p.subscribed),
    specialType: p.specialType || 0,
    privacy: p.privacy || 0,
    creatorId: p.creator && p.creator.userId,
    creator: (p.creator && p.creator.nickname) || '',
    coverImgUrl: p.coverImgUrl || '',
    updateTime: p.updateTime || 0,
  }));
}

/** 歌单详情 + 全部曲目 */
async function playlistDetail(pid, cookie = '') {
  const j = await apiGet('/playlist/detail', { id: pid }, cookie);
  if (j.code !== 200 || !j.playlist) {
    throw new NeteaseError('获取歌单失败（ID ' + pid + '）：' + (j.message || j.msg || j.code), j.code);
  }
  const pl = j.playlist;
  const tracks = (pl.tracks || []).map((t) => ({
    id: t.id,
    name: t.name,
    artists: (t.ar || t.artists || []).map((a) => a.name).filter(Boolean),
    album: (t.al && t.al.name) || (t.album && t.album.name) || '',
    durationMs: t.dt || 0,
    publishTime: t.publishTime || 0,
    fee: t.fee || 0,
  }));
  return {
    info: {
      id: pl.id,
      name: pl.name,
      trackCount: pl.trackCount || tracks.length,
      creator: (pl.creator && pl.creator.nickname) || '',
      creatorId: (pl.creator && pl.creator.userId) || 0,
      coverImgUrl: pl.coverImgUrl || '',
      description: pl.description || '',
      privacy: pl.privacy || 0,
      subscribed: Boolean(pl.subscribed),
      specialType: pl.specialType || 0,
    },
    tracks,
  };
}

/** 歌曲百科标签：曲风 / 推荐标签 / 语种 / BPM */
async function wikiSummary(songId, cookie = '') {
  const j = await apiGet('/song/wiki/summary', { id: songId }, cookie);
  return parseWikiSummary(j);
}

/**
 * 新建歌单。
 * @returns {Promise<{id:number|string}>}
 */
async function createPlaylist(name, cookie) {
  const clean = String(name || '').trim();
  if (!clean) throw new NeteaseError('请输入新歌单名称', 400);
  if (clean.length > 40) throw new NeteaseError('歌单名称最长 40 个字符', 400);
  const j = await weapiPost('playlist/create', { name: clean }, cookie);
  const id = j.id || (j.playlist && j.playlist.id) || (j.result && j.result.id);
  if (!id) throw new NeteaseError('新建歌单失败：' + (j.message || j.msg || ('code=' + j.code)), j.code);
  return { id };
}

/**
 * 向歌单追加歌曲（200 首一批，批间等待降低风控概率）。
 * @returns {Promise<{added:number, failed:number}>}
 */
async function addTracks(pid, trackIds, cookie, onProgress) {
  const ids = (trackIds || []).map(Number).filter((x) => Number.isFinite(x));
  if (!ids.length) return { added: 0, failed: 0 };
  const batches = chunk(ids, 200);
  let added = 0;
  let failed = 0;
  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    const payload = {
      id: String(pid),
      tracks: batch.join(','),
      pid: String(pid),
      trackIds: JSON.stringify(batch),
      op: 'add',
    };
    let ok = false;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      const j = await weapiPost('playlist/manipulate/tracks', payload, cookie);
      if (Number(j.code) === 200) ok = true;
      else if (attempt === 0) await sleep(800);
      else failed += batch.length;
    }
    if (ok) added += batch.length;
    if (onProgress) onProgress({ done: Math.min((i + 1) * 200, ids.length), total: ids.length });
    if (i < batches.length - 1) await sleep(400);
  }
  return { added, failed };
}

/** 删除歌单（用于清理自检歌单，界面默认不暴露） */
async function deletePlaylist(pid, cookie) {
  const j = await weapiPost('playlist/remove', { ids: `[${Number(pid)}]` }, cookie);
  return j;
}

/** 把接口返回的歌曲对象整理成统一结构 */
function normalizeSong(s, fallback = {}) {
  const src = s || {};
  const ar = src.ar || src.artists || [];
  const al = src.al || src.album || {};
  return {
    id: Number(src.id || fallback.id),
    name: src.name || fallback.name || '',
    artists: ar.map((a) => a && a.name).filter(Boolean),
    album: al.name || fallback.album || '',
    coverUrl: al.picUrl || fallback.coverUrl || '',
    durationMs: Number(src.dt || src.duration || fallback.durationMs || 0),
    publishTime: Number(src.publishTime || fallback.publishTime || 0),
    fee: Number(src.fee || 0),
  };
}

/**
 * 搜索歌曲（/cloudsearch type=1）。
 * @returns {Promise<{total:number, tracks:Array}>}
 */
async function searchSongs(keywords, { limit = 20, offset = 0, cookie = '' } = {}) {
  const kw = String(keywords || '').trim();
  if (!kw) throw new NeteaseError('请输入搜索关键词', 400);
  const lim = Math.min(50, Math.max(1, Number(limit) || 20));
  const off = Math.max(0, Number(offset) || 0);
  const j = await apiGet('/cloudsearch', { keywords: kw, type: 1, limit: lim, offset: off }, cookie);
  const songs = (j.result && j.result.songs) || [];
  const tracks = songs.map((s) => normalizeSong(s)).filter((t) => t.id > 0);
  return { total: Number((j.result && j.result.songCount) || tracks.length), tracks };
}

/** 批量获取歌曲详情（含发行时间 publishTime） */
async function songDetailSongs(ids, cookie = '') {
  const list = (ids || []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (!list.length) return [];
  const out = [];
  for (const part of chunk(list, 200)) {
    const j = await apiGet('/song/detail', { ids: part.join(',') }, cookie);
    if (Array.isArray(j.songs)) out.push(...j.songs);
  }
  return out;
}

/**
 * 批量查询歌曲发行年份。
 * @returns {Promise<Record<string, number>>} songId → year
 */
async function songYearMap(ids, cookie = '') {
  const songs = await songDetailSongs(ids, cookie);
  const map = {};
  for (const s of songs) {
    const pt = Number(s.publishTime || (s.al && s.al.publishTime) || 0);
    if (pt > 0) {
      const y = new Date(pt).getFullYear();
      if (y >= 1900 && y <= 2100) map[String(s.id)] = y;
    }
  }
  return map;
}

/** 红心写操作权限判定（纯函数，便于测试）：预留平台 / 未登录均为只读降级 */
function likePermission(platform, loggedIn) {
  if (platform !== 'netease') return { readOnly: true, unsupported: true, message: '该平台红心操作尚未接入' };
  if (!loggedIn) return { readOnly: true, reason: '请先扫码登录网易云账号' };
  return { readOnly: false };
}

/** 归一化歌曲详情（供详情页使用；计数字段缺失时为 null，不填假值） */
function normalizeDetailSong(raw, extra = {}) {
  const src = raw || {};
  const ar = src.ar || src.artists || [];
  const al = src.al || src.album || {};
  const pt = Number(src.publishTime || (al && al.publishTime) || extra.publishTime || 0);
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  return {
    id: Number(src.id || extra.id),
    name: src.name || extra.name || '',
    artists: ar.map((a) => a && a.name).filter(Boolean),
    album: al.name || extra.album || '',
    albumId: Number(al.id || extra.albumId || 0),
    coverUrl: al.picUrl || extra.coverUrl || '',
    durationMs: Number(src.dt || src.duration || extra.durationMs || 0),
    publishTime: pt,
    year: pt > 0 ? new Date(pt).getFullYear() : null,
    likedCount: num(extra.likedCount),
    likedCountDesc: extra.likedCountDesc || '',
    commentCount: num(extra.commentCount),
    shareCount: num(extra.shareCount),
    liked: extra.liked == null ? null : Boolean(extra.liked),
    loggedIn: Boolean(extra.loggedIn),
  };
}

/** 歌曲红心数量（/song/red/count，匿名可读） */
async function songRedCount(id, cookie = '') {
  const sid = Number(id);
  if (!(sid > 0)) throw new NeteaseError('歌曲 ID 不合法', 400);
  const j = await apiGet('/song/red/count', { id: sid }, cookie);
  const d = (j && j.data) || {};
  return {
    likedCount: Number.isFinite(Number(d.count)) ? Number(d.count) : null,
    likedCountDesc: d.countDesc || '',
  };
}

/** 当前账号是否喜欢这些歌曲（/song/like/check，需登录） */
async function songLikeCheck(ids, cookie = '') {
  const list = (ids || []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (!list.length) throw new NeteaseError('歌曲 ID 不合法', 400);
  const j = await apiGet('/song/like/check', { ids: list.join(',') }, cookie);
  const checked = Array.isArray(j.checked) ? j.checked.map(Number) : [];
  return { code: Number(j.code), checked };
}

/** 红心 / 取消红心（/radio/like weapi，需登录；失败由调用方降级回滚） */
async function songLike(id, like, cookie) {
  const sid = Number(id);
  if (!(sid > 0)) throw new NeteaseError('歌曲 ID 不合法', 400);
  const j = await weapiPost('radio/like', { trackId: sid, like: Boolean(like), alg: 'itembased', time: '3' }, cookie);
  return { code: Number(j.code), message: j.message || j.msg || '' };
}

/** 歌曲评论（/comment/music，热门 + 最新） */
async function songComments(id, cookie = '', limit = 20, offset = 0) {
  const sid = Number(id);
  if (!(sid > 0)) throw new NeteaseError('歌曲 ID 不合法', 400);
  const j = await apiGet(
    '/comment/music',
    { id: sid, limit: Math.min(50, Math.max(1, Number(limit) || 20)), offset: Math.max(0, Number(offset) || 0) },
    cookie,
  );
  const mapC = (c) => {
    if (!c) return null;
    return {
      id: Number(c.commentId),
      user: (c.user && c.user.nickname) || '',
      avatar: (c.user && c.user.avatarUrl) || '',
      content: c.content || '',
      timeStr: c.timeStr || '',
      likedCount: Number(c.likedCount) || 0,
    };
  };
  return {
    total: Number(j.total) || 0,
    comments: (j.comments || []).map(mapC).filter(Boolean),
    hot: (j.hotComments || []).map(mapC).filter(Boolean),
  };
}

/** 歌词（原文 + 翻译） */
async function lyric(id, cookie = '') {
  const j = await apiGet('/lyric', { id }, cookie);
  return {
    raw: (j.lrc && j.lrc.lyric) || '',
    translated: (j.tlyric && j.tlyric.lyric) || '',
  };
}

/** 搜索歌手 */
async function searchArtists(keywords, { limit = 5, cookie = '' } = {}) {
  const kw = String(keywords || '').trim();
  if (!kw) throw new NeteaseError('请输入歌手名', 400);
  const j = await apiGet('/search', { keywords: kw, type: 100, limit: Math.min(20, Math.max(1, Number(limit) || 5)) }, cookie);
  const list = (j.result && j.result.artists) || [];
  return list.map((a) => ({
    id: Number(a.id),
    name: a.name || '',
    alias: (a.alias || []).join(' / '),
    avatar: a.picUrl || a.img1v1Url || '',
    albumSize: a.albumSize || 0,
  }));
}

/** 歌手热门歌曲（/artists 的 hotSongs） */
async function artistHotSongs(artistId, cookie = '') {
  const j = await apiGet('/artists', { id: artistId }, cookie);
  const hot = (j.hotSongs || []).map((s) => normalizeSong(s));
  return {
    artist: { id: Number(j.artist && j.artist.id), name: (j.artist && j.artist.name) || '', avatar: (j.artist && j.artist.img1v1Url) || '' },
    songs: hot,
  };
}

/** 排行榜列表（/toplist） */
async function toplist(cookie = '') {
  const j = await apiGet('/toplist', {}, cookie);
  return (j.list || []).map((t) => ({
    id: Number(t.id),
    name: t.name || '',
    updateFrequency: t.updateFrequency || '',
    coverUrl: t.coverImgUrl || '',
    trackCount: t.trackCount || 0,
  }));
}

/**
 * 最近播放的歌曲（/record/recent/song，实测固定返回最多 300 条，已按 playTime 倒序）。
 * @returns {Promise<Array>} 归一化歌曲 + playTime，按播放时间倒序
 */
async function recentSongs(cookie, limit = 100) {
  requireCookie(cookie);
  const j = await apiGet('/record/recent/song', { limit: 100 }, cookie);
  if (j.code !== 200 || !j.data || !Array.isArray(j.data.list)) {
    throw new NeteaseError('获取最近播放记录失败：' + (j.message || j.msg || j.code), j.code);
  }
  const lim = Math.max(1, Number(limit) || 100);
  const out = [];
  for (const item of j.data.list) {
    if (!item) continue;
    if (item.resourceType && item.resourceType !== 'SONG') continue;
    const raw = item.data || item.song || item;
    const t = normalizeSong(raw, { id: item.resourceId });
    if (!(t.id > 0) || !t.name) continue;
    out.push({ ...t, playTime: Number(item.playTime) || 0 });
  }
  out.sort((a, b) => b.playTime - a.playTime);
  return out.slice(0, lim);
}

/** 相似歌曲（/simi/song，实测每首种子最多返回 5 首） */
async function similarSongs(id, cookie = '') {
  const sid = Number(id);
  if (!(sid > 0)) return [];
  const j = await apiGet('/simi/song', { id: sid, limit: 50 }, cookie);
  if (j.code !== 200 || !Array.isArray(j.songs)) return [];
  return j.songs.map((s) => normalizeSong(s)).filter((t) => t.id > 0 && t.name);
}

/** 网易云每日推荐歌曲（/recommend/songs，约 30 首，带 recommendReason） */
async function recommendSongs(cookie) {
  requireCookie(cookie);
  const j = await apiGet('/recommend/songs', {}, cookie);
  if (j.code !== 200 || !j.data || !Array.isArray(j.data.dailySongs)) {
    throw new NeteaseError('获取每日推荐失败：' + (j.message || j.msg || j.code), j.code);
  }
  return j.data.dailySongs
    .map((s) => ({ ...normalizeSong(s), recommendReason: s.recommendReason || s.reason || '' }))
    .filter((t) => t.id > 0 && t.name);
}

/** 私人 FM（/personal_fm，未登录也可偶尔取到几首，作为候选补充） */
async function personalFm(cookie = '') {
  try {
    const j = await apiGet('/personal_fm', {}, cookie);
    const list = Array.isArray(j.data) ? j.data : [];
    return list.map((s) => normalizeSong(s)).filter((t) => t.id > 0 && t.name);
  } catch {
    return [];
  }
}

/** 音质档位：对应网易云 /song/url 的 br 与 /song/url/v1 的 level */
const QUALITY_LEVELS = {
  standard: { level: 'standard', br: 128000, label: '标准音质' },
  higher: { level: 'higher', br: 192000, label: '较高音质' },
  exhigh: { level: 'exhigh', br: 320000, label: '极高音质' },
  lossless: { level: 'lossless', br: 999000, label: '无损音质' },
};

function normalizeQuality(q) {
  return Object.prototype.hasOwnProperty.call(QUALITY_LEVELS, q) ? q : 'standard';
}

/**
 * 获取歌曲播放链接。
 * 实测 /song/url/v1 容易触发 -460 风控，优先走 /song/url，失败再降级尝试 v1。
 * @param {number} id 歌曲 ID
 * @param {string} [cookie]
 * @param {'standard'|'higher'|'exhigh'|'lossless'} [quality] 音质档位
 * 返回 { url, br, size, type, fee, trial, quality, levelLabel } 或 { url:'', unavailable:true, error }。
 */
async function songUrl(id, cookie = '', quality = 'standard') {
  const sid = Number(id);
  const q = normalizeQuality(quality);
  const cfg = QUALITY_LEVELS[q];
  if (!(sid > 0)) return { url: '', unavailable: true, error: '歌曲 ID 不合法' };
  const attempts = [
    ['/song/url', { id: sid, br: cfg.br }],
    ['/song/url/v1', { id: sid, level: cfg.level }],
  ];
  let lastErr = '';
  for (const [route, params] of attempts) {
    try {
      const j = await apiGet(route, params, cookie);
      const item = Array.isArray(j.data) ? j.data[0] : null;
      if (item && item.url) {
        return {
          url: String(item.url),
          br: Number(item.br) || 0,
          size: Number(item.size) || 0,
          type: String(item.type || ''),
          fee: Number(item.fee) || 0,
          trial: Boolean(item.freeTrialInfo),
          quality: q,
          levelLabel: cfg.label,
        };
      }
      lastErr = (j && (j.message || j.msg)) || '';
      if (Number(j && j.code) === 200) {
        lastErr = '这首歌暂时没有可用的播放链接（可能需要 VIP 或无版权）';
        break;
      }
      lastErr = lastErr || ('接口返回 code=' + (j && j.code));
    } catch (e) {
      lastErr = (e && e.message) || String(e);
    }
  }
  return { url: '', unavailable: true, error: lastErr || '没有可用的播放链接', quality: q };
}

module.exports = {
  get API_BASE() { return API_BASE; },
  setApiBase(base) { API_BASE = base; },
  NeteaseError,
  apiGet,
  weapiPost,
  account,
  userPlaylists,
  playlistDetail,
  wikiSummary,
  createPlaylist,
  addTracks,
  deletePlaylist,
  getCsrf,
  sleep,
  normalizeSong,
  normalizeDetailSong,
  likePermission,
  searchSongs,
  songDetailSongs,
  songYearMap,
  lyric,
  searchArtists,
  artistHotSongs,
  toplist,
  recentSongs,
  similarSongs,
  songRedCount,
  songLikeCheck,
  songLike,
  songComments,
  recommendSongs,
  personalFm,
  songUrl,
  QUALITY_LEVELS,
  normalizeQuality,
};