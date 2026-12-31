'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const decoders = require('../electron/decoders');
const audioTags = require('../electron/audio-tags');
const localLibrary = require('../electron/local-library');
const qmc = require('../electron/qmc');
const kwm = require('../electron/kwm');
const tm = require('../electron/tm');

/* ---------------- 构造夹具 ---------------- */

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake-png-cover-data')]);

function synchsafe(n) {
  return Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
}
function id3Frame(id, data) {
  const h = Buffer.alloc(10);
  h.write(id, 0, 'latin1');
  h.writeUInt32BE(data.length, 4);
  return Buffer.concat([h, data]);
}
function id3Text(id, text) {
  return id3Frame(id, Buffer.concat([Buffer.from([3]), Buffer.from(text, 'utf8')]));
}
function buildMp3WithId3({ title, artist, album, cover }) {
  const apic = Buffer.concat([Buffer.from([0]), Buffer.from('image/png\0', 'latin1'), Buffer.from([3]), Buffer.from([0]), cover]);
  const body = Buffer.concat([id3Text('TIT2', title), id3Text('TPE1', artist), id3Text('TALB', album), id3Frame('APIC', apic)]);
  const tag = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([3, 0, 0]), synchsafe(body.length), body]);
  // 音频段 0x400 字节，末尾 4 字节为 0xFF → 按 LE 读远大于 0x300，判定为 QMC v1 静态模式
  const audio = Buffer.alloc(0x400, 0x55);
  audio[audio.length - 4] = 0xff; audio[audio.length - 3] = 0xff; audio[audio.length - 2] = 0xff; audio[audio.length - 1] = 0xff;
  return Buffer.concat([tag, audio]);
}

function flacBlock(type, data, last = false) {
  const h = Buffer.from([(last ? 0x80 : 0) | type, (data.length >> 16) & 0xff, (data.length >> 8) & 0xff, data.length & 0xff]);
  return Buffer.concat([h, data]);
}
function flacPictureBlock({ mime, data }) {
  const be = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n, 0); return b; };
  return Buffer.concat([be(3), be(Buffer.byteLength(mime)), Buffer.from(mime, 'latin1'), be(0), be(1), be(1), be(24), be(0), be(data.length), data]);
}
function buildFlacWithMeta({ title, artist, album, date, cover, sampleRate = 44100, totalSamples = 44100 * 3 }) {
  const info = Buffer.alloc(34);
  const hi = ((sampleRate << 12) | (1 << 9) | (15 << 4)) >>> 0;
  info.writeUInt32BE(hi, 10);
  info.writeUInt32BE(totalSamples >>> 0, 14);
  const comments = ['TITLE=' + title, 'ARTIST=' + artist, 'ALBUM=' + album, 'DATE=' + date].map((s) => {
    const b = Buffer.from(s, 'utf8');
    const len = Buffer.alloc(4);
    len.writeUInt32LE(b.length, 0);
    return Buffer.concat([len, b]);
  });
  const vendor = Buffer.from('test', 'utf8');
  const vlen = Buffer.alloc(4); vlen.writeUInt32LE(vendor.length, 0);
  const count = Buffer.alloc(4); count.writeUInt32LE(comments.length, 0);
  const vc = Buffer.concat([vlen, vendor, count, ...comments]);
  const pic = flacPictureBlock({ mime: 'image/png', data: cover });
  return Buffer.concat([Buffer.from('fLaC', 'latin1'), flacBlock(0, info, false), flacBlock(4, vc, false), flacBlock(6, pic, true), Buffer.alloc(512)]);
}

const BE32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n, 0); return b; };
function mp4Box(type, ...parts) {
  const body = Buffer.concat(parts);
  return Buffer.concat([BE32(8 + body.length), Buffer.from(type, 'latin1'), body]);
}
function mp4DataBox(typeIndicator, payload) {
  return mp4Box('data', BE32(typeIndicator), BE32(0), payload);
}
function mp4Item(key, typeIndicator, payload) {
  return mp4Box(key, mp4DataBox(typeIndicator, payload));
}
function buildM4aWithMeta({ title, artist, album, cover }) {
  const ilst = mp4Box(
    'ilst',
    mp4Item('\u00a9nam', 1, Buffer.from(title, 'utf8')),
    mp4Item('\u00a9ART', 1, Buffer.from(artist, 'utf8')),
    mp4Item('\u00a9alb', 1, Buffer.from(album, 'utf8')),
    mp4Item('covr', 14, cover),
  );
  const meta = mp4Box('meta', Buffer.alloc(4), ilst);
  const udta = mp4Box('udta', meta);
  const moov = mp4Box('moov', udta);
  const ftyp = Buffer.concat([BE32(0x20), Buffer.from('ftyp', 'latin1'), Buffer.alloc(24)]);
  return Buffer.concat([ftyp, moov]);
}

function buildOggWithComments({ title, artist, album, cover }) {
  const commentList = [
    'TITLE=' + title,
    'ARTIST=' + artist,
    'ALBUM=' + album,
    'METADATA_BLOCK_PICTURE=' + flacPictureBlock({ mime: 'image/png', data: cover }).toString('base64'),
  ];
  const vendor = Buffer.from('test', 'utf8');
  const vlen = Buffer.alloc(4); vlen.writeUInt32LE(vendor.length, 0);
  const count = Buffer.alloc(4); count.writeUInt32LE(commentList.length, 0);
  const entries = commentList.map((s) => {
    const b = Buffer.from(s, 'utf8');
    const len = Buffer.alloc(4);
    len.writeUInt32LE(b.length, 0);
    return Buffer.concat([len, b]);
  });
  const commentPacket = Buffer.concat([Buffer.from([3]), Buffer.from('vorbis', 'latin1'), vlen, vendor, count, ...entries]);
  const identPacket = Buffer.concat([Buffer.from([1]), Buffer.from('vorbis', 'latin1'), Buffer.alloc(23)]);
  const page = (seq, headerType, payload) => {
    const segs = [];
    let rest = payload.length;
    while (rest >= 255) { segs.push(255); rest -= 255; }
    segs.push(rest);
    const head = Buffer.alloc(27);
    head.write('OggS', 0, 'latin1');
    head[5] = headerType;
    head.writeUInt32LE(1, 14);
    head.writeUInt32LE(seq, 18);
    head[26] = segs.length;
    return Buffer.concat([head, Buffer.from(segs), payload]);
  };
  return Buffer.concat([page(0, 2, identPacket), page(1, 0, commentPacket)]);
}

/* ---------------- 测试 ---------------- */

test('decoderKindForPath 覆盖全部平台加密扩展名', () => {
  assert.equal(decoders.decoderKindForPath('a.ncm'), 'ncm');
  for (const ext of ['qmc0', 'qmc3', 'qmcflac', 'qmcogg', 'mflac', 'mflac0', 'mgg', 'mgg1', 'tkm', 'bkcflac']) {
    assert.equal(decoders.decoderKindForPath(`x.${ext.toUpperCase()}`), 'qmc', ext);
  }
  for (const ext of ['kgm', 'kgma', 'vpr']) assert.equal(decoders.decoderKindForPath(`x.${ext}`), 'kgm', ext);
  assert.equal(decoders.decoderKindForPath('x.kwm'), 'kwm');
  assert.equal(decoders.decoderKindForPath('x.xm'), 'xm');
  for (const ext of ['tm0', 'tm2', 'tm3', 'tm6']) assert.equal(decoders.decoderKindForPath(`x.${ext}`), 'tm', ext);
  assert.equal(decoders.decoderKindForPath('x.mp3'), '');
  assert.equal(decoders.isEncryptedPath('x.mp3'), false);
  assert.equal(decoders.mimeForFormat('flac'), 'audio/flac');
});

test('audio-tags：解析 OGG 注释头与 METADATA_BLOCK_PICTURE 封面', () => {
  const ogg = buildOggWithComments({ title: 'OGG 标题', artist: '歌手甲', album: '专辑乙', cover: PNG });
  const tags = audioTags.parseOggTags(ogg);
  assert.equal(tags.title, 'OGG 标题');
  assert.equal(tags.artist, '歌手甲');
  assert.equal(tags.album, '专辑乙');
  assert.equal(tags.cover.mime, 'image/png');
  assert.deepEqual(tags.cover.data, PNG);
  assert.equal(audioTags.sniffFormat(ogg), 'ogg');
});

test('audio-tags：解析 M4A ilst 标题 / 歌手 / 专辑 / covr 封面', () => {
  const m4a = buildM4aWithMeta({ title: 'M4A 标题', artist: '歌手丙', album: '专辑丁', cover: PNG });
  const tags = audioTags.parseMp4Tags(m4a);
  assert.equal(tags.title, 'M4A 标题');
  assert.equal(tags.artist, '歌手丙');
  assert.equal(tags.album, '专辑丁');
  assert.equal(tags.cover.mime, 'image/png');
  assert.deepEqual(tags.cover.data, PNG);
  assert.equal(audioTags.sniffFormat(m4a), 'm4a');
  // 只截取 moov 的尾部片段也能兜底解析
  const moovOnly = m4a.subarray(0x20);
  const tailTags = audioTags.parseMp4Tags(moovOnly);
  assert.equal(tailTags.title, 'M4A 标题');
});

test('audio-tags：WAV LIST INFO 与 FLAC 时长', () => {
  const infoSub = (id, text) => {
    let payload = Buffer.from(text + '\0', 'utf8');
    let size = Buffer.alloc(4);
    size.writeUInt32LE(payload.length, 0);
    if (payload.length & 1) payload = Buffer.concat([payload, Buffer.from([0])]);
    return Buffer.concat([Buffer.from(id, 'latin1'), size, payload]);
  };
  const infoBody = Buffer.concat([infoSub('INAM', '瓦夫标题'), infoSub('IART', '歌手')]);
  const list = Buffer.concat([Buffer.from('INFO', 'latin1'), infoBody]);
  const listBox = Buffer.concat([Buffer.from('LIST', 'latin1'), Buffer.alloc(4), list]);
  listBox.writeUInt32LE(listBox.length - 8, 4);
  const wav = Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4), Buffer.from('WAVE', 'latin1'), listBox]);
  wav.writeUInt32LE(wav.length - 8, 4);
  const w = audioTags.parseWavInfo(wav);
  assert.equal(w.title, '瓦夫标题');
  assert.equal(w.artist, '歌手');
  assert.equal(audioTags.sniffFormat(wav), 'wav');
  // WAV 时长：byteRate=8000，data=4000 字节 → 500ms
  const fmt = Buffer.alloc(16);
  fmt.writeUInt32LE(8000, 8);
  const fmtBox = Buffer.concat([Buffer.from('fmt ', 'latin1'), Buffer.from([16, 0, 0, 0]), fmt]);
  const dataBox = Buffer.concat([Buffer.from('data', 'latin1'), Buffer.from([0xa0, 0x0f, 0, 0]), Buffer.alloc(4000)]);
  const wav2 = Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4), Buffer.from('WAVE', 'latin1'), fmtBox, dataBox]);
  assert.equal(audioTags.wavDurationMs(wav2), 500);
  const flac = buildFlacWithMeta({ title: 'T', artist: 'A', album: 'B', date: '2020', cover: PNG, sampleRate: 44100, totalSamples: 44100 * 3 });
  assert.equal(audioTags.flacDurationMs(flac), 3000);
});

test('QMC v1 静态加密的 MP3：扫描时解密读取 ID3 标签与封面', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-dec-qmc-'));
  const mp3 = buildMp3WithId3({ title: '晴天', artist: '周杰伦', album: '叶惠美', cover: PNG });
  const enc = Buffer.from(mp3);
  new qmc.QmcStaticCipher().decrypt(enc, 0); // 静态密码自反，再次异或即加密
  fs.writeFileSync(path.join(dir, '01. 周杰伦 - 晴天.qmc0'), enc);

  const header = decoders.readDecryptHeader(path.join(dir, '01. 周杰伦 - 晴天.qmc0'));
  assert.equal(header.kind, 'qmc');
  assert.equal(header.format, 'mp3');
  assert.equal(header.cipherKind, 'static');
  assert.deepEqual(decoders.readDecryptedRange(path.join(dir, '01. 周杰伦 - 晴天.qmc0'), header, 0, mp3.length), mp3);

  const coverDir = path.join(dir, 'covers');
  const tracks = localLibrary.scanFolders([dir], { coverDir });
  assert.equal(tracks.length, 1);
  const t = tracks[0];
  assert.equal(t.encrypted, 'qmc');
  assert.equal(t.format, 'mp3');
  assert.equal(t.title, '晴天');
  assert.equal(t.artist, '周杰伦');
  assert.equal(t.album, '叶惠美');
  assert.equal(t.coverExt, '.png');
  assert.deepEqual(fs.readFileSync(path.join(coverDir, t.id + '.png')), PNG);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('KWM 加密的 FLAC：扫描时解密读取 Vorbis 注释、封面与时长', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-dec-kwm-'));
  const flac = buildFlacWithMeta({ title: '海阔天空', artist: 'Beyond', album: '乐与怒', date: '1993', cover: PNG });
  const keyBytes = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
  const mask = kwm.createMaskFromKey(keyBytes);
  const payload = Buffer.alloc(flac.length + 0x100);
  for (let i = 0; i < payload.length; i++) payload[i] = (flac[i] ?? 0) ^ mask[i % 32];
  // 构造 0x400 字节头：magic + 0x18..0x20 密钥
  const header = Buffer.alloc(0x400, 0);
  Buffer.from('yeelion-kuwo-tme', 'latin1').copy(header, 0);
  keyBytes.copy(header, 0x18);
  fs.writeFileSync(path.join(dir, 'Beyond - 海阔天空.kwm'), Buffer.concat([header, payload]));

  const coverDir = path.join(dir, 'covers');
  const tracks = localLibrary.scanFolders([dir], { coverDir });
  assert.equal(tracks.length, 1);
  const t = tracks[0];
  assert.equal(t.encrypted, 'kwm');
  assert.equal(t.format, 'flac');
  assert.equal(t.title, '海阔天空');
  assert.equal(t.artist, 'Beyond');
  assert.equal(t.album, '乐与怒');
  assert.equal(t.durationMs, 3000);
  assert.equal(t.coverExt, '.png');
  assert.deepEqual(fs.readFileSync(path.join(coverDir, t.id + '.png')), PNG);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('TM 加密的 M4A：扫描时替换文件头并解析 ilst 元数据与封面', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-dec-tm-'));
  const m4a = buildM4aWithMeta({ title: '夜曲', artist: '周杰伦', album: '十一月的萧邦', cover: PNG });
  const enc = Buffer.from(m4a);
  enc.fill(0, 0, 8);
  fs.writeFileSync(path.join(dir, '周杰伦 - 夜曲.tm2'), enc);

  const coverDir = path.join(dir, 'covers');
  const tracks = localLibrary.scanFolders([dir], { coverDir });
  assert.equal(tracks.length, 1);
  const t = tracks[0];
  assert.equal(t.encrypted, 'tm');
  assert.equal(t.format, 'm4a');
  assert.equal(t.title, '夜曲');
  assert.equal(t.artist, '周杰伦');
  assert.equal(t.album, '十一月的萧邦');
  assert.equal(t.coverExt, '.png');
  assert.deepEqual(fs.readFileSync(path.join(coverDir, t.id + '.png')), PNG);
  assert.deepEqual(tm.decodeTmBuffer(enc).audio.subarray(8), m4a.subarray(8));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('损坏或缺少内嵌密钥的加密文件不阻塞扫描，退回文件名', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-dec-bad-'));
  fs.writeFileSync(path.join(dir, '某歌手 - 某歌曲.mflac'), Buffer.from('not a valid qmc file'));
  fs.writeFileSync(path.join(dir, '某歌手 - 某歌曲.kgm'), Buffer.from('broken kgm'));
  const tracks = localLibrary.scanFolders([dir]);
  assert.equal(tracks.length, 2);
  for (const t of tracks) {
    assert.ok(t.encrypted === 'qmc' || t.encrypted === 'kgm');
    assert.match(t.title, /某歌曲|某歌手/);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
