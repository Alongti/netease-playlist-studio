'use strict';

/**
 * 加密音频解码器统一注册表：把各平台的解密模块（NCM / QMC / KGM / KWM / XM / TM）
 * 收敛成同一套接口，供本地曲库扫描与 studio-local 协议流式播放使用。
 *
 * 统一 Header：{ kind, filePath, format, audioOffset, audioSize, ...各解码器内部状态 }
 * 统一接口：
 *   readDecryptHeader(filePath[, kindHint]) -> header
 *   decryptChunk(header, chunk, audioRelativeOffset) -> Buffer（不修改入参）
 *   createDecryptStream(filePath, header, start, end) -> Node Transform（end 为含端点）
 *   readDecryptedRange(filePath, header, start, length) -> Buffer（同步随机读取并解密）
 */

const fs = require('fs');
const ncm = require('./ncm');
const qmc = require('./qmc');
const kgm = require('./kgm');
const kwm = require('./kwm');
const xm = require('./xm');
const tm = require('./tm');
const audioTags = require('./audio-tags');

const KINDS = ['ncm', 'qmc', 'kgm', 'kwm', 'xm', 'tm'];
const KIND_LABELS = { ncm: 'NCM', qmc: 'QMC', kgm: 'KGM', kwm: 'KWM', xm: 'XM', tm: 'TM' };
const MIME_BY_FORMAT = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wma: 'audio/x-ms-wma',
  aiff: 'audio/aiff',
};

function isEncryptedKind(kind) {
  return KINDS.includes(String(kind || ''));
}

function decoderKindForPath(filePath) {
  if (ncm.isNcmPath(filePath)) return 'ncm';
  if (qmc.isQmcPath(filePath)) return 'qmc';
  if (kgm.isKgmPath(filePath)) return 'kgm';
  if (kwm.isKwmPath(filePath)) return 'kwm';
  if (xm.isXmPath(filePath)) return 'xm';
  if (tm.isTmPath(filePath)) return 'tm';
  return '';
}

function isEncryptedPath(filePath) {
  return Boolean(decoderKindForPath(filePath));
}

function kindLabel(kind) {
  return KIND_LABELS[String(kind || '').toLowerCase()] || String(kind || '').toUpperCase();
}

function mimeForFormat(format) {
  return MIME_BY_FORMAT[String(format || '').toLowerCase()] || 'application/octet-stream';
}

function decryptChunk(header, chunk, audioRelativeOffset = 0) {
  if (!header || !Buffer.isBuffer(chunk)) throw new Error('解密参数不合法');
  switch (header.kind) {
    case 'ncm': return ncm.xorKeystream(chunk, header.keyBox, audioRelativeOffset);
    case 'qmc': return qmc.decryptQmcChunk(header, chunk, audioRelativeOffset);
    case 'kgm': return kgm.decryptKgmChunk(header, chunk, audioRelativeOffset);
    case 'kwm': return kwm.decryptKwmChunk(header, chunk, audioRelativeOffset);
    case 'xm': return xm.decryptXmChunk(header, chunk, audioRelativeOffset);
    case 'tm': return tm.decryptTmChunk(header, chunk, audioRelativeOffset);
    default: throw new Error('不支持的加密音频类型：' + String(header.kind || ''));
  }
}

/** 同步读取音频相对区间 [start, start+length) 并解密 */
function readDecryptedRange(filePath, header, start, length) {
  const total = Math.max(0, Number(header.audioSize) || 0);
  const s = Math.max(0, Math.floor(Number(start) || 0));
  const len = Math.min(Math.max(0, Math.floor(Number(length) || 0)), total - s);
  if (!(len > 0)) return Buffer.alloc(0);
  const fd = fs.openSync(filePath, 'r');
  try {
    const raw = Buffer.alloc(len);
    let read = 0;
    while (read < len) {
      const n = fs.readSync(fd, raw, read, len - read, header.audioOffset + s + read);
      if (!n) break;
      read += n;
    }
    const usable = read < len ? raw.subarray(0, read) : raw;
    return decryptChunk(header, usable, s);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * 读取文件头/尾部必要信息并返回统一 header；format 为空时用解密后的开头字节嗅探补全。
 */
function readDecryptHeader(filePath, kindHint) {
  const kind = String(kindHint || decoderKindForPath(filePath) || '');
  if (!kind) throw new Error('不是受支持的加密音频格式');
  let header;
  if (kind === 'ncm') {
    const h = ncm.readNcmHeader(filePath);
    header = { ...h, kind: 'ncm', audioSize: h.size - h.audioOffset };
  } else if (kind === 'qmc') {
    const h = qmc.readQmcHeader(filePath);
    header = { ...h, kind: 'qmc', audioOffset: h.audioOffset || 0 };
  } else if (kind === 'kgm') {
    header = { ...kgm.readKgmHeader(filePath), kind: 'kgm' };
  } else if (kind === 'kwm') {
    header = { ...kwm.readKwmHeader(filePath), kind: 'kwm' };
  } else if (kind === 'xm') {
    header = { ...xm.readXmHeader(filePath), kind: 'xm' };
  } else if (kind === 'tm') {
    header = { ...tm.readTmHeader(filePath), kind: 'tm' };
  } else {
    throw new Error('不支持的加密音频类型：' + kind);
  }
  if (!(header.audioSize > 0)) throw new Error('加密文件没有可播放的音频数据');
  if (!header.format) {
    try {
      header.format = audioTags.sniffFormat(readDecryptedRange(filePath, header, 0, Math.min(64, header.audioSize))) || '';
    } catch { /* 嗅探失败时保持空格式 */ }
  }
  if (!header.format) header.format = 'mp3';
  return header;
}

/** 创建按 Range 边读边解密的 Node Transform（end 为含端点） */
function createDecryptStream(filePath, header, start = 0, end = null) {
  const last = end === null || end === undefined ? header.audioSize - 1 : end;
  switch (header.kind) {
    case 'ncm': return ncm.createNcmAudioStream(filePath, header, start, last);
    case 'qmc': return qmc.createQmcStream(filePath, header, start, last);
    case 'kgm': return kgm.createKgmStream(filePath, header, start, last);
    case 'kwm': return kwm.createKwmStream(filePath, header, start, last);
    case 'xm': return xm.createXmStream(filePath, header, start, last);
    case 'tm': return tm.createTmStream(filePath, header, start, last);
    default: throw new Error('不支持的加密音频类型：' + String(header.kind || ''));
  }
}

module.exports = {
  KINDS,
  KIND_LABELS,
  isEncryptedKind,
  decoderKindForPath,
  isEncryptedPath,
  kindLabel,
  mimeForFormat,
  decryptChunk,
  readDecryptedRange,
  readDecryptHeader,
  createDecryptStream,
};
