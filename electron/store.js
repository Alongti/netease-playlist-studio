'use strict';

// 本地配置存储（仅保存在本机 userData 目录，不上传任何服务器）
const fs = require('fs');
const path = require('path');

class Store {
  /** @param {string} dir 配置目录（Electron app.getPath('userData')） */
  constructor(dir) {
    this.file = path.join(dir, 'studio-config.json');
    this.data = { cookie: '', profile: null };
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const obj = JSON.parse(raw);
      this.data = {
        cookie: typeof obj.cookie === 'string' ? obj.cookie : '',
        profile: obj.profile && typeof obj.profile === 'object' ? obj.profile : null,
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
}

module.exports = { Store };