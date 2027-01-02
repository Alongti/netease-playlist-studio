'use strict';

/**
 * 酷狗音乐适配器（探测日期 2027-01-01 / 2027-01-02）。
 *
 * 匿名可用：
 * - 搜索：songsearch.kugou.com/song_search_v2
 *
 * 登录后（导入官方网页 Cookie：token + userid，仅保存在本机 store，Cookie 只发往 kugou.com 官方域名）：
 * - 播放链接：wwwapi.kugou.com/yy/index.php?r=play/getdata 携带 Cookie 请求；返回 play_url 即放行，
 *   无 play_url 时按「需要 VIP / 版权受限或 Cookie 已失效」中文降级，不绕过付费限制。
 * - 歌词：krcs.kugou.com 歌词下载接口需要额外签名，登录 Cookie 暂无法解锁，保持中文降级提示。
 * - 独立歌曲详情、歌单：未提供可用匿名端点。
 */

const { AdapterError, createHttp } = require('./http');

const CAPABILITIES = {
  search: true,
  songDetail: false,
  songUrl: false,
  lyric: false,
  playlist: false,
  login: true,
};

const COOKIE_HOSTS = ['kugou.com'];

function normalizeTrack(song) {
  if (!song) return null;
  const id = String(song.FileHash || song.HQFileHash || '');
  const artists = song.SingerName ? [String(song.SingerName)] : [];
  return {
    id,
    platform: 'kugou',
    name: song.SongName || song.OriSongName || '',
    artists,
    album: song.AlbumName || '',
    albumId: song.AlbumID || '',
    coverUrl: song.Image || song.AlbumImage || '',
    durationMs: (Number(song.Duration) || 0) * 1000,
    hash: id,
    hqHash: song.HQFileHash || '',
    raw: song,
  };
}

function createKugouAdapter(deps = {}) {
  const http = createHttp(deps);
  const cookieOf = () => {
    const c = typeof deps.getCookie === 'function' ? deps.getCookie() : (deps.cookie || '');
    return String(c || '').trim();
  };
  const authOptions = (extra = {}) => {
    const cookie = cookieOf();
    return cookie ? { ...extra, cookie, cookieHosts: COOKIE_HOSTS } : extra;
  };

  async function search(keywords, { limit = 20, offset = 0 } = {}) {
    const kw = String(keywords || '').trim();
    if (!kw) throw new AdapterError('请输入搜索关键词', 400);
    const lim = Math.min(30, Math.max(1, Number(limit) || 20));
    const page = Math.max(1, Math.floor((Number(offset) || 0) / lim) + 1);
    const url =
      'https://songsearch.kugou.com/song_search_v2?keyword=' +
      encodeURIComponent(kw) + '&page=' + page + '&pagesize=' + lim;
    const j = await http.getJson(url, authOptions());
    const list = (j.data && j.data.lists) || [];
    const tracks = list.map(normalizeTrack).filter((t) => t.id && t.name);
    return { total: Number(j.data && j.data.total) || tracks.length, tracks };
  }

  async function songDetail() {
    throw new AdapterError('酷狗未提供独立歌曲详情接口，可使用搜索结果信息', 501);
  }

  async function songUrl(id, { quality } = {}) {
    const hash = String(id || '').trim();
    if (!/^[A-Za-z0-9]+$/.test(hash)) throw new AdapterError('歌曲 hash 不合法', 400);
    const cookie = cookieOf();
    const url =
      'https://wwwapi.kugou.com/yy/index.php?r=play/getdata&hash=' + encodeURIComponent(hash) +
      '&mid=00000000000000000000000000000000&platid=4&album_id=&appid=1014';
    const j = await http.getJson(url, authOptions({ allowError: true }));
    const data = j && j.data;
    const playUrl = data && data.play_url;
    if (playUrl) {
      return { url: String(playUrl), quality: quality || 'standard', platform: 'kugou', loginUsed: Boolean(cookie) };
    }
    if (!cookie) throw new AdapterError('该曲目需要登录 / VIP，匿名暂不可播放；可先在平台卡片导入酷狗 Cookie 后重试', 403);
    throw new AdapterError('当前酷狗账号没有该曲目的播放权限（需要 VIP / 版权受限，或酷狗登录已过期，请重新导入 Cookie）', 403);
  }

  async function lyric() {
    const cookie = cookieOf();
    if (cookie) throw new AdapterError('酷狗歌词下载接口需要额外签名，登录 Cookie 暂无法解锁，请以官方客户端为准', 502);
    throw new AdapterError('酷狗歌词内容下载接口已变更 / 需签名，匿名暂不可用', 502);
  }

  async function playlist() {
    throw new AdapterError('酷狗歌单接口暂未接入', 501);
  }

  return {
    id: 'kugou',
    name: '酷狗音乐',
    capabilities: { ...CAPABILITIES },
    search,
    songDetail,
    songUrl,
    lyric,
    playlist,
  };
}

module.exports = { createKugouAdapter, CAPABILITIES, COOKIE_HOSTS };
