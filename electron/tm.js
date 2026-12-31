'use strict';

/**
 * QQ 音乐 TM 加密下载文件（.tm0 / .tm2 / .tm3 / .tm6）的内置解码器（纯 Node，无第三方依赖）。
 *
 * TM 本质是缺了 ftyp 头的 M4A：把文件前 8 字节替换为
 * [0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]（0x20 为 ftyp box 大端长度）
 * 即可得到标准 m4a；相对偏移 >= 8 的字节保持原样。
 */

const fs = require('fs');
const { Transform } = require('stream');

const TM_HEADER = Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]);
const HEADER_LENGTH = 8;
const AUDIO_OFFSET = 0;

function isTmPath(filePath) {
  return /\.tm(0|2|3|6)$/i.test(String(filePath || ''));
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

/**
 * 按音频相对偏移处理一段数据，返回新 Buffer，不修改入参。
 * 仅相对偏移 0..7 的字节被替换为 TM_HEADER，其余保持原样。
 * @param {object} header 由 readTmHeader / decodeTmBuffer 返回的头部状态（保留参数以统一接口）
 * @param {Buffer} chunk 待处理数据
 * @param {number} audioRelativeOffset chunk 起始处对应的音频相对偏移
 */
function decryptTmChunk(header, chunk, audioRelativeOffset = 0) {
  const data = Buffer.from(chunk);
  const out = Buffer.allocUnsafe(data.length);
  for (let n = 0; n < data.length; n++) {
    const rel = audioRelativeOffset + n;
    if (rel < HEADER_LENGTH) {
      out[n] = TM_HEADER[rel];
    } else {
      out[n] = data[n];
    }
  }
  return out;
}

/**
 * 读取 TM 文件头（仅 stat 与前 8 字节），不整读大文件。
 * @returns {{filePath:string,size:number,format:string,audioOffset:number,audioSize:number,head:Buffer}}
 */
function readTmHeader(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    if (size < HEADER_LENGTH) throw new Error('TM 文件长度不足（至少需要 8 字节）');
    const head = readAt(fd, HEADER_LENGTH, 0);
    return {
      filePath,
      size,
      format: 'm4a',
      audioOffset: AUDIO_OFFSET,
      audioSize: size,
      head: Buffer.from(head),
    };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * 创建边读边处理的音频流（支持从任意文件偏移 start 开始）。
 * @param {string} filePath
 * @param {{audioOffset:number,audioSize:number}} header readTmHeader 返回的头部状态
 * @param {number} [start] 音频相对起始偏移（含）
 * @param {number} [end] 音频相对结束偏移（含）；省略则读到文件末尾
 */
function createTmStream(filePath, header, start = 0, end = null) {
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
        const out = decryptTmChunk(header, chunk, offset);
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
 * 整段处理（测试 / 小文件用），不修改入参。
 * @param {Buffer} buf 完整 TM 文件内容
 * @returns {{format:string,audio:Buffer,audioOffset:number,audioSize:number}}
 */
function decodeTmBuffer(buf) {
  const data = Buffer.from(buf);
  if (data.length < HEADER_LENGTH) throw new Error('TM 文件长度不足（至少需要 8 字节）');
  const audio = Buffer.from(data);
  for (let i = 0; i < HEADER_LENGTH; i++) audio[i] = TM_HEADER[i];
  return {
    format: 'm4a',
    audio,
    audioOffset: AUDIO_OFFSET,
    audioSize: audio.length,
  };
}

module.exports = {
  TM_HEADER,
  HEADER_LENGTH,
  isTmPath,
  decryptTmChunk,
  readTmHeader,
  createTmStream,
  decodeTmBuffer,
};
