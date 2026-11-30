import assert from 'node:assert/strict';
import test from 'node:test';
import { authenticatedUserId } from '../supabase/functions/_shared/auth.ts';

function client(result: { data: { claims: { sub?: unknown; role?: unknown } } | null; error: unknown }) {
  const seen: string[] = [];
  return {
    seen,
    auth: { getClaims: async (jwt: string) => { seen.push(jwt); return result; } },
  };
}

test('a verified player token yields its user id and is passed without the Bearer prefix', async () => {
  const c = client({ data: { claims: { sub: 'player-1', role: 'authenticated' } }, error: null });
  assert.equal(await authenticatedUserId(c, 'Bearer abc.def.ghi'), 'player-1');
  assert.deepEqual(c.seen, ['abc.def.ghi']);
});

test('invalid, expired, anon and subject-less tokens are rejected', async () => {
  const cases = [
    { data: null, error: new Error('JWT expired') },
    { data: { claims: { sub: 'x', role: 'authenticated' } }, error: new Error('bad signature') },
    { data: { claims: { role: 'anon' } }, error: null },
    { data: { claims: { sub: 'x', role: 'service_role' } }, error: null },
    { data: { claims: { role: 'authenticated' } }, error: null },
    { data: { claims: { sub: '', role: 'authenticated' } }, error: null },
  ];
  for (const result of cases) assert.equal(await authenticatedUserId(client(result), 'Bearer token'), null);
});

test('an empty bearer header never reaches the verifier', async () => {
  const c = client({ data: { claims: { sub: 'x', role: 'authenticated' } }, error: null });
  assert.equal(await authenticatedUserId(c, 'Bearer   '), null);
  assert.deepEqual(c.seen, []);
});
