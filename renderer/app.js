'use strict';

/* 网易云歌单工作台 · 渲染进程（纯原生 JS，无第三方依赖，无网络直连：所有外部请求都在主进程完成） */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDur = (ms) => {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
/** 数量格式化：>=1 万显示「x.x万」，无数值返回「—」 */
function formatCount(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  if (v >= 10000) return (v / 10000).toFixed(1).replace(/\.0$/, '') + '万';
  return String(v);
}

const state = {
  info: null,
  loggedIn: false,
  profile: null,
  playlists: null,
  refactor: null,
  style: null,
  seq: null,
  classify: { tracks: [], filtered: [], blocked: new Set(), limit: 200, loaded: false },
  picker: { info: null, tracks: [], filtered: [], checked: new Set(), blocked: new Set(), limit: 200, loaded: false },
  api: { status: null, charts: null, chartsLoaded: false, pool: {}, poolSeq: 0, basket: [], searchTracks: [], artistTracks: [], chartTracks: [] },
  daily: {
    loaded: false,
    loading: false,
    error: '',
    data: null,
    profile: null,
    summary: null,
    reasonOptions: [],
    reasonLabels: {},
    currentId: null,
    playing: false,
    loadingUrl: false,
    autoAdvance: true,
    playToken: 0,
    session: { trackId: null, listenedMs: 0, lastCt: 0, finalized: false },
    progress: null,
  },
  distill: {
    loaded: false,
    loading: false,
    data: null,
    selected: 0,
    localError: '',
  },
  update: {
    loaded: false,
    data: null,
    modal: '',
  },
  theme: null,
  activePlatform: 'netease',
  platforms: [],
  account: null,
  local: { loaded: false, folders: [], tracks: [], filtered: [], query: '', scanning: false },
  libSearch: { tracks: [], query: '', loading: false, searched: false, platform: 'netease' },
  player: { queue: [], index: -1, current: null, playing: false, quality: 'standard', qualities: null, lyric: null, lyricIndex: -1, token: 0, duration: 0, currentTimeMs: 0, sourceUrl: '' },
  detail: {
    open: false,
    engine: 'player',
    detailEngine: 'player',
    tab: 'lyric',
    detail: null,
    wiki: null,
    similar: [],
    similarUnsupported: false,
    similarError: '',
    lyric: null,
    sourceToken: 0,
  },
};

/** 调用主进程（统一信封 {ok,data,error}） */
async function call(channel, payload) {
  const res = await window.studio.invoke(channel, payload);
  if (!res || !res.ok) throw new Error((res && res.error) || '操作失败');
  return res.data;
}

function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = msg;
  $('#toast-wrap').appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .25s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 260);
  }, 3400);
}

function setHint(sel, text, isErr = false) {
  const el = $(sel);
  if (!el) return;
  el.textContent = text || '';
  el.className = 'hint' + (isErr ? ' error' : '');
}

function setBusy(btn, busy, busyText) {
  if (!btn) return;
  if (busy) {
    if (!btn.dataset.label) btn.dataset.label = btn.textContent;
    btn.disabled = true;
    if (busyText) btn.textContent = busyText;
  } else {
    btn.disabled = false;
    if (btn.dataset.label) { btn.textContent = btn.dataset.label; delete btn.dataset.label; }
  }
}

function appendLog(sel, line) {
  const el = $(sel);
  if (!el) return;
  const lines = (el.textContent ? el.textContent.split('\n') : []).concat([line]);
  el.textContent = lines.slice(-400).join('\n');
  el.scrollTop = el.scrollHeight;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** 解析歌单来源输入（与主进程 parsePlaylistSource 同规则） */
function parseSourceInput(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) throw new Error('请先填写歌单链接或歌单 ID');
  const lower = s.toLowerCase();
  if (lower === 'liked' || s === '我喜欢的音乐' || s === '喜欢的音乐') return { liked: true };
  if (/^\d+$/.test(s)) return { id: Number(s) };
  for (const re of [/[?&#]id=(\d+)/, /\/playlist\/(\d+)/, /playlist\/(\d+)/]) {
    const m = s.match(re);
    if (m) return { id: Number(m[1]) };
  }
  throw new Error('无法从输入中识别歌单 ID，请粘贴歌单链接或纯数字 ID');
}

async function refreshPlaylistSelects(force = false) {
  const selIds = ['#refactor-myplaylists', '#classify-myplaylists', '#picker-myplaylists', '#seq-myplaylists'];
  if (!state.loggedIn) {
    for (const s of selIds) { const el = $(s); if (el) el.innerHTML = '<option value="">从我的歌单选择…</option>'; }
    return;
  }
  if (!state.playlists || force) {
    try {
      const r = await call('playlists:list');
      state.playlists = r.playlists;
    } catch (e) {
      state.playlists = [];
      console.warn('playlists:list failed', e);
    }
  }
  const pls = state.playlists || [];
  for (const s of selIds) {
    const el = $(s);
    if (!el) continue;
    el.innerHTML =
      '<option value="">从我的歌单选择…</option>' +
      pls.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}（${esc(p.trackCount)}）</option>`).join('');
  }
}

async function resolvePlaylistId(source) {
  const parsed = parseSourceInput(source);
  if (!parsed.liked) return parsed.id;
  if (!state.loggedIn) throw new Error('「我喜欢的音乐」需要先扫码登录');
  await refreshPlaylistSelects();
  const liked = (state.playlists || []).find((p) => p.specialType === 5);
  if (!liked) throw new Error('没有在账号里找到「我喜欢的音乐」歌单');
  return liked.id;
}

/* ---------------- 登录 ---------------- */
let modalState = { onOk: null, onCancel: null };

function openModalHtml({ title, html, footer = false, okText = '确定', onOk = null, onCancel = null }) {
  modalState = { onOk, onCancel };
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = html;
  $('#modal-ok').textContent = okText;
  $('#modal-foot').classList.toggle('hidden', !footer);
  $('#modal-cancel').classList.toggle('hidden', !footer);
  $('#modal-mask').classList.remove('hidden');
}

function closeModalSilent() {
  $('#modal-mask').classList.add('hidden');
  modalState = { onOk: null, onCancel: null };
}

function dismissModal() {
  if ($('#modal-mask').classList.contains('hidden')) return;
  const cb = modalState.onCancel;
  closeModalSilent();
  if (cb) { try { cb(); } catch {} }
}

function promptModal({ title, label = '', value = '', placeholder = '', okText = '确定' }) {
  return new Promise((resolve) => {
    openModalHtml({
      title,
      html: `<div class="form-field"><label>${esc(label)}</label><input type="text" id="modal-input" maxlength="40" placeholder="${esc(placeholder)}" value="${esc(value)}"></div>`,
      footer: true,
      okText,
      onOk: () => {
        const v = ($('#modal-input').value || '').trim();
        if (!v) { toast('请输入内容', 'err'); return false; }
        closeModalSilent();
        resolve(v);
        return true;
      },
      onCancel: () => resolve(null),
    });
    const inp = $('#modal-input');
    inp.focus();
    inp.select();
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#modal-ok').click(); });
  });
}

function renderAccount() {
  const el = $('#account');
  if (state.loggedIn && state.profile) {
    const avatar = state.profile.avatarUrl ? `<img class="avatar" src="${esc(state.profile.avatarUrl)}" alt="">` : '';
    el.innerHTML = `${avatar}<span class="acc-name" title="${esc(state.profile.nickname)}">${esc(state.profile.nickname || ('UID ' + state.profile.uid))}</span><button class="btn btn-sm" id="btn-logout">退出</button>`;
    $('#btn-logout').addEventListener('click', neteaseLogout);
  } else {
    el.innerHTML = '<button class="btn btn-primary btn-sm" id="btn-login">扫码登录</button>';
    $('#btn-login').addEventListener('click', openLoginModal);
  }
}

async function neteaseLogout() {
  await call('auth:logout').catch(() => {});
  state.loggedIn = false;
  state.profile = null;
  state.playlists = null;
  dailyReset();
  distillReset();
  distillLoad();
  renderAccount();
  refreshPlaylistSelects();
  if (dailyTabActive()) renderDaily();
  loadPlatforms().catch(() => {});
  toast('已退出登录');
}

async function openLoginModal() {
  const session = { stopped: false, key: '', timer: null };
  openModalHtml({
    title: '扫码登录网易云',
    html: `<div class="qr-box"><img id="qr-img" alt="登录二维码"><div class="qr-status" id="qr-status">正在获取二维码…</div><div class="qr-tip">使用手机《网易云音乐》App 扫一扫登录<br>登录凭证只保存在本机，不会上传到任何服务器</div></div>`,
    footer: false,
    onCancel: () => { session.stopped = true; clearTimeout(session.timer); },
  });
  await loadQr(session);
}

async function loadQr(session) {
  if (session.stopped) return;
  try {
    const { key, image } = await call('auth:qr');
    if (session.stopped) return;
    session.key = key;
    const img = $('#qr-img');
    if (img) img.src = image;
    const st = $('#qr-status');
    if (st) { st.textContent = '请使用网易云音乐 App 扫码'; st.className = 'qr-status'; }
    clearTimeout(session.timer);
    session.timer = setTimeout(() => pollQr(session), 1800);
  } catch (e) {
    const st = $('#qr-status');
    if (st) { st.textContent = '获取二维码失败：' + e.message + '（稍后自动重试）'; st.className = 'qr-status'; }
    session.timer = setTimeout(() => loadQr(session), 4000);
  }
}

async function pollQr(session) {
  if (session.stopped) return;
  try {
    const r = await call('auth:qrCheck', { key: session.key });
    if (session.stopped) return;
    if (r.code === 800) {
      const st = $('#qr-status');
      if (st) st.textContent = '二维码已过期，正在刷新…';
      await loadQr(session);
      return;
    }
    if (r.code === 802) {
      const st = $('#qr-status');
      if (st) st.textContent = '已扫码，请在手机上点击确认登录';
      session.timer = setTimeout(() => pollQr(session), 1500);
      return;
    }
    if (r.code === 803 && r.profile) {
      session.stopped = true;
      clearTimeout(session.timer);
      const st = $('#qr-status');
      if (st) { st.textContent = '登录成功'; st.className = 'qr-status ok'; }
      state.loggedIn = true;
      state.profile = r.profile;
      state.playlists = null;
      setTimeout(() => {
        closeModalSilent();
        renderAccount();
        refreshPlaylistSelects(true);
        dailyReset();
        distillReset();
        distillLoad();
        loadPlatforms().catch(() => {});
        if (dailyTabActive()) dailyEnsureInit();
        toast('登录成功：' + r.profile.nickname, 'ok');
      }, 700);
      return;
    }
    session.timer = setTimeout(() => pollQr(session), 2000);
  } catch (e) {
    session.timer = setTimeout(() => pollQr(session), 3000);
  }
}

/* ---------------- 新建歌单（统一入口） ---------------- */
async function createPlaylistFlow(defaultName, trackIds) {
  if (!state.loggedIn) { toast('请先扫码登录后再新建歌单', 'err'); return; }
  const ids = Array.from(new Set((trackIds || []).map(Number).filter((n) => Number.isFinite(n) && n > 0)));
  if (!ids.length) { toast('没有可写入的歌曲', 'err'); return; }
  const name = await promptModal({
    title: '新建网易云歌单',
    label: `将新建歌单并写入 ${ids.length} 首歌曲（只新建，不会改动你的原歌单）`,
    value: defaultName,
    placeholder: '新歌单名称',
    okText: '创建',
  });
  if (!name) return;
  toast(`正在创建歌单「${name}」并写入 ${ids.length} 首歌曲，请稍候…`);
  try {
    const r = await call('playlist:create', { name, trackIds: ids });
    toast(`已创建歌单「${name}」：写入 ${r.added} 首` + (r.failed ? `，失败 ${r.failed} 首` : ''), r.failed ? '' : 'ok');
    state.playlists = null;
    refreshPlaylistSelects(true);
  } catch (e) {
    toast('创建歌单失败：' + e.message, 'err');
  }
}

/* ---------------- 解析与重构 ---------------- */
const MODE_LABELS = { 'lang-era': '语种 × 年代', lang: '仅按语种', era: '仅按年代', dedupe: '仅去重', none: '不分组' };
const SORT_LABELS = { original: '原顺序', pop: '热度', year: '发行年份', duration: '时长' };

async function runRefactor() {
  const btn = $('#refactor-run');
  setHint('#refactor-hint', '');
  let source;
  try { source = $('#refactor-source').value.trim(); parseSourceInput(source); } catch (e) { setHint('#refactor-hint', e.message, true); return; }
  const payload = {
    source,
    mode: $('#refactor-mode').value,
    sort: $('#refactor-sort').value,
    keepUnavailable: $('#refactor-keep').checked,
    noAlbumFetch: $('#refactor-noalbum').checked,
  };
  setBusy(btn, true, '解析中…');
  $('#refactor-log-card').classList.remove('hidden');
  $('#refactor-log').textContent = '';
  try {
    const r = await call('refactor:run', payload);
    state.refactor = r;
    renderRefactorResult(r);
    toast('重构方案已生成', 'ok');
  } catch (e) {
    toast(e.message, 'err');
    appendLog('#refactor-log', '错误：' + e.message);
  } finally {
    setBusy(btn, false);
  }
}

function renderRefactorResult(r) {
  const plan = r.plan;
  const st = plan.stats;
  const src = plan.source;
  const stats = [
    { n: src.parsed, l: '解析曲目', c: '' },
    { n: st.playable, l: '可直接播放', c: 'ok' },
    { n: st.vip_songs, l: 'VIP 歌曲', c: 'warn' },
    { n: st.unavailable, l: '无版权/下架', c: '' },
    { n: st.duplicates_dropped, l: '重复剔除', c: 'accent' },
    { n: st.bucket_count, l: '分组数', c: 'brand' },
    { n: st.songs_after, l: '重构后曲目', c: 'brand' },
  ];
  $('#refactor-stats').innerHTML = stats
    .map((s) => `<div class="stat ${s.c}"><div class="num">${esc(s.n)}</div><div class="lab">${esc(s.l)}</div></div>`)
    .join('');
  $('#refactor-result-title').textContent = `重构方案 · ${src.name || '歌单'}`;
  $('#refactor-result-meta').textContent =
    `来源：${src.name || ''}（ID ${src.playlist_id}）· 分组方式：${MODE_LABELS[plan.config.mode] || plan.config.mode} · 组内排序：${SORT_LABELS[plan.config.sort] || plan.config.sort} · 输出目录：${r.dir}`;
  const bucketsEl = $('#refactor-buckets');
  bucketsEl.innerHTML = plan.buckets
    .map(
      (b, bi) => `
    <div class="bucket" data-bucket="${bi}">
      <div class="bucket-head" data-toggle="${bi}">
        <span class="chevron">▶</span>
        <span class="b-name">${esc(b.name)}</span>
        <span class="b-count">${esc(b.song_count)} 首</span>
        <span class="spacer"></span>
        <button class="btn btn-sm" data-create-bucket="${bi}" title="在网易云新建同名歌单并填入这些歌曲">新建歌单</button>
      </div>
      <div class="bucket-body">
        <ol class="song-list">
          ${b.songs
            .map(
              (s, i) =>
                `<li><span class="idx">${i + 1}</span><span class="s-name">${esc(s.name)}</span><span class="s-meta">— ${esc((s.artists || []).join(' / '))}（${esc(s.album || '未知专辑')}${s.year ? ' · ' + esc(s.year) : ''}）</span></li>`,
            )
            .join('')}
        </ol>
      </div>
    </div>`,
    )
    .join('');
  $('#refactor-result').classList.remove('hidden');
}

/* ---------------- 曲风标签筛选 ---------------- */
function setProgress(sel, done, total) {
  const wrap = $(sel);
  if (!wrap) return;
  if (!total) { wrap.classList.remove('hidden'); $('.progress-bar', wrap).style.width = '0%'; return; }
  wrap.classList.remove('hidden');
  $('.progress-bar', wrap).style.width = Math.round((done / total) * 100) + '%';
}

async function runClassify() {
  const btn = $('#classify-run');
  setHint('#classify-hint', '');
  let source;
  try { source = $('#classify-source').value.trim(); parseSourceInput(source); } catch (e) { setHint('#classify-hint', e.message, true); return; }
  setBusy(btn, true, '读取歌单…');
  try {
    const pid = await resolvePlaylistId(source);
    setHint('#classify-hint', '正在读取曲目列表…');
    const detail = await call('playlist:get', { id: pid });
    if (!detail.tracks.length) throw new Error('歌单为空或无法读取曲目');
    const tracks = detail.tracks.map((t) => ({ ...t, meta: { genres: [], tags: [], languages: [], bpm: null, year: null, energy: null, valence: null, mood: '' } }));
    state.classify = { tracks, filtered: [], blocked: new Set(), limit: 200, loaded: true, info: detail.info };
    ['#cf-keyword', '#cf-bpm-min', '#cf-bpm-max', '#cf-year-min', '#cf-year-max', '#cf-block-input'].forEach((s) => { $(s).value = ''; });
    $('#cf-mood').value = '';
    $('#cf-sort').value = '';
    renderClassifyBlockedChips();
    setHint('#classify-hint', `共 ${tracks.length} 首，正在获取曲风/标签/语种/BPM/年份并估算氛围（需要一点时间）…`);
    setProgress('#classify-progress', 0, tracks.length);
    $('#classify-result').classList.remove('hidden');
    renderClassifyOptions();
    applyClassifyFilters(true);
    const res = await call('classify:fetch', { ids: tracks.map((t) => t.id) });
    for (const t of tracks) t.meta = res.meta[String(t.id)] || t.meta;
    setProgress('#classify-progress', tracks.length, tracks.length);
    setTimeout(() => $('#classify-progress').classList.add('hidden'), 600);
    setHint('#classify-hint', `分析完成：${tracks.length} 首，可继续按年份 / 氛围 / 排除歌手筛选并排序（部分冷门或纯音乐可能没有百科标签）`);
    renderClassifyOptions();
    applyClassifyFilters(true);
    toast('曲风标签分析完成', 'ok');
  } catch (e) {
    setHint('#classify-hint', e.message, true);
    $('#classify-progress').classList.add('hidden');
    toast(e.message, 'err');
  } finally {
    setBusy(btn, false);
  }
}

function renderClassifyOptions() {
  const tracks = state.classify.tracks;
  const genres = new Map();
  const langs = new Map();
  const tags = new Map();
  for (const t of tracks) {
    const m = t.meta || {};
    for (const g of m.genres || []) genres.set(g, (genres.get(g) || 0) + 1);
    for (const l of m.languages || []) langs.set(l, (langs.get(l) || 0) + 1);
    for (const g of m.tags || []) tags.set(g, (tags.get(g) || 0) + 1);
  }
  const fill = (sel, map, placeholder) => {
    const el = $(sel);
    if (!el) return;
    const prev = el.value;
    const sorted = Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'));
    el.innerHTML = `<option value="">${placeholder}</option>` + sorted.map(([k, n]) => `<option value="${esc(k)}">${esc(k)}（${n}）</option>`).join('');
    if (prev && map.has(prev)) el.value = prev;
  };
  fill('#cf-genre', genres, '全部曲风');
  fill('#cf-lang', langs, '全部语种');
  fill('#cf-tag', tags, '全部标签');
}

const MOOD_CLASS = { 热烈: 'm-passion', 力量: 'm-power', 治愈: 'm-heal', 静谧: 'm-calm' };

function numField(sel) {
  const raw = $(sel).value;
  if (raw === '' || raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function renderClassifyBlockedChips() {
  const blocked = Array.from(state.classify.blocked || []);
  const el = $('#cf-blocked-chips');
  if (!el) return;
  el.innerHTML = blocked.map((b) => `<span class="chip">${esc(b)}<button data-cf-unblock="${esc(b)}" title="取消排除">✕</button></span>`).join('');
}

function classifyBlockArtist(name) {
  const v = String(name || '').trim().toLowerCase();
  if (!v) return;
  if (!state.classify.loaded) return;
  state.classify.blocked.add(v);
  renderClassifyBlockedChips();
  applyClassifyFilters(true);
}

function sortClassifyList(list, mode) {
  if (!mode) return list;
  const keyOf = (t) => {
    const m = t.meta || {};
    switch (mode) {
      case 'bpm-asc':
      case 'bpm-desc':
        return typeof m.bpm === 'number' && m.bpm > 0 ? m.bpm : null;
      case 'energy-asc':
      case 'energy-desc':
        return typeof m.energy === 'number' ? m.energy : null;
      case 'year-desc':
      case 'year-asc':
        return typeof m.year === 'number' && m.year > 0 ? m.year : null;
      case 'duration-asc':
        return Number(t.durationMs) > 0 ? Number(t.durationMs) : null;
      default:
        return null;
    }
  };
  const dir = /-desc$/.test(mode) ? -1 : 1;
  return list
    .map((t, i) => ({ t, i, k: keyOf(t) }))
    .sort((a, b) => {
      if (a.k == null && b.k == null) return a.i - b.i;
      if (a.k == null) return 1;
      if (b.k == null) return -1;
      if (a.k !== b.k) return (a.k - b.k) * dir;
      return a.i - b.i;
    })
    .map((x) => x.t);
}

function applyClassifyFilters(resetLimit = false) {
  const c = state.classify;
  const kw = ($('#cf-keyword').value || '').trim().toLowerCase();
  const genre = $('#cf-genre').value;
  const lang = $('#cf-lang').value;
  const tag = $('#cf-tag').value;
  const mood = ($('#cf-mood') || {}).value || '';
  const bpmMin = numField('#cf-bpm-min');
  const bpmMax = numField('#cf-bpm-max');
  const yearMin = numField('#cf-year-min');
  const yearMax = numField('#cf-year-max');
  const blocked = Array.from(c.blocked || []);
  const list = c.tracks.filter((t) => {
    const m = t.meta || {};
    if (kw && !`${t.name} ${t.artists.join(' ')}`.toLowerCase().includes(kw)) return false;
    if (genre && !(m.genres || []).includes(genre)) return false;
    if (lang && !(m.languages || []).includes(lang)) return false;
    if (tag && !(m.tags || []).includes(tag)) return false;
    if (mood && m.mood !== mood) return false;
    if (bpmMin !== null && (m.bpm == null || m.bpm < bpmMin)) return false;
    if (bpmMax !== null && (m.bpm == null || m.bpm > bpmMax)) return false;
    const y = typeof m.year === 'number' && m.year > 0 ? m.year : null;
    if (yearMin !== null && (y == null || y < yearMin)) return false;
    if (yearMax !== null && (y == null || y > yearMax)) return false;
    if (blocked.length) {
      const hit = (t.artists || []).some((a) => {
        const al = String(a).toLowerCase();
        return blocked.some((b) => al.includes(b));
      });
      if (hit) return false;
    }
    return true;
  });
  c.filtered = sortClassifyList(list, $('#cf-sort').value);
  if (resetLimit) c.limit = 200;
  renderClassifyTable();
}

function renderClassifyTable() {
  const c = state.classify;
  const rows = c.filtered.slice(0, c.limit);
  $('#cf-count').textContent = `${c.filtered.length} / ${c.tracks.length} 首符合条件${c.blocked.size ? ` · 已排除歌手 ${c.blocked.size} 位` : ''}`;
  $('#cf-tbody').innerHTML = rows
    .map((t, i) => {
      const m = t.meta || {};
      const g = (m.genres || []).map((x) => `<span class="tag g">${esc(x)}</span>`).join('');
      const tg = (m.tags || []).slice(0, 6).map((x) => `<span class="tag">${esc(x)}</span>`).join('');
      const lg = (m.languages || []).map((x) => `<span class="tag l">${esc(x)}</span>`).join('');
      const year = typeof m.year === 'number' && m.year > 0 ? m.year : '';
      const mood = m.mood
        ? `<span class="tag mood ${MOOD_CLASS[m.mood] || ''}" title="能量 ${Math.round((m.energy || 0) * 100)} / 情绪明暗 ${Math.round((m.valence || 0) * 100)}">${esc(m.mood)}</span>`
        : '<span class="muted">—</span>';
      const artists = (t.artists || [])
        .map((a) => `<button class="link-btn" data-cf-block="${esc(a)}" title="点击排除歌手 ${esc(a)}">${esc(a)}</button>`)
        .join(' / ');
      const energyTitle = typeof m.energy === 'number' ? ` title="能量 ${Math.round(m.energy * 100)} / 情绪明暗 ${Math.round((m.valence || 0) * 100)}"` : '';
      return `<tr${energyTitle}>
        <td>${i + 1}</td>
        <td class="td-name">${esc(t.name)}</td>
        <td>${artists}</td>
        <td>${year ? esc(year) : '—'}</td>
        <td><div class="tags">${g || '<span class="muted">—</span>'}</div></td>
        <td><div class="tags">${tg || '<span class="muted">—</span>'}</div></td>
        <td>${lg || '<span class="muted">—</span>'}</td>
        <td>${esc(m.bpm == null ? '—' : m.bpm)}</td>
        <td>${mood}</td>
      </tr>`;
    })
    .join('');
  const more = $('#cf-more');
  if (c.filtered.length > rows.length) {
    more.classList.remove('hidden');
    $('#cf-more-info').textContent = `已显示 ${rows.length} / ${c.filtered.length}`;
  } else {
    more.classList.add('hidden');
  }
}

function classifyCsv() {
  const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const head = ['序号', '歌单', '歌单ID', '歌曲ID', '歌名', '歌手', '专辑', '年份', '曲风', '推荐标签', '语种', 'BPM', '能量', '情绪明暗', '氛围'];
  const info = state.classify.info || {};
  const lines = [head.map(q).join(',')];
  state.classify.filtered.forEach((t, i) => {
    const m = t.meta || {};
    lines.push(
      [
        i + 1, info.name || '', info.id || '', t.id, t.name, (t.artists || []).join('/'), t.album || '',
        m.year || '', (m.genres || []).join(','), (m.tags || []).join(','), (m.languages || []).join(','),
        m.bpm == null ? '' : m.bpm,
        typeof m.energy === 'number' ? Math.round(m.energy * 100) : '',
        typeof m.valence === 'number' ? Math.round(m.valence * 100) : '',
        m.mood || '',
      ].map(q).join(','),
    );
  });
  return lines.join('\r\n');
}

/* ---------------- 歌单筛选器 ---------------- */
async function runPickerLoad() {
  const btn = $('#picker-load');
  setHint('#picker-hint', '');
  let source;
  try { source = $('#picker-source').value.trim(); parseSourceInput(source); } catch (e) { setHint('#picker-hint', e.message, true); return; }
  setBusy(btn, true, '读取中…');
  try {
    const pid = await resolvePlaylistId(source);
    const detail = await call('playlist:get', { id: pid });
    if (!detail.tracks.length) throw new Error('歌单为空或无法读取曲目');
    state.picker = {
      info: detail.info,
      tracks: detail.tracks,
      filtered: detail.tracks,
      checked: new Set(detail.tracks.map((t) => t.id)),
      blocked: new Set(),
      limit: 200,
      loaded: true,
    };
    $('#pk-keyword').value = '';
    $('#pk-block-input').value = '';
    $('#pk-new-name').value = '';
    $('#picker-result').classList.remove('hidden');
    $('#picker-hint').textContent = `已加载「${detail.info.name}」共 ${detail.tracks.length} 首`;
    renderPicker(true);
  } catch (e) {
    setHint('#picker-hint', e.message, true);
    toast(e.message, 'err');
  } finally {
    setBusy(btn, false);
  }
}

function trackBlocked(t, blocked) {
  return (t.artists || []).some((a) => blocked.has(a));
}

function applyPickerFilter(resetLimit = false) {
  const p = state.picker;
  const kw = ($('#pk-keyword').value || '').trim().toLowerCase();
  p.filtered = p.tracks.filter((t) => {
    if (!kw) return true;
    return `${t.name} ${t.artists.join(' ')} ${t.album || ''}`.toLowerCase().includes(kw);
  });
  if (resetLimit) p.limit = 200;
  renderPicker(false);
}

function renderPicker(resetLimit = false) {
  const p = state.picker;
  if (resetLimit) p.limit = 200;
  // 屏蔽歌手 chips
  const chips = Array.from(p.blocked).map((a) => `<span class="chip">${esc(a)}<button data-unblock="${esc(a)}" title="取消屏蔽">✕</button></span>`).join('');
  $('#pk-blocked-chips').innerHTML = chips;
  const rows = p.filtered.slice(0, p.limit);
  $('#pk-tbody').innerHTML = rows
    .map((t, i) => {
      const blocked = trackBlocked(t, p.blocked);
      const checked = p.checked.has(t.id) && !blocked;
      const artistBtn = (t.artists || []).map((a) => `<button class="link-btn" data-block="${esc(a)}" title="屏蔽歌手 ${esc(a)}">${esc(a)}</button>`).join(' / ');
      return `<tr class="${blocked ? 'blocked' : ''} ${checked ? 'selected' : ''}" data-id="${t.id}">
        <td><input type="checkbox" data-check="${t.id}" ${checked ? 'checked' : ''} ${blocked ? 'disabled' : ''}></td>
        <td>${i + 1}</td>
        <td class="td-name">${esc(t.name)}</td>
        <td>${artistBtn}</td>
        <td class="td-sub">${esc(t.album || '')}</td>
        <td>${fmtDur(t.durationMs)}</td>
      </tr>`;
    })
    .join('');
  const effectiveCount = p.tracks.filter((t) => p.checked.has(t.id) && !trackBlocked(t, p.blocked)).length;
  $('#pk-count').textContent = `共 ${p.tracks.length} 首 · 已勾选 ${effectiveCount} 首 · 已屏蔽歌手 ${p.blocked.size} 位`;
  const more = $('#pk-more');
  if (p.filtered.length > rows.length) {
    more.classList.remove('hidden');
    $('#pk-more-info').textContent = `已显示 ${rows.length} / ${p.filtered.length}`;
  } else {
    more.classList.add('hidden');
  }
}

function pickerBlockArtist(name) {
  const p = state.picker;
  const artist = String(name || '').trim();
  if (!artist) return;
  p.blocked.add(artist);
  for (const t of p.tracks) {
    if ((t.artists || []).includes(artist)) p.checked.delete(t.id);
  }
  renderPicker(false);
}

/* ---------------- 风格分组报告 ---------------- */
async function runStyle() {
  if (!state.loggedIn) { toast('请先扫码登录', 'err'); return; }
  const btn = $('#style-run');
  setBusy(btn, true, '生成中…');
  setHint('#style-hint', '');
  $('#style-log-card').classList.remove('hidden');
  $('#style-log').textContent = '';
  try {
    const r = await call('style:run');
    state.style = r;
    renderStyleResult(r);
    setHint('#style-hint', '报告已生成（只读，未修改账号）');
    toast('风格分组报告已生成', 'ok');
  } catch (e) {
    setHint('#style-hint', e.message, true);
    appendLog('#style-log', '错误：' + e.message);
    toast(e.message, 'err');
  } finally {
    setBusy(btn, false);
  }
}

function renderStyleResult(r) {
  const groups = (r.groups || []).slice().sort((a, b) => b.count - a.count);
  const total = r.total || groups.reduce((s, g) => s + g.count, 0);
  const stats = [
    { n: r.playlists, l: '自建歌单（含我喜欢的音乐）', c: '' },
    { n: total, l: '去重歌曲', c: 'brand' },
    { n: groups.length, l: '曲风分组', c: 'accent' },
  ];
  $('#style-stats').innerHTML = stats.map((s) => `<div class="stat ${s.c}"><div class="num">${esc(s.n)}</div><div class="lab">${esc(s.l)}</div></div>`).join('');
  const max = Math.max(1, ...groups.map((g) => g.count));
  $('#style-bars').innerHTML = groups
    .map((g) => `<div class="bar-row"><span class="b-lab" title="${esc(g.category)}">${esc(g.category)}</span><span class="b-track"><i class="b-fill" style="width:${Math.max(2, Math.round((g.count / max) * 100))}%"></i></span><span class="b-num">${esc(g.count)} 首</span></div>`)
    .join('');
  $('#style-result').classList.remove('hidden');
}

/* ---------------- 智能衔接 ---------------- */
const SEQ_MODE_SHORT = {
  smooth: '平缓衔接', build: '渐进升温', wind: '逐步降温', wave: '波浪律动',
  loop: '循环衔接', 'bpm-up': 'BPM 递增', 'bpm-down': 'BPM 递减', genre: '同曲风串联',
};

function fmtBpm(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return '—';
  return Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1);
}

async function runSequence() {
  const btn = $('#seq-run');
  setHint('#seq-hint', '');
  let source;
  try { source = $('#seq-source').value.trim(); parseSourceInput(source); } catch (e) { setHint('#seq-hint', e.message, true); return; }
  const mode = $('#seq-mode').value;
  setBusy(btn, true, '分析中…');
  $('#seq-log-card').classList.remove('hidden');
  $('#seq-log').textContent = '';
  setProgress('#seq-progress', 0, 0);
  try {
    const r = await call('sequence:run', { source, mode });
    state.seq = r;
    renderSequenceResult(r);
    setHint('#seq-hint', '衔接方案已生成（只读分析，未改动歌单）');
    toast('衔接方案已生成', 'ok');
  } catch (e) {
    setHint('#seq-hint', e.message, true);
    appendLog('#seq-log', '错误：' + e.message);
    toast(e.message, 'err');
  } finally {
    setBusy(btn, false);
    $('#seq-progress').classList.add('hidden');
  }
}

function renderSequenceResult(r) {
  const plan = r.plan;
  const st = plan.stats;
  const src = plan.source || {};
  const stats = [
    { n: st.total, l: '曲目', c: '' },
    { n: st.avg_score == null ? '—' : st.avg_score, l: '平均衔接度', c: 'brand' },
    { n: (st.smooth || 0) + (st.natural || 0), l: '丝滑 / 自然衔接', c: 'ok' },
    { n: (st.bridge || 0) + (st.rough || 0), l: '可过渡 / 反差', c: 'warn' },
    { n: `${st.bpm_known || 0}/${st.total}`, l: '已知 BPM', c: '' },
    { n: st.bpm_range ? `${st.bpm_range[0]}–${st.bpm_range[1]}` : '—', l: 'BPM 范围', c: 'accent' },
  ];
  if (plan.closing) stats.push({ n: plan.closing.score, l: '首尾循环衔接度', c: 'brand' });
  $('#seq-stats').innerHTML = stats
    .map((s) => `<div class="stat ${s.c}"><div class="num">${esc(s.n)}</div><div class="lab">${esc(s.l)}</div></div>`)
    .join('');
  $('#seq-result-title').textContent = `衔接方案 · ${src.name || '歌单'}`;
  $('#seq-result-meta').textContent =
    `来源：${src.name || ''}（ID ${src.id || ''}）· 风格：${plan.config.mode_label} · 输出目录：${r.dir}`;
  $('#seq-arc').innerHTML = plan.tracks
    .map((t) => {
      const e = Math.round((t.energy || 0) * 100);
      return `<i class="arc-bar" style="height:${Math.max(8, e)}%" title="${esc(`#${t.order} ${t.name} · 能量 ${e} · ${t.mood || ''}`)}"></i>`;
    })
    .join('');
  let html = '';
  for (const t of plan.tracks) {
    const score = t.score_to_prev;
    const lv = score == null ? '' : score >= 78 ? 'lv-smooth' : score >= 58 ? 'lv-natural' : score >= 40 ? 'lv-bridge' : 'lv-rough';
    const e = Math.round((t.energy || 0) * 100);
    const badges = [
      `<span class="tag bpm">BPM ${esc(fmtBpm(t.bpm))}</span>`,
      ...(t.genres || []).slice(0, 2).map((g) => `<span class="tag g">${esc(g)}</span>`),
      t.year ? `<span class="tag">${esc(t.year)}</span>` : '',
      ...(t.languages || []).slice(0, 1).map((x) => `<span class="tag l">${esc(x)}</span>`),
      t.mood ? `<span class="tag mood ${MOOD_CLASS[t.mood] || ''}">${esc(t.mood)}</span>` : '',
    ].join('');
    const link =
      score == null
        ? '<div class="seq-link opening"><span class="lv">开场</span><span class="lt">作为整张歌单的起点</span></div>'
        : `<div class="seq-link ${lv}"><span class="lv">衔接度 ${score} · ${esc(t.level)}</span><span class="lt">${esc(t.advice)}</span></div>`;
    html += `<div class="seq-item">
      <div class="seq-main">
        <span class="seq-idx">${esc(t.order)}</span>
        <div class="seq-info">
          <div class="s-name">${esc(t.name)} <span class="s-artist">— ${esc((t.artists || []).join(' / '))}</span></div>
          <div class="seq-badges">${badges}</div>
        </div>
        <div class="seq-energy" title="估算能量 ${e} / 100"><span class="seq-etrack"><i style="width:${e}%"></i></span><span class="seq-eval">${e}</span></div>
      </div>
      ${link}
    </div>`;
  }
  if (plan.closing) {
    const c = plan.closing;
    html += `<div class="seq-closing">↻ 首尾循环衔接：最后一首 → 第一首 · 衔接度 ${c.score}（${esc(c.level)}）· ${esc(c.advice)}</div>`;
  }
  $('#seq-list').innerHTML = html;
  $('#seq-result').classList.remove('hidden');
}

/* ---------------- 接口工具 ---------------- */
function apiPoolTrack(t) {
  const key = 'k' + state.api.poolSeq++;
  state.api.pool[key] = { id: Number(t.id), name: t.name || '', artists: t.artists || [], album: t.album || '', durationMs: t.durationMs || 0 };
  return key;
}

function apiWhyEmpty(text) {
  return `<p class="api-empty">${esc(text)}</p>`;
}

function apiTrackRowHtml(t) {
  const key = apiPoolTrack(t);
  return `<div class="api-row">
    <div class="api-row-main">
      <div class="s-name">${esc(t.name)}</div>
      <div class="s-artist">${esc((t.artists || []).join(' / '))}${t.album ? ' · ' + esc(t.album) : ''}</div>
    </div>
    <span class="muted small">${fmtDur(t.durationMs)}</span>
    <button class="btn btn-sm btn-ghost" data-add-basket="${key}">加入候选篮</button>
  </div>`;
}

function apiRenderStatus(st) {
  state.api.status = st;
  const el = $('#api-status');
  if (!el) return;
  el.className = 'api-status ' + (st.online ? 'ok' : 'err');
  el.innerHTML = st.online
    ? `<span class="dot"></span>运行中 · 本地地址 <code>${esc(st.base)}</code> · 端口 ${esc(st.port)} · 响应 ${esc(st.latencyMs)} ms`
    : `<span class="dot"></span>内置接口未响应（${esc(st.base)}），请尝试重启应用`;
  $('#api-caps').innerHTML = (st.capabilities || [])
    .map((c) => `<span class="cap"><b>${esc(c.name)}</b><code>${esc(c.route)}</code></span>`)
    .join('');
}

async function apiRefreshStatus() {
  try {
    const st = await call('api:status');
    apiRenderStatus(st);
  } catch (e) {
    const el = $('#api-status');
    if (el) { el.className = 'api-status err'; el.textContent = '检测失败：' + e.message; }
  }
}

async function apiLoadCharts() {
  const sel = $('#api-chart-select');
  if (!sel) return;
  try {
    const r = await call('api:charts');
    state.api.charts = r.charts || [];
    state.api.chartsLoaded = true;
    sel.innerHTML =
      '<option value="">选择榜单…</option>' +
      state.api.charts.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}${c.updateFrequency ? '（' + esc(c.updateFrequency) + '）' : ''}</option>`).join('');
  } catch (e) {
    sel.innerHTML = '<option value="">加载榜单失败</option>';
  }
}

function apiEnsureInit() {
  if (!state.api.status) apiRefreshStatus();
  if (!state.api.chartsLoaded) apiLoadCharts();
}

async function apiSearch() {
  const kw = ($('#api-search-input').value || '').trim();
  const box = $('#api-search-result');
  if (!kw) { box.innerHTML = apiWhyEmpty('请输入搜索关键词'); return; }
  const btn = $('#api-search-btn');
  setBusy(btn, true, '搜索中…');
  try {
    const r = await call('api:search', { keywords: kw, limit: 30 });
    state.api.searchTracks = r.tracks || [];
    if (!state.api.searchTracks.length) {
      box.innerHTML = apiWhyEmpty(`没有搜索到「${kw}」相关的歌曲`);
    } else {
      box.innerHTML =
        `<div class="api-result-head">共约 ${esc(r.total)} 首，显示前 ${state.api.searchTracks.length} 首</div>` +
        state.api.searchTracks.map(apiTrackRowHtml).join('');
    }
  } catch (e) {
    box.innerHTML = apiWhyEmpty('搜索失败：' + e.message);
  } finally {
    setBusy(btn, false);
  }
}

function cleanLyricLines(raw) {
  const lines = String(raw || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\[[^\]]*\]/g, '').trim())
    .filter((l) => l && !/^(作词|作曲|编曲|制作人|混音|母带|监制|出品|发行|OP|SP|录音|和声|吉他|贝斯|鼓|键盘|弦乐|企划|统筹|封面|艺人统筹|项目统筹)/.test(l));
  return lines;
}

async function apiSongDetail() {
  const raw = $('#api-song-input').value;
  const box = $('#api-song-result');
  if (!raw || !/^\d+$/.test(String(raw).trim())) { box.innerHTML = apiWhyEmpty('请输入纯数字的歌曲 ID，例如 186016'); return; }
  const btn = $('#api-song-btn');
  setBusy(btn, true, '查询中…');
  try {
    const r = await call('api:songDetail', { id: Number(raw) });
    const s = r.song || {};
    const w = r.wiki || {};
    const f = r.features || {};
    const key = apiPoolTrack(s);
    const e = Math.round((f.energy || 0) * 100);
    const v = Math.round((f.valence || 0) * 100);
    const lines = cleanLyricLines(r.lyric && r.lyric.raw);
    const lyricHtml = lines.length
      ? `<pre class="lyric-box">${esc(lines.slice(0, 60).join('\n'))}${lines.length > 60 ? '\n…' : ''}</pre>`
      : '<p class="api-empty">暂无歌词（可能是纯音乐或受版权限制）</p>';
    box.innerHTML = `<div class="api-detail">
      <div class="api-detail-head">
        <div>
          <div class="s-name big">${esc(s.name)}</div>
          <div class="s-artist">${esc((s.artists || []).join(' / '))} · ${esc(s.album || '未知专辑')}${s.year ? ' · ' + esc(s.year) : ''} · ${fmtDur(s.durationMs)}</div>
        </div>
        <button class="btn btn-sm btn-ghost" data-add-basket="${key}">加入候选篮</button>
      </div>
      <div class="seq-badges">
        <span class="tag bpm">BPM ${esc(fmtBpm(w.bpm))}</span>
        ${(w.genres || []).map((g) => `<span class="tag g">${esc(g)}</span>`).join('')}
        ${(w.tags || []).slice(0, 8).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}
        ${(w.languages || []).map((x) => `<span class="tag l">${esc(x)}</span>`).join('')}
        ${f.mood ? `<span class="tag mood ${MOOD_CLASS[f.mood] || ''}">${esc(f.mood)}</span>` : ''}
        <span class="tag">能量 ${e}</span><span class="tag">情绪明暗 ${v}</span>
      </div>
      ${lyricHtml}
    </div>`;
  } catch (e) {
    box.innerHTML = apiWhyEmpty('查询失败：' + e.message);
  } finally {
    setBusy(btn, false);
  }
}

async function apiArtistTop() {
  const name = ($('#api-artist-input').value || '').trim();
  const box = $('#api-artist-result');
  if (!name) { box.innerHTML = apiWhyEmpty('请输入歌手名'); return; }
  const btn = $('#api-artist-btn');
  setBusy(btn, true, '查询中…');
  try {
    const r = await call('api:artistTop', { name });
    state.api.artistTracks = r.songs || [];
    box.innerHTML =
      `<div class="api-result-head">歌手：${esc(r.artist.name)} · 热门歌曲 ${state.api.artistTracks.length} 首</div>` +
      (state.api.artistTracks.length ? state.api.artistTracks.map(apiTrackRowHtml).join('') : apiWhyEmpty('这位歌手暂时没有热门歌曲'));
  } catch (e) {
    box.innerHTML = apiWhyEmpty('查询失败：' + e.message);
  } finally {
    setBusy(btn, false);
  }
}

async function apiChartLoad() {
  const id = $('#api-chart-select').value;
  const box = $('#api-chart-result');
  if (!id) { box.innerHTML = apiWhyEmpty('请先选择一个榜单'); return; }
  const btn = $('#api-chart-btn');
  setBusy(btn, true, '加载中…');
  try {
    const r = await call('api:chartTracks', { id: Number(id) });
    state.api.chartTracks = r.tracks || [];
    state.api.chartInfo = r.info || {};
    box.innerHTML =
      `<div class="api-result-head">
        <span>${esc(r.info.name)} · 共 ${esc(r.total || r.tracks.length)} 首，显示前 ${state.api.chartTracks.length} 首</span>
        <button class="btn btn-sm" id="api-chart-to-refactor" data-chart-id="${esc(id)}">在「解析与重构」中使用</button>
      </div>` + state.api.chartTracks.map(apiTrackRowHtml).join('');
  } catch (e) {
    box.innerHTML = apiWhyEmpty('加载失败：' + e.message);
  } finally {
    setBusy(btn, false);
  }
}

function addToBasket(track) {
  if (!track || !track.id) return;
  const id = Number(track.id);
  if (state.api.basket.some((b) => b.id === id)) { toast('候选篮里已经有这首歌了'); return; }
  state.api.basket.push({ id, name: track.name || '', artists: track.artists || [], album: track.album || '' });
  renderBasket();
  toast(`已加入候选篮：${track.name || id}`, 'ok');
}

function renderBasket() {
  const list = state.api.basket;
  $('#basket-count').textContent = `${list.length} 首`;
  const el = $('#basket-list');
  if (!list.length) {
    el.innerHTML = apiWhyEmpty('候选篮是空的：在搜索结果、歌曲详情、歌手热门、排行榜里点「加入候选篮」。');
    return;
  }
  el.innerHTML = list
    .map(
      (t, i) => `<div class="basket-row">
        <span class="seq-idx">${i + 1}</span>
        <div class="api-row-main"><div class="s-name">${esc(t.name)}</div><div class="s-artist">${esc((t.artists || []).join(' / '))}${t.album ? ' · ' + esc(t.album) : ''} <span class="muted">· ID ${esc(t.id)}</span></div></div>
        <button class="btn btn-sm" data-basket-remove="${esc(t.id)}">移除</button>
      </div>`,
    )
    .join('');
}

function basketCsv() {
  const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = [['序号', '歌曲ID', '歌名', '歌手', '专辑'].map(q).join(',')];
  state.api.basket.forEach((t, i) => {
    lines.push([i + 1, t.id, t.name, (t.artists || []).join('/'), t.album || ''].map(q).join(','));
  });
  return lines.join('\r\n');
}

/* ---------------- 每日推荐 · 听歌蒸馏 ---------------- */
const DAILY_STATUS_LABEL = {
  pending: '未播放',
  playing: '播放中',
  paused: '已暂停',
  completed: '听完',
  partial: '听了一段',
  short: '短听',
  skipped: '跳过',
  unavailable: '无法播放',
};

function emptyDailySession() {
  return { trackId: null, listenedMs: 0, lastCt: 0, finalized: false };
}

function dailyClassify(listenedMs, durationMs, ended) {
  if (ended) return 'completed';
  const listened = Math.max(0, Number(listenedMs) || 0);
  const dur = Number(durationMs) > 0 ? Number(durationMs) : 0;
  if (listened < 5000) return 'skipped';
  if (dur > 0 && listened >= dur * 0.75) return 'completed';
  const shortLimit = Math.min(60000, dur > 0 ? dur * 0.35 : 60000);
  if (listened < shortLimit) return 'short';
  return 'partial';
}

function dailyTrackById(id) {
  const d = state.daily;
  if (!d.data || !Array.isArray(d.data.tracks)) return null;
  return d.data.tracks.find((t) => Number(t.id) === Number(id)) || null;
}

function dailyDescribeReasons(reasons, note) {
  const extra = String(note || '').trim();
  const labels = (Array.isArray(reasons) ? reasons : [])
    .filter((k) => !(extra && k === 'other'))
    .map((k) => state.daily.reasonLabels[k] || k)
    .filter(Boolean);
  if (extra) labels.push('备注：' + extra);
  return labels.join('、');
}

function dailyTabActive() {
  const panel = $('[data-panel="daily"]');
  return Boolean(panel && panel.classList.contains('active'));
}

/** 每日推荐页首次进入时初始化：已登录且当天已有歌单会直接展示 */
function dailyEnsureInit() {
  const d = state.daily;
  if (d.loading) return;
  if (!state.loggedIn) {
    d.loaded = true;
    d.error = 'login';
    renderDaily();
    return;
  }
  if (d.loaded) {
    renderDaily();
    return;
  }
  dailyLoadToday(false);
}

function dailyReset() {
  const d = state.daily;
  stopDailyAudio();
  d.loaded = false;
  d.loading = false;
  d.error = '';
  d.data = null;
  d.profile = null;
  d.summary = null;
  d.currentId = null;
  d.progress = null;
}

function applyDailyResponse(res) {
  const d = state.daily;
  d.data = res.daily || null;
  d.profile = res.profile || (d.data && d.data.profileSnapshot) || null;
  if (Array.isArray(res.reasonOptions) && res.reasonOptions.length) d.reasonOptions = res.reasonOptions;
  if (res.reasonLabels && typeof res.reasonLabels === 'object') d.reasonLabels = res.reasonLabels;
  d.summary = res.summary || null;
  d.loaded = true;
  d.error = '';
}

async function dailyLoadToday(force = false) {
  const d = state.daily;
  if (d.loading) return;
  if (!state.loggedIn) { d.loaded = true; d.error = 'login'; renderDaily(); return; }
  d.loading = true;
  d.error = '';
  d.progress = { stage: 'seeds', done: 0, total: 1, text: '正在读取最近播放记录…' };
  renderDaily();
  try {
    const res = await call('daily:today', force ? { force: true } : {});
    applyDailyResponse(res);
    if (res.generated) toast('今日 20 首推荐已生成', 'ok');
  } catch (e) {
    d.error = e.message || '加载失败';
    toast('每日推荐加载失败：' + d.error, 'err');
  } finally {
    d.loading = false;
    renderDaily();
  }
}

function dailyRegenerate() {
  const d = state.daily;
  if (d.loading) return;
  if (!state.loggedIn) { toast('请先扫码登录', 'err'); return; }
  openModalHtml({
    title: '换一批每日推荐',
    html: '<p style="margin:0;line-height:1.85">将按你最新的口味画像重新挑选 20 首（排除当前这批和最近播放过的歌）。<br>当前正在播放的歌曲会先结算听歌记录；已记录过的跳过原因会保留并继续生效。</p>',
    footer: true,
    okText: '换一批',
    onOk: async () => {
      closeModalSilent();
      await dailyGenerate();
      return true;
    },
  });
}

async function dailyGenerate() {
  const d = state.daily;
  if (d.loading) return;
  d.autoAdvance = false;
  if (d.currentId) {
    await dailyFinalizeCurrent({ ended: false });
  }
  d.playToken += 1;
  stopDailyAudio();
  d.currentId = null;
  d.playing = false;
  d.summary = null;
  d.loading = true;
  d.error = '';
  d.progress = { stage: 'seeds', done: 0, total: 1, text: '正在重新生成今日推荐…' };
  renderDaily();
  try {
    const res = await call('daily:generate');
    applyDailyResponse(res);
    d.autoAdvance = true;
    toast(`已换一批：今日第 ${(res.daily && res.daily.batchNo) || 2} 批`, 'ok');
  } catch (e) {
    d.error = e.message || '生成失败';
    toast('换一批失败：' + d.error, 'err');
  } finally {
    d.loading = false;
    renderDaily();
  }
}

function renderDaily() {
  const d = state.daily;
  const stage = $('#daily-stage');
  const empty = $('#daily-empty');
  const emptyText = $('#daily-empty-text');
  const bar = $('#daily-status-bar');
  if (!stage || !empty || !emptyText) return;
  if (bar) bar.classList.toggle('hidden', !d.loading);
  if (d.loading) {
    setProgress('#daily-progress', d.progress && d.progress.done ? d.progress.done : 0, d.progress && d.progress.total ? d.progress.total : 1);
    const pt = $('#daily-progress-text');
    if (pt) pt.textContent = (d.progress && d.progress.text) || '正在生成今日推荐…';
  }
  const hasData = Boolean(d.data && Array.isArray(d.data.tracks) && d.data.tracks.length);
  const btnRegen = $('#daily-regenerate');
  const btnFinish = $('#daily-finish');
  const btnSave = $('#daily-save-playlist');
  if (btnRegen) btnRegen.disabled = d.loading || !state.loggedIn || !hasData;
  if (btnFinish) btnFinish.disabled = d.loading || !state.loggedIn || !hasData;
  if (btnSave) btnSave.disabled = !state.loggedIn || !hasData;

  if (!state.loggedIn) {
    stage.classList.add('hidden');
    empty.classList.remove('hidden');
    emptyText.textContent = '每日推荐会读取你账号的最近播放记录来蒸馏口味，请先点击右上角「扫码登录」。登录凭证和听歌记录只保存在本机。';
    $('#daily-date').textContent = '';
    $('#daily-count').textContent = '20 首';
    $('#daily-summary-card').classList.add('hidden');
    renderDailyProfile(null);
    return;
  }
  if (d.loading && !hasData) {
    stage.classList.add('hidden');
    empty.classList.remove('hidden');
    emptyText.textContent = '正在读取最近播放、匹配相似歌曲并分析曲风 / BPM，首次约需 20–60 秒，请稍候…';
    if (!d.summary) $('#daily-summary-card').classList.add('hidden');
    if (d.profile) renderDailyProfile(d.profile);
    return;
  }
  if (!hasData) {
    stage.classList.add('hidden');
    empty.classList.remove('hidden');
    emptyText.textContent = d.error && d.error !== 'login' ? `加载失败：${d.error}。可以重新点击左侧「每日推荐」重试。` : '正在准备每日推荐…';
    $('#daily-summary-card').classList.add('hidden');
    renderDailyProfile(d.profile);
    return;
  }
  empty.classList.add('hidden');
  if (d.loading) {
    // 换一批进行中：保留加载条，隐藏旧列表避免误点
    stage.classList.add('hidden');
    $('#daily-summary-card').classList.add('hidden');
    return;
  }
  stage.classList.remove('hidden');
  $('#daily-date').textContent = `${d.data.date} · 第 ${d.data.batchNo || 1} 批 · 基准：${d.data.seedSource || '最近播放'}`;
  $('#daily-count').textContent = `${d.data.tracks.length} 首`;
  renderDailyList();
  renderDailyPlayer();
  renderDailyProfile(d.profile);
  if (d.summary) renderDailySummary(d.summary);
  else $('#daily-summary-card').classList.add('hidden');
}

function dailyVisualState(t) {
  const d = state.daily;
  const isCurrent = Number(d.currentId) === Number(t.id);
  if (isCurrent) {
    if (d.playing) return 'playing';
    if (d.loadingUrl) return 'playing';
    return 'paused';
  }
  const st = (t.play && t.play.status) || 'pending';
  return st;
}

function renderDailyList() {
  const d = state.daily;
  const el = $('#daily-list');
  if (!el || !d.data) return;
  el.innerHTML = d.data.tracks
    .map((t, i) => {
      const st = dailyVisualState(t);
      const isCurrent = Number(d.currentId) === Number(t.id);
      const genre = (t.genreKeys && t.genreKeys[0]) || (t.genres && t.genres[0]) || '';
      const tags = [];
      if (genre) tags.push(`<span class="tag g">${esc(genre)}</span>`);
      if (t.bpm) tags.push(`<span class="tag bpm">${esc(t.bpm)} BPM</span>`);
      if (t.mood) tags.push(`<span class="tag mood ${MOOD_CLASS[t.mood] || ''}">${esc(t.mood)}</span>`);
      if (t.languages && t.languages[0]) tags.push(`<span class="tag">${esc(t.languages[0])}</span>`);
      const badge = `<span class="status-badge st-${esc(st)}">${esc(DAILY_STATUS_LABEL[st] || st)}</span>`;
      const playIcon = isCurrent && (d.playing || d.loadingUrl) ? '⏸' : '▶';
      const score = Number.isFinite(Number(t.score)) ? ` · 匹配度 ${esc(t.score)}%` : '';
      return `<div class="daily-row${isCurrent ? ' playing' : ''}" data-daily-row="${esc(t.id)}">
        <div class="daily-idx">${esc(t.index || i + 1)}</div>
        <div class="daily-info">
          <div class="daily-name">${esc(t.name)}<span class="s-artist">${esc((t.artists || []).join(' / '))}</span></div>
          <div class="daily-reason" title="${esc(t.reason || '')}">推荐理由：${esc(t.reason || '匹配你的听歌口味')}${score}</div>
        </div>
        <div class="daily-tags">${tags.join('')}</div>
        <div class="daily-dur">${fmtDur(t.durationMs)}</div>
        <div class="daily-state">${badge}</div>
        <div class="daily-actions">
          <button class="btn btn-sm daily-play-btn" data-daily-play="${esc(t.id)}" title="${isCurrent && d.playing ? '暂停' : '播放'}">${playIcon}</button>
        </div>
      </div>`;
    })
    .join('');
}

function renderDailyPlayer() {
  const d = state.daily;
  const t = dailyTrackById(d.currentId);
  const title = $('#dp-title');
  const sub = $('#dp-sub');
  const time = $('#dp-time');
  const bar = $('#dp-bar');
  const toggle = $('#dp-toggle');
  const art = $('#dp-art');
  if (!title || !sub || !time || !bar || !toggle || !art) return;
  if (!t) {
    title.textContent = '还没有开始播放';
    sub.textContent = '点击下方任意一首歌开始试听';
    time.textContent = '0:00 / 0:00';
    bar.style.width = '0%';
    toggle.textContent = '▶';
    art.classList.remove('playing');
    return;
  }
  title.textContent = t.name || '';
  const artists = (t.artists || []).join(' / ');
  const s = d.session;
  if (d.loadingUrl) sub.textContent = `${artists} · 正在获取播放链接…`;
  else if (d.playing) sub.textContent = `${artists} · 已听 ${fmtDur(s.trackId === t.id ? s.listenedMs : ((t.play && t.play.listenedMs) || 0))}`;
  else sub.textContent = `${artists} · 已暂停`;
  toggle.textContent = d.playing ? '⏸' : '▶';
  art.classList.toggle('playing', d.playing || d.loadingUrl);
  updateDailyProgress();
}

function updateDailyProgress() {
  const d = state.daily;
  const audio = $('#daily-audio');
  const t = dailyTrackById(d.currentId);
  if (!audio || !t) return;
  const durMs = (Number.isFinite(audio.duration) && audio.duration > 0) ? audio.duration * 1000 : Number(t.durationMs) || 0;
  const ctMs = Math.max(0, (Number(audio.currentTime) || 0) * 1000);
  const bar = $('#dp-bar');
  const time = $('#dp-time');
  if (bar) bar.style.width = durMs > 0 ? Math.min(100, (ctMs / durMs) * 100) + '%' : '0%';
  if (time) time.textContent = `${fmtDur(ctMs)} / ${fmtDur(durMs)}`;
  const sub = $('#dp-sub');
  const s = d.session;
  if (sub && !d.loadingUrl && d.playing) {
    sub.textContent = `${(t.artists || []).join(' / ')} · 已听 ${fmtDur(s.trackId === t.id ? s.listenedMs : ((t.play && t.play.listenedMs) || 0))}`;
  }
}

function stopDailyAudio() {
  const d = state.daily;
  const audio = $('#daily-audio');
  d.playToken += 1;
  d.playing = false;
  d.loadingUrl = false;
  d.session = emptyDailySession();
  if (audio) {
    try { audio.pause(); } catch {}
    try { audio.removeAttribute('src'); audio.load(); } catch {}
  }
}

/** 结算当前正在播放的歌曲：按真实收听时长分类并写入每日记录 */
async function dailyFinalizeCurrent({ ended = false } = {}) {
  const d = state.daily;
  const audio = $('#daily-audio');
  const s = d.session;
  if (!s || !s.trackId || s.finalized) {
    d.session = emptyDailySession();
    return null;
  }
  const track = dailyTrackById(s.trackId);
  s.finalized = true;
  if (ended) {
    const durMs = Number.isFinite(audio && audio.duration) && audio.duration > 0
      ? audio.duration * 1000
      : Number(track && track.durationMs) || 0;
    s.listenedMs = Math.max(s.listenedMs, durMs);
  }
  const listened = Math.max(0, Math.round(s.listenedMs));
  const durMs = Number(track && track.durationMs) || (Number.isFinite(audio && audio.duration) ? audio.duration * 1000 : 0) || 0;
  const status = ended ? 'completed' : dailyClassify(listened, durMs, false);
  const result = { trackId: s.trackId, listenedMs: listened, durationMs: durMs, status };
  d.session = emptyDailySession();
  if (!track) return result;
  // 从未真正开始听（<0.5 秒）的切换不算跳过，不改状态
  if (!ended && listened < 500) return result;
  // 乐观更新本地状态
  const prevStatus = (track.play && track.play.status) || 'pending';
  const optimistic = prevStatus === 'completed' ? 'completed' : status;
  track.play = {
    status: optimistic,
    listenedMs: prevStatus === 'completed' ? Math.max((track.play && track.play.listenedMs) || 0, listened) : listened,
    ratio: durMs > 0 ? Math.min(1, optimistic === 'completed' && prevStatus === 'completed' ? Math.max((track.play && track.play.ratio) || 0, listened / durMs) : listened / durMs) : 0,
    plays: ((track.play && track.play.plays) || 0) + 1,
    updatedAt: Date.now(),
  };
  try {
    const r = await call('daily:event', { trackId: track.id, listenedMs: listened, durationMs: durMs, status, ended });
    if (r && r.play) track.play = r.play;
  } catch (e) {
    console.warn('daily:event failed', e);
  }
  return result;
}

async function dailyMarkUnavailable(track, reason) {
  const d = state.daily;
  if (!track || !d.data) return;
  d.playToken += 1;
  d.loadingUrl = false;
  d.playing = false;
  if (Number(d.currentId) === Number(track.id)) d.currentId = null;
  stopDailyAudio();
  const prevStatus = (track.play && track.play.status) || 'pending';
  if (prevStatus === 'pending') {
    track.play = { status: 'unavailable', listenedMs: 0, ratio: 0, plays: 0, updatedAt: Date.now() };
  }
  try {
    const r = await call('daily:event', { trackId: track.id, listenedMs: 0, durationMs: track.durationMs || 0, status: 'unavailable' });
    if (r && r.play) track.play = r.play;
  } catch (e) {
    console.warn('daily:event(unavailable) failed', e);
  }
  toast(`《${track.name}》无法播放（${reason || '没有可用链接'}），已自动跳过`, '');
  renderDailyList();
  renderDailyPlayer();
  if (state.daily.autoAdvance && !state.daily.summary) {
    const next = state.daily.data.tracks.find((t) => ((t.play && t.play.status) || 'pending') === 'pending');
    if (next) setTimeout(() => { if (!state.daily.currentId && state.daily.autoAdvance && !state.daily.summary) dailyPlayTrack(next.id); }, 600);
  }
}

async function dailyPlayTrack(id) {
  const d = state.daily;
  if (!d.data || d.loading) return;
  const track = dailyTrackById(id);
  if (!track) return;
  const audio = $('#daily-audio');
  if (!audio) return;
  const tokenNow = d.playToken + 1;
  if (Number(d.currentId) === Number(track.id) && !d.loadingUrl) {
    if (d.playing) {
      audio.pause();
    } else if (audio.src) {
      try { await audio.play(); } catch (e) { toast('播放失败：' + (e.message || e), 'err'); }
    } else {
      d.currentId = null;
      dailyPlayTrack(id);
    }
    return;
  }
  await dailyFinalizeCurrent({ ended: false });
  d.playToken = tokenNow;
  const token = tokenNow;
  d.summary = null;
  d.autoAdvance = true;
  d.currentId = track.id;
  state.detail.detailEngine = 'daily';
  d.playing = false;
  d.loadingUrl = true;
  d.session = { trackId: track.id, listenedMs: 0, lastCt: 0, finalized: false };
  renderDailyList();
  renderDailyPlayer();
  try {
    const r = await call('daily:url', { id: track.id });
    if (token !== d.playToken) return;
    if (!r || !r.url || r.unavailable) {
      await dailyMarkUnavailable(track, (r && r.error) || '没有可用的播放链接');
      return;
    }
    audio.src = r.url;
    try { audio.load(); } catch {}
    d.loadingUrl = false;
    try {
      await audio.play();
    } catch (e) {
      if (token !== d.playToken) return;
      await dailyMarkUnavailable(track, (e && e.message) || '播放失败');
      return;
    }
    if (token !== d.playToken) return;
    d.playing = !audio.paused;
    d.session.lastCt = audio.currentTime || 0;
    renderDailyList();
    renderDailyPlayer();
    if (state.detail.open) refreshDetailAll();
  } catch (e) {
    if (token !== d.playToken) return;
    await dailyMarkUnavailable(track, (e && e.message) || '获取播放链接失败');
  }
}

function dailyStep(delta) {
  const d = state.daily;
  if (!d.data || !d.data.tracks.length) return;
  if (d.loading || d.loadingUrl) return;
  const list = d.data.tracks;
  let idx = list.findIndex((t) => Number(t.id) === Number(d.currentId));
  if (idx < 0) idx = delta > 0 ? -1 : 0;
  const nextIdx = idx + delta;
  if (nextIdx < 0) return;
  if (nextIdx >= list.length) { toast('已经是最后一首了'); return; }
  dailyPlayTrack(list[nextIdx].id);
}

function dailyTogglePlay() {
  const d = state.daily;
  const audio = $('#daily-audio');
  if (!d.data || d.loading) return;
  if (!d.currentId) {
    const first = d.data.tracks.find((t) => ((t.play && t.play.status) || 'pending') === 'pending') || d.data.tracks[0];
    if (first) dailyPlayTrack(first.id);
    return;
  }
  if (!audio) return;
  if (d.playing) {
    audio.pause();
  } else if (audio.src) {
    audio.play().catch((e) => toast('播放失败：' + (e.message || e), 'err'));
  } else {
    dailyPlayTrack(d.currentId);
  }
}

function onDailyAudioPlaying() {
  const d = state.daily;
  const audio = $('#daily-audio');
  if (!d.session.trackId || d.session.finalized) return;
  d.playing = true;
  d.loadingUrl = false;
  d.session.lastCt = (audio && audio.currentTime) || 0;
  renderDailyList();
  renderDailyPlayer();
  syncDetailRuntime();
}

function onDailyAudioPause() {
  const d = state.daily;
  if (!d.session.trackId || d.session.finalized) return;
  if (d.playing) {
    d.playing = false;
    renderDailyList();
    renderDailyPlayer();
    syncDetailRuntime();
  }
}

function onDailyAudioTimeUpdate() {
  const d = state.daily;
  const s = d.session;
  const audio = $('#daily-audio');
  if (!audio || !s.trackId || s.finalized) return;
  if (!audio.paused) {
    const ct = Number(audio.currentTime) || 0;
    const delta = ct - s.lastCt;
    if (delta > 0 && delta < 2.5) s.listenedMs += delta * 1000;
    s.lastCt = ct;
    if (!d.playing) {
      d.playing = true;
      renderDailyList();
    }
  }
  updateDailyProgress();
  syncDetailRuntime();
}

async function onDailyAudioEnded() {
  const d = state.daily;
  const audio = $('#daily-audio');
  d.playing = false;
  const finished = await dailyFinalizeCurrent({ ended: true });
  if (!d.data || d.loading) return;
  d.currentId = null;
  if (audio) {
    try { audio.removeAttribute('src'); audio.load(); } catch {}
  }
  renderDailyList();
  renderDailyPlayer();
  if (d.summary) { renderDaily(); return; }
  const next = d.data.tracks.find((t) => ((t.play && t.play.status) || 'pending') === 'pending');
  if (next && d.autoAdvance) {
    const dataRef = d.data;
    setTimeout(() => {
      const cur = state.daily;
      if (cur.data === dataRef && cur.autoAdvance && !cur.summary && !cur.currentId && !cur.loading) dailyPlayTrack(next.id);
    }, 450);
  } else if (!next) {
    dailyFinish(true);
  } else if (finished) {
    // 手动播放到结尾且处于总结后回放状态：保持安静，不再自动继续
  }
}

async function onDailyAudioError() {
  const d = state.daily;
  if (!d.currentId || d.loadingUrl) return;
  const track = dailyTrackById(d.currentId);
  if (!track) return;
  if (track.play && track.play.status === 'unavailable' && Number(d.currentId) !== Number(track.id)) return;
  await dailyMarkUnavailable(track, '音频加载失败');
}

async function dailyFinish(auto = false) {
  const d = state.daily;
  if (!d.data || d.loading) return;
  const audio = $('#daily-audio');
  d.autoAdvance = false;
  if (d.currentId) {
    await dailyFinalizeCurrent({ ended: false });
  }
  d.playToken += 1;
  stopDailyAudio();
  d.currentId = null;
  d.playing = false;
  const audioEl = audio || $('#daily-audio');
  if (audioEl) { try { audioEl.pause(); } catch {} }
  renderDailyList();
  renderDailyPlayer();
  try {
    const res = await call('daily:summary');
    d.summary = res.summary;
    if (res.daily) d.data = res.daily;
    d.profile = res.profile || d.profile;
    renderDaily();
    const autoDistill = res.distill && res.distill.autoStarted;
    toast(autoDistill ? '今日歌单已全部播完，听歌总结已生成；已累计足够次数，开始自动蒸馏长歌单…' : auto ? '今日歌单已全部播完，听歌总结已生成' : '听歌总结已生成', 'ok');
    distillLoad();
    setTimeout(() => {
      const card = $('#daily-summary-card');
      if (card && d.summary) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 160);
  } catch (e) {
    toast('生成总结失败：' + e.message, 'err');
  }
}

function renderDailySummary(summary) {
  const d = state.daily;
  const card = $('#daily-summary-card');
  if (!card || !summary) return;
  card.classList.remove('hidden');
  $('#daily-summary-date').textContent = d.data ? `${d.data.date} · 第 ${d.data.batchNo || 1} 批` : '';
  const stats = [
    { num: summary.total, lab: '今日推荐', cls: '' },
    { num: summary.completed, lab: '完整听完', cls: 'ok' },
    { num: summary.partial, lab: '听了一段', cls: 'accent' },
    { num: summary.short, lab: '短听（没听多少就切）', cls: 'warn' },
    { num: summary.skipped, lab: '跳过（几乎没听）', cls: 'brand' },
    { num: summary.unavailable, lab: '无法播放', cls: '' },
    { num: `${Math.round((Number(summary.avgRatio) || 0) * 100)}%`, lab: '平均播放比例', cls: '' },
  ];
  $('#daily-summary-stats').innerHTML = stats
    .map((s) => `<div class="stat ${s.cls}"><div class="num">${esc(s.num)}</div><div class="lab">${esc(s.lab)}</div></div>`)
    .join('');
  const negs = Array.isArray(summary.negatives) ? summary.negatives : [];
  const tip = $('#daily-summary-tip');
  if (!negs.length) {
    tip.textContent = summary.played === 0
      ? '今天还没有播放任何歌曲：点上方歌曲试听，或「换一批」挑一批新的推荐。'
      : '今天没有跳过或短听的歌曲，口味画像已经命中，明天会继续按这个方向推荐。';
  } else {
    const answered = negs.filter((n) => n.feedback && (n.feedback.confirmed === true || (n.feedback.reasons && n.feedback.reasons.length) || String(n.feedback.note || '').trim())).length;
    tip.textContent = `有 ${negs.length} 首被跳过或短听，其中 ${answered} 首已说明原因。逐首确认原因后，后续推荐会避开同类歌曲。`;
  }
  renderDailyFeedbackList(negs);
}

function dailySavedFeedback(fb) {
  if (!fb) return null;
  const hasReasons = Array.isArray(fb.reasons) && fb.reasons.length > 0;
  const hasNote = Boolean(String(fb.note || '').trim());
  if (fb.confirmed === false && !hasReasons && !hasNote) return null;
  if (fb.confirmed === null || fb.confirmed === undefined) {
    if (!hasReasons && !hasNote) return null;
  }
  return fb;
}

function renderDailyFeedbackList(negatives) {
  const d = state.daily;
  const el = $('#daily-feedback-list');
  if (!el) return;
  const negs = Array.isArray(negatives) ? negatives : [];
  if (!negs.length) { el.innerHTML = ''; return; }
  const options = Array.isArray(d.reasonOptions) ? d.reasonOptions : [];
  el.innerHTML = negs
    .map((neg) => {
      const id = Number(neg.trackId);
      const saved = dailySavedFeedback(neg.feedback);
      const badge = `<span class="status-badge st-${esc(neg.status)}">${esc(DAILY_STATUS_LABEL[neg.status] || neg.status)} · 听了 ${fmtDur(neg.listenedMs)} / ${fmtDur(neg.durationMs)}</span>`;
      let body = '';
      if (saved) {
        const desc = dailyDescribeReasons(saved.reasons, saved.note) || '已确认';
        body = `<div class="fb-done">已记录${saved.confirmed ? '原因' : '你选择的原因'}：${esc(desc)}。已计入你的口味画像，后续推荐会避开同类歌曲。</div>`;
      } else {
        const factors = Array.isArray(neg.factors) ? neg.factors : [];
        const chips = factors.map((f) => `<span class="fb-chip" data-factor-key="${esc(f.key)}" data-factor-label="${esc(f.label)}">${esc(f.label)}</span>`).join('');
        const opts = options
          .map((o) => `<label class="fb-opt"><input type="checkbox" value="${esc(o.key)}" data-fb-check="${esc(id)}"> ${esc(o.label)}</label>`)
          .join('');
        const ask = factors.length
          ? `<div class="fb-ask"><b>是因为这些因素不想听吗？</b><span class="fb-suggested">${chips}</span></div>
             <div class="fb-actions">
               <button class="btn btn-sm btn-primary" data-fb-confirm="${esc(id)}">是，就这些</button>
               <button class="btn btn-sm" data-fb-choose="${esc(id)}">不是，我来选原因</button>
             </div>`
          : `<div class="fb-ask"><b>是因为什么原因不想听？</b><span class="muted small">这首歌缺少百科标签，请直接选择或填写原因</span></div>
             <div class="fb-actions">
               <button class="btn btn-sm btn-primary" data-fb-choose="${esc(id)}">选择原因</button>
             </div>`;
        body = `${ask}
          <div class="fb-panel hidden" data-fb-panel="${esc(id)}">
            <div class="fb-options">${opts}</div>
            <div class="fb-note-row">
              <input type="text" maxlength="200" placeholder="还可以自己写原因，例如：前奏太长 / 副歌太吵…" data-fb-note="${esc(id)}">
              <button class="btn btn-sm btn-primary" data-fb-save="${esc(id)}">保存原因</button>
              <button class="btn btn-sm" data-fb-cancel="${esc(id)}">收起</button>
            </div>
          </div>`;
      }
      return `<div class="fb-card" data-fb-card="${esc(id)}">
        <div class="fb-head">
          <div class="fb-title">${esc(neg.name)}<span class="s-artist">${esc((neg.artists || []).join(' / '))}</span></div>
          ${badge}
        </div>
        ${body}
      </div>`;
    })
    .join('');
}

async function dailySaveFeedback(trackId, { confirmed, reasons, note }) {
  const d = state.daily;
  try {
    const res = await call('daily:feedback', { trackId, confirmed: Boolean(confirmed), reasons: reasons || [], note: note || '' });
    const track = dailyTrackById(trackId);
    if (track) track.feedback = res.feedback || track.feedback;
    if (d.summary) {
      const neg = (d.summary.negatives || []).find((n) => Number(n.trackId) === Number(trackId));
      if (neg) neg.feedback = res.feedback || neg.feedback;
    }
    if (res.profile) d.profile = res.profile;
    if (d.summary) renderDailySummary(d.summary);
    renderDailyProfile(d.profile);
    toast('已记录原因，后续推荐会避开同类歌曲', 'ok');
  } catch (e) {
    toast('保存反馈失败：' + e.message, 'err');
  }
}

async function dailyConfirmFactors(trackId) {
  const d = state.daily;
  const neg = d.summary && (d.summary.negatives || []).find((n) => Number(n.trackId) === Number(trackId));
  if (!neg) return;
  const factors = Array.isArray(neg.factors) ? neg.factors : [];
  if (!factors.length) {
    const panel = $(`[data-fb-panel="${trackId}"]`);
    if (panel) panel.classList.remove('hidden');
    return;
  }
  const reasons = [...new Set(factors.map((f) => f.key))];
  await dailySaveFeedback(trackId, { confirmed: true, reasons, note: '' });
}

async function dailySaveFromPanel(trackId) {
  const card = $(`[data-fb-card="${trackId}"]`);
  if (!card) return;
  const reasons = $$('input[type="checkbox"]', card).filter((cb) => cb.checked).map((cb) => cb.value);
  const noteEl = $(`[data-fb-note="${trackId}"]`, card);
  const note = noteEl ? noteEl.value.trim() : '';
  if (!reasons.length && !note) { toast('请至少勾选一个原因，或填写具体说明', 'err'); return; }
  if (note && !reasons.includes('other')) reasons.push('other');
  await dailySaveFeedback(trackId, { confirmed: false, reasons, note });
}

function renderProfileBlock(el, meta, profile, emptyText) {
  if (!el || !meta) return;
  if (!profile) {
    meta.textContent = '';
    el.innerHTML = `<p class="api-empty">${esc(emptyText || '生成每日推荐后，这里会显示从最近播放里蒸馏出的曲风、歌手、语种、BPM 与氛围偏好。')}</p>`;
    return;
  }
  meta.textContent = `反馈 ${esc(profile.feedbackCount || 0)} 条`;
  const row = (label, items) => {
    if (!items || !items.length) return '';
    return `<div class="profile-row"><span class="p-label">${esc(label)}</span><div class="profile-chips">${items.join('')}</div></div>`;
  };
  const chip = (name, weight) => `<span class="profile-chip"><b>${esc(name)}</b>${weight ? `<i>${Math.round((Number(weight) || 0) * 100)}%</i>` : ''}</span>`;
  const rows = [];
  rows.push(row('常听曲风', (profile.topGenres || []).map((g) => chip(g.name, g.weight))));
  rows.push(row('常听歌手', (profile.topArtists || []).map((a) => chip(a.name, a.weight))));
  rows.push(row('推荐标签', (profile.topTags || []).map((t) => chip(t.name, t.weight))));
  const langMood = [];
  for (const l of profile.topLanguages || []) langMood.push(chip(l.name === '国语' ? '国语' : l.name));
  if (profile.topMood) langMood.push(`<span class="profile-chip"><b>${esc(profile.topMood)}</b></span>`);
  rows.push(row('语种氛围', langMood));
  const rhythm = [];
  if (profile.bpmAvg) rhythm.push(chip(`平均 ${Math.round(profile.bpmAvg)} BPM`));
  if (Number.isFinite(Number(profile.energyAvg))) {
    const e = Number(profile.energyAvg);
    rhythm.push(chip(e >= 0.62 ? '偏高能量' : e <= 0.38 ? '偏低能量' : '中等能量'));
  }
  rows.push(row('节奏能量', rhythm));
  const noteBits = [];
  if (profile.seedSource) noteBits.push(`画像基准：${profile.seedSource} ${profile.seedCount || 0} 首`);
  else if (profile.seedCount) noteBits.push(`画像基准：最近播放 ${profile.seedCount} 首`);
  noteBits.push(`已吸收 ${profile.positiveCount || 0} 首正向听歌 / ${profile.feedbackCount || 0} 条反馈`);
  if (profile.explicitCount) noteBits.push(`其中 ${profile.explicitCount} 条明确说明了跳过原因`);
  const html = rows.filter(Boolean).join('') || '<p class="api-empty">歌曲百科标签较少，暂时主要按相似歌曲和每日推荐打分。</p>';
  el.innerHTML = `${html}<div class="profile-note">${esc(noteBits.join(' · '))}。被确认「曲风 / 歌手 / 节奏 / 氛围」等原因的歌曲，会在后续候选中降低同类权重；「现在没心情听」不会改变口味画像。</div>`;
}

function renderDailyProfile(profile) {
  renderProfileBlock($('#daily-profile'), $('#daily-profile-meta'), profile);
}

function bindDailyEvents() {
  $('#daily-regenerate').addEventListener('click', dailyRegenerate);
  $('#daily-finish').addEventListener('click', () => dailyFinish(false));
  $('#daily-save-playlist').addEventListener('click', () => {
    const d = state.daily;
    if (!d.data || !d.data.tracks || !d.data.tracks.length) return;
    createPlaylistFlow(`每日推荐 ${d.data.date}`.slice(0, 40), d.data.tracks.map((t) => t.id));
  });
  $('#daily-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-daily-play]');
    if (btn) {
      e.stopPropagation();
      dailyPlayTrack(Number(btn.dataset.dailyPlay));
      return;
    }
    const row = e.target.closest('[data-daily-row]');
    if (row) dailyPlayTrack(Number(row.dataset.dailyRow));
  });
  $('#dp-toggle').addEventListener('click', dailyTogglePlay);
  $('#dp-prev').addEventListener('click', () => dailyStep(-1));
  $('#dp-next').addEventListener('click', () => dailyStep(1));
  $('#dp-progress').addEventListener('click', (e) => {
    const d = state.daily;
    const audio = $('#daily-audio');
    if (!d.currentId || !audio) return;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    if (!dur) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    try {
      audio.currentTime = ratio * dur;
      if (d.session && d.session.trackId) d.session.lastCt = audio.currentTime;
      updateDailyProgress();
    } catch {}
  });
  const audio = $('#daily-audio');
  audio.addEventListener('playing', onDailyAudioPlaying);
  audio.addEventListener('pause', onDailyAudioPause);
  audio.addEventListener('timeupdate', onDailyAudioTimeUpdate);
  audio.addEventListener('ended', onDailyAudioEnded);
  audio.addEventListener('error', onDailyAudioError);

  $('#daily-feedback-list').addEventListener('click', (e) => {
    const confirmBtn = e.target.closest('[data-fb-confirm]');
    if (confirmBtn) { dailyConfirmFactors(Number(confirmBtn.dataset.fbConfirm)); return; }
    const chooseBtn = e.target.closest('[data-fb-choose]');
    if (chooseBtn) {
      const id = Number(chooseBtn.dataset.fbChoose);
      const panel = $(`[data-fb-panel="${id}"]`);
      if (panel) panel.classList.toggle('hidden');
      return;
    }
    const saveBtn = e.target.closest('[data-fb-save]');
    if (saveBtn) { dailySaveFromPanel(Number(saveBtn.dataset.fbSave)); return; }
    const cancelBtn = e.target.closest('[data-fb-cancel]');
    if (cancelBtn) {
      const id = Number(cancelBtn.dataset.fbCancel);
      const panel = $(`[data-fb-panel="${id}"]`);
      if (panel) panel.classList.add('hidden');
    }
  });
}

/* ---------------- 风格蒸馏 · 长歌单（主页） ---------------- */
function distillTabActive() {
  const panel = $('[data-panel="distill"]');
  return Boolean(panel && panel.classList.contains('active'));
}

function distillReset() {
  const ds = state.distill;
  ds.loaded = false;
  ds.loading = false;
  ds.data = null;
  ds.selected = 0;
  ds.localError = '';
}

function applyDistillState(res) {
  const ds = state.distill;
  ds.data = res || null;
  ds.loaded = true;
  ds.loading = false;
  ds.localError = '';
  const n = ds.data && Array.isArray(ds.data.playlists) ? ds.data.playlists.length : 0;
  if (ds.selected >= n) ds.selected = 0;
  renderDistill();
  renderDailyDistillTip();
}

async function distillLoad(showLoading = false) {
  const ds = state.distill;
  if (ds.loading) return;
  ds.loading = true;
  if (showLoading && !ds.data) renderDistill();
  try {
    const res = await call('distill:state');
    applyDistillState(res);
  } catch (e) {
    ds.loading = false;
    ds.localError = e.message || '加载失败';
    if (!ds.data) renderDistill();
  }
}

function distillEnsureInit() {
  const ds = state.distill;
  if (ds.loaded || ds.loading) {
    renderDistill();
    renderDailyDistillTip();
    return;
  }
  distillLoad(true);
}

function renderDailyDistillTip() {
  const el = $('#daily-tip-text');
  if (!el) return;
  const data = state.distill.data;
  if (!data) {
    el.textContent = '风格蒸馏进度：正在读取…';
    return;
  }
  let text = `风格蒸馏进度：已完成 ${data.completedSessions} / ${data.threshold} 次每日推荐蒸馏`;
  if (data.generating) text += ` · 正在自动生成 ${data.length} 首长歌单…`;
  else if (data.remaining > 0) text += data.playlists.length
    ? `，再完成 ${data.remaining} 次将自动更新 ${data.length} 首长歌单`
    : `，再完成 ${data.remaining} 次自动生成 ${data.length} 首长歌单`;
  else text += `，已达到长歌单生成门槛`;
  el.textContent = text;
}

function distillSelectOptions(select, values, unit) {
  if (!select) return;
  const list = Array.isArray(values) && values.length ? values : [];
  if (!list.length) return;
  const want = list.map((v) => `<option value="${esc(v)}">${esc(v)} ${esc(unit)}</option>`).join('');
  if (select.dataset.opts !== want) {
    select.innerHTML = want;
    select.dataset.opts = want;
  }
}

function renderDistill() {
  const ds = state.distill;
  const data = ds.data;
  const countEl = $('#distill-count');
  const barEl = $('#distill-bar');
  const textEl = $('#distill-progress-text');
  const noteEl = $('#distill-locked-note');
  const jobBar = $('#distill-job-bar');
  const latestCard = $('#distill-latest-card');
  const btnGen = $('#distill-generate');
  const btnHero = $('#distill-hero-generate');
  const btnRegen = $('#distill-regenerate');
  const btnSave = $('#distill-save-playlist');
  const hintEl = $('#distill-generate-hint');
  if (!countEl || !barEl || !textEl || !noteEl) return;
  const setBtn = (btn, disabled) => { if (btn) btn.disabled = Boolean(disabled); };

  if (!data) {
    countEl.textContent = '累计 — 次';
    barEl.style.width = '0%';
    textEl.textContent = ds.localError ? `读取风格蒸馏进度失败：${ds.localError}（重新点击左侧「风格蒸馏」重试）` : '正在读取风格蒸馏进度…';
    noteEl.textContent = '正在准备风格蒸馏…';
    noteEl.className = 'distill-locked-note';
    if (jobBar) jobBar.classList.add('hidden');
    if (latestCard) latestCard.classList.add('hidden');
    setBtn(btnGen, true);
    setBtn(btnHero, true);
    setBtn(btnRegen, true);
    setBtn(btnSave, true);
    if (hintEl) hintEl.textContent = '';
    renderProfileBlock($('#distill-profile'), $('#distill-profile-meta'), null, '正在准备风格蒸馏画像…');
    return;
  }

  const opts = data.configOptions || {};
  distillSelectOptions($('#distill-threshold'), opts.thresholds || [3, 5, 7, 10], '次');
  distillSelectOptions($('#distill-length'), opts.lengths || [30, 50, 80], '首');
  const selT = $('#distill-threshold');
  const selL = $('#distill-length');
  if (selT) { selT.value = String(data.threshold); selT.disabled = Boolean(data.generating); }
  if (selL) { selL.value = String(data.length); selL.disabled = Boolean(data.generating); }

  // 本周期进度：上次里程碑之后完成了几次（例如 7 次生成后从 7/14 重新计）
  const prevMilestone = Math.max(0, data.nextMilestone - data.threshold);
  const inCycle = Math.max(0, Math.min(data.threshold, data.completedSessions - prevMilestone));
  const pct = Math.max(0, Math.min(100, Math.round((inCycle / Math.max(1, data.threshold)) * 100)));
  countEl.textContent = `累计 ${data.completedSessions} 次`;
  barEl.style.width = pct + '%';

  if (!state.loggedIn) {
    textEl.textContent = `本地已累计 ${data.completedSessions} 次有效听歌蒸馏，已保存 ${data.playlists.length} 份长歌单。登录后才能继续推荐并生成新的长歌单。`;
    noteEl.textContent = '请先点击右上角「扫码登录」。登录凭证与蒸馏数据都只保存在本机，退出登录也不会清空学习结果。';
    noteEl.className = 'distill-locked-note';
  } else if (data.generating) {
    textEl.textContent = `已完成 ${data.completedSessions} 次有效蒸馏，正在自动蒸馏新的风格长歌单…`;
    noteEl.textContent = '正在按累计的曲风、节奏、氛围和跳过原因生成长歌单，完成后会自动出现在下方。';
    noteEl.className = 'distill-locked-note ready';
  } else if (data.remaining > 0) {
    const hasSaved = Array.isArray(data.playlists) && data.playlists.length > 0;
    textEl.textContent = hasSaved
      ? `已完成 ${data.completedSessions} 次有效听歌蒸馏，长歌单已生成。再完成 ${data.remaining} 次每日推荐歌单（至少实际听过 1 首并点「结束并总结」），会自动更新一份 ${data.length} 首长歌单。`
      : `已完成 ${data.completedSessions} 次有效听歌蒸馏，再完成 ${data.remaining} 次每日推荐歌单（至少实际听过 1 首并点「结束并总结」），就会自动生成一份 ${data.length} 首风格长歌单。`;
    noteEl.textContent = data.canGenerate
      ? `距离下一次自动更新还差 ${data.remaining} 次；也可以点击下方按钮立即重新蒸馏一份 ${data.length} 首长歌单。`
      : `距离第一份风格长歌单还差 ${data.remaining} 次每日推荐听歌蒸馏。`;
    noteEl.className = 'distill-locked-note';
  } else if (data.pendingAuto) {
    textEl.textContent = `已完成 ${data.completedSessions} 次有效听歌蒸馏，已达到自动生成条件…`;
    noteEl.textContent = '马上开始蒸馏长歌单；如果超过一分钟仍未开始，可点击下方按钮手动生成。';
    noteEl.className = 'distill-locked-note ready';
  } else {
    textEl.textContent = `已累计 ${data.completedSessions} 次有效听歌蒸馏，长歌单已生成。每再完成 ${data.threshold} 次每日推荐蒸馏会自动更新一次，也可以现在手动重新蒸馏。`;
    noteEl.textContent = data.error
      ? `上次生成长歌单失败：${data.error}。可以点击下方按钮重试。`
      : `已达到门槛：每累计 ${data.threshold} 次会自动再蒸馏一次，每次最多保留最近 5 份历史长歌单。`;
    noteEl.className = data.error ? 'distill-locked-note warn' : 'distill-locked-note ready';
  }

  if (jobBar) jobBar.classList.toggle('hidden', !data.generating);
  if (data.generating) {
    const pr = data.progress || { done: 0, total: 1, text: '正在蒸馏长歌单…' };
    setProgress('#distill-job-progress', pr.done || 0, pr.total || 1);
    const lab = $('#distill-progress-label');
    if (lab) lab.textContent = pr.text || '正在蒸馏长歌单…';
  }

  const hasPlaylists = Array.isArray(data.playlists) && data.playlists.length > 0;
  const canClick = state.loggedIn && data.canGenerate && !data.generating;
  setBtn(btnGen, !canClick);
  setBtn(btnHero, !canClick);
  setBtn(btnRegen, !canClick || !hasPlaylists);
  setBtn(btnSave, !state.loggedIn || !hasPlaylists);
  if (btnGen) btnGen.textContent = hasPlaylists ? `再蒸馏一份 ${data.length} 首长歌单` : `生成 ${data.length} 首长歌单`;
  if (btnHero) btnHero.textContent = hasPlaylists ? '重新蒸馏长歌单' : '生成长歌单';
  if (hintEl) {
    if (!state.loggedIn) hintEl.textContent = '请先扫码登录';
    else if (data.generating) hintEl.textContent = '正在生成，请稍候…';
    else if (!data.canGenerate) hintEl.textContent = `未达标：还差 ${data.remaining} 次`;
    else hintEl.textContent = `将基于 ${data.completedSessions} 次听歌蒸馏与 ${data.feedbackCount} 条反馈生成`;
  }

  if (!hasPlaylists) {
    if (latestCard) latestCard.classList.add('hidden');
    renderProfileBlock($('#distill-profile'), $('#distill-profile-meta'), null, '完成每日推荐听歌蒸馏并生成长歌单后，这里会展示你被蒸馏出的曲风、歌手、标签、语种、节奏与氛围偏好。');
    return;
  }
  const idx = Math.min(Math.max(0, ds.selected || 0), data.playlists.length - 1);
  const pl = data.playlists[idx];
  if (latestCard) latestCard.classList.remove('hidden');
  const titleEl = $('#distill-latest-title');
  const countBadge = $('#distill-latest-count');
  const metaEl = $('#distill-latest-meta');
  const descEl = $('#distill-latest-desc');
  if (titleEl) titleEl.textContent = pl.title || '风格蒸馏长歌单';
  if (countBadge) {
    const short = Number(pl.requestedLength) > pl.tracks.length ? ` · 目标 ${pl.requestedLength} 首` : '';
    countBadge.textContent = `${pl.tracks.length} 首${short}`;
  }
  if (metaEl) metaEl.textContent = `第 ${pl.playlistNo || (data.playlists.length - idx)} 份 · ${pl.date || ''} · 基于 ${pl.completedSessions || 0} 次听歌蒸馏 · ${pl.feedbackCount || 0} 条反馈`;
  if (descEl) {
    const snap = pl.profileSnapshot || {};
    const genres = (snap.topGenres || []).slice(0, 3).map((g) => g && g.name).filter(Boolean).join(' / ');
    const styleBits = [];
    if (genres) styleBits.push(genres);
    if (snap.topMood) styleBits.push(snap.topMood);
    if (snap.bpmAvg) styleBits.push(`约 ${Math.round(snap.bpmAvg)} BPM`);
    descEl.textContent = `从你沉淀出的风格（${styleBits.join(' · ') || '你的听歌口味'}）中挑选：风格契合 60% + 来源相似 40%，再扣除历史跳过原因的降权。`;
  }
  renderDistillHistory(data.playlists, idx);
  renderDistillList(pl);
  renderProfileBlock(
    $('#distill-profile'),
    $('#distill-profile-meta'),
    pl.profileSnapshot || null,
    '生成长歌单后，这里会展示这次蒸馏使用的风格画像。',
  );
}

function renderDistillHistory(playlists, idx) {
  const el = $('#distill-history');
  if (!el) return;
  if (!Array.isArray(playlists) || playlists.length <= 1) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('hidden');
  el.innerHTML = playlists
    .map((p, i) => `<button type="button" class="${i === idx ? 'active' : ''}" data-distill-select="${i}">第 ${esc(p.playlistNo || (playlists.length - i))} 份 · ${esc(p.date || '')} · ${esc(p.tracks.length)} 首</button>`)
    .join('');
}

function renderDistillList(pl) {
  const el = $('#distill-list');
  if (!el) return;
  el.innerHTML = (pl.tracks || [])
    .map((t, i) => {
      const genre = (t.genreKeys && t.genreKeys[0]) || (t.genres && t.genres[0]) || '';
      const tags = [];
      if (genre) tags.push(`<span class="tag g">${esc(genre)}</span>`);
      if (t.bpm) tags.push(`<span class="tag bpm">${esc(t.bpm)} BPM</span>`);
      if (t.mood) tags.push(`<span class="tag mood ${MOOD_CLASS[t.mood] || ''}">${esc(t.mood)}</span>`);
      if (t.languages && t.languages[0]) tags.push(`<span class="tag">${esc(t.languages[0])}</span>`);
      const score = Number.isFinite(Number(t.score)) ? `${esc(t.score)}%` : '—';
      return `<div class="distill-row">
        <div class="daily-idx">${esc(t.index || i + 1)}</div>
        <div class="daily-info">
          <div class="daily-name">${esc(t.name)}<span class="s-artist">${esc((t.artists || []).join(' / '))}</span></div>
          <div class="daily-reason" title="${esc(t.reason || '')}">${esc(t.reason || '匹配你蒸馏出的听歌风格')}</div>
        </div>
        <div class="daily-tags">${tags.join('')}</div>
        <div><span class="distill-score">${score}</span></div>
        <div class="daily-dur">${fmtDur(t.durationMs)}</div>
      </div>`;
    })
    .join('');
}

async function distillSaveConfig() {
  const ds = state.distill;
  if (!ds.data) return;
  const threshold = Number($('#distill-threshold').value);
  const length = Number($('#distill-length').value);
  if (!Number.isFinite(threshold) || !Number.isFinite(length)) return;
  try {
    const res = await call('distill:config', { threshold, length });
    applyDistillState(res);
    toast(`已更新蒸馏设置：每 ${res.threshold} 次每日推荐生成 ${res.length} 首长歌单`, 'ok');
  } catch (e) {
    toast('保存蒸馏设置失败：' + e.message, 'err');
    renderDistill();
  }
}

async function distillGenerateActual() {
  const ds = state.distill;
  if (ds.data) {
    ds.data.generating = true;
    ds.data.error = '';
    ds.data.progress = { stage: 'seeds', done: 0, total: 1, text: '正在蒸馏风格长歌单…' };
    ds.selected = 0;
    renderDistill();
    renderDailyDistillTip();
  }
  try {
    const res = await call('distill:generate');
    ds.selected = 0;
    applyDistillState(res);
  } catch (e) {
    toast('生成风格长歌单失败：' + e.message, 'err');
    await distillLoad();
  }
}

function distillGenerate() {
  const ds = state.distill;
  const data = ds.data;
  if (!state.loggedIn) { toast('请先扫码登录', 'err'); return; }
  if (!data || data.generating) return;
  if (!data.canGenerate) {
    toast(`还差 ${data.remaining} 次每日推荐听歌蒸馏，达到 ${data.threshold} 次后才能生成`, 'err');
    return;
  }
  const hasPlaylists = Array.isArray(data.playlists) && data.playlists.length > 0;
  if (!hasPlaylists) {
    distillGenerateActual();
    return;
  }
  openModalHtml({
    title: '重新蒸馏风格长歌单',
    html: `<p style="margin:0;line-height:1.85">将根据截至目前的全部听歌与跳过反馈重新蒸馏一份 <b>${esc(data.length)} 首</b> 新长歌单，并排除上一份长歌单里的歌曲；旧长歌单仍保留在历史里（最多 5 份）。</p>`,
    footer: true,
    okText: '重新蒸馏',
    onOk: async () => {
      closeModalSilent();
      await distillGenerateActual();
      return true;
    },
  });
}

function distillSavePlaylist() {
  const ds = state.distill;
  const data = ds.data;
  if (!state.loggedIn) { toast('请先扫码登录后再新建歌单', 'err'); return; }
  if (!data || !Array.isArray(data.playlists) || !data.playlists.length) return;
  const idx = Math.min(Math.max(0, ds.selected || 0), data.playlists.length - 1);
  const pl = data.playlists[idx];
  if (!pl) return;
  createPlaylistFlow(pl.title || '风格蒸馏长歌单', (pl.tracks || []).map((t) => t.id));
}

function bindDistillEvents() {
  const genBtns = ['#distill-generate', '#distill-hero-generate', '#distill-regenerate'];
  for (const sel of genBtns) {
    const btn = $(sel);
    if (btn) btn.addEventListener('click', distillGenerate);
  }
  const saveBtn = $('#distill-save-playlist');
  if (saveBtn) saveBtn.addEventListener('click', distillSavePlaylist);
  for (const sel of ['#distill-threshold', '#distill-length']) {
    const el = $(sel);
    if (el) el.addEventListener('change', distillSaveConfig);
  }
  const hist = $('#distill-history');
  if (hist) {
    hist.addEventListener('click', (e) => {
      const b = e.target.closest('[data-distill-select]');
      if (!b) return;
      state.distill.selected = Number(b.dataset.distillSelect) || 0;
      renderDistill();
    });
  }
}

/* ---------------- 应用内自动更新 ---------------- */
function fmtUpdateSize(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '0 MB';
  if (n >= 1024 * 1024 * 1024) return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
  return Math.max(1, Math.round(n / 1024)) + ' KB';
}

function fmtUpdateSpeed(bytesPerSecond) {
  const n = Number(bytesPerSecond) || 0;
  if (n <= 0) return '';
  if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB/s';
  return Math.max(1, Math.round(n / 1024)) + ' KB/s';
}

function updateNotesHtml(st) {
  if (!st || !st.releaseNotes) return '<p class="update-tip">本次更新包含体验优化与问题修复，重启后即可生效。</p>';
  // 更新内容保持简短：最多 5 行、每行 64 字、总计 260 字，超出以省略号结尾
  const MAX_LINES = 5;
  const MAX_LINE = 64;
  const MAX_TOTAL = 260;
  const raw = String(st.releaseNotes).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const out = [];
  let total = 0;
  let truncated = false;
  for (const row of raw) {
    if (out.length >= MAX_LINES) { truncated = true; break; }
    let line = row.replace(/^[-*•·]\s*/, '').trim();
    if (!line) continue;
    if (line.length > MAX_LINE) { line = line.slice(0, MAX_LINE - 1).trimEnd() + '…'; truncated = true; }
    const bullet = '• ' + line;
    if (total + bullet.length > MAX_TOTAL) { truncated = true; break; }
    out.push(bullet);
    total += bullet.length + 1;
  }
  if (!out.length) return '<p class="update-tip">本次更新包含体验优化与问题修复，重启后即可生效。</p>';
  if (truncated) {
    const last = out[out.length - 1].replace(/…$/, '');
    out[out.length - 1] = last.slice(0, MAX_LINE - 1).trimEnd() + '…';
  }
  return `<div class="update-notes">${esc(out.join('\n'))}</div>`;
}

function updateAvailableHtml(st, isError = false) {
  const errBox = isError ? `<div class="update-error-box">${esc(st.error || '上次更新没有完成，请重试')}</div>` : '';
  return `<div class="update-ver-row">
      <span class="update-ver-tag">当前 v${esc(st.currentVersion)}</span>
      <span class="update-ver-arrow">→</span>
      <span class="update-ver-tag new">新版本 v${esc(st.availableVersion || '')}</span>
    </div>
    <p class="update-lead">新版本会在后台下载，完成后一键重启即可自动安装，不需要卸载旧版本，也会保留本机的登录状态、每日推荐与风格蒸馏数据。</p>
    ${errBox}
    ${updateNotesHtml(st)}`;
}

function updateProgressHtml(st) {
  const p = st.progress || {};
  const pct = Math.max(0, Math.min(100, Number(p.percent) || 0));
  const paused = st.status === 'paused';
  const speed = paused ? '' : fmtUpdateSpeed(p.bytesPerSecond);
  const label = `${paused ? '已暂停新版本 v' : '正在下载新版本 v'}${esc(st.availableVersion || '')}`;
  const tip = paused
    ? '已暂停 · 重新下载将从头开始（网络较慢时可先开启代理再重试）'
    : '下载在后台进行，你可以继续使用其他功能；完成后会提示你重启并自动安装。';
  return `<div class="update-progress-box">
      <div class="update-progress-head"><span id="update-progress-label">${label}</span><span class="pct" id="update-progress-pct">${pct}%</span></div>
      <div class="progress"><div class="progress-bar" id="update-progress-bar" style="width:${pct}%"></div></div>
      <div class="update-progress-meta"><span id="update-progress-bytes">${fmtUpdateSize(p.transferred)} / ${fmtUpdateSize(p.total)}</span><span id="update-progress-speed">${speed}</span></div>
      <p class="update-tip" id="update-progress-tip">${tip}</p>
      <div class="update-actions">
        ${paused ? '' : '<button class="btn" id="update-pause-btn" type="button">暂停下载</button>'}
        <button class="btn btn-primary" id="update-redownload-btn" type="button">重新下载</button>
      </div>
    </div>`;
}

function updateDownloadingModal(st) {
  if (state.update.modal !== 'downloading') return;
  const p = st.progress || {};
  const pct = Math.max(0, Math.min(100, Number(p.percent) || 0));
  const paused = st.status === 'paused';
  const labelEl = $('#update-progress-label');
  if (labelEl) labelEl.textContent = `${paused ? '已暂停新版本 v' : '正在下载新版本 v'}${st.availableVersion || ''}`;
  const pctEl = $('#update-progress-pct');
  const barEl = $('#update-progress-bar');
  const bytesEl = $('#update-progress-bytes');
  const speedEl = $('#update-progress-speed');
  if (pctEl) pctEl.textContent = pct + '%';
  if (barEl) barEl.style.width = pct + '%';
  if (bytesEl) bytesEl.textContent = `${fmtUpdateSize(p.transferred)} / ${fmtUpdateSize(p.total)}`;
  if (speedEl) speedEl.textContent = paused ? '' : fmtUpdateSpeed(p.bytesPerSecond);
  const tipEl = $('#update-progress-tip');
  if (tipEl) tipEl.textContent = paused
    ? '已暂停 · 重新下载将从头开始（网络较慢时可先开启代理再重试）'
    : '下载在后台进行，你可以继续使用其他功能；完成后会提示你重启并自动安装。';
  const pauseBtn = $('#update-pause-btn');
  if (pauseBtn) pauseBtn.style.display = paused ? 'none' : '';
}

/** 下载 / 暂停状态切换时整体刷新下载弹窗（按钮随状态重建） */
function refreshDownloadingModal(st) {
  if (state.update.modal !== 'downloading') return;
  openModalHtml({
    title: st.status === 'paused' ? '下载已暂停' : `正在下载更新 v${st.availableVersion || ''}`,
    html: updateProgressHtml(st),
    footer: false,
    onCancel: () => { state.update.modal = ''; },
  });
  bindUpdateModalButtons();
}

function bindUpdateModalButtons() {
  const pauseBtn = $('#update-pause-btn');
  const redlBtn = $('#update-redownload-btn');
  if (pauseBtn) pauseBtn.addEventListener('click', onPauseUpdate);
  if (redlBtn) redlBtn.addEventListener('click', onRedownloadUpdate);
}

async function onPauseUpdate() {
  try {
    const st = await call('update:pause');
    applyUpdateState(st);
  } catch (e) {
    toast(e.message, 'err');
  }
}

async function onRedownloadUpdate() {
  try {
    const st = await call('update:redownload');
    applyUpdateState(st);
  } catch (e) {
    toast(e.message, 'err');
  }
}

function showUpdateAvailableModal(st, isError = false) {
  state.update.modal = 'available';
  openModalHtml({
    title: isError ? '更新下载失败' : `发现新版本 v${st.availableVersion || ''}`,
    html: updateAvailableHtml(st, isError),
    footer: true,
    okText: isError ? '重新下载' : '下载更新',
    onOk: async () => {
      closeModalSilent();
      state.update.modal = '';
      await startUpdateDownload();
      return true;
    },
    onCancel: () => { state.update.modal = ''; },
  });
}

function showDownloadingModal(st) {
  state.update.modal = 'downloading';
  openModalHtml({
    title: st.status === 'paused' ? '下载已暂停' : `正在下载更新 v${st.availableVersion || ''}`,
    html: updateProgressHtml(st),
    footer: false,
    onCancel: () => { state.update.modal = ''; },
  });
  bindUpdateModalButtons();
}

function showDownloadedModal(st) {
  state.update.modal = 'downloaded';
  openModalHtml({
    title: `更新已就绪 v${st.availableVersion || ''}`,
    html: `<div class="update-ready"><span class="ico">✓</span><span>新版本 v${esc(st.availableVersion || '')} 已下载完成</span></div>
      <p class="update-lead">点击「立即重启并安装」后，应用会自动退出、完成更新并重新打开，通常只需要几秒钟。你保存在本机的登录状态、歌单记录和风格蒸馏数据都会保留。</p>
      <p class="update-tip">如果暂时不想重启，也可以继续使用；下次关闭应用时也会自动完成安装。</p>`,
    footer: true,
    okText: '立即重启并安装',
    onOk: async () => {
      await installUpdateNow();
      return true;
    },
    onCancel: () => { state.update.modal = ''; },
  });
}

async function startUpdateDownload() {
  try {
    const st = await call('update:download');
    state.update.data = st;
    renderUpdate();
    if (st.status === 'downloading') showDownloadingModal(st);
    else if (st.status === 'downloaded') showDownloadedModal(st);
  } catch (e) {
    toast(e.message, 'err');
  }
}

async function installUpdateNow() {
  try {
    const st = await call('update:install');
    state.update.data = st || state.update.data;
    closeModalSilent();
    state.update.modal = '';
    renderUpdate();
    toast('正在退出并安装更新，请稍候…');
  } catch (e) {
    toast(e.message, 'err');
  }
}

function renderUpdate() {
  const st = state.update.data;
  const pill = $('#update-pill');
  const ver = $('#app-version');
  if (!st) return;
  if (ver) {
    if (state.info && state.info.version) ver.textContent = 'v' + state.info.version;
    else if (st.currentVersion) ver.textContent = 'v' + st.currentVersion;
    const active = ['available', 'downloading', 'paused', 'downloaded'].includes(st.status);
    ver.classList.toggle('has-update', active);
    ver.classList.toggle('unsupported', !st.supported);
    if (!st.supported) {
      ver.title =
        st.reason === 'dev'
          ? '开发模式不检查更新；安装版支持应用内自动更新'
          : st.reason === 'smoke'
            ? '测试模式下不检查更新'
            : st.reason === 'missing'
              ? '更新组件不可用'
              : '当前版本不支持应用内自动更新';
    } else if (['available', 'downloading', 'paused', 'downloaded'].includes(st.status)) {
      ver.title = '有新版本，点击查看更新';
    } else if (st.status === 'checking') {
      ver.title = '正在检查更新…';
    } else {
      ver.title = '点击检查更新';
    }
  }
  if (!pill) return;
  let text = '';
  let cls = '';
  let clickable = true;
  if (st.status === 'checking' && st.manual) {
    text = '检查更新中…';
    cls = 'checking';
    clickable = false;
  } else if (st.status === 'available') {
    text = `发现新版本 v${st.availableVersion || ''} · 立即更新`;
    cls = 'available';
  } else if (st.status === 'downloading') {
    text = `正在下载更新 ${Math.max(0, Math.min(100, Number(st.progress && st.progress.percent) || 0))}%`;
    cls = 'downloading';
  } else if (st.status === 'paused') {
    text = `已暂停 ${Math.max(0, Math.min(100, Number(st.progress && st.progress.percent) || 0))}%`;
    cls = 'paused';
  } else if (st.status === 'downloaded') {
    text = `新版本 v${st.availableVersion || ''} 已就绪 · 重启安装`;
    cls = 'downloaded';
  } else if (st.status === 'installing') {
    text = '正在重启并安装更新…';
    cls = 'installing';
    clickable = false;
  } else if (st.status === 'error' && st.manual) {
    text = st.availableVersion ? '更新下载失败 · 重试' : '更新检查失败 · 重试';
    cls = 'error';
  }
  if (!text) {
    pill.classList.add('hidden');
    pill.disabled = true;
    return;
  }
  pill.className = 'update-pill ' + cls;
  pill.textContent = text;
  pill.disabled = !clickable;
  pill.title = st.status === 'error' ? st.error || '点击重试' : text;
}

function applyUpdateState(st, initial = false) {
  if (!st || typeof st !== 'object') return;
  const prev = state.update.data;
  state.update.data = st;
  state.update.loaded = true;
  renderUpdate();
  updateDownloadingModal(st);
  if (!initial) handleUpdateTransition(prev, st);
}

function handleUpdateTransition(prev, st) {
  const prevStatus = prev && prev.status;
  if (prevStatus === st.status) return;
  if (st.status === 'available') {
    if (!st.manual && state.update.modal === '') {
      if (st.startup) {
        // 启动自检发现新版本：直接弹窗提示版本更新并展示精简更新内容
        showUpdateAvailableModal(st, false);
      } else {
        toast(`发现新版本 v${st.availableVersion || ''}，点击右上角即可更新`, 'ok');
      }
    }
  } else if (st.status === 'downloading' || st.status === 'paused') {
    // 暂停 / 重新下载后保持下载弹窗，按当前状态刷新内容与按钮
    if (state.update.modal === 'downloading') refreshDownloadingModal(st);
  } else if (st.status === 'downloaded') {
    toast(`新版本 v${st.availableVersion || ''} 已下载完成`, 'ok');
    if (['available', 'downloading', 'paused', 'downloaded'].includes(state.update.modal)) showDownloadedModal(st);
  } else if (st.status === 'error') {
    if (state.update.modal === 'downloading') {
      if (st.availableVersion) showUpdateAvailableModal(st, true);
      else {
        closeModalSilent();
        state.update.modal = '';
        toast(st.error || '更新失败', 'err');
      }
    } else if (st.manual || st.startup) {
      toast(st.error || '更新失败', 'err');
    }
  } else if (st.status === 'not-available') {
    if (st.manual) {
      // 手动检查的结果由 manualCheckUpdate 提示；这里不重复
    } else if (st.startup && prevStatus === 'checking' && state.update.modal === '') {
      // 每次启动自检：没有新版本时也明确提醒一次
      toast(`已是最新版本 v${st.currentVersion}`, 'ok');
    }
  }
}

async function manualCheckUpdate() {
  try {
    const st = await call('update:check');
    applyUpdateState(st);
    if (st.status === 'not-available') toast(`已是最新版本 v${st.currentVersion}`, 'ok');
    else if (st.status === 'available') showUpdateAvailableModal(st, false);
  } catch (e) {
    toast(e.message, 'err');
  }
}

async function onUpdatePillClick() {
  const st = state.update.data;
  if (!st) return;
  if (st.status === 'available') showUpdateAvailableModal(st, false);
  else if (st.status === 'downloading' || st.status === 'paused') showDownloadingModal(st);
  else if (st.status === 'downloaded') showDownloadedModal(st);
  else if (st.status === 'error') {
    if (st.availableVersion) showUpdateAvailableModal(st, true);
    else manualCheckUpdate();
  }
}

async function onAppVersionClick() {
  const st = state.update.data;
  if (!st) return;
  if (!st.supported) {
    toast(st.reason === 'dev' ? '开发模式不检查更新，安装版支持应用内自动更新' : '当前模式不检查更新', '');
    return;
  }
  if (st.status === 'available' || st.status === 'downloading' || st.status === 'paused' || st.status === 'downloaded' || st.status === 'error') {
    await onUpdatePillClick();
    return;
  }
  if (st.status === 'checking') return;
  if (st.status === 'installing') {
    toast('正在重启并安装更新…');
    return;
  }
  await manualCheckUpdate();
}

/* ---------------- 多平台 / 主题 / 音乐库 / 播放器 ---------------- */
function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return { r: 224, g: 53, b: 43 };
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
/** 把颜色向白色（ratio>0）或黑色（ratio<0）混合 */
function mixHex(hex, ratio) {
  const { r, g, b } = hexToRgb(hex);
  const t = ratio < 0 ? 0 : 255;
  const p = Math.min(1, Math.abs(Number(ratio) || 0));
  return rgbToHex(r + (t - r) * p, g + (t - g) * p, b + (t - b) * p);
}
function rgbTuple(hex) { const c = hexToRgb(hex); return `${c.r}, ${c.g}, ${c.b}`; }
function findPlatform(id) { return (state.platforms || []).find((p) => p.id === id) || null; }
const ADAPTER_PLATFORM_IDS = ['qq', 'kugou', 'kuwo', 'soda'];
function platformName(id) {
  if (id === 'netease') return '网易云音乐';
  if (id === 'local') return '本地音乐';
  const p = findPlatform(id);
  return p ? p.name : String(id || '未知平台');
}
/** 在线搜索 / 试听使用的平台：当前激活的是已接入匿名搜索的第三方平台时用它，否则用网易云 */
function activeOnlinePlatform() {
  const p = findPlatform(state.activePlatform);
  if (p && ADAPTER_PLATFORM_IDS.includes(p.id) && p.capabilities && p.capabilities.search) return p.id;
  return 'netease';
}
/** 汽水音乐特殊性告知：完整使用需登录官方账号；当前支持导入官方 Cookie 保存账号态（仅本机），会员整曲仍受限 */
const SODA_NOTICE_FALLBACK = '因汽水音乐平台特殊性，完整使用需登录汽水官方账号；当前不支持汽水扫码登录，可在平台卡片导入官方 Cookie 保存账号态（仅本机）；匿名与登录后均仅支持搜索、歌曲详情、歌词与免费曲目播放，会员曲目仅能播放官方试听片段（整曲需官方客户端，本应用不绕过签名与付费限制）。';
function sodaNoticeText() {
  const p = findPlatform('soda');
  return (p && p.notice) || SODA_NOTICE_FALLBACK;
}
/** 音乐库在线搜索卡片顶部的提示位：当前在线搜索平台为汽水时展示特殊性告知 */
function updateLibSearchNotice() {
  const el = $('#lib-search-notice');
  if (!el) return;
  if (activeOnlinePlatform() === 'soda') {
    el.textContent = '汽水音乐：' + sodaNoticeText();
    el.classList.remove('hidden');
  } else {
    el.textContent = '';
    el.classList.add('hidden');
  }
}

const CUSTOM_VAR_KEYS = ['--brand', '--brand-dark', '--brand-soft', '--accent', '--brand-rgb', '--glow-a', '--glow-b', '--side-bg', '--logo-a', '--logo-b', '--nav-active-a', '--nav-active-b', '--hero-a', '--hero-b', '--hero-c'];

function applyTheme() {
  const theme = state.theme || { mode: 'platform', unified: 'netease', custom: { brand: '#e0352b', accent: '#4f6ef7' } };
  const root = document.documentElement;
  const effective = theme.mode === 'custom' ? 'custom' : theme.mode === 'unified' ? theme.unified : (state.activePlatform || 'netease');
  root.dataset.platform = effective;
  for (const k of CUSTOM_VAR_KEYS) root.style.removeProperty(k);
  if (theme.mode === 'custom') {
    const brand = theme.custom.brand;
    const accent = theme.custom.accent;
    const set = (k, v) => root.style.setProperty(k, v);
    set('--brand', brand);
    set('--brand-dark', mixHex(brand, -0.2));
    set('--brand-soft', mixHex(brand, 0.88));
    set('--accent', accent);
    set('--brand-rgb', rgbTuple(brand));
    set('--glow-a', mixHex(brand, 0.86));
    set('--glow-b', mixHex(accent, 0.88));
    set('--side-bg', mixHex(brand, -0.86));
    set('--logo-a', mixHex(brand, 0.18));
    set('--logo-b', mixHex(brand, -0.16));
    set('--nav-active-a', `rgba(${rgbTuple(brand)}, 0.98)`);
    set('--nav-active-b', `rgba(${rgbTuple(mixHex(brand, -0.2))}, 0.98)`);
    set('--hero-a', mixHex(brand, -0.84));
    set('--hero-b', mixHex(brand, -0.74));
    set('--hero-c', mixHex(brand, -0.58));
  }
  renderPlatformChip();
}

function renderPlatformChip() {
  const nameEl = $('#pc-name');
  const dot = $('#pc-dot');
  if (!nameEl) return;
  const p = findPlatform(state.activePlatform);
  const theme = state.theme || {};
  if (theme.mode === 'custom') {
    nameEl.textContent = (p ? p.name : '音乐平台') + ' · 自定义配色';
    dot.style.background = theme.custom.brand;
  } else {
    nameEl.textContent = p ? p.name : '音乐平台';
    dot.style.background = p ? p.color : 'var(--brand)';
  }
}

async function loadPlatforms() {
  const data = await call('platforms:list');
  state.activePlatform = data.active;
  state.platforms = data.platforms;
  state.theme = data.theme;
  applyTheme();
  renderPlatforms();
  renderThemeControls();
  return data;
}

async function platformsEnsureInit() {
  if (state.platforms && state.platforms.length) {
    applyTheme();
    renderPlatforms();
    renderThemeControls();
    return;
  }
  try { await loadPlatforms(); } catch (e) { console.warn('platforms:list failed', e); }
}

async function activatePlatform(id) {
  const p = findPlatform(id);
  try {
    const data = await call('platform:setActive', { platform: id });
    state.activePlatform = data.active;
    state.platforms = data.platforms;
    state.theme = data.theme;
    applyTheme();
    renderPlatforms();
    renderThemeControls();
    toast(`已切换到「${p ? p.name : id}」`, 'ok');
    if (p && p.notice) toast(p.notice, '');
  } catch (e) { toast(e.message, 'err'); }
}

function showReservedPlatformModal(p) {
  openModalHtml({
    title: `${p.name} · 登录接口已预留`,
    html: `<p class="update-lead">${esc(p.note)}</p>
      <p class="muted small" style="line-height:1.8;margin:0">已为它准备好独立的内容空间、账号状态与平台配色（已可直接切换体验配色）。<br>适配器需要实现：<b>登录（扫码 / Cookie）</b>、<b>歌单与搜索</b>、<b>播放链接（含音质档位）</b>、<b>歌词</b> 四组接口，接入后会出现在「音乐库」的在线搜索与播放器中。</p>`,
    footer: true,
    okText: '知道了',
    onOk: () => { closeModalSilent(); return true; },
  });
}

function showAdapterPlatformModal(p) {
  const caps = p.capabilities || {};
  const extra = p.capabilitiesLoggedIn || {};
  const keys = [['搜索', 'search'], ['歌曲详情', 'songDetail'], ['播放链接', 'songUrl'], ['歌词', 'lyric'], ['歌单', 'playlist'], ['登录', 'login']];
  const chips = keys
    .map(([label, key]) => `<span class="wiki-chip">${caps[key] ? '✓' : (p.loggedIn && extra[key] ? '登录✓' : '—')} ${label}</span>`).join('');
  const loggedText = p.loggedIn
    ? `当前已登录：${esc((p.profile && p.profile.nickname) || '已保存登录凭证')}（凭证只保存在本机，请求仅携带到该平台官方域名）。`
    : `当前未登录：${esc(p.loginLabel || '匿名可用')}。在平台卡片点击登录即可${p.loginMode === 'qr' ? '扫码或导入 Cookie' : '导入官方 Cookie'}。`;
  openModalHtml({
    title: `${p.name} · 已接入（${p.loggedIn ? '已登录' : '匿名公开接口'}）`,
    html: `<p class="update-lead">${esc(p.note)}</p>
      ${p.notice ? `<p class="hint" style="margin:0 0 10px;line-height:1.8">${esc(p.notice)}</p>` : ''}
      <div class="wiki-chips" style="margin:10px 0 12px">${chips}</div>
      <p class="muted small" style="line-height:1.8;margin:0 0 8px">${loggedText}</p>
      <p class="muted small" style="line-height:1.8;margin:0">设为当前平台后，「音乐库」页的在线搜索会改用 ${esc(p.name)} 的接口，播放与歌词按上表能力生效；未接入或受限的部分会给出中文提示，不绕过登录、会员或付费限制。</p>`,
    footer: true,
    okText: '知道了',
    onOk: () => { closeModalSilent(); return true; },
  });
}

/* ---------------- 第三方平台登录（QQ 扫码 / 导入 Cookie / 退出登录） ---------------- */

const ADAPTER_LOGIN_HINTS = {
  qq: '使用手机 QQ 扫一扫登录，登录后即可请求 QQ 音乐播放链接；也可以粘贴 QQ 音乐官网（y.qq.com）登录后的 Cookie。登录凭证只保存在本机，Cookie 只发送到 QQ 音乐官方域名，不绕过会员或付费限制。',
  kugou: '请先在浏览器登录酷狗音乐官网（kugou.com），打开开发者工具复制请求头里的 Cookie（需包含 token 与 userid）。登录凭证只保存在本机，Cookie 只发送到酷狗官方域名；能否播放以账号 VIP / 版权权限为准。',
  kuwo: '请先在浏览器登录酷我音乐官网（kuwo.cn），复制请求头里的 Cookie（需包含 kw_token）。登录凭证只保存在本机，Cookie 只发送到酷我官方域名；歌词接口若仍受限会给出中文提示。',
  soda: '因汽水音乐平台特殊性，完整使用需登录官方账号；当前不支持扫码登录，可粘贴汽水音乐官方网页登录后的 Cookie（需包含 sessionid / sessionid_ss / sid_tt 等），仅保存在本机作为账号态。会员曲目仍只播放官方试听片段，PC / App 整曲需要官方客户端签名，本应用不绕过签名与付费限制。',
};
const ADAPTER_COOKIE_PLACEHOLDER = {
  qq: 'qm_keyst=...; qqmusic_key=...; uin=...',
  kugou: 'token=...; userid=...',
  kuwo: 'kw_token=...; csrf=...; uid=...',
  soda: 'sessionid=...; sessionid_ss=...; sid_tt=...',
};

function bindAdapterCookieSave(p) {
  const btn = $('#pl-cookie-save');
  const inp = $('#pl-cookie-input');
  const err = $('#pl-cookie-error');
  if (!btn || !inp) return;
  const showErr = (msg) => {
    if (!err) { toast(msg, 'err'); return; }
    err.textContent = msg;
    err.className = 'qr-status';
    err.style.color = '#e05252';
  };
  btn.addEventListener('click', async () => {
    const v = (inp.value || '').trim();
    if (err) { err.textContent = ''; err.style.color = ''; }
    if (!v) { showErr('请先粘贴 Cookie'); return; }
    btn.disabled = true;
    btn.textContent = '正在保存…';
    try {
      const r = await call('platform:loginCookie', { platform: p.id, cookie: v });
      inp.value = '';
      await loadPlatforms().catch(() => {});
      closeModalSilent();
      toast(`已登录「${p.name}」` + (r.profile && r.profile.nickname ? '：' + r.profile.nickname : ''), 'ok');
      if (p.notice) toast(p.notice, '');
    } catch (e) {
      showErr((e && e.message) || '保存 Cookie 失败，请检查格式后重试');
      btn.disabled = false;
      btn.textContent = '保存并登录';
    }
  });
}

async function openAdapterLoginModal(p) {
  if (!p) return;
  const isQr = p.id === 'qq' && p.loginMode === 'qr';
  const session = { stopped: false, key: '', timer: null };
  const cookieForm = `<div class="form-field" style="margin-top:12px">
      <label>${isQr ? '或导入 Cookie（需包含 qm_keyst / qqmusic_key）' : '粘贴官方网页 Cookie'}</label>
      <textarea id="pl-cookie-input" rows="3" maxlength="8192" placeholder="${esc(ADAPTER_COOKIE_PLACEHOLDER[p.id] || 'name=value; ...')}" style="width:100%;box-sizing:border-box;font-family:monospace;font-size:12px"></textarea>
      <div class="qr-status" id="pl-cookie-error" style="min-height:18px"></div>
      <button class="btn btn-primary btn-sm" id="pl-cookie-save" type="button">保存并登录</button>
    </div>`;
  const hint = ADAPTER_LOGIN_HINTS[p.id] || '';
  const html = isQr
    ? `<div class="qr-box"><img id="qr-img" alt="QQ 登录二维码"><div class="qr-status" id="qr-status">正在获取二维码…</div><div class="qr-tip">使用手机 QQ 扫一扫登录<br>登录凭证只保存在本机，不会上传到任何服务器</div></div>
       <p class="hint" style="margin:10px 0 0;line-height:1.8">${esc(hint)}</p>${cookieForm}`
    : `<p class="update-lead" style="line-height:1.8">${esc(hint)}</p>
       ${p.notice ? `<p class="hint" style="margin:0 0 8px;line-height:1.8">${esc(p.notice)}</p>` : ''}${cookieForm}`;
  openModalHtml({
    title: isQr ? `${p.name} · QQ 扫码登录` : `${p.name} · 导入 Cookie 登录`,
    html,
    footer: false,
    onCancel: () => { session.stopped = true; clearTimeout(session.timer); },
  });
  bindAdapterCookieSave(p);
  if (isQr) await loadAdapterQr(session, p);
}

async function loadAdapterQr(session, p) {
  if (session.stopped) return;
  try {
    const { key, image } = await call('platform:loginQr', { platform: p.id });
    if (session.stopped) return;
    session.key = key;
    const img = $('#qr-img');
    if (img) img.src = image;
    const st = $('#qr-status');
    if (st) { st.textContent = '请使用手机 QQ 扫码登录'; st.className = 'qr-status'; }
    clearTimeout(session.timer);
    session.timer = setTimeout(() => pollAdapterQr(session, p), 2000);
  } catch (e) {
    const st = $('#qr-status');
    if (st) st.textContent = '获取二维码失败：' + ((e && e.message) || '请稍后重试') + '（稍后自动重试，也可改用下方 Cookie 导入）';
    session.timer = setTimeout(() => loadAdapterQr(session, p), 5000);
  }
}

async function pollAdapterQr(session, p) {
  if (session.stopped) return;
  try {
    const r = await call('platform:loginQrCheck', { platform: p.id, key: session.key });
    if (session.stopped) return;
    const st = $('#qr-status');
    if (r.state === 'waiting') {
      if (st) st.textContent = r.message || '请使用手机 QQ 扫码登录';
      session.timer = setTimeout(() => pollAdapterQr(session, p), 2000);
      return;
    }
    if (r.state === 'scanned') {
      if (st) { st.textContent = r.message || '已扫码，请在手机上确认登录'; st.className = 'qr-status ok'; }
      session.timer = setTimeout(() => pollAdapterQr(session, p), 1500);
      return;
    }
    if (r.state === 'expired') {
      if (st) st.textContent = '二维码已过期，正在刷新…';
      await loadAdapterQr(session, p);
      return;
    }
    if (r.state === 'confirmed') {
      session.stopped = true;
      clearTimeout(session.timer);
      if (st) { st.textContent = '登录成功'; st.className = 'qr-status ok'; }
      await loadPlatforms().catch(() => {});
      setTimeout(() => {
        closeModalSilent();
        toast(`已登录「${p.name}」` + (r.profile && r.profile.nickname ? '：' + r.profile.nickname : ''), 'ok');
        if (p.notice) toast(p.notice, '');
      }, 600);
      return;
    }
    if (st) st.textContent = r.message || '扫码登录失败，请刷新二维码重试';
    session.timer = setTimeout(() => pollAdapterQr(session, p), 3000);
  } catch (e) {
    const st = $('#qr-status');
    if (st) st.textContent = '查询扫码状态失败：' + ((e && e.message) || '请稍后重试') + '（稍后重试）';
    session.timer = setTimeout(() => pollAdapterQr(session, p), 4000);
  }
}

async function adapterLogout(p) {
  if (!p) return;
  try {
    await call('platform:logout', { platform: p.id });
    await loadPlatforms().catch(() => {});
    toast(`已退出「${p.name}」登录`, 'ok');
  } catch (e) {
    toast((e && e.message) || '退出登录失败，请稍后重试', 'err');
  }
}
function renderPlatforms() {
  const grid = $('#platform-grid');
  if (!grid) return;
  if (!state.platforms || !state.platforms.length) { grid.innerHTML = ''; return; }
  grid.innerHTML = state.platforms.map((p) => {
    const isActive = p.id === state.activePlatform;
    // 第三方适配器平台：已接入匿名公开接口，能力有限（不能登录 / 部分平台不能播放）
    const partial = p.status === 'ready' && p.adapter && p.id !== 'netease' && p.id !== 'local';
    const statusBadge = p.status === 'reserved'
      ? '<span class="pc-badge reserved">接口预留</span>'
      : partial
        ? `<span class="pc-badge ready">${p.loggedIn ? '已接入 · 已登录' : '已接入 · 匿名能力'}</span>`
        : `<span class="pc-badge ready">${p.loginMode === 'none' ? '免登录' : (p.loggedIn ? '已登录' : '未登录')}</span>`;
    let account = '未登录';
    if (p.id === 'local') account = p.profile ? p.profile.nickname : '本机曲库';
    else if (p.loggedIn && p.profile) account = p.profile.nickname || ('UID ' + (p.profile.uid || ''));
    else if (p.loggedIn) account = '已登录';
    else if (p.status === 'reserved') account = '等待接入登录接口';
    else if (partial) account = '匿名可用 · 未登录';
    const btn = [];
    if (!isActive) btn.push(`<button class="btn btn-sm ${p.status === 'ready' ? 'btn-primary' : ''}" data-platform-act="activate" data-platform="${esc(p.id)}" type="button">设为当前</button>`);
    else btn.push('<span class="muted small" style="align-self:center">当前平台</span>');
    if (p.id === 'netease') {
      if (p.loggedIn) btn.push('<button class="btn btn-sm" data-platform-act="logout" data-platform="netease" type="button">退出登录</button>');
      else btn.push('<button class="btn btn-sm" data-platform-act="login" data-platform="netease" type="button">扫码登录</button>');
    } else if (p.id === 'local') {
      btn.push('<button class="btn btn-sm" data-goto="library" type="button">管理本地曲库</button>');
    } else if (p.status === 'reserved') {
      btn.push(`<button class="btn btn-sm" data-platform-act="reserved" data-platform="${esc(p.id)}" type="button">查看预留接口</button>`);
    } else if (partial) {
      if (p.loggedIn) btn.push(`<button class="btn btn-sm" data-platform-act="adapter-logout" data-platform="${esc(p.id)}" type="button">退出登录</button>`);
      else btn.push(`<button class="btn btn-sm" data-platform-act="adapter-login" data-platform="${esc(p.id)}" type="button">${p.loginMode === 'qr' ? '扫码登录' : '导入 Cookie 登录'}</button>`);
      btn.push(`<button class="btn btn-sm" data-platform-act="adapter" data-platform="${esc(p.id)}" type="button">查看已接入能力</button>`);
    }
    return `<div class="platform-card ${isActive ? 'active' : ''} ${p.status === 'reserved' ? 'reserved' : ''}" data-platform-card="${esc(p.id)}">
      <div class="pc-head">
        <div class="pc-logo" style="background:linear-gradient(135deg, ${esc(p.gradient[0])}, ${esc(p.gradient[1])})">${esc(p.letter)}</div>
        <div class="pc-title">
          <div class="pc-name">${esc(p.name)} ${statusBadge} ${isActive ? '<span class="pc-badge active">当前</span>' : ''}</div>
          <div class="pc-account" title="${esc(account)}">${esc(account)}</div>
        </div>
      </div>
      <p class="pc-note">${esc(p.note)}</p>
      <div class="pc-features">${(p.features || []).map((f) => `<span>${esc(f)}</span>`).join('')}</div>
      <div class="pc-foot">${btn.join('')}</div>
    </div>`;
  }).join('');
  updateLibSearchNotice();
}

function renderThemeControls() {
  const theme = state.theme;
  if (!theme) return;
  $$('.theme-mode').forEach((b) => b.classList.toggle('active', b.dataset.themeMode === theme.mode));
  const uni = $('#theme-unified');
  const cus = $('#theme-custom');
  if (uni) uni.classList.toggle('hidden', theme.mode !== 'unified');
  if (cus) cus.classList.toggle('hidden', theme.mode !== 'custom');
  const sw = $('#theme-swatches');
  if (sw) {
    sw.innerHTML = (state.platforms || [])
      .filter((p) => p.status === 'ready' || p.id === theme.unified)
      .map((p) => `<button class="swatch ${theme.unified === p.id ? 'active' : ''}" data-unified="${esc(p.id)}" type="button"><i style="background:${esc(p.color)}"></i>${esc(p.name)}</button>`)
      .join('');
  }
  const brandEl = $('#theme-color-brand');
  const accentEl = $('#theme-color-accent');
  if (brandEl && theme.custom) brandEl.value = theme.custom.brand;
  if (accentEl && theme.custom) accentEl.value = theme.custom.accent;
  const label = $('#theme-current-label');
  if (label) {
    const p = findPlatform(state.activePlatform);
    label.textContent = theme.mode === 'custom'
      ? '当前：自定义配色'
      : theme.mode === 'unified'
        ? `当前：统一使用「${(findPlatform(theme.unified) || {}).name || '网易云音乐'}」配色`
        : `当前：跟随平台（${p ? p.name : '网易云音乐'}）`;
  }
}

async function saveTheme(patch) {
  const cur = state.theme || { mode: 'platform', unified: 'netease', custom: { brand: '#e0352b', accent: '#4f6ef7' } };
  const next = { ...cur, ...patch };
  if (patch.custom) next.custom = { ...cur.custom, ...patch.custom };
  try {
    state.theme = await call('theme:set', next);
    applyTheme();
    renderThemeControls();
  } catch (e) { toast(e.message, 'err'); }
}

/* ---- 本地曲库 ---- */
function renderLocalFolders() {
  const box = $('#local-folders');
  if (!box) return;
  const folders = state.local.folders || [];
  if (!folders.length) { box.innerHTML = '<span class="folder-empty">还没有添加文件夹</span>'; return; }
  box.innerHTML = folders.map((f, i) => {
    const name = String(f).split(/[\\/]/).filter(Boolean).pop() || f;
    return `<span class="folder-chip" title="${esc(f)}"><span class="fc-name">${esc(name)}</span><button type="button" data-remove-folder="${i}" title="移除文件夹">✕</button></span>`;
  }).join('');
}

function renderLocalLibrary() {
  const listEl = $('#local-list');
  if (!listEl) return;
  const all = state.local.tracks || [];
  const q = (state.local.query || '').trim().toLowerCase();
  const list = all.filter((t) => !q || `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q));
  state.local.filtered = list;
  const countEl = $('#local-count');
  if (countEl) countEl.textContent = `${all.length} 首`;
  const hint = $('#local-hint');
  if (hint) hint.textContent = q ? `筛选出 ${list.length} 首` : (all.length ? '点击歌曲即可播放' : '');
  renderLocalFolders();
  if (!all.length) {
    listEl.innerHTML = '<p class="api-empty">还没有本地歌曲：点「添加文件夹」选择音乐目录，然后会自动扫描；也可以点「重新扫描」。</p>';
    return;
  }
  if (!list.length) { listEl.innerHTML = '<p class="api-empty">没有匹配的本地歌曲。</p>'; return; }
  const cur = state.player.current;
  listEl.innerHTML = list.slice(0, 400).map((t, i) => {
    const playing = cur && cur.platform === 'local' && cur.trackId === t.id;
    return `<div class="lib-row ${playing ? 'playing' : ''}" data-local-id="${esc(t.id)}">
      <span class="lr-idx">${i + 1}</span>
      <div class="lr-main" data-local-play="${esc(t.id)}" title="点击播放"><div class="lr-title">${esc(t.title || '未知歌曲')}</div><div class="lr-sub">${esc(t.artist || '未知歌手')}${t.hasLyrics ? ' · 有歌词' : ''}</div></div>
      <span class="lr-album" title="${esc(t.album || '')}">${esc(t.album || '—')}</span>
      <span class="lr-dur">${t.durationMs ? fmtDur(t.durationMs) : '--:--'}</span>
      <span class="lr-ext" title="${t.encrypted ? '平台加密文件，播放时由内置解码器实时解密' : ''}">${esc(t.encrypted ? `${String(t.ext || t.encrypted).toUpperCase()}→${String(t.format || '音频').toUpperCase()}` : (t.ext || ''))}</span>
      <span class="lr-actions"><button class="btn btn-sm" data-local-play="${esc(t.id)}" type="button">播放</button><button class="btn btn-sm" data-local-show="${esc(t.id)}" type="button" title="在资源管理器中显示">定位</button></span>
    </div>`;
  }).join('') + (list.length > 400 ? '<p class="muted small" style="padding:8px 10px">仅显示前 400 首，可用搜索缩小范围。</p>' : '');
}

async function loadLocalLibrary() {
  try {
    const lib = await call('local:library');
    state.local.folders = lib.folders || [];
    state.local.tracks = lib.tracks || [];
  } catch (e) { console.warn('local:library failed', e); }
  renderLocalLibrary();
}

async function addLocalFolderFlow() {
  try {
    const r = await call('local:pickFolders');
    if (!r.folders || !r.folders.length) return;
    for (const folder of r.folders) await call('local:addFolder', { folder });
    const lib = await call('local:library');
    state.local.folders = lib.folders || [];
    renderLocalFolders();
    await scanLocalLibrary();
  } catch (e) { toast(e.message, 'err'); }
}

async function scanLocalLibrary() {
  if (state.local.scanning) return;
  if (!state.local.folders.length) { toast('请先添加本地音乐文件夹', 'err'); return; }
  state.local.scanning = true;
  const bar = $('#local-progress');
  const txt = $('#local-progress-text');
  const fill = $('#local-progress-bar .progress-bar');
  if (bar) bar.classList.remove('hidden');
  if (txt) txt.textContent = '正在扫描本地音乐…';
  if (fill) fill.style.width = '0%';
  const btn = $('#local-scan');
  setBusy(btn, true, '扫描中…');
  try {
    const out = await call('local:scan');
    state.local.folders = out.folders || [];
    state.local.tracks = out.tracks || [];
    renderLocalLibrary();
    toast(`扫描完成：共 ${state.local.tracks.length} 首本地歌曲`, 'ok');
  } catch (e) {
    toast(e.message || '扫描失败', 'err');
  } finally {
    state.local.scanning = false;
    setBusy(btn, false);
    if (bar) bar.classList.add('hidden');
  }
}

/* ---- 在线搜索 ---- */
function renderLibSearch() {
  updateLibSearchNotice();
  const el = $('#lib-search-list');
  if (!el) return;
  const list = state.libSearch.tracks || [];
  if (state.libSearch.loading) { el.innerHTML = '<p class="api-empty">正在搜索…</p>'; return; }
  if (!list.length) {
    el.innerHTML = `<p class="api-empty">${state.libSearch.searched ? '没有找到相关歌曲，换个关键词试试。' : '输入关键词搜索在线歌曲，点击任意一首即可试听。'}</p>`;
    return;
  }
  const cur = state.player.current;
  const listPlatform = state.libSearch.platform || 'netease';
  el.innerHTML = list.map((t, i) => {
    const tp = t.platform || listPlatform;
    const playing = cur && cur.platform === tp && String(cur.trackId) === String(t.id);
    const srcTag = tp === 'netease' ? '' : `<span class="lr-src" title="来源平台">${esc(platformName(tp))}</span>`;
    return `<div class="lib-row ${playing ? 'playing' : ''}">
      <span class="lr-idx">${i + 1}</span>
      <div class="lr-main" data-online-play="${i}" title="点击播放"><div class="lr-title">${esc(t.name || '')}${srcTag}</div><div class="lr-sub">${esc((t.artists || []).join(' / ') || '未知歌手')}</div></div>
      <span class="lr-album" title="${esc(t.album || '')}">${esc(t.album || '—')}</span>
      <span class="lr-dur">${t.durationMs ? fmtDur(t.durationMs) : '--:--'}</span>
      <span class="lr-ext"></span>
      <span class="lr-actions"><button class="btn btn-sm" data-online-play="${i}" type="button">播放</button></span>
    </div>`;
  }).join('');
}

async function searchOnlineSongs() {
  const input = $('#lib-search-input');
  const kw = ((input && input.value) || '').trim();
  if (!kw) { toast('请输入搜索关键词', 'err'); return; }
  const plat = activeOnlinePlatform();
  state.libSearch.loading = true;
  state.libSearch.searched = true;
  state.libSearch.query = kw;
  state.libSearch.platform = plat;
  renderLibSearch();
  const btn = $('#lib-search-btn');
  setBusy(btn, true, '搜索中…');
  try {
    if (plat === 'netease') {
      const r = await call('api:search', { keywords: kw, limit: 30 });
      state.libSearch.tracks = (r.tracks || []).map((t) => ({ ...t, platform: 'netease' }));
    } else {
      const r = await call('platform:search', { platform: plat, keywords: kw, limit: 30 });
      state.libSearch.tracks = (r.tracks || []).map((t) => ({ ...t, platform: plat }));
      if (plat === 'soda') toast('汽水音乐：支持搜索、歌曲详情、歌词与免费曲目试听；会员曲目仅官方试听片段，完整使用需登录官方账号（可导入官方 Cookie，不绕过签名/付费限制）', '');
    }
  } catch (e) {
    state.libSearch.tracks = [];
    toast(e.message || '搜索失败', 'err');
  } finally {
    state.libSearch.loading = false;
    setBusy(btn, false);
    renderLibSearch();
  }
}

/* ---- 统一播放器（本地 + 在线） ---- */
function trackToQueueItem(t, platform) {
  if (platform === 'local') {
    return {
      platform: 'local', trackId: t.id, title: t.title || '未知歌曲', artist: t.artist || '未知歌手', album: t.album || '',
      durationMs: t.durationMs || 0, coverUrl: t.coverExt ? 'studio-local://cover/' + t.id : '', fee: 0,
      encrypted: t.encrypted || '', format: t.format || t.ext || '',
    };
  }
  const plat = platform || t.platform || 'netease';
  return {
    platform: plat, trackId: String(t.id), title: t.name || '', artist: (t.artists || []).join(' / ') || '未知歌手',
    album: t.album || '', durationMs: t.durationMs || 0, coverUrl: t.coverUrl || '', fee: Number(t.fee) || 0,
  };
}

function updateQualityOptions() {
  const sel = $('#pb-quality');
  if (!sel) return;
  const cur = state.player.current;
  const all = state.player.qualities || { netease: [{ id: 'standard', label: '标准音质' }], local: [{ id: 'source', label: '本地源文件' }] };
  if (cur && cur.platform === 'local') {
    const label = cur.encrypted ? `${String(cur.encrypted).toUpperCase()} 解码 · ${String(cur.format || '音频').toUpperCase()}` : '本地源文件';
    sel.innerHTML = `<option value="source">${esc(label)}</option>`;
    sel.value = 'source';
    sel.disabled = true;
    return;
  }
  if (cur && cur.platform !== 'netease') {
    // 第三方适配器平台：目前只有标准码流可选
    sel.innerHTML = `<option value="standard">${esc(platformName(cur.platform))} · 标准音质</option>`;
    sel.value = 'standard';
    sel.disabled = true;
    return;
  }
  sel.disabled = false;
  sel.innerHTML = (all.netease || []).map((q) => `<option value="${esc(q.id)}">${esc(q.label)}</option>`).join('');
  sel.value = state.player.quality || 'standard';
}

function updatePlayerBar() {
  const bar = $('#player-bar');
  if (!bar) return;
  const cur = state.player.current;
  if (!cur) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  $('#pb-title').textContent = cur.title || '—';
  $('#pb-artist').textContent = (cur.artist || '—') + (cur.album ? ' · ' + cur.album : '');
  $('#pb-toggle').textContent = state.player.playing ? '⏸' : '▶';
  const durMs = state.player.duration || cur.durationMs || 0;
  $('#pb-dur').textContent = durMs ? fmtDur(durMs) : '--:--';
  $('#pb-cur').textContent = fmtDur(state.player.currentTimeMs || 0);
  const pct = durMs ? Math.min(100, ((state.player.currentTimeMs || 0) / durMs) * 100) : 0;
  $('#pb-bar').style.width = pct + '%';
  const cover = $('#pb-cover');
  if (cur.coverUrl) { cover.style.backgroundImage = `url("${cur.coverUrl}")`; cover.textContent = ''; }
  else { cover.style.backgroundImage = ''; cover.textContent = '♪'; }
  const lt = $('#lyric-title');
  const la = $('#lyric-artist');
  const lc = $('#lyric-cover');
  if (lt) lt.textContent = cur.title || '—';
  if (la) la.textContent = (cur.artist || '—') + (cur.album ? ' · ' + cur.album : '');
  if (lc) {
    if (cur.coverUrl) { lc.style.backgroundImage = `url("${cur.coverUrl}")`; lc.textContent = ''; }
    else { lc.style.backgroundImage = ''; lc.textContent = '♪'; }
  }
  updateQualityOptions();
  $$('.lib-row.playing').forEach((el) => el.classList.remove('playing'));
  if (cur.platform === 'local') {
    const row = document.querySelector(`.lib-row[data-local-id="${CSS.escape(cur.trackId)}"]`);
    if (row) row.classList.add('playing');
  } else {
    const idx = (state.libSearch.tracks || []).findIndex((t) => String(t.id) === String(cur.trackId));
    if (idx >= 0) {
      const rows = $$('#lib-search-list .lib-row');
      if (rows[idx]) rows[idx].classList.add('playing');
    }
  }
}

function resetLyricPanel(text) {
  const empty = $('#lyric-empty');
  const lines = $('#lyric-lines');
  const src = $('#lyric-source');
  if (lines) lines.innerHTML = '';
  if (empty) { empty.classList.remove('hidden'); empty.textContent = text || '播放歌曲后这里会显示同步歌词；本地歌曲会读取与音频同名的 .lrc 文件。'; }
  if (src) src.textContent = '';
}

function renderLyricLines(ly) {
  const empty = $('#lyric-empty');
  const box = $('#lyric-lines');
  const src = $('#lyric-source');
  if (!box) return;
  const lines = (ly && ly.lines) || [];
  if (!lines.length) {
    resetLyricPanel(ly && ly.raw ? '这首歌的歌词不是逐行时间轴格式，暂无法同步显示。' : '这首歌暂时没有歌词。');
    return;
  }
  if (empty) empty.classList.add('hidden');
  const trans = (ly && ly.translatedLines) || [];
  const findTrans = (t) => {
    let best = '';
    let diff = 500;
    for (const tr of trans) {
      const d = Math.abs(tr.time - t);
      if (d <= diff) { diff = d; best = tr.text; }
    }
    return best;
  };
  box.innerHTML = lines.map((l, i) => {
    const sub = findTrans(l.time);
    return `<div class="lyric-line" data-line="${i}" data-time="${l.time}"><span class="ll-main">${esc(l.text)}</span>${sub ? `<span class="ll-sub">${esc(sub)}</span>` : ''}</div>`;
  }).join('');
  state.player.lyricIndex = -1;
  if (src) src.textContent = { netease: '网易云歌词', qq: 'QQ 音乐歌词', kugou: '酷狗歌词', kuwo: '酷我歌词', soda: '汽水音乐歌词', lrc: '本地 .lrc' }[ly.source] || '';
  updateLyricHighlight(state.player.currentTimeMs || 0);
}

function updateLyricHighlight(curMs) {
  const ly = state.player.lyric;
  const box = $('#lyric-lines');
  if (!ly || !ly.lines || !ly.lines.length || !box) return;
  const lines = ly.lines;
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time <= curMs + 150) idx = i;
    else break;
  }
  if (idx === state.player.lyricIndex) return;
  state.player.lyricIndex = idx;
  $$('.lyric-line', box).forEach((el) => el.classList.toggle('active', Number(el.dataset.line) === idx));
  const active = box.querySelector(`.lyric-line[data-line="${idx}"]`);
  const scroll = $('#lyric-scroll');
  if (active && scroll) {
    const top = active.offsetTop - scroll.clientHeight / 2 + active.clientHeight / 2;
    scroll.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }
}

async function loadPlayerLyric(track, token) {
  state.player.lyric = null;
  resetLyricPanel('正在加载歌词…');
  try {
    const ly = await call('player:lyric', { platform: track.platform, trackId: track.trackId });
    if (token !== state.player.token) return;
    state.player.lyric = ly;
    renderLyricLines(ly);
  } catch (e) {
    if (token === state.player.token) resetLyricPanel(track.platform === 'local' ? '本地歌曲未找到同名 .lrc 歌词文件。' : '歌词加载失败。');
  }
}

async function loadPlayerSource(track, { autoplay = true, keepTime = 0, keepPlaying = false } = {}) {
  const audio = $('#lib-audio');
  if (!audio) return;
  const token = ++state.player.token;
  try {
    const quality = track.platform === 'local' ? 'source' : (state.player.quality || 'standard');
    const r = await call('player:url', { platform: track.platform, trackId: track.trackId, quality });
    if (token !== state.player.token) return;
    state.player.sourceUrl = r.url;
    state.player.qualityLabel = r.qualityLabel || '';
    audio.src = r.url;
    audio.load();
    audio.volume = Math.max(0, Math.min(1, Number(($('#pb-volume') || {}).value || 100) / 100));
    if (keepTime > 0) { try { audio.currentTime = keepTime / 1000; } catch { /* 元数据未就绪 */ } }
    if (autoplay || keepPlaying) await audio.play().catch(() => {});
    if (r.trial) toast(r.trialMessage || (track.platform === 'soda' ? sodaNoticeText() : '当前账号只能试听片段（VIP 曲目）'), '');
  } catch (e) {
    if (token !== state.player.token) return;
    toast(e.message || '获取播放链接失败', 'err');
    throw e;
  }
}

async function playTrack(track, queue, index) {
  const q = Array.isArray(queue) && queue.length ? queue : [track];
  let idx = typeof index === 'number' && index >= 0 ? index : q.findIndex((x) => x.platform === track.platform && String(x.trackId) === String(track.trackId));
  if (idx < 0) idx = 0;
  state.player.queue = q;
  state.player.index = idx;
  state.player.current = q[idx];
  state.detail.detailEngine = 'player';
  state.player.currentTimeMs = 0;
  state.player.duration = state.player.current.durationMs || 0;
  state.player.lyric = null;
  updatePlayerBar();
  try {
    await loadPlayerSource(state.player.current, { autoplay: true });
    loadPlayerLyric(state.player.current, state.player.token);
  } catch (e) { /* 已 toast */ }
  if (state.detail.open) refreshDetailAll();
}

async function playerNext() {
  const q = state.player.queue || [];
  if (!q.length) return;
  const idx = (state.player.index + 1) % q.length;
  await playTrack(q[idx], q, idx);
}

async function playerPrev() {
  const q = state.player.queue || [];
  if (!q.length) return;
  const idx = (state.player.index - 1 + q.length) % q.length;
  await playTrack(q[idx], q, idx);
}

async function playerToggle() {
  const audio = $('#lib-audio');
  if (!audio || !state.player.current) return;
  if (audio.paused) { try { await audio.play(); } catch (e) { toast('播放失败：' + (e.message || e), 'err'); } }
  else audio.pause();
}

async function onQualityChange() {
  const sel = $('#pb-quality');
  const cur = state.player.current;
  if (!sel || !cur || cur.platform === 'local' || cur.platform !== 'netease') return;
  state.player.quality = sel.value;
  try { localStorage.setItem('studio.player.quality', sel.value); } catch { /* 忽略 */ }
  const audio = $('#lib-audio');
  const keepTime = (audio.currentTime || 0) * 1000;
  const wasPlaying = !audio.paused;
  const opt = sel.selectedOptions[0];
  try {
    await loadPlayerSource(cur, { autoplay: wasPlaying, keepTime, keepPlaying: wasPlaying });
    toast(`音质已切换为「${opt ? opt.textContent : sel.value}」`);
  } catch { /* 已提示 */ }
}

function bindPlayerEvents() {
  const audio = $('#lib-audio');
  if (!audio) return;
  audio.addEventListener('timeupdate', () => {
    state.player.currentTimeMs = (audio.currentTime || 0) * 1000;
    updatePlayerBar();
    updateLyricHighlight(state.player.currentTimeMs);
    syncDetailRuntime();
  });
  audio.addEventListener('loadedmetadata', () => {
    state.player.duration = Number.isFinite(audio.duration) ? audio.duration * 1000 : state.player.duration;
    updatePlayerBar();
  });
  audio.addEventListener('play', () => { state.player.playing = true; updatePlayerBar(); syncDetailRuntime(); });
  audio.addEventListener('pause', () => { state.player.playing = false; updatePlayerBar(); syncDetailRuntime(); });
  audio.addEventListener('ended', () => { state.player.playing = false; updatePlayerBar(); playerNext(); });
  audio.addEventListener('error', () => { if (state.player.current && audio.src) toast('播放失败：' + (state.player.current.title || ''), 'err'); });
  $('#pb-toggle').addEventListener('click', playerToggle);
  $('#pb-prev').addEventListener('click', () => { playerPrev(); });
  $('#pb-next').addEventListener('click', () => { playerNext(); });
  $('#pb-quality').addEventListener('change', onQualityChange);
  $('#pb-volume').addEventListener('input', (e) => { audio.volume = Math.max(0, Math.min(1, Number(e.target.value) / 100)); });
  $('#pb-progress').addEventListener('click', (e) => {
    if (!state.player.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    if (Number.isFinite(audio.duration) && audio.duration > 0) audio.currentTime = audio.duration * ratio;
  });
  $('#pb-lyric-toggle').addEventListener('click', () => {
    const nav = document.querySelector('.nav-item[data-tab="library"]');
    if (nav) nav.click();
    const card = $('#lyric-card');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  const box = $('#lyric-lines');
  if (box) {
    box.addEventListener('click', (e) => {
      const line = e.target.closest('.lyric-line');
      if (!line || !state.player.current) return;
      const t = Number(line.dataset.time) || 0;
      try { audio.currentTime = t / 1000; if (audio.paused) audio.play().catch(() => {}); } catch { /* 忽略 */ }
    });
  }
}

async function libraryEnsureInit() {
  try {
    const quals = await call('player:qualities');
    state.player.qualities = quals;
  } catch { /* 使用默认音质列表 */ }
  try { state.player.quality = localStorage.getItem('studio.player.quality') || 'standard'; } catch { state.player.quality = 'standard'; }
  if (!state.local.loaded) {
    state.local.loaded = true;
    await loadLocalLibrary();
  }
  updateQualityOptions();
  updatePlayerBar();
}

/* ================= 歌曲详情 / 完整播放器覆盖层 ================= */
function detailCurrent() {
  if (state.detail.engine === 'daily') {
    const t = dailyTrackById(state.daily.currentId);
    if (!t) return null;
    return {
      platform: 'netease',
      trackId: String(t.id),
      title: t.name || '',
      artist: (t.artists || []).join(' / ') || '未知歌手',
      album: t.album || '',
      durationMs: t.durationMs || 0,
      coverUrl: t.coverUrl || '',
    };
  }
  return state.player.current ? { ...state.player.current } : null;
}

function detailAudio() {
  return state.detail.engine === 'daily' ? $('#daily-audio') : $('#lib-audio');
}

function detailPlatformLabel(platform) {
  if (platform === 'netease') return '网易云音乐';
  if (platform === 'local') return '本地音乐';
  const p = findPlatform(platform);
  return p ? p.name : '未接入平台';
}

function openDetail() {
  state.detail.engine = state.detail.detailEngine || 'player';
  const cur = detailCurrent();
  if (!cur) { toast('还没有正在播放的歌曲'); return; }
  $('#detail-overlay').classList.remove('hidden');
  state.detail.open = true;
  $('#dv-more-menu').classList.add('hidden');
  const pbVol = $('#pb-volume');
  if (pbVol) $('#dv-volume').value = pbVol.value;
  refreshDetailAll();
}

function closeDetail() {
  state.detail.open = false;
  $('#detail-overlay').classList.add('hidden');
  $('#dv-more-menu').classList.add('hidden');
}

function refreshDetailAll() {
  const cur = detailCurrent();
  if (!cur) return;
  renderDetailMeta(cur);
  refreshDetailProgress();
  updateDetailQuality();
  syncDetailRuntime();
  loadDetailDetail(cur);
  loadDetailLyric(cur);
  loadDetailWiki(cur);
  loadDetailSimilar(cur);
}

function renderDetailMeta(cur) {
  $('#dv-title').textContent = cur.title || '—';
  const meta = [cur.artist, cur.album].filter(Boolean).join(' · ');
  $('#dv-meta').textContent = meta || '—';
  $('#dv-src').textContent = detailPlatformLabel(cur.platform);
  const vinyl = $('#dv-vinyl');
  if (cur.coverUrl) { vinyl.style.backgroundImage = `url("${cur.coverUrl}")`; vinyl.textContent = ''; }
  else { vinyl.style.backgroundImage = ''; vinyl.textContent = '♪'; }
  const year = state.detail.detail && state.detail.detail.year;
  $('#dv-year').textContent = year ? `${year} 年` : '';
}

async function loadDetailDetail(cur) {
  const token = ++state.detail.sourceToken;
  try {
    const d = await call('player:detail', { platform: cur.platform, trackId: cur.trackId });
    if (token !== state.detail.sourceToken) return;
    state.detail.detail = d;
    if (d.year) $('#dv-year').textContent = `${d.year} 年`;
    renderDetailDetail(cur, d);
  } catch (e) {
    if (token !== state.detail.sourceToken) return;
    state.detail.detail = {
      platform: cur.platform, id: cur.trackId, name: cur.title, artists: [cur.artist], album: cur.album,
      durationMs: cur.durationMs, likedCount: null, commentCount: null, liked: null,
      loggedIn: state.loggedIn, error: (e && e.message) || '详情加载失败',
    };
    renderDetailDetail(cur, state.detail.detail);
  }
}

function renderDetailDetail(cur, d) {
  if (!d) return;
  const likeBtn = $('#dv-like');
  const liked = d.liked === true;
  likeBtn.classList.toggle('is-liked', liked);
  likeBtn.querySelector('.dv-heart').textContent = liked ? '♥' : '♡';
  $('#dv-like-count').textContent = d.likedCountDesc || formatCount(d.likedCount);
  likeBtn.title = d.platform === 'local' ? '本地曲目不支持红心' : (state.loggedIn ? '喜欢 / 取消喜欢' : '登录后可查看红心状态');
  $('#dv-comment-count').textContent = formatCount(d.commentCount);
  $('[data-dv-action="open-web"]').hidden = d.platform !== 'netease';
  $('[data-dv-action="show-file"]').hidden = d.platform !== 'local';
}

function renderDetailLike() {
  const d = state.detail.detail;
  if (!d) return;
  renderDetailDetail(detailCurrent() || {}, d);
}

async function loadDetailLyric(cur) {
  const token = state.detail.sourceToken;
  try {
    const ly = await call('player:lyric', { platform: cur.platform, trackId: cur.trackId });
    if (token !== state.detail.sourceToken) return;
    state.detail.lyric = ly;
    renderDetailLyric(ly);
  } catch {
    if (token !== state.detail.sourceToken) return;
    state.detail.lyric = null;
    renderDetailLyric(null);
  }
}

function renderDetailLyric(ly) {
  const box = $('#dv-lyric');
  const lines = (ly && ly.lines) || [];
  if (!lines.length) {
    box.innerHTML = `<p class="api-empty">${ly && ly.raw ? '这首歌的歌词不是逐行时间轴格式，暂无法同步显示。' : '暂无歌词'}</p>`;
    return;
  }
  const trans = (ly && ly.translatedLines) || [];
  const findTrans = (t) => {
    let best = '';
    let diff = 500;
    for (const tr of trans) {
      const dd = Math.abs(tr.time - t);
      if (dd <= diff) { diff = dd; best = tr.text; }
    }
    return best;
  };
  box.innerHTML = lines.map((l, i) => {
    const sub = findTrans(l.time);
    return `<div class="dv-lyric-line" data-line="${i}" data-time="${l.time}"><span class="ll-main">${esc(l.text)}</span>${sub ? `<span class="ll-sub">${esc(sub)}</span>` : ''}</div>`;
  }).join('');
  const initMs = state.detail.engine === 'daily' ? (state.daily.session.listenedMs || 0) : (state.player.currentTimeMs || 0);
  updateDetailLyricHighlight(initMs);
}

function updateDetailLyricHighlight(curMs) {
  const ly = state.detail.lyric;
  const box = $('#dv-lyric');
  if (!ly || !ly.lines || !ly.lines.length || !box) return;
  const lines = ly.lines;
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time <= curMs + 150) idx = i;
    else break;
  }
  $$('.dv-lyric-line', box).forEach((el) => el.classList.toggle('active', Number(el.dataset.line) === idx));
  const active = box.querySelector(`.dv-lyric-line[data-line="${idx}"]`);
  if (active) box.scrollTo({ top: Math.max(0, active.offsetTop - box.clientHeight / 2 + active.clientHeight / 2), behavior: 'smooth' });
}

async function loadDetailWiki(cur) {
  const token = state.detail.sourceToken;
  if (cur.platform !== 'netease') { state.detail.wiki = { unsupported: true }; renderDetailWiki(); return; }
  try {
    const r = await call('player:wiki', { platform: 'netease', trackId: cur.trackId });
    if (token !== state.detail.sourceToken) return;
    state.detail.wiki = r;
  } catch (e) {
    if (token !== state.detail.sourceToken) return;
    state.detail.wiki = { error: (e && e.message) || '加载失败' };
  }
  renderDetailWiki();
}

function renderDetailWiki() {
  const box = $('#dv-wiki');
  const w = state.detail.wiki;
  if (!w) { box.innerHTML = '<p class="api-empty">暂无百科信息</p>'; return; }
  if (w.unsupported) { box.innerHTML = '<p class="api-empty">该平台暂无百科信息</p>'; return; }
  if (w.error) { box.innerHTML = `<p class="api-empty">百科加载失败：${esc(w.error)}</p>`; return; }
  const m = w.meta || {};
  const chips = [...(m.genres || []), ...(m.tags || []), ...(m.languages || [])];
  if (m.bpm) chips.push('BPM ' + m.bpm);
  if (m.year) chips.push(String(m.year) + ' 年');
  if (!chips.length) { box.innerHTML = '<p class="api-empty">暂无百科信息</p>'; return; }
  box.innerHTML = `<div class="wiki-chips">${chips.map((c) => `<span class="wiki-chip">${esc(c)}</span>`).join('')}</div>`;
}

async function loadDetailSimilar(cur) {
  const token = state.detail.sourceToken;
  if (cur.platform !== 'netease') {
    state.detail.similar = [];
    state.detail.similarUnsupported = true;
    state.detail.similarError = '';
    renderDetailSimilar();
    return;
  }
  state.detail.similarUnsupported = false;
  try {
    const r = await call('player:similar', { platform: 'netease', trackId: cur.trackId });
    if (token !== state.detail.sourceToken) return;
    state.detail.similar = r.tracks || [];
    state.detail.similarError = '';
  } catch (e) {
    if (token !== state.detail.sourceToken) return;
    state.detail.similar = [];
    state.detail.similarError = (e && e.message) || '加载失败';
  }
  renderDetailSimilar();
}

function renderDetailSimilar() {
  const box = $('#dv-similar');
  if (state.detail.similarUnsupported) { box.innerHTML = '<p class="api-empty">该平台暂无相似推荐</p>'; return; }
  if (state.detail.similarError) { box.innerHTML = `<p class="api-empty">相似推荐加载失败：${esc(state.detail.similarError)}</p>`; return; }
  const list = state.detail.similar;
  if (!list.length) { box.innerHTML = '<p class="api-empty">暂无相似推荐</p>'; return; }
  const cur = detailCurrent();
  box.innerHTML = list.map((t, i) => {
    const playing = cur && cur.platform === 'netease' && String(cur.trackId) === String(t.id);
    return `<div class="simi-row ${playing ? 'playing' : ''}" data-simi="${i}">
      <span class="simi-idx">${i + 1}</span>
      <div class="simi-main"><div class="simi-title">${esc(t.name || '')}</div><div class="simi-sub">${esc((t.artists || []).join(' / ') || '未知歌手')}</div></div>
      <span class="simi-album">${esc(t.album || '—')}</span>
      <span class="simi-dur">${t.durationMs ? fmtDur(t.durationMs) : '--:--'}</span>
    </div>`;
  }).join('');
}

async function playFromSimilar(track) {
  const queue = state.detail.similar.map((t) => trackToQueueItem(t, 'netease'));
  const idx = queue.findIndex((q) => String(q.trackId) === String(track.id));
  await playTrack(queue[idx] || trackToQueueItem(track, 'netease'), queue, idx >= 0 ? idx : 0);
  state.detail.engine = 'player';
  refreshDetailAll();
}

async function onDetailLike() {
  const d = state.detail.detail;
  const cur = detailCurrent();
  if (!d || !cur || state.detail.likeBusy) return;
  if (d.unsupported) { toast(d.message || '该平台红心尚未接入'); return; }
  if (cur.platform === 'local') { toast('本地曲目不支持红心'); return; }
  if (!state.loggedIn) { toast('请先扫码登录网易云账号'); return; }
  const next = !(d.liked === true);
  state.detail.likeBusy = true;
  d.liked = next;
  renderDetailLike();
  try {
    const r = await call('player:like', { platform: 'netease', trackId: cur.trackId, like: next });
    if (r && r.ok) { d.liked = r.liked; toast(next ? '已添加到我喜欢的音乐' : '已取消喜欢'); }
    else { d.liked = !next; toast((r && r.error) || '红心操作失败', 'err'); }
  } catch (e) {
    d.liked = !next;
    toast('红心操作失败：' + (e && e.message), 'err');
  }
  state.detail.likeBusy = false;
  renderDetailLike();
}

function cmtHtml(c) {
  const initial = (c.user || '?').slice(0, 1);
  return `<div class="cmt-row">
    <div class="cmt-avatar">${esc(initial)}</div>
    <div class="cmt-main"><div class="cmt-user">${esc(c.user || '匿名')}</div><div class="cmt-text">${esc(c.content || '')}</div><div class="cmt-meta">${esc(c.timeStr || '')} · 赞 ${formatCount(c.likedCount)}</div></div>
  </div>`;
}

async function onDetailComment() {
  const cur = detailCurrent();
  const d = state.detail.detail;
  if (!cur) return;
  if (d && d.unsupported) { toast(d.message || '该平台评论尚未接入'); return; }
  if (cur.platform === 'local') { toast('本地曲目没有评论'); return; }
  openModalHtml({ title: '热门评论', html: '<div id="dv-comments"><p class="api-empty">正在加载…</p></div>' });
  try {
    const r = await call('player:comments', { platform: 'netease', trackId: cur.trackId, limit: 30 });
    const list = (r.hot && r.hot.length ? r.hot : r.comments) || [];
    $('#dv-comments').innerHTML = list.length ? list.map(cmtHtml).join('') : '<p class="api-empty">暂无评论</p>';
  } catch (e) {
    $('#dv-comments').innerHTML = `<p class="api-empty">评论加载失败：${esc(e.message)}</p>`;
  }
}

function onDetailAdd() {
  const cur = detailCurrent();
  if (!cur) return;
  if (cur.platform === 'local') { toast('本地曲目可在「音乐库」中管理'); return; }
  createPlaylistFlow(cur.title, [cur.trackId]);
}

function openDetailQueue() {
  const engine = state.detail.engine;
  let rows = [];
  if (engine === 'daily') {
    rows = (state.daily.data && state.daily.data.tracks || []).map((t) => ({ key: String(t.id), title: t.name, sub: (t.artists || []).join(' / '), dur: t.durationMs }));
  } else {
    rows = state.player.queue.map((q) => ({ key: String(q.trackId), title: q.title, sub: q.artist, dur: q.durationMs }));
  }
  if (!rows.length) { toast('当前播放列表为空'); return; }
  const cur = detailCurrent();
  const html = `<div id="dv-queue">${rows.map((r, i) => {
    const playing = cur && String(cur.trackId) === r.key;
    return `<div class="queue-row ${playing ? 'playing' : ''}" data-queue="${i}"><span class="queue-title">${esc(r.title)}</span><span class="queue-sub">${esc(r.sub)}</span><span class="queue-dur">${r.dur ? fmtDur(r.dur) : '--:--'}</span></div>`;
  }).join('')}</div>`;
  openModalHtml({ title: engine === 'daily' ? '今日推荐列表' : '当前播放列表', html });
  $('#dv-queue').addEventListener('click', async (e) => {
    const row = e.target.closest('[data-queue]');
    if (!row) return;
    const i = Number(row.dataset.queue);
    if (engine === 'daily') {
      dailyPlayTrack(Number(state.daily.data.tracks[i].id));
      closeModalSilent();
    } else {
      await playTrack(state.player.queue[i], state.player.queue, i);
      closeModalSilent();
      refreshDetailAll();
    }
  });
}

function syncDetailRuntime() {
  if (!state.detail.open) return;
  const playing = state.detail.engine === 'daily' ? state.daily.playing : state.player.playing;
  $('#dv-toggle').textContent = playing ? '⏸' : '▶';
  $('#dv-vinyl').classList.toggle('spinning', Boolean(playing));
  refreshDetailProgress();
}

function refreshDetailProgress() {
  const audio = detailAudio();
  const cur = detailCurrent();
  if (!audio || !cur) return;
  const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 : Number(cur.durationMs) || 0;
  const ct = Math.max(0, (audio.currentTime || 0) * 1000);
  $('#dv-cur').textContent = fmtDur(ct);
  $('#dv-dur').textContent = fmtDur(dur);
  $('#dv-bar').style.width = dur > 0 ? Math.min(100, ct / dur * 100) + '%' : '0%';
  if (state.detail.tab === 'lyric') updateDetailLyricHighlight(ct);
}

function updateDetailQuality() {
  const sel = $('#dv-quality');
  const cur = detailCurrent();
  if (!sel) return;
  if (!cur) { sel.innerHTML = ''; sel.disabled = true; return; }
  if (state.detail.engine === 'daily') { sel.disabled = true; sel.innerHTML = '<option>每日试听</option>'; return; }
  if (cur.platform === 'local') { sel.disabled = true; sel.innerHTML = `<option>${esc(cur.format || '本地源文件')}</option>`; return; }
  if (cur.platform !== 'netease') { sel.disabled = true; sel.innerHTML = `<option>${esc(platformName(cur.platform))} · 标准音质</option>`; return; }
  const all = state.player.qualities || { netease: [] };
  sel.disabled = false;
  sel.innerHTML = (all.netease || []).map((q) => `<option value="${esc(q.id)}">${esc(q.label)}</option>`).join('');
  sel.value = state.player.quality || 'standard';
}

function onDetailMoreAction(action) {
  const cur = detailCurrent();
  if (!cur) return;
  if (action === 'copy-name') {
    copyText(`${cur.title} - ${cur.artist}`).then((ok) => toast(ok ? '已复制' : '复制失败', ok ? 'ok' : 'err'));
  } else if (action === 'copy-id') {
    copyText(String(cur.trackId)).then((ok) => toast(ok ? '已复制歌曲 ID' : '复制失败', ok ? 'ok' : 'err'));
  } else if (action === 'open-web') {
    call('shell:openExternal', { url: `https://music.163.com/song?id=${cur.trackId}` }).catch((e) => toast(e.message, 'err'));
  } else if (action === 'show-file') {
    call('local:showFile', { trackId: cur.trackId }).catch((e) => toast(e.message, 'err'));
  }
}

function setDetailTab(tab) {
  state.detail.tab = tab;
  $$('.detail-tab').forEach((b) => b.classList.toggle('active', b.dataset.dvTab === tab));
  $$('.detail-panel').forEach((p) => p.classList.toggle('hidden', p.dataset.dvPanel !== tab));
}

function bindDetailEvents() {
  $('#daily-player').addEventListener('click', (e) => {
    if (e.target.closest('button,#dp-progress,#dp-bar,select,input')) return;
    openDetail();
  });
  $('#player-bar').addEventListener('click', (e) => {
    if (e.target.closest('button,#pb-progress,#pb-bar,select,input')) return;
    openDetail();
  });
  $('#dv-close').addEventListener('click', closeDetail);
  $('#dv-toggle').addEventListener('click', () => { state.detail.engine === 'daily' ? dailyTogglePlay() : playerToggle(); });
  $('#dv-prev').addEventListener('click', () => { state.detail.engine === 'daily' ? dailyStep(-1) : playerPrev(); });
  $('#dv-next').addEventListener('click', () => { state.detail.engine === 'daily' ? dailyStep(1) : playerNext(); });
  $('#dv-like').addEventListener('click', onDetailLike);
  $('#dv-comment').addEventListener('click', onDetailComment);
  $('#dv-queue').addEventListener('click', openDetailQueue);
  $('#dv-add').addEventListener('click', onDetailAdd);
  $('#dv-lyric-btn').addEventListener('click', () => setDetailTab('lyric'));
  $('#dv-quality').addEventListener('change', () => {
    const sel = $('#dv-quality');
    const cur = detailCurrent();
    if (!cur || cur.platform === 'local' || state.detail.engine === 'daily') return;
    const pb = $('#pb-quality');
    if (pb) pb.value = sel.value;
    onQualityChange();
  });
  $('#dv-volume').addEventListener('input', (e) => {
    const v = Math.max(0, Math.min(1, Number(e.target.value) / 100));
    const lib = $('#lib-audio');
    if (lib) lib.volume = v;
    const dly = $('#daily-audio');
    if (dly) dly.volume = v;
    const pb = $('#pb-volume');
    if (pb) pb.value = e.target.value;
  });
  $('#dv-progress').addEventListener('click', (e) => {
    const audio = detailAudio();
    const cur = detailCurrent();
    if (!audio || !cur) return;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    if (!dur) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    audio.currentTime = dur * ratio;
    refreshDetailProgress();
  });
  $$('.detail-tab').forEach((b) => b.addEventListener('click', () => setDetailTab(b.dataset.dvTab)));
  $('#dv-lyric').addEventListener('click', (e) => {
    const line = e.target.closest('.dv-lyric-line');
    if (!line) return;
    const audio = detailAudio();
    if (!audio) return;
    const t = Number(line.dataset.time) || 0;
    try { audio.currentTime = t / 1000; if (audio.paused) audio.play().catch(() => {}); } catch { /* 忽略 */ }
  });
  $('#dv-similar').addEventListener('click', (e) => {
    const row = e.target.closest('[data-simi]');
    if (!row) return;
    const t = state.detail.similar[Number(row.dataset.simi)];
    if (t) playFromSimilar(t);
  });
  $('#dv-more').addEventListener('click', (e) => {
    e.stopPropagation();
    $('#dv-more-menu').classList.toggle('hidden');
  });
  $('#dv-more-menu').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dv-action]');
    if (!b) return;
    onDetailMoreAction(b.dataset.dvAction);
    $('#dv-more-menu').classList.add('hidden');
  });
  document.addEventListener('click', () => $('#dv-more-menu').classList.add('hidden'));
}

function bindPlatformAndLibraryEvents() {
  const chip = $('#platform-chip');
  if (chip) chip.addEventListener('click', () => { const nav = document.querySelector('.nav-item[data-tab="platforms"]'); if (nav) nav.click(); });
  const grid = $('#platform-grid');
  if (grid) {
    grid.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-platform-act]');
      if (btn) {
        const act = btn.dataset.platformAct;
        const id = btn.dataset.platform;
        if (act === 'activate') activatePlatform(id);
        else if (act === 'login') openLoginModal();
        else if (act === 'logout') neteaseLogout();
        else if (act === 'adapter-login') { const p = findPlatform(id); if (p) openAdapterLoginModal(p); }
        else if (act === 'adapter-logout') { const p = findPlatform(id); if (p) adapterLogout(p); }
        else if (act === 'reserved') { const p = findPlatform(id); if (p) showReservedPlatformModal(p); }
        else if (act === 'adapter') { const p = findPlatform(id); if (p) showAdapterPlatformModal(p); }
        return;
      }
      const card = e.target.closest('[data-platform-card]');
      if (card && !e.target.closest('button')) {
        const id = card.dataset.platformCard;
        if (id && id !== state.activePlatform) activatePlatform(id);
      }
    });
  }
  const modes = $('#theme-modes');
  if (modes) {
    modes.addEventListener('click', (e) => {
      const b = e.target.closest('[data-theme-mode]');
      if (b) saveTheme({ mode: b.dataset.themeMode });
    });
  }
  const sw = $('#theme-swatches');
  if (sw) {
    sw.addEventListener('click', (e) => {
      const b = e.target.closest('[data-unified]');
      if (b) saveTheme({ unified: b.dataset.unified, mode: 'unified' });
    });
  }
  const brandEl = $('#theme-color-brand');
  const accentEl = $('#theme-color-accent');
  const onColor = () => saveTheme({ mode: 'custom', custom: { brand: brandEl.value, accent: accentEl.value } });
  if (brandEl) brandEl.addEventListener('input', onColor);
  if (accentEl) accentEl.addEventListener('input', onColor);
  const reset = $('#theme-reset');
  if (reset) reset.addEventListener('click', () => saveTheme({ mode: 'custom', custom: { brand: '#e0352b', accent: '#4f6ef7' } }));

  const addBtn = $('#local-add-folder');
  if (addBtn) addBtn.addEventListener('click', addLocalFolderFlow);
  const scanBtn = $('#local-scan');
  if (scanBtn) scanBtn.addEventListener('click', scanLocalLibrary);
  const folders = $('#local-folders');
  if (folders) {
    folders.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-remove-folder]');
      if (!b) return;
      const folder = state.local.folders[Number(b.dataset.removeFolder)];
      if (!folder) return;
      try {
        const out = await call('local:removeFolder', { folder });
        state.local.folders = out.folders || [];
        state.local.tracks = out.tracks || [];
        renderLocalLibrary();
      } catch (err) { toast(err.message, 'err'); }
    });
  }
  const localSearch = $('#local-search');
  if (localSearch) localSearch.addEventListener('input', () => { state.local.query = localSearch.value; renderLocalLibrary(); });
  const localList = $('#local-list');
  if (localList) {
    localList.addEventListener('click', async (e) => {
      const showBtn = e.target.closest('[data-local-show]');
      if (showBtn) {
        try { await call('local:showFile', { trackId: showBtn.dataset.localShow }); } catch (err) { toast(err.message, 'err'); }
        return;
      }
      const playEl = e.target.closest('[data-local-play]');
      if (playEl) {
        const id = playEl.dataset.localPlay;
        const list = state.local.filtered || [];
        const idx = list.findIndex((t) => t.id === id);
        if (idx < 0) return;
        const queue = list.map((t) => trackToQueueItem(t, 'local'));
        await playTrack(queue[idx], queue, idx);
      }
    });
  }
  const searchBtn = $('#lib-search-btn');
  if (searchBtn) searchBtn.addEventListener('click', searchOnlineSongs);
  const searchInput = $('#lib-search-input');
  if (searchInput) searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') searchOnlineSongs(); });
  const searchList = $('#lib-search-list');
  if (searchList) {
    searchList.addEventListener('click', async (e) => {
      const el = e.target.closest('[data-online-play]');
      if (!el) return;
      const idx = Number(el.dataset.onlinePlay);
      const tracks = state.libSearch.tracks || [];
      if (!tracks[idx]) return;
      const listPlatform = state.libSearch.platform || 'netease';
      const queue = tracks.map((t) => trackToQueueItem(t, t.platform || listPlatform));
      await playTrack(queue[idx], queue, idx);
    });
  }
  window.studio.on('local:progress', (p) => {
    if (!p) return;
    const bar = $('#local-progress');
    const txt = $('#local-progress-text');
    const fill = $('#local-progress-bar .progress-bar');
    if (bar && state.local.scanning) bar.classList.remove('hidden');
    if (p.finished) return;
    if (p.total > 0) {
      const pct = Math.min(100, Math.round((p.done / p.total) * 100));
      if (fill) fill.style.width = pct + '%';
      if (txt) txt.textContent = `正在读取标签：${p.done} / ${p.total}`;
    } else if (p.scanning && txt) {
      txt.textContent = '正在查找音频文件…';
    }
  });
  bindPlayerEvents();
}

/* ---------------- 初始化与事件绑定 ---------------- */
function bindEvents() {
  // 导航
  $('#nav').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    $$('.nav-item').forEach((b) => b.classList.toggle('active', b === btn));
    const tab = btn.dataset.tab;
    $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === tab));
    const content = $('.content');
    if (content) content.scrollTop = 0;
    $('#page-title').textContent = btn.textContent.replace(/^[^\u4e00-\u9fa5A-Za-z]+/, '').trim() || btn.textContent.trim();
    if (tab === 'api') apiEnsureInit();
    if (tab === 'daily') dailyEnsureInit();
    if (tab === 'distill') distillEnsureInit();
    if (tab === 'library') libraryEnsureInit();
    if (tab === 'platforms') platformsEnsureInit();
  });
  $$('[data-goto]').forEach((b) => b.addEventListener('click', () => $(`[data-tab="${b.dataset.goto}"]`).click()));

  // my playlists 下拉选择 → 填入输入框
  const map = {
    '#refactor-myplaylists': '#refactor-source',
    '#classify-myplaylists': '#classify-source',
    '#picker-myplaylists': '#picker-source',
    '#seq-myplaylists': '#seq-source',
  };
  for (const [sel, input] of Object.entries(map)) {
    $(sel).addEventListener('change', (e) => {
      if (e.target.value) { $(input).value = e.target.value; e.target.value = ''; }
    });
  }
  $('#refactor-liked').addEventListener('click', () => { $('#refactor-source').value = 'liked'; });
  $('#classify-liked').addEventListener('click', () => { $('#classify-source').value = 'liked'; });
  $('#picker-liked').addEventListener('click', () => { $('#picker-source').value = 'liked'; });
  $('#seq-liked').addEventListener('click', () => { $('#seq-source').value = 'liked'; });

  // 弹窗
  $('#modal-close').addEventListener('click', dismissModal);
  $('#modal-cancel').addEventListener('click', dismissModal);
  $('#modal-mask').addEventListener('click', (e) => { if (e.target === $('#modal-mask')) dismissModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('#modal-mask').classList.contains('hidden')) { dismissModal(); return; }
      if (state.detail.open) { closeDetail(); return; }
    }
  });
  $('#modal-ok').addEventListener('click', async () => {
    if (!modalState.onOk) return;
    try { await modalState.onOk(); } catch (e) { toast(e.message, 'err'); }
  });

  // 应用内自动更新
  $('#update-pill').addEventListener('click', onUpdatePillClick);
  $('#app-version').addEventListener('click', onAppVersionClick);
  window.studio.on('update:status', (st) => applyUpdateState(st));

  // 多平台 / 主题 / 音乐库 / 播放器
  bindPlatformAndLibraryEvents();
  bindDetailEvents();

  // 解析与重构
  $('#refactor-run').addEventListener('click', runRefactor);
  $('#refactor-open-dir').addEventListener('click', async () => {
    if (!state.refactor) return;
    try { await call('shell:openPath', { path: state.refactor.dir }); } catch (e) { toast(e.message, 'err'); }
  });
  $('#refactor-buckets').addEventListener('click', async (e) => {
    const createBtn = e.target.closest('[data-create-bucket]');
    if (createBtn) {
      e.stopPropagation();
      const plan = state.refactor && state.refactor.plan;
      const b = plan && plan.buckets[Number(createBtn.dataset.createBucket)];
      if (b) createPlaylistFlow(b.name, b.song_ids);
      return;
    }
    const head = e.target.closest('.bucket-head');
    if (head) head.parentElement.classList.toggle('open');
  });

  // 曲风标签筛选
  $('#classify-run').addEventListener('click', runClassify);
  ['#cf-keyword', '#cf-bpm-min', '#cf-bpm-max', '#cf-year-min', '#cf-year-max'].forEach((s) => $(s).addEventListener('input', () => applyClassifyFilters(true)));
  ['#cf-genre', '#cf-lang', '#cf-tag', '#cf-mood', '#cf-sort'].forEach((s) => $(s).addEventListener('change', () => applyClassifyFilters(true)));
  $('#cf-block-add').addEventListener('click', () => {
    const v = $('#cf-block-input').value.trim();
    if (!v) return;
    classifyBlockArtist(v);
    $('#cf-block-input').value = '';
  });
  $('#cf-block-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#cf-block-add').click(); });
  $('#cf-tbody').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cf-block]');
    if (b) classifyBlockArtist(b.dataset.cfBlock);
  });
  $('#cf-blocked-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cf-unblock]');
    if (!b) return;
    state.classify.blocked.delete(b.dataset.cfUnblock);
    renderClassifyBlockedChips();
    applyClassifyFilters(true);
  });
  $('#cf-reset').addEventListener('click', () => {
    $('#cf-keyword').value = '';
    $('#cf-genre').value = '';
    $('#cf-lang').value = '';
    $('#cf-tag').value = '';
    $('#cf-mood').value = '';
    $('#cf-sort').value = '';
    $('#cf-bpm-min').value = '';
    $('#cf-bpm-max').value = '';
    $('#cf-year-min').value = '';
    $('#cf-year-max').value = '';
    $('#cf-block-input').value = '';
    state.classify.blocked = new Set();
    renderClassifyBlockedChips();
    applyClassifyFilters(true);
  });
  $('#cf-more-btn').addEventListener('click', () => { state.classify.limit += 200; renderClassifyTable(); });
  $('#cf-copy').addEventListener('click', async () => {
    const text = state.classify.filtered.map((t) => `${t.name} - ${(t.artists || []).join('/')}`).join('\n');
    if (!text) { toast('没有可复制的歌曲', 'err'); return; }
    const ok = await copyText(text);
    toast(ok ? `已复制 ${state.classify.filtered.length} 首歌曲` : '复制失败，请重试', ok ? 'ok' : 'err');
  });
  $('#cf-export').addEventListener('click', async () => {
    if (!state.classify.filtered.length) { toast('没有可导出的歌曲', 'err'); return; }
    try {
      const r = await call('export:text', { defaultName: `曲风筛选结果-${state.classify.info ? state.classify.info.name : 'playlist'}.csv`, content: classifyCsv(), csv: true });
      if (r.saved) toast('已导出：' + r.path, 'ok');
    } catch (e) { toast(e.message, 'err'); }
  });
  $('#cf-create').addEventListener('click', () => {
    if (!state.classify.filtered.length) { toast('没有可写入的歌曲', 'err'); return; }
    createPlaylistFlow('曲风筛选歌单', state.classify.filtered.map((t) => t.id));
  });

  // 歌单筛选器
  $('#picker-load').addEventListener('click', runPickerLoad);
  $('#pk-keyword').addEventListener('input', () => applyPickerFilter(true));
  $('#pk-check-all').addEventListener('click', () => {
    if (!state.picker.loaded) return;
    for (const t of state.picker.filtered) if (!trackBlocked(t, state.picker.blocked)) state.picker.checked.add(t.id);
    renderPicker(false);
  });
  $('#pk-check-invert').addEventListener('click', () => {
    if (!state.picker.loaded) return;
    for (const t of state.picker.filtered) {
      if (trackBlocked(t, state.picker.blocked)) continue;
      if (state.picker.checked.has(t.id)) state.picker.checked.delete(t.id); else state.picker.checked.add(t.id);
    }
    renderPicker(false);
  });
  $('#pk-check-none').addEventListener('click', () => {
    if (!state.picker.loaded) return;
    state.picker.checked.clear();
    renderPicker(false);
  });
  $('#pk-block-add').addEventListener('click', () => {
    if (!state.picker.loaded) return;
    const v = $('#pk-block-input').value.trim();
    if (!v) return;
    pickerBlockArtist(v);
    $('#pk-block-input').value = '';
  });
  $('#pk-block-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#pk-block-add').click(); });
  $('#pk-tbody').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-check]');
    if (!cb) return;
    const id = Number(cb.dataset.check);
    if (cb.checked) state.picker.checked.add(id); else state.picker.checked.delete(id);
    renderPicker(false);
  });
  $('#pk-tbody').addEventListener('click', (e) => {
    const b = e.target.closest('[data-block]');
    if (b) pickerBlockArtist(b.dataset.block);
  });
  $('#pk-blocked-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-unblock]');
    if (!b) return;
    state.picker.blocked.delete(b.dataset.unblock);
    renderPicker(false);
  });
  $('#pk-more-btn').addEventListener('click', () => { state.picker.limit += 200; renderPicker(false); });
  $('#pk-create').addEventListener('click', () => {
    const p = state.picker;
    if (!p.loaded) return;
    const ids = p.tracks.filter((t) => p.checked.has(t.id) && !trackBlocked(t, p.blocked)).map((t) => t.id);
    if (!ids.length) { toast('请先勾选至少一首歌', 'err'); return; }
    createPlaylistFlow($('#pk-new-name').value.trim() || (p.info ? p.info.name + ' - 精选' : '新建歌单'), ids);
  });

  // 风格分组报告
  $('#style-run').addEventListener('click', runStyle);
  $('#style-open-html').addEventListener('click', async () => {
    if (!state.style) return;
    try { await call('shell:openPath', { path: state.style.htmlPath }); } catch (e) { toast(e.message, 'err'); }
  });
  $('#style-open-dir').addEventListener('click', async () => {
    if (!state.style) return;
    try { await call('shell:openPath', { path: state.style.dir }); } catch (e) { toast(e.message, 'err'); }
  });

  // 智能衔接
  $('#seq-run').addEventListener('click', runSequence);
  $('#seq-copy').addEventListener('click', async () => {
    if (!state.seq) return;
    const text = state.seq.plan.tracks.map((t) => `${t.order}. ${t.name} - ${(t.artists || []).join('/')}`).join('\n');
    const ok = await copyText(text);
    toast(ok ? `已复制 ${state.seq.plan.tracks.length} 首的衔接顺序` : '复制失败，请重试', ok ? 'ok' : 'err');
  });
  $('#seq-open-report').addEventListener('click', async () => {
    if (!state.seq) return;
    try { await call('shell:openPath', { path: state.seq.reportPath }); } catch (e) { toast(e.message, 'err'); }
  });
  $('#seq-open-dir').addEventListener('click', async () => {
    if (!state.seq) return;
    try { await call('shell:openPath', { path: state.seq.dir }); } catch (e) { toast(e.message, 'err'); }
  });
  $('#seq-create').addEventListener('click', () => {
    if (!state.seq) return;
    const plan = state.seq.plan;
    const defaultName = `${(plan.source && plan.source.name) || '歌单'} · ${SEQ_MODE_SHORT[plan.config.mode] || plan.config.mode_label}`.slice(0, 40);
    createPlaylistFlow(defaultName, plan.order_ids);
  });

  // 接口工具
  $('#api-status-refresh').addEventListener('click', apiRefreshStatus);
  $('#api-search-btn').addEventListener('click', apiSearch);
  $('#api-search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') apiSearch(); });
  $('#api-song-btn').addEventListener('click', apiSongDetail);
  $('#api-song-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') apiSongDetail(); });
  $('#api-artist-btn').addEventListener('click', apiArtistTop);
  $('#api-artist-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') apiArtistTop(); });
  $('#api-chart-btn').addEventListener('click', apiChartLoad);
  $('.content').addEventListener('click', (e) => {
    const addBtn = e.target.closest('[data-add-basket]');
    if (addBtn) {
      const t = state.api.pool[addBtn.dataset.addBasket];
      if (t) addToBasket(t);
      return;
    }
    const toRefactor = e.target.closest('#api-chart-to-refactor');
    if (toRefactor) {
      const id = toRefactor.dataset.chartId;
      $('#refactor-source').value = id;
      const navBtn = $('[data-tab="refactor"]');
      if (navBtn) navBtn.click();
      toast('已把该榜单带入「解析与重构」，点击“生成重构方案”即可');
    }
  });
  $('#basket-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-basket-remove]');
    if (!b) return;
    const id = Number(b.dataset.basketRemove);
    state.api.basket = state.api.basket.filter((t) => t.id !== id);
    renderBasket();
  });
  $('#basket-clear').addEventListener('click', () => {
    if (!state.api.basket.length) return;
    state.api.basket = [];
    renderBasket();
    toast('候选篮已清空');
  });
  $('#basket-copy').addEventListener('click', async () => {
    if (!state.api.basket.length) { toast('候选篮是空的', 'err'); return; }
    const text = state.api.basket.map((t, i) => `${i + 1}. ${t.name} - ${(t.artists || []).join('/')}`).join('\n');
    const ok = await copyText(text);
    toast(ok ? `已复制候选篮中的 ${state.api.basket.length} 首歌曲` : '复制失败，请重试', ok ? 'ok' : 'err');
  });
  $('#basket-export').addEventListener('click', async () => {
    if (!state.api.basket.length) { toast('候选篮是空的', 'err'); return; }
    try {
      const r = await call('export:text', { defaultName: '候选篮歌单.csv', content: basketCsv(), csv: true });
      if (r.saved) toast('已导出：' + r.path, 'ok');
    } catch (e) { toast(e.message, 'err'); }
  });
  $('#basket-create').addEventListener('click', () => {
    if (!state.api.basket.length) { toast('候选篮是空的', 'err'); return; }
    createPlaylistFlow('候选篮歌单', state.api.basket.map((t) => t.id));
  });

  // 每日推荐 · 听歌蒸馏
  bindDailyEvents();
  // 风格蒸馏 · 长歌单
  bindDistillEvents();
  window.studio.on('daily:progress', (p) => {
    if (!p) return;
    const d = state.daily;
    if (!d.loading) return;
    d.progress = p;
    if (p.stage === 'candidates' || p.stage === 'meta') setProgress('#daily-progress', p.done || 0, p.total || 1);
    else if (p.stage === 'scoring' || p.stage === 'done') setProgress('#daily-progress', 1, 1);
    const txt = $('#daily-progress-text');
    if (txt) txt.textContent = p.text || '正在生成今日推荐…';
  });

  window.studio.on('distill:progress', (p) => {
    if (!p) return;
    const ds = state.distill;
    if (!ds.data) {
      distillLoad();
      return;
    }
    ds.data.generating = true;
    ds.data.progress = p;
    ds.data.error = '';
    renderDistill();
    renderDailyDistillTip();
  });
  window.studio.on('distill:done', (ev) => {
    const ds = state.distill;
    const st = ev && ev.state ? ev.state : ev;
    if (!st || !Array.isArray(st.playlists)) {
      distillLoad();
      return;
    }
    ds.selected = 0;
    applyDistillState(st);
    const pl = st.playlists[0];
    if (pl) toast(`${ev && ev.auto ? '自动' : ''}风格长歌单已生成：${pl.tracks.length} 首`, 'ok');
  });
  window.studio.on('distill:error', (ev) => {
    const msg = (ev && ev.message) || '未知错误';
    if (ev && ev.auto) toast('自动生成风格长歌单失败：' + msg, 'err');
    const ds = state.distill;
    if (ds.data) {
      ds.data.generating = false;
      ds.data.progress = null;
      ds.data.error = msg;
      renderDistill();
      renderDailyDistillTip();
    }
    distillLoad();
  });

  // 主进程事件
  window.studio.on('classify:progress', (p) => {
    if (!p) return;
    setProgress('#classify-progress', p.done, p.total);
    setHint('#classify-hint', `正在获取曲风/标签/语种/BPM：${p.done} / ${p.total}`);
  });
  window.studio.on('playlist:progress', (p) => {
    if (!p) return;
    if (p.total) setHint('#picker-hint', `正在写入歌曲：${p.done} / ${p.total}`);
  });
  window.studio.on('sequence:progress', (p) => {
    if (!p) return;
    if (p.stage === 'meta') {
      setProgress('#seq-progress', p.done, p.total);
      setHint('#seq-hint', `正在分析 BPM / 曲风 / 情绪：${p.done} / ${p.total}`);
    }
  });
  window.studio.on('task:log', (ev) => {
    if (!ev) return;
    const target = ev.task === 'style' ? '#style-log' : ev.task === 'refactor' ? '#refactor-log' : ev.task === 'sequence' ? '#seq-log' : null;
    if (target) appendLog(target, ev.line);
  });
}

async function init() {
  bindEvents();
  renderAccount();
  try {
    state.info = await call('app:info');
    $('#app-version').textContent = 'v' + state.info.version;
  } catch {}
  try { await loadPlatforms(); } catch { /* 平台列表加载失败时使用默认红主题 */ }
  try {
    const us = await call('update:state');
    applyUpdateState(us, true);
  } catch {}
  try {
    const st = await call('auth:status');
    state.loggedIn = !!st.loggedIn;
    state.profile = st.profile || null;
    renderAccount();
    if (state.loggedIn) {
      const rf = await call('auth:refresh');
      state.loggedIn = !!rf.loggedIn;
      state.profile = rf.profile || state.profile;
      renderAccount();
      if (state.loggedIn) refreshPlaylistSelects();
    }
  } catch {}
  libraryEnsureInit().catch(() => {});
  distillEnsureInit();
}

document.addEventListener('DOMContentLoaded', init);