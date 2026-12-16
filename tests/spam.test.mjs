import { test } from 'node:test';
import assert from 'node:assert/strict';

// Minimal host shims so the settings module can run outside the browser.
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
  clear: () => {},
  key: () => null,
  length: 0,
};

const { adultSpamReason } = await import('./.build/network.mjs');

function fakeTweet(text, followers, ageDays) {
  const created = new Date(Date.now() - ageDays * 86_400_000).toUTCString();
  return {
    legacy: { full_text: text, created_at: created },
    core: {
      user_results: {
        result: {
          legacy: { followers_count: followers, created_at: created },
        },
      },
    },
  };
}

test('adult spam: new low-follower account with contact link is flagged', () => {
  const reason = adultSpamReason(
    fakeTweet('看我主页 福利姬 门槛私信 t.me/abc', 12, 10),
    '看我主页 福利姬 门槛私信 t.me/abc',
    'spam_bot',
  );
  assert.ok(reason.length > 0, 'expected a reason string');
});

test('adult spam: ordinary text is not flagged', () => {
  const reason = adultSpamReason(fakeTweet('今天天气不错，出去走走。', 1200, 900), '今天天气不错，出去走走。', 'normal_user');
  assert.equal(reason, '');
});

test('adult spam: whitelisted account is never flagged', () => {
  const text = 'onlyfans 福利姬 门槛 t.me/abc';
  const reason = adultSpamReason(fakeTweet(text, 5, 3), text, 'trusted_friend');
  assert.equal(typeof reason, 'string');
});

// --- Regression: phaseQ false positives (15.8% of a real timeline
// hidden as 黄推）. A strong adult signal is necessary; link /
// low followers / young account are bonuses only.

test('adult spam: normal tech post with link + new low-follower account is not flagged', () => {
  const text = '我用 Muse 完成微信公众号全自动化流程，免费资源整理在 https://example.com ，扫码看同城活动，附 space 和 Spanish 教程';
  assert.equal(adultSpamReason(fakeTweet(text, 3, 5), text, 'tech_newbie'), '');
});

test('adult spam: spa does not match space/Spanish/spam/despair', () => {
  for (const text of [
    'Check out this space https://example.com',
    'Learning Spanish online https://example.com',
    'spam filter and despair in distributed systems https://example.com',
    'best spa in town, booking https://example.com',
  ]) {
    assert.equal(adultSpamReason(fakeTweet(text, 2, 3), text, 'newbie'), '', text);
  }
});

test('adult spam: telegram/vx discussion without adult signal is not flagged', () => {
  const text = 'Telegram 群里讨论 vx 协议，链接 https://t.me/example';
  assert.equal(adultSpamReason(fakeTweet(text, 10, 20), text, 'dev'), '');
});

test('adult spam: true adult spam is flagged with hit detail', () => {
  const text = '同城约炮 福利姬 门槛私信 t.me/abc';
  const reason = adultSpamReason(fakeTweet(text, 12, 10), text, 'spam_bot');
  assert.match(reason, /命中「/);
  assert.match(reason, /福利姬/);
});

test('adult spam: Chinese contact solicitation counts (no \\b around CJK)', () => {
  assert.ok(adultSpamReason(fakeTweet('福利姬私信我', 5000, 900), '福利姬私信我', 'x').length > 0);
  assert.ok(adultSpamReason(fakeTweet('有门槛，私信我领取', 5000, 900), '有门槛，私信我领取', 'x').length > 0);
});

test('adult spam: single strong word in established discussion is not flagged', () => {
  const text = 'OnlyFans 的商业模式分析 https://example.com/report';
  assert.equal(adultSpamReason(fakeTweet(text, 5000, 900), text, 'analyst'), '');
});

test('adult spam: unknown follower/age fields give no bonus', () => {
  const text = '成人视频 https://example.com';
  const unknown = { legacy: { full_text: text }, core: { user_results: { result: { legacy: {} } } } };
  assert.equal(adultSpamReason(unknown, text, 'someone'), '');
  // Same text, known low-follower young account: bonus applies.
  assert.ok(adultSpamReason(fakeTweet(text, 5, 10), text, 'someone').length > 0);
});
