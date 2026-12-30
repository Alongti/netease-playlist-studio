'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { estimateFeatures, moodOf, yearFromPublishTime, buildSequenceTrack, uniqStrings } = require('../electron/sequence.js');

test('estimateFeatures 根据曲风/标签/BPM 估算能量与情绪', () => {
  const rock = estimateFeatures({ genres: ['摇滚'], tags: ['热血', '燃'], bpm: 150 });
  assert.ok(rock.energy > 0.75, '摇滚+热血+快歌 应为高能量');
  assert.ok(rock.valence < 0.7);

  const quiet = estimateFeatures({ genres: ['民谣'], tags: ['安静', '治愈', '睡前'], bpm: 70 });
  assert.ok(quiet.energy < 0.35, '民谣+安静+慢歌 应为低能量');
  assert.ok(quiet.valence > 0.5);
  assert.equal(quiet.mood, '治愈');

  const neutral = estimateFeatures({});
  assert.equal(neutral.energy, 0.5);
  assert.equal(neutral.valence, 0.5);
});

test('moodOf 四象限映射', () => {
  assert.equal(moodOf(0.9, 0.8), '热烈');
  assert.equal(moodOf(0.9, 0.2), '力量');
  assert.equal(moodOf(0.2, 0.8), '治愈');
  assert.equal(moodOf(0.2, 0.2), '静谧');
});

test('yearFromPublishTime 解析年份并过滤无效值', () => {
  assert.equal(yearFromPublishTime(Date.UTC(2015, 5, 15)), 2015);
  assert.equal(yearFromPublishTime(0), null);
  assert.equal(yearFromPublishTime(null), null);
  assert.equal(yearFromPublishTime('abc'), null);
});

test('buildSequenceTrack 合并曲目与百科元数据', () => {
  const t = buildSequenceTrack(
    { id: 186016, name: '晴天', artists: ['周杰伦'], album: '叶惠美', durationMs: 269000, publishTime: 0 },
    { genres: ['流行-华语流行'], tags: ['思念', '浪漫'], languages: ['国语'], bpm: 69, year: 2003 },
  );
  assert.equal(t.id, 186016);
  assert.equal(t.year, 2003);
  assert.equal(t.bpm, 69);
  assert.deepEqual(t.languages, ['国语']);
  assert.equal(t.mood, '治愈');
  assert.ok(t.energy > 0 && t.energy < 1);
  // 缺年份时回退到 publishTime
  const t2 = buildSequenceTrack({ id: 2, name: 'x', publishTime: Date.UTC(2019, 3, 1) }, { genres: ['电子-EDM'], bpm: 128 });
  assert.equal(t2.year, 2019);
  assert.ok(t2.energy > 0.6);
});

test('uniqStrings 去重并保留首次出现的大小写', () => {
  assert.deepEqual(uniqStrings(['国语', '国语', 'English', 'english', '', null]), ['国语', 'English']);
});
