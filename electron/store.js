'use strict';

// 本地配置存储（仅保存在本机 userData 目录，不上传任何服务器）
const fs = require('fs');
const path = require('path');
const { normalizeTheme, normalizePlatformId, isPlatformId } = require('./platforms');

function normalizeRecommend(raw) {
  const out = { feedback: [], sessions: [] };
  if (!raw || typeof raw !== 'object') return out;
  if (Array.isArray(raw.feedback)) {
    out.feedback = raw.feedback.filter((item) => item && typeof item === 'object');
  }
  if (Array.isArray(raw.sessions)) {
    out.sessions = raw.sessions.filter((item) => item && typeof item === 'object').slice(-60);
  }
  return out;
}

/** 风格蒸馏设置与历史长歌单（只保留最近 5 份，避免配置文件无限膨胀） */
function normalizeDistill(raw) {
  const out = { threshold: 7, length: 50, lastMilestone: 0, playlists: [] };
  if (!raw || typeof raw !== 'object') return out;
  const th = Math.round(Number(raw.threshold));
  const len = Math.round(Number(raw.length));
  if (Number.isFinite(th) && th >= 2 && th <= 30) out.threshold = th;
  if (Number.isFinite(len) && len >= 10 && len <= 150) out.length = len;
  const lm = Math.floor(Number(raw.lastMilestone));
  if (Number.isFinite(lm) && lm >= 0) out.lastMilestone = lm;
  if (Array.isArray(raw.playlists)) {
    out.playlists = raw.playlists
      .filter((p) => p && typeof p === 'object' && Array.isArray(p.tracks) && p.tracks.length)
      .slice(0, 5);
  }
  return out;
}

/**
 * 多平台会话存储：每个平台各自独立 { cookie, profile, updatedAt }。
 * 旧配置（顶层 cookie / profile，没有 platforms 字段）自动迁移到 platforms.sessions.netease。
 */
function normalizePlatforms(raw) {
  const out = { active: 'netease', sessions: {} };
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawP = src.platforms && typeof src.platforms === 'object' ? src.platforms : null;
  if (rawP) {
    out.active = normalizePlatformId(rawP.active);
    const sessions = rawP.sessions && typeof rawP.sessions === 'object' ? rawP.sessions : {};
    for (const id of Object.keys(sessions)) {
      if (!isPlatformId(id)) continue;
      const item = sessions[id];
      if (!item || typeof item !== 'object') continue;
      const cookie = typeof item.cookie === 'string' ? item.cookie : '';
      const profile = item.profile && typeof item.profile === 'object' ? item.profile : null;
      if (!cookie && !profile) continue;
      const method = item.method === 'qr' || item.method === 'cookie' ? item.method : '';
      out.sessions[id] = { cookie, profile, updatedAt: Number(item.updatedAt) || 0, method };
    }
  }
  // 旧版本只有网易云单账号：顶层 cookie / profile 迁移过来
  if (!out.sessions.netease) {
    const cookie = typeof src.cookie === 'string' ? src.cookie : '';
    const profile = src.profile && typeof src.profile === 'object' ? src.profile : null;
    if (cookie || profile) out.sessions.netease = { cookie, profile, updatedAt: 0 };
  }
  return out;
}

function normalizeLocal(raw) {
  const out = { folders: [], tracks: [] };
  if (!raw || typeof raw !== 'object') return out;
  if (Array.isArray(raw.folders)) {
    out.folders = Array.from(new Set(raw.folders.filter((x) => typeof x === 'string' && x.trim()))).slice(0, 50);
  }
  if (Array.isArray(raw.tracks)) {
    out.tracks = raw.tracks
      .filter((t) => t && typeof t === 'object' && typeof t.id === 'string' && typeof t.path === 'string')
      .slice(0, 8000)
      .map((t) => ({
        id: t.id,
        platform: 'local',
        path: t.path,
        title: typeof t.title === 'string' ? t.title : '',
        artist: typeof t.artist === 'string' ? t.artist : '',
        album: typeof t.album === 'string' ? t.album : '',
        year: typeof t.year === 'string' ? t.year : '',
        ext: typeof t.ext === 'string' ? t.ext : '',
        format: typeof t.format === 'string' ? t.format : (typeof t.ext === 'string' ? t.ext : ''),
        encrypted: ['ncm', 'qmc', 'kgm', 'kwm', 'xm', 'tm'].includes(t.encrypted) ? t.encrypted : '',
        size: Number(t.size) || 0,
        durationMs: Number(t.durationMs) || 0,
        coverExt: typeof t.coverExt === 'string' ? t.coverExt : '',
        hasLyrics: Boolean(t.hasLyrics),
        addedAt: Number(t.addedAt) || 0,
      }));
  }
  return out;
}

class Store {
  /** @param {string} dir 配置目录（Electron app.getPath('userData')） */
  constructor(dir) {
    this.file = path.join(dir, 'studio-config.json');
    this.data = {
      cookie: '',
      profile: null,
      platforms: normalizePlatforms(null),
      theme: normalizeTheme(null),
      local: normalizeLocal(null),
      daily: null,
      recommend: { feedback: [], sessions: [] },
      distill: normalizeDistill(null),
    };
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const obj = JSON.parse(raw);
      const platforms = normalizePlatforms(obj);
      const ne = platforms.sessions.netease || { cookie: '', profile: null };
      this.data = {
        cookie: ne.cookie || '',
        profile: ne.profile || null,
        platforms,
        theme: normalizeTheme(obj.theme),
        local: normalizeLocal(obj.local),
        daily: obj.daily && typeof obj.daily === 'object' ? obj.daily : null,
        recommend: normalizeRecommend(obj.recommend),
        distill: normalizeDistill(obj.distill),
      };
    } catch {
      /* 首次运行没有配置文件 */
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch (e) {
      console.error('[store] 保存配置失败:', e && e.message);
    }
  }

  get cookie() {
    return this.data.cookie || '';
  }

  get profile() {
    return this.data.profile || null;
  }

  get loggedIn() {
    return Boolean(this.data.cookie && /MUSIC_U=/.test(this.data.cookie));
  }

  setSession(cookie, profile) {
    this.data.cookie = cookie || '';
    this.data.profile = profile || null;
    if (!this.data.platforms) this.data.platforms = normalizePlatforms(null);
    if (this.data.cookie || this.data.profile) {
      this.data.platforms.sessions.netease = { cookie: this.data.cookie, profile: this.data.profile, updatedAt: Date.now() };
    } else {
      delete this.data.platforms.sessions.netease;
    }
    this.save();
  }

  clearSession() {
    this.data.cookie = '';
    this.data.profile = null;
    if (this.data.platforms && this.data.platforms.sessions) delete this.data.platforms.sessions.netease;
    this.save();
  }

  // ---------------- 多平台 ----------------
  get platforms() {
    return this.data.platforms;
  }

  setActivePlatform(id) {
    const pid = normalizePlatformId(id);
    if (!this.data.platforms) this.data.platforms = normalizePlatforms(null);
    this.data.platforms.active = pid;
    this.save();
    return pid;
  }

  /** 获取某个平台已保存的会话（没有则返回 null） */
  getPlatformSession(id) {
    const pid = String(id || '');
    if (pid === 'netease') {
      if (this.loggedIn || this.data.profile) return { cookie: this.data.cookie || '', profile: this.data.profile || null };
      const s = this.data.platforms && this.data.platforms.sessions ? this.data.platforms.sessions.netease : null;
      return s ? { cookie: s.cookie || '', profile: s.profile || null, method: s.method || '' } : null;
    }
    const s = this.data.platforms && this.data.platforms.sessions ? this.data.platforms.sessions[pid] : null;
    return s ? { cookie: s.cookie || '', profile: s.profile || null, method: s.method || '' } : null;
  }

  /**
   * 写入 / 清除其它平台会话（仅本机保存，不返回给渲染层）。
   * @param {string} id 平台 id（qq / kugou / kuwo / soda）
   * @param {{cookie?:string, profile?:object|null, method?:string}|null} session 传 null 清除登录态
   */
  setPlatformSession(id, session) {
    const pid = String(id || '');
    if (!isPlatformId(pid) || pid === 'netease' || pid === 'local') return;
    if (!this.data.platforms) this.data.platforms = normalizePlatforms(null);
    if (!this.data.platforms.sessions) this.data.platforms.sessions = {};
    if (!session || (!session.cookie && !session.profile)) {
      delete this.data.platforms.sessions[pid];
    } else {
      const method = session.method === 'qr' || session.method === 'cookie' ? session.method : '';
      this.data.platforms.sessions[pid] = {
        cookie: String(session.cookie || ''),
        profile: session.profile && typeof session.profile === 'object' ? session.profile : null,
        updatedAt: Date.now(),
        method,
      };
    }
    this.save();
  }

  // ---------------- 配色方案 ----------------
  get theme() {
    return normalizeTheme(this.data.theme);
  }

  setTheme(theme) {
    this.data.theme = normalizeTheme(theme);
    this.save();
    return this.data.theme;
  }

  // ---------------- 本地曲库 ----------------
  get local() {
    return normalizeLocal(this.data.local);
  }

  setLocal(local) {
    this.data.local = normalizeLocal(local);
    this.save();
    return this.data.local;
  }

  /** 当前（或最近一次）每日推荐会话；跨天由业务层判断并重新生成 */
  get daily() {
    return this.data.daily && typeof this.data.daily === 'object' ? this.data.daily : null;
  }

  setDaily(daily) {
    this.data.daily = daily && typeof daily === 'object' ? daily : null;
    this.save();
  }

  /** 听歌蒸馏沉淀：历史听歌/反馈记录与会话汇总 */
  get recommend() {
    return normalizeRecommend(this.data.recommend);
  }

  setRecommend(rec) {
    this.data.recommend = normalizeRecommend(rec);
    this.save();
  }

  /** 风格蒸馏：门槛 / 长歌单长度 / 已完成的里程碑 / 最近 5 份长歌单 */
  get distill() {
    return normalizeDistill(this.data.distill);
  }

  setDistill(distill) {
    this.data.distill = normalizeDistill(distill);
    this.save();
  }
}

module.exports = { Store, normalizeRecommend, normalizeDistill, normalizePlatforms, normalizeLocal };
