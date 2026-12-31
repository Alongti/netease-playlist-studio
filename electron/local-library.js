'use strict';

/**
 * 本地音乐曲库：扫描文件夹、读取音频标签（ID3v2 / ID3v1 / FLAC Vorbis Comment + 内嵌封面）
 * 与同名 .lrc 歌词。全部在本机完成，不上传任何数据。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ncm = require('./ncm');
const decoders = require('./decoders');
const audioTags = require('./audio-tags');

// 通用音频 + 各平台加密下载格式（由内置解码器扫描、解析标签并实时解密播放）
const AUDIO_EXTS = new Set([
  '.mp3', '.flac', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.wma', '.ape', '.aiff', '.aif',
  '.ncm',
  '.qmc0', '.qmc2', '.qmc3', '.qmcflac', '.qmcogg', '.qmcra', '.qmca', '.bkcmp3', '.bkcflac', '.tkm',
  '.mflac', '.mflac0', '.mflac1', '.mgg', '.mgg0', '.mgg1', '.mggl',
  '.kgm', '.kgma', '.vpr', '.kwm', '.xm', '.tm0', '.tm2', '.tm3', '.tm6',
]);
const MAX_COVER_BYTES = 8 * 1024 * 1024;
const MAX_HEAD_BYTES = 12 * 1024 * 1024;

function fileId(filePath) {
  return crypto.createHash('sha1').update(String(filePath)).digest('hex').slice(0, 16);
}

/** 从文件名猜「歌手 - 歌名」 */
function parseFileName(filePath) {
  let base = path.basename(String(filePath), path.extname(String(filePath))).trim();
  base = base.replace(/^\d{1,3}[\s._-]+(?=\D)/, ''); // 去掉前置曲目序号
  const m = base.match(/^(.+?)\s*[-–—]\s*(.+)$/);
  if (m) return { artist: m[1].trim(), title: m[2].trim() };
  return { artist: '', title: base || path.basename(String(filePath)) };
}

function syncsafe(buf, off) {
  return ((buf[off] & 0x7f) << 21) | ((buf[off + 1] & 0x7f) << 14) | ((buf[off + 2] & 0x7f) << 7) | (buf[off + 3] & 0x7f);
}

function decodeText(enc, data) {
  const bytes = data && data.length ? data : Buffer.alloc(0);
  if (!bytes.length) return '';
  let text = '';
  try {
    if (enc === 0) {
      text = bytes.toString('latin1');
    } else if (enc === 1) {
      let label = 'utf-16le';
      let start = 0;
      if (bytes[0] === 0xff && bytes[1] === 0xfe) { label = 'utf-16le'; start = 2; }
      else if (bytes[0] === 0xfe && bytes[1] === 0xff) { label = 'utf-16be'; start = 2; }
      text = new TextDecoder(label).decode(bytes.subarray(start));
    } else if (enc === 2) {
      text = new TextDecoder('utf-16be').decode(bytes);
    } else {
      text = new TextDecoder('utf-8').decode(bytes);
    }
  } catch {
    text = bytes.toString('latin1');
  }
  return text.replace(/\u0000+$/g, '').replace(/\u0000/g, '').trim();
}

function decodeLegacyText(bytes) {
  const b = bytes && bytes.length ? bytes : Buffer.alloc(0);
  const trimmed = b.subarray(0, b.indexOf(0) >= 0 ? b.indexOf(0) : b.length);
  if (!trimmed.length) return '';
  try {
    return new TextDecoder('gbk').decode(trimmed).replace(/\u0000/g, '').trim();
  } catch {
    return trimmed.toString('latin1').trim();
  }
}

function readApic(data) {
  if (!data || data.length < 4) return null;
  const enc = data[0];
  let pos = 1;
  const mimeEnd = data.indexOf(0, pos);
  if (mimeEnd < 0) return null;
  const mime = data.subarray(pos, mimeEnd).toString('latin1').trim() || 'image/jpeg';
  pos = mimeEnd + 1;
  pos += 1; // picture type
  if (enc === 1 || enc === 2) {
    while (pos + 1 < data.length && !(data[pos] === 0 && data[pos + 1] === 0)) pos += 2;
    pos += 2;
  } else {
    while (pos < data.length && data[pos] !== 0) pos += 1;
    pos += 1;
  }
  if (pos >= data.length) return null;
  const image = data.subarray(pos);
  if (!image.length || image.length > MAX_COVER_BYTES) return null;
  return { mime, data: Buffer.from(image) };
}

/** 解析 ID3v2.2 / v2.3 / v2.4 标签 */
function parseId3v2(buf) {
  const out = { title: '', artist: '', album: '', year: '', cover: null };
  if (!buf || buf.length < 10 || buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return out;
  const ver = buf[3];
  if (ver !== 2 && ver !== 3 && ver !== 4) return out;
  const flags = buf[5];
  const size = syncsafe(buf, 6);
  const end = Math.min(buf.length, 10 + size);
  let pos = 10;
  if (flags & 0x40) {
    // 扩展头：v2.4 大小含自身，v2.3 不含
    if (pos + 4 <= end) {
      const ext = ver === 4 ? syncsafe(buf, pos) : buf.readUInt32BE(pos) + 4;
      pos += Math.max(0, ext);
    }
  }
  const textFrames =
    ver === 2
      ? { TT2: 'title', TP1: 'artist', TAL: 'album', TYE: 'year' }
      : { TIT2: 'title', TPE1: 'artist', TALB: 'album', TYER: 'year', TDRC: 'year' };
  while (pos + 6 <= end) {
    let id = '';
    let frameSize = 0;
    if (ver === 2) {
      id = buf.subarray(pos, pos + 3).toString('latin1');
      frameSize = (buf[pos + 3] << 16) | (buf[pos + 4] << 8) | buf[pos + 5];
      pos += 6;
    } else {
      id = buf.subarray(pos, pos + 4).toString('latin1');
      frameSize = ver === 4 ? syncsafe(buf, pos + 4) : buf.readUInt32BE(pos + 4);
      pos += 10;
    }
    if (!/^[A-Z0-9]{3,4}$/.test(id) || frameSize <= 0 || pos + frameSize > end) break;
    const data = buf.subarray(pos, pos + frameSize);
    pos += frameSize;
    const key = textFrames[id];
    if (key) {
      const text = decodeText(data[0], data.subarray(1));
      if (text && !out[key]) out[key] = text;
    } else if (id === 'APIC' && !out.cover) {
      out.cover = readApic(data);
    } else if (id === 'PIC' && !out.cover && ver === 2 && data.length > 6) {
      const fmt = data.subarray(1, 4).toString('latin1').toUpperCase();
      const mime = fmt === 'PNG' ? 'image/png' : 'image/jpeg';
      const enc = data[0];
      // 复用 APIC 解析：构造 "enc + mime\0 + type + desc + data"
      const rest = data.subarray(4);
      let p = 0;
      if (enc === 1 || enc === 2) {
        while (p + 1 < rest.length && !(rest[p] === 0 && rest[p + 1] === 0)) p += 2;
        p += 2;
      } else {
        while (p < rest.length && rest[p] !== 0) p += 1;
        p += 1;
      }
      const image = rest.subarray(p);
      if (image.length && image.length <= MAX_COVER_BYTES) out.cover = { mime, data: Buffer.from(image) };
    }
  }
  if (out.year.length > 4) out.year = out.year.slice(0, 4);
  return out;
}

function parseId3v1(tail) {
  const out = { title: '', artist: '', album: '', year: '' };
  if (!tail || tail.length < 128) return out;
  const t = tail.subarray(tail.length - 128);
  if (t.subarray(0, 3).toString('latin1') !== 'TAG') return out;
  out.title = decodeLegacyText(t.subarray(3, 33));
  out.artist = decodeLegacyText(t.subarray(33, 63));
  out.album = decodeLegacyText(t.subarray(63, 93));
  out.year = decodeLegacyText(t.subarray(93, 97));
  return out;
}

/** 解析 FLAC 的 Vorbis Comment（type 4）与 PICTURE（type 6） */
function parseFlac(buf) {
  const out = { title: '', artist: '', album: '', year: '', cover: null };
  if (!buf || buf.length < 8 || buf.subarray(0, 4).toString('latin1') !== 'fLaC') return out;
  let pos = 4;
  const artists = [];
  while (pos + 4 <= buf.length) {
    const header = buf[pos];
    const type = header & 0x7f;
    const last = Boolean(header & 0x80);
    const size = (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3];
    const start = pos + 4;
    const end = start + size;
    if (end > buf.length) break;
    if (type === 4 && size > 8) {
      try {
        let off = start;
        const vendorLen = buf.readUInt32LE(off);
        off += 4 + vendorLen;
        if (off + 4 <= end) {
          const count = buf.readUInt32LE(off);
          off += 4;
          for (let i = 0; i < count && off + 4 <= end; i++) {
            const len = buf.readUInt32LE(off);
            off += 4;
            if (off + len > end) break;
            const entry = buf.subarray(off, off + len).toString('utf8');
            off += len;
            const eq = entry.indexOf('=');
            if (eq <= 0) continue;
            const key = entry.slice(0, eq).toUpperCase();
            const val = entry.slice(eq + 1).trim();
            if (key === 'TITLE' && !out.title) out.title = val;
            else if (key === 'ARTIST' && val) artists.push(val);
            else if (key === 'ALBUM' && !out.album) out.album = val;
            else if (key === 'DATE' && !out.year) out.year = val.slice(0, 4);
          }
        }
      } catch { /* 标签损坏时退回文件名 */ }
    } else if (type === 6 && size > 32 && !out.cover) {
      try {
        let off = start;
        off += 4; // picture type
        const mimeLen = buf.readUInt32BE(off);
        off += 4;
        const mime = buf.subarray(off, off + mimeLen).toString('latin1') || 'image/jpeg';
        off += mimeLen;
        const descLen = buf.readUInt32BE(off);
        off += 4 + descLen;
        off += 16; // width height depth colors
        const dataLen = buf.readUInt32BE(off);
        off += 4;
        if (dataLen > 0 && dataLen <= MAX_COVER_BYTES && off + dataLen <= end) {
          out.cover = { mime, data: Buffer.from(buf.subarray(off, off + dataLen)) };
        }
      } catch { /* 忽略封面解析错误 */ }
    }
    if (last) break;
    pos = end;
  }
  if (artists.length) out.artist = Array.from(new Set(artists)).join(' / ');
  return out;
}

/** 从文件读取标签（最多读文件头 12MB 与末尾 128 字节 ID3v1） */
function extractTags(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const headLen = Math.min(stat.size, 10);
    const head10 = Buffer.alloc(headLen);
    fs.readSync(fd, head10, 0, headLen, 0);
    let readLen = Math.min(stat.size, 512 * 1024);
    if (headLen >= 10 && head10.subarray(0, 3).toString('latin1') === 'ID3') {
      readLen = Math.min(stat.size, Math.min(MAX_HEAD_BYTES, 10 + syncsafe(head10, 6) + 16));
    } else if (headLen >= 4 && head10.subarray(0, 4).toString('latin1') === 'fLaC') {
      readLen = Math.min(stat.size, 4 * 1024 * 1024);
    }
    const buf = Buffer.alloc(readLen);
    fs.readSync(fd, buf, 0, readLen, 0);
    let info = parseId3v2(buf);
    const flac = parseFlac(buf);
    info = {
      title: info.title || flac.title || '',
      artist: info.artist || flac.artist || '',
      album: info.album || flac.album || '',
      year: info.year || flac.year || '',
      cover: info.cover || flac.cover || null,
    };
    if ((!info.title || !info.artist) && stat.size >= 128) {
      const tail = Buffer.alloc(128);
      fs.readSync(fd, tail, 0, 128, stat.size - 128);
      const v1 = parseId3v1(tail);
      if (!info.title) info.title = v1.title;
      if (!info.artist) info.artist = v1.artist;
      if (!info.album) info.album = v1.album;
      if (!info.year) info.year = v1.year;
    }
    return info;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * 从加密音频解密后的内容中解析内嵌元数据与封面（QQ 音乐 / 酷狗 / 酷我 / 虾米 / TM）。
 * 按解密后的文件头判断真实格式，再从对应容器读取标签：
 * MP3 → ID3v2 / ID3v1；FLAC → VORBIS_COMMENT / PICTURE；OGG → Vorbis / Opus 注释；
 * M4A → moov/udta/meta/ilst（含 covr 封面）；WAV → LIST INFO。
 * @returns {{title:string,artist:string,album:string,year:string,cover:object|null,durationMs:number}}
 */
function extractDecryptedTags(filePath, header) {
  const out = { title: '', artist: '', album: '', year: '', cover: null, durationMs: 0 };
  const total = Math.max(0, Number(header.audioSize) || 0);
  if (!(total > 0) || !decoders.isEncryptedKind(header.kind) || header.kind === 'ncm') return out;
  const read = (start, len) => decoders.readDecryptedRange(filePath, header, start, len);
  const headLen = Math.min(total, 512 * 1024);
  let head = read(0, headLen);
  if (!head.length) return out;
  const format = header.format || audioTags.sniffFormat(head);
  try {
    // MP3：ID3v2（必要时按标签长度多读一些）+ 末尾 ID3v1 兜底
    if (head.length >= 10 && head.subarray(0, 3).toString('latin1') === 'ID3') {
      const tagSize = syncsafe(head, 6);
      const need = Math.min(total, Math.min(MAX_HEAD_BYTES, 10 + tagSize + 16));
      if (need > head.length) head = read(0, need);
      const id3 = parseId3v2(head);
      out.title = id3.title;
      out.artist = id3.artist;
      out.album = id3.album;
      out.year = id3.year;
      out.cover = id3.cover;
      if ((!out.title || !out.artist) && total >= 128) {
        const v1 = parseId3v1(read(total - 128, 128));
        if (!out.title) out.title = v1.title;
        if (!out.artist) out.artist = v1.artist;
        if (!out.album) out.album = v1.album;
        if (!out.year) out.year = v1.year;
      }
      return out;
    }
    // FLAC：VORBIS_COMMENT + PICTURE + STREAMINFO 时长
    if (head.subarray(0, 4).toString('latin1') === 'fLaC') {
      const flacBuf = read(0, Math.min(total, 4 * 1024 * 1024));
      const fl = parseFlac(flacBuf);
      out.title = fl.title;
      out.artist = fl.artist;
      out.album = fl.album;
      out.year = fl.year;
      out.cover = fl.cover;
      out.durationMs = audioTags.flacDurationMs(flacBuf);
      return out;
    }
    // OGG（Vorbis / Opus）
    if (head.subarray(0, 4).toString('latin1') === 'OggS') {
      const og = audioTags.parseOggTags(read(0, Math.min(total, 1024 * 1024)));
      out.title = og.title;
      out.artist = og.artist;
      out.album = og.album;
      out.year = og.year;
      out.cover = og.cover;
      return out;
    }
    // M4A / MP4（moov 通常在文件头，少数在文件尾，头部找不到时再读尾部片段）
    if (head.length >= 8 && (format === 'm4a' || head.subarray(4, 8).toString('latin1') === 'ftyp')) {
      let mp = audioTags.parseMp4Tags(read(0, Math.min(total, 4 * 1024 * 1024)));
      if (!mp.title && !mp.cover && total > 4 * 1024 * 1024) {
        const tailLen = Math.min(total, 4 * 1024 * 1024);
        const tail = audioTags.parseMp4Tags(read(total - tailLen, tailLen));
        mp = { ...tail, ...Object.fromEntries(Object.entries(mp).filter(([, v]) => v)) };
      }
      out.title = mp.title;
      out.artist = mp.artist;
      out.album = mp.album;
      out.year = mp.year;
      out.cover = mp.cover;
      return out;
    }
    // WAV：RIFF LIST INFO
    if (head.subarray(0, 4).toString('latin1') === 'RIFF') {
      const w = audioTags.parseWavInfo(head);
      out.title = w.title;
      out.artist = w.artist;
      out.album = w.album;
      out.year = w.year;
      out.durationMs = audioTags.wavDurationMs(head);
      return out;
    }
  } catch {
    /* 标签损坏时保留已解析到的字段 */
  }
  return out;
}

/** 递归列出文件夹内的音频文件 */
function listAudioFiles(folder, { maxDepth = 10 } = {}) {
  const out = [];
  const root = path.resolve(String(folder || ''));
  if (!fs.existsSync(root)) return out;
  const stack = [{ dir: root, depth: 0 }];
  while (stack.length) {
    const { dir, depth } = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (depth < maxDepth) stack.push({ dir: full, depth: depth + 1 });
      } else if (ent.isFile() && AUDIO_EXTS.has(path.extname(ent.name).toLowerCase())) {
        out.push(full);
      }
    }
  }
  out.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
  return out;
}

/** 同名 .lrc 歌词文件（兼容大小写） */
function lyricsPathFor(filePath) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath, path.extname(filePath));
  const direct = path.join(dir, base + '.lrc');
  try {
    if (fs.existsSync(direct)) return direct;
    const lower = (base + '.lrc').toLowerCase();
    for (const name of fs.readdirSync(dir)) {
      if (name.toLowerCase() === lower) return path.join(dir, name);
    }
  } catch { /* 目录不可读 */ }
  return '';
}

function readLyrics(filePath) {
  const p = lyricsPathFor(filePath);
  if (!p) return '';
  try {
    return fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return '';
  }
}

function coverExtFor(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('png')) return '.png';
  if (m.includes('webp')) return '.webp';
  if (m.includes('gif')) return '.gif';
  return '.jpg';
}

/**
 * 扫描多个文件夹，生成曲库曲目索引。
 * @param {string[]} folders
 * @param {{coverDir?: string, limit?: number, onProgress?: (p: {done:number,total:number,path:string})=>void}} [opts]
 */
function scanFolders(folders, opts = {}) {
  const { coverDir = '', limit = 5000, onProgress = null } = opts;
  const files = [];
  const seen = new Set();
  for (const folder of folders || []) {
    for (const f of listAudioFiles(folder)) {
      const key = process.platform === 'win32' ? f.toLowerCase() : f;
      if (seen.has(key)) continue;
      seen.add(key);
      files.push(f);
      if (files.length >= limit) break;
    }
    if (files.length >= limit) break;
  }
  if (coverDir) {
    try { fs.mkdirSync(coverDir, { recursive: true }); } catch { /* 忽略 */ }
  }
  const tracks = [];
  const now = Date.now();
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const id = fileId(file);
    const fallback = parseFileName(file);
    const ext = path.extname(file).slice(1).toLowerCase();
    let tags = { title: '', artist: '', album: '', year: '', cover: null };
    let encrypted = '';
    let format = ext === 'ncm' ? '' : ext;
    let durationMs = 0;
    const encKind = decoders.decoderKindForPath(file);
    if (encKind === 'ncm') {
      encrypted = 'ncm';
      try {
        const header = ncm.readNcmHeader(file);
        const m = ncm.metaToTrackMeta(header.meta);
        tags = {
          title: m.title,
          artist: m.artist,
          album: m.album,
          year: '',
          cover: header.cover ? { mime: header.coverMime, data: header.cover } : null,
        };
        format = m.format || 'mp3';
        durationMs = m.durationMs || 0;
      } catch {
        /* 损坏的 NCM 退回文件名，播放时再提示解码失败 */
      }
    } else if (encKind) {
      encrypted = encKind;
      try {
        const header = decoders.readDecryptHeader(file, encKind);
        const t = extractDecryptedTags(file, header);
        tags = { title: t.title, artist: t.artist, album: t.album, year: t.year, cover: t.cover };
        format = header.format || '';
        durationMs = t.durationMs || 0;
      } catch {
        /* 损坏或缺少内嵌密钥（如 STag）的加密文件退回文件名，播放时再提示 */
      }
    } else {
      try { tags = extractTags(file); } catch { /* 标签读取失败时退回文件名 */ }
    }
    let size = 0;
    try { size = fs.statSync(file).size; } catch { /* 忽略 */ }
    let coverExt = '';
    if (tags.cover && coverDir) {
      coverExt = coverExtFor(tags.cover.mime);
      try { fs.writeFileSync(path.join(coverDir, id + coverExt), tags.cover.data); } catch { coverExt = ''; }
    }
    tracks.push({
      id,
      platform: 'local',
      path: file,
      title: tags.title || fallback.title,
      artist: tags.artist || fallback.artist || '未知歌手',
      album: tags.album || '',
      year: tags.year || '',
      ext,
      format,
      encrypted,
      size,
      durationMs,
      coverExt,
      hasLyrics: Boolean(lyricsPathFor(file)),
      addedAt: now,
    });
    if (onProgress) {
      try { onProgress({ done: i + 1, total: files.length, path: file }); } catch { /* 忽略 */ }
    }
  }
  return tracks;
}

module.exports = {
  AUDIO_EXTS,
  fileId,
  parseFileName,
  parseId3v2,
  parseId3v1,
  parseFlac,
  extractTags,
  extractDecryptedTags,
  listAudioFiles,
  lyricsPathFor,
  readLyrics,
  coverExtFor,
  scanFolders,
};
