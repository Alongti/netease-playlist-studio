'use strict';

const fs = require('fs');
const path = require('path');
const { ipcMain, app, shell, dialog } = require('electron');
const { normalizeCookieString, parsePlaylistSource, chunk } = require('./util');
const netease = require('./netease');
const { runCore } = require('./python');
const { estimateFeatures, yearFromPublishTime, buildSequenceTrack, round2 } = require('./sequence');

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

function registerIpc({ store, getApiPort, getWindow }) {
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