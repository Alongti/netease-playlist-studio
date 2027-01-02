'use strict';

/**
 * QQ 音乐适配器（探测日期 2027-01-01 / 2027-01-02）。
 *
 * 匿名可用：
 * - 搜索：shc.y.qq.com/client_search_cp（c.y.qq.com 同接口当前返回 500，走 shc 镜像）
 * - 歌曲详情：fcg_play_single_song.fcg
 * - 歌词：fc_query_lyric_new.fcg（lyric / trans 字段为 base64 编码）
 *
 * 登录可用（本机保存 qm_keyst / uin，Cookie 只发往 y.qq.com 官方域名）：
 * - 播放链接：u.y.qq.com musicu.fcg `music.vkey.GetVkey/UrlGetVkey`（网页播放器身份 + Cookie），
 *   返回 purl 时拼接 sip 域名；账号无权限 / Cookie 过期时给出中文降级提示，不绕过会员 / 付费限制。
 * - 搜索 / 详情 / 歌词请求在已登录时也会携带官方 Cookie。
 * - 歌单：未接入。
 */

const { AdapterError, createHttp } = require('./http');

const CAPABILITIES = {
  search: true,
  songDetail: true,
  songUrl: false,
  lyric: true,
  playlist: false,
  login: true,
};

const REFERER = 'https://y.qq.com/';
const COOKIE_HOSTS = ['y.qq.com'];
const MUSICU_URL = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
const DEFAULT_GUID = '1429839143';

function decodeBase64(b64) {
  try {
    return Buffer.from(String(b64 || ''), 'base64').toString('utf8');
  } catch {
    return '';
  }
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

/** 网页播放器 g_tk：由 musickey 计算，初值 5381 */
function webGtk(key) {
  let hash = 5381;
  for (const ch of String(key || '')) hash += (hash << 5) + ch.charCodeAt(0);
  return hash & 0x7fffffff;
}

/** 按音质档位选择 vkey 文件名（M500=128k mp3 / M800=320k mp3 / F000=FLAC） */
function vkeyFilename(mid, quality) {
  const q = String(quality || 'standard').toLowerCase();
  if (/lossless|flac|sq/.test(q)) return 'F000' + mid + '.flac';
  if (/exhigh|higher|320|hq|high/.test(q)) return 'M800' + mid + '.mp3';
  return 'M500' + mid + '.mp3';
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
    const off = Math.max(0, Number(offset) || 0);
    const page = Math.floor(off / lim) + 1;
    const url =
      'https://shc.y.qq.com/soso/fcgi-bin/client_search_cp?w=' +
      encodeURIComponent(kw) +
      '&format=json&n=' + lim + '&p=' + page;
    const j = await http.getJson(url, authOptions({ referer: REFERER }));
    const list = (j.data && j.data.song && j.data.song.list) || [];
    const tracks = list.map(normalizeTrack).filter((t) => t.id && t.name);
    return { total: Number(j.data && j.data.song.totalnum) || tracks.length, tracks };
  }

  async function songDetail(id) {
    const mid = String(id || '').trim();
    if (!mid) throw new AdapterError('歌曲 ID 不合法', 400);
    const j = await http.getJson(
      'https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid=' + encodeURIComponent(mid) + '&format=json',
      authOptions({ referer: REFERER }),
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
      authOptions({ referer: REFERER }),
    );
    return { raw: decodeBase64(j.lyric), translated: decodeBase64(j.trans) };
  }

  async function songUrl(id, { quality } = {}) {
    const mid = String(id || '').trim();
    if (!/^[A-Za-z0-9]+$/.test(mid)) throw new AdapterError('歌曲 ID 不合法', 400);
    const cookie = cookieOf();
    if (!cookie) {
      throw new AdapterError('QQ 音乐播放链接需要登录，请先在平台卡片登录 QQ 音乐（支持 QQ 扫码登录或导入 Cookie）', 401);
    }
    const map = parseCookie(cookie);
    const key = map.qm_keyst || map.qqmusic_key || '';
    const uin = map.uin || map.qqmusic_uin || map.p_uin || '0';
    if (!key) throw new AdapterError('QQ 音乐 Cookie 缺少登录凭证（qm_keyst），请重新登录', 401);
    const gtk = webGtk(key);
    const payload = {
      comm: {
        ct: 24,
        cv: 4747474,
        platform: 'yqq.json',
        format: 'json',
        inCharset: 'utf-8',
        outCharset: 'utf-8',
        notice: 0,
        needNewCode: 1,
        uin: String(uin),
        g_tk: gtk,
        g_tk_new_20200303: gtk,
      },
      req_0: {
        module: 'music.vkey.GetVkey',
        method: 'UrlGetVkey',
        param: {
          filename: [vkeyFilename(mid, quality)],
          guid: DEFAULT_GUID,
          songmid: [mid],
          songtype: [0],
          uin: String(uin),
          loginflag: 1,
          platform: '20',
        },
      },
    };
    const res = await http.request(MUSICU_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      referer: REFERER,
      cookie,
      cookieHosts: COOKIE_HOSTS,
    });
    if (!/^2/.test(String(res.status))) throw new AdapterError('QQ 音乐接口 HTTP ' + res.status, res.status);
    let j;
    try {
      j = JSON.parse(res.text);
    } catch {
      throw new AdapterError('QQ 音乐接口返回了无法解析的内容', 502);
    }
    const req = (j && j.req_0) || {};
    const data = req.data || {};
    const reqCode = Number(req.code);
    const globalCode = Number(j && j.code);
    // 登录态失效 / 凭证被拒绝
    if ((Number.isFinite(reqCode) && reqCode !== 0) || (Number.isFinite(globalCode) && globalCode !== 0)) {
      throw new AdapterError('QQ 音乐登录态已失效或凭证无效（code ' + String(Number.isFinite(reqCode) ? reqCode : globalCode) + '），请重新登录 QQ 音乐', 401);
    }
    const info = Array.isArray(data.midurlinfo) && data.midurlinfo[0] ? data.midurlinfo[0] : null;
    const purl = info && typeof info.purl === 'string' ? info.purl : '';
    const sipList = Array.isArray(data.sip) ? data.sip.filter((s) => typeof s === 'string' && /^https?:\/\//.test(s)) : [];
    const sip = sipList.find((s) => !/^http:\/\/ws/.test(s)) || sipList[0] || '';
    if (!purl || !sip) {
      throw new AdapterError('当前账号在该曲目上没有可用播放链接（可能需要 VIP / 无版权，或 Cookie 已过期，请重新登录后重试）', 403);
    }
    let url;
    try {
      url = new URL(purl, sip.endsWith('/') ? sip : sip + '/').toString();
    } catch {
      throw new AdapterError('QQ 音乐返回的播放链接不合法，已中止', 502);
    }
    if (!/^https?:\/\//.test(url)) throw new AdapterError('QQ 音乐返回的播放链接不合法，已中止', 502);
    return { url, quality: String(quality || 'standard'), platform: 'qq', loginUsed: true };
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

module.exports = { createQqAdapter, CAPABILITIES, COOKIE_HOSTS };
