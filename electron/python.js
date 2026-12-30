'use strict';

// 调用随应用分发的本地计算核心（studio-core.exe），开发模式下回退到源码 + 本机 Python。
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

/**
 * 解析核心入口。
 * @param {{isPackaged:boolean, resourcesPath:string, appPath:string, devPython?:string}} opts
 * @returns {{cmd:string, baseArgs:string[], label:string}}
 */
function resolveCore(opts) {
  const packagedExe = path.join(opts.resourcesPath || '', 'core', 'studio-core.exe');
  const devExe = path.join(opts.appPath || '', 'python', 'dist', 'studio-core.exe');
  const devScript = path.join(opts.appPath || '', 'python', 'studio_core.py');
  if (opts.isPackaged) return { cmd: packagedExe, baseArgs: [], label: 'studio-core.exe (packaged)' };
  if (fs.existsSync(devExe)) return { cmd: devExe, baseArgs: [], label: 'studio-core.exe (dev)' };
  const py = opts.devPython || process.env.STUDIO_PYTHON || 'python';
  return { cmd: py, baseArgs: [devScript], label: 'python ' + devScript + ' (dev)' };
}

/**
 * 运行核心子命令，逐行回调输出。
 * @param {{isPackaged:boolean, resourcesPath:string, appPath:string, devPython?:string}} opts
 * @param {string[]} args
 * @param {{onLine?:(line:string, stream:'stdout'|'stderr')=>void, timeoutMs?:number}} [runOpts]
 * @returns {Promise<{code:number, stdout:string, stderr:string}>}
 */
function runCore(opts, args, runOpts = {}) {
  const core = resolveCore(opts);
  if (opts.isPackaged && !fs.existsSync(core.cmd)) {
    return Promise.reject(new Error('缺少本地核心程序：' + core.cmd));
  }
  const onLine = runOpts.onLine || (() => {});
  const timeoutMs = runOpts.timeoutMs || 10 * 60 * 1000;
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(core.cmd, [...core.baseArgs, ...args], {
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
    } catch (e) {
      return reject(new Error('无法启动本地核心：' + (e && e.message ? e.message : e)));
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error('本地核心执行超时'));
    }, timeoutMs);
    const makeLineReader = (streamName) => {
      let buf = '';
      return (chunk) => {
        buf += chunk;
        const parts = buf.split(/\r?\n/);
        buf = parts.pop() || '';
        for (const line of parts) if (line.trim()) onLine(line, streamName);
      };
    };
    const outReader = makeLineReader('stdout');
    const errReader = makeLineReader('stderr');
    child.stdout.on('data', (d) => { const s = d.toString('utf8'); stdout += s; outReader(s); });
    child.stderr.on('data', (d) => { const s = d.toString('utf8'); stderr += s; errReader(s); });
    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('无法启动本地核心：' + (e && e.message ? e.message : e)));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: code === null ? -1 : code, stdout, stderr });
    });
  });
}

module.exports = { resolveCore, runCore };