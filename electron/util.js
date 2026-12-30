'use strict';

// 纯函数工具（无 Electron / 网络依赖，方便单元测试）

const COOKIE_ATTRS = new Set([
  'max-age', 'expires', 'path', 'domain', 'httponly', 'secure', 'samesite', 'version', 'comment', 'priority',
]);

/**
 * 把 NeteaseCloudMusicApi 扫码登录返回的 set-cookie 拼接串整理成 "k=v; k=v" 形式的请求 Cookie。
 * @param {string} raw
 * @returns {string}
 */
function normalizeCookieString(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const map = new Map();
  for (const part of raw.split(';')) {
    const token = part.trim();
    if (!token) continue;
    const eq = token.indexOf('=');
    if (eq <= 0) continue;
    const name = token.slice(0, eq).trim();
    const value = token.slice(eq + 1).trim();
    if (!name || COOKIE_ATTRS.has(name.toLowerCase())) continue;
    map.set(name, value); // 同名后出现的覆盖先出现的
  }
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

/**
 * 解析用户输入的歌单来源：`liked`、「我喜欢的音乐」、纯数字 ID，或网易云歌单链接（含多段 /playlist/<id>/ 路由）。
 * @param {string} input
 * @returns {{type:'liked'}|{type:'id', id:number}}
 */
function parsePlaylistSource(input) {
  const raw = String(input == null ? '' : input).trim();
  if (!raw) throw new Error('请输入歌单链接或歌单 ID');
  const lower = raw.toLowerCase();
  if (lower === 'liked' || raw === '我喜欢的音乐' || raw === '喜欢的音乐') return { type: 'liked' };
  if (/^\d+$/.test(raw)) {
    const id = Number(raw);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('歌单 ID 不合法');
    return { type: 'id', id };
  }
  const patterns = [/[?&#]id=(\d+)/, /\/playlist\/(\d+)/, /playlist\/(\d+)/, /^music:(\d+)$/];
  for (const re of patterns) {
    const m = raw.match(re);
    if (m) return { type: 'id', id: Number(m[1]) };
  }
  throw new Error(`无法从输入中识别歌单 ID：${raw}`);
}

/**
 * 解析 /song/wiki/summary 的返回，抽取曲风、推荐标签、语种、BPM。
 * @param {any} json
 * @returns {{genres:string[], tags:string[], languages:string[], bpm:number|null}}
 */
function parseWikiSummary(json) {
  const empty = { genres: [], tags: [], languages: [], bpm: null };
  const blocks = json && json.data && Array.isArray(json.data.blocks) ? json.data.blocks : [];
  const basic = blocks.find((b) => b && b.code === 'SONG_PLAY_ABOUT_SONG_BASIC');
  if (!basic || !Array.isArray(basic.creatives)) return empty;
  const out = { genres: [], tags: [], languages: [], bpm: null };
  const uniq = (arr) => [...new Set(arr.filter(Boolean))];
  for (const c of basic.creatives) {
    if (!c || !c.creativeType) continue;
    const type = c.creativeType;
    if (type === 'songTag') {
      out.genres = uniq((c.resources || []).map((r) => r && r.uiElement && r.uiElement.mainTitle && r.uiElement.mainTitle.title));
    } else if (type === 'songBizTag') {
      out.tags = uniq((c.resources || []).map((r) => r && r.uiElement && r.uiElement.mainTitle && r.uiElement.mainTitle.title));
    } else {
      const links = (c.uiElement && Array.isArray(c.uiElement.textLinks)) ? c.uiElement.textLinks : [];
      const texts = links.map((l) => l && l.text).filter(Boolean);
      if (type === 'language') out.languages = uniq(texts);
      if (type === 'bpm') {
        const n = Number(texts[0]);
        out.bpm = Number.isFinite(n) && n > 0 ? n : null;
      }
    }
  }
  return out;
}

/** 把数组按大小切块 */
function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** 把 "流行-华语流行" 这类 songTag 拆成 [曲风, 语种标签]（仅展示用，不丢原始值） */
function splitSongTag(tag) {
  const s = String(tag || '').trim();
  if (!s) return { genre: '', sub: '' };
  const parts = s.split('-');
  if (parts.length >= 2) return { genre: parts[0].trim(), sub: parts.slice(1).join('-').trim() };
  return { genre: s, sub: '' };
}

module.exports = { normalizeCookieString, parsePlaylistSource, parseWikiSummary, chunk, splitSongTag };