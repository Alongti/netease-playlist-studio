// 构建 Python 本地核心：python/dist/studio-core.exe（需要本机已安装 Python 3.9+ 与 PyInstaller）
// 用法：node scripts/build-core.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pyDir = path.join(root, 'python');
const python = process.env.PYTHON || 'python';

if (!fs.existsSync(path.join(pyDir, 'studio_core.py'))) {
  console.error('找不到 python/studio_core.py');
  process.exit(1);
}

const args = [
  '-m', 'PyInstaller',
  '--noconfirm', '--clean',
  '--onefile',
  '--name', 'studio-core',
  '--distpath', path.join(pyDir, 'dist'),
  '--workpath', path.join(pyDir, 'build'),
  '--specpath', pyDir,
  '--hidden-import', 'refactor',
  '--hidden-import', 'sequence',
  '--add-data', `references/classify.py${path.delimiter}references`,
  '--add-data', `references/generate_report.py${path.delimiter}references`,
  'studio_core.py',
];

console.log(`[build-core] ${python} ${args.join(' ')}`);
const res = spawnSync(python, args, { cwd: pyDir, stdio: 'inherit', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
if (res.status !== 0) {
  console.error('[build-core] 失败，退出码', res.status);
  process.exit(res.status || 1);
}
const exe = path.join(pyDir, 'dist', 'studio-core.exe');
if (!fs.existsSync(exe)) {
  console.error('[build-core] 未生成', exe);
  process.exit(1);
}
console.log('[build-core] 完成:', exe, (fs.statSync(exe).size / 1024 / 1024).toFixed(1) + ' MB');