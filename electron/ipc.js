'use strict';

const fs = require('fs');
const path = require('path');
const { ipcMain, app, shell, dialog } = require('electron');
const { normalizeCookieString, parsePlaylistSource, chunk } = require('./util');
const netease = require('./netease');
const { runCore } = require('./python');
const { estimateFeatures, yearFromPublishTime, buildSequenceTrack, round2 } = require('./sequence');
const recommend = require('./recommend');
const { registerUpdaterIpc } = require('./updater');
const platformsMeta = require('./platforms');
const platformAdapters = require('./platform-adapters');
const platformLogin = require('./platform-login');
const lyrics = require('./lyrics');
const localLibrary = require('./local-library');
const decoders = require('./decoders');
const account = require('./account');

const REFACTOR_MODES = new Set(['lang-era', 'lang', 'era', 'dedupe', 'none']);
const REFACTOR_SORTS = new Set(['original', 'pop', 'year', 'duration']);
const SEQ_MODES = new Set(['smooth', 'build', 'wind', 'wave', 'loop', 'bpm-up', 'bpm-down', 'genre']);

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 简单并发池 */
async function runPool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      // eslint-disable-next-line no-await-in-loop
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

function registerIpc({ store, getApiPort, getWindow, updater }) {
  const wikiCache = new Map();
  const outputsRoot = () => path.join(app.getPath('documents'), 'NeteasePlaylistStudio');
  const coreOpts = () => ({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    devPython: process.env.STUDIO_PYTHON || 'python',
  });
  const send = (channel, payload) => {
    const win = getWindow();
    try {
      if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
    } catch {
      /* 窗口已关闭 */
    }
  };
  const handle = (channel, fn) => {
    ipcMain.handle(channel, async (_ev, payload) => {
      try {
        const data = await fn(payload || {});
        return { ok: true, data };
      } catch (e) {
        return { ok: false, error: (e && e.message) || String(e), code: e && e.code };
      }
    });
  };
  const assertInsideOutputs = (p) => {
    const abs = path.resolve(String(p || ''));
    const root = path.resolve(outputsRoot());
    if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error('仅允许访问应用导出目录内的路径');
    return abs;
  };
  const requireLogin = () => {
    if (!store.loggedIn) throw new netease.NeteaseError('请先扫码登录网易云账号', 301);
    return store.cookie;
  };

  handle('app:info', async () => ({
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    apiPort: getApiPort(),
    outputsRoot: outputsRoot(),
  }));

  // ---------------- 应用内自动更新 ----------------
  if (updater) registerUpdaterIpc(handle, updater);

  // ---------------- 多平台 / 配色方案 / 本地曲库 / 统一播放 ----------------
  const coverDir = () => path.join(app.getPath('userData'), 'local-covers');
  const findLocalTrack = (id) => store.local.tracks.find((t) => t.id === String(id)) || null;

  const buildPlatformPayload = () => {
    const active = store.platforms.active;
    const list = platformsMeta.listPlatforms().map((p) => {
      if (p.id === 'local') {
        const lib = store.local;
        return { ...p, loggedIn: true, profile: { nickname: `本机曲库 · ${lib.tracks.length} 首` } };
      }
      const session = store.getPlatformSession(p.id) || null;
      const loggedIn = p.id === 'netease' ? store.loggedIn : Boolean(session && session.cookie);
      const profile = loggedIn ? (session && session.profile) || null : null;
      // 注意：只下发脱敏后的 profile / 登录方式，绝不下发原始 Cookie
      return {
        ...p,
        loggedIn,
        profile,
        loginMethod: loggedIn && session && session.method ? session.method : '',
        capabilitiesLoggedIn: p.capabilitiesLoggedIn || {},
        loginMethods: Array.isArray(p.loginMethods) ? p.loginMethods : [],
      };
    });
    return { active, theme: store.theme, platforms: list };
  };

  handle('platforms:list', async () => buildPlatformPayload());

  handle('platform:setActive', async ({ platform } = {}) => {
    if (!platformsMeta.isPlatformId(platform)) throw new Error('未知平台：' + String(platform || ''));
    store.setActivePlatform(platform);
    return buildPlatformPayload();
  });

  handle('theme:get', async () => store.theme);
  handle('theme:set', async (raw = {}) => store.setTheme(raw));

  // 第三方平台适配器（QQ 音乐 / 酷狗 / 酷我 / 汽水）：请求时从本机 store 读取对应用户 Cookie（未登录为空，仅发往对应官方域名）
  const adapterMap = platformAdapters.registerPlatformAdapterIpc(handle, {
    getCookie: (platform) => {
      const session = store.getPlatformSession(platform);
      return (session && session.cookie) || '';
    },
  });
  // 第三方平台登录（QQ 扫码 / 各平台导入 Cookie / 退出登录）；网易云继续走 auth:*
  platformLogin.registerPlatformLoginIpc(handle, { store });

  handle('local:library', async () => store.local);

  handle('local:pickFolders', async () => {
    const res = await dialog.showOpenDialog(getWindow(), {
      title: '选择本地音乐文件夹',
      properties: ['openDirectory', 'multiSelections'],
    });
    if (res.canceled || !res.filePaths.length) return { folders: [] };
    return { folders: res.filePaths };
  });

  handle('local:addFolder', async ({ folder } = {}) => {
    const abs = path.resolve(String(folder || ''));
    if (!folder || !fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error('文件夹不存在：' + String(folder || ''));
    const cur = store.local;
    const folders = Array.from(new Set([...cur.folders, abs])).slice(0, 50);
    return store.setLocal({ ...cur, folders });
  });

  handle('local:removeFolder', async ({ folder } = {}) => {
    const abs = path.resolve(String(folder || ''));
    const cur = store.local;
    const prefix = abs.endsWith(path.sep) ? abs : abs + path.sep;
    const folders = cur.folders.filter((f) => path.resolve(f) !== abs);
    const tracks = cur.tracks.filter((t) => {
      const p = path.resolve(t.path);
      return p !== abs && !p.startsWith(prefix);
    });
    return store.setLocal({ folders, tracks });
  });

  handle('local:scan', async ({ folders } = {}) => {
    const cur = store.local;
    const list = Array.isArray(folders) && folders.length ? folders.map((f) => path.resolve(String(f))).filter((f) => fs.existsSync(f)) : cur.folders;
    if (!list.length) throw new Error('请先添加本地音乐文件夹');
    send('local:progress', { done: 0, total: 0, scanning: true });
    const tracks = localLibrary.scanFolders(list, {
      coverDir: coverDir(),
      onProgress: (p) => send('local:progress', p),
    });
    const local = store.setLocal({ folders: list, tracks });
    send('local:progress', { done: tracks.length, total: tracks.length, scanning: false, finished: true });
    return local;
  });

  handle('local:showFile', async ({ trackId } = {}) => {
    const t = findLocalTrack(trackId);
    if (!t) throw new Error('本地曲目不存在');
    if (!fs.existsSync(t.path)) throw new Error('本地文件已不存在：' + t.path);
    shell.showItemInFolder(t.path);
    return { shown: t.path };
  });

  handle('player:qualities', async () => ({
    netease: Object.entries(netease.QUALITY_LEVELS).map(([id, v]) => ({ id, label: v.label, br: v.br })),
    local: [{ id: 'source', label: '本地源文件', br: 0 }],
  }));

  handle('player:url', async ({ platform = 'netease', trackId, quality = 'standard' } = {}) => {
    if (platform === 'local') {
      const t = findLocalTrack(trackId);
      if (!t) throw new Error('本地曲目不存在，请重新扫描曲库');
      if (!fs.existsSync(t.path)) throw new Error('本地文件已不存在：' + t.path);
      if (t.encrypted) {
        const label = decoders.kindLabel(t.encrypted);
        try {
          decoders.readDecryptHeader(t.path, t.encrypted);
        } catch (e) {
          throw new Error(`${label} 文件已损坏或无法解码：${(e && e.message) || '未知错误'}（${t.title || t.path}）`);
        }
      }
      return {
        url: 'studio-local://track/' + t.id,
        platform: 'local',
        quality: 'source',
        qualityLabel: t.encrypted ? `${decoders.kindLabel(t.encrypted)} 解码 · ${(t.format || '音频').toUpperCase()}` : '本地源文件',
        br: 0,
        decoded: Boolean(t.encrypted),
      };
    }
    if (platform === 'netease') {
      const sid = Number(trackId);
      if (!Number.isFinite(sid) || sid <= 0) throw new Error('歌曲 ID 不合法');
      const res = await netease.songUrl(sid, store.cookie, quality);
      if (!res.url) throw new Error(res.error || '没有可用的播放链接');
      return { ...res, platform: 'netease', quality: res.quality, qualityLabel: res.levelLabel || '' };
    }
    if (adapterMap[platform]) {
      const res = await adapterMap[platform].songUrl(String(trackId || ''), { quality });
      if (!res || !res.url) throw new Error('该平台没有可用的播放链接');
      return {
        ...res,
        platform,
        quality: res.quality || 'standard',
        qualityLabel: res.qualityLabel || (res.quality === 'standard' ? '标准音质' : String(res.quality || '在线音质')),
        br: Number(res.br) || 0,
      };
    }
    throw new Error('该平台尚未接入在线播放接口');
  });

  handle('player:lyric', async ({ platform = 'netease', trackId } = {}) => {
    if (platform === 'local') {
      const t = findLocalTrack(trackId);
      if (!t) throw new Error('本地曲目不存在');
      const raw = localLibrary.readLyrics(t.path);
      return { ...lyrics.buildLyricBundle({ raw }), source: raw ? 'lrc' : 'none' };
    }
    if (platform === 'netease') {
      const sid = Number(trackId);
      if (!Number.isFinite(sid) || sid <= 0) throw new Error('歌曲 ID 不合法');
      const l = await netease.lyric(sid, store.cookie);
      return { ...lyrics.buildLyricBundle({ raw: l.raw, translated: l.translated }), source: l.raw ? 'netease' : 'none' };
    }
    if (adapterMap[platform]) {
      const l = await adapterMap[platform].lyric(String(trackId || ''));
      const raw = (l && l.raw) || '';
      const translated = (l && l.translated) || '';
      return { ...lyrics.buildLyricBundle({ raw, translated }), source: raw ? platform : 'none' };
    }
    throw new Error('该平台尚未接入歌词接口');
  });

  // ---------------- 歌曲详情 / 相似 / 百科 / 红心 / 评论 ----------------
  handle('player:detail', async ({ platform = 'netease', trackId } = {}) => {
    if (platform === 'local') {
      const t = findLocalTrack(trackId);
      if (!t) throw new Error('本地曲目不存在，请重新扫描曲库');
      return {
        platform: 'local',
        id: String(t.id),
        name: t.title || '未知歌曲',
        artists: [t.artist].filter(Boolean),
        album: t.album || '',
        albumId: 0,
        coverUrl: t.coverExt ? 'studio-local://cover/' + t.id : '',
        durationMs: t.durationMs || 0,
        publishTime: 0,
        year: t.year || null,
        likedCount: null,
        likedCountDesc: '',
        commentCount: null,
        shareCount: null,
        liked: null,
        loggedIn: false,
        local: true,
        encrypted: t.encrypted || '',
        format: t.format || t.ext || '',
      };
    }
    if (platform !== 'netease') {
      return { unsupported: true, platform, message: '该平台播放器能力尚未接入' };
    }
    const sid = Number(trackId);
    if (!Number.isFinite(sid) || sid <= 0) throw new Error('歌曲 ID 不合法');
    const cookie = store.cookie;
    const loggedIn = store.loggedIn;
    const songs = await netease.songDetailSongs([sid], cookie);
    if (!songs.length) throw new Error('没有找到这首歌（ID ' + sid + '）');
    // 计数字段逐项降级：任一接口失败则返回 null，界面显示「—」，不填假数字
    let likedCount = null;
    let likedCountDesc = '';
    let commentCount = null;
    try {
      const rc = await netease.songRedCount(sid, cookie);
      likedCount = rc.likedCount;
      likedCountDesc = rc.likedCountDesc;
    } catch { /* 红心数量不可用 */ }
    try {
      const cm = await netease.songComments(sid, cookie, 5, 0);
      commentCount = cm.total;
    } catch { /* 评论数量不可用 */ }
    let liked = null;
    if (loggedIn) {
      try {
        const ck = await netease.songLikeCheck([sid], cookie);
        liked = ck.checked.includes(sid);
      } catch { liked = null; }
    }
    return netease.normalizeDetailSong(songs[0], { likedCount, likedCountDesc, commentCount, shareCount: null, liked, loggedIn });
  });

  handle('player:similar', async ({ platform = 'netease', trackId } = {}) => {
    if (platform !== 'netease') return { unsupported: true, message: '该平台相似推荐尚未接入' };
    const sid = Number(trackId);
    if (!(sid > 0)) throw new Error('歌曲 ID 不合法');
    const tracks = await netease.similarSongs(sid, store.cookie);
    return { platform: 'netease', tracks };
  });

  handle('player:wiki', async ({ platform = 'netease', trackId } = {}) => {
    if (platform !== 'netease') return { unsupported: true, message: '该平台百科信息尚未接入' };
    const sid = Number(trackId);
    if (!(sid > 0)) throw new Error('歌曲 ID 不合法');
    let meta;
    if (wikiCache.has(sid)) {
      meta = wikiCache.get(sid);
    } else {
      try {
        meta = await netease.wikiSummary(sid, store.cookie);
        wikiCache.set(sid, meta);
      } catch (e) {
        meta = { genres: [], tags: [], languages: [], bpm: null, error: (e && e.message) || String(e) };
      }
    }
    let year = null;
    try {
      const y = await netease.songYearMap([sid], store.cookie);
      year = y[String(sid)] || null;
    } catch { /* 年份不可用 */ }
    return { platform: 'netease', meta: { ...meta, year } };
  });

  handle('player:like', async ({ platform = 'netease', trackId, like = false } = {}) => {
    const perm = netease.likePermission(platform, store.loggedIn);
    if (perm.readOnly) return perm;
    const sid = Number(trackId);
    if (!(sid > 0)) throw new Error('歌曲 ID 不合法');
    const r = await netease.songLike(sid, Boolean(like), store.cookie);
    if (r.code === 200) return { ok: true, liked: Boolean(like) };
    return { ok: false, error: r.message || ('操作失败（code=' + r.code + '）') };
  });

  handle('player:comments', async ({ platform = 'netease', trackId, limit = 20, offset = 0 } = {}) => {
    if (platform !== 'netease') return { unsupported: true, message: '该平台评论尚未接入' };
    const sid = Number(trackId);
    if (!(sid > 0)) throw new Error('歌曲 ID 不合法');
    return await netease.songComments(sid, store.cookie, limit, offset);
  });

  // ---------------- 自有账号体系（接口预留） ----------------
  handle('account:status', async () => account.accountState());
  handle('account:register', async () => {
    throw account.accountUnsupported('注册');
  });
  handle('account:login', async () => {
    throw account.accountUnsupported('登录');
  });

  // ---------------- 登录 ----------------
  handle('auth:status', async () => {
    if (!store.loggedIn) return { loggedIn: false, profile: store.profile };
    return { loggedIn: true, profile: store.profile };
  });

  handle('auth:refresh', async () => {
    if (!store.loggedIn) return { loggedIn: false, profile: null };
    try {
      const profile = await netease.account(store.cookie);
      store.setSession(store.cookie, profile);
      return { loggedIn: true, profile };
    } catch {
      return { loggedIn: true, profile: store.profile, stale: true };
    }
  });

  handle('auth:qr', async () => {
    const k = await netease.apiGet('/login/qr/key', { timestamp: Date.now() });
    const key = k && k.data && k.data.unikey;
    if (!key) throw new Error('获取登录二维码失败，请稍后重试');
    const c = await netease.apiGet('/login/qr/create', { key, qrimg: 'true', timestamp: Date.now() });
    const image = c && c.data && c.data.qrimg;
    if (!image) throw new Error('生成登录二维码失败，请稍后重试');
    return { key, image };
  });

  handle('auth:qrCheck', async ({ key }) => {
    if (!key) throw new Error('缺少二维码 key');
    const j = await netease.apiGet('/login/qr/check', { key, timestamp: Date.now() });
    const code = Number(j.code);
    if (code === 803) {
      const cookie = normalizeCookieString(j.cookie || '');
      if (!cookie || !/MUSIC_U=/.test(cookie)) throw new Error('登录成功但未获取到有效登录凭证，请重试');
      const profile = await netease.account(cookie);
      store.setSession(cookie, profile);
      return { code, profile, message: '登录成功' };
    }
    return { code, message: j.message || '' };
  });

  handle('auth:logout', async () => {
    store.clearSession();
    return {};
  });

  // ---------------- 歌单读取 ----------------
  handle('playlists:list', async () => {
    const cookie = requireLogin();
    let profile = store.profile;
    if (!profile || !profile.uid) {
      profile = await netease.account(cookie);
      store.setSession(cookie, profile);
    }
    const playlists = await netease.userPlaylists(cookie, profile.uid);
    return { uid: profile.uid, playlists };
  });

  handle('playlist:get', async ({ id }) => {
    const pid = Number(id);
    if (!Number.isFinite(pid) || pid <= 0) throw new Error('歌单 ID 不合法');
    return await netease.playlistDetail(pid, store.cookie);
  });

  // ---------------- 歌曲百科标签（曲风 / 标签 / 语种 / BPM） ----------------
  handle('classify:fetch', async ({ ids }) => {
    const list = Array.isArray(ids) ? [...new Set(ids.map(Number).filter((n) => Number.isFinite(n) && n > 0))] : [];
    const missing = list.filter((id) => !wikiCache.has(id));
    let done = 0;
    const total = missing.length;
    if (total > 0) send('classify:progress', { done, total });
    await runPool(missing, 5, async (id) => {
      try {
        const meta = await netease.wikiSummary(id, store.cookie);
        wikiCache.set(id, meta);
      } catch (e) {
        wikiCache.set(id, { genres: [], tags: [], languages: [], bpm: null, error: (e && e.message) || String(e) });
      }
      done += 1;
      send('classify:progress', { done, total });
    });
    // 补全发行年份，并估算能量 / 情绪明暗 / 氛围，供筛选与排序使用
    let years = {};
    try { years = await netease.songYearMap(list, store.cookie); } catch { years = {}; }
    const meta = {};
    for (const id of list) {
      const base = wikiCache.get(id) || { genres: [], tags: [], languages: [], bpm: null };
      const year = years[String(id)] || null;
      const f = estimateFeatures({ genres: base.genres, tags: base.tags, bpm: base.bpm });
      meta[String(id)] = {
        ...base,
        year,
        energy: round2(f.energy),
        valence: round2(f.valence),
        mood: f.mood,
      };
    }
    return { meta };
  });

  // ---------------- 新建歌单（创建 + 加歌） ----------------
  handle('playlist:create', async ({ name, trackIds }) => {
    const cookie = requireLogin();
    const ids = Array.isArray(trackIds) ? trackIds.map(Number).filter((n) => Number.isFinite(n) && n > 0) : [];
    const { id } = await netease.createPlaylist(name, cookie);
    let added = 0;
    let failed = 0;
    if (ids.length) {
      send('playlist:progress', { done: 0, total: ids.length });
      const r = await netease.addTracks(id, ids, cookie, (p) => send('playlist:progress', p));
      added = r.added;
      failed = r.failed;
    }
    return { id, added, failed, total: ids.length };
  });

  handle('playlist:delete', async ({ id }) => {
    const cookie = requireLogin();
    const j = await netease.deletePlaylist(id, cookie);
    return j;
  });

  // ---------------- 解析与重构（调用 studio-core） ----------------
  handle('refactor:run', async ({ source, mode = 'lang-era', sort = 'original', keepUnavailable = false, noAlbumFetch = false }) => {
    if (!REFACTOR_MODES.has(mode)) throw new Error('不支持的重构模式：' + mode);
    if (!REFACTOR_SORTS.has(sort)) throw new Error('不支持的排序方式：' + sort);
    const parsed = parsePlaylistSource(source);
    const cookie = store.cookie;
    if (parsed.type === 'liked' && !cookie) throw new netease.NeteaseError('读取「我喜欢的音乐」需要先扫码登录', 301);
    const outRoot = path.join(outputsRoot(), '重构报告', stamp());
    fs.mkdirSync(outRoot, { recursive: true });
    const args = ['refactor', parsed.type === 'liked' ? 'liked' : String(parsed.id), '--mode', mode, '--sort', sort, '--out', outRoot];
    if (cookie) args.push('--cookie', cookie);
    if (keepUnavailable) args.push('--keep-unavailable');
    if (noAlbumFetch) args.push('--no-album-fetch');
    send('task:log', { task: 'refactor', line: '开始解析歌单…' });
    const res = await runCore(coreOpts(), args, {
      onLine: (line) => send('task:log', { task: 'refactor', line }),
    });
    if (res.code !== 0) {
      const lastErr = (res.stderr || res.stdout || '').trim().split(/\r?\n/).slice(-3).join(' ');
      throw new Error(lastErr || '重构失败（核心退出码 ' + res.code + '）');
    }
    const dirs = fs.readdirSync(outRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(outRoot, d.name));
    const playlistDir = dirs.find((d) => fs.existsSync(path.join(d, 'restructured_plan.json')));
    if (!playlistDir) throw new Error('重构完成但未找到输出文件');
    const plan = JSON.parse(fs.readFileSync(path.join(playlistDir, 'restructured_plan.json'), 'utf8'));
    return {
      outRoot,
      dir: playlistDir,
      reportPath: path.join(playlistDir, 'report.md'),
      csvPath: path.join(playlistDir, 'analysis.csv'),
      planPath: path.join(playlistDir, 'restructured_plan.json'),
      plan,
    };
  });

  // ---------------- 风格分组报告（只读，调用 studio-core） ----------------
  handle('style:run', async () => {
    const cookie = requireLogin();
    let profile = store.profile;
    if (!profile || !profile.uid) {
      profile = await netease.account(cookie);
      store.setSession(cookie, profile);
    }
    const all = await netease.userPlaylists(cookie, profile.uid);
    const picks = all.filter((p) => !p.subscribed);
    send('task:log', { task: 'style', line: `发现 ${picks.length} 个自建歌单（含我喜欢的音乐），开始拉取曲目…` });
    const raw = { uid: profile.uid, plMap: {}, songs: {} };
    const songPl = {};
    let idx = 0;
    for (const p of picks) {
      idx += 1;
      // eslint-disable-next-line no-await-in-loop
      const detail = await netease.playlistDetail(p.id, cookie);
      const ids = [];
      for (const t of detail.tracks) {
        if (!raw.songs[String(t.id)]) {
          raw.songs[String(t.id)] = { id: t.id, name: t.name, artists: t.artists, album: t.album };
        }
        if (!songPl[String(t.id)]) songPl[String(t.id)] = [];
        if (!songPl[String(t.id)].includes(p.name)) songPl[String(t.id)].push(p.name);
        ids.push(t.id);
      }
      raw.plMap[p.id] = { name: p.name, ids, trackCount: detail.tracks.length };
      send('task:log', { task: 'style', line: `(${idx}/${picks.length}) ${p.name}：${detail.tracks.length} 首` });
    }
    for (const sid of Object.keys(raw.songs)) raw.songs[sid].pl = songPl[sid] || [];
    const outDir = path.join(outputsRoot(), '风格分组报告', stamp());
    fs.mkdirSync(outDir, { recursive: true });
    const rawPath = path.join(outDir, 'raw.json');
    fs.writeFileSync(rawPath, JSON.stringify(raw), 'utf8');
    send('task:log', { task: 'style', line: `共去重 ${Object.keys(raw.songs).length} 首歌，开始曲风分类…` });
    const res = await runCore(coreOpts(), ['style-report', '--raw', rawPath, '--out', outDir], {
      onLine: (line) => {
        if (!line.startsWith('__STUDIO_SUMMARY__')) send('task:log', { task: 'style', line });
      },
    });
    if (res.code !== 0) {
      const lastErr = (res.stderr || res.stdout || '').trim().split(/\r?\n/).slice(-3).join(' ');
      throw new Error(lastErr || '风格分组失败（核心退出码 ' + res.code + '）');
    }
    const summaryLine = (res.stdout || '').split(/\r?\n/).find((l) => l.startsWith('__STUDIO_SUMMARY__'));
    let summary = { total: Object.keys(raw.songs).length, playlists: picks.length, groups: [] };
    if (summaryLine) {
      try { summary = { ...summary, ...JSON.parse(summaryLine.replace('__STUDIO_SUMMARY__', '')) }; } catch {}
    }
    return {
      dir: outDir,
      htmlPath: path.join(outDir, '歌单风格分组.html'),
      mdPath: path.join(outDir, '歌单风格分组.md'),
      ...summary,
    };
  });

  // ---------------- 智能衔接（调用 studio-core sequence） ----------------
  handle('sequence:run', async ({ source, mode = 'smooth' }) => {
    if (!SEQ_MODES.has(mode)) throw new Error('不支持的衔接风格：' + mode);
    const parsed = parsePlaylistSource(source);
    const cookie = store.cookie;
    let pid;
    if (parsed.type === 'liked') {
      if (!store.loggedIn) throw new netease.NeteaseError('读取「我喜欢的音乐」需要先扫码登录', 301);
      let profile = store.profile;
      if (!profile || !profile.uid) {
        profile = await netease.account(cookie);
        store.setSession(cookie, profile);
      }
      const all = await netease.userPlaylists(cookie, profile.uid);
      const liked = all.find((p) => p.specialType === 5);
      if (!liked) throw new netease.NeteaseError('没有在账号里找到「我喜欢的音乐」歌单', 404);
      pid = liked.id;
    } else {
      pid = parsed.id;
    }
    const detail = await netease.playlistDetail(pid, cookie);
    if (!detail.tracks.length) throw new Error('歌单为空或无法读取曲目');
    const tracks = detail.tracks;
    send('task:log', { task: 'sequence', line: `已读取「${detail.info.name}」共 ${tracks.length} 首，正在分析 BPM / 曲风 / 情绪…` });
    send('sequence:progress', { stage: 'meta', done: 0, total: tracks.length });
    const metaMap = {};
    let done = 0;
    await runPool(tracks, 5, async (t) => {
      try {
        metaMap[t.id] = await netease.wikiSummary(t.id, cookie);
      } catch (e) {
        metaMap[t.id] = { genres: [], tags: [], languages: [], bpm: null };
      }
      done += 1;
      send('sequence:progress', { stage: 'meta', done, total: tracks.length });
    });
    send('task:log', { task: 'sequence', line: '正在补全发行年份…' });
    let years = {};
    try { years = await netease.songYearMap(tracks.map((t) => t.id), cookie); } catch { years = {}; }
    const seqTracks = tracks.map((t) => {
      const m = metaMap[t.id] || {};
      return buildSequenceTrack(t, { ...m, year: years[String(t.id)] || null });
    });
    const outDir = path.join(outputsRoot(), '衔接排序', stamp());
    fs.mkdirSync(outDir, { recursive: true });
    const inputPath = path.join(outDir, 'sequence_input.json');
    fs.writeFileSync(inputPath, JSON.stringify({ source: detail.info, config: { mode }, tracks: seqTracks }), 'utf8');
    send('task:log', { task: 'sequence', line: `特征分析完成，正在计算「${mode}」衔接顺序…` });
    const res = await runCore(coreOpts(), ['sequence', '--in', inputPath, '--out', outDir], {
      onLine: (line) => {
        if (!line.startsWith('__STUDIO')) send('task:log', { task: 'sequence', line });
      },
    });
    if (res.code !== 0) {
      const lastErr = (res.stderr || res.stdout || '').trim().split(/\r?\n/).slice(-3).join(' ');
      throw new Error(lastErr || '衔接排序失败（核心退出码 ' + res.code + '）');
    }
    const planPath = path.join(outDir, 'sequence_plan.json');
    if (!fs.existsSync(planPath)) throw new Error('衔接排序完成但未找到输出文件');
    const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
    return { dir: outDir, reportPath: path.join(outDir, 'sequence_report.md'), csvPath: path.join(outDir, 'sequence.csv'), planPath, plan };
  });

  // ---------------- 每日推荐 · 听歌蒸馏 ----------------
  const wikiOf = (id) => wikiCache.get(Number(id)) || { genres: [], tags: [], languages: [], bpm: null };
  const fetchWikiBatch = async (ids, cookie, onProgress) => {
    const list = [...new Set((ids || []).map(Number).filter((n) => Number.isFinite(n) && n > 0))];
    const missing = list.filter((id) => !wikiCache.has(id));
    let done = 0;
    const total = missing.length;
    if (onProgress && total > 0) onProgress(0, total);
    if (total > 0) {
      await runPool(missing, 6, async (id) => {
        try {
          wikiCache.set(id, await netease.wikiSummary(id, cookie));
        } catch (e) {
          wikiCache.set(id, { genres: [], tags: [], languages: [], bpm: null, error: (e && e.message) || String(e) });
        }
        done += 1;
        if (onProgress) onProgress(done, total);
      });
    }
    return list;
  };

  const dailyReasonText = (source, track) => {
    const parts = [];
    if (source.simiSeedName) parts.push(`与最近常听的《${source.simiSeedName}》相似`);
    if (source.fromRecommend) parts.push(source.recommendReason ? `网易云每日推荐 · ${source.recommendReason}` : '来自网易云每日推荐');
    else if (source.fromFm) parts.push('来自私人 FM');
    if (!parts.length) parts.push('匹配你的听歌口味');
    return parts.join('；');
  };

  /** 读取每日推荐 / 风格蒸馏共用的基准：最近播放，太少时退回「我喜欢的音乐」 */
  const loadSeedPool = async (cookie) => {
    let recent = [];
    try {
      recent = await netease.recentSongs(cookie, 100);
    } catch (e) {
      recent = [];
    }
    let seedPool = recent.slice(0, 30);
    let seedSource = '最近播放';
    if (seedPool.length < 5) {
      // 最近播放太少时，退回「我喜欢的音乐」当基准
      try {
        let profile = store.profile;
        if (!profile || !profile.uid) {
          profile = await netease.account(cookie);
          store.setSession(cookie, profile);
        }
        const all = await netease.userPlaylists(cookie, profile.uid);
        const liked = all.find((p) => p.specialType === 5);
        if (liked) {
          const detail = await netease.playlistDetail(liked.id, cookie);
          if (detail.tracks.length > seedPool.length) {
            seedPool = detail.tracks.slice(0, 30);
            seedSource = '我喜欢的音乐';
          }
        }
      } catch {
        /* 忽略，继续用已有的种子 */
      }
    }
    return { recent, seedPool, seedSource };
  };

  const buildDailySession = async (cookie, { excludeIds = [], batchNo = 1 } = {}) => {
    const today = recommend.localDateStr();
    const recStore = store.recommend;
    const feedback = recStore.feedback || [];
    const prevIds = new Set((excludeIds || []).map(Number));

    send('daily:progress', { stage: 'seeds', done: 0, total: 1, text: '正在读取最近播放记录…' });
    const { recent, seedPool, seedSource } = await loadSeedPool(cookie);
    const recentIds = new Set(recent.map((t) => t.id));
    if (!seedPool.length) throw new Error('最近播放和「我喜欢的音乐」都是空的，先去网易云听几首歌再来吧');

    const seedTop = seedPool.slice(0, 20).map((track, idx) => ({ track, weight: Math.round((1 - idx * 0.03) * 100) / 100 }));
    send('daily:progress', { stage: 'seeds', done: 1, total: 1, text: `基准：${seedSource} ${recent.length} 首，开始匹配相似歌曲…` });

    // 候选池：相似歌曲（每首种子最多 5 首）+ 每日推荐 + 私人 FM
    const cand = new Map();
    const addCand = (song, patch = {}) => {
      const id = Number(song && song.id);
      if (!(id > 0) || !song.name) return;
      if (recentIds.has(id) || prevIds.has(id)) return;
      if (song.durationMs && song.durationMs < 30000) return;
      let entry = cand.get(id);
      if (!entry) {
        entry = { track: { ...song }, source: { simiScore: 0, simiSeedName: '', fromRecommend: false, recommendReason: '', fromFm: false, kinds: {} } };
        cand.set(id, entry);
      } else {
        if (!entry.track.coverUrl && song.coverUrl) entry.track.coverUrl = song.coverUrl;
        if (!entry.track.publishTime && song.publishTime) entry.track.publishTime = song.publishTime;
      }
      const s = entry.source;
      if (patch.simiScore) {
        if (patch.simiScore > s.simiScore) {
          s.simiScore = patch.simiScore;
          s.simiSeedName = patch.simiSeedName || s.simiSeedName;
        }
        s.kinds.simi = true;
      }
      if (patch.fromRecommend) {
        s.fromRecommend = true;
        s.kinds.recommend = true;
        if (patch.recommendReason) s.recommendReason = patch.recommendReason;
      }
      if (patch.fromFm) {
        s.fromFm = true;
        s.kinds.fm = true;
      }
    };

    let simiDone = 0;
    await runPool(seedTop, 4, async (seed, rank) => {
      try {
        const songs = await netease.similarSongs(seed.track.id, cookie);
        songs.forEach((s, idx) => {
          const simiScore = Math.min(1, seed.weight * Math.max(0.35, 1 - 0.1 * idx));
          addCand(s, { simiScore, simiSeedName: seed.track.name });
        });
      } catch {
        /* 单首种子失败不影响整体 */
      }
      simiDone += 1;
      send('daily:progress', { stage: 'candidates', done: simiDone, total: seedTop.length, text: `正在匹配相似歌曲（${simiDone}/${seedTop.length}）` });
    });

    try {
      const recSongs = await netease.recommendSongs(cookie);
      for (const s of recSongs) addCand(s, { fromRecommend: true, recommendReason: s.recommendReason || '' });
    } catch {
      /* 每日推荐接口失败时只依赖相似歌曲 */
    }
    try {
      const fmSongs = await netease.personalFm(cookie);
      for (const s of fmSongs) addCand(s, { fromFm: true });
    } catch {
      /* 私人 FM 失败可忽略 */
    }

    const pool = [...cand.values()]
      .map((c) => ({ ...c, pre: recommend.sourceScore({ ...c.source, paths: Object.keys(c.source.kinds).length }) }))
      .sort((a, b) => b.pre - a.pre)
      .slice(0, 80);
    if (!pool.length) throw new Error('没有找到可推荐的候选歌曲，请稍后再试');

    send('daily:progress', { stage: 'meta', done: 0, total: pool.length + seedTop.length, text: '正在分析曲风 / 标签 / BPM…' });
    const metaIds = [...new Set([...seedTop.map((s) => s.track.id), ...pool.map((p) => p.track.id)])];
    await fetchWikiBatch(metaIds, cookie, (done, total) => {
      send('daily:progress', { stage: 'meta', done, total: Math.max(total, 1), text: `正在分析曲风 / 标签 / BPM（${done}/${total}）` });
    });
    let years = {};
    try { years = await netease.songYearMap(metaIds, cookie); } catch { years = {}; }

    const buildFeature = (track) => recommend.toFeatureTrack(track, { ...wikiOf(track.id), year: years[String(track.id)] || null });
    const seedTracks = seedTop.map(({ track, weight }) => ({ ...buildFeature(track), weight }));
    const profile = recommend.buildTasteProfile({ seedTracks, feedback });

    send('daily:progress', { stage: 'scoring', done: 0, total: 1, text: '正在按口味画像打分并挑选 20 首…' });
    const scored = pool.map((p) => {
      const ft = buildFeature(p.track);
      const source = { ...p.source, paths: Object.keys(p.source.kinds).length };
      const sc = recommend.scoreCandidate({ ...ft, source }, profile, feedback);
      return { ...ft, score: sc.score, scoreParts: sc, reasonText: dailyReasonText(p.source, ft) };
    });
    const picked = recommend.selectDailyTracks(scored, { limit: 20, seed: `${today}#${batchNo}` });
    if (!picked.length) throw new Error('推荐评分结果为空，请稍后再试');

    const tracks = picked.map((t, idx) => ({
      index: idx + 1,
      id: t.id,
      name: t.name,
      artists: t.artists,
      album: t.album,
      durationMs: t.durationMs,
      coverUrl: t.coverUrl || '',
      genres: t.genres,
      genreKeys: t.genreKeys,
      tags: t.tags,
      languages: t.languages,
      bpm: t.bpm,
      year: t.year,
      energy: t.energy,
      valence: t.valence,
      mood: t.mood,
      reason: t.reasonText,
      score: Math.round(Number(t.score) * 100),
      play: { status: 'pending', listenedMs: 0, ratio: 0, plays: 0, updatedAt: 0 },
      feedback: null,
    }));

    const daily = {
      date: today,
      batchNo,
      createdAt: Date.now(),
      status: 'active',
      seedSource,
      seedCount: seedTracks.length,
      recentCount: recent.length,
      profileSnapshot: { ...recommend.summarizeProfile(profile, feedback), seedSource, recentCount: recent.length },
      tracks,
    };
    send('daily:progress', { stage: 'done', done: 1, total: 1, text: `今日 ${tracks.length} 首推荐已生成` });
    return daily;
  };

  let dailyJob = null;
  const runDailyJob = (worker) => {
    if (dailyJob) return dailyJob;
    dailyJob = Promise.resolve().then(worker).finally(() => { dailyJob = null; });
    return dailyJob;
  };
  const dailyMeta = () => ({ reasonOptions: recommend.REASON_OPTIONS, reasonLabels: recommend.REASON_LABELS });

  handle('daily:today', async () => {
    const cookie = requireLogin();
    const today = recommend.localDateStr();
    const existing = store.daily;
    if (existing && existing.date === today && Array.isArray(existing.tracks) && existing.tracks.length) {
      const summary = existing.status === 'summary' ? recommend.summarizeSession(existing.tracks) : null;
      return { daily: existing, profile: existing.profileSnapshot || null, generated: false, summary, ...dailyMeta() };
    }
    return runDailyJob(async () => {
      const again = store.daily;
      if (again && again.date === today && Array.isArray(again.tracks) && again.tracks.length) {
        const summary = again.status === 'summary' ? recommend.summarizeSession(again.tracks) : null;
        return { daily: again, profile: again.profileSnapshot || null, generated: false, summary, ...dailyMeta() };
      }
      const prev = store.daily;
      const excludeIds = prev && Array.isArray(prev.tracks) ? prev.tracks.map((t) => t.id) : [];
      const daily = await buildDailySession(cookie, { excludeIds, batchNo: 1 });
      store.setDaily(daily);
      return { daily, profile: daily.profileSnapshot || null, generated: true, ...dailyMeta() };
    });
  });

  handle('daily:generate', async () => {
    const cookie = requireLogin();
    return runDailyJob(async () => {
      const prev = store.daily;
      const today = recommend.localDateStr();
      const sameDay = Boolean(prev && prev.date === today && Array.isArray(prev.tracks));
      const excludeIds = sameDay ? prev.tracks.map((t) => t.id) : [];
      const batchNo = sameDay ? (Number(prev.batchNo) || 1) + 1 : 1;
      const daily = await buildDailySession(cookie, { excludeIds, batchNo });
      store.setDaily(daily);
      return { daily, profile: daily.profileSnapshot || null, generated: true, ...dailyMeta() };
    });
  });

  handle('daily:url', async ({ id }) => {
    const sid = Number(id);
    if (!Number.isFinite(sid) || sid <= 0) throw new Error('歌曲 ID 不合法');
    return await netease.songUrl(sid, store.cookie, 128000);
  });

  handle('daily:event', async ({ trackId, listenedMs = 0, durationMs = 0, status = 'skipped', ended = false }) => {
    const daily = store.daily;
    if (!daily || !Array.isArray(daily.tracks)) throw new Error('还没有生成今日推荐');
    const track = daily.tracks.find((t) => Number(t.id) === Number(trackId));
    if (!track) throw new Error('今日推荐里没有这首歌');
    let st = String(status || 'skipped');
    if (ended) st = 'completed';
    if (!recommend.PLAY_STATUSES.includes(st) || st === 'pending') throw new Error('不支持的播放状态：' + st);
    const dur = Number(durationMs) > 0 ? Number(durationMs) : Number(track.durationMs) || 0;
    const listened = Math.max(0, Math.round(Number(listenedMs) || 0));
    const ratio = dur > 0 ? Math.min(1, round2(listened / dur)) : 0;
    const prev = track.play || { status: 'pending', listenedMs: 0, ratio: 0, plays: 0 };
    const merged = recommend.mergePlayStatus(prev.status, st);
    const keepPrevBest = prev.status === 'completed' && merged === 'completed';
    track.play = {
      status: merged,
      listenedMs: keepPrevBest ? Math.max(Number(prev.listenedMs) || 0, listened) : listened,
      ratio: keepPrevBest ? Math.max(Number(prev.ratio) || 0, ratio) : ratio,
      plays: (Number(prev.plays) || 0) + 1,
      updatedAt: Date.now(),
    };
    store.setDaily(daily);
    return { trackId: track.id, play: track.play };
  });

  handle('daily:summary', async () => {
    const daily = store.daily;
    if (!daily || !Array.isArray(daily.tracks) || !daily.tracks.length) throw new Error('还没有今日推荐，请先刷新每日推荐');
    const summary = recommend.summarizeSession(daily.tracks);
    const rec = store.recommend;
    const existingKeys = new Set(rec.feedback.map((r) => `${r.date}:${r.trackId}`));
    let added = 0;
    for (const t of daily.tracks) {
      const pl = t.play || {};
      if (!['completed', 'partial', 'short', 'skipped'].includes(pl.status)) continue;
      const key = `${daily.date}:${t.id}`;
      if (existingKeys.has(key)) continue;
      rec.feedback.push({
        date: daily.date,
        trackId: t.id,
        name: t.name,
        artists: t.artists,
        genres: t.genres,
        genreKeys: t.genreKeys,
        tags: t.tags,
        languages: t.languages,
        bpm: t.bpm,
        energy: t.energy,
        valence: t.valence,
        mood: t.mood,
        durationMs: t.durationMs,
        status: pl.status,
        listenedMs: pl.listenedMs || 0,
        reasons: [],
        confirmed: null,
        note: '',
        createdAt: Date.now(),
      });
      existingKeys.add(key);
      added += 1;
    }
    const sessionKey = `${daily.date}#${daily.batchNo || 1}`;
    if (!rec.sessions.some((s) => `${s.date}#${s.batchNo || 1}` === sessionKey)) {
      rec.sessions.push({
        date: daily.date,
        batchNo: daily.batchNo || 1,
        total: summary.total,
        completed: summary.completed,
        partial: summary.partial,
        short: summary.short,
        skipped: summary.skipped,
        unavailable: summary.unavailable,
        pending: summary.pending,
        played: summary.played,
        avgRatio: summary.avgRatio,
        at: Date.now(),
      });
    }
    store.setRecommend(rec);
    daily.status = 'summary';
    daily.summaryAt = Date.now();
    if (daily.profileSnapshot) {
      daily.profileSnapshot.feedbackCount = rec.feedback.length;
      daily.profileSnapshot.explicitCount = rec.feedback.filter((f) => Array.isArray(f.reasons) && f.reasons.length).length;
      daily.profileSnapshot.positiveCount = rec.feedback.filter((f) => f.status === 'completed' || f.status === 'partial').length;
    }
    store.setDaily(daily);
    // 达到门槛（含每再满 threshold 次）时自动在后台蒸馏一份长歌单
    let distillAuto = { autoStarted: false };
    try {
      const recAfter = store.recommend;
      const st = recommend.distillState({ sessions: recAfter.sessions, distill: store.distill });
      if (st.pendingAuto && store.loggedIn) {
        if (!distillJob) {
          const job = runDistillJob(store.cookie, { auto: true });
          if (job && typeof job.catch === 'function') job.catch(() => {});
          distillAuto = { autoStarted: true };
        } else {
          distillAuto = { autoStarted: false, autoPending: true };
        }
      }
    } catch {
      /* 自动蒸馏失败不影响听歌总结 */
    }
    return { summary, daily, profile: daily.profileSnapshot || null, distill: distillAuto, ...dailyMeta() };
  });

  handle('daily:feedback', async ({ trackId, confirmed = true, reasons = [], note = '' } = {}) => {
    const daily = store.daily;
    if (!daily || !Array.isArray(daily.tracks)) throw new Error('还没有今日推荐');
    const track = daily.tracks.find((t) => Number(t.id) === Number(trackId));
    if (!track) throw new Error('今日推荐里没有这首歌');
    const cleanReasons = recommend.sanitizeReasons(reasons);
    const cleanNote = String(note || '').trim().slice(0, 200);
    track.feedback = { confirmed: confirmed !== false, reasons: cleanReasons, note: cleanNote, at: Date.now() };
    const rec = store.recommend;
    const idx = rec.feedback.findIndex((r) => r.date === daily.date && Number(r.trackId) === Number(trackId));
    const patch = { reasons: cleanReasons, confirmed: confirmed !== false, note: cleanNote, updatedAt: Date.now() };
    if (idx >= 0) {
      rec.feedback[idx] = { ...rec.feedback[idx], ...patch };
    } else {
      const pl = track.play || {};
      rec.feedback.push({
        date: daily.date,
        trackId: track.id,
        name: track.name,
        artists: track.artists,
        genres: track.genres,
        genreKeys: track.genreKeys,
        tags: track.tags,
        languages: track.languages,
        bpm: track.bpm,
        energy: track.energy,
        valence: track.valence,
        mood: track.mood,
        durationMs: track.durationMs,
        status: pl.status && pl.status !== 'pending' ? pl.status : 'skipped',
        listenedMs: pl.listenedMs || 0,
        createdAt: Date.now(),
        ...patch,
      });
    }
    store.setRecommend(rec);
    if (daily.profileSnapshot) {
      daily.profileSnapshot.feedbackCount = rec.feedback.length;
      daily.profileSnapshot.explicitCount = rec.feedback.filter((f) => Array.isArray(f.reasons) && f.reasons.length).length;
      daily.profileSnapshot.positiveCount = rec.feedback.filter((f) => f.status === 'completed' || f.status === 'partial').length;
    }
    store.setDaily(daily);
    return { ok: true, trackId: track.id, feedback: track.feedback, profile: daily.profileSnapshot || null, feedbackCount: rec.feedback.length };
  });

  // ---------------- 风格蒸馏 · 长歌单 ----------------
  let distillJob = null;
  let distillProgress = null;
  let distillError = '';

  const distillPayload = (overrides = {}) => {
    const rec = store.recommend;
    const dis = store.distill;
    const st = recommend.distillState({
      sessions: rec.sessions,
      distill: dis,
      generating: overrides.generating !== undefined ? overrides.generating : Boolean(distillJob),
      progress: distillProgress,
      error: distillError,
    });
    return {
      ...st,
      feedbackCount: rec.feedback.length,
      positiveCount: rec.feedback.filter((f) => f.status === 'completed' || f.status === 'partial').length,
      playlists: dis.playlists,
      configOptions: {
        thresholds: recommend.DISTILL_THRESHOLD_OPTIONS,
        lengths: recommend.DISTILL_LENGTH_OPTIONS,
      },
    };
  };

  const distillReasonText = (source, track, profileSnap) => {
    const parts = [];
    const mainGenre = (track.genreKeys && track.genreKeys[0]) || (profileSnap.topGenres && profileSnap.topGenres[0] && profileSnap.topGenres[0].name) || '';
    if (mainGenre) parts.push(`契合蒸馏出的「${mainGenre}」风格`);
    if (source.simiSeedName) parts.push(`与你常听的《${source.simiSeedName}》相似`);
    if (source.fromArtist && source.artistName) parts.push(`常听歌手 ${source.artistName} 的热门歌曲`);
    if (source.fromRecommend) parts.push(source.recommendReason ? `网易云每日推荐 · ${source.recommendReason}` : '来自网易云每日推荐');
    else if (source.fromFm) parts.push('来自私人 FM');
    if (parts.length === 1) parts.push('匹配合成后的口味画像');
    return parts.join('；');
  };

  /**
   * 风格蒸馏：把多天的听歌与跳过反馈沉淀成稳定风格，再生成一份长歌单。
   * 候选来自：风格锚点（最近播放 + 历史听完/听了一段）的相似歌曲、常听歌手热门歌曲、网易云每日推荐、私人 FM；
   * 排除最近播放过、历史每日推荐里出现过的歌，以及上一份长歌单的曲目。
   */
  const buildDistillPlaylist = async (cookie, { completedSessions = 0, threshold = 7, length = 50, playlistNo = 1 } = {}) => {
    const today = recommend.localDateStr();
    const recStore = store.recommend;
    const feedback = recStore.feedback || [];
    const prevPlaylists = store.distill.playlists || [];
    const prevIds = new Set(((prevPlaylists[0] && prevPlaylists[0].tracks) || []).map((t) => Number(t.id)));
    const targetLen = Math.max(10, Math.min(150, Number(length) || 50));

    send('distill:progress', { stage: 'seeds', done: 0, total: 1, text: '正在读取最近播放与历史听歌反馈…' });
    const { recent, seedPool, seedSource } = await loadSeedPool(cookie);
    const recentIds = new Set(recent.map((t) => Number(t.id)));
    const feedbackIds = new Set(feedback.map((f) => Number(f.trackId)));
    const seedTop = seedPool.slice(0, 20).map((track, idx) => ({ track, weight: Math.round((1 - idx * 0.03) * 100) / 100 }));
    if (!seedTop.length && !feedback.some((f) => f.status === 'completed' || f.status === 'partial')) {
      throw new Error('还没有足够的听歌记录：先听几首歌并完成每日推荐再来蒸馏');
    }

    // 风格锚点：最近播放 + 历史听完 / 听了一段（按权重合并去重）
    const anchorMap = new Map();
    const addAnchor = (id, name, weight) => {
      const n = Number(id);
      if (!(n > 0) || !name) return;
      const prev = anchorMap.get(n);
      if (!prev || weight > prev.weight) anchorMap.set(n, { id: n, name, weight });
    };
    for (const s of seedTop.slice(0, 18)) addAnchor(s.track.id, s.track.name, s.weight);
    for (const f of feedback) {
      if (f.status === 'completed') addAnchor(f.trackId, f.name, 0.85);
      else if (f.status === 'partial') addAnchor(f.trackId, f.name, 0.35);
    }
    const anchors = [...anchorMap.values()].sort((a, b) => b.weight - a.weight).slice(0, 24);

    // 先分析基准种子的曲风 / BPM，构建长期风格画像
    let seedFeatures = [];
    if (seedTop.length) {
      const seedIds = seedTop.map((s) => s.track.id);
      send('distill:progress', { stage: 'meta', done: 0, total: seedIds.length, text: '正在分析你的听歌基准…' });
      await fetchWikiBatch(seedIds, cookie, (done, total) => {
        send('distill:progress', { stage: 'meta', done, total: Math.max(total, 1), text: `正在分析基准歌曲曲风 / BPM（${done}/${total}）` });
      });
      let seedYears = {};
      try { seedYears = await netease.songYearMap(seedIds, cookie); } catch { seedYears = {}; }
      seedFeatures = seedTop.map(({ track, weight }) => ({
        ...recommend.toFeatureTrack(track, { ...wikiOf(track.id), year: seedYears[String(track.id)] || null }),
        weight,
      }));
    }
    const profile = recommend.buildTasteProfile({ seedTracks: seedFeatures, feedback, completedWeight: 0.7, partialWeight: 0.25 });
    const profileSnap = { ...recommend.summarizeProfile(profile, feedback), seedSource, recentCount: recent.length };

    // 候选池
    const cand = new Map();
    const addCand = (song, patch = {}) => {
      const id = Number(song && song.id);
      if (!(id > 0) || !song.name) return;
      if (recentIds.has(id) || feedbackIds.has(id) || prevIds.has(id)) return;
      if (song.durationMs && song.durationMs < 30000) return;
      let entry = cand.get(id);
      if (!entry) {
        entry = {
          track: { ...song },
          source: { simiScore: 0, simiSeedName: '', fromRecommend: false, recommendReason: '', fromFm: false, fromArtist: false, artistName: '', kinds: {} },
        };
        cand.set(id, entry);
      } else {
        if (!entry.track.coverUrl && song.coverUrl) entry.track.coverUrl = song.coverUrl;
        if (!entry.track.publishTime && song.publishTime) entry.track.publishTime = song.publishTime;
      }
      const s = entry.source;
      if (patch.simiScore) {
        if (patch.simiScore > s.simiScore) {
          s.simiScore = patch.simiScore;
          s.simiSeedName = patch.simiSeedName || s.simiSeedName;
        }
        s.kinds.simi = true;
      }
      if (patch.fromRecommend) {
        s.fromRecommend = true;
        s.kinds.recommend = true;
        if (patch.recommendReason) s.recommendReason = patch.recommendReason;
      }
      if (patch.fromFm) {
        s.fromFm = true;
        s.kinds.fm = true;
      }
      if (patch.fromArtist) {
        s.fromArtist = true;
        if (patch.artistName) s.artistName = patch.artistName;
        s.kinds.artist = true;
      }
    };

    const baseTotal = Math.max(1, anchors.length) + 2;
    send('distill:progress', { stage: 'candidates', done: 0, total: baseTotal, text: `正在从 ${anchors.length} 首风格锚点匹配相似歌曲…` });
    let simiDone = 0;
    await runPool(anchors, 4, async (anchor) => {
      try {
        const songs = await netease.similarSongs(anchor.id, cookie);
        songs.forEach((s, idx) => {
          const simiScore = Math.min(1, anchor.weight * Math.max(0.35, 1 - 0.1 * idx));
          addCand(s, { simiScore, simiSeedName: anchor.name });
        });
      } catch {
        /* 单首锚点失败不影响整体 */
      }
      simiDone += 1;
      if (simiDone % 2 === 0 || simiDone === anchors.length) {
        send('distill:progress', { stage: 'candidates', done: simiDone, total: baseTotal, text: `正在匹配相似歌曲（${simiDone}/${anchors.length}）` });
      }
    });
    try {
      const recSongs = await netease.recommendSongs(cookie);
      for (const s of recSongs) addCand(s, { fromRecommend: true, recommendReason: s.recommendReason || '' });
    } catch {
      /* 每日推荐接口失败时只依赖其他来源 */
    }
    try {
      const fmSongs = await netease.personalFm(cookie);
      for (const s of fmSongs) addCand(s, { fromFm: true });
    } catch {
      /* 私人 FM 失败可忽略 */
    }
    send('distill:progress', { stage: 'candidates', done: baseTotal, total: baseTotal, text: '正在补充常听歌手的热门歌曲…' });

    const topArtists = (profileSnap.topArtists || []).slice(0, 4).filter((a) => a && a.name);
    if (topArtists.length) {
      let artistDone = 0;
      await runPool(topArtists, 2, async (a) => {
        try {
          const found = await netease.searchArtists(a.name, { limit: 1, cookie });
          const hit = found && found[0];
          if (hit && hit.id > 0) {
            const top = await netease.artistHotSongs(hit.id, cookie);
            for (const s of (top.songs || []).slice(0, 30)) addCand(s, { fromArtist: true, artistName: a.name });
          }
        } catch {
          /* 歌手热门失败不影响整体 */
        }
        artistDone += 1;
        send('distill:progress', { stage: 'candidates', done: baseTotal, total: baseTotal + topArtists.length, text: `正在查看常听歌手的热门歌曲（${artistDone}/${topArtists.length}）` });
      });
    }

    const poolCap = Math.min(150, Math.max(110, targetLen * 2 + 10));
    const pool = [...cand.values()]
      .map((c) => ({ ...c, pre: recommend.sourceScore({ ...c.source, paths: Object.keys(c.source.kinds).length }) }))
      .sort((a, b) => b.pre - a.pre)
      .slice(0, poolCap);
    if (!pool.length) throw new Error('没有找到足够的新候选歌曲，请稍后再试');

    const metaIds = [...new Set(pool.map((p) => p.track.id))];
    send('distill:progress', { stage: 'meta', done: 0, total: metaIds.length, text: '正在分析候选歌曲的曲风 / 标签 / BPM…' });
    await fetchWikiBatch(metaIds, cookie, (done, total) => {
      send('distill:progress', { stage: 'meta', done, total: Math.max(total, 1), text: `正在分析候选歌曲（${done}/${total}）` });
    });
    let years = {};
    try { years = await netease.songYearMap(metaIds, cookie); } catch { years = {}; }

    send('distill:progress', { stage: 'scoring', done: 0, total: 1, text: `正在按蒸馏风格打分并挑选 ${targetLen} 首…` });
    const scored = pool.map((p) => {
      const ft = recommend.toFeatureTrack(p.track, { ...wikiOf(p.track.id), year: years[String(p.track.id)] || null });
      const source = { ...p.source, paths: Object.keys(p.source.kinds).length };
      const sc = recommend.scoreCandidate({ ...ft, source }, profile, feedback, { tasteWeight: 0.6, sourceWeight: 0.4 });
      return { ...ft, score: sc.score, scoreParts: sc, reasonText: distillReasonText(p.source, ft, profileSnap) };
    });
    const maxPerGenre = Math.max(8, Math.round(targetLen * 0.2));
    const maxPerMood = Math.max(14, Math.round(targetLen * 0.34));
    const picked = recommend.selectDailyTracks(scored, {
      limit: targetLen,
      seed: `${today}#distill#${completedSessions}#${playlistNo}`,
      maxPerArtist: 3,
      maxPerGenre,
      maxPerMood,
    });
    if (!picked.length) throw new Error('蒸馏评分结果为空，请稍后再试');

    const tracks = picked.map((t, idx) => ({
      index: idx + 1,
      id: t.id,
      name: t.name,
      artists: t.artists,
      album: t.album,
      durationMs: t.durationMs,
      coverUrl: t.coverUrl || '',
      genres: t.genres,
      genreKeys: t.genreKeys,
      tags: t.tags,
      languages: t.languages,
      bpm: t.bpm,
      year: t.year,
      energy: t.energy,
      valence: t.valence,
      mood: t.mood,
      reason: t.reasonText,
      score: Math.round(Number(t.score) * 100),
    }));
    const createdAt = Date.now();
    const playlist = {
      id: `distill-${createdAt}`,
      date: today,
      createdAt,
      playlistNo,
      milestone: completedSessions,
      completedSessions,
      threshold,
      length: tracks.length,
      requestedLength: targetLen,
      seedSource,
      seedCount: seedFeatures.length,
      recentCount: recent.length,
      feedbackCount: feedback.length,
      title: recommend.buildDistillTitle(profileSnap, today),
      profileSnapshot: profileSnap,
      tracks,
    };
    send('distill:progress', { stage: 'done', done: 1, total: 1, text: `${tracks.length} 首风格长歌单已蒸馏完成` });
    return playlist;
  };

  /**
   * 生成一份长歌单（手动或自动）。开始时先把 lastMilestone 记为当前有效次数，避免 daily:summary 重复触发；
   * 失败则回滚，用户可在「风格蒸馏」页重试。
   */
  const runDistillJob = (cookie, { auto = false } = {}) => {
    if (distillJob) return distillJob;
    const cur = store.distill;
    const st = recommend.distillState({ sessions: store.recommend.sessions, distill: cur });
    if (!st.canGenerate) {
      return Promise.reject(new Error(`还差 ${st.remaining} 次每日推荐听歌蒸馏，达到 ${st.threshold} 次后才能生成`));
    }
    const prevMilestone = cur.lastMilestone;
    const playlistNo = cur.playlists.length + 1;
    store.setDistill({ ...cur, lastMilestone: st.completedSessions });
    distillError = '';
    distillProgress = { stage: 'seeds', done: 0, total: 1, text: auto ? '已累计足够次数，正在自动蒸馏风格长歌单…' : '正在蒸馏风格长歌单…' };
    distillJob = (async () => {
      try {
        const playlist = await buildDistillPlaylist(cookie, {
          completedSessions: st.completedSessions,
          threshold: st.threshold,
          length: st.length,
          playlistNo,
        });
        const now = store.distill;
        store.setDistill({ ...now, lastMilestone: st.completedSessions, playlists: [playlist, ...now.playlists].slice(0, 5) });
        distillProgress = null;
        distillError = '';
        const payload = distillPayload({ generating: false });
        send('distill:done', { auto, playlist, state: payload });
        return payload;
      } catch (e) {
        const now = store.distill;
        if (now.lastMilestone === st.completedSessions) store.setDistill({ ...now, lastMilestone: prevMilestone });
        distillError = (e && e.message) || String(e);
        distillProgress = null;
        send('distill:error', { message: distillError, auto });
        throw e;
      } finally {
        distillJob = null;
      }
    })();
    return distillJob;
  };

  handle('distill:state', async () => distillPayload());

  handle('distill:config', async ({ threshold, length } = {}) => {
    const cur = store.distill;
    const next = { ...cur };
    if (threshold !== undefined) next.threshold = Number(threshold);
    if (length !== undefined) next.length = Number(length);
    const cfg = recommend.normalizeDistillConfig(next);
    next.threshold = cfg.threshold;
    next.length = cfg.length;
    store.setDistill(next);
    return distillPayload();
  });

  handle('distill:generate', async () => {
    const cookie = requireLogin();
    return await runDistillJob(cookie, { auto: false });
  });

  // ---------------- 内置接口工具箱 ----------------
  handle('api:status', async () => {
    const t0 = Date.now();
    let online = false;
    try {
      await netease.apiGet('/search/hot', {}, store.cookie);
      online = true;
    } catch {
      online = false;
    }
    return {
      base: netease.API_BASE,
      port: getApiPort(),
      online,
      latencyMs: Date.now() - t0,
      capabilities: [
        { name: '搜索歌曲', route: '/cloudsearch' },
        { name: '歌曲详情', route: '/song/detail' },
        { name: '歌曲百科标签', route: '/song/wiki/summary' },
        { name: '歌词', route: '/lyric' },
        { name: '歌手与热门歌曲', route: '/search · /artists' },
        { name: '排行榜', route: '/toplist · /playlist/detail' },
        { name: '歌单读写', route: '/user/playlist · weapi' },
      ],
    };
  });

  handle('api:search', async ({ keywords, limit = 20, offset = 0 }) => {
    if (!String(keywords || '').trim()) throw new Error('请输入搜索关键词');
    return await netease.searchSongs(keywords, { limit, offset, cookie: store.cookie });
  });

  handle('api:songDetail', async ({ id }) => {
    const sid = Number(id);
    if (!Number.isFinite(sid) || sid <= 0) throw new Error('歌曲 ID 不合法');
    const songs = await netease.songDetailSongs([sid], store.cookie);
    if (!songs.length) throw new Error('没有找到这首歌（ID ' + sid + '）');
    const song = netease.normalizeSong(songs[0]);
    let wiki = { genres: [], tags: [], languages: [], bpm: null };
    try { wiki = await netease.wikiSummary(sid, store.cookie); } catch { /* 无百科标签 */ }
    let lrc = { raw: '', translated: '' };
    try { lrc = await netease.lyric(sid, store.cookie); } catch { /* 无歌词 */ }
    const year = yearFromPublishTime(song.publishTime);
    const f = estimateFeatures({ genres: wiki.genres, tags: wiki.tags, bpm: wiki.bpm });
    return {
      song: { ...song, year },
      wiki: { ...wiki, year },
      lyric: lrc,
      features: { energy: round2(f.energy), valence: round2(f.valence), mood: f.mood },
    };
  });

  handle('api:artistTop', async ({ name }) => {
    const kw = String(name || '').trim();
    if (!kw) throw new Error('请输入歌手名');
    const artists = await netease.searchArtists(kw, { limit: 1, cookie: store.cookie });
    if (!artists.length) throw new Error('没有找到歌手：' + kw);
    const top = await netease.artistHotSongs(artists[0].id, store.cookie);
    return { artist: top.artist, songs: top.songs.slice(0, 50) };
  });

  handle('api:charts', async () => ({ charts: await netease.toplist(store.cookie) }));

  handle('api:chartTracks', async ({ id }) => {
    const pid = Number(id);
    if (!Number.isFinite(pid) || pid <= 0) throw new Error('榜单 ID 不合法');
    const detail = await netease.playlistDetail(pid, store.cookie);
    return { info: detail.info, tracks: detail.tracks.slice(0, 50), total: detail.tracks.length };
  });

  // ---------------- 导出与打开 ----------------
  handle('export:text', async ({ defaultName, content, csv = false }) => {
    const res = await dialog.showSaveDialog(getWindow(), {
      title: '导出文件',
      defaultPath: path.join(app.getPath('documents'), String(defaultName || 'export.txt').replace(/[\\/:*?"<>|]/g, '_')),
      filters: csv ? [{ name: 'CSV 表格', extensions: ['csv'] }] : [{ name: '文本文件', extensions: ['txt', 'md'] }],
    });
    if (res.canceled || !res.filePath) return { saved: false };
    let text = String(content == null ? '' : content);
    if (csv && !text.startsWith('\uFEFF')) text = '\uFEFF' + text;
    fs.writeFileSync(res.filePath, text, 'utf8');
    return { saved: true, path: res.filePath };
  });

  handle('shell:openPath', async ({ path: target }) => {
    const abs = assertInsideOutputs(target);
    if (!fs.existsSync(abs)) throw new Error('文件或目录不存在：' + abs);
    const err = await shell.openPath(abs);
    if (err) throw new Error(err);
    return { opened: abs };
  });

  handle('shell:showItem', async ({ path: target }) => {
    const abs = assertInsideOutputs(target);
    if (!fs.existsSync(abs)) throw new Error('文件或目录不存在：' + abs);
    shell.showItemInFolder(abs);
    return { shown: abs };
  });

  handle('shell:openExternal', async ({ url }) => {
    const u = String(url || '');
    if (!/^https:\/\/(music\.163\.com|github\.com)\//.test(u)) throw new Error('仅允许打开受信任的外部链接');
    await shell.openExternal(u);
    return { opened: u };
  });
}

module.exports = { registerIpc, runPool, chunk };