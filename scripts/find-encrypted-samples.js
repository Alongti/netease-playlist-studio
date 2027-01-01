#!/usr/bin/env node
'use strict';

/**
 * 真实版权加密音乐样本「只读扫描」小工具（对应台账 R-008）。
 *
 * - 只读取文件名 / 扩展名 / 大小 / 修改时间，不复制、不改动、不上传任何文件内容。
 * - 用途：在缺少真实样本时快速确认本机是否有 .ncm / .qmc* / .mflac* / .mgg* / .kgm* /
 *   .kgma / .vpr / .kwm / .xm / .tm0 / .tm2 / .tm3 / .tm6 文件，便于后续按
 *   docs/PROJECT_LOG.md §9.2「真实样本端到端验证」做隐藏窗口冒烟。
 *
 * 用法：
 *   node scripts/find-encrypted-samples.js [目录...] [--max 30]
 *   不传目录时默认扫描 build/、用户「音乐 / 下载 / 桌面 / 文档」目录。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

/** 扩展名 → 解码器族（与 electron/decoders.js 的 family 命名保持一致） */
const FAMILY_BY_EXT = {
  '.ncm': 'ncm',
  '.qmc': 'qmc',
  '.qmc0': 'qmc',
  '.qmc2': 'qmc',
  '.qmc3': 'qmc',
  '.qmcflac': 'qmc',
  '.qmcogg': 'qmc',
  '.qmcta': 'qmc',
  '.mflac': 'qmc',
  '.mflac0': 'qmc',
  '.mflac1': 'qmc',
  '.mgg': 'qmc',
  '.mgg0': 'qmc',
  '.mgg1': 'qmc',
  '.mggl': 'qmc',
  '.kgm': 'kgm',
  '.kgma': 'kgm',
  '.vpr': 'kgm',
  '.kwm': 'kwm',
  '.xm': 'xm',
  '.tm0': 'tm',
  '.tm2': 'tm',
  '.tm3': 'tm',
  '.tm6': 'tm',
};

const FAMILY_LABEL = {
  ncm: '网易云 NCM',
  qmc: 'QQ 音乐 QMC / MFLAC / MGG',
  kgm: '酷狗 KGM / KGMA / VPR',
  kwm: '酷我 KWM',
  xm: '虾米 XM',
  tm: 'QQ TM',
};

/** 取小写扩展名对应的解码器族；不是加密格式返回 '' */
function familyOfExt(ext) {
  return FAMILY_BY_EXT[String(ext || '').toLowerCase()] || '';
}

function familyOfFile(filePath) {
  return familyOfExt(path.extname(String(filePath || '')));
}

/**
 * 递归扫描目录，返回加密音频文件列表（只读 stat，不读内容）。
 * @param {string[]} roots 目录列表
 * @param {{max?: number, skipDirs?: string[]}} [opts]
 * @returns {{files: Array<{path: string, name: string, ext: string, family: string, size: number, mtimeMs: number}>, counts: Record<string, number>, visitedDirs: number, missing: string[]}}
 */
function findEncryptedSamples(roots, opts = {}) {
  const max = Number.isFinite(Number(opts.max)) && Number(opts.max) > 0 ? Number(opts.max) : 30;
  const skipNames = new Set(['node_modules', '.git', '$RECYCLE.BIN', 'System Volume Information']);
  const files = [];
  const counts = { ncm: 0, qmc: 0, kgm: 0, kwm: 0, xm: 0, tm: 0 };
  const missing = [];
  let visitedDirs = 0;

  const walk = (dir, depth) => {
    if (files.length >= max || depth > 12) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    visitedDirs += 1;
    for (const ent of entries) {
      if (files.length >= max) return;
      const full = path.join(dir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        if (skipNames.has(ent.name)) continue;
        walk(full, depth + 1);
        continue;
      }
      if (!ent.isFile()) continue;
      const family = familyOfFile(ent.name);
      if (!family) continue;
      let st;
      try {
        st = fs.statSync(full);
      } catch {
        continue;
      }
      counts[family] = (counts[family] || 0) + 1;
      files.push({
        path: full,
        name: ent.name,
        ext: path.extname(ent.name).toLowerCase(),
        family,
        size: st.size,
        mtimeMs: Math.round(st.mtimeMs),
      });
    }
  };

  for (const root of roots || []) {
    const abs = path.resolve(String(root));
    let ok = false;
    try {
      ok = fs.statSync(abs).isDirectory();
    } catch {
      ok = false;
    }
    if (!ok) {
      missing.push(abs);
      continue;
    }
    walk(abs, 0);
  }

  return { files, counts, visitedDirs, missing };
}

function defaultRoots() {
  const home = os.homedir();
  return [
    path.resolve(__dirname, '..', 'build'),
    path.join(home, 'Music'),
    path.join(home, 'Downloads'),
    path.join(home, 'Desktop'),
    path.join(home, 'Documents'),
  ];
}

function formatReport(result) {
  const lines = [];
  lines.push(`扫描目录数：${result.visitedDirs}；发现加密音频文件：${result.files.length} 个（最多列出上限内）`);
  const fams = Object.keys(FAMILY_LABEL).filter((f) => (result.counts[f] || 0) > 0);
  if (!fams.length) {
    lines.push('未发现任何 .ncm / .qmc* / .mflac* / .mgg* / .kgm* / .kwm / .xm / .tm* 文件。');
  } else {
    lines.push('按解码器族统计：' + fams.map((f) => `${FAMILY_LABEL[f]} × ${result.counts[f]}`).join('，'));
    for (const f of result.files) {
      const ts = new Date(f.mtimeMs).toISOString().slice(0, 10);
      lines.push(`- [${FAMILY_LABEL[f.family]}] ${f.name}（${Math.round(f.size / 1024)} KB，${ts}）`);
    }
  }
  if (result.missing.length) {
    lines.push('不存在的目录（已跳过）：' + result.missing.join('；'));
  }
  lines.push('提示：本工具只做只读扫描；真实样本验证步骤见 docs/PROJECT_LOG.md §9.2「真实样本端到端验证」。');
  return lines.join('\n');
}

function parseArgs(argv) {
  const dirs = [];
  let max = 30;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--max') {
      max = Number(argv[i + 1]) || 30;
      i += 1;
    } else if (a === '-h' || a === '--help') {
      return { help: true };
    } else {
      dirs.push(a);
    }
  }
  return { dirs, max };
}

function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    console.log('用法：node scripts/find-encrypted-samples.js [目录...] [--max 30]');
    return 0;
  }
  const roots = args.dirs.length ? args.dirs : defaultRoots();
  const result = findEncryptedSamples(roots, { max: args.max });
  console.log(formatReport(result));
  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { FAMILY_BY_EXT, FAMILY_LABEL, familyOfExt, familyOfFile, findEncryptedSamples, defaultRoots, formatReport, parseArgs };
