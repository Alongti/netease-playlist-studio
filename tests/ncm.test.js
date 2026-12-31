'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const ncm = require('../electron/ncm');
const localLibrary = require('../electron/local-library');
const { Store } = require('../electron/store');

const CORE_KEY = Buffer.from('687A4852416D736F356B496E62617857', 'hex');
const META_KEY = Buffer.from('2331346C6A6B5F215C5D2630553C2728', 'hex');

function aesEncrypt(buf, key) {
  const cipher = crypto.createCipheriv('aes-128-ecb', key, null);
  cipher.setAutoPadding(true);
  return Buffer.concat([cipher.update(buf), cipher.final()]);
}

/** 按 NCM 格式构造测试用加密文件 */
function buildNcm({ audio, key, meta, cover }) {
  const keyPlain = Buffer.concat([Buffer.from('neteasecloudmusic', 'latin1'), key]);
  const encKey = Buffer.from(aesEncrypt(keyPlain, CORE_KEY));
  for (let i = 0; i < encKey.length; i++) encKey[i] ^= 0x64;

  const metaEnc = aesEncrypt(Buffer.from('music:' + JSON.stringify(meta), 'utf8'), META_KEY);
  const metaBody = Buffer.from("163 key(Don't modify):" + metaEnc.toString('base64'), 'utf8');
  for (let i = 0; i < metaBody.length; i++) metaBody[i] ^= 0x63;

  const box = ncm.buildKeyBox(key);
  const encAudio = ncm.xorKeystream(audio, box, 0);

  const le32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n, 0); return b; };
  const parts = [Buffer.from('CTENFDAM', 'latin1'), Buffer.from([0x01, 0x70]), le32(encKey.length), encKey, le32(metaBody.length), metaBody];
  parts.push(Buffer.alloc(4), Buffer.alloc(5));
  if (cover && cover.length) parts.push(le32(cover.length), cover);
  else parts.push(le32(0));
  parts.push(encAudio);
  return Buffer.concat(parts);
}

const KEY = Buffer.from('test-key-0123456789', 'utf8');
const META = {
  musicName: '夜空中最亮的星',
  artist: [['逃跑计划', 111], ['测试歌手', 222]],
  album: '世界',
  format: 'flac',
  bitrate: 999000,
  duration: 269000,
};
const COVER = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('fake-jpeg-cover')]);
const AUDIO = Buffer.from(Array.from({ length: 512 }, (_, i) => (i * 37 + 11) & 0xff));

test('isNcmBuffer / isNcmPath 识别 NCM 文件', () => {
  const buf = buildNcm({ audio: AUDIO, key: KEY, meta: META, cover: COVER });
  assert.equal(ncm.isNcmBuffer(buf), true);
  assert.equal(ncm.isNcmBuffer(Buffer.from('ID3xxxxx')), false);
  assert.equal(ncm.isNcmBuffer(null), false);
  assert.equal(ncm.isNcmPath('C:/Music/晴天.ncm'), true);
  assert.equal(ncm.isNcmPath('C:/Music/晴天.flac'), false);
  assert.throws(() => ncm.parseNcmBuffer(Buffer.from('not-an-ncm-file')), /不是有效的 NCM 文件/);
});

test('parseNcmBuffer 解密元数据、封面与音频', () => {
  const buf = buildNcm({ audio: AUDIO, key: KEY, meta: META, cover: COVER });
  const res = ncm.parseNcmBuffer(buf);
  assert.equal(res.format, 'flac');
  assert.equal(res.coverMime, 'image/jpeg');
  assert.deepEqual(res.cover, COVER);
  assert.deepEqual(res.audio, AUDIO);
  assert.equal(res.audioOffset, buf.length - AUDIO.length);
  const tags = ncm.metaToTrackMeta(res.meta);
  assert.equal(tags.title, '夜空中最亮的星');
  assert.equal(tags.artist, '逃跑计划 / 测试歌手');
  assert.equal(tags.album, '世界');
  assert.equal(tags.format, 'flac');
  assert.equal(tags.durationMs, 269000);
  assert.equal(tags.bitrate, 999000);
});

test('readNcmHeader 只读文件头，createNcmAudioStream 支持整段与任意 Range 解密', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ncm-'));
  const file = path.join(dir, '夜空中最亮的星.ncm');
  const buf = buildNcm({ audio: AUDIO, key: KEY, meta: META, cover: COVER });
  fs.writeFileSync(file, buf);
  const header = ncm.readNcmHeader(file);
  assert.equal(header.format, 'flac');
  assert.equal(header.size, buf.length);
  assert.equal(header.audioOffset, buf.length - AUDIO.length);
  assert.equal(header.coverMime, 'image/jpeg');
  assert.equal(ncm.mimeForFormat(header.format), 'audio/flac');

  const readRange = (start, end) =>
    new Promise((resolve, reject) => {
      const chunks = [];
      const s = ncm.createNcmAudioStream(file, header, start, end);
      s.on('data', (c) => chunks.push(c));
      s.on('end', () => resolve(Buffer.concat(chunks)));
      s.on('error', reject);
    });

  assert.deepEqual(await readRange(0, AUDIO.length - 1), AUDIO);
  assert.deepEqual(await readRange(0, 99), AUDIO.subarray(0, 100));
  assert.deepEqual(await readRange(100, 299), AUDIO.subarray(100, 300));
  assert.deepEqual(await readRange(500, 511), AUDIO.subarray(500, 512));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('xorKeystream 与偏移相关：分段加密结果与一次加密一致', () => {
  const box = ncm.buildKeyBox(KEY);
  const whole = ncm.xorKeystream(AUDIO, box, 0);
  const part1 = ncm.xorKeystream(AUDIO.subarray(0, 100), box, 0);
  const part2 = ncm.xorKeystream(AUDIO.subarray(100, 300), box, 100);
  const part3 = ncm.xorKeystream(AUDIO.subarray(300), box, 300);
  assert.deepEqual(Buffer.concat([part1, part2, part3]), whole);
  // 再异或一次还原明文
  assert.deepEqual(ncm.xorKeystream(whole, box, 0), AUDIO);
});

test('scanFolders 识别 .ncm：读取元数据 / 真实格式 / 封面 / 时长并写入曲库索引', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ncm-scan-'));
  const music = path.join(dir, 'music');
  const covers = path.join(dir, 'covers');
  fs.mkdirSync(music, { recursive: true });
  fs.writeFileSync(path.join(music, '夜空中最亮的星.ncm'), buildNcm({ audio: AUDIO, key: KEY, meta: META, cover: COVER }));
  fs.writeFileSync(path.join(music, '普通歌曲.mp3'), Buffer.from('ID3-fake-mp3'));
  fs.writeFileSync(path.join(music, '夜空中最亮的星.lrc'), '[00:00.00]夜空中最亮的星');

  const tracks = localLibrary.scanFolders([music], { coverDir: covers });
  assert.equal(tracks.length, 2);
  const t = tracks.find((x) => x.ext === 'ncm');
  assert.ok(t);
  assert.equal(t.encrypted, 'ncm');
  assert.equal(t.format, 'flac');
  assert.equal(t.title, '夜空中最亮的星');
  assert.equal(t.artist, '逃跑计划 / 测试歌手');
  assert.equal(t.album, '世界');
  assert.equal(t.durationMs, 269000);
  assert.equal(t.coverExt, '.jpg');
  assert.equal(t.hasLyrics, true);
  assert.deepEqual(fs.readFileSync(path.join(covers, t.id + '.jpg')), COVER);

  // Store 归一化保留解码字段
  const storeDir = path.join(dir, 'store');
  fs.mkdirSync(storeDir);
  const store = new Store(storeDir);
  const local = store.setLocal({ folders: [music], tracks });
  const kept = local.tracks.find((x) => x.ext === 'ncm');
  assert.equal(kept.encrypted, 'ncm');
  assert.equal(kept.format, 'flac');
  assert.equal(kept.durationMs, 269000);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('损坏的 .ncm 仍可被扫描（退回文件名），不阻塞其它歌曲', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ncm-bad-'));
  fs.writeFileSync(path.join(dir, '坏掉的歌.ncm'), Buffer.from('CTENFDAM-broken'));
  const tracks = localLibrary.scanFolders([dir]);
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].encrypted, 'ncm');
  assert.equal(tracks[0].title, '坏掉的歌');
  assert.equal(tracks[0].format, '');
  fs.rmSync(dir, { recursive: true, force: true });
});
