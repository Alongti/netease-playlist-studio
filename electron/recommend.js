'use strict';

// 每日推荐 · 听歌蒸馏：纯函数模块（无 Electron / 网络依赖，方便单元测试）
// 负责：播放行为分类、口味画像蒸馏、候选评分、每日 20 首多样性挑选、跳过原因归纳、听歌总结。

const { buildSequenceTrack, clamp01, round2, uniqStrings } = require('./sequence');
const { splitSongTag } = require('./util');

const DAY_MS = 24 * 60 * 60 * 1000;

/** 用户在跳过/短听后可以勾选的原因分类 */
const REASON_OPTIONS = [
  { key: 'genre', label: '不喜欢这个曲风' },
  { key: 'artist', label: '不喜欢这个歌手' },
  { key: 'tempo_fast', label: '节奏太快' },
  { key: 'tempo_slow', label: '节奏太慢' },
  { key: 'mood', label: '氛围 / 情绪不对' },
  { key: 'noisy', label: '太吵 / 太闹' },
  { key: 'quiet', label: '太安静 / 太舒缓' },
  { key: 'vocal', label: '不喜欢唱腔 / 人声' },
  { key: 'familiar', label: '太熟悉 / 听腻了' },
  { key: 'mood_now', label: '现在没心情听' },
  { key: 'other', label: '其他（自己填写）' },
];
const REASON_KEYS = new Set(REASON_OPTIONS.map((r) => r.key));
const REASON_LABELS = Object.fromEntries(REASON_OPTIONS.map((r) => [r.key, r.label]));

const PLAY_STATUSES = ['pending', 'completed', 'partial', 'short', 'skipped', 'unavailable'];

/** 风格蒸馏长歌单的默认设置与界面可选值 */
const DISTILL_DEFAULTS = { threshold: 7, length: 50 };
const DISTILL_THRESHOLD_OPTIONS = [3, 5, 7, 10];
const DISTILL_LENGTH_OPTIONS = [30, 50, 80];

function localDateStr(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 根据内置播放器的实际收听时长判断行为分类：
 * - skipped：没听几秒就切走（< 5 秒）
 * - short：听了一小段但播放时间很短（< 35% 且 < 60 秒）
 * - partial：听了一段（>= 35% 或 >= 60 秒，但没听到结尾）
 * - completed：自然播放结束，或已听满 75%
 */
function classifyPlayStatus({ listenedMs = 0, durationMs = 0, ended = false } = {}) {
  if (ended) return 'completed';
  const listened = Math.max(0, Number(listenedMs) || 0);
  const dur = Number(durationMs) > 0 ? Number(durationMs) : 0;
  if (listened < 5000) return 'skipped';
  if (dur > 0 && listened >= dur * 0.75) return 'completed';
  const shortThreshold = Math.min(60000, dur > 0 ? dur * 0.35 : 60000);
  if (listened < shortThreshold) return 'short';
  return 'partial';
}

/** 把播放行为合并进已有状态：已听完的歌重播后即使跳过也保持 completed */
function mergePlayStatus(prevStatus, nextStatus) {
  if (nextStatus === 'completed') return 'completed';
  if (prevStatus === 'completed') return 'completed';
  if (nextStatus === 'unavailable') return prevStatus === 'unavailable' ? 'unavailable' : prevStatus === 'pending' ? 'unavailable' : prevStatus;
  if (!prevStatus || prevStatus === 'pending' || prevStatus === 'unavailable') return nextStatus;
  return nextStatus;
}

/**
 * 把歌曲基础信息 + 百科标签合并成带特征的推荐用曲目记录。
 */
function toFeatureTrack(track, meta = {}) {
  const src = track || {};
  const base = buildSequenceTrack(src, meta || {});
  const genres = uniqStrings(base.genres);
  const genreKeys = uniqStrings(genres.map((g) => splitSongTag(g).genre).filter(Boolean));
  return {
    id: Number(base.id),
    name: base.name || '',
    artists: uniqStrings(base.artists),
    album: base.album || '',
    durationMs: Number(base.durationMs) || 0,
    coverUrl: src.coverUrl || '',
    genres,
    genreKeys,
    tags: uniqStrings(base.tags),
    languages: uniqStrings(base.languages),
    bpm: base.bpm,
    year: base.year,
    energy: base.energy,
    valence: base.valence,
    mood: base.mood,
  };
}

function mapLookup(map, value) {
  if (!map) return 0;
  const k = String(value == null ? '' : value).trim();
  if (!k) return 0;
  if (Object.prototype.hasOwnProperty.call(map, k)) return Number(map[k]) || 0;
  const lower = k.toLowerCase();
  let best = 0;
  for (const [name, w] of Object.entries(map)) {
    if (name.toLowerCase() === lower) best = Math.max(best, Number(w) || 0);
  }
  return best;
}

function normalizeWeights(map) {
  const out = {};
  let max = 0;
  for (const [k, v] of Object.entries(map)) {
    if (v > 0 && v > max) max = v;
  }
  if (max <= 0) return out;
  const entries = Object.entries(map)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => [k, Math.round((v / max) * 1000) / 1000])
    .filter(([, v]) => v >= 0.03)
    .sort((a, b) => b[1] - a[1]);
  for (const [k, v] of entries) out[k] = v;
  return out;
}

/**
 * 蒸馏口味画像：基准是最近播放的种子歌曲（带权重），再叠加历史上「听完 / 听了一段」的正反馈。
 * @param {{seedTracks?:Array, feedback?:Array, completedWeight?:number, partialWeight?:number}} input
 */
function buildTasteProfile({ seedTracks = [], feedback = [], completedWeight = 0.5, partialWeight = 0.18 } = {}) {
  const acc = { genres: {}, tags: {}, languages: {}, moods: {}, artists: {} };
  let bpmSum = 0, bpmW = 0, energySum = 0, energyW = 0, valenceSum = 0, valenceW = 0;
  let seedCount = 0;
  let positiveCount = 0;

  const bump = (map, key, weight) => {
    const k = String(key == null ? '' : key).trim();
    if (!k) return;
    map[k] = (map[k] || 0) + weight;
  };
  const addTrack = (track, weight) => {
    if (!track || !(weight > 0)) return;
    for (const g of track.genreKeys || []) bump(acc.genres, g, weight);
    for (const t of track.tags || []) bump(acc.tags, t, weight);
    for (const l of track.languages || []) bump(acc.languages, l, weight);
    if (track.mood) bump(acc.moods, track.mood, weight);
    for (const a of track.artists || []) bump(acc.artists, a, weight);
    const bpm = Number(track.bpm);
    if (Number.isFinite(bpm) && bpm > 0) { bpmSum += bpm * weight; bpmW += weight; }
    const en = Number(track.energy);
    if (Number.isFinite(en)) { energySum += clamp01(en) * weight; energyW += weight; }
    const va = Number(track.valence);
    if (Number.isFinite(va)) { valenceSum += clamp01(va) * weight; valenceW += weight; }
  };

  for (const item of seedTracks || []) {
    if (!item) continue;
    const w = Number(item.weight);
    addTrack(item, Number.isFinite(w) && w > 0 ? w : 1);
    seedCount += 1;
  }
  const cw = Number.isFinite(Number(completedWeight)) && Number(completedWeight) >= 0 ? Number(completedWeight) : 0.5;
  const pw = Number.isFinite(Number(partialWeight)) && Number(partialWeight) >= 0 ? Number(partialWeight) : 0.18;
  for (const rec of feedback || []) {
    if (!rec) continue;
    const w = rec.status === 'completed' ? cw : rec.status === 'partial' ? pw : 0;
    if (w > 0) { addTrack(rec, w); positiveCount += 1; }
  }

  return {
    genres: normalizeWeights(acc.genres),
    tags: normalizeWeights(acc.tags),
    languages: normalizeWeights(acc.languages),
    moods: normalizeWeights(acc.moods),
    artists: normalizeWeights(acc.artists),
    bpmAvg: bpmW ? Math.round((bpmSum / bpmW) * 10) / 10 : null,
    energyAvg: energyW ? round2(energySum / energyW) : 0.5,
    valenceAvg: valenceW ? round2(valenceSum / valenceW) : 0.5,
    seedCount,
    positiveCount,
  };
}

/** 候选来源分：相似歌曲 / 每日推荐 / 私人 FM 多路命中时略有加成 */
function sourceScore(source = {}) {
  const simi = clamp01(Number(source.simiScore) || 0);
  const rec = source.fromRecommend ? 0.6 : 0;
  const fm = source.fromFm ? 0.55 : 0;
  let score = Math.max(simi, rec, fm);
  const paths = Number(source.paths) || 0;
  if (paths > 1) score += 0.05 * Math.min(2, paths - 1);
  return round2(clamp01(score));
}

/** 单首候选与口味画像的匹配度（0~1） */
function tasteScore(candidate, profile) {
  const c = candidate || {};
  const p = profile || {};

  const genreVals = (c.genreKeys || []).map((g) => mapLookup(p.genres, g)).filter((v) => v > 0);
  const allGenreVals = (c.genres || []).map((g) => mapLookup(p.genres, g) * 0.6).filter((v) => v > 0);
  const genrePool = genreVals.concat(allGenreVals);
  const genre = genrePool.length ? Math.max(...genrePool) : 0.3;

  const tagVals = (c.tags || []).map((t) => mapLookup(p.tags, t)).filter((v) => v > 0).sort((a, b) => b - a);
  const tag = tagVals.length ? Math.min(1, (tagVals[0] + (tagVals[1] || 0)) / 2) : 0.3;

  const artistVals = (c.artists || []).map((a) => mapLookup(p.artists, a));
  const artist = artistVals.length ? Math.max(0, ...artistVals) : 0;

  const mood = c.mood ? Math.max(0.3, mapLookup(p.moods, c.mood)) : 0.3;

  const langVals = (c.languages || []).map((l) => mapLookup(p.languages, l)).filter((v) => v > 0);
  const language = langVals.length ? Math.max(...langVals) : 0.35;

  const bpm = Number(c.bpm);
  let bpmScore = 0.4;
  if (Number.isFinite(bpm) && bpm > 0 && Number.isFinite(p.bpmAvg) && p.bpmAvg > 0) {
    bpmScore = clamp01(1 - Math.abs(bpm - p.bpmAvg) / 70);
  }
  const energy = clamp01(1 - Math.abs(clamp01(c.energy == null ? 0.5 : c.energy) - clamp01(p.energyAvg == null ? 0.5 : p.energyAvg)) * 2.2);
  const valence = clamp01(1 - Math.abs(clamp01(c.valence == null ? 0.5 : c.valence) - clamp01(p.valenceAvg == null ? 0.5 : p.valenceAvg)) * 2.2);

  const score =
    0.24 * genre + 0.20 * tag + 0.16 * artist + 0.10 * mood + 0.08 * language + 0.10 * bpmScore + 0.07 * energy + 0.05 * valence;
  return clamp01(score);
}

/**
 * 历史负反馈惩罚：把「跳过/短听 + 用户确认的原因」蒸馏成对候选的降权。
 */
function feedbackPenalty(candidate, feedback = []) {
  const c = candidate || {};
  const cArtists = new Set((c.artists || []).map((a) => String(a).toLowerCase()));
  const cGenres = new Set((c.genreKeys || []).map((g) => String(g).toLowerCase()));
  const cBpm = Number(c.bpm) > 0 ? Number(c.bpm) : null;
  const cEnergy = Number(c.energy);
  let penalty = 0;

  for (const rec of feedback || []) {
    if (!rec || (rec.status !== 'skipped' && rec.status !== 'short')) continue;
    if (Number(rec.trackId) === Number(c.id)) { penalty += 0.5; continue; }
    const reasons = Array.isArray(rec.reasons) ? rec.reasons.filter((r) => REASON_KEYS.has(r)) : [];
    const sameArtist = (rec.artists || []).some((a) => cArtists.has(String(a).toLowerCase()));
    const shareGenre = (rec.genreKeys || []).some((g) => cGenres.has(String(g).toLowerCase()));
    const rBpm = Number(rec.bpm) > 0 ? Number(rec.bpm) : null;

    if (!reasons.length) {
      // 没有明确原因：只把跳过当作弱信号
      if (sameArtist) penalty += 0.16;
      else if (shareGenre) penalty += 0.04;
      continue;
    }
    if (reasons.includes('mood_now')) continue; // 只是当下没心情，不代表口味不喜欢
    let recPenalty = 0;
    if (reasons.includes('genre') && shareGenre) recPenalty += 0.28;
    if (reasons.includes('artist') && sameArtist) recPenalty += 0.4;
    if (reasons.includes('tempo_fast')) {
      if (cBpm && rBpm && cBpm >= rBpm - 5) recPenalty += 0.18;
      else if (cBpm && !rBpm && cBpm >= 120) recPenalty += 0.12;
    }
    if (reasons.includes('tempo_slow')) {
      if (cBpm && rBpm && cBpm <= rBpm + 5) recPenalty += 0.18;
      else if (cBpm && !rBpm && cBpm <= 85) recPenalty += 0.12;
    }
    if (reasons.includes('noisy') && Number.isFinite(cEnergy) && cEnergy >= 0.62) recPenalty += 0.18;
    if (reasons.includes('quiet') && Number.isFinite(cEnergy) && cEnergy <= 0.38) recPenalty += 0.18;
    if (reasons.includes('mood') && rec.mood && c.mood === rec.mood) recPenalty += 0.14;
    if (reasons.includes('vocal') && sameArtist) recPenalty += 0.1;
    if (reasons.includes('familiar') && (sameArtist || shareGenre)) recPenalty += 0.1;
    const structural = reasons.some((k) => ['genre', 'artist', 'tempo_fast', 'tempo_slow', 'noisy', 'quiet', 'mood', 'vocal', 'familiar'].includes(k));
    if (!structural) {
      // other / 只有文字说明：只对同歌手做弱降权
      if (sameArtist) recPenalty += 0.06;
    }
    penalty += Math.min(0.45, recPenalty);
  }
  return round2(Math.min(0.85, penalty));
}

/**
 * 综合评分：
 * - taste 52%：与口味画像的匹配度
 * - source 48%：来自相似歌曲 / 每日推荐 / 私人 FM 的推荐依据
 * - penalty：历史跳过与原因反馈的降权
 */
function scoreCandidate(candidate, profile, feedback = [], opts = {}) {
  const taste = tasteScore(candidate, profile);
  const source = sourceScore((candidate && candidate.source) || {});
  const penalty = feedbackPenalty(candidate, feedback);
  const rawTaste = Number(opts.tasteWeight);
  const rawSource = Number(opts.sourceWeight);
  let tw = 0.52;
  let sw = 0.48;
  if (Number.isFinite(rawTaste) && Number.isFinite(rawSource) && rawTaste > 0 && rawSource > 0) {
    const sum = rawTaste + rawSource;
    tw = rawTaste / sum;
    sw = rawSource / sum;
  }
  const score = round2(clamp01(tw * taste + sw * source - penalty));
  return { score, taste: round2(taste), source: round2(source), penalty };
}

function hash01(text) {
  let h = 2166136261;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

/**
 * 从评分候选中挑选每日 20 首：贪心 + 多样性约束（同歌手最多 2 首、主曲风最多 4 首、同氛围最多 7 首）。
 * 候选不足时会逐级放宽约束，保证尽量凑满。
 */
function selectDailyTracks(scoredCandidates, opts = {}) {
  const limit = Math.max(1, Number(opts.limit) || 20);
  const seed = String(opts.seed || '');
  const pool = (scoredCandidates || [])
    .filter((c) => c && c.id && Number.isFinite(Number(c.score)) && Number(c.score) > 0)
    .map((c) => ({ c, jitter: (hash01(seed + ':' + c.id) - 0.5) * 0.02 }));

  const picked = [];
  const pickedIds = new Set();
  const artistCount = new Map();
  const genreCount = new Map();
  const moodCount = new Map();
  const artistKey = (c) => String((c.artists && c.artists[0]) || '').toLowerCase();
  const genreKey = (c) => String((c.genreKeys && c.genreKeys[0]) || '').toLowerCase();
  const moodKey = (c) => String(c.mood || '');

  const baseArtist = Math.max(1, Number(opts.maxPerArtist) || 2);
  const baseGenre = Math.max(1, Number(opts.maxPerGenre) || 4);
  const baseMood = Math.max(1, Number(opts.maxPerMood) || 7);
  const passes = [
    { maxArtist: baseArtist, maxGenre: baseGenre, maxMood: baseMood },
    {
      maxArtist: baseArtist + 1,
      maxGenre: Math.max(baseGenre * 2, 8),
      maxMood: Math.max(baseMood * 2, 12),
    },
    { maxArtist: Infinity, maxGenre: Infinity, maxMood: Infinity },
  ];

  for (const caps of passes) {
    while (picked.length < limit) {
      let best = null;
      let bestAdj = -Infinity;
      for (const item of pool) {
        const c = item.c;
        if (pickedIds.has(c.id)) continue;
        const a = artistKey(c), g = genreKey(c), m = moodKey(c);
        if (a && (artistCount.get(a) || 0) >= caps.maxArtist) continue;
        if (g && (genreCount.get(g) || 0) >= caps.maxGenre) continue;
        if (m && (moodCount.get(m) || 0) >= caps.maxMood) continue;
        const adj =
          Number(c.score) + item.jitter -
          0.045 * (a ? artistCount.get(a) || 0 : 0) -
          0.018 * (g ? genreCount.get(g) || 0 : 0) -
          0.012 * (m ? moodCount.get(m) || 0 : 0);
        if (adj > bestAdj) { bestAdj = adj; best = c; }
      }
      if (!best) break;
      picked.push(best);
      pickedIds.add(best.id);
      const a = artistKey(best), g = genreKey(best), m = moodKey(best);
      if (a) artistCount.set(a, (artistCount.get(a) || 0) + 1);
      if (g) genreCount.set(g, (genreCount.get(g) || 0) + 1);
      if (m) moodCount.set(m, (moodCount.get(m) || 0) + 1);
    }
    if (picked.length >= limit) break;
  }
  return picked;
}

/**
 * 根据曲目特征推测可能让用户不想听的因素，用于「是因为这些因素吗？」的确认。
 * 每个因素的 key 与 REASON_OPTIONS 对齐。
 */
function suggestFactors(track = {}) {
  const factors = [];
  const genre = (track.genreKeys && track.genreKeys[0]) || splitSongTag((track.genres && track.genres[0]) || '').genre;
  if (genre) factors.push({ key: 'genre', label: `曲风：${genre}` });
  const artist = track.artists && track.artists[0];
  if (artist) factors.push({ key: 'artist', label: `歌手：${artist}` });
  const bpm = Number(track.bpm);
  if (Number.isFinite(bpm) && bpm >= 115) factors.push({ key: 'tempo_fast', label: `节奏偏快（${bpm} BPM）` });
  else if (Number.isFinite(bpm) && bpm > 0 && bpm <= 82) factors.push({ key: 'tempo_slow', label: `节奏偏慢（${bpm} BPM）` });
  if (track.mood) factors.push({ key: 'mood', label: `氛围：${track.mood}` });
  const energy = Number(track.energy);
  if (Number.isFinite(energy) && energy >= 0.68) factors.push({ key: 'noisy', label: '编曲偏热闹 / 偏吵' });
  else if (Number.isFinite(energy) && energy > 0 && energy <= 0.32) factors.push({ key: 'quiet', label: '编曲偏安静 / 偏舒缓' });
  if (!factors.length) factors.push({ key: 'familiar', label: '太熟悉 / 听腻了' });
  return factors.slice(0, 5);
}

/** 汇总一次每日歌单的听歌结果 */
function summarizeSession(tracks = []) {
  const counts = { total: tracks.length, completed: 0, partial: 0, short: 0, skipped: 0, unavailable: 0, pending: 0, played: 0, avgRatio: 0 };
  let ratioSum = 0;
  let ratioN = 0;
  const negatives = [];
  for (const t of tracks || []) {
    if (!t) continue;
    const pl = t.play || {};
    const st = PLAY_STATUSES.includes(pl.status) ? pl.status : 'pending';
    counts[st] += 1;
    if (['completed', 'partial', 'short', 'skipped'].includes(st)) {
      counts.played += 1;
      const dur = Number(t.durationMs) || 0;
      if (dur > 0) { ratioSum += clamp01((Number(pl.listenedMs) || 0) / dur); ratioN += 1; }
    }
    if (st === 'skipped' || st === 'short') {
      const dur = Number(t.durationMs) || 0;
      const listened = Math.max(0, Math.round(Number(pl.listenedMs) || 0));
      negatives.push({
        trackId: t.id,
        name: t.name || '',
        artists: t.artists || [],
        status: st,
        listenedMs: listened,
        durationMs: dur,
        ratio: dur > 0 ? round2(clamp01(listened / dur)) : 0,
        factors: suggestFactors(t),
        feedback: t.feedback || null,
      });
    }
  }
  counts.avgRatio = ratioN ? round2(ratioSum / ratioN) : 0;
  return { ...counts, negatives };
}

/** 生成给界面展示的口味画像摘要 */
function summarizeProfile(profile, feedback = []) {
  const p = profile || {};
  const top = (map, n = 5) =>
    Object.entries(map || {})
      .filter(([, w]) => Number(w) > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([name, weight]) => ({ name, weight: round2(weight) }));
  const fb = Array.isArray(feedback) ? feedback : [];
  const topMoods = top(p.moods, 1);
  return {
    seedCount: Number(p.seedCount) || 0,
    positiveCount: Number(p.positiveCount) || 0,
    feedbackCount: fb.length,
    explicitCount: fb.filter((f) => Array.isArray(f.reasons) && f.reasons.length).length,
    topGenres: top(p.genres, 5),
    topArtists: top(p.artists, 5),
    topTags: top(p.tags, 4),
    topLanguages: top(p.languages, 2),
    topMood: topMoods.length ? topMoods[0].name : '',
    bpmAvg: p.bpmAvg == null ? null : p.bpmAvg,
    energyAvg: p.energyAvg == null ? 0.5 : p.energyAvg,
  };
}

/** 反馈原因的展示文案 */
function describeReasons(reasons = [], note = '') {
  const extra = String(note || '').trim();
  const list = Array.isArray(reasons) ? reasons : [];
  // 已经写了具体备注时，不再重复显示「其他（自己填写）」
  const labels = list
    .filter((k) => !(extra && k === 'other'))
    .map((k) => REASON_LABELS[k] || k)
    .filter(Boolean);
  if (extra) labels.push('备注：' + extra);
  return labels.join('、');
}

/** 把前端传来的原因数组清洗成合法 key 列表 */
function sanitizeReasons(reasons) {
  const list = Array.isArray(reasons) ? reasons.map((r) => String(r || '').trim()).filter((r) => REASON_KEYS.has(r)) : [];
  return [...new Set(list)];
}

/** 清洗风格蒸馏设置：门槛 2~30 次，长歌单长度 10~150 首 */
function normalizeDistillConfig(raw = {}) {
  const th = Math.round(Number(raw && raw.threshold));
  const len = Math.round(Number(raw && raw.length));
  return {
    threshold: Number.isFinite(th) ? Math.min(30, Math.max(2, th)) : DISTILL_DEFAULTS.threshold,
    length: Number.isFinite(len) ? Math.min(150, Math.max(10, len)) : DISTILL_DEFAULTS.length,
  };
}

/** 一次每日推荐会话是否算作「有效蒸馏」：至少实际播放过 1 首（听完 / 听了一段 / 短听 / 跳过） */
function sessionPlayedCount(s) {
  if (!s || typeof s !== 'object') return 0;
  if (Number.isFinite(Number(s.played))) return Math.max(0, Number(s.played));
  const total = Number(s.total) || 0;
  const pending = Number(s.pending) || 0;
  const unavailable = Number(s.unavailable) || 0;
  return Math.max(0, total - pending - unavailable);
}

/** 统计有效蒸馏次数：按 日期#批次 去重，至少播放过 1 首且点过「结束并总结」的每日推荐才算 1 次 */
function countValidSessions(sessions = []) {
  const seen = new Set();
  let n = 0;
  for (const s of sessions || []) {
    if (!s || typeof s !== 'object') continue;
    const key = `${s.date || ''}#${s.batchNo || 1}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (sessionPlayedCount(s) > 0) n += 1;
  }
  return n;
}

/**
 * 风格蒸馏进度：累计足够次数的「每日推荐听歌蒸馏」后解锁长歌单。
 * 每达到 threshold 的整数倍（threshold、2*threshold…）会触发一次自动生成；
 * 生成后 lastMilestone 记为当时的有效次数，手动重新蒸馏也会刷新它。
 */
function distillState({ sessions = [], distill = {}, generating = false, progress = null, error = '' } = {}) {
  const cfg = normalizeDistillConfig(distill);
  const completedSessions = countValidSessions(sessions);
  const lastMilestone = Math.max(0, Math.floor(Number(distill && distill.lastMilestone) || 0));
  const milestoneFloor = Math.floor(lastMilestone / cfg.threshold);
  const milestonesReached = Math.floor(completedSessions / cfg.threshold);
  const pendingAuto = milestonesReached > milestoneFloor;
  const nextMilestone = (milestoneFloor + 1) * cfg.threshold;
  const remaining = Math.max(0, nextMilestone - completedSessions);
  return {
    completedSessions,
    threshold: cfg.threshold,
    length: cfg.length,
    lastMilestone,
    milestonesReached,
    pendingAuto,
    nextMilestone,
    remaining,
    canGenerate: completedSessions >= cfg.threshold,
    generating: Boolean(generating),
    progress: progress || null,
    error: error || '',
  };
}

/** 根据风格画像生成默认长歌单名称（最长 40 字符，与网易云歌单名称限制一致） */
function buildDistillTitle(profileSnapshot = {}, date = '') {
  const genres = (profileSnapshot.topGenres || []).slice(0, 2).map((g) => g && g.name).filter(Boolean);
  const bits = [];
  if (genres.length) bits.push(genres.join(' / '));
  if (profileSnapshot.topMood) bits.push(profileSnapshot.topMood);
  const core = bits.length ? bits.join(' · ') : '我的风格';
  return `风格蒸馏 · ${core}${date ? ' · ' + date : ''}`.slice(0, 40);
}

module.exports = {
  DAY_MS,
  REASON_OPTIONS,
  REASON_KEYS,
  REASON_LABELS,
  PLAY_STATUSES,
  DISTILL_DEFAULTS,
  DISTILL_THRESHOLD_OPTIONS,
  DISTILL_LENGTH_OPTIONS,
  localDateStr,
  classifyPlayStatus,
  mergePlayStatus,
  toFeatureTrack,
  buildTasteProfile,
  sourceScore,
  tasteScore,
  feedbackPenalty,
  scoreCandidate,
  selectDailyTracks,
  suggestFactors,
  summarizeSession,
  summarizeProfile,
  describeReasons,
  sanitizeReasons,
  mapLookup,
  hash01,
  normalizeDistillConfig,
  sessionPlayedCount,
  countValidSessions,
  distillState,
  buildDistillTitle,
};
