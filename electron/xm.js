'use strict';

/**
 * 虾米加密下载文件（.xm）的内置解码器（纯 Node，无第三方依赖）。
 *
 * XM 结构（前 0x10 字节）：
 *   0x00..0x03  魔数 "ifmt"
 *   0x04..0x07  类型 ASCII：' WAV' / 'FLAC' / ' MP3' / ' A4M'
 *   0x08..0x0B  固定 0xFE × 4
 *   0x0C..0x0E  音频解密起始偏移（小端 24bit）
 *   0x0F        解密密钥
 * 音频数据从 0x10 起；相对偏移 < dataOffset 的字节保持原样，
 * >= dataOffset 的字节按 (b - key) ^ 0xff 解密。
 */

const fs = require('fs');
const { Transform } = require('stream');

const MAGIC_HEADER = Buffer.from('ifmt', 'latin1');
const HEADER_LENGTH = 0x10;
const AUDIO_OFFSET = 0x10;

const FILE_TYPE_MAP = {
  ' WAV': 'wav',
  FLAC: 'flac',
  ' MP3': 'mp3',
  ' A4M': 'm4a',
};

function isXmPath(filePath) {
  return /\.xm$/i.test(String(filePath || ''));
}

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

/** 解析前 0x10 字节头部，返回类型、密钥与解密偏移；非法文件抛中文错误 */
function parseXmHeader(head) {
  if (head.length < HEADER_LENGTH) throw new Error('此 XM 文件已损坏');
  if (!head.subarray(0, 4).equals(MAGIC_HEADER)) throw new Error('此 XM 文件已损坏');
  for (let i = 8; i < 12; i++) {
    if (head[i] !== 0xfe) throw new Error('此 XM 文件已损坏');
  }
  const typeText = head.subarray(4, 8).toString('latin1');
  const format = FILE_TYPE_MAP[typeText];
  if (!format) throw new Error('未知的 XM 文件类型');
  const key = head[0x0f];
  const dataOffset = head[0x0c] | (head[0x0d] << 8) | (head[0x0e] << 16);
  return { format, key, dataOffset };
}

/**
 * 按音频相对偏移解密一段数据，返回新 Buffer，不修改入参。
 * 相对偏移 < dataOffset 的字节保持原样，>= dataOffset 的字节解密。
 * @param {{key:number,dataOffset:number}} header readXmHeader 返回的头部状态
 * @param {Buffer} chunk 待解密数据
 * @param {number} audioRelativeOffset chunk 起始处对应的音频相对偏移
 */
function decryptXmChunk(header, chunk, audioRelativeOffset = 0) {
  if (header == null || typeof header.key !== 'number' || typeof header.dataOffset !== 'number') {
    throw new Error('XM 头部状态无效（缺少密钥或解密偏移）');
  }
  const data = Buffer.from(chunk);
  const out = Buffer.allocUnsafe(data.length);
  const { key, dataOffset } = header;
  for (let n = 0; n < data.length; n++) {
    const rel = audioRelativeOffset + n;
    if (rel < dataOffset) {
      out[n] = data[n];
    } else {
      out[n] = ((data[n] - key) & 0xff) ^ 0xff;
    }
  }
  return out;
}

/**
 * 只读取 XM 文件头（前 0x10 字节），不读取音频数据。
 * @returns {{filePath:string,size:number,format:string,key:number,dataOffset:number,audioOffset:number,audioSize:number}}
 */
function readXmHeader(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const head = readAt(fd, HEADER_LENGTH, 0);
    const { format, key, dataOffset } = parseXmHeader(head);
    return {
      filePath,
      size,
      format,
      key,
      dataOffset,
      audioOffset: AUDIO_OFFSET,
      audioSize: Math.max(0, size - AUDIO_OFFSET),
    };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * 创建边读边解密的音频流（支持从任意音频相对偏移 start 开始）。
 * @param {string} filePath
 * @param {{audioOffset:number,key:number,dataOffset:number,audioSize:number}} header readXmHeader 返回的头部状态
 * @param {number} [start] 音频相对起始偏移（含）
 * @param {number} [end] 音频相对结束偏移（含）；省略则读到文件末尾
 */
function createXmStream(filePath, header, start = 0, end = null) {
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
        const out = decryptXmChunk(header, chunk, offset);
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
 * @param {Buffer} buf 完整 XM 文件内容
 * @returns {{format:string,audio:Buffer,key:number,dataOffset:number,audioOffset:number,audioSize:number}}
 */
function decodeXmBuffer(buf) {
  const data = Buffer.from(buf);
  const { format, key, dataOffset } = parseXmHeader(data);
  const audioRaw = data.subarray(AUDIO_OFFSET);
  const audio = decryptXmChunk({ key, dataOffset }, audioRaw, 0);
  return {
    format,
    audio,
    key,
    dataOffset,
    audioOffset: AUDIO_OFFSET,
    audioSize: audio.length,
  };
}

module.exports = {
  MAGIC_HEADER,
  FILE_TYPE_MAP,
  AUDIO_OFFSET,
  isXmPath,
  parseXmHeader,
  decryptXmChunk,
  readXmHeader,
  createXmStream,
  decodeXmBuffer,
};
