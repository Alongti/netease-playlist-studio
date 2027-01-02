'use strict';

/**
 * 酷我音乐适配器（探测日期 2027-01-01 / 2027-01-02）。
 *
 * 匿名可用：
 * - 搜索：search.kuwo.cn/r.s（旧版文本接口，返回单引号 Python repr，需宽松解析）
 * - 播放链接：antiserver.kuwo.cn/anti.s convert_url（匿名返回标准码流 mp3 URL；
 *   VIP / 付费曲目可能拿不到链接，按降级提示处理）
 *
 * 登录后（导入官方网页 Cookie：kw_token 等，仅保存在本机 store，Cookie 只发往 kuwo.cn / www.kuwo.cn 官方域名）：
 * - 歌词：尝试 www.kuwo.cn/api/www/lyric/getLrc（携带 Cookie 与 csrf 头，解析 lrc / lrclink）；
 *   接口仍受限或 Cookie 失效时返回中文降级提示；
 * - 搜索 / 播放链接请求在已登录时也会携带官方 Cookie；
 * - 独立歌曲详情、歌单：未提供可用匿名端点。
 */

const { AdapterError, createHttp } = require('./http');

const CAPABILITIES = {
  search: true,
  songDetail: false,
  songUrl: true,
  lyric: false,
  playlist: false,
  login: true,
};

const COOKIE_HOSTS = ['kuwo.cn'];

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

function parseCookie(cookie) {
  const out = {};
  for (const part of String(cookie || '').split(';')) {
    const seg = part.trim();
    const eq = seg.indexOf('=');
    if (eq > 0) out[seg.slice(0, eq).trim()] = seg.slice(eq + 1).trim();
  }
  return out;
}

/** 歌词接口可能返回明文字段 lrc（LRC 文本或 base64）或 lrclink 下载地址 */
function extractLrc(data) {
  if (!data || typeof data !== 'object') return '';
  const candidates = [data.lrc, data.lyric, data.lrclink, data.url];
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const s = raw.trim();
    if (s.includes('[') && s.includes(']')) return s;
    if (/^https?:\/\//.test(s)) return ''; // URL 由调用方单独拉取
    try {
      const decoded = Buffer.from(s, 'base64').toString('utf8');
      if (decoded.includes('[') && decoded.includes(']')) return decoded;
    } catch {
      /* ignore */
    }
  }
  return '';
}

function createKuwoAdapter(deps = {}) {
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
    const page = Math.max(0, Math.floor((Number(offset) || 0) / lim));
    const url =
      'http://search.kuwo.cn/r.s?all=' + encodeURIComponent(kw) +
      '&ft=music&itemset=web_2013&client=kt&pn=' + page + '&rn=' + lim + '&rformat=json&encoding=utf8';
    const text = await http.getText(url, authOptions());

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
    const cookie = cookieOf();
    const text = (await http.getText(url, cookie ? { cookie, cookieHosts: ['antiserver.kuwo.cn'] } : {})).trim();
    if (/^https?:\/\//.test(text)) {
      return { url: text, quality: 'standard', platform: 'kuwo', loginUsed: Boolean(cookie) };
    }
    throw new AdapterError('该曲目需要 VIP / 无版权，暂不可播放', 403);
  }

  async function lyric(id) {
    const rid = stripRid(id);
    if (!/^\d+$/.test(rid)) throw new AdapterError('歌曲 ID 不合法', 400);
    const cookie = cookieOf();
    if (!cookie) {
      throw new AdapterError('酷我歌词接口受限（音乐查询失败），匿名暂不可用；可先在平台卡片导入酷我 Cookie 后重试', 502);
    }
    const map = parseCookie(cookie);
    const csrf = map.csrf || map.kw_token || '';
    const url = 'https://www.kuwo.cn/api/www/lyric/getLrc?musicId=' + encodeURIComponent(rid) + '&httpsStatus=1';
    try {
      const j = await http.getJson(url, {
        referer: 'https://www.kuwo.cn/',
        headers: { csrf },
        cookie,
        cookieHosts: COOKIE_HOSTS,
        allowError: true,
      });
      const data = j && j.data;
      let raw = extractLrc(data);
      if (!raw && data && typeof data.lrclink === 'string' && /^https?:\/\//.test(data.lrclink)) {
        const fetched = await http.getText(data.lrclink, { referer: 'https://www.kuwo.cn/' });
        if (fetched && fetched.includes('[')) raw = fetched;
      }
      if (raw && raw.trim()) return { raw: raw.trim(), translated: '' };
    } catch {
      /* 统一降级为下方中文提示 */
    }
    throw new AdapterError('酷我歌词接口受限或登录 Cookie 已失效，暂不可用，请重新登录酷我后重试', 502);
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

module.exports = { createKuwoAdapter, CAPABILITIES, COOKIE_HOSTS };
