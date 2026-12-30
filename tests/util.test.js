'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeCookieString, parsePlaylistSource, parseWikiSummary, chunk, splitSongTag } = require('../electron/util.js');
const { weapi, aesEncrypt } = require('../electron/weapi.js');

test('normalizeCookieString 去掉属性只保留键值', () => {
  const raw =
    'MUSIC_U=abc==; Max-Age=1296000; Expires=Wed, 30 Dec 2026 00:00:00 GMT; Path=/; HttpOnly; __csrf=csrf123; Path=/; Domain=.music.163.com';
  assert.equal(normalizeCookieString(raw), 'MUSIC_U=abc==; __csrf=csrf123');
  assert.equal(normalizeCookieString(''), '');
});

test('parsePlaylistSource 支持 ID、liked 与多种链接', () => {
  assert.deepEqual(parsePlaylistSource('2477745407'), { type: 'id', id: 2477745407 });
  assert.deepEqual(parsePlaylistSource('liked'), { type: 'liked' });
  assert.deepEqual(parsePlaylistSource('我喜欢的音乐'), { type: 'liked' });
  assert.deepEqual(parsePlaylistSource('https://music.163.com/playlist?id=3778678'), { type: 'id', id: 3778678 });
  assert.deepEqual(parsePlaylistSource('https://music.163.com/#/playlist?id=3778678&userid=1'), { type: 'id', id: 3778678 });
  assert.deepEqual(parsePlaylistSource('https://music.163.com/playlist/3778678/user'), { type: 'id', id: 3778678 });
  assert.throws(() => parsePlaylistSource(''));
  assert.throws(() => parsePlaylistSource('not-a-link'));
});

test('parseWikiSummary 提取曲风/标签/语种/BPM', () => {
  const sample = {
    code: 200,
    data: {
      blocks: [
        { code: 'SONG_PLAY_ABOUT_MUSIC_MEMORY', creatives: [] },
        {
          code: 'SONG_PLAY_ABOUT_SONG_BASIC',
          creatives: [
            { creativeType: 'songTag', resources: [{ uiElement: { mainTitle: { title: '流行-华语流行' } } }] },
            {
              creativeType: 'songBizTag',
              resources: [{ uiElement: { mainTitle: { title: '思念' } } }, { uiElement: { mainTitle: { title: '浪漫' } } }],
            },
            { creativeType: 'language', uiElement: { textLinks: [{ text: '国语' }] } },
            { creativeType: 'bpm', uiElement: { textLinks: [{ text: '69' }] } },
          ],
        },
      ],
    },
  };
  assert.deepEqual(parseWikiSummary(sample), {
    genres: ['流行-华语流行'],
    tags: ['思念', '浪漫'],
    languages: ['国语'],
    bpm: 69,
  });
  assert.deepEqual(parseWikiSummary(null), { genres: [], tags: [], languages: [], bpm: null });
  assert.deepEqual(parseWikiSummary({ data: { blocks: [] } }), { genres: [], tags: [], languages: [], bpm: null });
});

test('splitSongTag 拆分“曲风-语种”', () => {
  assert.deepEqual(splitSongTag('流行-华语流行'), { genre: '流行', sub: '华语流行' });
  assert.deepEqual(splitSongTag('摇滚'), { genre: '摇滚', sub: '' });
  assert.deepEqual(splitSongTag(''), { genre: '', sub: '' });
});

test('chunk 分块', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 3), []);
});

test('weapi 输出格式稳定', () => {
  const r = weapi({ name: '测试歌单' });
  assert.equal(typeof r.params, 'string');
  assert.match(r.params, /^[A-Za-z0-9+/=]+$/);
  assert.match(r.encSecKey, /^[0-9a-f]{256}$/);
  const a1 = aesEncrypt('hello', '0CoJUm6Qyw8W8jud');
  const a2 = aesEncrypt('hello', '0CoJUm6Qyw8W8jud');
  assert.equal(a1, a2);
  assert.notEqual(weapi({ a: 1 }).params, weapi({ a: 1 }).params);
});