'use strict';

/**
 * 汽水音乐（字节 / 抖音系）适配器占位（探测日期 2027-01-01）。
 *
 * 实测结论：未找到可匿名访问的稳定公开接口。
 * - music.douyin.com / api.qishui.com 仅返回 HTML 或 404；
 * - 抖音 web music 接口无签名时被风控拦截（403 Blocked by ArgusSecurityPlugin）；
 * - 接口需要 X-Bogus / a_bogus / msToken 签名与登录态，无法在不伪造凭据的前提下接入。
 *
 * 所有能力保留关闭状态，调用时返回明确的中文降级错误。
 */

const { AdapterError } = require('./http');

const CAPABILITIES = {
  search: false,
  songDetail: false,
  songUrl: false,
  lyric: false,
  playlist: false,
  login: false,
};

const BLOCKED = '汽水音乐未找到可匿名访问的公开接口，需签名 / 登录，暂不可接入';

function createSodaAdapter(deps = {}) {
  void deps;
  const blocked = () => Promise.reject(new AdapterError(BLOCKED, 501));
  return {
    id: 'soda',
    name: '汽水音乐',
    capabilities: { ...CAPABILITIES },
    search: blocked,
    songDetail: blocked,
    songUrl: blocked,
    lyric: blocked,
    playlist: blocked,
  };
}

module.exports = { createSodaAdapter, CAPABILITIES, BLOCKED };
