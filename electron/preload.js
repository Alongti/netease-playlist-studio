'use strict';

// 预加载脚本：只暴露白名单内的 IPC 通道给渲染进程
const { contextBridge, ipcRenderer } = require('electron');

const INVOKE_CHANNELS = new Set([
  'app:info',
  'update:state',
  'update:check',
  'update:download',
  'update:install',
  'auth:status',
  'auth:refresh',
  'auth:qr',
  'auth:qrCheck',
  'auth:logout',
  'playlists:list',
  'playlist:get',
  'classify:fetch',
  'daily:today',
  'daily:generate',
  'daily:url',
  'daily:event',
  'daily:summary',
  'daily:feedback',
  'distill:state',
  'distill:config',
  'distill:generate',
  'playlist:create',
  'playlist:delete',
  'refactor:run',
  'style:run',
  'sequence:run',
  'api:status',
  'api:search',
  'api:songDetail',
  'api:artistTop',
  'api:charts',
  'api:chartTracks',
  'export:text',
  'shell:openPath',
  'shell:showItem',
  'shell:openExternal',
]);

const EVENT_CHANNELS = new Set(['classify:progress', 'playlist:progress', 'sequence:progress', 'daily:progress', 'distill:progress', 'distill:done', 'distill:error', 'update:status', 'task:log']);

contextBridge.exposeInMainWorld('studio', {
  /** @param {string} channel @param {any} payload */
  invoke(channel, payload) {
    if (!INVOKE_CHANNELS.has(channel)) return Promise.reject(new Error('不允许的调用通道: ' + channel));
    return ipcRenderer.invoke(channel, payload);
  },
  /** 订阅主进程事件，返回取消函数 */
  on(channel, callback) {
    if (!EVENT_CHANNELS.has(channel) || typeof callback !== 'function') return () => {};
    const listener = (_ev, data) => callback(data);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});