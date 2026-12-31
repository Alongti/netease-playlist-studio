'use strict';

/**
 * LRC 歌词解析（纯函数）。
 * 输出按时间升序排列的行数组：[{ time: 毫秒, text }]
 */

const TIME_TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const META_RE = /^\[(ti|ar|al|by|offset|re|ve):([^\]]*)\]/i;

function parseLrc(raw) {
  const meta = {};
  const lines = [];
  const text = String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');
  if (!text.trim()) return { meta, lines };

  let offset = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const mm = line.match(META_RE);
    if (mm) {
      const key = mm[1].toLowerCase();
      if (key === 'offset') offset = Number(mm[2]) || 0;
      else meta[key] = mm[2].trim();
      // 元数据行也可能带时间标签（极少见），继续解析剩余部分
      if (!TIME_TAG_RE.test(line)) continue;
    }
    TIME_TAG_RE.lastIndex = 0;
    const stamps = [];
    let m;
    while ((m = TIME_TAG_RE.exec(line))) {
      const min = Number(m[1]);
      const sec = Number(m[2]);
      const fracRaw = m[3] || '';
      const frac = fracRaw ? Number((fracRaw + '00').slice(0, 3)) : 0;
      stamps.push(min * 60000 + sec * 1000 + frac);
    }
    if (!stamps.length) continue;
    TIME_TAG_RE.lastIndex = 0;
    const content = line.replace(TIME_TAG_RE, '').trim();
    if (!content) continue;
    for (const t of stamps) lines.push({ time: Math.max(0, t - offset), text: content });
  }
  lines.sort((a, b) => a.time - b.time || a.text.localeCompare(b.text));
  return { meta, lines };
}

/**
 * 合并原文与翻译歌词。
 * @param {{raw?: string, translated?: string}} bundle
 */
function buildLyricBundle({ raw = '', translated = '' } = {}) {
  const main = parseLrc(raw);
  const trans = parseLrc(translated);
  return {
    raw: String(raw || ''),
    translated: String(translated || ''),
    lines: main.lines,
    translatedLines: trans.lines,
    meta: main.meta,
    synced: main.lines.length > 0,
  };
}

module.exports = { parseLrc, buildLyricBundle };
