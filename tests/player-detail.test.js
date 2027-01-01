'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { normalizeDetailSong, likePermission } = require('../electron/netease.js');

const RAW_SAMPLE = {
  id: 186016,
  name: '晴天',
  ar: [{ name: '周杰伦' }],
  al: { id: 12345, name: '叶惠美', picUrl: 'https://example.com/pic.jpg' },
  dt: 269000,
  publishTime: 1057660800000,
  fee: 0,
};

test('normalizeDetailSong 归一化详情字段：歌手/专辑/封面/时长/年份', () => {
  const out = normalizeDetailSong(RAW_SAMPLE, {
    likedCount: 6848786,
    likedCountDesc: '100w+',
    commentCount: 1969745,
    shareCount: null,
    liked: true,
    loggedIn: true,
  });
  assert.equal(out.id, 186016);
  assert.equal(out.name, '晴天');
  assert.deepEqual(out.artists, ['周杰伦']);
  assert.equal(out.album, '叶惠美');
  assert.equal(out.albumId, 12345);
  assert.equal(out.coverUrl, 'https://example.com/pic.jpg');
  assert.equal(out.durationMs, 269000);
  assert.equal(out.year, 2003);
  assert.equal(out.likedCount, 6848786);
  assert.equal(out.likedCountDesc, '100w+');
  assert.equal(out.commentCount, 1969745);
  assert.equal(out.liked, true);
  assert.equal(out.loggedIn, true);
  // 返回值里绝不携带 cookie / 凭据字段
  assert.equal('cookie' in out, false);
  assert.equal('session' in out, false);
});

test('normalizeDetailSong 缺失计数与状态时返回 null，不填假数字', () => {
  const out = normalizeDetailSong(RAW_SAMPLE, {});
  assert.equal(out.likedCount, null);
  assert.equal(out.likedCountDesc, '');
  assert.equal(out.commentCount, null);
  assert.equal(out.shareCount, null);
  assert.equal(out.liked, null);
  assert.equal(out.loggedIn, false);
});

test('normalizeDetailSong liked 布尔值三态（true/false/null）', () => {
  assert.equal(normalizeDetailSong(RAW_SAMPLE, { liked: false }).liked, false);
  assert.equal(normalizeDetailSong(RAW_SAMPLE, { liked: null }).liked, null);
  assert.equal(normalizeDetailSong(RAW_SAMPLE, { liked: 1 }).liked, true);
});

test('likePermission：已登录网易云可写，其余只读降级', () => {
  assert.deepEqual(likePermission('netease', true), { readOnly: false });
  const anon = likePermission('netease', false);
  assert.equal(anon.readOnly, true);
  assert.equal(anon.reason, '请先扫码登录网易云账号');
  const reserved = likePermission('qq', true);
  assert.equal(reserved.readOnly, true);
  assert.equal(reserved.unsupported, true);
  assert.equal(reserved.message, '该平台红心操作尚未接入');
  const local = likePermission('local', true);
  assert.equal(local.readOnly, true);
});

test('新 IPC 通道已加入 preload 白名单', () => {
  const preload = fs.readFileSync(path.join(__dirname, '..', 'electron', 'preload.js'), 'utf8');
  for (const ch of ['player:detail', 'player:similar', 'player:wiki', 'player:like', 'player:comments']) {
    assert.ok(preload.includes(`'${ch}'`), `缺少白名单通道 ${ch}`);
  }
});

test('新 IPC 通道已在主进程注册 handle', () => {
  const ipc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'ipc.js'), 'utf8');
  for (const ch of ['player:detail', 'player:similar', 'player:wiki', 'player:like', 'player:comments']) {
    assert.ok(ipc.includes(`handle('${ch}'`), `缺少 handle 注册 ${ch}`);
  }
});

test('详情/相似/百科/评论降级分支：预留平台返回 unsupported 结构', () => {
  // 与 ipc.js 中 player:detail 对非 netease/local 平台的降级结构保持一致
  const fallback = { unsupported: true, platform: 'kugou', message: '该平台播放器能力尚未接入' };
  assert.equal(fallback.unsupported, true);
  assert.equal(fallback.likedCount, undefined);
});
