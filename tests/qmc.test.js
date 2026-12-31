'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const qmc = require('../electron/qmc');

// ---------------------------------------------------------------------------
// 夹具构造工具
// ---------------------------------------------------------------------------

function encryptBlock(blk, plain) {
  const dst = Buffer.alloc(8);
  blk.encrypt(new DataView(dst.buffer), new DataView(plain.buffer, plain.byteOffset, plain.length));
  return dst;
}

/**
 * decryptTencentTea 的精确逆过程（tc_tea tweaked CBC，对应 Python tea_cbc_encrypt）：
 *  iv2Next = P_i XOR C_{i-1}；C_i = ENC(iv2Next) XOR iv2Next_{i-1}。
 */
function teaCbcEncrypt(plain, teaKey) {
  const blk = new qmc.TeaCipher(teaKey, 32);
  const out = Buffer.alloc(plain.length);
  let iv1 = Buffer.alloc(8);
  let iv2 = Buffer.alloc(8);
  for (let off = 0; off < plain.length; off += 8) {
    const p = plain.subarray(off, off + 8);
    const iv2Next = Buffer.alloc(8);
    for (let j = 0; j < 8; j++) iv2Next[j] = p[j] ^ iv1[j];
    const e = encryptBlock(blk, iv2Next);
    const c = Buffer.alloc(8);
    for (let j = 0; j < 8; j++) c[j] = e[j] ^ iv2[j];
    c.copy(out, off);
    iv1 = Buffer.from(c);
    iv2 = iv2Next;
  }
  return out;
}

/**
 * 构造合法 EKey（Base64 文本）：明文主体 body，头 8 字节 head。
 * 明文封装：PadLen(1) + Padding + Salt(2) + Body + Zero(7)。
 */
function buildEkey(body, head) {
  const header = head || crypto.randomBytes(8);
  const padLen = (8 - ((body.length + 1 + 2 + 7) % 8)) % 8;
  const total = 1 + padLen + 2 + body.length + 7;
  const plain = Buffer.alloc(total);
  plain[0] = padLen;
  for (let i = 1; i <= padLen; i++) plain[i] = 0x5a;
  plain[1 + padLen] = 0x11;
  plain[1 + padLen + 1] = 0x22;
  body.copy(plain, 1 + padLen + 2);
  const simple = qmc.simpleMakeKey(106, 8);
  const teaKey = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) {
    teaKey[i * 2] = simple[i];
    teaKey[i * 2 + 1] = header[i];
  }
  const cipher = teaCbcEncrypt(plain, teaKey);
  return Buffer.concat([header, cipher]).toString('base64');
}

/** 传统 PC v2 封装：加密音频 + 原始 EKey + LE uint32 keySize。 */
function buildLegacyFile(encAudio, rawKeyBuf) {
  const le = Buffer.alloc(4);
  le.writeUInt32LE(rawKeyBuf.length, 0);
  return Buffer.concat([encAudio, rawKeyBuf, le]);
}

/** QTag 封装：加密音频 + "ekey,songId" + BE uint32 keySize + "QTag"。 */
function buildQtagFile(encAudio, ekeyBuf, songId) {
  const payload = Buffer.concat([ekeyBuf, Buffer.from(',' + songId, 'latin1')]);
  const be = Buffer.alloc(4);
  be.writeUInt32BE(payload.length, 0);
  return Buffer.concat([encAudio, payload, be, Buffer.from('QTag', 'latin1')]);
}

/** 确定性伪随机字节（便于往返比对）。 */
function pseudoRandom(len, seed = 1) {
  const out = Buffer.alloc(len);
  let s = seed;
  for (let i = 0; i < len; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    out[i] = s & 0xff;
  }
  return out;
}

function makeCipherForEkey(ekey) {
  const derived = qmc.deriveQmcKey(ekey);
  if (derived.length > 300) return { derived, cipher: new qmc.QmcRC4Cipher(derived), kind: 'rc4' };
  return { derived, cipher: new qmc.QmcMapCipher(derived), kind: 'map' };
}

// ---------------------------------------------------------------------------
// 1. 扩展名 → 格式映射
// ---------------------------------------------------------------------------

test('isQmcPath / qmcFormatForPath 识别扩展名并映射格式（大小写不敏感）', () => {
  const cases = [
    ['song.qmc0', true, 'mp3'],
    ['song.qmc2', true, 'ogg'],
    ['song.qmc3', true, 'mp3'],
    ['song.qmcflac', true, 'flac'],
    ['song.qmcogg', true, 'ogg'],
    ['song.bkcmp3', true, 'mp3'],
    ['song.bkcflac', true, 'flac'],
    ['song.tkm', true, 'm4a'],
    ['song.mflac', true, 'flac'],
    ['song.mflac0', true, 'flac'],
    ['song.mflac1', true, 'flac'],
    ['song.mgg', true, 'ogg'],
    ['song.mgg0', true, 'ogg'],
    ['song.mgg1', true, 'ogg'],
    ['song.mggl', true, 'ogg'],
    ['song.QMCFLAC', true, 'flac'],
    ['Song.MFLAC', true, 'flac'],
    ['song.qmcra', true, ''], // 无法可靠推断
    ['song.qmca', true, 'm4a'],
    ['song.mp3', false, ''],
    ['song.flac', false, ''],
    ['', false, ''],
  ];
  for (const [p, expectedQmc, expectedFormat] of cases) {
    assert.equal(qmc.isQmcPath(p), expectedQmc, p);
    assert.equal(qmc.qmcFormatForPath(p), expectedFormat, p);
  }
});

// ---------------------------------------------------------------------------
// 2. EKey 派生：TEA 加密夹具与 decryptTencentTea 互为逆过程
// ---------------------------------------------------------------------------

test('deriveQmcKey 与 TEA 夹具加密互为逆过程，返回 8 字节头 + 明文主体', () => {
  const head = Buffer.from([0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef]);
  const body = pseudoRandom(32, 7);
  const ekey = buildEkey(body, head);
  const derived = qmc.deriveQmcKey(ekey);
  assert.deepEqual(derived.subarray(0, 8), head);
  assert.deepEqual(derived.subarray(8), body);

  // 非法 EKey：Base64 解码后不足 16 字节
  assert.throws(() => qmc.deriveQmcKey(Buffer.from('AAAA')), /密钥长度过短/);
});

// ---------------------------------------------------------------------------
// 3. v1 静态密钥（音频 ≥0x300 字节，尾 4 字节 LE ≥0x300 判静态）
// ---------------------------------------------------------------------------

test('v1 静态：整段 / 任意偏移解密一致，readQmcHeader 判定 static', () => {
  const plain = Buffer.concat([Buffer.from('ID3'), pseudoRandom(0x400 - 3, 11)]);
  const staticCipher = new qmc.QmcStaticCipher();
  const enc = Buffer.from(plain);
  staticCipher.decrypt(enc, 0);

  // 强制尾 4 字节 LE ≥0x300（0x00 0x03 0x00 0x00 → 0x300），避免被误判为内嵌密钥
  const tailOff = plain.length - 4;
  const encTail = Buffer.from([0x00, 0x03, 0x00, 0x00]);
  const plainTail = Buffer.alloc(4);
  for (let j = 0; j < 4; j++) {
    plainTail[j] = encTail[j] ^ staticCipher.getMask(tailOff + j);
  }
  encTail.copy(enc, tailOff);
  plainTail.copy(plain, tailOff);

  const file = enc; // 静态封装无尾部追加
  const decoded = qmc.decodeQmcBuffer(file, 'qmc0');
  assert.equal(decoded.cipherKind, 'static');
  assert.equal(decoded.footer, 'v1-static');
  assert.deepEqual(decoded.audio, plain);
  assert.equal(decoded.format, 'mp3');

  // 任意偏移分块解密与整段一致
  const header = qmc.parseQmcFooter(file);
  const chunks = [
    qmc.decryptQmcChunk(header, enc.subarray(0, 100), 0),
    qmc.decryptQmcChunk(header, enc.subarray(100, 500), 100),
    qmc.decryptQmcChunk(header, enc.subarray(500), 500),
  ];
  assert.deepEqual(Buffer.concat(chunks), plain);
});

// ---------------------------------------------------------------------------
// 4. v2 Map 密码（派生密钥 ≤300 字节，合法 TEA EKey + 尾部 keySize<0x300）
// ---------------------------------------------------------------------------

test('v2 map：TEA 合法 EKey 封装往返，cipherKind=map，整段与分块解密一致', () => {
  const body = pseudoRandom(40, 21); // 派生密钥 48 字节 ≤300
  const ekey = buildEkey(body);
  const ekeyBuf = Buffer.from(ekey, 'latin1');
  const { cipher, kind } = makeCipherForEkey(ekey);
  assert.equal(kind, 'map');

  const plain = Buffer.concat([Buffer.from('fLaC'), pseudoRandom(1000 - 4, 22)]);
  const enc = Buffer.from(plain);
  cipher.decrypt(enc, 0);
  const file = buildLegacyFile(enc, ekeyBuf);

  const decoded = qmc.decodeQmcBuffer(file, 'mflac');
  assert.equal(decoded.cipherKind, 'map');
  assert.equal(decoded.format, 'flac');
  assert.deepEqual(decoded.audio, plain);

  const header = qmc.parseQmcFooter(file);
  assert.equal(header.audioSize, plain.length);
  const part1 = qmc.decryptQmcChunk(header, enc.subarray(0, 300), 0);
  const part2 = qmc.decryptQmcChunk(header, enc.subarray(300), 300);
  assert.deepEqual(Buffer.concat([part1, part2]), plain);
});

// ---------------------------------------------------------------------------
// 5. RC4 密码（派生密钥 >300 字节；跨 0x80 首段与 5120 分段；流式 = 整段）
// ---------------------------------------------------------------------------

test('v2 rc4：跨首段 0x80 与 5120 分段，任意偏移 / 分块 / 流式结果与整段一致', async () => {
  const body = pseudoRandom(400, 31); // 派生密钥 408 字节 >300
  const ekey = buildEkey(body);
  const ekeyBuf = Buffer.from(ekey, 'latin1');
  const { cipher, kind } = makeCipherForEkey(ekey);
  assert.equal(kind, 'rc4');

  const plain = Buffer.concat([Buffer.from('OggS'), pseudoRandom(12000 - 4, 32)]);
  const enc = Buffer.from(plain);
  cipher.decrypt(enc, 0);
  const file = buildLegacyFile(enc, ekeyBuf);

  const decoded = qmc.decodeQmcBuffer(file, 'mgg');
  assert.equal(decoded.cipherKind, 'rc4');
  assert.equal(decoded.format, 'ogg');
  assert.deepEqual(decoded.audio, plain);

  const header = qmc.parseQmcFooter(file);
  assert.equal(header.audioSize, plain.length);

  // 按 0x80 / 5120 边界切块，逐块解密拼接
  const boundaries = [0, 0x80, 5120, 5120 * 2, 5120 * 2 + 137, plain.length];
  const parts = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const s = boundaries[i];
    const e = boundaries[i + 1];
    parts.push(qmc.decryptQmcChunk(header, enc.subarray(s, e), s));
  }
  assert.deepEqual(Buffer.concat(parts), plain);

  // 任意中间偏移单块
  const mid = qmc.decryptQmcChunk(header, enc.subarray(6000, 6100), 6000);
  assert.deepEqual(mid, plain.subarray(6000, 6100));

  // 落盘后 readQmcHeader + createQmcStream 流式往返
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-qmc-rc4-'));
  const fileOnDisk = path.join(dir, 'song.mgg');
  fs.writeFileSync(fileOnDisk, file);

  const diskHeader = qmc.readQmcHeader(fileOnDisk);
  assert.equal(diskHeader.cipherKind, 'rc4');
  assert.equal(diskHeader.audioSize, plain.length);
  assert.equal(diskHeader.audioOffset, 0);

  const readStream = (start, end) =>
    new Promise((resolve, reject) => {
      const chunks = [];
      const s = qmc.createQmcStream(fileOnDisk, diskHeader, start, end);
      s.on('data', (c) => chunks.push(c));
      s.on('end', () => resolve(Buffer.concat(chunks)));
      s.on('error', reject);
    });

  assert.deepEqual(await readStream(0, plain.length - 1), plain);
  assert.deepEqual(await readStream(0, 999), plain.subarray(0, 1000));
  assert.deepEqual(await readStream(5120, 5120 * 2 - 1), plain.subarray(5120, 5120 * 2));
  assert.deepEqual(await readStream(6000, plain.length - 1), plain.subarray(6000));
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// 6. QTag 封装与 songId 解析
// ---------------------------------------------------------------------------

test('QTag：解析 songId，EKey 派生并往返解密', () => {
  const body = pseudoRandom(24, 41);
  const ekey = buildEkey(body);
  const ekeyBuf = Buffer.from(ekey, 'latin1');
  const { cipher } = makeCipherForEkey(ekey);

  const plain = Buffer.concat([Buffer.from('fLaC'), pseudoRandom(800 - 4, 42)]);
  const enc = Buffer.from(plain);
  cipher.decrypt(enc, 0);
  const songId = 1234567890;
  const file = buildQtagFile(enc, ekeyBuf, songId);

  const header = qmc.parseQmcFooter(file);
  assert.equal(header.footer, 'QTag');
  assert.equal(header.songId, songId);
  assert.equal(header.cipherKind, 'map');
  assert.deepEqual(qmc.decryptQmcChunk(header, enc, 0), plain);

  const decoded = qmc.decodeQmcBuffer(file, 'qmcflac');
  assert.equal(decoded.songId, songId);
  assert.deepEqual(decoded.audio, plain);

  // 落盘后 readQmcHeader 也能解析 songId
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-qmc-qtag-'));
  const fileOnDisk = path.join(dir, 'song.qmcflac');
  fs.writeFileSync(fileOnDisk, file);
  const diskHeader = qmc.readQmcHeader(fileOnDisk);
  assert.equal(diskHeader.footer, 'QTag');
  assert.equal(diskHeader.songId, songId);
  assert.equal(diskHeader.format, 'flac');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// 7. STag / 非法文件抛明确错误
// ---------------------------------------------------------------------------

test('STag 尾部抛明确错误；非法 / 过小文件抛中文错误', () => {
  // STag：前 4 字节占位 + "STag"
  const stagFile = Buffer.concat([Buffer.alloc(16), Buffer.from('STag', 'latin1')]);
  assert.throws(() => qmc.decodeQmcBuffer(stagFile), /STag/);
  assert.throws(() => qmc.parseQmcFooter(stagFile), /STag/);

  assert.throws(() => qmc.parseQmcFooter(Buffer.alloc(4)), /过小/);
  // 尾部 keySize<0x300 但密钥片段不足以派生主密钥
  const shortKey = Buffer.concat([pseudoRandom(8, 5), Buffer.from([5, 0, 0, 0])]);
  assert.throws(() => qmc.decodeQmcBuffer(shortKey), /密钥长度过短/);

  // QTag 缺少逗号分隔
  const badQtag = Buffer.alloc(20);
  badQtag.writeUInt32BE(12, 12);
  badQtag.write('QTag', 16, 'latin1');
  assert.throws(() => qmc.parseQmcFooter(badQtag), /QTag/);

  // 落盘 STag 错误
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-qmc-bad-'));
  const stagOnDisk = path.join(dir, 'song.qmc0');
  fs.writeFileSync(stagOnDisk, stagFile);
  assert.throws(() => qmc.readQmcHeader(stagOnDisk), /STag/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// 8. readQmcHeader 不整读大文件（稀疏文件，只读取尾部少量字节）
// ---------------------------------------------------------------------------

test('readQmcHeader 对大稀疏文件只读取尾部少量字节，不整读音频', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-qmc-sparse-'));
  const fileOnDisk = path.join(dir, 'big.mflac');

  // 构造 16MB 稀疏文件：中间为空洞，尾部写入静态封装标记
  const size = 16 * 1024 * 1024;
  const fd = fs.openSync(fileOnDisk, 'w');
  try {
    fs.ftruncateSync(fd, size);
    // 尾 4 字节 LE = 0x300 → 判静态
    fs.writeSync(fd, Buffer.from([0x00, 0x03, 0x00, 0x00]), 0, 4, size - 4);
  } finally {
    fs.closeSync(fd);
  }

  // 包裹 readSync 统计底层读取次数
  const originalReadSync = fs.readSync;
  let readCalls = 0;
  let readBytes = 0;
  fs.readSync = function (...args) {
    readCalls += 1;
    readBytes += args[2];
    return originalReadSync.apply(this, args);
  };
  try {
    const header = qmc.readQmcHeader(fileOnDisk);
    assert.equal(header.size, size);
    assert.equal(header.cipherKind, 'static');
    assert.equal(header.audioSize, size);
    // 只读取尾部 8 字节（静态路径），读取次数与字节数都很小
    assert.ok(readCalls <= 2, `readSync 调用次数过多: ${readCalls}`);
    assert.ok(readBytes <= 16, `读取字节数过多: ${readBytes}`);
  } finally {
    fs.readSync = originalReadSync;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
