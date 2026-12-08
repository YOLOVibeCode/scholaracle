import test from 'node:test';
import assert from 'node:assert/strict';
import { base32Decode, totp, redact, isReadablePath } from './lib.mjs';

// RFC 6238 appendix B: secret "12345678901234567890", T=59 s, 8 digits 94287082 (so 6 digits 287082).
// Encoded here rather than written out, so no secret-shaped literal sits in the file.
function base32Encode(buf) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}
const RFC_SECRET = base32Encode(Buffer.from('1234567890'.repeat(2)));

test('base32 decodes the RFC test secret', () => {
  assert.equal(base32Decode(RFC_SECRET).toString('ascii'), '12345678901234567890');
});

test('totp matches the RFC 6238 vectors', () => {
  assert.equal(totp(RFC_SECRET, 59_000, 8), '94287082');
  assert.equal(totp(RFC_SECRET, 59_000, 6), '287082');
  assert.equal(totp(RFC_SECRET, 1_111_111_109_000, 8), '07081804');
});

test('redact hides personal fields and scrubs free text', () => {
  const out = redact({
    name: 'x',
    email: 'someone@example.com',
    phone: '+1 214 555 0100',
    note: 'call 214-555-0100 or mail a.b@example.org today',
    nested: [{ token: 'abcdef', count: 3 }],
  });
  assert.equal(out.email, '<19 chars>');
  assert.equal(out.phone, '<15 chars>');
  assert.equal(out.note, 'call <phone> or mail <email> today');
  assert.deepEqual(out.nested, [{ token: '<6 chars>', count: 3 }]);
});

test('only admin read paths are allowed', () => {
  assert.equal(isReadablePath('/api/admin/diagnostics/sync-status'), true);
  assert.equal(isReadablePath('/api/students'), false);
  assert.equal(isReadablePath('/api/admin/customers/abc/impersonate'), false);
  assert.equal(isReadablePath('/api/admin/../me'), false);
});

test('redact keeps dates and ids, still scrubs phone shapes', () => {
  const out = redact({
    createdAt: '2026-03-23T07:18:13.881Z',
    id: '69c0e935f87978233faa201d',
    note: 'a +12142881078, b (817) 703-8706, c 682.788.5100, on 2026-12-07',
  });
  assert.equal(out.createdAt, '2026-03-23T07:18:13.881Z');
  assert.equal(out.id, '69c0e935f87978233faa201d');
  assert.equal(out.note, 'a <phone>, b <phone>, c <phone>, on 2026-12-07');
});
