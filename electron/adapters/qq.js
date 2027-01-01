'use strict';

/**
 * QQ 音乐适配器（匿名公开接口，探测日期 2027-01-01）。
 *
 * 实测可用：
 * - 搜索：shc.y.qq.com/client_search_cp（c.y.qq.com 同接口当前返回 500，走 shc 镜像）
 * - 歌曲详情：fcg_play_single_song.fcg
 * - 歌词：fc_query_lyric_new.fcg（lyric / trans 字段为 base64 编码）
 *
 * 实测不可用：
 * - 播放链接：u.y.qq.com/musicu.fcg 匿名 loginflag=0 时 purl 为空，需登录 / 会员；
 * - 歌单：未接入公开匿名端点。
 */

const { AdapterError, createHttp } = require('./http');

const CAPABILITIES = {
  search: true,
  songDetail: true,
  songUrl: false,
  lyric: true,
  playlist: false,
  login: false,
};

const REFERER = 'https://y.qq.com/';

function decodeBase64(b64) {
  try {
    return Buffer.from(String(b64 || ''), 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function normalizeTrack(song) {
  if (!song) return null;
  const singers = Array.isArray(song.singer) ? song.singer.map((x) => x && x.name).filter(Boolean) : [];
  const interval = Number(song.interval) || 0;
  return {
    id: String(song.songmid || ''),
    platform: 'qq',
    name: song.songname || '',
    artists: singers,
    album: song.albumname || '',
    coverUrl: '',
    durationMs: interval * 1000,
    songId: song.songid || '',
    raw: song,
  };
}

function createQqAdapter(deps = {}) {
  const http = createHttp(deps);

  async function search(keywords, { limit = 20, offset = 0 } = {}) {
    const kw = String(keywords || '').trim();
    if (!kw) throw new AdapterError('请输入搜索关键词', 400);
    const lim = Math.min(30, Math.max(1, Number(limit) || 20));
    const off = Math.max(0, Number(offset) || 0);
    const page = Math.floor(off / lim) + 1;
    const url =
      'https://shc.y.qq.com/soso/fcgi-bin/client_search_cp?w=' +
      encodeURIComponent(kw) +
      '&format=json&n=' + lim + '&p=' + page;
    const j = await http.getJson(url, { referer: REFERER });
    const list = (j.data && j.data.song && j.data.song.list) || [];
    const tracks = list.map(normalizeTrack).filter((t) => t.id && t.name);
    return { total: Number(j.data && j.data.song.totalnum) || tracks.length, tracks };
  }

  async function songDetail(id) {
    const mid = String(id || '').trim();
    if (!mid) throw new AdapterError('歌曲 ID 不合法', 400);
    const j = await http.getJson(
      'https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid=' + encodeURIComponent(mid) + '&format=json',
      { referer: REFERER },
    );
    const song = Array.isArray(j.data) ? j.data[0] : null;
    if (!song) throw new AdapterError('没有找到这首歌（songmid ' + mid + '）', 404);
    return normalizeTrack({
      songmid: mid,
      songname: song.name || '',
      singer: song.singer,
      albumname: song.album && song.album.name,
      interval: song.interval,
      songid: song.id,
    });
  }

  async function lyric(id) {
    const mid = String(id || '').trim();
    if (!mid) throw new AdapterError('歌曲 ID 不合法', 400);
    const j = await http.getJson(
      'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=' + encodeURIComponent(mid) + '&format=json&g_tk=5381',
      { referer: REFERER },
    );
    return { raw: decodeBase64(j.lyric), translated: decodeBase64(j.trans) };
  }

  async function songUrl() {
    throw new AdapterError('QQ 音乐播放链接需要登录 / 会员，匿名暂不可用', 401);
  }

  async function playlist() {
    throw new AdapterError('QQ 音乐歌单接口暂未接入', 501);
  }

  return {
    id: 'qq',
    name: 'QQ 音乐',
    capabilities: { ...CAPABILITIES },
    search,
    songDetail,
    songUrl,
    lyric,
    playlist,
  };
}

module.exports = { createQqAdapter, CAPABILITIES };
