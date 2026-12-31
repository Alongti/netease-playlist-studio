'use strict';

/**
 * 音频内嵌元数据解析补充模块（纯函数）：
 *  - OGG（Vorbis Comment / OpusTags + METADATA_BLOCK_PICTURE / COVERART 封面）
 *  - M4A / MP4（moov → udta → meta → ilst：©nam / ©ART / ©alb / ©day / covr）
 *  - WAV（RIFF LIST INFO：INAM / IART / IPRD / ICRD）
 *  - 音频格式嗅探与 FLAC 时长计算
 * MP3（ID3v2 / ID3v1）与 FLAC（VORBIS_COMMENT / PICTURE）沿用 local-library.js 的解析器。
 */

const IMAGE_MAGIC = {
  png: [0x89, 0x50, 0x4e, 0x47],
  jpeg: [0xff, 0xd8],
  webp: [0x52, 0x49, 0x46, 0x46],
  gif: [0x47, 0x49, 0x46, 0x38],
};

function sniffImageMime(buf) {
  if (!buf || !buf.length) return 'image/jpeg';
  for (const [mime, magic] of Object.entries({ 'image/png': IMAGE_MAGIC.png, 'image/jpeg': IMAGE_MAGIC.jpeg, 'image/gif': IMAGE_MAGIC.gif })) {
    if (magic.every((b, i) => buf[i] === b)) return mime;
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return 'image/jpeg';
}

/** 根据文件头魔数判断音频格式 */
function sniffFormat(buf) {
  if (!buf || buf.length < 4) return '';
  const b = buf;
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'mp3';
  if (b.subarray(0, 4).toString('latin1') === 'fLaC') return 'flac';
  if (b.subarray(0, 4).toString('latin1') === 'OggS') return 'ogg';
  if (b.length >= 8 && b.subarray(4, 8).toString('latin1') === 'ftyp') return 'm4a';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WAVE') return 'wav';
  if (b.length >= 16 && b.subarray(0, 16).toString('hex') === '3026b2758e66cf11a6d900aa0062ce6c') return 'wma';
  if (b[0] === 0xff && (b[1] === 0xf1 || b[1] === 0xf9)) return 'aac';
  // 无 ID3 标签的 MP3：帧同步 0xFFEx/0xFFFx
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'mp3';
  return '';
}

/** 解析 FLAC PICTURE 块内容（不含 4 字节块头），也用于 OGG 的 METADATA_BLOCK_PICTURE */
function parseFlacPicture(data) {
  if (!data || data.length < 32) return null;
  try {
    let off = 4; // picture type
    const mimeLen = data.readUInt32BE(off);
    off += 4;
    if (off + mimeLen > data.length) return null;
    const mime = data.subarray(off, off + mimeLen).toString('latin1') || 'image/jpeg';
    off += mimeLen;
    const descLen = data.readUInt32BE(off);
    off += 4 + descLen;
    off += 16; // width height depth colors
    const dataLen = data.readUInt32BE(off);
    off += 4;
    if (!(dataLen > 0) || off + dataLen > data.length) return null;
    return { mime, data: Buffer.from(data.subarray(off, off + dataLen)) };
  } catch {
    return null;
  }
}

function parseVorbisCommentBlock(buf, out) {
  if (!buf || buf.length < 8) return;
  let off = 0;
  const vendorLen = buf.readUInt32LE(0);
  off = 4 + vendorLen;
  if (off + 4 > buf.length) return;
  const count = buf.readUInt32LE(off);
  off += 4;
  let pictureB64 = '';
  let coverArtB64 = '';
  for (let i = 0; i < count && off + 4 <= buf.length; i++) {
    const len = buf.readUInt32LE(off);
    off += 4;
    if (len < 0 || off + len > buf.length) break;
    const entry = buf.subarray(off, off + len).toString('utf8');
    off += len;
    const eq = entry.indexOf('=');
    if (eq <= 0) continue;
    const key = entry.slice(0, eq).toUpperCase();
    const val = entry.slice(eq + 1).trim();
    if (!val) continue;
    if (key === 'TITLE' && !out.title) out.title = val;
    else if (key === 'ARTIST') out.artist = out.artist ? `${out.artist} / ${val}` : val;
    else if (key === 'ALBUM' && !out.album) out.album = val;
    else if ((key === 'DATE' || key === 'YEAR') && !out.year) out.year = val.slice(0, 4);
    else if (key === 'METADATA_BLOCK_PICTURE' && !pictureB64) pictureB64 = val;
    else if (key === 'COVERART' && !coverArtB64) coverArtB64 = val;
  }
  if (!out.cover && pictureB64) {
    try { out.cover = parseFlacPicture(Buffer.from(pictureB64, 'base64')); } catch { /* 忽略 */ }
  }
  if (!out.cover && coverArtB64) {
    try {
      const d = Buffer.from(coverArtB64, 'base64');
      if (d.length) out.cover = { mime: sniffImageMime(d), data: d };
    } catch { /* 忽略 */ }
  }
}

/** 解析 OGG Vorbis / Opus 的注释头与封面 */
function parseOggTags(buf) {
  const out = { title: '', artist: '', album: '', year: '', cover: null };
  if (!buf || buf.length < 27) return out;
  const packets = [];
  let pos = 0;
  while (pos + 27 <= buf.length && buf.subarray(pos, pos + 4).toString('latin1') === 'OggS' && packets.length < 6) {
    const segCount = buf[pos + 26];
    if (pos + 27 + segCount > buf.length) break;
    const segs = buf.subarray(pos + 27, pos + 27 + segCount);
    let dataPos = pos + 27 + segCount;
    let total = 0;
    for (const s of segs) total += s;
    if (dataPos + total > buf.length) break;
    let p = dataPos;
    let parts = [];
    for (const s of segs) {
      parts.push(buf.subarray(p, p + s));
      p += s;
      if (s < 255) {
        packets.push(Buffer.concat(parts));
        parts = [];
      }
    }
    pos = dataPos + total;
  }
  for (const pkt of packets) {
    if (pkt.length > 7 && pkt[0] === 0x03 && pkt.subarray(1, 7).toString('latin1') === 'vorbis') {
      parseVorbisCommentBlock(pkt.subarray(7), out);
      break;
    }
    if (pkt.length > 8 && pkt.subarray(0, 8).toString('latin1') === 'OpusTags') {
      parseVorbisCommentBlock(pkt.subarray(8), out);
      break;
    }
  }
  return out;
}

/* ---------------- MP4 / M4A ilst ---------------- */

function readBoxSize(buf, pos, end) {
  if (pos + 8 > end) return null;
  let size = buf.readUInt32BE(pos);
  const type = buf.subarray(pos + 4, pos + 8).toString('latin1');
  let header = 8;
  if (size === 1) {
    if (pos + 16 > end) return null;
    const big = buf.readBigUInt64BE(pos + 8);
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    size = Number(big);
    header = 16;
  } else if (size === 0) {
    size = end - pos;
  }
  if (size < header || pos + size > end) return null;
  return { size, type, header, start: pos + header, end: pos + size };
}

function childBoxes(buf, start, end) {
  const out = [];
  let pos = start;
  let guard = 0;
  while (pos + 8 <= end && guard++ < 4096) {
    const b = readBoxSize(buf, pos, end);
    if (!b) break;
    out.push(b);
    pos = b.end;
  }
  return out;
}

function readDataBoxText(buf, box) {
  // data box 内容：typeIndicator(4) + locale(4) + payload（box.start 已跳过 8 字节盒子头）
  if (box.end - box.start < 16) return { text: '', image: null };
  const typeIndicator = buf.readUInt32BE(box.start) & 0xffffff;
  const payload = buf.subarray(box.start + 8, box.end);
  if (typeIndicator === 13 || typeIndicator === 14 || typeIndicator === 12) {
    if (!payload.length) return { text: '', image: null };
    const mime = typeIndicator === 14 ? 'image/png' : typeIndicator === 12 ? 'image/gif' : 'image/jpeg';
    return { text: '', image: { mime, data: Buffer.from(payload) } };
  }
  if (typeIndicator === 2) return { text: new TextDecoder('utf-16be').decode(payload).replace(/\u0000+$/g, '').trim(), image: null };
  return { text: payload.toString('utf8').replace(/\u0000+$/g, '').trim(), image: null };
}

function parseIlst(buf, box, out) {
  for (const item of childBoxes(buf, box.start, box.end)) {
    const key = item.type;
    for (const child of childBoxes(buf, item.start, item.end)) {
      const { text, image } = readDataBoxText(buf, child);
      if (key === '\u00a9nam' && text && !out.title) out.title = text;
      else if (key === '\u00a9ART' && text) out.artist = out.artist ? `${out.artist} / ${text}` : text;
      else if (key === '\u00a9alb' && text && !out.album) out.album = text;
      else if (key === '\u00a9day' && text && !out.year) out.year = text.slice(0, 4);
      else if (key === 'covr' && image && !out.cover) out.cover = image;
    }
  }
}

function walkMetaChildren(buf, box, out) {
  // meta 是 FullBox：8 字节头 + 4 字节 version/flags
  for (const child of childBoxes(buf, box.start + 4, box.end)) {
    if (child.type === 'ilst') parseIlst(buf, child, out);
    else if (child.type === 'udta') walkUdta(buf, child, out);
  }
}

function walkUdta(buf, box, out) {
  for (const child of childBoxes(buf, box.start, box.end)) {
    if (child.type === 'meta') walkMetaChildren(buf, child, out);
    else if (child.type === 'ilst') parseIlst(buf, child, out);
  }
}

function walkMoov(buf, box, out) {
  for (const child of childBoxes(buf, box.start, box.end)) {
    if (child.type === 'udta') walkUdta(buf, child, out);
    else if (child.type === 'meta') walkMetaChildren(buf, child, out);
  }
}

/** 解析 M4A / MP4 的 ilst 元数据与 covr 封面 */
function parseMp4Tags(buf) {
  const out = { title: '', artist: '', album: '', year: '', cover: null };
  if (!buf || buf.length < 16) return out;
  try {
    const boxes = childBoxes(buf, 0, buf.length);
    for (const b of boxes) {
      if (b.type === 'moov') walkMoov(buf, b, out);
    }
    // 兜底：缓冲从 moov 中间开始（尾部片段）时，直接搜索 moov 盒子
    if (!out.title && !out.cover) {
      const idx = buf.indexOf(Buffer.from('moov', 'latin1'));
      if (idx >= 4) {
        const start = idx - 4;
        const size = buf.readUInt32BE(start);
        if (size >= 8 && start + size <= buf.length) {
          const b = { type: 'moov', start: start + 8, end: start + size };
          walkMoov(buf, b, out);
        }
      }
    }
  } catch { /* 解析失败返回已解析到的字段 */ }
  return out;
}

/* ---------------- WAV RIFF LIST INFO ---------------- */

function parseWavInfo(buf) {
  const out = { title: '', artist: '', album: '', year: '', cover: null };
  if (!buf || buf.length < 12 || buf.subarray(0, 4).toString('latin1') !== 'RIFF') return out;
  const map = { INAM: 'title', IART: 'artist', IPRD: 'album', ICRD: 'year' };
  let pos = 12;
  let guard = 0;
  while (pos + 8 <= buf.length && guard++ < 1024) {
    const id = buf.subarray(pos, pos + 4).toString('latin1');
    const size = buf.readUInt32LE(pos + 4);
    const start = pos + 8;
    if (size < 0 || start + size > buf.length) break;
    if (id === 'LIST' && size >= 4 && buf.subarray(start, start + 4).toString('latin1') === 'INFO') {
      let p = start + 4;
      while (p + 8 <= start + size) {
        const subId = buf.subarray(p, p + 4).toString('latin1');
        const subSize = buf.readUInt32LE(p + 4);
        if (p + 8 + subSize > start + size) break;
        const val = buf.subarray(p + 8, p + 8 + subSize).toString('utf8').replace(/\u0000+$/g, '').trim();
        if (map[subId] && val && !out[map[subId]]) out[map[subId]] = map[subId] === 'year' ? val.slice(0, 4) : val;
        p += 8 + subSize + (subSize & 1);
      }
    }
    pos = start + size + (size & 1);
  }
  return out;
}

/** 从 FLAC 开头的 STREAMINFO 计算时长（毫秒）；不是 FLAC 或数据不足返回 0 */
function flacDurationMs(buf) {
  if (!buf || buf.length < 42 || buf.subarray(0, 4).toString('latin1') !== 'fLaC') return 0;
  try {
    const body = 8; // fLaC(4) + block header(4)
    const hi = buf.readUInt32BE(body + 10);
    const lo = buf.readUInt32BE(body + 14);
    const sampleRate = hi >>> 12;
    const totalSamples = (hi & 0x0f) * 4294967296 + lo;
    if (!(sampleRate > 0) || !(totalSamples > 0)) return 0;
    return Math.round((totalSamples / sampleRate) * 1000);
  } catch {
    return 0;
  }
}

/** 从 WAV 的 fmt（byteRate）与 data 块大小计算时长（毫秒） */
function wavDurationMs(buf) {
  if (!buf || buf.length < 12 || buf.subarray(0, 4).toString('latin1') !== 'RIFF') return 0;
  try {
    let pos = 12;
    let byteRate = 0;
    let dataSize = 0;
    while (pos + 8 <= buf.length) {
      const id = buf.subarray(pos, pos + 4).toString('latin1');
      const size = buf.readUInt32LE(pos + 4);
      if (id === 'fmt ' && pos + 20 <= buf.length) byteRate = buf.readUInt32LE(pos + 16);
      else if (id === 'data') dataSize = size;
      pos += 8 + size + (size & 1);
    }
    if (!(byteRate > 0) || !(dataSize > 0)) return 0;
    return Math.round((dataSize / byteRate) * 1000);
  } catch {
    return 0;
  }
}

module.exports = {
  sniffFormat,
  sniffImageMime,
  parseFlacPicture,
  parseVorbisCommentBlock,
  parseOggTags,
  parseMp4Tags,
  parseWavInfo,
  flacDurationMs,
  wavDurationMs,
};
