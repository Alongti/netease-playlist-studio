'use strict';

/**
 * 酷我加密下载文件（.kwm）的内置解码器（纯 Node，无第三方依赖）。
 *
 * KWM 结构：魔数 "yeelion-kuwo-tme"（16 字节）→ 保留区（0x10..0x18）→
 * 8 字节文件密钥（u64LE，0x18..0x20）→ 保留区（0x20..0x400）→ 音频数据（0x400 起）。
 *
 * 密钥流程：把 8 字节密钥按小端转成十进制字符串；trimKey 后与预置密钥
 * "MoOtOiTvINGwd2E6n0E1i7L5t2IoOoNk" 逐字符 charCode XOR，得到 32 字节掩码；
 * 音频逐字节 XOR 掩码[相对偏移 % 32]。
 *
 * 解码只在内存 / 流式进行：readKwmHeader 只读取魔数、密钥与音频开头少量字节做格式嗅探，
 * 播放时由 createKwmStream 按 Range 边读边解密，不把解密结果落盘。
 */

const fs = require('fs');
const { Transform } = require('stream');

const MAGIC_HEADER = Buffer.from('yeelion-kuwo-tme', 'latin1');
const PRE_DEFINED_KEY = 'MoOtOiTvINGwd2E6n0E1i7L5t2IoOoNk';
const KEY_REGION_OFFSET = 0x18;
const KEY_REGION_LENGTH = 8;
const AUDIO_OFFSET = 0x400;
const MASK_LENGTH = 32;
const SNIFF_LENGTH = 32;

function isKwmPath(filePath) {
  return /\.kwm$/i.test(String(filePath || ''));
}

/** trimKey：长度 >32 取前 32；<32 用原串自身补齐到 32；=32 不变 */
function trimKey(keyRaw) {
  let out = String(keyRaw || '');
  if (out.length > MASK_LENGTH) {
    out = out.slice(0, MASK_LENGTH);
  } else if (out.length < MASK_LENGTH) {
    out = out.padEnd(MASK_LENGTH, out);
  }
  return out;
}

/** 由 8 字节密钥生成 32 字节异或掩码 */
function createMaskFromKey(keyBytes) {
  const keyView = Buffer.from(keyBytes);
  const keyStr = keyView.readBigUInt64LE(0).toString();
  const trimmed = trimKey(keyStr);
  const mask = Buffer.alloc(MASK_LENGTH);
  for (let i = 0; i < MASK_LENGTH; i++) {
    mask[i] = PRE_DEFINED_KEY.charCodeAt(i) ^ trimmed.charCodeAt(i);
  }
  return mask;
}

/** 从解密后的音频开头嗅探真实格式 */
function sniffKwmFormat(buf) {
  if (!buf || !buf.length) return '';
  const head4 = buf.length >= 4 ? buf.subarray(0, 4).toString('latin1') : '';
  if (head4 === 'fLaC') return 'flac';
  if (head4 === 'OggS') return 'ogg';
  if (head4 === 'RIFF') return 'wav';
  if (buf.length >= 3 && head4.slice(0, 3) === 'ID3') return 'mp3';
  // ADTS AAC：同步字 0xFFF 且 layer 位为 00（需先于通用 MP3 帧同步判断）
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) return 'aac';
  // MP3 帧同步：0xFFE / 0xFFF 且 layer 位非 00
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3';
  // MP4 / M4A：box 长度(4) + 'ftyp'(4)
  if (buf.length >= 8 && buf.subarray(4, 8).toString('latin1') === 'ftyp') return 'm4a';
  return '';
}

/** 只读取 fd 上指定区间的字节（不足则读到 EOF） */
function readAt(fd, length, position) {
  const buf = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const n = fs.readSync(fd, buf, read, length - read, position + read);
    if (!n) break;
    read += n;
  }
  if (read < length) return buf.subarray(0, read);
  return buf;
}

/**
 * 按音频相对偏移解密一段数据，返回新 Buffer，不修改入参。
 * @param {{mask:Buffer}} header 由 readKwmHeader / decodeKwmBuffer 返回的头部状态
 * @param {Buffer} chunk 待解密数据
 * @param {number} audioRelativeOffset chunk 起始处对应的音频相对偏移
 */
function decryptKwmChunk(header, chunk, audioRelativeOffset = 0) {
  const mask = header && header.mask;
  if (!mask || mask.length !== MASK_LENGTH) throw new Error('KWM 头部状态无效（缺少异或掩码）');
  const data = Buffer.from(chunk);
  const out = Buffer.allocUnsafe(data.length);
  for (let n = 0; n < data.length; n++) {
    out[n] = data[n] ^ mask[(audioRelativeOffset + n) % MASK_LENGTH];
  }
  return out;
}

/**
 * 读取 KWM 文件头（魔数、密钥、格式嗅探），不整读大文件。
 * @returns {{filePath:string,size:number,mask:Buffer,audioOffset:number,audioSize:number,format:string}}
 */
function readKwmHeader(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    if (size < KEY_REGION_OFFSET + KEY_REGION_LENGTH) throw new Error('KWM 文件长度不足');
    const head = readAt(fd, KEY_REGION_OFFSET + KEY_REGION_LENGTH, 0);
    if (!head.subarray(0, MAGIC_HEADER.length).equals(MAGIC_HEADER)) {
      throw new Error('不是有效的 KWM 文件（魔数校验失败）');
    }
    if (size <= AUDIO_OFFSET) throw new Error('KWM 文件没有音频数据');
    const keyBytes = head.subarray(KEY_REGION_OFFSET, KEY_REGION_OFFSET + KEY_REGION_LENGTH);
    const mask = createMaskFromKey(keyBytes);
    const sniffRaw = readAt(fd, Math.min(SNIFF_LENGTH, size - AUDIO_OFFSET), AUDIO_OFFSET);
    const sniffPlain = sniffRaw.length ? decryptKwmChunk({ mask }, sniffRaw, 0) : Buffer.alloc(0);
    const format = sniffKwmFormat(sniffPlain) || 'mp3';
    return {
      filePath,
      size,
      mask,
      audioOffset: AUDIO_OFFSET,
      audioSize: size - AUDIO_OFFSET,
      format,
    };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * 创建边读边解密的音频流（支持从任意音频相对偏移 start 开始）。
 * @param {string} filePath
 * @param {{audioOffset:number,mask:Buffer}} header readKwmHeader 返回的头部状态
 * @param {number} [start] 音频相对起始偏移（含）
 * @param {number} [end] 音频相对结束偏移（含）；省略则读到文件末尾
 */
function createKwmStream(filePath, header, start = 0, end = null) {
  const total = header.audioSize;
  const last = end === null || end === undefined ? total - 1 : end;
  const source = fs.createReadStream(filePath, {
    start: header.audioOffset + start,
    end: header.audioOffset + last,
  });
  let offset = start;
  const transform = new Transform({
    transform(chunk, _enc, cb) {
      try {
        const out = decryptKwmChunk(header, chunk, offset);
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

/**
 * 整段解密（测试 / 小文件用），不修改入参。
 * @param {Buffer} buf 完整 KWM 文件内容
 * @returns {{format:string,audio:Buffer,audioOffset:number,audioSize:number,mask:Buffer}}
 */
function decodeKwmBuffer(buf) {
  const data = Buffer.from(buf);
  if (data.length < KEY_REGION_OFFSET + KEY_REGION_LENGTH) throw new Error('KWM 文件长度不足');
  if (!data.subarray(0, MAGIC_HEADER.length).equals(MAGIC_HEADER)) {
    throw new Error('不是有效的 KWM 文件（魔数校验失败）');
  }
  if (data.length <= AUDIO_OFFSET) throw new Error('KWM 文件没有音频数据');
  const keyBytes = data.subarray(KEY_REGION_OFFSET, KEY_REGION_OFFSET + KEY_REGION_LENGTH);
  const mask = createMaskFromKey(keyBytes);
  const audioRaw = data.subarray(AUDIO_OFFSET);
  const audio = decryptKwmChunk({ mask }, audioRaw, 0);
  const format = sniffKwmFormat(audio) || 'mp3';
  return {
    format,
    audio,
    audioOffset: AUDIO_OFFSET,
    audioSize: audio.length,
    mask,
  };
}

module.exports = {
  MAGIC_HEADER,
  PRE_DEFINED_KEY,
  AUDIO_OFFSET,
  isKwmPath,
  trimKey,
  createMaskFromKey,
  sniffKwmFormat,
  decryptKwmChunk,
  readKwmHeader,
  createKwmStream,
  decodeKwmBuffer,
};
