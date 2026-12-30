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
  searchSongs,
  songDetailSongs,
  songYearMap,
  lyric,
  searchArtists,
  artistHotSongs,
  toplist,
};