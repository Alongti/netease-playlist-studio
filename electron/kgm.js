'use strict';

/**
 * 酷狗音乐加密下载文件（.kgm / .kgma / .vpr）的内置解码器（纯 Node，无第三方依赖）。
 *
 * 算法移植自 unlock-music 的 src/decrypt/kgm.ts：
 *  - 文件头 16 字节魔数（KgmHeader / VprHeader）；
 *  - 0x10 起 UInt32LE 为音频起始偏移 headerLen；
 *  - 0x1c..0x2c 共 16 字节参与构造 17 字节密钥 key1（末字节固定为 0）；
 *  - 解密：med8 = key1[pos%17] ^ cipherByte；med8 ^= (med8 & 0xf) << 4；
 *    msk8 = MaskV2PreDef[pos % 272] ^ MaskV2[pos >> 4]；msk8 ^= (msk8 & 0xf) << 4；
 *    plain = med8 ^ msk8；vpr 再额外异或 VprMaskDiff[pos % 17]。
 *
 * 掩码二进制来自 unlock-music 仓库 public/static/kgm.mask（MaskV2），惰性读取
 * electron/vendor/kgm-mask.bin；只读文件头与必要音频片段做格式嗅探，不解密整文件。
 */

const fs = require('fs');
const path = require('path');
const { Transform } = require('stream');

// prettier-ignore
const KGM_HEADER = Buffer.from([
  0x7c, 0xd5, 0x32, 0xeb, 0x86, 0x02, 0x7f, 0x4b,
  0xa8, 0xaf, 0xa6, 0x8e, 0x0f, 0xff, 0x99, 0x14,
]);
// prettier-ignore
const VPR_HEADER = Buffer.from([
  0x05, 0x28, 0xbc, 0x96, 0xe9, 0xe4, 0x5a, 0x43,
  0x91, 0xaa, 0xbd, 0xd0, 0x7a, 0xf5, 0x36, 0x31,
]);
// prettier-ignore
const VPR_MASK_DIFF = Buffer.from([
  0x25, 0xdf, 0xe8, 0xa6, 0x75, 0x1e, 0x75, 0x0e,
  0x2f, 0x80, 0xf3, 0x2d, 0xb8, 0xb6, 0xe3, 0x11,
  0x00,
]);
// prettier-ignore
const MASK_PRE_DEF = Buffer.from([
  0xb8, 0xd5, 0x3d, 0xb2, 0xe9, 0xaf, 0x78, 0x8c,
  0x83, 0x33, 0x71, 0x51, 0x76, 0xa0, 0xcd, 0x37,
  0x2f, 0x3e, 0x35, 0x8d, 0xa9, 0xbe, 0x98, 0xb7,
  0xe7, 0x8c, 0x22, 0xce, 0x5a, 0x61, 0xdf, 0x68,
  0x69, 0x89, 0xfe, 0xa5, 0xb6, 0xde, 0xa9, 0x77,
  0xfc, 0xc8, 0xbd, 0xbd, 0xe5, 0x6d, 0x3e, 0x5a,
  0x36, 0xef, 0x69, 0x4e, 0xbe, 0xe1, 0xe9, 0x66,
  0x1c, 0xf3, 0xd9, 0x02, 0xb6, 0xf2, 0x12, 0x9b,
  0x44, 0xd0, 0x6f, 0xb9, 0x35, 0x89, 0xb6, 0x46,
  0x6d, 0x73, 0x82, 0x06, 0x69, 0xc1, 0xed, 0xd7,
  0x85, 0xc2, 0x30, 0xdf, 0xa2, 0x62, 0xbe, 0x79,
  0x2d, 0x62, 0x62, 0x3d, 0x0d, 0x7e, 0xbe, 0x48,
  0x89, 0x23, 0x02, 0xa0, 0xe4, 0xd5, 0x75, 0x51,
  0x32, 0x02, 0x53, 0xfd, 0x16, 0x3a, 0x21, 0x3b,
  0x16, 0x0f, 0xc3, 0xb2, 0xbb, 0xb3, 0xe2, 0xba,
  0x3a, 0x3d, 0x13, 0xec, 0xf6, 0x01, 0x45, 0x84,
  0xa5, 0x70, 0x0f, 0x93, 0x49, 0x0c, 0x64, 0xcd,
  0x31, 0xd5, 0xcc, 0x4c, 0x07, 0x01, 0x9e, 0x00,
  0x1a, 0x23, 0x90, 0xbf, 0x88, 0x1e, 0x3b, 0xab,
  0xa6, 0x3e, 0xc4, 0x73, 0x47, 0x10, 0x7e, 0x3b,
  0x5e, 0xbc, 0xe3, 0x00, 0x84, 0xff, 0x09, 0xd4,
  0xe0, 0x89, 0x0f, 0x5b, 0x58, 0x70, 0x4f, 0xfb,
  0x65, 0xd8, 0x5c, 0x53, 0x1b, 0xd3, 0xc8, 0xc6,
  0xbf, 0xef, 0x98, 0xb0, 0x50, 0x4f, 0x0f, 0xea,
  0xe5, 0x83, 0x58, 0x8c, 0x28, 0x2c, 0x84, 0x67,
  0xcd, 0xd0, 0x9e, 0x47, 0xdb, 0x27, 0x50, 0xca,
  0xf4, 0x63, 0x63, 0xe8, 0x97, 0x7f, 0x1b, 0x4b,
  0x0c, 0xc2, 0xc1, 0x21, 0x4c, 0xcc, 0x58, 0xf5,
  0x94, 0x52, 0xa3, 0xf3, 0xd3, 0xe0, 0x68, 0xf4,
  0x00, 0x23, 0xf3, 0x5e, 0x0a, 0x7b, 0x93, 0xdd,
  0xab, 0x12, 0xb2, 0x13, 0xe8, 0x84, 0xd7, 0xa7,
  0x9f, 0x0f, 0x32, 0x4c, 0x55, 0x1d, 0x04, 0x36,
  0x52, 0xdc, 0x03, 0xf3, 0xf9, 0x4e, 0x42, 0xe9,
  0x3d, 0x61, 0xef, 0x7c, 0xb6, 0xb3, 0x93, 0x50,
]);

const MASK_FILE = path.join(__dirname, 'vendor', 'kgm-mask.bin');
const HEADER_KEY_OFFSET = 0x1c;
const HEADER_KEY_LENGTH = 16; // 0x2c - 0x1c，key1 第 17 字节固定为 0
const KEY1_LENGTH = 17;

let maskCache = null;
let maskLoadError = null;

/** 惰性读取并校验 MaskV2 掩码二进制；读不到或内容是 HTML/JSON 时抛明确中文错误。 */
function loadMask() {
  if (maskCache) return maskCache;
  if (maskLoadError) throw maskLoadError;
  let raw;
  try {
    raw = fs.readFileSync(MASK_FILE);
  } catch (e) {
    maskLoadError = new Error(`读取酷狗掩码文件失败：${MASK_FILE}（${e.message}）`);
    throw maskLoadError;
  }
  if (!raw || raw.length === 0) {
    maskLoadError = new Error(`酷狗掩码文件为空：${MASK_FILE}`);
    throw maskLoadError;
  }
  const first = raw[0];
  // 拒绝 GitHub/GitLab 404 返回的 JSON（'{'）或错误页 HTML（'<'）
  if (first === 0x7b || first === 0x3c) {
    maskLoadError = new Error(`酷狗掩码文件不是有效二进制（疑似 HTML/JSON 响应）：${MASK_FILE}`);
    throw maskLoadError;
  }
  maskCache = raw;
  return maskCache;
}

/** GetMask(pos) = MaskV2PreDef[pos % 272] ^ MaskV2[pos >> 4]；超出掩码长度按 0 处理。 */
function getMaskByte(pos) {
  const mask = loadMask();
  const pre = MASK_PRE_DEF[pos % MASK_PRE_DEF.length];
  const idx = pos >> 4;
  const v2 = idx < mask.length ? mask[idx] : 0;
  return pre ^ v2;
}

/** 高低半字节互换：x ^= (x & 0xf) << 4（该变换自反）。 */
function swapNibble(x) {
  return x ^ ((x & 0xf) << 4);
}

function isKgmPath(filePath) {
  return /\.(kgm|kgma|vpr)$/i.test(String(filePath || ''));
}

function kindFromExt(filePath) {
  const ext = String(filePath || '').match(/\.([^.]+)$/i);
  const e = ext ? ext[1].toLowerCase() : '';
  if (e === 'vpr') return 'vpr';
  if (e === 'kgma') return 'kgma';
  if (e === 'kgm') return 'kgm';
  return '';
}

function bufferHasPrefix(buf, prefix) {
  if (prefix.length > buf.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (buf[i] !== prefix[i]) return false;
  }
  return true;
}

/** 格式魔数嗅探（对齐 unlock-music SniffAudioExt，另补 MP3 帧同步）。 */
function sniffAudioFormat(buf) {
  if (!buf || buf.length === 0) return 'mp3';
  if (buf.length >= 3 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return 'mp3'; // ID3
  if (buf.length >= 4 && buf[0] === 0x66 && buf[1] === 0x4c && buf[2] === 0x61 && buf[3] === 0x43) return 'flac'; // fLaC
  if (buf.length >= 4 && buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return 'ogg'; // OggS
  if (buf.length >= 8 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) return 'm4a'; // ftyp
  if (buf.length >= 4 && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'wav'; // RIFF
  if (
    buf.length >= 16 &&
    buf[0] === 0x30 && buf[1] === 0x26 && buf[2] === 0xb2 && buf[3] === 0x75 &&
    buf[4] === 0x8e && buf[5] === 0x66 && buf[6] === 0xcf && buf[7] === 0x11 &&
    buf[8] === 0xa6 && buf[9] === 0xd9 && buf[10] === 0x00 && buf[11] === 0xaa &&
    buf[12] === 0x00 && buf[13] === 0x62 && buf[14] === 0xce && buf[15] === 0x6c
  ) return 'wma';
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1] === 0xf1 || buf[1] === 0xf9)) return 'aac';
  if (buf.length >= 4 && buf[0] === 0x46 && buf[1] === 0x52 && buf[2] === 0x4d && buf[3] === 0x38) return 'dff'; // FRM8
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3'; // MP3 帧同步
  return 'mp3';
}

function audioMimeType(format) {
  switch (String(format || '').toLowerCase()) {
    case 'mp3': return 'audio/mpeg';
    case 'flac': return 'audio/flac';
    case 'm4a': return 'audio/mp4';
    case 'ogg': return 'audio/ogg';
    case 'wma': return 'audio/x-ms-wma';
    case 'wav': return 'audio/x-wav';
    case 'aac': return 'audio/aac';
    case 'dff': return 'audio/x-dff';
    default: return 'application/octet-stream';
  }
}

/** 由原始文件头 Buffer 构造 key1（17 字节，末字节 0）并校验魔数。 */
function parseHeader(head, size, kindHint) {
  if (head.length < 0x2c) throw new Error('酷狗加密文件头不完整');
  const kind = kindHint || (bufferHasPrefix(head, VPR_HEADER) ? 'vpr' : 'kgm');
  if (kind === 'vpr') {
    if (!bufferHasPrefix(head, VPR_HEADER)) throw new Error('不是有效的 vpr 文件（魔数不匹配）');
  } else if (!bufferHasPrefix(head, KGM_HEADER)) {
    throw new Error('不是有效的 kgm/kgma 文件（魔数不匹配）');
  }
  const headerLen = head.readUInt32LE(0x10);
  if (!Number.isSafeInteger(headerLen) || headerLen <= 0 || headerLen > size) {
    throw new Error('酷狗文件头长度异常');
  }
  const audioSize = size - headerLen;
  if (audioSize <= 0) throw new Error('酷狗文件没有音频数据');
  const key1 = Buffer.alloc(KEY1_LENGTH, 0);
  head.copy(key1, 0, HEADER_KEY_OFFSET, HEADER_KEY_OFFSET + HEADER_KEY_LENGTH);
  return { kind, headerLen, audioOffset: headerLen, audioSize, key1 };
}

/**
 * 解密一段音频数据（不修改入参）。
 * @param {{kind:string,key1:Buffer}} header 由 readKgmHeader / decodeKgmBuffer 返回
 * @param {Buffer} chunk 加密音频片段
 * @param {number} audioRelativeOffset 该片段在音频中的相对起始偏移
 * @returns {Buffer} 解密后的新 Buffer
 */
function decryptKgmChunk(header, chunk, audioRelativeOffset = 0) {
  if (!header || !header.key1) throw new Error('缺少酷狗文件头信息');
  if (!Buffer.isBuffer(chunk)) throw new Error('待解密数据必须是 Buffer');
  const offset = Number(audioRelativeOffset) || 0;
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('音频相对偏移非法');
  const out = Buffer.allocUnsafe(chunk.length);
  const isVpr = header.kind === 'vpr';
  const key1 = header.key1;
  for (let n = 0; n < chunk.length; n += 1) {
    const pos = offset + n;
    let med8 = key1[pos % KEY1_LENGTH] ^ chunk[n];
    med8 = swapNibble(med8);
    let msk8 = getMaskByte(pos);
    msk8 = swapNibble(msk8);
    let plain = med8 ^ msk8;
    if (isVpr) plain ^= VPR_MASK_DIFF[pos % KEY1_LENGTH];
    out[n] = plain & 0xff;
  }
  return out;
}

/**
 * 只读文件头与音频开头少量字节，返回音频起始偏移、大小与嗅探格式，不读取整文件。
 * @returns {Promise<object>}
 */
function readKgmHeader(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const size = fs.fstatSync(fd).size;
    const head = Buffer.alloc(0x2c);
    let read = 0;
    while (read < head.length) {
      const n = fs.readSync(fd, head, read, head.length - read, read);
      if (!n) break;
      read += n;
    }
    const kindHint = kindFromExt(filePath);
    const parsed = parseHeader(head.subarray(0, read), size, kindHint);

    // 嗅探格式：解密音频开头少量字节（不足整段时按实际长度）。
    const probeLen = Math.min(parsed.audioSize, 4096);
    let format = 'mp3';
    if (probeLen > 0) {
      const probe = Buffer.alloc(probeLen);
      let p = 0;
      while (p < probeLen) {
        const n = fs.readSync(fd, probe, p, probeLen - p, parsed.audioOffset + p);
        if (!n) break;
        p += n;
      }
      const plain = decryptKgmChunk(parsed, probe.subarray(0, p), 0);
      format = sniffAudioFormat(plain);
    }
    return {
      filePath,
      kind: parsed.kind,
      format,
      audioOffset: parsed.audioOffset,
      audioSize: parsed.audioSize,
      size,
      headerLen: parsed.headerLen,
      key1: parsed.key1,
    };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * 创建边读边解密的音频流（支持任意音频相对偏移；end 为含端点）。
 * @param {string} filePath
 * @param {{audioOffset:number,audioSize:number,kind:string,key1:Buffer}} header
 * @param {number} [start] 音频相对起始偏移
 * @param {number} [end] 音频相对结束偏移（含）
 * @returns {Transform}
 */
function createKgmStream(filePath, header, start = 0, end = null) {
  if (!header || !Number.isSafeInteger(header.audioOffset)) throw new Error('缺少酷狗文件头信息');
  const total = header.audioSize;
  const first = Number(start) || 0;
  if (first < 0 || first >= total) throw new Error('读取起始偏移超出音频范围');
  const last = end === null || end === undefined ? total - 1 : Number(end);
  if (last < first || last >= total) throw new Error('读取结束偏移超出音频范围');
  const source = fs.createReadStream(filePath, {
    start: header.audioOffset + first,
    end: header.audioOffset + last,
  });
  let offset = first;
  const transform = new Transform({
    transform(chunk, _enc, cb) {
      try {
        const out = decryptKgmChunk(header, chunk, offset);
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
 * 整段解密（测试 / 小文件用）。
 * @param {Buffer} buf 完整加密文件 Buffer
 * @param {string} [filePathHint] 用于判定 kgm/kgma 后缀
 * @returns {{format:string,audio:Buffer,kind:string,audioOffset:number,audioSize:number,headerLen:number,key1:Buffer}}
 */
function decodeKgmBuffer(buf, filePathHint = '') {
  if (!Buffer.isBuffer(buf)) throw new Error('待解密数据必须是 Buffer');
  const parsed = parseHeader(buf, buf.length, kindFromExt(filePathHint));
  const audio = decryptKgmChunk(parsed, buf.subarray(parsed.audioOffset, buf.length), 0);
  const format = sniffAudioFormat(audio);
  return {
    format,
    audio,
    kind: parsed.kind,
    audioOffset: parsed.audioOffset,
    audioSize: parsed.audioSize,
    headerLen: parsed.headerLen,
    key1: parsed.key1,
  };
}

module.exports = {
  KGM_HEADER,
  VPR_HEADER,
  VPR_MASK_DIFF,
  MASK_PRE_DEF,
  MASK_FILE,
  isKgmPath,
  sniffAudioFormat,
  audioMimeType,
  loadMask,
  getMaskByte,
  decryptKgmChunk,
  readKgmHeader,
  createKgmStream,
  decodeKgmBuffer,
};
