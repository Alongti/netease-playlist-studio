'use strict';

// 纯函数：根据网易云歌曲百科的曲风 / 推荐标签 / 语种 / BPM，估算每首歌的
// 能量（energy 0~1）、情绪明暗（valence 0~1）与氛围分组（热烈 / 力量 / 治愈 / 静谧）。
// 这些特征与年份、BPM 一起交给本地核心 studio-core 的 sequence 子命令做衔接排序。

const GENRE_PROFILES = [
  { match: ['金属', 'metal', '硬核', 'hardcore', '工业'], energy: 0.95, valence: 0.35 },
  { match: ['朋克', 'punk', '垃圾摇滚', 'grunge'], energy: 0.88, valence: 0.52 },
  { match: ['电子', 'electro', 'edm', 'house', 'trance', 'techno', 'dubstep', '舞曲', 'dance'], energy: 0.84, valence: 0.62 },
  { match: ['说唱', '嘻哈', 'rap', 'hip-hop', 'hiphop'], energy: 0.72, valence: 0.55 },
  { match: ['摇滚', 'rock'], energy: 0.78, valence: 0.5 },
  { match: ['二次元', '动漫', 'acg', 'vocaloid'], energy: 0.62, valence: 0.72 },
  { match: ['雷鬼', 'reggae', '拉丁', 'latin', 'funk', '放克'], energy: 0.62, valence: 0.74 },
  { match: ['流行', 'pop'], energy: 0.55, valence: 0.62 },
  { match: ['r&b', '节奏布鲁斯', '灵魂', 'soul'], energy: 0.48, valence: 0.55 },
  { match: ['爵士', 'jazz', '蓝调', 'blues'], energy: 0.42, valence: 0.52 },
  { match: ['乡村', 'country', '民谣', 'folk'], energy: 0.36, valence: 0.55 },
  { match: ['古风', '国风', '中国风'], energy: 0.34, valence: 0.48 },
  { match: ['古典', 'classical', '轻音乐', 'new age', '原声', 'ost', '纯音乐'], energy: 0.28, valence: 0.48 },
];

const TAG_PROFILES = [
  { match: ['兴奋', '燃', '热血', '嗨', '派对', '运动', '健身', '跑步', '蹦迪', '电音', '激情', '狂欢'], energy: 0.86, valence: 0.72 },
  { match: ['快乐', '欢快', '开心', '甜蜜', '幸福', '元气', '阳光', '恋爱', '情人节', 'ktv'], energy: 0.62, valence: 0.82 },
  { match: ['浪漫', '感动', '温暖', '清新', '清爽', '夏日', '春天', '旅行', '路上', '咖啡馆', '校园'], energy: 0.42, valence: 0.7 },
  { match: ['治愈', '放松', '安静', '睡前', '夜晚', '助眠', '学习', '工作', '轻音乐', '慵懒', '温柔', '舒适'], energy: 0.26, valence: 0.6 },
  { match: ['怀旧', '回忆', '青春', '经典', '老歌', '复古', '影视', '原声'], energy: 0.42, valence: 0.46 },
  { match: ['思念', '想念', '失恋', '伤感', '悲伤', '孤独', '寂寞', '心碎', 'emo', '夜晚emo', '遗憾'], energy: 0.32, valence: 0.24 },
  { match: ['愤怒', '暗黑', '压抑', '绝望', '嘶吼', '硬核', '燃向'], energy: 0.78, valence: 0.22 },
  { match: ['励志', '奋斗', '打工', '加班', '毕业', '兄弟', '友情'], energy: 0.56, valence: 0.55 },
];

const MOOD_LABELS = ['热烈', '力量', '治愈', '静谧'];

function clamp01(x) {
  const n = Number(x);
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function uniqStrings(arr) {
  const seen = new Set();
  const out = [];
  for (const raw of arr || []) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) continue;
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}

function matchProfiles(values, profiles) {
  const texts = (values || []).map((v) => String(v || '').toLowerCase()).filter(Boolean);
  if (!texts.length) return [];
  return profiles.filter((p) => p.match.some((kw) => texts.some((t) => t.includes(String(kw).toLowerCase()))));
}

function avg(nums) {
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
}

function weightedAvg(pairs, fallback) {
  const valid = pairs.filter(([, w]) => w > 0);
  const totalW = valid.reduce((s, [, w]) => s + w, 0);
  if (!totalW) return fallback;
  return valid.reduce((s, [v, w]) => s + v * w, 0) / totalW;
}

/**
 * 估算歌曲的能量 / 情绪明暗 / 氛围。
 * @param {{genres?:string[], tags?:string[], bpm?:number|null}} meta
 * @returns {{energy:number, valence:number, mood:string}}
 */
function estimateFeatures(meta = {}) {
  const gHits = matchProfiles(meta.genres, GENRE_PROFILES);
  const tHits = matchProfiles(meta.tags, TAG_PROFILES);
  const bpm = Number(meta.bpm);
  const energyParts = [];
  const valenceParts = [];
  if (gHits.length) {
    energyParts.push([avg(gHits.map((p) => p.energy)), 0.42]);
    valenceParts.push([avg(gHits.map((p) => p.valence)), 0.42]);
  }
  if (tHits.length) {
    energyParts.push([avg(tHits.map((p) => p.energy)), 0.36]);
    valenceParts.push([avg(tHits.map((p) => p.valence)), 0.36]);
  }
  if (Number.isFinite(bpm) && bpm > 0) {
    energyParts.push([clamp01((bpm - 70) / 80), 0.22]);
  }
  const energy = clamp01(weightedAvg(energyParts, 0.5));
  const valence = clamp01(weightedAvg(valenceParts, 0.5));
  return { energy, valence, mood: moodOf(energy, valence) };
}

/**
 * 由能量与情绪明暗得到氛围标签：高能×明亮=热烈，高能×低沉=力量，低能×明亮=治愈，低能×低沉=静谧。
 */
function moodOf(energy, valence) {
  const e = clamp01(energy);
  const v = clamp01(valence);
  if (e >= 0.58) return v >= 0.5 ? '热烈' : '力量';
  return v >= 0.5 ? '治愈' : '静谧';
}

/** 把网易云 publishTime（毫秒时间戳）换算成发行年份；无效返回 null */
function yearFromPublishTime(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return null;
  const d = new Date(n);
  const y = d.getFullYear();
  if (!Number.isFinite(y) || y < 1900 || y > 2100) return null;
  return y;
}

/**
 * 合并曲目基础信息 + 百科标签 + 年份，生成交给 sequence 核心的完整特征记录。
 * @param {{id:number, name?:string, artists?:string[], album?:string, durationMs?:number, publishTime?:number}} track
 * @param {{genres?:string[], tags?:string[], languages?:string[], bpm?:number|null, year?:number|null}} meta
 */
function buildSequenceTrack(track, meta = {}) {
  const genres = uniqStrings(meta.genres);
  const tags = uniqStrings(meta.tags);
  const languages = uniqStrings(meta.languages);
  const bpmNum = Number(meta.bpm);
  const bpm = Number.isFinite(bpmNum) && bpmNum > 0 ? Math.round(bpmNum * 10) / 10 : null;
  const yearNum = Number(meta.year);
  const year = Number.isFinite(yearNum) && yearNum > 1900 ? Math.round(yearNum) : yearFromPublishTime(track && track.publishTime);
  const f = estimateFeatures({ genres, tags, bpm });
  return {
    id: Number(track && track.id),
    name: (track && track.name) || '',
    artists: Array.isArray(track && track.artists) ? track.artists : [],
    album: (track && track.album) || '',
    durationMs: Number(track && track.durationMs) || 0,
    year: year || null,
    bpm,
    genres,
    tags,
    languages,
    energy: round2(f.energy),
    valence: round2(f.valence),
    mood: f.mood,
  };
}

module.exports = {
  GENRE_PROFILES,
  TAG_PROFILES,
  MOOD_LABELS,
  estimateFeatures,
  moodOf,
  yearFromPublishTime,
  buildSequenceTrack,
  clamp01,
  round2,
  uniqStrings,
};
