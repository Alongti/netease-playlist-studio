'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const kgm = require('../electron/kgm');
const kwm = require('../electron/kwm');
const xm = require('../electron/xm');
const tm = require('../electron/tm');

// ---------------------------------------------------------------------------
// 通用夹具工具
// ---------------------------------------------------------------------------

function pseudoRandom(len, seed = 1) {
  const out = Buffer.alloc(len);
  let s = seed;
  for (let i = 0; i < len; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    out[i] = s & 0xff;
  }
  return out;
}

function collectStream(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (c) => chunks.push(c));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

async function withTempDir(prefix, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// KGM / VPR
// ---------------------------------------------------------------------------

const KGM_HEADER = Buffer.from([
  0x7c, 0xd5, 0x32, 0xeb, 0x86, 0x02, 0x7f, 0x4b,
  0xa8, 0xaf, 0xa6, 0x8e, 0x0f, 0xff, 0x99, 0x14,
]);
const VPR_HEADER = Buffer.from([
  0x05, 0x28, 0xbc, 0x96, 0xe9, 0xe4, 0x5a, 0x43,
  0x91, 0xaa, 0xbd, 0xd0, 0x7a, 0xf5, 0x36, 0x31,
]);
const VPR_MASK_DIFF = Buffer.from([
  0x25, 0xdf, 0xe8, 0xa6, 0x75, 0x1e, 0x75, 0x0e,
  0x2f, 0x80, 0xf3, 0x2d, 0xb8, 0xb6, 0xe3, 0x11,
  0x00,
]);

const KGM_MASK = fs.readFileSync(kgm.MASK_FILE);

function swapNibble(x) {
  return (x ^ ((x & 0x0f) << 4)) & 0xff;
}

/** 独立按参考公式取掩码字节，直接读取原始 kgm-mask.bin。 */
function refKgmMaskByte(pos) {
  return kgm.MASK_PRE_DEF[pos % kgm.MASK_PRE_DEF.length] ^ KGM_MASK[pos >> 4];
}

/** 按 kgm.ts 解密公式的精确逆过程构造加密音频。 */
function encryptKgmAudio(plain, key1, kind) {
  const out = Buffer.alloc(plain.length);
  for (let pos = 0; pos < plain.length; pos++) {
    const msk8 = swapNibble(refKgmMaskByte(pos));
    let med8 = plain[pos] ^ msk8;
    if (kind === 'vpr') med8 ^= VPR_MASK_DIFF[pos % 17];
    out[pos] = key1[pos % 17] ^ swapNibble(med8);
  }
  return out;
}

function buildKgmFile({ plain, kind = 'kgm', headerLen = 0x400, keySeed }) {
  const header = Buffer.alloc(headerLen, 0x5a);
  const magic = kind === 'vpr' ? VPR_HEADER : KGM_HEADER;
  magic.copy(header, 0);
  header.writeUInt32LE(headerLen, 0x10);
  const seed = Buffer.from(keySeed);
  seed.copy(header, 0x1c);
  const key1 = Buffer.alloc(17, 0);
  seed.copy(key1, 0, 0, 16);
  const encAudio = encryptKgmAudio(plain, key1, kind);
  return { file: Buffer.concat([header, encAudio]), key1, headerLen };
}

test('KGM 掩码文件为真实 4 MiB 二进制，路径识别与音频格式嗅探正确', () => {
  const mask = kgm.loadMask();
  assert.equal(mask.length, 4194304);
  assert.equal(mask[0], 0x00);
  assert.notEqual(mask[0], 0x7b);
  assert.notEqual(mask[0], 0x3c);
  assert.equal(
    crypto.createHash('sha256').update(mask).digest('hex').toUpperCase(),
    'BAB00C803A80E1C48BF9B64AB40D12FCB37544E4E3E02FAADAEA73F76F498FC1',
  );

  assert.equal(kgm.isKgmPath('song.kgm'), true);
  assert.equal(kgm.isKgmPath('song.KGMA'), true);
  assert.equal(kgm.isKgmPath('Song.VPR'), true);
  assert.equal(kgm.isKgmPath('song.mp3'), false);
  assert.equal(kgm.isKgmPath(''), false);

  assert.equal(kgm.sniffAudioFormat(Buffer.from('ID3xxxxx', 'latin1')), 'mp3');
  assert.equal(kgm.sniffAudioFormat(Buffer.from('fLaCxxxx', 'latin1')), 'flac');
  assert.equal(kgm.sniffAudioFormat(Buffer.from('OggSxxxx', 'latin1')), 'ogg');
  assert.equal(kgm.sniffAudioFormat(Buffer.from('0000ftyp', 'latin1')), 'm4a');
  assert.equal(kgm.sniffAudioFormat(Buffer.from('RIFFxxxx', 'latin1')), 'wav');
  assert.equal(kgm.sniffAudioFormat(Buffer.from([0xff, 0xf1, 0x50, 0x80])), 'aac');
  assert.equal(kgm.sniffAudioFormat(Buffer.from([0x11, 0x22, 0x33, 0x44])), 'mp3');
});

test('KGM：整段 / 分段 / 任意偏移 / 流式 Range 解密一致，且不修改入参', async () => {
  const plain = Buffer.concat([Buffer.from('fLaC', 'latin1'), pseudoRandom(9000 - 4, 301)]);
  const keySeed = pseudoRandom(16, 302);
  const { file, key1, headerLen } = buildKgmFile({ plain, kind: 'kgm', headerLen: 0x400, keySeed });
  const originalFile = Buffer.from(file);

  const decoded = kgm.decodeKgmBuffer(file);
  assert.equal(decoded.kind, 'kgm');
  assert.equal(decoded.format, 'flac');
  assert.equal(decoded.audioOffset, headerLen);
  assert.equal(decoded.audioSize, plain.length);
  assert.equal(decoded.headerLen, headerLen);
  assert.deepEqual(decoded.key1, key1);
  assert.equal(decoded.key1.length, 17);
  assert.equal(decoded.key1[16], 0);
  assert.deepEqual(decoded.audio, plain);
  assert.deepEqual(file, originalFile, 'decodeKgmBuffer 不应修改入参');

  const header = { kind: 'kgm', key1 };
  const boundaries = [0, 1, 15, 16, 17, 271, 272, 273, 4095, 4096, 5000, 9000];
  const parts = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const s = boundaries[i];
    const e = boundaries[i + 1];
    parts.push(kgm.decryptKgmChunk(header, file.subarray(headerLen + s, headerLen + e), s));
  }
  assert.deepEqual(Buffer.concat(parts), plain);
  assert.deepEqual(
    kgm.decryptKgmChunk(header, file.subarray(headerLen + 4321, headerLen + 4444), 4321),
    plain.subarray(4321, 4444),
  );

  await withTempDir('studio-kgm-', async (dir) => {
    const filePath = path.join(dir, 'song.kgm');
    fs.writeFileSync(filePath, file);
    const disk = kgm.readKgmHeader(filePath);
    assert.equal(disk.kind, 'kgm');
    assert.equal(disk.format, 'flac');
    assert.equal(disk.audioOffset, headerLen);
    assert.equal(disk.audioSize, plain.length);
    assert.equal(disk.size, file.length);
    assert.deepEqual(disk.key1, key1);

    assert.deepEqual(await collectStream(kgm.createKgmStream(filePath, disk, 0, plain.length - 1)), plain);
    for (const [s, e] of [[0, 999], [1000, 2599], [4000, 6000], [7000, 8999], [8990, 8999]]) {
      const got = await collectStream(kgm.createKgmStream(filePath, disk, s, e));
      assert.deepEqual(got, plain.subarray(s, e + 1), `stream range ${s}-${e}`);
      assert.deepEqual(
        got,
        kgm.decryptKgmChunk(disk, file.subarray(headerLen + s, headerLen + e + 1), s),
        `chunk range ${s}-${e}`,
      );
    }
  });
});

test('VPR 额外掩码生效，KGMA 按后缀区分，非法 KGM 文件抛中文错误', async () => {
  const plain = Buffer.concat([Buffer.from('OggS', 'latin1'), pseudoRandom(3200 - 4, 311)]);
  const keySeed = pseudoRandom(16, 312);
  const vpr = buildKgmFile({ plain, kind: 'vpr', headerLen: 0x300, keySeed });

  const decoded = kgm.decodeKgmBuffer(vpr.file);
  assert.equal(decoded.kind, 'vpr');
  assert.equal(decoded.format, 'ogg');
  assert.deepEqual(decoded.audio, plain);
  assert.deepEqual(
    kgm.decryptKgmChunk(decoded, vpr.file.subarray(0x300 + 2000, 0x300 + 3100), 2000),
    plain.subarray(2000, 3100),
  );

  await withTempDir('studio-vpr-', async (dir) => {
    const vprPath = path.join(dir, 'song.vpr');
    fs.writeFileSync(vprPath, vpr.file);
    const header = kgm.readKgmHeader(vprPath);
    assert.equal(header.kind, 'vpr');
    assert.equal(header.format, 'ogg');
    assert.deepEqual(await collectStream(kgm.createKgmStream(vprPath, header, 500, 2600)), plain.subarray(500, 2601));

    const kgmaPath = path.join(dir, 'song.kgma');
    fs.writeFileSync(kgmaPath, vpr.file);
    // .kgma 期望 KGM 魔数，VPR 内容应被拒绝
    assert.throws(() => kgm.readKgmHeader(kgmaPath), /魔数/);

    const kgmFile = buildKgmFile({ plain, kind: 'kgm', headerLen: 0x300, keySeed });
    const kgmaGoodPath = path.join(dir, 'good.kgma');
    fs.writeFileSync(kgmaGoodPath, kgmFile.file);
    const kgmaHeader = kgm.readKgmHeader(kgmaGoodPath);
    assert.equal(kgmaHeader.kind, 'kgma');
    const kgmaDecoded = kgm.decodeKgmBuffer(kgmFile.file, 'good.kgma');
    assert.equal(kgmaDecoded.kind, 'kgma');
    assert.deepEqual(kgmaDecoded.audio, plain);
  });

  assert.throws(() => kgm.decodeKgmBuffer(Buffer.from('not-an-kgm-file')), /酷狗/);
  const badLenFile = buildKgmFile({ plain: pseudoRandom(100, 1), kind: 'kgm', headerLen: 0x300, keySeed });
  badLenFile.file.writeUInt32LE(0, 0x10);
  assert.throws(() => kgm.decodeKgmBuffer(badLenFile.file), /头长度异常/);
  badLenFile.file.writeUInt32LE(badLenFile.file.length + 100, 0x10);
  assert.throws(() => kgm.decodeKgmBuffer(badLenFile.file), /头长度异常/);
  const goodHeader = kgm.decodeKgmBuffer(
    buildKgmFile({ plain: pseudoRandom(100, 1), kind: 'kgm', headerLen: 0x300, keySeed }).file,
  );
  assert.throws(() => kgm.decryptKgmChunk(goodHeader, Buffer.alloc(4), -1), /偏移非法/);
  assert.throws(() => kgm.decodeKgmBuffer('not-a-buffer'), /Buffer/);
});

// ---------------------------------------------------------------------------
// KWM
// ---------------------------------------------------------------------------

const KWM_MAGIC = 'yeelion-kuwo-tme';
const KWM_PRE_DEFINED_KEY = 'MoOtOiTvINGwd2E6n0E1i7L5t2IoOoNk';

function refTrimKey(keyRaw) {
  if (keyRaw.length > 32) return keyRaw.slice(0, 32);
  if (keyRaw.length < 32) return keyRaw.padEnd(32, keyRaw);
  return keyRaw;
}

function refKwmMask(keyBytes) {
  const keyStr = Buffer.from(keyBytes).readBigUInt64LE(0).toString();
  const trimmed = refTrimKey(keyStr);
  const mask = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) mask[i] = KWM_PRE_DEFINED_KEY.charCodeAt(i) ^ trimmed.charCodeAt(i);
  return mask;
}

function buildKwmFile(plain, keyBig = 0x1122334455667788n) {
  const header = Buffer.alloc(0x400, 0xa5);
  Buffer.from(KWM_MAGIC, 'latin1').copy(header, 0);
  const key8 = Buffer.alloc(8);
  key8.writeBigUInt64LE(BigInt(keyBig), 0);
  key8.copy(header, 0x18);
  const mask = refKwmMask(key8);
  const enc = Buffer.from(plain);
  for (let i = 0; i < enc.length; i++) enc[i] ^= mask[i % 32];
  return { file: Buffer.concat([header, enc]), mask, key8 };
}

test('KWM：密钥掩码算法、路径识别、格式嗅探与整段/分段/流式解密一致', async () => {
  assert.equal(kwm.isKwmPath('song.kwm'), true);
  assert.equal(kwm.isKwmPath('Song.KWM'), true);
  assert.equal(kwm.isKwmPath('song.kgm'), false);

  // trimKey 三条分支
  assert.equal(kwm.trimKey('123'), '12312312312312312312312312312312');
  assert.equal(kwm.trimKey('x'.repeat(40)), 'x'.repeat(32));
  assert.equal(kwm.trimKey('y'.repeat(32)), 'y'.repeat(32));

  const plain = Buffer.concat([Buffer.from('fLaC', 'latin1'), pseudoRandom(1800 - 4, 101)]);
  const { file, mask, key8 } = buildKwmFile(plain);
  assert.deepEqual(kwm.createMaskFromKey(key8), mask);
  const originalFile = Buffer.from(file);

  const decoded = kwm.decodeKwmBuffer(file);
  assert.equal(decoded.format, 'flac');
  assert.equal(decoded.audioOffset, 0x400);
  assert.equal(decoded.audioSize, plain.length);
  assert.deepEqual(decoded.mask, mask);
  assert.deepEqual(decoded.audio, plain);
  assert.deepEqual(file, originalFile, 'decodeKwmBuffer 不应修改入参');

  const boundaries = [0, 1, 7, 31, 32, 33, 500, 1000, plain.length];
  const parts = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const s = boundaries[i];
    const e = boundaries[i + 1];
    parts.push(kwm.decryptKwmChunk(decoded, file.subarray(0x400 + s, 0x400 + e), s));
  }
  assert.deepEqual(Buffer.concat(parts), plain);
  assert.deepEqual(
    kwm.decryptKwmChunk(decoded, file.subarray(0x400 + 777, 0x400 + 900), 777),
    plain.subarray(777, 900),
  );

  await withTempDir('studio-kwm-', async (dir) => {
    const filePath = path.join(dir, 'song.kwm');
    fs.writeFileSync(filePath, file);
    const header = kwm.readKwmHeader(filePath);
    assert.equal(header.format, 'flac');
    assert.equal(header.audioOffset, 0x400);
    assert.equal(header.audioSize, plain.length);
    assert.deepEqual(header.mask, mask);

    assert.deepEqual(await collectStream(kwm.createKwmStream(filePath, header, 0, plain.length - 1)), plain);
    for (const [s, e] of [[0, 99], [31, 200], [500, 999], [plain.length - 50, plain.length - 1]]) {
      const got = await collectStream(kwm.createKwmStream(filePath, header, s, e));
      assert.deepEqual(got, plain.subarray(s, e + 1), `stream range ${s}-${e}`);
    }
  });

  // 其他格式嗅探（解密后开头魔数）
  assert.equal(kwm.sniffKwmFormat(Buffer.from('OggS....', 'latin1')), 'ogg');
  assert.equal(kwm.sniffKwmFormat(Buffer.from('ID3.....', 'latin1')), 'mp3');
  assert.equal(kwm.sniffKwmFormat(Buffer.from('0000ftyp', 'latin1')), 'm4a');
  assert.equal(kwm.sniffKwmFormat(Buffer.from('RIFFxxxxWAVE', 'latin1')), 'wav');
  assert.equal(kwm.sniffKwmFormat(Buffer.from([0xff, 0xf1, 0x50, 0x80])), 'aac');
  assert.equal(kwm.sniffKwmFormat(Buffer.from([0x11, 0x22, 0x33, 0x44])), '');

  // 非法文件
  const badMagic = Buffer.from(file);
  badMagic[0] ^= 0xff;
  assert.throws(() => kwm.decodeKwmBuffer(badMagic), /不是有效的 KWM 文件/);
  assert.throws(() => kwm.decodeKwmBuffer(Buffer.alloc(10)), /长度不足/);
  assert.throws(() => kwm.decodeKwmBuffer(Buffer.concat([Buffer.from(KWM_MAGIC, 'latin1'), Buffer.alloc(0x400 - 16)])), /没有音频数据/);
  await withTempDir('studio-kwm-bad-', async (dir) => {
    const badPath = path.join(dir, 'bad.kwm');
    fs.writeFileSync(badPath, badMagic);
    assert.throws(() => kwm.readKwmHeader(badPath), /魔数校验失败/);
  });
});

// ---------------------------------------------------------------------------
// XM
// ---------------------------------------------------------------------------

const XM_TYPES = [
  [' WAV', 'wav'],
  ['FLAC', 'flac'],
  [' MP3', 'mp3'],
  [' A4M', 'm4a'],
];

function buildXmFile({ plain, typeText = 'FLAC', key = 0x5a, dataOffset = 64 }) {
  const header = Buffer.alloc(0x10, 0);
  Buffer.from('ifmt', 'latin1').copy(header, 0, 0, 4);
  Buffer.from(typeText, 'latin1').copy(header, 4, 0, 4);
  header.fill(0xfe, 8, 12);
  header[0x0c] = dataOffset & 0xff;
  header[0x0d] = (dataOffset >> 8) & 0xff;
  header[0x0e] = (dataOffset >> 16) & 0xff;
  header[0x0f] = key & 0xff;
  const enc = Buffer.from(plain);
  for (let rel = dataOffset; rel < enc.length; rel++) {
    enc[rel] = (((enc[rel] ^ 0xff) + key) & 0xff);
  }
  return Buffer.concat([header, enc]);
}

test('XM：类型映射、整段/跨界分段/流式 Range 解密一致，非法文件抛错', async () => {
  assert.equal(xm.isXmPath('song.xm'), true);
  assert.equal(xm.isXmPath('Song.XM'), true);
  assert.equal(xm.isXmPath('song.xml'), false);

  for (const [typeText, expected] of XM_TYPES) {
    const plain = pseudoRandom(96, 7);
    const file = buildXmFile({ plain, typeText, key: 0x33, dataOffset: 16 });
    const decoded = xm.decodeXmBuffer(file);
    assert.equal(decoded.format, expected, typeText);
    assert.deepEqual(decoded.audio, plain, typeText);
    assert.equal(decoded.key, 0x33);
    assert.equal(decoded.dataOffset, 16);
  }

  const key = 0x9d;
  const dataOffset = 64;
  const plain = Buffer.concat([Buffer.from('fLaC', 'latin1'), pseudoRandom(1200 - 4, 201)]);
  const file = buildXmFile({ plain, typeText: 'FLAC', key, dataOffset });
  const originalFile = Buffer.from(file);

  const decoded = xm.decodeXmBuffer(file);
  assert.equal(decoded.format, 'flac');
  assert.equal(decoded.audioOffset, 0x10);
  assert.equal(decoded.audioSize, plain.length);
  assert.deepEqual(decoded.audio, plain);
  assert.deepEqual(file, originalFile, 'decodeXmBuffer 不应修改入参');

  const boundaries = [0, 1, 16, 63, 64, 65, 200, 700, plain.length];
  const parts = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const s = boundaries[i];
    const e = boundaries[i + 1];
    parts.push(xm.decryptXmChunk(decoded, file.subarray(0x10 + s, 0x10 + e), s));
  }
  assert.deepEqual(Buffer.concat(parts), plain);
  // 跨界单块：前半保持原样，后半解密
  assert.deepEqual(
    xm.decryptXmChunk(decoded, file.subarray(0x10 + 60, 0x10 + 70), 60),
    plain.subarray(60, 70),
  );
  assert.deepEqual(
    xm.decryptXmChunk(decoded, file.subarray(0x10 + 500, 0x10 + 640), 500),
    plain.subarray(500, 640),
  );

  await withTempDir('studio-xm-', async (dir) => {
    const filePath = path.join(dir, 'song.xm');
    fs.writeFileSync(filePath, file);
    const header = xm.readXmHeader(filePath);
    assert.equal(header.format, 'flac');
    assert.equal(header.key, key);
    assert.equal(header.dataOffset, dataOffset);
    assert.equal(header.audioOffset, 0x10);
    assert.equal(header.audioSize, plain.length);

    assert.deepEqual(await collectStream(xm.createXmStream(filePath, header, 0, plain.length - 1)), plain);
    for (const [s, e] of [[0, 20], [20, 100], [60, 70], [63, 65], [500, 999], [1100, plain.length - 1]]) {
      const got = await collectStream(xm.createXmStream(filePath, header, s, e));
      assert.deepEqual(got, plain.subarray(s, e + 1), `stream range ${s}-${e}`);
    }
  });

  // 非法文件
  assert.throws(() => xm.decodeXmBuffer(Buffer.alloc(8)), /XM 文件已损坏/);
  const badMagic = buildXmFile({ plain: pseudoRandom(100, 1), typeText: 'FLAC' });
  badMagic[0] = 0x00;
  assert.throws(() => xm.decodeXmBuffer(badMagic), /XM 文件已损坏/);
  const badFe = buildXmFile({ plain: pseudoRandom(100, 1), typeText: 'FLAC' });
  badFe[8] = 0x00;
  assert.throws(() => xm.decodeXmBuffer(badFe), /XM 文件已损坏/);
  const badType = buildXmFile({ plain: pseudoRandom(100, 1), typeText: 'FLAC' });
  Buffer.from('MP3 ', 'latin1').copy(badType, 4);
  assert.throws(() => xm.decodeXmBuffer(badType), /未知的 XM 文件类型/);
  await withTempDir('studio-xm-bad-', async (dir) => {
    const badPath = path.join(dir, 'bad.xm');
    fs.writeFileSync(badPath, badType);
    assert.throws(() => xm.readXmHeader(badPath), /未知的 XM 文件类型/);
  });
});

// ---------------------------------------------------------------------------
// TM
// ---------------------------------------------------------------------------

const TM_HEADER = Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]);

function buildTmFile(tail) {
  const corruptedHead = Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03, 0x04]);
  return Buffer.concat([corruptedHead, tail]);
}

test('TM：替换前 8 字节为 ftyp，整段/任意偏移/流式 Range 一致，非法文件抛错', async () => {
  for (const p of ['song.tm0', 'song.TM2', 'song.tm3', 'song.tm6']) {
    assert.equal(tm.isTmPath(p), true, p);
  }
  for (const p of ['song.tm1', 'song.tm4', 'song.tm', 'song.m4a']) {
    assert.equal(tm.isTmPath(p), false, p);
  }

  const tail = pseudoRandom(1200, 401);
  const file = buildTmFile(tail);
  const expected = Buffer.concat([TM_HEADER, tail]);
  const originalFile = Buffer.from(file);

  const decoded = tm.decodeTmBuffer(file);
  assert.equal(decoded.format, 'm4a');
  assert.equal(decoded.audioOffset, 0);
  assert.equal(decoded.audioSize, expected.length);
  assert.deepEqual(decoded.audio, expected);
  assert.deepEqual(file, originalFile, 'decodeTmBuffer 不应修改入参');

  const boundaries = [0, 1, 4, 7, 8, 9, 500, expected.length];
  const parts = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const s = boundaries[i];
    const e = boundaries[i + 1];
    parts.push(tm.decryptTmChunk({}, file.subarray(s, e), s));
  }
  assert.deepEqual(Buffer.concat(parts), expected);
  assert.deepEqual(tm.decryptTmChunk({}, file.subarray(5, 15), 5), expected.subarray(5, 15));
  assert.deepEqual(tm.decryptTmChunk({}, file.subarray(6, 9), 6), expected.subarray(6, 9));

  await withTempDir('studio-tm-', async (dir) => {
    const filePath = path.join(dir, 'song.tm0');
    fs.writeFileSync(filePath, file);
    const header = tm.readTmHeader(filePath);
    assert.equal(header.format, 'm4a');
    assert.equal(header.audioOffset, 0);
    assert.equal(header.audioSize, file.length);
    assert.deepEqual(header.head, file.subarray(0, 8));

    assert.deepEqual(await collectStream(tm.createTmStream(filePath, header, 0, expected.length - 1)), expected);
    for (const [s, e] of [[0, 3], [3, 10], [5, 100], [4, 7], [900, expected.length - 1]]) {
      const got = await collectStream(tm.createTmStream(filePath, header, s, e));
      assert.deepEqual(got, expected.subarray(s, e + 1), `stream range ${s}-${e}`);
    }
  });

  assert.throws(() => tm.decodeTmBuffer(Buffer.alloc(7)), /长度不足/);
  await withTempDir('studio-tm-bad-', async (dir) => {
    const badPath = path.join(dir, 'bad.tm2');
    fs.writeFileSync(badPath, Buffer.alloc(3));
    assert.throws(() => tm.readTmHeader(badPath), /长度不足/);
  });
});
