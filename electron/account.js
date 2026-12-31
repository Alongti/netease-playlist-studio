'use strict';

/**
 * 应用自有账号体系（接口预留）。
 * 当前版本不连接任何远程账号服务器：所有数据都保存在本机。
 * 后期开放注册 / 登录 / 多端同步时，直接实现这里的 IPC 通道并在渲染层启用入口即可，
 * 预留字段与调用约定保持不变：
 *   account:status  → 当前账号状态（supported / loggedIn / profile / message）
 *   account:register / account:login → 注册、登录（当前抛出 501）
 *   account:sync    → 同步 platforms.sessions / theme / daily / recommend / distill / local.folders
 */

const RESERVED_ENDPOINTS = [
  'account:status',
  'account:register',
  'account:login',
  'account:logout',
  'account:sync',
];

const RESERVED_SYNC_FIELDS = [
  'platforms.sessions',
  'theme',
  'daily',
  'recommend',
  'distill',
  'local.folders',
];

function accountState() {
  return {
    supported: false,
    reason: 'reserved',
    loggedIn: false,
    profile: null,
    message: '账号系统尚未开放，接口已预留；当前所有数据仅保存在本机。',
    reserved: { endpoints: [...RESERVED_ENDPOINTS], syncFields: [...RESERVED_SYNC_FIELDS] },
  };
}

function accountUnsupported(action) {
  const err = new Error(`账号${action || '功能'}尚未开放（接口已预留）`);
  err.code = 501;
  return err;
}

module.exports = { RESERVED_ENDPOINTS, RESERVED_SYNC_FIELDS, accountState, accountUnsupported };
