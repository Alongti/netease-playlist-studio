'use strict';

/**
 * 酷我音乐适配器（匿名公开接口，探测日期 2027-01-01）。
 *
 * 实测可用：
 * - 搜索：search.kuwo.cn/r.s（旧版文本接口，返回单引号 Python repr，需宽松解析）
 * - 播放链接：antiserver.kuwo.cn/anti.s convert_url（匿名返回标准码流 mp3 URL；
 *   VIP / 付费曲目可能拿不到链接，按降级提示处理）
 *
 * 实测不可用：
 * - 歌词：m.kuwo.cn/newh5/singles/songinfoandlrc 稳定返回 status 301「音乐查询失败」，
 *   www.kuwo.cn 的 lyric 接口要求 csrf / Cookie，匿名被拒（The request is illegal!）；
 * - 独立歌曲详情、歌单：未提供可用匿名端点。
 */

const { AdapterError, createHttp } = require('./http');

const CAPABILITIES = {
  search: true,
  songDetail: false,
  songUrl: true,
  lyric: false,
  playlist: false,
  login: false,
};

function unescapeText(s) {
  return String(s || '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}

function extractAll(text, key) {
  const re = new RegExp("'" + key + "'\\s*:\\s*'((?:[^'\\\\]|\\\\.)*)'", 'g');
  return [...String(text || '').matchAll(re)].map((m) => m[1]);
}

function stripRid(raw) {
  return String(raw || '').replace(/^MUSIC_/, '').trim();
}

function createKuwoAdapter(deps = {}) {
  const http = createHttp(deps);

  async function search(keywords, { limit = 20, offset = 0 } = {}) {
    const kw = String(keywords || '').trim();
    if (!kw) throw new AdapterError('请输入搜索关键词', 400);
    const lim = Math.min(30, Math.max(1, Number(limit) || 20));
    const page = Math.max(0, Math.floor((Number(offset) || 0) / lim));
    const url =
      'http://search.kuwo.cn/r.s?all=' + encodeURIComponent(kw) +
      '&ft=music&itemset=web_2013&client=kt&pn=' + page + '&rn=' + lim + '&rformat=json&encoding=utf8';
    const text = await http.getText(url);

    const rids = extractAll(text, 'MUSICRID').map(stripRid);
    const names = extractAll(text, 'SONGNAME').length ? extractAll(text, 'SONGNAME') : extractAll(text, 'NAME');
    const artists = extractAll(text, 'ARTIST');
    const albums = extractAll(text, 'ALBUM');
    const durations = extractAll(text, 'DURATION');
    const online = extractAll(text, 'ONLINE');
    const pay = extractAll(text, 'PAY');

    const tracks = rids.map((rid, i) => {
      if (!rid) return null;
      return {
        id: rid,
        platform: 'kuwo',
        name: unescapeText(names[i] || ''),
        artists: artists[i] ? [unescapeText(artists[i])] : [],
        album: unescapeText(albums[i] || ''),
        coverUrl: '',
        durationMs: (Number(durations[i]) || 0) * 1000,
        online: online[i] !== '0',
        pay: pay[i] === '1',
        raw: { rid, name: names[i], artist: artists[i] },
      };
    }).filter((t) => t && t.name);
    return { total: tracks.length, tracks };
  }

  async function songDetail() {
    throw new AdapterError('酷我未提供独立歌曲详情接口，可使用搜索结果信息', 501);
  }

  async function songUrl(id) {
    const rid = stripRid(id);
    if (!/^\d+$/.test(rid)) throw new AdapterError('歌曲 ID 不合法', 400);
    const url =
      'http://antiserver.kuwo.cn/anti.s?type=convert_url&format=mp3&response=url&rid=MUSIC_' + rid;
    const text = (await http.getText(url)).trim();
    if (/^https?:\/\//.test(text)) {
      return { url: text, quality: 'standard', platform: 'kuwo' };
    }
    throw new AdapterError('该曲目需要 VIP / 无版权，暂不可播放', 403);
  }

  async function lyric() {
    throw new AdapterError('酷我歌词接口受限（音乐查询失败），匿名暂不可用', 502);
  }

  async function playlist() {
    throw new AdapterError('酷我歌单接口暂未接入', 501);
  }

  return {
    id: 'kuwo',
    name: '酷我音乐',
    capabilities: { ...CAPABILITIES },
    search,
    songDetail,
    songUrl,
    lyric,
    playlist,
  };
}

module.exports = { createKuwoAdapter, CAPABILITIES };
