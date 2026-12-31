'use strict';

/**
 * 网易云音乐加密下载文件（.ncm）的内置解码器（纯 Node，无原生依赖）。
 *
 * NCM 结构：魔数 "CTENFDAM" → 主密钥（AES-128-ECB + 异或 0x64）→ 元数据
 * （异或 0x63 → Base64 → AES-128-ECB）→ CRC(4) + 保留(5) → 封面长度(4) + 封面 →
 * 音频数据（与位置相关的密钥流异或，可按偏移随机读取）。
 *
 * 解码只在内存 / 流式进行：扫描时只读取文件头拿标题、歌手、专辑、时长、封面与真实格式，
 * 播放时由 studio-local 协议按 Range 边读边解密，不把解密结果落盘。
 */

const fs = require('fs');
const crypto = require('crypto');
const { Transform } = require('stream');

const NCM_MAGIC = Buffer.from('CTENFDAM', 'latin1');
const CORE_KEY = Buffer.from('687A4852416D736F356B496E62617857', 'hex'); // hzHRAmso5kInbaxW
const META_KEY = Buffer.from('2331346C6A6B5F215C5D2630553C2728', 'hex'); // #14ljk_!\]&0U<'(
const KEY_PREFIX = Buffer.from('neteasecloudmusic', 'latin1'); // 17 字节
const META_PREFIX = "163 key(Don't modify):"; // 22 字节
const META_MUSIC_PREFIX = 'music:'; // 6 字节

function isNcmBuffer(buf) {
  return Boolean(buf && buf.length >= 8 && Buffer.from(buf.subarray(0, 8)).equals(NCM_MAGIC));
}

function isNcmPath(filePath) {
  return /\.ncm$/i.test(String(filePath || ''));
}

function aesEcbDecrypt(buf, key) {
  const decipher = crypto.createDecipheriv('aes-128-ecb', key, null);
  decipher.setAutoPadding(true);
  return Buffer.concat([decipher.update(buf), decipher.final()]);
}

/** 主密钥：逐字节异或 0x64 → AES-128-ECB 解密（自动去 PKCS7 填充）→ 去掉 17 字节前缀 */
function decryptKey(encKey) {
  const xored = Buffer.from(encKey);
  for (let i = 0; i < xored.length; i++) xored[i] ^= 0x64;
  const dec = aesEcbDecrypt(xored, CORE_KEY);
  if (dec.length <= KEY_PREFIX.length) throw new Error('NCM 密钥长度异常');
  return Buffer.from(dec.subarray(KEY_PREFIX.length));
}

/** 元数据：逐字节异或 0x63 → 去掉 "163 key(Don't modify):" → Base64 → AES 解密 → 去掉 "music:" → JSON */
function decryptMeta(encMeta) {
  if (!encMeta || !encMeta.length) return null;
  try {
    const xored = Buffer.from(encMeta);
    for (let i = 0; i < xored.length; i++) xored[i] ^= 0x63;
    let text = xored.toString('utf8');
    if (text.startsWith(META_PREFIX)) text = text.slice(META_PREFIX.length);
    const raw = Buffer.from(text, 'base64');
    const dec = aesEcbDecrypt(raw, META_KEY).toString('utf8');
    const jsonText = dec.startsWith(META_MUSIC_PREFIX) ? dec.slice(META_MUSIC_PREFIX.length) : dec;
    const obj = JSON.parse(jsonText);
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

/** 用主密钥生成 256 字节的置换盒（RC4 KSA 变体） */
function buildKeyBox(key) {
  const box = new Uint8Array(256);
  for (let i = 0; i < 256; i++) box[i] = i;
  let c = 0;
  let lastByte = 0;
  let keyOffset = 0;
  const klen = key.length || 1;
  for (let i = 0; i < 256; i++) {
    const swap = box[i];
    c = (swap + lastByte + key[keyOffset]) & 0xff;
    keyOffset += 1;
    if (keyOffset >= klen) keyOffset = 0;
    box[i] = box[c];
    box[c] = swap;
    lastByte = c;
  }
  return box;
}

/**
 * 按音频相对偏移 startIndex 开始异或解密（加解密同一运算），返回新 Buffer。
 * 因为密钥流只依赖位置，任意 Range 都能直接跳到中间解密。
 */
function xorKeystream(data, box, startIndex = 0) {
  const out = Buffer.allocUnsafe(data.length);
  for (let n = 0; n < data.length; n++) {
    const j = (startIndex + n + 1) & 0xff;
    const bj = box[j];
    out[n] = data[n] ^ box[(bj + box[(bj + j) & 0xff]) & 0xff];
  }
  return out;
}

function sniffImageMime(buf) {
  if (!buf || !buf.length) return 'image/jpeg';
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return 'image/jpeg';
}

function mimeForFormat(format) {
  switch (String(format || '').toLowerCase()) {
    case 'mp3': return 'audio/mpeg';
    case 'flac': return 'audio/flac';
    case 'wav': return 'audio/wav';
    case 'm4a': return 'audio/mp4';
    case 'aac': return 'audio/aac';
    case 'ogg': return 'audio/ogg';
    case 'opus': return 'audio/ogg';
    default: return 'application/octet-stream';
  }
}

function normalizeFormat(format) {
  const f = String(format || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return f || 'mp3';
}

/** 把 NCM 内嵌元数据整理成曲库字段 */
function metaToTrackMeta(meta) {
  const m = meta && typeof meta === 'object' ? meta : {};
  let artist = '';
  if (Array.isArray(m.artist)) {
    artist = m.artist
      .map((a) => (Array.isArray(a) ? a[0] : a && typeof a === 'object' ? a.name : a))
      .filter(Boolean)
      .join(' / ');
  } else if (typeof m.artist === 'string') {
    artist = m.artist;
  }
  return {
    title: String(m.musicName || m.title || '').trim(),
    artist: artist.trim(),
    album: String(m.album || '').trim(),
    durationMs: Math.max(0, Number(m.duration) || 0),
    format: normalizeFormat(m.format),
    bitrate: Math.max(0, Number(m.bitrate) || 0),
  };
}

/** 从完整 Buffer 解析 NCM（测试与小文件用） */
function parseNcmBuffer(buf) {
  if (!isNcmBuffer(buf)) throw new Error('不是有效的 NCM 文件');
  let pos = 10; // 魔数 8 + 2 字节保留
  if (pos + 4 > buf.length) throw new Error('NCM 文件不完整');
  const keyLen = buf.readUInt32LE(pos);
  pos += 4;
  if (keyLen <= 0 || pos + keyLen > buf.length) throw new Error('NCM 密钥数据不完整');
  const key = decryptKey(buf.subarray(pos, pos + keyLen));
  pos += keyLen;
  let meta = null;
  if (pos + 4 <= buf.length) {
    const metaLen = buf.readUInt32LE(pos);
    pos += 4;
    if (metaLen > 0 && pos + metaLen <= buf.length) {
      meta = decryptMeta(buf.subarray(pos, pos + metaLen));
      pos += metaLen;
    }
  }
  pos += 4 + 5; // CRC32(4) + 保留(5)
  let cover = null;
  let coverMime = '';
  if (pos + 4 <= buf.length) {
    const coverLen = buf.readUInt32LE(pos);
    pos += 4;
    if (coverLen > 0 && pos + coverLen <= buf.length) {
      cover = Buffer.from(buf.subarray(pos, pos + coverLen));
      coverMime = sniffImageMime(cover);
      pos += coverLen;
    }
  }
  if (pos > buf.length) throw new Error('NCM 封面数据不完整');
  const audio = buf.subarray(pos);
  const keyBox = buildKeyBox(key);
  const audioPlain = xorKeystream(audio, keyBox, 0);
  return { key, keyBox, meta, cover, coverMime, audioOffset: pos, format: normalizeFormat(meta && meta.format), audio: audioPlain };
}

function readAt(fd, length, position) {
  const buf = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const n = fs.readSync(fd, buf, read, length - read, position + read);
    if (!n) break;
    read += n;
  }
  if (read < length) throw new Error('NCM 文件不完整');
  return buf;
}

/**
 * 只读取 NCM 文件头（密钥 / 元数据 / 封面）并返回音频起始偏移与格式，不读取音频数据。
 * @returns {{filePath:string,size:number,key:Buffer,keyBox:Uint8Array,meta:object|null,cover:Buffer|null,coverMime:string,audioOffset:number,format:string}}
 */
function readNcmHeader(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    let pos = 0;
    const head = readAt(fd, 10, 0);
    if (!isNcmBuffer(head)) throw new Error('不是有效的 NCM 文件');
    pos += 10;
    const keyLen = readAt(fd, 4, pos).readUInt32LE(0);
    pos += 4;
    if (keyLen <= 0 || keyLen > 16 * 1024 * 1024 || pos + keyLen > size) throw new Error('NCM 密钥数据不完整');
    const key = decryptKey(readAt(fd, keyLen, pos));
    pos += keyLen;
    let meta = null;
    if (pos + 4 <= size) {
      const metaLen = readAt(fd, 4, pos).readUInt32LE(0);
      pos += 4;
      if (metaLen > 0 && pos + metaLen <= size) {
        if (metaLen <= 4 * 1024 * 1024) meta = decryptMeta(readAt(fd, metaLen, pos));
        pos += metaLen;
      }
    }
    pos += 4 + 5;
    if (pos + 4 > size) throw new Error('NCM 文件头不完整');
    let cover = null;
    let coverMime = '';
    const coverLen = readAt(fd, 4, pos).readUInt32LE(0);
    pos += 4;
    if (coverLen > 0) {
      if (coverLen > 32 * 1024 * 1024 || pos + coverLen > size) throw new Error('NCM 封面数据不完整');
      cover = readAt(fd, coverLen, pos);
      coverMime = sniffImageMime(cover);
      pos += coverLen;
    }
    if (pos >= size) throw new Error('NCM 文件没有音频数据');
    return {
      filePath,
      size,
      key,
      keyBox: buildKeyBox(key),
      meta,
      cover,
      coverMime,
      audioOffset: pos,
      format: normalizeFormat(meta && meta.format),
    };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * 创建边读边解密的音频流（支持从任意音频相对偏移 start 开始）。
 * @param {string} filePath
 * @param {{audioOffset:number,keyBox:Uint8Array}} header
 * @param {number} [start] 音频相对起始偏移
 * @param {number} [end] 音频相对结束偏移（含）
 */
function createNcmAudioStream(filePath, header, start = 0, end = null) {
  const total = header.size - header.audioOffset;
  const last = end === null || end === undefined ? total - 1 : end;
  const source = fs.createReadStream(filePath, { start: header.audioOffset + start, end: header.audioOffset + last });
  let offset = start;
  const box = header.keyBox;
  const transform = new Transform({
    transform(chunk, _enc, cb) {
      try {
        const out = xorKeystream(chunk, box, offset);
        offset += chunk.length;
        cb(null, out);
      } catch (e) {
        cb(e);
      }
    },
  });
  source.on('error', (e) => transform.destroy(e));
  source.pipe(transform);
  return transform;
}

module.exports = {
  NCM_MAGIC,
  isNcmBuffer,
  isNcmPath,
  decryptKey,
  decryptMeta,
  buildKeyBox,
  xorKeystream,
  sniffImageMime,
  mimeForFormat,
  normalizeFormat,
  metaToTrackMeta,
  parseNcmBuffer,
  readNcmHeader,
  createNcmAudioStream,
};
