'use strict';

// 本地配置存储（仅保存在本机 userData 目录，不上传任何服务器）
const fs = require('fs');
const path = require('path');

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

class Store {
  /** @param {string} dir 配置目录（Electron app.getPath('userData')） */
  constructor(dir) {
    this.file = path.join(dir, 'studio-config.json');
    this.data = { cookie: '', profile: null, daily: null, recommend: { feedback: [], sessions: [] }, distill: normalizeDistill(null) };
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const obj = JSON.parse(raw);
      this.data = {
        cookie: typeof obj.cookie === 'string' ? obj.cookie : '',
        profile: obj.profile && typeof obj.profile === 'object' ? obj.profile : null,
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
    this.save();
  }

  clearSession() {
    this.data.cookie = '';
    this.data.profile = null;
    this.save();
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

module.exports = { Store, normalizeRecommend, normalizeDistill };
