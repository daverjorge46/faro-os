import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withAddress } from '../src/pairing-code.ts';

test('the pairing code gets the phone private address and keeps the rest', () => {
  const original = Buffer.from(JSON.stringify({ url: 'wss://faro.example.com', bootstrapToken: 'abc_DEF-123', expiresAtMs: 5 })).toString('base64url');
  const changed = withAddress(original, 'wss://faro.example.com/faro-phone/KEY');
  assert.deepEqual(JSON.parse(Buffer.from(changed, 'base64url').toString()), { url: 'wss://faro.example.com/faro-phone/KEY', bootstrapToken: 'abc_DEF-123', expiresAtMs: 5 });
  assert.ok(withAddress(`oc-pair://${original}`, 'wss://x/y').startsWith('oc-pair://'));
});
