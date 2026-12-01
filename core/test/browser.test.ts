import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browsableUrl } from '../src/browser.ts';

test('the shared browser opens only web addresses', () => {
  assert.equal(browsableUrl('youtube.com'), 'https://youtube.com/');
  assert.equal(browsableUrl('http://example.com/a?b=1'), 'http://example.com/a?b=1');
  assert.equal(browsableUrl(''), 'about:blank');
  assert.equal(browsableUrl('file:///etc/passwd'), undefined);
  assert.equal(browsableUrl('javascript:alert(1)'), undefined);
  assert.equal(browsableUrl('chrome://settings'), undefined);
  assert.equal(browsableUrl('data:text/html,hi'), undefined);
});
