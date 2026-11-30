// Kept free of imports so the Node tests can load it next to a mocked client.
type ClaimsClient = {
  auth: {
    getClaims(jwt: string): Promise<{ data: { claims: { sub?: unknown; role?: unknown } } | null; error: unknown }>;
  };
};

/**
 * Returns the signed-in player's id, or null when the bearer token is invalid.
 *
 * The project signs access tokens with an asymmetric (ES256) key, so getClaims
 * verifies the signature and expiry locally against a JWKS that supabase-js
 * caches for 10 minutes per isolate. getUser() made an Auth request (plus its
 * log lines) on every call, which was most of the free-plan log volume.
 * Only authenticated tokens pass: the anon key and service tokens carry no
 * player identity.
 */
export async function authenticatedUserId(client: ClaimsClient, authorization: string) {
  const token = authorization.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const { data, error } = await client.auth.getClaims(token);
  const claims = data?.claims;
  if (error || !claims || claims.role !== 'authenticated' || typeof claims.sub !== 'string' || !claims.sub) return null;
  return claims.sub;
}
