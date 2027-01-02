'use strict';

/**
 * 汽水音乐（字节 / 抖音系）适配器（匿名公开接口，探测日期 2027-01-02）。
 *
 * 实测可用（全程匿名、不登录、不带 Cookie、不做签名）：
 * - 搜索：车机 LunaOpenSDK 公开协议（open.qishui.com 领取匿名 client_token →
 *   POST open.douyin.com/api/luna/v1/platform/search/），返回曲目 / 歌手 / 专辑 / 封面；
 * - 歌曲详情 / 歌词 / 播放链接：Web 分享页 seo_track 接口（beta-luna.douyin.com/luna/h5/seo_track），
 *   无需签名；歌词为逐字 KRC，适配器转换为标准 LRC 行级时间轴；
 * - 音频：seo_track 的 track_player.video_model 只下发明文 m4a（免费曲目为整曲，
 *   会员曲目仅官方 30 / 60 秒试听片段）；若某档位带 encrypt_info（CENC-AES-CTR）直接跳过，
 *   绝不解密、绝不绕过付费限制。
 *
 * 实测不可用（保持降级）：
 * - 会员整曲：PC / App 整曲端点需要原生客户端签名头（x-helios / x-medusa）与登录态，匿名不可用；
 * - 歌单浏览：没有对应的界面与 IPC 通道，暂不开放；
 * - 登录：支持导入官方网页 Cookie（仅本机保存，Cookie 只发往 qishui.com / douyin.com 官方域名），
 *   仅作为账号态与请求附带凭据；汽水 PC / App 整曲端点仍需原生签名，会员曲目仍只播放官方试听片段，
 *   不绕过签名 / 付费 DRM。扫码登录（抖音 OAuth 车机授权）需要 ticket-guard P-256 签名与额外凭据存储，
 *   桌面端暂不接入。
 */

const { randomBytes, randomUUID } = require('node:crypto');
const { AdapterError, createHttp } = require('./http');

const CAPABILITIES = {
  search: true,
  songDetail: true,
  songUrl: true,
  lyric: true,
  playlist: false,
  login: true,
};

/** 允许携带汽水登录 Cookie 的官方域名后缀（qishui.com / douyin.com 及其子域名） */
const SODA_COOKIE_HOSTS = ['qishui.com', 'douyin.com'];

const CAR_UA = 'LunaOpenSDK/1.0.10';
const WEB_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const PLATFORM_PREFIX = '/api/luna/v1/platform';
const TOKEN_URL = 'https://open.qishui.com' + PLATFORM_PREFIX + '/client/token/get/';
const CAR_API = 'https://open.douyin.com' + PLATFORM_PREFIX;
const SEO_TRACK_URL = 'https://beta-luna.douyin.com/luna/h5/seo_track';

/** 车机 LunaOpenSDK 公共参数（公开客户端标识，非用户凭据） */
const CAR_COMMON = {
  aid: '765213',
  app_id: '765213',
  app_name: 'byte_autoservice_lite',
  version_code: '100010',
  version_name: '1.0.10',
  channel: 'bydSong',
  sdk_aid: '753999',
  caller_name: 'luna_open_sdk',
  sdk_version_code: '100000100',
  sdk_version_name: '0.0.1',
  sdk_channel: 'Test',
  vehicle_type: 'BYD',
  device_brand: 'BYD',
  device_type: 'BYD',
  device_platform: 'android',
  resolution: '1920x1080',
  os_version: '13',
  ac: 'wifi',
};

/** client_token 失效类错误码：丢弃旧令牌、重新领取后最多重试一次读接口 */
const TOKEN_INVALID_CODES = new Set([28001003, 28001007, 28001008, 10007]);
const DURATION_RATIO_FOR_TRIAL = 0.85;
const DEFAULT_COVER_BASE = 'https://p3-luna.douyinpic.com/img/';
const MEDIA_HOST_SUFFIXES = ['douyinvod.com', 'douyinpic.com', '365yg.com', 'douyincdn.com', 'qishui.com'];

function isAllowedMediaUrl(raw) {
  try {
    const u = new URL(String(raw || ''));
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return MEDIA_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith('.' + suffix));
  } catch {
    return false;
  }
}

function validTrackId(raw) {
  const id = String(raw === undefined || raw === null ? '' : raw).trim();
  return /^\d{5,30}$/.test(id) ? id : '';
}

/** 生成 19 位随机设备号（每次进程启动随机，不带任何真实设备指纹） */
function randomDeviceId() {
  const n = randomBytes(8).readBigUInt64BE() % 9000000000000000000n + 1000000000000000000n;
  return n.toString();
}

/** 封面：urls 为 CDN 前缀（https://p3-luna.douyinpic.com/img/），拼 uri~template_prefix 模板 */
function coverUrlFrom(img) {
  if (!img || typeof img !== 'object') return '';
  const uri = String(img.uri || '').trim();
  const tpl = String(img.template_prefix || '').trim();
  const urls = Array.isArray(img.urls) ? img.urls.map(String) : [];
  const base = urls.find((u) => /^https:\/\/[\w.-]+\/img\/$/.test(u)) || DEFAULT_COVER_BASE;
  if (uri && tpl && /^[\w\-./~]+$/.test(uri) && /^[\w-]+$/.test(tpl)) {
    return base + uri + '~' + tpl + '-resize:960:960.png';
  }
  return urls.find((u) => /^https:\/\/[\w.-]+\/img\/[^/]+\.(jpe?g|png|webp)(\?.*)?$/i.test(u)) || '';
}

function formatLrcTime(ms) {
  const total = Math.max(0, Math.round(Number(ms) || 0));
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const cs = Math.floor((total % 1000) / 10);
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(cs).padStart(2, '0');
}

/**
 * 汽水歌词转标准 LRC：
 * - 已是标准 LRC（含 [mm:ss.xx] 时间轴）时原样返回；
 * - 逐字 KRC 行格式 `[行起始ms,行时长ms]<字偏移ms,字时长ms,?>字…` 转为 `[mm:ss.xx]行文本`。
 */
function parseSodaLyric(content) {
  const text = String(content || '').trim();
  if (!text) return '';
  if (/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/.test(text)) return text;
  const out = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const head = line.match(/^\[(\d+),(\d+)\](.*)$/);
    if (!head) {
      const plain = line.replace(/<[^>]*>/g, '').trim();
      if (plain) out.push(plain);
      continue;
    }
    const startMs = Number(head[1]);
    const body = head[3] || '';
    const re = /<(\d+),(\d+)(?:,\d+)?>([^<]*)/g;
    const chars = [];
    let m;
    let matched = false;
    while ((m = re.exec(body))) {
      matched = true;
      chars.push(m[3]);
    }
    const textLine = matched ? chars.join('') : body.replace(/<[^>]*>/g, '');
    out.push('[' + formatLrcTime(startMs) + ']' + textLine);
  }
  return out.join('\n');
}

function parseVideoModel(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return null;
  }
}

/** 带 encrypt_info 的档位视为加密保护内容（CENC-AES-CTR 等），一律跳过不解密 */
function isEncryptedEntry(entry) {
  const info = entry && entry.encrypt_info;
  if (!info) return false;
  if (typeof info !== 'object') return true;
  return Boolean(info.encrypt || info.spade_a || info.kid || info.encryption_method || Object.keys(info).length);
}

/** 根据码率与文件大小估算时长（毫秒）；未知返回 0 */
function estimateDurationMs(meta) {
  if (!meta) return 0;
  const size = Number(meta.size) || 0;
  const br = Number(meta.real_bitrate) || Number(meta.bitrate) || 0;
  if (size <= 0 || br <= 0) return 0;
  return Math.round((size * 8 * 1000) / br);
}

function normalizeCarTrack(track) {
  if (!track || typeof track !== 'object') return null;
  const base = track.base_info || {};
  const rel = track.related_info || {};
  const artists = Array.isArray(rel.artist_links)
    ? rel.artist_links.map((a) => (a && a.name ? String(a.name) : '')).filter(Boolean)
    : [];
  const album = rel.album_link || {};
  return {
    id: String(base.id || ''),
    platform: 'soda',
    name: String(base.name || ''),
    artists,
    album: String(album.name || ''),
    albumId: album.id ? String(album.id) : '',
    coverUrl: coverUrlFrom(track.display_info && track.display_info.cover_url),
    durationMs: Number(base.duration_ms) || 0,
  };
}

function normalizeSeoTrack(track) {
  const artists = Array.isArray(track.artists)
    ? track.artists.map((a) => (a && a.name ? String(a.name) : '')).filter(Boolean)
    : [];
  const album = track.album || {};
  return {
    id: String(track.id || ''),
    platform: 'soda',
    name: String(track.name || ''),
    artists,
    album: String(album.name || ''),
    albumId: album.id ? String(album.id) : '',
    coverUrl: coverUrlFrom(album.url_cover),
    durationMs: Number(track.duration) || 0,
  };
}

function createSodaAdapter(deps = {}) {
  const http = createHttp(deps);
  const deviceId = randomDeviceId();
  let tokenCache = { value: '', expiresAt: 0 };
  const cookieOf = () => {
    const c = typeof deps.getCookie === 'function' ? deps.getCookie() : (deps.cookie || '');
    return String(c || '').trim();
  };
  const authOptions = (extra = {}) => {
    const cookie = cookieOf();
    return cookie ? { ...extra, cookie, cookieHosts: SODA_COOKIE_HOSTS } : extra;
  };

  function carQuery() {
    return new URLSearchParams({
      ...CAR_COMMON,
      device_id: deviceId,
      did: deviceId,
      iid: deviceId,
      vehicle_id: 'qishui-' + deviceId,
      _timestamp: String(Math.floor(Date.now() / 1000)),
      _nonce: String(randomBytes(2).readUInt16BE()),
    }).toString();
  }

  async function fetchClientToken(force) {
    const now = Date.now();
    if (!force && tokenCache.value && now < tokenCache.expiresAt) return tokenCache.value;
    const j = await http.getJson(TOKEN_URL + '?' + carQuery() + '&trigger_type=cold_start', authOptions({
      headers: { 'User-Agent': CAR_UA },
    }));
    const token = (j && (j.client_token || (j.data && j.data.client_token))) || '';
    if (!token || Number(j.err_no) !== 0) {
      throw new AdapterError('汽水音乐匿名访问令牌获取失败（错误码 ' + String((j && j.err_no) || 'unknown') + '）', 502);
    }
    const expiresSec = Number(j.expires_time) || 0;
    const ttlMs = expiresSec > 0 ? Math.min(expiresSec * 1000 - now, 30 * 60 * 1000) : 30 * 60 * 1000;
    tokenCache = { value: String(token), expiresAt: now + Math.max(60 * 1000, ttlMs) };
    return tokenCache.value;
  }

  async function carCall(path, body, { retried = false } = {}) {
    const token = await fetchClientToken(false);
    const j = await http.getJson(CAR_API + path + '?' + carQuery(), authOptions({
      method: 'POST',
      headers: {
        'User-Agent': CAR_UA,
        'Content-Type': 'application/json',
        'access-token': token,
        Origin: 'https://open.douyin.com',
        Referer: 'https://open.douyin.com/',
      },
      body: JSON.stringify({ ...body, common_params: {} }),
    }));
    const errNo = Number(j && j.err_no);
    if (TOKEN_INVALID_CODES.has(errNo) && !retried) {
      tokenCache = { value: '', expiresAt: 0 };
      await fetchClientToken(true);
      return carCall(path, body, { retried: true });
    }
    if (errNo !== 0) {
      const tip = String((j && (j.err_tips || j.err_msg || j.msg)) || '').trim();
      throw new AdapterError('汽水音乐接口返回错误（' + String((j && j.err_no) || 'unknown') + '）' + (tip ? '：' + tip : ''), 502);
    }
    return (j && j.data) || {};
  }

  async function fetchSeoTrack(trackId) {
    const id = validTrackId(trackId);
    if (!id) throw new AdapterError('歌曲 ID 不合法', 400);
    const j = await http.getJson(
      SEO_TRACK_URL + '?track_id=' + encodeURIComponent(id) + '&device_platform=web',
      authOptions({ headers: { 'User-Agent': WEB_UA, Accept: 'application/json' } }),
    );
    const code = Number(j && j.status_code);
    if (code && code !== 0) {
      const msg = String((j.status_info && j.status_info.status_msg) || '').trim();
      if (code === 1000004) throw new AdapterError('没有找到这首歌（汽水 ID ' + id + '）', 404);
      throw new AdapterError('汽水音乐曲目详情返回错误（' + code + '）' + (msg ? '：' + msg : ''), 502);
    }
    const track = j && j.seo_track && j.seo_track.track;
    if (!track || !track.id) throw new AdapterError('没有找到这首歌（汽水 ID ' + id + '）', 404);
    return j;
  }

  async function search(keywords, { limit = 20, offset = 0 } = {}) {
    const kw = String(keywords === undefined || keywords === null ? '' : keywords).trim();
    if (!kw) throw new AdapterError('请输入搜索关键词', 400);
    const lim = Math.min(30, Math.max(1, Number(limit) || 20));
    const off = Math.max(0, Math.floor(Number(offset) || 0));
    const sid = randomUUID();
    const data = await carCall('/search/', {
      q: kw,
      cursor: String(off),
      search_id: sid,
      from_search_id: sid,
      search_method: 'input',
      search_type: 'track',
      search_scene: 'normal',
      scene_name: 'search',
      ab_param: '',
      last_viewed_media: {},
    });
    const groups = Array.isArray(data.result_groups) ? data.result_groups : [];
    const group = groups.find((g) => g && g.id === 'tracks') || groups[0] || null;
    const items = group && Array.isArray(group.data) ? group.data : [];
    const tracks = items
      .map((it) => normalizeCarTrack(it && it.entity && it.entity.track))
      .filter((t) => t && t.id && t.name)
      .slice(0, lim);
    return { total: tracks.length, hasMore: Boolean(group && group.has_more), tracks };
  }

  async function songDetail(id) {
    const j = await fetchSeoTrack(id);
    const track = j.seo_track.track;
    const out = normalizeSeoTrack(track);
    const model = parseVideoModel(j.track_player && j.track_player.video_model);
    const entries = Array.isArray(model && model.video_list) ? model.video_list : [];
    const meta = entries.map((v) => v && v.video_meta).find(Boolean) || null;
    const est = estimateDurationMs(meta);
    out.trialOnly = track.limited_free_info
      ? true
      : est > 0 && out.durationMs > 0
        ? est < out.durationMs * DURATION_RATIO_FOR_TRIAL
        : false;
    return out;
  }

  async function songUrl(id) {
    const j = await fetchSeoTrack(id);
    const track = j.seo_track.track;
    const player = j.track_player || {};
    const model = parseVideoModel(player.video_model);
    const entries = Array.isArray(model && model.video_list) ? model.video_list : [];
    const plain = entries
      .filter((v) => v && typeof v.main_url === 'string' && isAllowedMediaUrl(v.main_url) && !isEncryptedEntry(v))
      .sort((a, b) => {
        const ma = (a.video_meta && (Number(a.video_meta.real_bitrate) || Number(a.video_meta.bitrate))) || 0;
        const mb = (b.video_meta && (Number(b.video_meta.real_bitrate) || Number(b.video_meta.bitrate))) || 0;
        return mb - ma;
      });
    if (!plain.length) {
      if (entries.some(isEncryptedEntry)) {
        throw new AdapterError('该曲目音频受加密保护（CENC），本应用不做解密，暂不可播放', 403);
      }
      throw new AdapterError('该曲目暂无可用的公开音频（可能需要会员或版权受限），暂不可播放', 403);
    }
    const pick = plain[0];
    const meta = pick.video_meta || {};
    const br = Number(meta.bitrate) || Number(meta.real_bitrate) || 0;
    const durationMs = Number(track.duration) || 0;
    const est = estimateDurationMs(meta);
    const trial = est > 0 && durationMs > 0
      ? est < durationMs * DURATION_RATIO_FOR_TRIAL
      : Boolean(track.limited_free_info);
    const out = {
      url: pick.main_url,
      platform: 'soda',
      quality: 'standard',
      qualityLabel: trial ? '汽水 · 官方试听片段' : (cookieOf() ? '汽水 · 已登录可播 (AAC)' : '汽水 · 匿名可播 (AAC)'),
      br,
      trial,
      expireAt: Number(player.expire_at) || 0,
      loginUsed: Boolean(cookieOf()),
    };
    if (trial) out.trialMessage = '该曲目为会员曲目，仅提供官方试听片段（约 30 / 60 秒）；完整播放需在汽水音乐官方客户端开通会员（本应用不绕过签名与付费限制）';
    return out;
  }

  async function lyric(id) {
    const j = await fetchSeoTrack(id);
    const raw = parseSodaLyric(j.lyric && j.lyric.content);
    return { raw, translated: '' };
  }

  async function playlist() {
    throw new AdapterError('汽水音乐歌单浏览暂未接入（当前仅开放搜索 / 详情 / 歌词 / 播放）', 501);
  }

  return {
    id: 'soda',
    name: '汽水音乐',
    capabilities: { ...CAPABILITIES },
    search,
    songDetail,
    songUrl,
    lyric,
    playlist,
  };
}

module.exports = {
  createSodaAdapter,
  CAPABILITIES,
  COOKIE_HOSTS: SODA_COOKIE_HOSTS,
  coverUrlFrom,
  parseSodaLyric,
  estimateDurationMs,
  isEncryptedEntry,
  isAllowedMediaUrl,
};
