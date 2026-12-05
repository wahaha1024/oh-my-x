import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clamp, renderFilename, safeFilename, formatRelativeTime, withMediaName } from './.build/utils.mjs';

test('renderFilename replaces known vars and keeps unknown ones', () => {
  assert.equal(
    renderFilename('{author}_{postId}_{index}', { author: 'alice', postId: '123', index: 2 }),
    'alice_123_2',
  );
  assert.equal(renderFilename('{author}_{missing}', { author: 'bob' }), 'bob_{missing}');
});

test('safeFilename strips path separators and control chars', () => {
  assert.equal(safeFilename('a/b\\c:d*e?f"g<h>i|j'), 'a_b_c_d_e_f_g_h_i_j');
  assert.ok(safeFilename('  spaced  name  ').length > 0);
});

test('clamp keeps values in range', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-1, 0, 10), 0);
  assert.equal(clamp(99, 0, 10), 10);
});

test('formatRelativeTime handles recent values', () => {
  const now = Date.now();
  assert.equal(formatRelativeTime(now, now), '刚刚');
  assert.equal(formatRelativeTime(now - 5 * 60_000, now), '5 分钟前');
  assert.equal(formatRelativeTime(now - 3 * 3_600_000, now), '3 小时前');
});

test('withMediaName rewrites the size param without breaking the URL', () => {
  globalThis.location = { href: 'https://x.com/home' };
  // URL already has a format param: must not produce two question marks.
  const out = withMediaName('https://pbs.twimg.com/media/abc.jpg?format=jpg&name=small', 'orig');
  assert.ok(!out.includes('?format=jpg?name='), `broken query: ${out}`);
  assert.equal(new URL(out).searchParams.get('name'), 'orig');
  assert.equal(new URL(out).searchParams.get('format'), 'jpg');

  // No query at all.
  const bare = withMediaName('https://pbs.twimg.com/media/abc.jpg', 'orig');
  assert.equal(new URL(bare).searchParams.get('name'), 'orig');
});
