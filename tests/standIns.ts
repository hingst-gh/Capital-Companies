/** What sign-in meets outside the server, made up inside the test: an identity provider with a key of its own, and a device that holds passkeys. */
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import type { Provider } from '../src/server/http/google.ts';

const b64 = (x: string | Uint8Array): string => Buffer.from(x).toString('base64url');
const sha256 = (x: string | Uint8Array): Buffer => createHash('sha256').update(x).digest();

// --- Google ---------------------------------------------------------------------------------
export interface Person { sub: string; email: string; email_verified?: unknown }
export const ISSUER = 'https://id.example';
/** Answers at its addresses without any network. `spoil` changes what its next ID tokens say or how they are signed. */
export function standInProvider(client: { id: string; secret: string }) {
  const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 }), own = pair(), other = pair(), codes = new Map<string, { person: Person; nonce: string; challenge: string; redirect: string }>();
  const asked: string[] = [];
  const it = {
    asked, spoil: {} as { claims?: Record<string, unknown>; header?: Record<string, unknown>; key?: KeyObject; signature?: string }, otherKey: other.privateKey, kid: 'k1',
    /** What the person does there: signs in, and is sent back with a code. Gives the query they come back with. */
    visit(location: string, person: Person): { code: string; state: string } {
      const q = new URL(location).searchParams, code = randomBytes(9).toString('hex');
      if (q.get('client_id') !== client.id || q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256') throw new Error('not a request it takes');
      codes.set(code, { person, nonce: q.get('nonce')!, challenge: q.get('code_challenge')!, redirect: q.get('redirect_uri')! });
      return { code, state: q.get('state')! };
    },
    provider: { discovery: `${ISSUER}/.well-known/openid-configuration`, issuers: [ISSUER], fetch: (async (input: string, init: RequestInit = {}) => {
      const path = new URL(input).pathname;
      asked.push(path);
      if (path === '/.well-known/openid-configuration') return Response.json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/auth`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/keys` });
      if (path === '/keys') return Response.json({ keys: [{ ...own.publicKey.export({ format: 'jwk' }), kid: it.kid, alg: 'RS256', use: 'sig' }] });
      const q = init.body as URLSearchParams, had = codes.get(q.get('code')!);
      codes.delete(q.get('code')!); // a code works once there
      if (path !== '/token' || init.method !== 'POST' || !had || q.get('client_id') !== client.id || q.get('client_secret') !== client.secret || q.get('redirect_uri') !== had.redirect || b64(sha256(q.get('code_verifier')!)) !== had.challenge) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      const now = Math.floor(Date.now() / 1000), { claims, header, key = own.privateKey, signature } = it.spoil;
      const text = [{ alg: 'RS256', typ: 'JWT', kid: it.kid, ...header }, { iss: ISSUER, aud: client.id, azp: client.id, iat: now, exp: now + 3600, nonce: had.nonce, email_verified: true, ...had.person, ...claims }].map((o) => b64(JSON.stringify(o))).join('.');
      return Response.json({ access_token: 'unused', token_type: 'Bearer', id_token: `${text}.${signature ?? b64(createSign('RSA-SHA256').update(text).sign(key))}` });
    }) as unknown as typeof fetch } satisfies Provider,
  };
  return it;
}

// --- a device -------------------------------------------------------------------------------
/** Just enough CBOR for an attestation: whole numbers, text, bytes and maps. */
function cbor(x: number | string | Uint8Array | Map<unknown, unknown>): Buffer {
  const head = (major: number, n: number): Buffer => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
  if (typeof x === 'number') return x < 0 ? head(1, -1 - x) : head(0, x);
  if (typeof x === 'string') return Buffer.concat([head(3, Buffer.byteLength(x)), Buffer.from(x)]);
  if (x instanceof Map) return Buffer.concat([head(5, x.size), ...[...x].flatMap(([k, v]) => [cbor(k as string), cbor(v as string)])]);
  return Buffer.concat([head(2, x.length), x]);
}
/** What is not as it should be, for tests of refusal. */
export interface Wrong { origin?: string; rpId?: string; challenge?: string; /** Nobody put a finger on it. */ unverified?: boolean; counter?: number; userHandle?: string }
/** One passkey, on a device that counts unless told otherwise. Its answers have the shape `src/live/door/auth.ts` sends. */
export function standInDevice(origin: string, counts = true) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), id = randomBytes(16), jwk = publicKey.export({ format: 'jwk' });
  let counter = 0, rp = '', user = '';
  const clientData = (type: string, challenge: string, w: Wrong): string => JSON.stringify({ type, challenge: w.challenge ?? challenge, origin: w.origin ?? origin, crossOrigin: false });
  const authData = (w: Wrong, more = Buffer.alloc(0)): Buffer => {
    const n = Buffer.alloc(4);
    n.writeUInt32BE(w.counter ?? (counts ? ++counter : 0));
    return Buffer.concat([sha256(w.rpId ?? rp), Buffer.from([1 | (w.unverified ? 0 : 4) | (more.length ? 64 : 0)]), n, more]);
  };
  const shape = (response: Record<string, unknown>) => ({ id: b64(id), rawId: b64(id), type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {}, response });
  return {
    create(o: any, w: Wrong = {}) {
      [rp, user] = [o.rp.id, o.user.id];
      const key = cbor(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, 'base64url')], [-3, Buffer.from(jwk.y!, 'base64url')]]));
      const data = authData(w, Buffer.concat([Buffer.alloc(16), Buffer.from([0, id.length]), id, key]));
      return shape({ clientDataJSON: b64(clientData('webauthn.create', o.challenge, w)), attestationObject: b64(cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', data]]))), transports: ['internal'] });
    },
    get(o: any, w: Wrong = {}) {
      const data = authData(w), client = clientData('webauthn.get', o.challenge, w);
      return shape({ clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(createSign('SHA256').update(Buffer.concat([data, sha256(client)])).sign(privateKey)), userHandle: w.userHandle ?? user });
    },
  };
}
