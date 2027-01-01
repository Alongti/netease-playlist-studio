'use strict';

/**
 * 酷狗音乐适配器（匿名公开接口，探测日期 2027-01-01）。
 *
 * 实测可用：
 * - 搜索：songsearch.kugou.com/song_search_v2
 *
 * 实测不可用：
 * - 播放链接：wwwapi.kugou.com/yy/getdata 匿名返回 err_code 30020、privilege 0，无 play_url，
 *   需要登录 / 会员；
 * - 歌词：krcs.kugou.com/search 能拿到候选清单，但歌词内容下载端点（/download）匿名返回
 *   20010 Bad Request，端点已变更 / 需签名，暂不可用；
 * - 独立歌曲详情、歌单：未提供可用匿名端点。
 */

const { AdapterError, createHttp } = require('./http');

const CAPABILITIES = {
  search: true,
  songDetail: false,
  songUrl: false,
  lyric: false,
  playlist: false,
  login: false,
};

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

  async function search(keywords, { limit = 20, offset = 0 } = {}) {
    const kw = String(keywords || '').trim();
    if (!kw) throw new AdapterError('请输入搜索关键词', 400);
    const lim = Math.min(30, Math.max(1, Number(limit) || 20));
    const page = Math.max(1, Math.floor((Number(offset) || 0) / lim) + 1);
    const url =
      'https://songsearch.kugou.com/song_search_v2?keyword=' +
      encodeURIComponent(kw) + '&page=' + page + '&pagesize=' + lim;
    const j = await http.getJson(url);
    const list = (j.data && j.data.lists) || [];
    const tracks = list.map(normalizeTrack).filter((t) => t.id && t.name);
    return { total: Number(j.data && j.data.total) || tracks.length, tracks };
  }

  async function songDetail() {
    throw new AdapterError('酷狗未提供独立歌曲详情接口，可使用搜索结果信息', 501);
  }

  async function songUrl(id, { quality } = {}) {
    const hash = String(id || '').trim();
    if (!hash) throw new AdapterError('歌曲 hash 不合法', 400);
    const url =
      'https://wwwapi.kugou.com/yy/index.php?r=play/getdata&hash=' + encodeURIComponent(hash) +
      '&mid=00000000000000000000000000000000&platid=4&album_id=&appid=1014';
    const j = await http.getJson(url, { allowError: true });
    const data = j && j.data;
    const playUrl = data && data.play_url;
    if (playUrl) {
      return { url: String(playUrl), quality: quality || 'standard', platform: 'kugou' };
    }
    throw new AdapterError('该曲目需要登录 / VIP，匿名暂不可播放', 403);
  }

  async function lyric() {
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

module.exports = { createKugouAdapter, CAPABILITIES };
