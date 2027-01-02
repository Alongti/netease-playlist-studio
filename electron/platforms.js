'use strict';

/**
 * 多平台元数据与主题规则（纯函数，无 Electron 依赖，便于单元测试）。
 *
 * - status: 'ready'     已经接入并可用（部分能力可用时以 capabilities 为准）
 *           'reserved'  登录 / 数据接口已预留，等待官方开放或适配器接入
 * - loginMode: 'qr' 扫码登录（可配合 Cookie 导入） | 'cookie' 导入官方 Cookie | 'none' 无需登录 | 'reserved' 预留接口
 * - adapter: 是否挂接了 electron/platform-adapters.js 适配器
 * - capabilities: 未登录（匿名）状态下可用的能力矩阵（search / songDetail / songUrl / lyric / playlist / login）
 * - capabilitiesLoggedIn: 已登录后额外可用的能力（仅标注有明确实现的能力；会员 / 付费 DRM 不绕过）
 * - loginMethods（可选）: 支持的登录方式（'qr' / 'cookie'）
 * - notice（可选）: 需要向用户明确告知的平台特殊限制（如汽水音乐需登录官方账号才能完整使用）
 * - 每个平台自带一套品牌配色，渲染层用 html[data-platform="<id>"] 应用。
 */

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const THEME_MODES = new Set(['platform', 'unified', 'custom']);

const PLATFORMS = [
  {
    id: 'netease',
    name: '网易云音乐',
    short: '网易云',
    letter: '云',
    status: 'ready',
    loginMode: 'qr',
    loginLabel: '扫码登录',
    loginMethods: ['qr'],
    adapter: true,
    capabilities: { search: true, songDetail: true, songUrl: true, lyric: true, playlist: true, login: true },
    capabilitiesLoggedIn: {},
    color: '#e0352b',
    colorDark: '#c4271e',
    colorSoft: '#fdeeed',
    accent: '#4f6ef7',
    gradient: ['#ff6a45', '#d9261c'],
    hero: ['#1d2130', '#2c2544', '#4a1e27'],
    glow: ['#ffe7e2', '#e6ebff'],
    features: ['每日推荐 · 风格蒸馏', '歌单解析 / 筛选 / 衔接', '在线搜索 · 试听 · 歌词', '歌单读写（weapi）'],
    note: '扫码登录，凭证只保存在本机；全部原有功能保持独立。',
  },
  {
    id: 'local',
    name: '本地音乐',
    short: '本地',
    letter: '本',
    status: 'ready',
    loginMode: 'none',
    loginLabel: '无需登录',
    loginMethods: [],
    adapter: true,
    capabilities: { search: false, songDetail: false, songUrl: true, lyric: true, playlist: false, login: false },
    capabilitiesLoggedIn: {},
    color: '#0e9f8e',
    colorDark: '#0b7d70',
    colorSoft: '#e2f6f3',
    accent: '#3c7cf5',
    gradient: ['#3ad6bf', '#0a8578'],
    hero: ['#10222a', '#153a40', '#0f4a44'],
    glow: ['#dff5f1', '#e4f0ff'],
    features: ['扫描本机音乐文件夹', 'MP3 / FLAC / M4A / WAV / OGG', '音源文件直达播放', '内嵌封面 · 同名 .lrc 歌词'],
    note: '免登录。曲库只读取你选择的文件夹，文件不会离开本机。',
  },
  {
    id: 'qq',
    name: 'QQ 音乐',
    short: 'QQ音乐',
    letter: 'Q',
    status: 'ready',
    loginMode: 'qr',
    loginLabel: 'QQ 扫码登录',
    loginMethods: ['qr', 'cookie'],
    adapter: true,
    capabilities: { search: true, songDetail: true, songUrl: false, lyric: true, playlist: false, login: true },
    capabilitiesLoggedIn: { songUrl: true },
    color: '#1fc46b',
    colorDark: '#149c53',
    colorSoft: '#e7f9ef',
    accent: '#3b82f6',
    gradient: ['#4ade80', '#10b981'],
    hero: ['#12261c', '#163a2a', '#0f4a35'],
    glow: ['#e3f7ec', '#e6f3ff'],
    features: ['匿名搜索 · 歌曲详情 · 歌词', '支持 QQ 扫码登录（或导入 Cookie）', '登录后可请求播放链接（会员 / 版权受限曲目如实降级）'],
    note: '匿名可搜索、查看详情与歌词；扫码或导入 Cookie 登录后可请求播放链接（会员 / 版权受限曲目仍会中文降级提示）。登录凭证只保存在本机，不绕过会员或付费限制。',
  },
  {
    id: 'kugou',
    name: '酷狗音乐',
    short: '酷狗',
    letter: 'K',
    status: 'ready',
    loginMode: 'cookie',
    loginLabel: '导入 Cookie',
    loginMethods: ['cookie'],
    adapter: true,
    capabilities: { search: true, songDetail: false, songUrl: false, lyric: false, playlist: false, login: true },
    capabilitiesLoggedIn: { songUrl: true },
    color: '#2a7fff',
    colorDark: '#1b63d6',
    colorSoft: '#e8f1ff',
    accent: '#22b8cf',
    gradient: ['#60a5fa', '#2563eb'],
    hero: ['#101c2e', '#15294a', '#0f3557'],
    glow: ['#e4efff', '#e6f7ff'],
    features: ['匿名搜索可用', '支持导入官方网页 Cookie 登录', '登录后请求播放链接（视账号 VIP / 版权权限）'],
    note: '匿名搜索可用；导入官方网页 Cookie（token + userid）后，播放链接请求会携带登录态，是否可播以账号 VIP / 版权权限为准；歌词下载接口仍需额外签名，暂不可用。登录凭证只保存在本机，不绕过会员或付费限制。',
  },
  {
    id: 'kuwo',
    name: '酷我音乐',
    short: '酷我',
    letter: 'W',
    status: 'ready',
    loginMode: 'cookie',
    loginLabel: '导入 Cookie',
    loginMethods: ['cookie'],
    adapter: true,
    capabilities: { search: true, songDetail: false, songUrl: true, lyric: false, playlist: false, login: true },
    capabilitiesLoggedIn: {},
    color: '#ff8a1f',
    colorDark: '#d96c0a',
    colorSoft: '#fff1e2',
    accent: '#f97316',
    gradient: ['#ffb347', '#f97316'],
    hero: ['#2a1a10', '#3f2414', '#4a2a12'],
    glow: ['#fff0e0', '#ffe9d6'],
    features: ['匿名搜索 · 标准码流试听', '支持导入官方网页 Cookie 登录', '登录后尝试歌词接口（受限时中文提示）'],
    note: '匿名可搜索与试听标准码流；导入官方网页 Cookie（kw_token）后，歌词接口会携带登录态重试，接口受限或 Cookie 失效时给出中文提示；VIP / 无版权曲目拿不到链接时如实降级。登录凭证只保存在本机，不绕过会员或付费限制。',
  },
  {
    id: 'soda',
    name: '汽水音乐',
    short: '汽水',
    letter: '汽',
    status: 'ready',
    loginMode: 'cookie',
    loginLabel: '导入 Cookie',
    loginMethods: ['cookie'],
    adapter: true,
    capabilities: { search: true, songDetail: true, songUrl: true, lyric: true, playlist: false, login: true },
    capabilitiesLoggedIn: {},
    color: '#7b5cff',
    colorDark: '#5f41e0',
    colorSoft: '#eeebff',
    accent: '#ec4899',
    gradient: ['#a78bfa', '#7c3aed'],
    hero: ['#1a1533', '#261b4d', '#3b1d5c'],
    glow: ['#ece8ff', '#fde8f6'],
    features: ['匿名搜索 · 歌曲详情 · 歌词', '免费曲目可整曲播放 · 会员曲目仅官方试听片段', '支持导入官方 Cookie 保存账号态 · 完整使用仍需官方客户端'],
    note: '因汽水音乐平台特殊性，完整使用需登录官方账号；当前可在平台卡片导入汽水官方 Cookie（仅保存在本机，用于账号态与请求附带凭据），不支持扫码登录；匿名与登录后均支持搜索、歌曲详情、歌词与免费曲目播放，会员曲目仅能播放官方试听片段，PC / App 整曲接口需要原生签名，本应用不绕过签名、付费限制与 DRM。',
    notice: '因汽水音乐平台特殊性，完整使用需登录汽水官方账号；当前不支持汽水扫码登录，可在平台卡片导入官方 Cookie 保存账号态（仅本机）；匿名与登录后均仅支持搜索、歌曲详情、歌词与免费曲目播放，会员曲目仅能播放官方试听片段（整曲需官方客户端，本应用不绕过签名与付费限制）。',
  },
];

const PLATFORM_MAP = new Map(PLATFORMS.map((p) => [p.id, p]));

function isPlatformId(id) {
  return PLATFORM_MAP.has(String(id || ''));
}

function normalizePlatformId(id) {
  return isPlatformId(id) ? String(id) : 'netease';
}

function getPlatform(id) {
  return PLATFORM_MAP.get(String(id || '')) || null;
}

/** 返回可安全传给渲染层的平台描述（深拷贝，避免调用方改到常量） */
function listPlatforms() {
  return PLATFORMS.map((p) => ({
    ...p,
    gradient: [...p.gradient],
    hero: [...p.hero],
    glow: [...p.glow],
    features: [...p.features],
    capabilities: { ...p.capabilities },
    capabilitiesLoggedIn: { ...(p.capabilitiesLoggedIn || {}) },
    loginMethods: [...(p.loginMethods || [])],
  }));
}

function normalizeCustomColors(raw) {
  const out = { brand: '#e0352b', accent: '#4f6ef7' };
  if (!raw || typeof raw !== 'object') return out;
  if (HEX_RE.test(String(raw.brand || ''))) out.brand = String(raw.brand).toLowerCase();
  if (HEX_RE.test(String(raw.accent || ''))) out.accent = String(raw.accent).toLowerCase();
  return out;
}

/**
 * 配色方案：
 * - mode: 'platform' 跟随当前平台 | 'unified' 所有平台统一用一种平台配色 | 'custom' 自定义
 */
function normalizeTheme(raw) {
  const out = { mode: 'platform', unified: 'netease', custom: { brand: '#e0352b', accent: '#4f6ef7' } };
  if (!raw || typeof raw !== 'object') return out;
  if (THEME_MODES.has(raw.mode)) out.mode = raw.mode;
  out.unified = normalizePlatformId(raw.unified);
  out.custom = normalizeCustomColors(raw.custom);
  return out;
}

/** 计算最终生效的配色平台 id；自定义配色返回 'custom' */
function resolveThemePlatform(theme, activePlatform) {
  const t = normalizeTheme(theme);
  if (t.mode === 'custom') return 'custom';
  if (t.mode === 'unified') return t.unified;
  return normalizePlatformId(activePlatform);
}

function isHexColor(v) {
  return HEX_RE.test(String(v || ''));
}

module.exports = {
  PLATFORMS,
  THEME_MODES,
  isPlatformId,
  normalizePlatformId,
  getPlatform,
  listPlatforms,
  normalizeCustomColors,
  normalizeTheme,
  resolveThemePlatform,
  isHexColor,
};
