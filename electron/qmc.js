'use strict';

/**
 * QQ 音乐 QMC（v1 / v2）内置解码器（纯 Node，无原生依赖）。
 *
 * 按 unlock-music 的 JS 算法逐行移植：
 *  - v1 静态密钥（staticCipherBox 位置相关异或）
 *  - v2 短密钥 Map 密码（派生密钥 ≤300 字节）
 *  - v2 长密钥 RC4 密码（派生密钥 >300 字节；首段 0x80，分段 5120）
 *  - EKey 派生：Base64 → 8 字节头 + Tencent TEA-CBC（交错 simpleMakeKey(106,8) 生成的 16 字节密钥）
 *  - 尾部封装判定：QTag（big-endian keySize，内嵌 EKey + songId）/ 传统 LE keySize / STag
 *
 * 解码只在内存 / 流式进行：readQmcHeader 只读文件尾与密钥片段，不把整首音频读进内存；
 * 播放时由 createQmcStream 按 Range 边读边解密。
 */

const fs = require('fs');
const { Transform } = require('stream');

// ---------------------------------------------------------------------------
// 扩展名 → 默认音频格式（对应 unlock-music HandlerMap）
// ---------------------------------------------------------------------------

const EXT_FORMAT_MAP = {
  qmc0: 'mp3',
  qmc2: 'ogg',
  qmc3: 'mp3',
  qmcflac: 'flac',
  qmcogg: 'ogg',
  // qmcra：旧 RealAudio 类封装，缺乏可靠依据，返回空串由调用方按嗅探结果兜底
  qmcra: '',
  // qmca：合理推断为 AAC / MP4 容器（m4a）
  qmca: 'm4a',
  bkcmp3: 'mp3',
  bkcflac: 'flac',
  tkm: 'm4a',
  mflac: 'flac',
  mflac0: 'flac',
  mflac1: 'flac',
  mgg: 'ogg',
  mgg0: 'ogg',
  mgg1: 'ogg',
  mggl: 'ogg',
};

function extOf(filePath) {
  const s = String(filePath || '');
  const dot = s.lastIndexOf('.');
  if (dot < 0) return '';
  return s.slice(dot + 1).toLowerCase();
}

/** 判断路径是否为支持的 QMC 封装扩展名（大小写不敏感）。 */
function isQmcPath(filePath) {
  return Object.prototype.hasOwnProperty.call(EXT_FORMAT_MAP, extOf(filePath));
}

/** 按扩展名返回默认音频格式；未知扩展名返回空串。 */
function qmcFormatForPath(filePath) {
  return EXT_FORMAT_MAP[extOf(filePath)] || '';
}

// ---------------------------------------------------------------------------
// 音频头嗅探（与 unlock-music SniffAudioExt 对齐，用于兜底判定真实格式）
// ---------------------------------------------------------------------------

function sniffAudioExt(data, fallback = '') {
  if (!data || data.length < 4) return fallback;
  if (data[0] === 0x49 && data[1] === 0x44 && data[2] === 0x33) return 'mp3'; // ID3
  if (data[0] === 0x66 && data[1] === 0x4c && data[2] === 0x61 && data[3] === 0x43) return 'flac';
  if (data[0] === 0x4f && data[1] === 0x67 && data[2] === 0x67 && data[3] === 0x53) return 'ogg';
  if (data.length >= 8 && data[4] === 0x66 && data[5] === 0x74 && data[6] === 0x79 && data[7] === 0x70) return 'm4a';
  if (data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46) return 'wav';
  if (data[0] === 0xff && (data[1] === 0xf1 || data[1] === 0xf9)) return 'aac';
  return fallback;
}

// ---------------------------------------------------------------------------
// TEA（Tencent TEA，32 轮，大端；移植自 unlock-music utils/tea.ts）
// ---------------------------------------------------------------------------

class TeaCipher {
  static BlockSize = 8;
  static KeySize = 16;
  static delta = 0x9e3779b9;
  static numRounds = 64;

  constructor(key, rounds = TeaCipher.numRounds) {
    if (key.length !== 16) throw new Error('TEA 密钥长度必须为 16 字节');
    if ((rounds & 1) !== 0) throw new Error('TEA 轮数必须为偶数');
    const view = new DataView(key.buffer, key.byteOffset, key.length);
    this.k0 = view.getUint32(0, false);
    this.k1 = view.getUint32(4, false);
    this.k2 = view.getUint32(8, false);
    this.k3 = view.getUint32(12, false);
    this.rounds = rounds;
  }

  encrypt(dst, src) {
    let v0 = src.getUint32(0, false);
    let v1 = src.getUint32(4, false);
    let sum = 0;
    for (let i = 0; i < this.rounds / 2; i++) {
      sum = sum + TeaCipher.delta;
      v0 += ((v1 << 4) + this.k0) ^ (v1 + sum) ^ ((v1 >>> 5) + this.k1);
      v1 += ((v0 << 4) + this.k2) ^ (v0 + sum) ^ ((v0 >>> 5) + this.k3);
    }
    dst.setUint32(0, v0, false);
    dst.setUint32(4, v1, false);
  }

  decrypt(dst, src) {
    let v0 = src.getUint32(0, false);
    let v1 = src.getUint32(4, false);
    let sum = (TeaCipher.delta * this.rounds) / 2;
    for (let i = 0; i < this.rounds / 2; i++) {
      v1 -= ((v0 << 4) + this.k2) ^ (v0 + sum) ^ ((v0 >>> 5) + this.k3);
      v0 -= ((v1 << 4) + this.k0) ^ (v1 + sum) ^ ((v1 >>> 5) + this.k1);
      sum -= TeaCipher.delta;
    }
    dst.setUint32(0, v0, false);
    dst.setUint32(4, v1, false);
  }
}

// ---------------------------------------------------------------------------
// 流密码：静态 / Map / RC4（移植自 unlock-music qmc_cipher.ts）
// ---------------------------------------------------------------------------

class QmcStaticCipher {
  // prettier-ignore
  static staticCipherBox = Uint8Array.from([
    0x77, 0x48, 0x32, 0x73, 0xDE, 0xF2, 0xC0, 0xC8, //0x00
    0x95, 0xEC, 0x30, 0xB2, 0x51, 0xC3, 0xE1, 0xA0, //0x08
    0x9E, 0xE6, 0x9D, 0xCF, 0xFA, 0x7F, 0x14, 0xD1, //0x10
    0xCE, 0xB8, 0xDC, 0xC3, 0x4A, 0x67, 0x93, 0xD6, //0x18
    0x28, 0xC2, 0x91, 0x70, 0xCA, 0x8D, 0xA2, 0xA4, //0x20
    0xF0, 0x08, 0x61, 0x90, 0x7E, 0x6F, 0xA2, 0xE0, //0x28
    0xEB, 0xAE, 0x3E, 0xB6, 0x67, 0xC7, 0x92, 0xF4, //0x30
    0x91, 0xB5, 0xF6, 0x6C, 0x5E, 0x84, 0x40, 0xF7, //0x38
    0xF3, 0x1B, 0x02, 0x7F, 0xD5, 0xAB, 0x41, 0x89, //0x40
    0x28, 0xF4, 0x25, 0xCC, 0x52, 0x11, 0xAD, 0x43, //0x48
    0x68, 0xA6, 0x41, 0x8B, 0x84, 0xB5, 0xFF, 0x2C, //0x50
    0x92, 0x4A, 0x26, 0xD8, 0x47, 0x6A, 0x7C, 0x95, //0x58
    0x61, 0xCC, 0xE6, 0xCB, 0xBB, 0x3F, 0x47, 0x58, //0x60
    0x89, 0x75, 0xC3, 0x75, 0xA1, 0xD9, 0xAF, 0xCC, //0x68
    0x08, 0x73, 0x17, 0xDC, 0xAA, 0x9A, 0xA2, 0x16, //0x70
    0x41, 0xD8, 0xA2, 0x06, 0xC6, 0x8B, 0xFC, 0x66, //0x78
    0x34, 0x9F, 0xCF, 0x18, 0x23, 0xA0, 0x0A, 0x74, //0x80
    0xE7, 0x2B, 0x27, 0x70, 0x92, 0xE9, 0xAF, 0x37, //0x88
    0xE6, 0x8C, 0xA7, 0xBC, 0x62, 0x65, 0x9C, 0xC2, //0x90
    0x08, 0xC9, 0x88, 0xB3, 0xF3, 0x43, 0xAC, 0x74, //0x98
    0x2C, 0x0F, 0xD4, 0xAF, 0xA1, 0xC3, 0x01, 0x64, //0xA0
    0x95, 0x4E, 0x48, 0x9F, 0xF4, 0x35, 0x78, 0x95, //0xA8
    0x7A, 0x39, 0xD6, 0x6A, 0xA0, 0x6D, 0x40, 0xE8, //0xB0
    0x4F, 0xA8, 0xEF, 0x11, 0x1D, 0xF3, 0x1B, 0x3F, //0xB8
    0x3F, 0x07, 0xDD, 0x6F, 0x5B, 0x19, 0x30, 0x19, //0xC0
    0xFB, 0xEF, 0x0E, 0x37, 0xF0, 0x0E, 0xCD, 0x16, //0xC8
    0x49, 0xFE, 0x53, 0x47, 0x13, 0x1A, 0xBD, 0xA4, //0xD0
    0xF1, 0x40, 0x19, 0x60, 0x0E, 0xED, 0x68, 0x09, //0xD8
    0x06, 0x5F, 0x4D, 0xCF, 0x3D, 0x1A, 0xFE, 0x20, //0xE0
    0x77, 0xE4, 0xD9, 0xDA, 0xF9, 0xA4, 0x2B, 0x76, //0xE8
    0x1C, 0x71, 0xDB, 0x00, 0xBC, 0xFD, 0x0C, 0x6C, //0xF0
    0xA5, 0x47, 0xF7, 0xF6, 0x00, 0x79, 0x4A, 0x11, //0xF8
  ]);

  getMask(offset) {
    if (offset > 0x7fff) offset %= 0x7fff;
    return QmcStaticCipher.staticCipherBox[(offset * offset + 27) & 0xff];
  }

  decrypt(buf, offset) {
    for (let i = 0; i < buf.length; i++) {
      buf[i] ^= this.getMask(offset + i);
    }
  }
}

class QmcMapCipher {
  constructor(key) {
    if (key.length === 0) throw new Error('qmc/cipher_map: 密钥长度非法');
    this.key = key;
    this.n = key.length;
  }

  static rotate(value, bits) {
    const rotate = (bits + 4) % 8;
    const left = value << rotate;
    const right = value >> rotate;
    return (left | right) & 0xff;
  }

  getMask(offset) {
    if (offset > 0x7fff) offset %= 0x7fff;
    const idx = (offset * offset + 71214) % this.n;
    return QmcMapCipher.rotate(this.key[idx], idx & 0x7);
  }

  decrypt(buf, offset) {
    for (let i = 0; i < buf.length; i++) {
      buf[i] ^= this.getMask(offset + i);
    }
  }
}

class QmcRC4Cipher {
  static FIRST_SEGMENT_SIZE = 0x80;
  static SEGMENT_SIZE = 5120;

  constructor(key) {
    if (key.length === 0) throw new Error('qmc/cipher_rc4: 密钥长度非法');
    this.key = key;
    this.N = key.length;

    // init seed box
    this.S = new Uint8Array(this.N);
    for (let i = 0; i < this.N; ++i) this.S[i] = i & 0xff;
    let j = 0;
    for (let i = 0; i < this.N; ++i) {
      j = (this.S[i] + j + this.key[i % this.N]) % this.N;
      const tmp = this.S[i];
      this.S[i] = this.S[j];
      this.S[j] = tmp;
    }

    // init hash base
    this.hash = 1;
    for (let i = 0; i < this.N; i++) {
      const value = this.key[i];
      if (!value) continue; // 跳过 \x00
      const nextHash = (this.hash * value) >>> 0;
      if (nextHash === 0 || nextHash <= this.hash) break;
      this.hash = nextHash;
    }
  }

  decrypt(buf, offset) {
    let toProcess = buf.length;
    let processed = 0;
    const postProcess = (len) => {
      toProcess -= len;
      processed += len;
      offset += len;
      return toProcess === 0;
    };

    // 首段
    if (offset < QmcRC4Cipher.FIRST_SEGMENT_SIZE) {
      const lenSegment = Math.min(buf.length, QmcRC4Cipher.FIRST_SEGMENT_SIZE - offset);
      this.encFirstSegment(buf.subarray(0, lenSegment), offset);
      if (postProcess(lenSegment)) return;
    }

    // 对齐到分段边界
    if (offset % QmcRC4Cipher.SEGMENT_SIZE !== 0) {
      const lenSegment = Math.min(
        QmcRC4Cipher.SEGMENT_SIZE - (offset % QmcRC4Cipher.SEGMENT_SIZE),
        toProcess,
      );
      this.encASegment(buf.subarray(processed, processed + lenSegment), offset);
      if (postProcess(lenSegment)) return;
    }

    // 整段批量处理
    while (toProcess > QmcRC4Cipher.SEGMENT_SIZE) {
      this.encASegment(buf.subarray(processed, processed + QmcRC4Cipher.SEGMENT_SIZE), offset);
      postProcess(QmcRC4Cipher.SEGMENT_SIZE);
    }

    // 末尾不足一段
    if (toProcess > 0) {
      this.encASegment(buf.subarray(processed), offset);
    }
  }

  encFirstSegment(buf, offset) {
    for (let i = 0; i < buf.length; i++) {
      buf[i] ^= this.key[this.getSegmentKey(offset + i)];
    }
  }

  encASegment(buf, offset) {
    const S = this.S.slice(0);
    const skipLen =
      (offset % QmcRC4Cipher.SEGMENT_SIZE) +
      this.getSegmentKey(Math.floor(offset / QmcRC4Cipher.SEGMENT_SIZE));
    let j = 0;
    let k = 0;
    for (let i = -skipLen; i < buf.length; i++) {
      j = (j + 1) % this.N;
      k = (S[j] + k) % this.N;
      const tmp = S[k];
      S[k] = S[j];
      S[j] = tmp;
      if (i >= 0) {
        buf[i] ^= S[(S[j] + S[k]) % this.N];
      }
    }
  }

  getSegmentKey(id) {
    const seed = this.key[id % this.N];
    const idx = Math.floor(this.hash / ((id + 1) * seed) * 100.0);
    return idx % this.N;
  }
}

// ---------------------------------------------------------------------------
// EKey 派生（移植自 unlock-music qmc_key.ts）
// ---------------------------------------------------------------------------

const SALT_LEN = 2;
const ZERO_LEN = 7;

/** simpleMakeKey：tan 散列生成 8 字节简单密钥（导出仅用于测试）。 */
function simpleMakeKey(salt, length) {
  const keyBuf = [];
  for (let i = 0; i < length; i++) {
    const tmp = Math.tan(salt + i * 0.1);
    keyBuf[i] = 0xff & (Math.abs(tmp) * 100.0);
  }
  return keyBuf;
}

function decryptTencentTea(inBuf, key) {
  if (inBuf.length % 8 !== 0) {
    throw new Error('TEA 密文长度不是 8 的倍数');
  }
  if (inBuf.length < 16) {
    throw new Error('TEA 密文长度过短');
  }

  const blk = new TeaCipher(key, 32);
  const tmpBuf = Buffer.alloc(8);
  const tmpView = new DataView(tmpBuf.buffer);

  const inView = new DataView(inBuf.buffer, inBuf.byteOffset, inBuf.length);
  blk.decrypt(tmpView, new DataView(inBuf.buffer, inBuf.byteOffset, 8));

  const nPadLen = tmpBuf[0] & 0x7; // 仅取低三位
  /* 密文格式: PadLen(1) + Padding(0-7) + Salt(2) + Body(可变) + Zero(7) */
  const outLen = inBuf.length - 1 - nPadLen - SALT_LEN - ZERO_LEN;
  if (outLen < 0) throw new Error('TEA 明文长度非法');
  const outBuf = Buffer.alloc(outLen);

  let ivPrev = Buffer.alloc(8);
  let ivCur = Buffer.from(inBuf.subarray(0, 8));
  let inBufPos = 8;
  let tmpIdx = 1 + nPadLen;

  const cryptBlock = () => {
    ivPrev = ivCur;
    ivCur = Buffer.from(inBuf.subarray(inBufPos, inBufPos + 8));
    for (let j = 0; j < 8; j++) tmpBuf[j] ^= ivCur[j];
    blk.decrypt(tmpView, tmpView);
    inBufPos += 8;
    tmpIdx = 0;
  };

  // 跳过 Salt
  for (let i = 1; i <= SALT_LEN; ) {
    if (tmpIdx < 8) {
      tmpIdx++;
      i++;
    } else {
      cryptBlock();
    }
  }

  // 还原明文
  let outBufPos = 0;
  while (outBufPos < outLen) {
    if (tmpIdx < 8) {
      outBuf[outBufPos] = tmpBuf[tmpIdx] ^ ivPrev[tmpIdx];
      outBufPos++;
      tmpIdx++;
    } else {
      cryptBlock();
    }
  }

  // 校验 Zero
  for (let i = 1; i <= ZERO_LEN; i++) {
    if (tmpBuf[tmpIdx] !== ivPrev[tmpIdx]) {
      throw new Error('TEA zero 校验失败');
    }
  }
  return outBuf;
}

/**
 * 由文件尾部原始 EKey（Base64 文本）派生主密钥。
 * 返回 Buffer：前 8 字节为 Base64 解码头，其后为 TEA 解密出的明文主体。
 */
function deriveQmcKey(raw) {
  const rawText = Buffer.from(raw).toString('latin1');
  const rawDec = Buffer.from(rawText, 'base64');
  const n = rawDec.length;
  if (n < 16) throw new Error('QMC 密钥长度过短');

  const simpleKey = simpleMakeKey(106, 8);
  const teaKey = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) {
    teaKey[i << 1] = simpleKey[i];
    teaKey[(i << 1) + 1] = rawDec[i];
  }
  const sub = decryptTencentTea(rawDec.subarray(8), teaKey);
  rawDec.set(sub, 8);
  return Buffer.from(rawDec.subarray(0, 8 + sub.length));
}

function makeCipher(derived) {
  if (derived.length > 300) {
    return { kind: 'rc4', cipher: new QmcRC4Cipher(derived) };
  }
  return { kind: 'map', cipher: new QmcMapCipher(derived) };
}

// ---------------------------------------------------------------------------
// 尾部封装解析
// ---------------------------------------------------------------------------

const COMMA = 0x2c;
const MAX_KEY_BYTES = 1024 * 1024; // 尾部密钥片段上限，防止越界读取

/**
 * 解析完整 Buffer 的尾部封装。
 * 返回 { audioSize, cipherKind, cipher, footer, songId, derivedKey, rawKey }。
 * 不修改入参。
 */
function parseQmcFooter(buf) {
  const size = buf.length;
  if (size < 8) throw new Error('QMC 文件过小，无法解析尾部信息');

  const last4 = buf.subarray(size - 4).toString('latin1');

  if (last4 === 'STag') {
    throw new Error('STag 封装：文件未内嵌 EKey，需联网获取密钥，无法离线解密');
  }

  if (last4 === 'QTag') {
    const keySize = buf.readUInt32BE(size - 8);
    if (keySize <= 0 || keySize > MAX_KEY_BYTES) {
      throw new Error('QTag 长度非法：keySize 超出可解析范围');
    }
    const audioSize = size - keySize - 8;
    if (audioSize < 0) throw new Error('QTag 长度不一致：尾部 keySize 超出文件范围');

    const rawKey = Buffer.from(buf.subarray(audioSize, size - 8));
    const comma = rawKey.indexOf(COMMA);
    if (comma < 0) throw new Error('QTag 密钥解析失败：缺少逗号分隔的 EKey');
    const ekey = rawKey.subarray(0, comma);

    const idRemain = rawKey.subarray(comma + 1);
    const idEnd = idRemain.indexOf(COMMA);
    const idBuf = idEnd >= 0 ? idRemain.subarray(0, idEnd) : idRemain;
    const songIdText = idBuf.toString('latin1').trim();
    if (!songIdText || !/^\d+$/.test(songIdText)) {
      throw new Error('QTag songId 非法');
    }
    const songId = parseInt(songIdText, 10);

    const derived = deriveQmcKey(ekey);
    const { kind, cipher } = makeCipher(derived);
    return {
      audioSize,
      cipherKind: kind,
      cipher,
      footer: 'QTag',
      songId,
      derivedKey: derived,
      rawKey,
    };
  }

  // 传统 PC 封装：尾 4 字节为小端 keySize
  const keySize = buf.readUInt32LE(size - 4);
  if (keySize < 0x300) {
    if (keySize <= 0) throw new Error('尾部 keySize 非法');
    if (keySize > MAX_KEY_BYTES) throw new Error('尾部 keySize 超出可解析范围');
    const audioSize = size - keySize - 4;
    if (audioSize < 0) throw new Error('尾部 keySize 超出文件范围');
    const rawKey = Buffer.from(buf.subarray(audioSize, size - 4));
    const derived = deriveQmcKey(rawKey);
    const { kind, cipher } = makeCipher(derived);
    return {
      audioSize,
      cipherKind: kind,
      cipher,
      footer: 'v1',
      songId: undefined,
      derivedKey: derived,
      rawKey,
    };
  }

  // 静态 v1：尾 4 字节视为 ≥0x300 的静态标记
  return {
    audioSize: size,
    cipherKind: 'static',
    cipher: new QmcStaticCipher(),
    footer: 'v1-static',
    songId: undefined,
    derivedKey: null,
    rawKey: null,
  };
}

function readAt(fd, length, position) {
  const buf = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const n = fs.readSync(fd, buf, read, length - read, position + read);
    if (!n) break;
    read += n;
  }
  if (read < length) throw new Error('QMC 文件不完整：尾部信息读取不足');
  return buf;
}

/**
 * 只读取文件尾部与密钥片段，返回音频起始信息；不读取音频数据。
 * @returns {{
 *   filePath:string, size:number, format:string, audioSize:number, audioOffset:number,
 *   cipherKind:'static'|'map'|'rc4', footer:string, songId?:number,
 *   derivedKey:Buffer|null, cipher:object
 * }}
 */
function readQmcHeader(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    if (size < 8) throw new Error('QMC 文件过小，无法解析尾部信息');

    const tail = readAt(fd, 8, size - 8);
    const last4 = tail.subarray(4).toString('latin1');

    let footer;
    let audioSize;
    let cipherKind;
    let cipher;
    let songId;
    let derivedKey;
    let rawKey;

    if (last4 === 'STag') {
      throw new Error('STag 封装：文件未内嵌 EKey，需联网获取密钥，无法离线解密');
    }

    if (last4 === 'QTag') {
      const keySize = tail.readUInt32BE(0);
      if (keySize <= 0 || keySize > MAX_KEY_BYTES) {
        throw new Error('QTag 长度非法：keySize 超出可解析范围');
      }
      audioSize = size - keySize - 8;
      if (audioSize < 0) throw new Error('QTag 长度不一致：尾部 keySize 超出文件范围');
      rawKey = readAt(fd, keySize, audioSize);

      const comma = rawKey.indexOf(COMMA);
      if (comma < 0) throw new Error('QTag 密钥解析失败：缺少逗号分隔的 EKey');
      const ekey = rawKey.subarray(0, comma);
      const idRemain = rawKey.subarray(comma + 1);
      const idEnd = idRemain.indexOf(COMMA);
      const idBuf = idEnd >= 0 ? idRemain.subarray(0, idEnd) : idRemain;
      const songIdText = idBuf.toString('latin1').trim();
      if (!songIdText || !/^\d+$/.test(songIdText)) throw new Error('QTag songId 非法');
      songId = parseInt(songIdText, 10);

      derivedKey = deriveQmcKey(ekey);
      ({ kind: cipherKind, cipher } = makeCipher(derivedKey));
      footer = 'QTag';
    } else {
      const keySize = tail.readUInt32LE(4);
      if (keySize < 0x300) {
        if (keySize <= 0) throw new Error('尾部 keySize 非法');
        if (keySize > MAX_KEY_BYTES) throw new Error('尾部 keySize 超出可解析范围');
        audioSize = size - keySize - 4;
        if (audioSize < 0) throw new Error('尾部 keySize 超出文件范围');
        rawKey = readAt(fd, keySize, audioSize);
        derivedKey = deriveQmcKey(rawKey);
        ({ kind: cipherKind, cipher } = makeCipher(derivedKey));
        footer = 'v1';
      } else {
        audioSize = size;
        cipherKind = 'static';
        cipher = new QmcStaticCipher();
        footer = 'v1-static';
      }
    }

    return {
      filePath,
      size,
      format: qmcFormatForPath(filePath),
      audioSize,
      audioOffset: 0,
      cipherKind,
      footer,
      songId,
      derivedKey,
      cipher,
      rawKey,
    };
  } finally {
    fs.closeSync(fd);
  }
}

// ---------------------------------------------------------------------------
// 解密接口
// ---------------------------------------------------------------------------

/**
 * 按音频相对偏移解密一段数据，返回新 Buffer；不修改入参。
 * @param {object} header readQmcHeader 返回的头部对象
 * @param {Buffer} chunk 密文片段
 * @param {number} audioRelativeOffset 该片段在音频中的相对偏移
 */
function decryptQmcChunk(header, chunk, audioRelativeOffset = 0) {
  const out = Buffer.from(chunk);
  header.cipher.decrypt(out, audioRelativeOffset);
  return out;
}

/**
 * 创建边读边解密的音频流（Node Transform），支持任意 Range 起点。
 * @param {string} filePath
 * @param {object} header readQmcHeader 返回的头部对象
 * @param {number} [start] 音频相对起始偏移
 * @param {number} [end] 音频相对结束偏移（含端点）
 */
function createQmcStream(filePath, header, start = 0, end = null) {
  const total = header.audioSize;
  const last = end === null || end === undefined ? total - 1 : end;
  if (start < 0 || last >= total || start > last) {
    throw new Error(`QMC Range 非法：start=${start}, end=${last}, total=${total}`);
  }
  const source = fs.createReadStream(filePath, {
    start: header.audioOffset + start,
    end: header.audioOffset + last,
  });
  let offset = start;
  const cipher = header.cipher;
  const transform = new Transform({
    transform(chunk, _enc, cb) {
      try {
        const out = Buffer.from(chunk);
        cipher.decrypt(out, offset);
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
 * 整段解密（测试与小文件用）；不修改入参。
 * @param {Buffer} buf 完整文件 Buffer
 * @param {string} [extHint] 扩展名提示（如 qmcflac / mgg）
 * @returns {{ format:string, audio:Buffer, cipherKind:string, songId?:number, footer:string }}
 */
function decodeQmcBuffer(buf, extHint) {
  const parsed = parseQmcFooter(Buffer.from(buf));
  const audio = Buffer.from(buf.subarray(0, parsed.audioSize));
  parsed.cipher.decrypt(audio, 0);
  const hintRaw = String(extHint || '').trim();
  const hintKey = hintRaw.includes('.') ? extOf(hintRaw) : hintRaw.toLowerCase();
  const hintFormat = Object.prototype.hasOwnProperty.call(EXT_FORMAT_MAP, hintKey)
    ? EXT_FORMAT_MAP[hintKey]
    : '';
  const format = sniffAudioExt(audio, hintFormat);
  return {
    format,
    audio,
    cipherKind: parsed.cipherKind,
    footer: parsed.footer,
    songId: parsed.songId,
  };
}

module.exports = {
  // 扩展名 / 路径识别
  EXT_FORMAT_MAP,
  isQmcPath,
  qmcFormatForPath,
  sniffAudioExt,
  // 底层密码（测试 / 集成可直接复用）
  TeaCipher,
  QmcStaticCipher,
  QmcMapCipher,
  QmcRC4Cipher,
  simpleMakeKey,
  decryptTencentTea,
  deriveQmcKey,
  parseQmcFooter,
  // 主进程集成接口
  readQmcHeader,
  decryptQmcChunk,
  createQmcStream,
  decodeQmcBuffer,
};
