'use strict';

/**
 * 第三方平台适配器注册与能力矩阵（纯 Node，无 Electron 依赖）。
 *
 * 主进程在 electron/ipc.js 里调用 registerPlatformAdapterIpc(handle, deps) 接线；
 * 本模块只做纯转发与错误归一化，不直接接触 Electron API。
 *
 * 现有网易云（electron/netease.js）与本地曲库（electron/local-library.js）走原有 IPC，
 * 适配器层只覆盖 qq / kugou / kuwo / soda 四个平台。
 */

const { AdapterError } = require('./adapters/http');
const platformsMeta = require('./platforms');
const { createQqAdapter, CAPABILITIES: QQ_CAP } = require('./adapters/qq');
const { createKugouAdapter, CAPABILITIES: KUGOU_CAP } = require('./adapters/kugou');
const { createKuwoAdapter, CAPABILITIES: KUWO_CAP } = require('./adapters/kuwo');
const { createSodaAdapter, CAPABILITIES: SODA_CAP } = require('./adapters/soda');

const ADAPTER_DEFS = [
  { id: 'qq', name: 'QQ 音乐', capabilities: QQ_CAP, factory: createQqAdapter },
  { id: 'kugou', name: '酷狗音乐', capabilities: KUGOU_CAP, factory: createKugouAdapter },
  { id: 'kuwo', name: '酷我音乐', capabilities: KUWO_CAP, factory: createKuwoAdapter },
  { id: 'soda', name: '汽水音乐', capabilities: SODA_CAP, factory: createSodaAdapter },
];

const CAPABILITY_KEYS = ['search', 'songDetail', 'songUrl', 'lyric', 'playlist', 'login'];

/** 纯函数：返回某平台的能力矩阵（未知平台返回全 false；以 platforms.js 元数据为兜底） */
function platformCapabilities(platformId) {
  const id = String(platformId || '');
  const meta = platformsMeta.getPlatform(id);
  const def = ADAPTER_DEFS.find((d) => d.id === id);
  const out = {};
  for (const key of CAPABILITY_KEYS) {
    const fromAdapter = def ? Boolean(def.capabilities[key]) : Boolean(meta && meta.capabilities && meta.capabilities[key]);
    out[key] = fromAdapter;
  }
  return out;
}

/**
 * 实例化全部适配器。
 * @param {object} deps
 * @param {Function} [deps.fetch] 可注入 fetch（测试用）
 * @param {object} [deps.env] 预留环境变量覆盖（端点等）
 */
function createPlatformAdapters(deps = {}) {
  const adapters = {};
  for (const def of ADAPTER_DEFS) {
    adapters[def.id] = def.factory(deps);
  }
  return adapters;
}

/**
 * 注册适配器相关 IPC 通道。
 * @param {Function} handle ipc.js 里的 handle(channel, fn) 包装
 * @param {object} [deps] { adapters?: 已实例化适配器, fetch?, env? }
 */
function registerPlatformAdapterIpc(handle, deps = {}) {
  if (typeof handle !== 'function') throw new AdapterError('缺少 IPC handle 注册函数', 500);
  const adapters = deps.adapters || createPlatformAdapters(deps);

  const getAdapter = (platform) => {
    const adapter = adapters[String(platform || '')];
    if (!adapter) throw new AdapterError('未接入的平台：' + String(platform || ''), 404);
    return adapter;
  };

  handle('platform:adapterInfo', async () =>
    Object.values(adapters).map((a) => ({ id: a.id, name: a.name, capabilities: { ...a.capabilities } })),
  );
  handle('platform:search', async ({ platform, keywords, limit, offset } = {}) =>
    getAdapter(platform).search(keywords, { limit, offset }),
  );
  handle('platform:songDetail', async ({ platform, id } = {}) => getAdapter(platform).songDetail(id));
  handle('platform:songUrl', async ({ platform, id, quality } = {}) => getAdapter(platform).songUrl(id, { quality }));
  handle('platform:lyric', async ({ platform, id } = {}) => getAdapter(platform).lyric(id));

  return adapters;
}

module.exports = {
  AdapterError,
  ADAPTER_DEFS,
  CAPABILITY_KEYS,
  createPlatformAdapters,
  platformCapabilities,
  registerPlatformAdapterIpc,
};
