import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseManagedNotice } from '../src/managed-notice.ts';

test('a host notice keeps plain text and opens https pages only', () => {
  const n = parseManagedNotice(JSON.stringify({ level: 'warning', title: 'Your trial ends in 2 days', body: 'Keep it for $12/month.', actionLabel: 'Activate', actionUrl: 'https://yoyo-claw.com/subscribe' }));
  assert.equal(n.level, 'warning');
  assert.equal(n.actionUrl, 'https://yoyo-claw.com/subscribe');
  assert.throws(() => parseManagedNotice(JSON.stringify({ title: 'x', actionUrl: 'javascript:alert(1)' })));
  assert.throws(() => parseManagedNotice(JSON.stringify({ body: 'no title' })));
  assert.equal(parseManagedNotice(JSON.stringify({ title: 'a\nb' })).title, 'a b');
});
