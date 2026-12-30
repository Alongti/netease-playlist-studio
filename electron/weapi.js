'use strict';

// 网易云 weapi 请求加密（公开的接口签名算法，固定公开常量）。
// 参考公开实现：NeteaseCloudMusicApi / netease-playlist-organizer（MIT）。
const crypto = require('crypto');

const MODULUS =
  '00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7';
const PUBKEY = '010001';
const PRESET = '0CoJUm6Qyw8W8jud';
const IV = '0102030405060708';

function aesEncrypt(text, key) {
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(key, 'utf8'), Buffer.from(IV, 'utf8'));
  return cipher.update(text, 'utf8', 'base64') + cipher.final('base64');
}

function rsaEncrypt(secKeyStr) {
  const sec = Buffer.from(secKeyStr, 'utf8').reverse();
  const m = BigInt('0x' + MODULUS);
  const e = BigInt('0x' + PUBKEY);
  const x = BigInt('0x' + sec.toString('hex'));
  let h = (x ** e % m).toString(16);
  while (h.length < 256) h = '0' + h;
  return h;
}

function randomKey() {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let k = '';
  for (let i = 0; i < 16; i++) k += chars[Math.floor(Math.random() * chars.length)];
  return k;
}

/**
 * @param {Record<string, unknown>} payload
 * @returns {{params: string, encSecKey: string}}
 */
function weapi(payload) {
  const secretKey = randomKey();
  return {
    params: aesEncrypt(aesEncrypt(JSON.stringify(payload), PRESET), secretKey),
    encSecKey: rsaEncrypt(secretKey),
  };
}

module.exports = { weapi, aesEncrypt, rsaEncrypt, randomKey, MODULUS, PUBKEY, PRESET, IV };