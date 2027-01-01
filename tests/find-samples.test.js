'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  FAMILY_BY_EXT,
  familyOfExt,
  familyOfFile,
  findEncryptedSamples,
  formatReport,
  parseArgs,
} = require('../scripts/find-encrypted-samples');

test('familyOfExt 把各平台加密扩展名映射到解码器族', () => {
  assert.equal(familyOfExt('.NCM'), 'ncm');
  assert.equal(familyOfExt('.qmc0'), 'qmc');
  assert.equal(familyOfExt('.qmcflac'), 'qmc');
  assert.equal(familyOfExt('.mflac0'), 'qmc');
  assert.equal(familyOfExt('.mgg1'), 'qmc');
  assert.equal(familyOfExt('.kgma'), 'kgm');
  assert.equal(familyOfExt('.vpr'), 'kgm');
  assert.equal(familyOfExt('.kwm'), 'kwm');
  assert.equal(familyOfExt('.xm'), 'xm');
  assert.equal(familyOfExt('.tm6'), 'tm');
  assert.equal(familyOfExt('.mp3'), '');
  assert.equal(familyOfExt(''), '');
  assert.equal(familyOfFile('/music/晴天.qmc0'), 'qmc');
  // 解码器族命名与 electron/decoders.js 的 KINDS 一致
  assert.deepEqual(Object.keys(FAMILY_BY_EXT).reduce((acc, ext) => {
    const f = FAMILY_BY_EXT[ext];
    if (!acc.includes(f)) acc.push(f);
    return acc;
  }, []).sort(), ['kgm', 'kwm', 'ncm', 'qmc', 'tm', 'xm']);
});

test('findEncryptedSamples 只读扫描目录并统计各解码器族，忽略普通音频与 node_modules', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-samples-'));
  try {
    fs.mkdirSync(path.join(tmp, 'sub'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'a.ncm'), Buffer.alloc(16));
    fs.writeFileSync(path.join(tmp, 'sub', 'b.qmc0'), Buffer.alloc(8));
    fs.writeFileSync(path.join(tmp, 'sub', 'c.tm2'), Buffer.alloc(4));
    fs.writeFileSync(path.join(tmp, 'song.mp3'), Buffer.alloc(4));
    fs.writeFileSync(path.join(tmp, 'cover.jpg'), Buffer.alloc(4));
    fs.writeFileSync(path.join(tmp, 'node_modules', 'skip.ncm'), Buffer.alloc(4));

    const before = fs.readFileSync(path.join(tmp, 'a.ncm'));
    const res = findEncryptedSamples([tmp, path.join(tmp, 'not-exist')], { max: 20 });
    assert.equal(res.files.length, 3);
    assert.deepEqual(res.counts, { ncm: 1, qmc: 1, kgm: 0, kwm: 0, xm: 0, tm: 1 });
    assert.ok(res.files.every((f) => f.name && f.ext && f.size > 0));
    assert.deepEqual(res.missing, [path.resolve(tmp, 'not-exist')]);
    // 不复制、不改动原文件
    assert.deepEqual(fs.readFileSync(path.join(tmp, 'a.ncm')), before);

    const text = formatReport(res);
    assert.match(text, /发现加密音频文件：3 个/);
    assert.match(text, /网易云 NCM × 1/);
    assert.match(text, /a\.ncm/);

    const limited = findEncryptedSamples([tmp], { max: 1 });
    assert.equal(limited.files.length, 1);

    const empty = findEncryptedSamples([path.join(tmp, 'sub')], { max: 5 });
    assert.equal(formatReport(findEncryptedSamples([path.join(tmp, 'not-exist')], { max: 5 })).includes('未发现任何'), true);
    assert.equal(empty.files.length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('parseArgs 支持目录列表与 --max', () => {
  assert.deepEqual(parseArgs(['D:\\music', '--max', '5']), { dirs: ['D:\\music'], max: 5 });
  assert.deepEqual(parseArgs([]), { dirs: [], max: 30 });
  assert.deepEqual(parseArgs(['--help']), { help: true });
});
