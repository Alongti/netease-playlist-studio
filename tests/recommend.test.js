'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rec = require('../electron/recommend');
const { Store } = require('../electron/store');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function sampleTrack(id, patch = {}) {
  return {
    id,
    name: 'Song ' + id,
    artists: ['Artist A'],
    album: 'Album',
    durationMs: 240000,
    coverUrl: '',
    genres: ['流行-华语流行'],
    genreKeys: ['流行'],
    tags: ['流行', '伤感'],
    languages: ['国语'],
    bpm: 100,
    year: 2020,
    energy: 0.5,
    valence: 0.5,
    mood: '治愈',
    ...patch,
  };
}

function withSeed(track, weight = 1) {
  return { ...track, weight };
}

test('classifyPlayStatus：跳过 / 短听 / 听了一段 / 听完 四种行为', () => {
  assert.equal(rec.classifyPlayStatus({ listenedMs: 0, durationMs: 240000 }), 'skipped');
  assert.equal(rec.classifyPlayStatus({ listenedMs: 4999, durationMs: 240000 }), 'skipped');
  assert.equal(rec.classifyPlayStatus({ listenedMs: 5000, durationMs: 240000 }), 'short');
  assert.equal(rec.classifyPlayStatus({ listenedMs: 40000, durationMs: 240000 }), 'short');
  assert.equal(rec.classifyPlayStatus({ listenedMs: 80000, durationMs: 240000 }), 'partial');
  assert.equal(rec.classifyPlayStatus({ listenedMs: 100000, durationMs: 240000 }), 'partial');
  assert.equal(rec.classifyPlayStatus({ listenedMs: 180000, durationMs: 240000 }), 'completed');
  assert.equal(rec.classifyPlayStatus({ listenedMs: 1000, durationMs: 240000, ended: true }), 'completed');
  // 短歌（40 秒）：10 秒已经听了 25%，但仍小于 35% → short；20 秒 → partial
  assert.equal(rec.classifyPlayStatus({ listenedMs: 10000, durationMs: 40000 }), 'short');
  assert.equal(rec.classifyPlayStatus({ listenedMs: 20000, durationMs: 40000 }), 'partial');
  // 时长未知时按 60 秒封顶
  assert.equal(rec.classifyPlayStatus({ listenedMs: 20000, durationMs: 0 }), 'short');
  assert.equal(rec.classifyPlayStatus({ listenedMs: 90000, durationMs: 0 }), 'partial');
});

test('mergePlayStatus：已听完的歌重播后跳过仍保持 completed；不可播放只在未播放时生效', () => {
  assert.equal(rec.mergePlayStatus('completed', 'skipped'), 'completed');
  assert.equal(rec.mergePlayStatus('short', 'completed'), 'completed');
  assert.equal(rec.mergePlayStatus('pending', 'unavailable'), 'unavailable');
  assert.equal(rec.mergePlayStatus('short', 'unavailable'), 'short');
  assert.equal(rec.mergePlayStatus('pending', 'skipped'), 'skipped');
  assert.equal(rec.mergePlayStatus('partial', 'skipped'), 'skipped');
});

test('toFeatureTrack：拆分主曲风、保留标签并估算氛围', () => {
  const ft = rec.toFeatureTrack(
    { id: 1, name: '测试', artists: ['歌手'], album: '专辑', durationMs: 200000 },
    { genres: ['流行-华语流行', '摇滚-华语摇滚'], tags: ['热血', '摇滚'], languages: ['国语'], bpm: 140, year: 2018 },
  );
  assert.equal(ft.id, 1);
  assert.deepEqual(ft.genreKeys.sort(), ['摇滚', '流行'].sort());
  assert.ok(ft.energy > 0.6, '高 BPM + 摇滚/热血 应该是高能量');
  assert.equal(ft.bpm, 140);
  assert.equal(ft.year, 2018);
});

test('buildTasteProfile：最近播放种子蒸馏出曲风 / 歌手 / 语种 / BPM / 能量偏好', () => {
  const seeds = [
    withSeed(sampleTrack(1, { genreKeys: ['流行'], genres: ['流行-华语流行'], artists: ['周杰伦'], languages: ['国语'], bpm: 90, energy: 0.45, valence: 0.6, mood: '治愈' }), 1),
    withSeed(sampleTrack(2, { genreKeys: ['流行'], genres: ['流行-华语流行'], artists: ['周杰伦'], languages: ['国语'], bpm: 86, energy: 0.42, valence: 0.58, mood: '治愈' }), 0.8),
    withSeed(sampleTrack(3, { genreKeys: ['摇滚'], genres: ['摇滚-欧美摇滚'], artists: ['Coldplay'], languages: ['英语'], bpm: 120, energy: 0.7, valence: 0.5, mood: '力量' }), 0.4),
  ];
  const profile = rec.buildTasteProfile({ seedTracks: seeds });
  assert.equal(profile.genres['流行'], 1);
  assert.ok(profile.genres['摇滚'] < 0.5);
  assert.equal(profile.artists['周杰伦'], 1);
  assert.equal(profile.languages['国语'], 1);
  assert.ok(Math.abs(profile.bpmAvg - (90 * 1 + 86 * 0.8 + 120 * 0.4) / 2.2) < 1.5);
  assert.ok(profile.energyAvg < 0.55);
  assert.equal(profile.seedCount, 3);
});

test('buildTasteProfile：听完 / 听了一段的正反馈会强化口味，跳过/短听不会进入画像', () => {
  const seeds = [withSeed(sampleTrack(1, { genreKeys: ['流行'], artists: ['A'], bpm: 100 }), 1)];
  const feedback = [
    { ...sampleTrack(10, { genreKeys: ['电子'], artists: ['B'], bpm: 128, tags: ['电音'], mood: '热烈' }), status: 'completed' },
    { ...sampleTrack(11, { genreKeys: ['民谣'], artists: ['C'], bpm: 80, tags: ['民谣'], mood: '静谧' }), status: 'short' },
  ];
  const profile = rec.buildTasteProfile({ seedTracks: seeds, feedback });
  assert.ok(profile.genres['电子'] > 0.4, '听完的电子歌应提升电子权重');
  assert.equal(profile.genres['民谣'], undefined, '短听的歌不应进入正向画像');
  assert.equal(profile.positiveCount, 1);
});

test('scoreCandidate：画像匹配的候选得分高于不匹配候选；相似来源分有效', () => {
  const seeds = [
    withSeed(sampleTrack(1, { genreKeys: ['流行'], genres: ['流行-华语流行'], artists: ['周杰伦'], languages: ['国语'], bpm: 90, energy: 0.45, valence: 0.6, mood: '治愈', tags: ['流行', '抒情'] }), 1),
    withSeed(sampleTrack(2, { genreKeys: ['流行'], genres: ['流行-华语流行'], artists: ['周杰伦'], languages: ['国语'], bpm: 88, energy: 0.45, valence: 0.6, mood: '治愈', tags: ['流行', '抒情'] }), 0.8),
  ];
  const profile = rec.buildTasteProfile({ seedTracks: seeds });
  const good = {
    ...sampleTrack(101, { genreKeys: ['流行'], genres: ['流行-华语流行'], artists: ['林俊杰'], languages: ['国语'], bpm: 90, energy: 0.45, valence: 0.6, mood: '治愈', tags: ['流行', '抒情'] }),
    source: { simiScore: 0.8, paths: 1 },
  };
  const bad = {
    ...sampleTrack(102, { genreKeys: ['金属'], genres: ['金属-死亡金属'], artists: ['Unknown'], languages: ['英语'], bpm: 170, energy: 0.95, valence: 0.2, mood: '力量', tags: ['愤怒'] }),
    source: { simiScore: 0.2, paths: 1 },
  };
  const sGood = rec.scoreCandidate(good, profile, []);
  const sBad = rec.scoreCandidate(bad, profile, []);
  assert.ok(sGood.taste > sBad.taste + 0.2, `taste good=${sGood.taste} bad=${sBad.taste}`);
  assert.ok(sGood.score > sBad.score + 0.15);
  assert.equal(sGood.penalty, 0);
  // 来自每日推荐的候选有来源加成
  const fromRec = rec.scoreCandidate({ ...bad, source: { fromRecommend: true, paths: 1 } }, profile, []);
  assert.ok(fromRec.source > sBad.source);
});

test('feedbackPenalty：用户确认的原因会降低同类候选分数，但「现在没心情」不调整口味', () => {
  const base = sampleTrack(201, { genreKeys: ['流行'], artists: ['周杰伦'], bpm: 130, energy: 0.45, valence: 0.6, mood: '治愈' });
  const candidate = { ...base, source: { simiScore: 0.8, paths: 1 } };
  const profile = rec.buildTasteProfile({ seedTracks: [withSeed(base, 1)] });
  const before = rec.scoreCandidate(candidate, profile, []);

  const neg = {
    ...sampleTrack(300, { genreKeys: ['流行'], artists: ['周杰伦'], bpm: 130, energy: 0.45, valence: 0.6, mood: '治愈' }),
    status: 'short', listenedMs: 20000, durationMs: 240000, reasons: ['artist', 'genre'], confirmed: true,
  };
  const penalized = rec.feedbackPenalty(candidate, [neg]);
  assert.ok(penalized >= 0.44, '歌手 + 曲风原因应有明显惩罚，实际 ' + penalized);
  const after = rec.scoreCandidate(candidate, profile, [neg]);
  assert.ok(after.score < before.score - 0.35);

  // 节奏太快：只惩罚不比被跳过歌更慢的候选
  const fastNeg = { ...sampleTrack(301, { bpm: 100 }), status: 'skipped', listenedMs: 2000, durationMs: 240000, reasons: ['tempo_fast'], confirmed: true };
  const fastCand = { ...sampleTrack(302, { genreKeys: ['电子'], artists: ['Z'], bpm: 150 }), source: { simiScore: 0.5, paths: 1 } };
  const slowCand = { ...sampleTrack(303, { genreKeys: ['民谣'], artists: ['Y'], bpm: 75 }), source: { simiScore: 0.5, paths: 1 } };
  assert.ok(rec.feedbackPenalty(fastCand, [fastNeg]) > rec.feedbackPenalty(slowCand, [fastNeg]));

  // 现在没心情听：不产生任何惩罚
  const moodNeg = { ...sampleTrack(304), status: 'skipped', listenedMs: 1000, durationMs: 240000, reasons: ['mood_now'], confirmed: true };
  assert.equal(rec.feedbackPenalty(candidate, [moodNeg]), 0);

  // 没有原因只做弱降权
  const implicit = { ...sampleTrack(305, { artists: ['周杰伦'] }), status: 'skipped', listenedMs: 1500, durationMs: 240000, reasons: [] };
  assert.ok(rec.feedbackPenalty(candidate, [implicit]) > 0);
  assert.ok(rec.feedbackPenalty(candidate, [implicit]) < rec.feedbackPenalty(candidate, [neg]));
});

test('selectDailyTracks：最多 20 首、同歌手最多 2 首、结果确定可复现', () => {
  const candidates = [];
  // 12 个歌手各 3 首，前 3 个歌手分数明显更高：不做约束会被这几个歌手占据
  for (let a = 0; a < 12; a++) {
    for (let i = 0; i < 3; i++) {
      const id = 1000 + a * 10 + i;
      candidates.push({
        ...sampleTrack(id, {
          artists: ['歌手' + a],
          genreKeys: ['曲风' + (id % 6)],
          mood: ['治愈', '热烈', '力量', '静谧'][id % 4],
          score: 0.95 - a * 0.03 - i * 0.004,
        }),
      });
    }
  }
  const picked = rec.selectDailyTracks(candidates, { limit: 20, seed: '2026-12-31#1' });
  assert.equal(picked.length, 20);
  assert.equal(new Set(picked.map((p) => p.id)).size, 20);
  const byArtist = {};
  for (const p of picked) byArtist[p.artists[0]] = (byArtist[p.artists[0]] || 0) + 1;
  for (const [name, n] of Object.entries(byArtist)) assert.ok(n <= 2, `${name} 选了 ${n} 首`);
  const again = rec.selectDailyTracks(candidates, { limit: 20, seed: '2026-12-31#1' });
  assert.deepEqual(again.map((p) => p.id), picked.map((p) => p.id));
  // 候选不足 20 时：先逐级放宽约束尽量凑满
  const narrow = candidates.slice(0, 9); // 3 个歌手各 3 首
  const relaxed = rec.selectDailyTracks(narrow, { limit: 20 });
  assert.equal(relaxed.length, 9);
  // 不足 20 首时全部选入不重复
  const few = rec.selectDailyTracks(candidates.slice(0, 3), { limit: 20 });
  assert.equal(few.length, 3);
});

test('suggestFactors：给出与原因选项对齐的候选因素', () => {
  const fast = rec.suggestFactors(sampleTrack(1, { genreKeys: ['摇滚'], artists: ['X'], bpm: 150, energy: 0.85, mood: '力量' }));
  assert.ok(fast.some((f) => f.key === 'genre' && f.label.includes('摇滚')));
  assert.ok(fast.some((f) => f.key === 'artist' && f.label.includes('X')));
  assert.ok(fast.some((f) => f.key === 'tempo_fast'));
  assert.ok(fast.some((f) => f.key === 'noisy'));
  for (const f of fast) assert.ok(rec.REASON_KEYS.has(f.key));

  const slow = rec.suggestFactors(sampleTrack(2, { bpm: 70, energy: 0.2, mood: '静谧' }));
  assert.ok(slow.some((f) => f.key === 'tempo_slow'));
  assert.ok(slow.some((f) => f.key === 'quiet'));

  const empty = rec.suggestFactors({ id: 3, name: 'bare' });
  assert.equal(empty.length, 1);
  assert.equal(empty[0].key, 'familiar');
});

test('summarizeSession：统计各状态并从跳过/短听里生成待确认问答项', () => {
  const tracks = [
    { id: 1, name: 'A', artists: ['x'], durationMs: 200000, play: { status: 'completed', listenedMs: 200000 } },
    { id: 2, name: 'B', artists: ['x'], durationMs: 200000, play: { status: 'partial', listenedMs: 100000 } },
    { id: 3, name: 'C', artists: ['y'], durationMs: 200000, play: { status: 'short', listenedMs: 20000 }, genreKeys: ['流行'], bpm: 120, energy: 0.5, mood: '治愈' },
    { id: 4, name: 'D', artists: ['z'], durationMs: 200000, play: { status: 'skipped', listenedMs: 2000 } },
    { id: 5, name: 'E', artists: ['z'], durationMs: 200000, play: { status: 'unavailable', listenedMs: 0 } },
    { id: 6, name: 'F', artists: ['z'], durationMs: 200000, play: { status: 'pending', listenedMs: 0 } },
  ];
  const summary = rec.summarizeSession(tracks);
  assert.equal(summary.total, 6);
  assert.equal(summary.completed, 1);
  assert.equal(summary.partial, 1);
  assert.equal(summary.short, 1);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.unavailable, 1);
  assert.equal(summary.pending, 1);
  assert.equal(summary.played, 4);
  assert.equal(summary.negatives.length, 2);
  const c = summary.negatives.find((n) => n.trackId === 3);
  assert.equal(c.status, 'short');
  assert.ok(c.factors.length >= 2);
  assert.ok(summary.avgRatio > 0 && summary.avgRatio < 1);
});

test('sanitizeReasons / describeReasons：过滤非法原因并生成可读文案', () => {
  const clean = rec.sanitizeReasons(['genre', 'artist', 'genre', 'hack', '', 123]);
  assert.deepEqual(clean, ['genre', 'artist']);
  assert.equal(rec.describeReasons(['genre', 'tempo_fast'], '太吵了'), '不喜欢这个曲风、节奏太快、备注：太吵了');
});

test('summarizeProfile：输出界面需要的口味画像摘要', () => {
  const profile = rec.buildTasteProfile({
    seedTracks: [
      withSeed(sampleTrack(1, { genreKeys: ['流行', '摇滚'], artists: ['周杰伦', 'A'], tags: ['流行'], languages: ['国语'], mood: '治愈' }), 1),
      withSeed(sampleTrack(2, { genreKeys: ['流行'], artists: ['周杰伦'], tags: ['流行'], languages: ['国语'], mood: '治愈' }), 0.8),
    ],
  });
  const sum = rec.summarizeProfile(profile, [{ status: 'short', reasons: ['genre'] }, { status: 'completed', reasons: [] }]);
  assert.equal(sum.topGenres[0].name, '流行');
  assert.equal(sum.topArtists[0].name, '周杰伦');
  assert.equal(sum.topMood, '治愈');
  assert.equal(sum.feedbackCount, 2);
  assert.equal(sum.explicitCount, 1);
});

test('Store：保留并持久化 daily / recommend 字段，同时兼容旧配置文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-store-'));
  try {
    // 旧版本配置文件（只有 cookie / profile）
    fs.writeFileSync(path.join(dir, 'studio-config.json'), JSON.stringify({ cookie: 'MUSIC_U=abc', profile: { uid: 1, nickname: 'old' } }), 'utf8');
    const store = new Store(dir);
    assert.equal(store.cookie, 'MUSIC_U=abc');
    assert.equal(store.daily, null);
    assert.deepEqual(store.recommend, { feedback: [], sessions: [] });

    store.setDaily({ date: '2026-12-31', batchNo: 1, tracks: [{ id: 1 }] });
    store.setRecommend({ feedback: [{ trackId: 1, status: 'short', reasons: ['genre'] }], sessions: [{ date: '2026-12-31', batchNo: 1 }] });
    // 重新加载确认持久化且 cookie / profile 没被覆盖
    const again = new Store(dir);
    assert.equal(again.cookie, 'MUSIC_U=abc');
    assert.equal(again.profile.nickname, 'old');
    assert.equal(again.daily.tracks[0].id, 1);
    assert.equal(again.recommend.feedback[0].reasons[0], 'genre');
    assert.equal(again.recommend.sessions.length, 1);
    // 退出登录只清 cookie / profile，不清听歌学习数据
    again.clearSession();
    assert.equal(again.loggedIn, false);
    assert.ok(again.daily);
    assert.equal(again.recommend.feedback.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('localDateStr：输出本地 YYYY-MM-DD', () => {
  const d = new Date(2026, 0, 5, 23, 59, 0);
  assert.equal(rec.localDateStr(d), '2026-01-05');
  assert.match(rec.localDateStr(), /^\d{4}-\d{2}-\d{2}$/);
});
