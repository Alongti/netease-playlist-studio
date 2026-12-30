'use strict';

/* 网易云歌单工作台 · 渲染进程（纯原生 JS，无第三方依赖，无网络直连：所有外部请求都在主进程完成） */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"]'/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDur = (ms) => {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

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
    $('#btn-logout').addEventListener('click', async () => {
      await call('auth:logout').catch(() => {});
      state.loggedIn = false;
      state.profile = null;
      state.playlists = null;
      renderAccount();
      refreshPlaylistSelects();
      toast('已退出登录');
    });
  } else {
    el.innerHTML = '<button class="btn btn-primary btn-sm" id="btn-login">扫码登录</button>';
    $('#btn-login').addEventListener('click', openLoginModal);
  }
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

/* ---------------- 初始化与事件绑定 ---------------- */
function bindEvents() {
  // 导航
  $('#nav').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    $$('.nav-item').forEach((b) => b.classList.toggle('active', b === btn));
    const tab = btn.dataset.tab;
    $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === tab));
    $('#page-title').textContent = btn.textContent.replace(/^[^\u4e00-\u9fa5A-Za-z]+/, '').trim() || btn.textContent.trim();
    if (tab === 'api') apiEnsureInit();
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
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') dismissModal(); });
  $('#modal-ok').addEventListener('click', async () => {
    if (!modalState.onOk) return;
    try { await modalState.onOk(); } catch (e) { toast(e.message, 'err'); }
  });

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
}

document.addEventListener('DOMContentLoaded', init);