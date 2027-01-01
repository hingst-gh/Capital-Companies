/**
 * Sign-in with Google: OpenID Connect's code flow with state, nonce and PKCE. Better Auth has a provider for Google, but the state is checked
 * only by its own HTTP routes, the signature of the ID token is not checked in this flow, and no test could stand in for Google's addresses.
 */
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import type { JsonWebKeyInput } from 'node:crypto';
import type { Db } from '../../db/client.ts';
import { putPending, sweepSignIn, takePending } from '../../db/signIn.ts';
import { ApiError } from './errors.ts';
import { keyed, normalEmail } from './signIn.ts';

/** Who vouches for a person. Tests put one of their own here. */
export interface Provider { /** Where its addresses are listed. */ discovery: string; /** The names it signs with. */ issuers: readonly string[]; fetch: typeof fetch }
export const GOOGLE: Provider = {
  discovery: 'https://accounts.google.com/.well-known/openid-configuration', issuers: ['https://accounts.google.com', 'accounts.google.com'], fetch: (...a) => fetch(...a),
};
export interface GoogleConfig { clientId: string; clientSecret: string; /** Our route Google sends the browser back to, as registered with Google. */ callback: string; provider: Provider }
export interface GoogleSignIn {
  /** Where to send the browser, and the secret it keeps in a cookie meanwhile. */
  start(remember: boolean, /** Who is signed in where it starts, if anybody. */ account: string | null, now: Date): Promise<{ location: string; ticket: string }>;
  /** Who came back. Throws an `ApiError` when the person or a stale page is the cause, and another error when Google's answer is not as it should be. */
  finish(ticket: string | undefined, query: { code?: string; state?: string }, now: Date): Promise<{ sub: string; email: string; remember: boolean; account: string | null }>;
}

/** How long a person may take at Google. */
export const GOOGLE_MINUTES = 10;
const TIMEOUT_MS = 10_000, CACHE_MS = 60 * 60_000, /** How far Google's clock may be from ours. */ SKEW_S = 30;
interface Flow { state: string; nonce: string; verifier: string; remember: boolean; /** The account that was signed in at the start. Not there in one begun before this was kept. */ account?: string | null }
type JsonWebKey = JsonWebKeyInput['key'] & { kid?: string };
type Claims = Record<string, unknown>;
const secretText = (): string => randomBytes(32).toString('base64url');
const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest();
const same = (a: string, b: string): boolean => timingSafeEqual(sha256(a), sha256(b));
const part = (text: string): Claims => {
  let o: unknown;
  try { o = JSON.parse(Buffer.from(text, 'base64url').toString()); } catch { /* as below */ }
  if (typeof o !== 'object' || o === null) throw new Error('The ID token cannot be read');
  return o as Claims;
};

export function googleSignIn(db: Db, secret: string, { clientId, clientSecret, callback, provider }: GoogleConfig): GoogleSignIn {
  const key = (ticket: string): string => keyed(secret, `google:${ticket}`);
  const ask = async (url: string, init: RequestInit = {}): Promise<Claims> => {
    const r = await provider.fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) throw new Error(`Google answered ${r.status} at ${new URL(url).pathname}`); // what it says may hold what it was sent
    return (await r.json()) as Claims;
  };
  const kept = new Map<string, { at: number; what: Claims }>();
  /** For what seldom changes. `fresh` asks again all the same. */
  const cached = async (url: string, fresh = false): Promise<Claims> => {
    const had = kept.get(url);
    if (had && !fresh && Math.abs(Date.now() - had.at) < CACHE_MS) return had.what;
    const what = await ask(url);
    kept.set(url, { at: Date.now(), what });
    return what;
  };
  const addressOf = async (name: 'authorization_endpoint' | 'token_endpoint' | 'jwks_uri'): Promise<string> => {
    const list = await cached(provider.discovery), address = list[name];
    if (!provider.issuers.includes(String(list.issuer)) || typeof address !== 'string' || !address.startsWith('https://')) throw new Error(`Google lists no ${name}`);
    return address;
  };
  const publicKey = async (kid: string): Promise<JsonWebKey> => {
    const url = await addressOf('jwks_uri');
    for (const fresh of [false, true]) { // a key we have not heard of may be new
      const { keys } = await cached(url, fresh), found = Array.isArray(keys) ? (keys as JsonWebKey[]).find((k) => k.kid === kid && k.kty === 'RSA') : undefined;
      if (found) return found;
    }
    throw new Error('The ID token is signed with a key Google does not list');
  };

  /** What an ID token says, once it is certain that Google wrote it, for us, just now. */
  async function claimsOf(token: unknown, nonce: string, now: Date): Promise<Claims> {
    const parts = typeof token === 'string' ? token.split('.') : [];
    if (parts.length !== 3) throw new Error('Google sent no ID token');
    const { alg, kid } = part(parts[0]);
    // The token must not choose how it is checked.
    if (alg !== 'RS256' || typeof kid !== 'string') throw new Error('The ID token is not signed as Google does');
    if (!verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: await publicKey(kid), format: 'jwk' }), Buffer.from(parts[2], 'base64url'))) throw new Error('The signature of the ID token is wrong');
    const claims = part(parts[1]), seconds = +now / 1000;
    if (!provider.issuers.includes(String(claims.iss))) throw new Error('The ID token is from somebody else');
    if (claims.aud !== clientId || (claims.azp !== undefined && claims.azp !== clientId)) throw new Error('The ID token is for somebody else');
    if (typeof claims.exp !== 'number' || claims.exp + SKEW_S <= seconds) throw new Error('The ID token has run out');
    if (typeof claims.iat !== 'number' || claims.iat - SKEW_S > seconds) throw new Error('The ID token is from the future');
    if (typeof claims.nonce !== 'string' || !same(claims.nonce, nonce)) throw new Error('The ID token is for another sign-in');
    return claims;
  }

  return {
    async start(remember, account, now) {
      const ticket = secretText(), flow: Flow = { state: secretText(), nonce: secretText(), verifier: secretText(), remember, account }, location = new URL(await addressOf('authorization_endpoint'));
      await sweepSignIn(db, now);
      await putPending(db, key(ticket), flow, new Date(+now + GOOGLE_MINUTES * 60_000));
      for (const [k, v] of Object.entries({
        client_id: clientId, redirect_uri: callback, response_type: 'code', scope: 'openid email', state: flow.state, nonce: flow.nonce,
        code_challenge: sha256(flow.verifier).toString('base64url'), code_challenge_method: 'S256', prompt: 'select_account',
      })) location.searchParams.set(k, v);
      return { location: location.href, ticket };
    },
    async finish(ticket, { code, state }, now) {
      const flow = ticket ? await takePending<Flow>(db, key(ticket), now) : undefined;
      if (!flow || !state || !same(state, flow.state)) throw new ApiError('bad_request', 'This sign-in was not begun here, or is over');
      if (!code) throw new ApiError('bad_request', 'Google sent nobody back'); // most often the person pressed Cancel there
      const answer = await ask(await addressOf('token_endpoint'), {
        method: 'POST', headers: { accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: callback, client_id: clientId, client_secret: clientSecret, code_verifier: flow.verifier }),
      });
      const { sub, email: sent, email_verified: verified } = await claimsOf(answer.id_token, flow.nonce, now), email = typeof sent === 'string' ? normalEmail(sent) : null;
      if (typeof sub !== 'string' || !sub || sub.length > 255) throw new Error('The ID token names nobody');
      if (verified !== true || email === null) throw new ApiError('bad_email', 'Google has not verified this email address');
      return { sub, email, remember: flow.remember, account: flow.account ?? null };
    },
  };
}
