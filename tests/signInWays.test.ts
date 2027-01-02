/** Staying signed in, Google and passkeys, asked in-process. No network: the identity provider and the devices are in `standIns.ts`. */
import { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { createApp } from '../src/server/http/app.ts';
import type { AppOptions } from '../src/server/http/app.ts';
import { signInFrom } from '../src/server/http/auth.ts';
import type { Env } from '../src/server/http/env.ts';
import type { Email, SendEmail } from '../src/server/http/email.ts';
import { GOOGLE_MINUTES } from '../src/server/http/google.ts';
import { MAX_PASSKEYS, PASSKEY_MINUTES } from '../src/server/http/passkeys.ts';
import { SIGN_IN_LIMITS } from '../src/server/http/signIn.ts';
import { createAuth } from '../src/live/door/auth.ts';
import { createClient } from '../src/live/client.ts';
import { ISSUER, standInDevice, standInProvider } from './standIns.ts';
import type { Person, Wrong } from './standIns.ts';

const ORIGIN = 'https://play.example.com', API = 'https://api.example.com', EVIL = 'https://evil.example', SECRET = 'only-for-tests-0123456789-abcdefghijk';
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, ANN = 'ann@players.example', BOB = 'bob@players.example', CLIENT = { id: 'client-for-tests', secret: 'secret-for-tests' };
const ENV: Env = { AUTH_SECRET: SECRET, ALLOWED_ORIGIN: ORIGIN, API_ADDRESS: API, GOOGLE_CLIENT_ID: CLIENT.id, GOOGLE_CLIENT_SECRET: CLIENT.secret };

let lite: PGlite, db: Db, sent: Email[], faults: unknown[], address: string, google: ReturnType<typeof standInProvider>, app: ReturnType<typeof createApp>;
const mailer: SendEmail = async (m) => { sent.push(m); };
const make = (env: Env = ENV, rest: Partial<AppOptions> = {}) =>
  createApp({ db, worldId: 1, allowedOrigin: env.ALLOWED_ORIGIN!, addressOf: () => address, log: (_, e) => { faults.push(e); }, limits: { signedOut: 1e6, order: 1e6 }, ...signInFrom(env, mailer, google.provider).connect(db, 1), ...rest });
const later = (ms: number): void => { vi.setSystemTime(Date.now() + ms); };

/** A browser: it keeps cookies until they run out or it is closed, and sends them as the game's page would. */
function browser(of = () => app) {
  const jar = new Map<string, { value: string; until: number | null }>();
  return {
    jar,
    close: () => { for (const [k, c] of jar) if (c.until === null) jar.delete(k); },
    async ask(method: string, path: string, body?: unknown, origin: string | null = ORIGIN) {
      const cookie = [...jar].filter(([, c]) => c.until === null || c.until > Date.now()).map(([k, c]) => `${k}=${c.value}`).join('; ');
      const r = await of().request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(origin === null ? {} : { origin }), ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) } });
      const set = r.headers.getSetCookie();
      for (const line of set) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!, age = /max-age=(\d+)/i.exec(line)?.[1];
        if (age === '0') jar.delete(name); else jar.set(name, { value, until: age ? Date.now() + Number(age) * 1000 : null });
      }
      const text = await r.text();
      return { status: r.status, headers: r.headers, set, text, body: text.startsWith('{') ? JSON.parse(text) : null, to: r.headers.get('location') };
    },
  };
}
type Browser = ReturnType<typeof browser>;
type Answer = Awaited<ReturnType<Browser['ask']>>;
const code = (a: Answer): [number, string] => [a.status, a.body?.error?.code];
async function byEmail(b: Browser, email: string, more: object = {}): Promise<Answer> {
  expect((await b.ask('POST', '/sign-in/code', { email })).status).toBe(200);
  return b.ask('POST', '/sign-in', { email, code: /\b\d{6}\b/.exec(sent.at(-1)!.text)![0], ...more });
}
const account = async (b: Browser) => (await b.ask('GET', '/account')).body;
const here = async (b: Browser): Promise<boolean> => (await b.ask('GET', '/account')).status === 200;
const SESSION = '__Secure-capital.session_token';
const sessionLine = (a: Answer): string => a.set.find((l) => l.startsWith(SESSION))!;
const users = () => db.query<{ id: string; email: string }>('select id, email from auth."user" order by email');

beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); google = standInProvider(CLIENT); });
afterAll(() => lite.close());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2030-01-01T05:00:00Z') });
  vi.stubGlobal('fetch', () => { throw new Error('a test used the network'); });
  await lite.exec('drop schema if exists game cascade; drop schema if exists auth cascade; drop table if exists schema_migrations');
  await migrate(db);
  [sent, faults, address, google.spoil] = [[], [], '192.0.2.1', {}];
  app = make();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('staying signed in', () => {
  it('keeps the cookie 30 days and renews it on use', async () => {
    const b = browser();
    expect(sessionLine(await byEmail(b, ANN, { remember: true }))).toContain(`Max-Age=${30 * 86400}`);
    b.close();
    for (let i = 0; i < 3; i++) { later(29 * DAY); expect(sessionLine(await b.ask('GET', '/account'))).toContain(`Max-Age=${30 * 86400}`); }
    later(30 * DAY + MINUTE);
    expect(await here(b)).toBe(false);
  });
  it('turned off, ends with the browser, and on the server after a day without a visit', async () => {
    const b = browser(), line = sessionLine(await byEmail(b, ANN, { remember: false }));
    expect(line.split('; ').slice(1).sort()).toEqual(['HttpOnly', 'Path=/', 'SameSite=Lax', 'Secure']);
    expect([...b.jar.keys()]).toEqual([SESSION]);
    for (let i = 0; i < 4; i++) { later(20 * HOUR); expect(sessionLine(await b.ask('GET', '/account'))).not.toMatch(/max-age|expires/i); } // used, it goes on
    const [{ expiresAt }] = await db.query<{ expiresAt: Date }>('select "expiresAt" from auth."session"');
    expect(+expiresAt - Date.now()).toBe(DAY);
    later(DAY + MINUTE);
    expect(await here(b)).toBe(false);

    await byEmail(b, ANN, { remember: false });
    b.close();
    expect(await here(b)).toBe(false);
  });
  it('holds for a token too, and takes true or false only', async () => {
    const b = browser(), { token } = (await byEmail(b, ANN, { remember: false, keep: 'token' })).body, read = async () => (await app.request('/account', { headers: { authorization: `Bearer ${token}` } })).status;
    expect([b.jar.size, await read()]).toEqual([0, 200]);
    later(23 * HOUR);
    expect(await read()).toBe(200);
    later(23 * HOUR);
    expect(await read()).toBe(200);
    later(25 * HOUR);
    expect(await read()).toBe(401);
    expect(code(await byEmail(b, ANN, { remember: 'yes' }))).toEqual([400, 'bad_request']);
  });
  it('is told by /info with the ways to sign in', async () => {
    const signIn = async (env: Env) => (await browser(() => make(env)).ask('GET', '/info')).body.signIn;
    expect(await signIn(ENV)).toEqual({ methods: ['email', 'google', 'passkey'], remember: true });
    for (const missing of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']) expect((await signIn({ ...ENV, [missing]: '' })).methods).toEqual(['email', 'passkey']);
    expect((await signIn({ ...ENV, ALLOWED_ORIGIN: 'http://127.0.0.1:5173' })).methods).toEqual(['email', 'google']); // passkeys need a name
    expect(code(await browser(() => make({ ...ENV, GOOGLE_CLIENT_ID: '' })).ask('GET', '/sign-in/google/start'))).toEqual([404, 'not_found']);
  });
});

const person = (email: string, sub = `sub of ${email}`): Person => ({ sub, email });
const OK = `${ORIGIN}/?signin=ok`, FAILED = `${ORIGIN}/?signin=failed`, MISMATCH = `${ORIGIN}/?signin=mismatch`, CALLBACK = '/sign-in/google/callback';
const back = (b: Browser, q: Record<string, string>) => b.ask('GET', `${CALLBACK}?${new URLSearchParams(q)}`, undefined, null);
const startGoogle = async (b: Browser, remember = '1'): Promise<string> => { const r = await b.ask('GET', `/sign-in/google/start?remember=${remember}`, undefined, null); expect(r.status).toBe(302); return r.to!; };
const byGoogle = async (b: Browser, p: Person, remember = '1') => back(b, google.visit(await startGoogle(b, remember), p));

describe('signing in with Google', () => {
  it('goes there with state, nonce and PKCE, and comes back with an account', async () => {
    const b = browser(), to = new URL(await startGoogle(b)), q = Object.fromEntries(to.searchParams);
    expect(to.origin + to.pathname).toBe(`${ISSUER}/auth`);
    expect(q).toMatchObject({ client_id: CLIENT.id, redirect_uri: `${API}${CALLBACK}`, response_type: 'code', scope: 'openid email', code_challenge_method: 'S256' });
    for (const k of ['state', 'nonce', 'code_challenge']) expect(q[k]).toMatch(/^[\w-]{43}$/);
    const r = await back(b, google.visit(to.href, person('Ann@Players.example')));
    expect([r.status, r.to, r.text]).toEqual([302, OK, '']);
    expect(sessionLine(r)).toMatch(/Max-Age=2592000;.*HttpOnly.*SameSite=Lax/);
    expect([...b.jar.keys()]).toEqual([SESSION]); // the cookie of the way there is gone
    expect(await account(b)).toMatchObject({ email: ANN, google: true, passkeys: 0 });
    expect(JSON.stringify(await db.query('select * from auth."account"'))).not.toMatch(/players|unused/); // neither the address nor a token of Google's
    expect(await db.query('select * from auth.pending')).toEqual([]);
    expect(faults).toEqual([]);
  });
  it('can be for this visit only', async () => {
    const b = browser();
    expect(sessionLine(await byGoogle(b, person(ANN), '0'))).not.toMatch(/max-age/i);
  });
  it('leads to the account that has the address, and never makes a second', async () => {
    const mail = browser(), goog = browser();
    await byEmail(mail, ANN);
    expect((await byGoogle(goog, person(ANN, 'g1'))).to).toBe(OK);
    expect(await users()).toHaveLength(1);
    expect(await account(mail)).toEqual(await account(goog));
    // And the other way round.
    await byGoogle(browser(), person(BOB, 'g2'));
    const bob = browser();
    await byEmail(bob, BOB);
    expect(await account(bob)).toMatchObject({ email: BOB, google: true });
    expect(await users()).toHaveLength(2);
    // The link holds when the address at Google changes.
    const moved = browser();
    await byGoogle(moved, person('new@players.example', 'g1'));
    expect(await account(moved)).toMatchObject({ email: ANN });
    expect(await users()).toHaveLength(2);
    // Somebody else at Google who now has Ann's address takes the place of the link. One link a person.
    await byGoogle(browser(), person(ANN, 'g3'));
    expect(await db.query(`select "accountId" as sub from auth."account" a join auth."user" u on u.id = a."userId" where u.email = $1`, [ANN])).toEqual([{ sub: 'g3' }]);
  });
  it('begun signed in, takes only a Google account with the same address', async () => {
    const b = browser();
    await byEmail(b, ANN);
    const mine = await account(b), session = b.jar.get(SESSION)!.value, links = () => db.query(`select "accountId" as sub, "userId" as id from auth."account" where "providerId" = 'google' order by 1`), sessions = async () => (await db.query('select 1 from auth."session"')).length;
    // Nobody has the address yet: no account is made.
    const r = await byGoogle(b, person(BOB, 'g2'));
    expect([r.status, r.to, r.text, sessionLine(r)]).toEqual([302, MISMATCH, '', undefined]);
    expect([await account(b), b.jar.get(SESSION)!.value, [...b.jar.keys()], await sessions()]).toEqual([mine, session, [SESSION], 1]);
    expect([(await users()).map((u) => u.email), await links()]).toEqual([[ANN], []]);
    // Somebody has it: theirs is not opened either, nor changed.
    await byGoogle(browser(), person(BOB, 'g2'));
    const before = await links();
    expect((await byGoogle(b, person(BOB, 'g2'))).to).toBe(MISMATCH);
    expect((await byGoogle(b, person(BOB, 'g9'))).to).toBe(MISMATCH);
    // Nor when Bob's Google account has Ann's address by now, as the link goes before the address.
    expect((await byGoogle(b, person(ANN, 'g2'))).to).toBe(MISMATCH);
    expect([await account(b), b.jar.get(SESSION)!.value, await links()]).toEqual([mine, session, before]);
    // An address Google has not verified is no mismatch: it fails as it does for anybody.
    expect((await byGoogle(b, { ...person(BOB), email_verified: false })).to).toBe(FAILED);
    // The same address links, whatever its capitals.
    expect((await byGoogle(b, person('Ann@Players.example', 'g1'))).to).toBe(OK);
    expect(await account(b)).toEqual({ ...mine, google: true });
    expect(await users()).toHaveLength(2);
    expect(faults).toEqual([]);
  });
  it('goes by who was signed in at the start', async () => {
    const b = browser();
    await byEmail(b, ANN);
    const q = google.visit(await startGoogle(b), person(BOB));
    await b.ask('POST', '/sign-out');
    expect((await back(b, q)).to).toBe(MISMATCH);
    expect(await here(b)).toBe(false);
    // Signed out at the start, any account will do, as ever.
    expect((await byGoogle(b, person(BOB))).to).toBe(OK);
    expect(await account(b)).toMatchObject({ email: BOB });
  });
  it('fails on a wrong, missing or used state', async () => {
    const b = browser(), good = google.visit(await startGoogle(b), person(ANN)), held = new Map(b.jar);
    expect((await back(browser(), good)).to).toBe(FAILED); // another browser, as when a stranger hands somebody a link
    expect((await back(b, { ...good, state: 'x'.repeat(43) })).to).toBe(FAILED);
    for (const [k, v] of held) b.jar.set(k, v);
    expect((await back(b, good)).to).toBe(FAILED); // a wrong one spends it
    for (const q of [{}, { code: good.code }, { state: good.state }] as Record<string, string>[]) { await startGoogle(b); expect((await back(b, q)).to).toBe(FAILED); }
    await startGoogle(b);
    expect((await back(b, { error: 'access_denied', state: good.state })).to).toBe(FAILED);
    const late = google.visit(await startGoogle(b), person(ANN));
    later(GOOGLE_MINUTES * MINUTE - 1000);
    const copy = new Map(b.jar);
    later(2000);
    for (const [k, v] of copy) b.jar.set(k, { ...v, until: null });
    expect((await back(b, late)).to).toBe(FAILED);
    expect([await users(), faults]).toEqual([[], []]);
  });
  it('takes a code once', async () => {
    const b = browser(), q = google.visit(await startGoogle(b), person(ANN)), held = new Map(b.jar);
    expect((await back(b, q)).to).toBe(OK);
    const thief = browser();
    for (const [k, v] of held) thief.jar.set(k, v); // even with the cookie of the first time
    const before = google.asked.length;
    expect((await back(thief, q)).to).toBe(FAILED);
    expect(google.asked).toHaveLength(before); // it was not even asked
    const other = google.visit(await startGoogle(thief), person(BOB));
    expect((await back(thief, { ...other, code: q.code })).to).toBe(FAILED); // nor does it fit another visit
    expect(await here(thief)).toBe(false);
  });
  it('believes only a fresh ID token, signed by Google, for us and for this visit', async () => {
    const now = Math.floor(Date.now() / 1000), pem = google.otherKey;
    const bad: [string, typeof google.spoil][] = [
      ['signature', { key: pem }], ['signature', { signature: '' }], ['signed as', { header: { alg: 'none' }, signature: '' }], ['signed as', { header: { alg: 'HS256' } }], ['does not list', { header: { kid: 'k9' } }],
      ['somebody else', { claims: { iss: 'https://evil.example' } }], ['for somebody else', { claims: { aud: 'another-client' } }], ['for somebody else', { claims: { aud: [CLIENT.id, 'another-client'] } }], ['for somebody else', { claims: { azp: 'another-client' } }],
      ['run out', { claims: { exp: now - 60 } }], ['run out', { claims: { exp: undefined } }], ['future', { claims: { iat: now + 3600 } }], ['another sign-in', { claims: { nonce: 'x' } }], ['another sign-in', { claims: { nonce: undefined } }], ['nobody', { claims: { sub: '' } }],
    ];
    for (const [why, spoil] of bad) {
      google.spoil = spoil; faults = [];
      const b = browser(), r = await byGoogle(b, person(ANN));
      expect([r.status, r.to, sessionLine(r)], JSON.stringify(spoil)).toEqual([302, FAILED, undefined]);
      expect(faults.map(String), JSON.stringify(spoil)).toEqual([expect.stringContaining(why)]);
    }
    expect(faults.join()).not.toMatch(/players/);
    expect(await users()).toEqual([]);
  });
  it('refuses an address Google has not verified', async () => {
    await byEmail(browser(), ANN);
    for (const email_verified of [false, undefined, 'false', 'true', 1]) {
      const b = browser();
      expect((await byGoogle(b, { ...person(ANN), email_verified })).to).toBe(FAILED);
      expect(await here(b)).toBe(false);
    }
    expect((await byGoogle(browser(), person('not an address'))).to).toBe(FAILED);
    expect(await db.query('select 1 from auth."account"')).toEqual([]);
  });
  it('finds a key that is new since the last time', async () => {
    await byGoogle(browser(), person(ANN));
    google.kid = 'k2';
    try { expect((await byGoogle(browser(), person(ANN))).to).toBe(OK); } finally { google.kid = 'k1'; }
  });
  it('goes nowhere but to Google and the game, whatever the request says', async () => {
    const b = browser(), lure = `redirect=${EVIL}&redirect_uri=${EVIL}&callbackURL=${EVIL}&next=//evil.example&signin=x`;
    const r = await app.request(`/sign-in/google/start?${lure}`, { headers: { host: 'evil.example', 'x-forwarded-host': 'evil.example', referer: EVIL } });
    expect(r.headers.get('location')).toMatch(new RegExp(`^${ISSUER}/auth\\?`));
    expect(new URL(r.headers.get('location')!).searchParams.get('redirect_uri')).toBe(`${API}${CALLBACK}`);
    expect(r.headers.get('location')).not.toContain('evil');
    expect((await b.ask('GET', `${CALLBACK}?${lure}`, undefined, null)).to).toBe(FAILED);
    const q = google.visit(await startGoogle(b), person(ANN));
    expect((await b.ask('GET', `${CALLBACK}?${new URLSearchParams(q)}&${lure}`, undefined, null)).to).toBe(OK);
  });
  it('fails quietly when Google does not answer, and is limited', async () => {
    const down = { ...google.provider, fetch: (async () => new Response('ann@players.example', { status: 503 })) as unknown as typeof fetch };
    const of = make(ENV, signInFrom(ENV, mailer, down).connect(db, 1)), b = browser(() => of);
    expect((await b.ask('GET', '/sign-in/google/start', undefined, null)).to).toBe(FAILED);
    expect(faults.map(String)).toEqual([expect.stringMatching(/^(?!.*players).*503/)]);
    for (let i = 1; i < SIGN_IN_LIMITS.googleStarts[0]; i++) await startGoogle(browser());
    expect((await browser().ask('GET', '/sign-in/google/start', undefined, null)).to).toBe(FAILED);
    for (let i = 0; i < SIGN_IN_LIMITS.googleReturns[0]; i++) await back(browser(), {});
    address = '198.51.100.7';
    const c = browser(), q = google.visit(await startGoogle(c), person(ANN));
    address = '192.0.2.1';
    expect((await back(c, q)).to).toBe(FAILED);
  });
  it('can be unlinked, by the person and from the game\'s page only', async () => {
    const b = browser(), bob = browser();
    await byGoogle(b, person(ANN)); await byGoogle(bob, person(BOB));
    for (const origin of [EVIL, null]) expect(code(await b.ask('DELETE', '/account/google', undefined, origin))).toEqual([403, 'origin_not_allowed']);
    expect(code(await browser().ask('DELETE', '/account/google'))).toEqual([401, 'not_signed_in']);
    for (let i = 0; i < 2; i++) { const r = await b.ask('DELETE', '/account/google'); expect([r.status, r.body]).toEqual([200, { google: false }]); }
    expect([(await account(b)).google, (await account(bob)).google]).toEqual([false, true]);
    await byEmail(b, ANN); // still a way in
    expect((await account(b)).email).toBe(ANN);
  });
});

type Device = ReturnType<typeof standInDevice>;
const register = async (b: Browser, d: Device, w?: Wrong) => b.ask('POST', '/passkeys/register/finish', { response: d.create((await b.ask('POST', '/passkeys/register/start', {})).body, w) });
const begin = async (b: Browser) => (await b.ask('POST', '/sign-in/passkey/start', {})).body;
const byPasskey = async (b: Browser, d: Device, w?: Wrong, remember = true) => b.ask('POST', '/sign-in/passkey/finish', { response: d.get(await begin(b), w), remember });
const REFUSED = [400, 'passkey_refused'];
/** Somebody signed in, with a passkey. */
async function withPasskey(email: string, counts = true): Promise<{ b: Browser; d: Device; id: string }> {
  const b = browser(), d = standInDevice(ORIGIN, counts);
  await byEmail(b, email);
  const r = await register(b, d);
  expect(r.status, r.text).toBe(200);
  return { b, d, id: r.body.id };
}

describe('passkeys', () => {
  it('are added by somebody signed in, and sign them in without an address', async () => {
    const b = browser(), d = standInDevice(ORIGIN);
    expect(code(await b.ask('POST', '/passkeys/register/start', {}))).toEqual([401, 'not_signed_in']);
    await byEmail(b, ANN);
    const o = (await b.ask('POST', '/passkeys/register/start', {})).body;
    expect(o).toMatchObject({ rp: { id: 'play.example.com', name: 'Operating Capital' }, user: { name: ANN }, attestation: 'none', excludeCredentials: [], authenticatorSelection: { residentKey: 'required', userVerification: 'required' } });
    const added = await b.ask('POST', '/passkeys/register/finish', { response: d.create(o) });
    expect([added.status, added.body]).toEqual([200, { id: expect.stringMatching(/^[\da-f-]{36}$/) }]);
    expect((await b.ask('GET', '/passkeys')).body).toEqual({ passkeys: [{ id: added.body.id, addedAt: new Date().toISOString(), usedAt: null }] });
    expect((await b.ask('POST', '/passkeys/register/start', {})).body.excludeCredentials).toEqual([{ id: d.get({ challenge: '' }).id, transports: ['internal'], type: 'public-key' }]);

    later(HOUR);
    const other = browser(), ask = await begin(other);
    expect(ask).toMatchObject({ rpId: 'play.example.com', userVerification: 'required' });
    expect(ask.allowCredentials ?? []).toEqual([]);
    const r = await other.ask('POST', '/sign-in/passkey/finish', { response: d.get(ask), remember: false });
    expect([r.status, r.body]).toEqual([200, { signedIn: true }]);
    expect(sessionLine(r)).not.toMatch(/max-age/i);
    expect([...other.jar.keys()]).toEqual([SESSION]);
    expect(await account(other)).toMatchObject({ email: ANN, google: false, passkeys: 1 });
    expect((await other.ask('GET', '/passkeys')).body.passkeys[0].usedAt).toBe(new Date().toISOString());
    expect(sessionLine(await byPasskey(browser(), d))).toContain('Max-Age=2592000');
    expect(faults).toEqual([]);
  });
  it('fit what the browser side sends', async () => {
    const b = browser(), d = standInDevice(ORIGIN), bytes = (s: string) => Uint8Array.from(Buffer.from(s, 'base64url')).buffer, text = (x: ArrayBuffer) => Buffer.from(x).toString('base64url');
    const client = createClient({ base: API, fetch: (async (url: string, init: RequestInit) => {
      const r = await b.ask(init.method!, url.slice(API.length), init.body ? JSON.parse(init.body as string) : undefined);
      return new Response(r.text, { status: r.status, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch });
    // As `navigator.credentials` does: bytes in, bytes out.
    const given = (sent: any) => ({ ...sent, rawId: bytes(sent.rawId), getClientExtensionResults: () => ({}), response: { ...Object.fromEntries(Object.entries(sent.response).map(([k, v]) => [k, typeof v === 'string' ? bytes(v) : v])), getTransports: () => ['internal', 'hybrid'] } });
    const device = { create: async ({ publicKey: o }: any) => given(d.create({ ...o, challenge: text(o.challenge), user: { ...o.user, id: text(o.user.id) } })), get: async ({ publicKey: o }: any) => given(d.get({ ...o, challenge: text(o.challenge) })) };
    const auth = createAuth(client, () => device as unknown as CredentialsContainer);
    await byEmail(b, ANN);
    const { id } = await auth.addPasskey();
    expect(await auth.passkeys()).toEqual([{ id, addedAt: expect.any(String), usedAt: null }]);
    await client.signOut();
    await auth.passkeySignIn(true);
    expect(await client.account()).toMatchObject({ email: ANN, passkeys: 1 });
    await auth.removePasskey(id);
    expect(await auth.passkeys()).toEqual([]);
    expect((await auth.info())).toMatchObject({ methods: ['email', 'google', 'passkey'], remember: true });
    expect(new URL(auth.googleAddress(false)).pathname).toBe('/sign-in/google/start');
  });
  it('are not added with a wrong challenge, origin or domain, nor unchecked, late or twice', async () => {
    const b = browser(), d = standInDevice(ORIGIN);
    await byEmail(b, ANN);
    for (const w of [{ challenge: 'AAAA' }, { origin: EVIL }, { origin: API }, { rpId: 'evil.example' }, { rpId: 'example.com' }, { unverified: true }] as Wrong[]) expect(code(await register(b, d, w)), JSON.stringify(w)).toEqual(REFUSED);
    const response = d.create((await b.ask('POST', '/passkeys/register/start', {})).body), bob = browser();
    await byEmail(bob, BOB);
    expect(code(await bob.ask('POST', '/passkeys/register/finish', { response }))).toEqual(REFUSED); // the challenge is another session's
    later(PASSKEY_MINUTES * MINUTE + 1000);
    expect(code(await b.ask('POST', '/passkeys/register/finish', { response }))).toEqual(REFUSED);
    const again = d.create((await b.ask('POST', '/passkeys/register/start', {})).body);
    expect((await b.ask('POST', '/passkeys/register/finish', { response: again })).status).toBe(200);
    expect(code(await b.ask('POST', '/passkeys/register/finish', { response: again }))).toEqual(REFUSED);
    expect(code(await register(bob, d))).toEqual(REFUSED); // it is Ann's
    for (const response of [undefined, null, 'x']) expect(code(await b.ask('POST', '/passkeys/register/finish', { response }))).toEqual([400, 'bad_request']);
    await b.ask('POST', '/passkeys/register/start', {});
    expect(code(await b.ask('POST', '/passkeys/register/finish', { response: {} }))).toEqual(REFUSED);
    expect(faults).toEqual([]);
  });
  it('do not sign in with a wrong challenge, origin, domain or person, nor unchecked', async () => {
    const { d } = await withPasskey(ANN), bob = await withPasskey(BOB), b = browser();
    const [{ id }] = (await users()).filter((u) => u.email === BOB), handle = Buffer.from(id.replace(/-/g, ''), 'hex').toString('base64url');
    for (const w of [{ challenge: 'AAAA' }, { origin: EVIL }, { origin: `${ORIGIN}.evil.example` }, { rpId: 'evil.example' }, { rpId: 'example.com' }, { unverified: true }, { userHandle: handle }, { userHandle: '' }] as Wrong[]) {
      const r = await byPasskey(b, d, w);
      expect([code(r), sessionLine(r)], JSON.stringify(w)).toEqual([REFUSED, undefined]);
    }
    const mixed = { ...d.get(await begin(b)), id: bob.d.get({ challenge: '' }).id }; // Ann's signature for Bob's passkey
    expect(code(await b.ask('POST', '/sign-in/passkey/finish', { response: { ...mixed, rawId: mixed.id, response: { ...mixed.response, userHandle: handle } } }))).toEqual(REFUSED);
    expect(code(await byPasskey(b, standInDevice(ORIGIN)))).toEqual(REFUSED);
    for (const response of [{}, { id: 5 }, { id: 'x', response: 7 }]) { await begin(b); expect(code(await b.ask('POST', '/sign-in/passkey/finish', { response }))).toEqual(REFUSED); }
    expect(await here(b)).toBe(false);
    expect((await byPasskey(b, d)).status).toBe(200);
    expect(faults).toEqual([]);
  });
  it('answer a challenge once, in the browser that asked, in time', async () => {
    const { d } = await withPasskey(ANN, false), b = browser(), response = d.get(await begin(b)), held = new Map(b.jar); // a device that does not count
    const finish = (x: Browser) => x.ask('POST', '/sign-in/passkey/finish', { response });
    expect(code(await finish(browser()))).toEqual(REFUSED);
    expect((await finish(b)).status).toBe(200);
    const thief = browser();
    for (const [k, v] of held) thief.jar.set(k, v);
    expect(code(await finish(thief))).toEqual(REFUSED);
    await begin(thief);
    expect(code(await finish(thief))).toEqual(REFUSED);
    const slow = d.get(await begin(thief)), kept = [...thief.jar];
    later(PASSKEY_MINUTES * MINUTE + 1000);
    for (const [k, v] of kept) thief.jar.set(k, { ...v, until: null });
    expect(code(await thief.ask('POST', '/sign-in/passkey/finish', { response: slow }))).toEqual(REFUSED);
    expect((await byPasskey(browser(), d)).status).toBe(200); // and goes on without a count
  });
  it('are refused when the count does not go up, as that is a copy', async () => {
    const { d } = await withPasskey(ANN);
    expect((await byPasskey(browser(), d, { counter: 10 })).status).toBe(200);
    for (const counter of [9, 10, 0]) expect(code(await byPasskey(browser(), d, { counter }))).toEqual(REFUSED);
    expect((await byPasskey(browser(), d, { counter: 11 })).status).toBe(200);
  });
  it('can be removed, each by its own person', async () => {
    const ann = await withPasskey(ANN), bob = await withPasskey(BOB);
    expect(code(await bob.b.ask('DELETE', `/passkeys/${ann.id}`))).toEqual([404, 'not_found']);
    expect(code(await browser().ask('DELETE', `/passkeys/${ann.id}`))).toEqual([401, 'not_signed_in']);
    expect(code(await ann.b.ask('DELETE', '/passkeys/1'))).toEqual([404, 'not_found']);
    expect((await bob.b.ask('GET', '/passkeys')).text).not.toContain(ann.id);
    expect((await byPasskey(browser(), ann.d)).status).toBe(200);
    expect((await ann.b.ask('DELETE', `/passkeys/${ann.id}`)).status).toBe(200);
    expect(code(await ann.b.ask('DELETE', `/passkeys/${ann.id}`))).toEqual([404, 'not_found']);
    expect(code(await byPasskey(browser(), ann.d))).toEqual(REFUSED);
    expect([(await account(ann.b)).passkeys, (await account(bob.b)).passkeys]).toEqual([0, 1]);
  });
  it('are ten at most', async () => {
    const { b } = await withPasskey(ANN);
    for (let i = 1; i < MAX_PASSKEYS; i++) expect((await register(b, standInDevice(ORIGIN))).status).toBe(200);
    expect(code(await b.ask('POST', '/passkeys/register/start', {}))).toEqual([409, 'too_many_passkeys']);
  });
  it('can be tried only so often from one address', async () => {
    const { d } = await withPasskey(ANN), b = browser();
    for (let i = 0; i < SIGN_IN_LIMITS.passkeyTries[0]; i++) expect(code(await b.ask('POST', '/sign-in/passkey/finish', { response: {} }))).toEqual(REFUSED);
    const no = await byPasskey(b, d);
    expect([code(no), Number(no.headers.get('retry-after')) > 0]).toEqual([[429, 'too_many_requests'], true]);
    for (let i = 1; i < SIGN_IN_LIMITS.passkeyStarts[0]; i++) await begin(b);
    expect(code(await b.ask('POST', '/sign-in/passkey/start', {}))).toEqual([429, 'too_many_requests']);
    address = '198.51.100.7';
    expect((await byPasskey(browser(), d)).status).toBe(200);
  });
  it('take no orders from the pages of another site', async () => {
    const { b, id } = await withPasskey(ANN);
    for (const origin of [EVIL, null]) {
      for (const path of ['/passkeys/register/start', '/passkeys/register/finish', '/sign-in/passkey/start', '/sign-in/passkey/finish']) expect(code(await b.ask('POST', path, {}, origin))).toEqual([403, 'origin_not_allowed']);
      expect(code(await b.ask('DELETE', `/passkeys/${id}`, undefined, origin))).toEqual([403, 'origin_not_allowed']);
    }
  });
});

describe('the addresses in the settings', () => {
  const PROD: Env = { ...ENV, NODE_ENV: 'production' }, starts = (more: Env) => () => signInFrom({ ...PROD, ...more }, mailer, google.provider);
  it('let passkeys belong to the host of the game or a domain above it, and nothing else', async () => {
    for (const ok of ['', 'play.example.com', 'example.com']) expect(starts({ PASSKEY_RP_ID: ok })).not.toThrow();
    for (const no of ['evil.example', 'api.example.com', 'ample.com', 'com', '.example.com', 'x.play.example.com', 'https://example.com', ORIGIN]) expect(starts({ PASSKEY_RP_ID: no }), no).toThrow(/PASSKEY_RP_ID/);

    app = make({ ...ENV, PASSKEY_RP_ID: 'example.com' });
    const { d } = await withPasskey(ANN), b = browser();
    expect((await begin(b)).rpId).toBe('example.com');
    expect((await byPasskey(b, d)).status).toBe(200);
    expect(code(await byPasskey(browser(), d, { rpId: 'play.example.com' }))).toEqual(REFUSED);
    for (const origin of ['https://example.com', API]) expect(code(await byPasskey(browser(), d, { origin }))).toEqual(REFUSED); // the pages are still at one address
  });
  it('can give the session cookie to a whole domain', async () => {
    const b = browser();
    expect(sessionLine(await byEmail(b, ANN))).not.toMatch(/domain/i);
    app = make({ ...ENV, COOKIE_DOMAIN: 'example.com' });
    const same = ['Domain=example.com', 'HttpOnly', 'Path=/', 'SameSite=Lax', 'Secure'], parts = (a: Answer) => sessionLine(a).split('; ').slice(1).filter((x) => !x.startsWith('Max-Age')).sort();
    const c = browser(), d = standInDevice(ORIGIN);
    expect(parts(await byEmail(c, ANN))).toEqual(same);
    await register(c, d);
    for (const a of [await byEmail(c, ANN, { remember: false }), await byGoogle(browser(), person(BOB)), await byPasskey(browser(), d), await c.ask('POST', '/sign-out')]) expect(parts(a)).toEqual(same);
    for (const no of ['evil.example', 'com', 'play.example.com', '.example.com']) expect(starts({ COOKIE_DOMAIN: no }), no).toThrow(/COOKIE_DOMAIN/);
  });
  it('have to be there, and safe, for Google in production', () => {
    expect(starts({})).not.toThrow();
    expect(starts({ API_ADDRESS: '' })).toThrow(/API_ADDRESS/);
    expect(starts({ API_ADDRESS: '', GOOGLE_CLIENT_ID: '' })).not.toThrow();
    expect(starts({ API_ADDRESS: 'http://api.example.com' })).toThrow(/https/);
    expect(starts({ API_ADDRESS: `${API}/v1` })).toThrow(/without a path/);
    expect(starts({ DEV_SIGN_IN: '1' })).toThrow(/DEV_SIGN_IN/);
  });
});

describe('without emailed codes', () => {
  const OFF: Env = { ...ENV, EMAIL_SIGN_IN: 'off' };
  it('tells the page so, sends none and takes none', async () => {
    app = make(OFF);
    const b = browser();
    expect((await b.ask('GET', '/info')).body.signIn.methods).toEqual(['google', 'passkey']);
    for (const [path, body] of [['/sign-in/code', { email: ANN }], ['/sign-in', { email: ANN, code: '123456' }]] as const) {
      const r = await b.ask('POST', path, body);
      expect([...code(r), r.body.error.message]).toEqual([404, 'not_found', 'This server sends no sign-in codes. Sign in with Google']);
    }
    expect([sent, await users()]).toEqual([[], []]);
    expect((await byGoogle(b, person(ANN))).to).toBe(OK);
    expect(await here(b)).toBe(true);
  });
  it('needs no settings for emails, but Google, and no other word than off', async () => {
    const starts = (more: Env) => () => signInFrom({ ...OFF, NODE_ENV: 'production', ...more });
    expect(starts({})).not.toThrow();
    expect(starts({ EMAIL_SIGN_IN: 'on' })).toThrow(/EMAIL_API_KEY/);
    expect(starts({ GOOGLE_CLIENT_SECRET: '' })).toThrow(/nobody could sign in/);
    expect(starts({ EMAIL_SIGN_IN: 'no' })).toThrow(/EMAIL_SIGN_IN/);
    for (const EMAIL_SIGN_IN of ['', 'on']) expect((await browser(() => make({ ...ENV, EMAIL_SIGN_IN })).ask('GET', '/info')).body.signIn.methods).toEqual(['email', 'google', 'passkey']);
  });
});

describe('a list of who may sign in', () => {
  const UNINVITED = `${ORIGIN}/?signin=uninvited`, LIST = ` Ann@Players.example ,\r\ncat@players.example\n`, only = (ALLOWED_EMAILS: string): Env => ({ ...ENV, ALLOWED_EMAILS });
  const rows = async () => Object.fromEntries(await Promise.all(['auth."user"', 'auth."session"', 'auth."account"', 'auth."verification"', 'auth.pending', 'game.accounts'].map(async (t) => [t, (await db.query(`select * from ${t}`)).length])));
  const refusal = (a: Answer) => [...code(a), a.body.error.message], NO = [403, 'not_invited', 'This test is by invitation. Ask the owner to add your address'];
  it('lets those on it in, with Google and with a code', async () => {
    app = make(only(LIST));
    const goog = browser(), mail = browser();
    expect((await byGoogle(goog, person('ANN@players.example'))).to).toBe(OK);
    expect((await byEmail(mail, 'Cat@Players.Example')).status).toBe(200);
    for (const b of [goog, mail]) expect(await here(b)).toBe(true);
  });
  it('refuses everybody else, and writes nothing down about them', async () => {
    app = make(only(LIST));
    const before = await rows(), b = browser();
    expect((await byGoogle(b, person(BOB))).to).toBe(UNINVITED);
    expect(refusal(await b.ask('POST', '/sign-in/code', { email: BOB }))).toEqual(NO);
    expect(refusal(await b.ask('POST', '/sign-in', { email: BOB, code: '123456' }))).toEqual(NO);
    expect([await rows(), sent, [...b.jar.keys()]]).toEqual([before, [], []]);
    expect(faults).toEqual([]); // nor in the log
  });
  it('refuses the passkey of an account that is not on it, and a code sent before', async () => {
    const { d } = await withPasskey(BOB), b = browser();
    await b.ask('POST', '/sign-in/code', { email: BOB });
    const pin = /\b\d{6}\b/.exec(sent.at(-1)!.text)![0];
    app = make(only(LIST));
    const before = await rows(), r = await byPasskey(b, d);
    expect([refusal(r), sessionLine(r)]).toEqual([NO, undefined]);
    expect(refusal(await b.ask('POST', '/sign-in', { email: BOB, code: pin }))).toEqual(NO);
    expect(await rows()).toEqual(before);
    app = make(only(BOB));
    expect((await byPasskey(browser(), d)).status).toBe(200);
  });
  it('goes by the address of the account too, when a linked Google account has another by now', async () => {
    await byGoogle(browser(), person(BOB, 'g2'));
    app = make(only(ANN));
    const b = browser();
    expect((await byGoogle(b, person(ANN, 'g2'))).to).toBe(UNINVITED);
    expect([...b.jar.keys()]).toEqual([]);
  });
  it('ends the sessions of an address taken off it at their next request, cookie or token', async () => {
    const ann = browser(), bob = browser();
    await byEmail(ann, ANN); await byEmail(bob, BOB);
    const { token } = (await byEmail(browser(), BOB, { keep: 'token' })).body;
    app = make(only(ANN));
    expect([await here(ann), await here(bob), (await app.request('/account', { headers: { authorization: `Bearer ${token}` } })).status]).toEqual([true, false, 401]);
    expect((await bob.ask('POST', '/sign-out')).status).toBe(200);
  });
  it('is not there when empty, and stops the start without quoting anything when it is wrong', async () => {
    app = make({ ...ENV, ALLOWED_EMAILS: '', LIMIT_SIGN_IN: '' });
    expect((await byGoogle(browser(), person(BOB))).to).toBe(OK);
    expect((await byEmail(browser(), ANN)).status).toBe(200);
    for (const wrong of ['ann', `${ANN}, ann@`, `${ANN} ${BOB}`, `${ANN};${BOB}`, '*', ' ', ',\n']) expect(() => make(only(wrong)), wrong).toThrow(/^ALLOWED_EMAILS (?!.*@)(?!.*ann)/);
    expect(() => make({ ...ENV, LIMIT_SIGN_IN: '1' })).toThrow(/ALLOWED_EMAILS is empty/); // or an empty secret would let everybody in
  });
});
