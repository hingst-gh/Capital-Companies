/** Signing in by emailed code, asked in-process. The library reads the real clock, so tests move `Date` itself. */
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { getMigrations } from 'better-auth/db/migration';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountsForFounders } from '../src/db/accounts.ts';
import { openPg, pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { countAttempt } from '../src/db/signIn.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld } from '../src/db/worldRows.ts';
import * as E from '../src/engine/index.ts';
import { clientAddress } from '../src/server/http/address.ts';
import { createApp } from '../src/server/http/app.ts';
import type { AppOptions } from '../src/server/http/app.ts';
import { DEV_HEADER, signInFrom } from '../src/server/http/auth.ts';
import { readConfig } from '../src/server/http/config.ts';
import { logEmail, maskEmail } from '../src/server/http/email.ts';
import type { Email, SendEmail } from '../src/server/http/email.ts';
import { betterAuthOptions, CODE_ATTEMPTS, normalEmail, SIGN_IN_LIMITS } from '../src/server/http/signIn.ts';

const ORIGIN = 'https://play.example.com', EVIL = 'https://evil.example', SECRET = 'only-for-tests-0123456789-abcdefghijk', T0 = Date.parse('2030-01-01T06:00:00Z');
const MINUTE = 60_000, DAY = 24 * 60 * MINUTE, ANN = 'ann@players.example', BOB = 'bob@players.example';
const ENV = { AUTH_SECRET: SECRET, ALLOWED_ORIGIN: ORIGIN };

let lite: PGlite, db: Db, sent: Email[], faults: unknown[], address: string, app: ReturnType<typeof createApp>;
const mailer: SendEmail = async (m) => { sent.push(m); };
const make = (sendEmail = mailer, rest: Partial<AppOptions> = {}) =>
  createApp({ db, worldId: 1, allowedOrigin: ORIGIN, addressOf: () => address, log: (_, e) => { faults.push(e); }, limits: { signedOut: 1e6 }, ...signInFrom(ENV, sendEmail).connect(db, 1), ...rest });
const later = (ms: number): void => { vi.setSystemTime(Date.now() + ms); };

type Answer = { status: number; headers: Headers; text: string; body: any };
type Ask = { cookie?: string; token?: string; body?: unknown; origin?: string | null; of?: typeof app; headers?: Record<string, string> };
/** As the game's own page would ask, unless told otherwise. */
async function ask(method: string, path: string, { cookie, token, body, origin = ORIGIN, of = app, headers }: Ask = {}): Promise<Answer> {
  const r = await of.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: {
    ...(origin === null ? {} : { origin }), ...(cookie ? { cookie } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers } });
  const text = await r.text();
  return { status: r.status, headers: r.headers, text, body: text ? JSON.parse(text) : null };
}
const code = (a: Answer): [number, string] => [a.status, a.body.error?.code];
const lastCode = (): string => /\b\d{6}\b/.exec(sent.at(-1)!.text)![0];
const askCode = (email: string, o: Ask = {}) => ask('POST', '/sign-in/code', { body: { email }, ...o });
const enter = (email: string, c: string, o: Ask = {}, more = {}) => ask('POST', '/sign-in', { body: { email, code: c, ...more }, ...o });
const wrong = (c: string, by = 1): string => String((Number(c) + by) % 1_000_000).padStart(6, '0');
const cookieOf = (a: Answer): string => a.headers.getSetCookie()[0].split(';')[0];
async function signIn(email: string): Promise<string> {
  expect((await askCode(email)).status).toBe(200);
  const r = await enter(email, lastCode());
  expect(r.status, r.text).toBe(200);
  return cookieOf(r);
}
const idOf = async (email: string): Promise<string> => (await db.query<{ id: string }>('select id from auth."user" where email = $1', [email]))[0].id;
/** Gives a person the world's one company, as joining will do some day. */
async function givesCompany(email: string): Promise<void> {
  const [{ id }] = await accountsForFounders(db, 1);
  const [{ founder_id }] = await db.query<{ founder_id: string }>('delete from game.accounts where id = $1 returning founder_id', [id]);
  await db.query('update game.accounts set world_id = 1, founder_id = $2 where id = $1', [await idOf(email), founder_id]);
}

beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); });
afterAll(() => lite.close());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: T0 - 60 * MINUTE });
  await lite.exec('drop schema if exists game cascade; drop schema if exists auth cascade; drop table if exists schema_migrations');
  await migrate(db);
  await createWorld(db, 1, E.newGame(1));
  await openFirstTick(db, 1, { cutoffAt: new Date(T0 - 30_000), resolvesAt: new Date(T0) });
  [sent, faults, address] = [[], [], '192.0.2.1'];
  app = make();
});
afterEach(() => { vi.useRealTimers(); });

describe('signing in', () => {
  it('by the code in the email makes an account, and leads to one\'s own company', async () => {
    const asked = await askCode('  Ann@Players.Example ');
    expect([asked.status, asked.body]).toEqual([200, { sent: true }]);
    expect(sent).toEqual([{ to: ANN, subject: expect.any(String), text: expect.stringMatching(/\b\d{6}\b/) }]);
    expect(await db.query('select 1 from auth."user"')).toEqual([]); // not before the code comes back

    const r = await enter('ANN@players.example', ` ${lastCode().slice(0, 3)} ${lastCode().slice(3)}`), cookie = cookieOf(r);
    expect([r.status, r.body]).toEqual([200, { signedIn: true }]);
    expect(code(await ask('GET', '/me', { cookie }))).toEqual([409, 'no_company']);
    expect((await ask('GET', '/clock', { cookie })).status).toBe(200);
    const own = await ask('GET', '/account', { cookie });
    expect(own.body).toEqual({ email: ANN, joinedAt: expect.stringMatching(/^\d{4}-.*Z$/), google: false, passkeys: 0 });

    await givesCompany(ANN);
    const me = await ask('GET', '/me', { cookie });
    expect([me.status, Object.keys(me.body)]).toEqual([200, ['view', 'refused']]);
    expect((await ask('POST', '/orders', { cookie, body: { name: 'renameCompany', args: { name: 'Signed & Sealed' }, clientId: randomUUID() } })).status).toBe(200);

    const again = await signIn(ANN); // the second time, the same account
    expect((await ask('GET', '/account', { cookie: again })).body).toEqual(own.body);
    expect(await db.query('select 1 from game.accounts')).toHaveLength(1);
    expect(faults).toEqual([]);
  });

  it('gives a cookie that scripts cannot read, or on request a token and no cookie', async () => {
    await askCode(ANN);
    const [cookie, ...more] = (await enter(ANN, lastCode())).headers.getSetCookie();
    expect(more).toEqual([]);
    expect(cookie.split('; ').slice(1).sort()).toEqual(['HttpOnly', `Max-Age=${30 * 86400}`, 'Path=/', 'SameSite=Lax', 'Secure']);

    await askCode(ANN);
    const r = await enter(ANN, lastCode(), { origin: null }, { keep: 'token' });
    expect(r.headers.getSetCookie()).toEqual([]);
    expect(r.body).toEqual({ signedIn: true, token: expect.any(String) });
    const { token } = r.body, read = await ask('GET', '/account', { token, origin: null });
    expect([read.body.email, read.headers.getSetCookie()]).toEqual([ANN, []]);
    // What is in the database is not enough to sign in with.
    for (const { token: stored } of await db.query<{ token: string }>('select token from auth."session"')) {
      expect(code(await ask('GET', '/account', { token: stored }))).toEqual([401, 'not_signed_in']);
      expect(code(await ask('GET', '/account', { cookie: `${cookie.split('=')[0]}=${stored}` }))).toEqual([401, 'not_signed_in']);
    }
    expect(code(await ask('GET', '/account', { token: `${token.slice(0, -4)}AAA=` }))).toEqual([401, 'not_signed_in']);
    expect((await ask('POST', '/sign-out', { token, origin: null })).status).toBe(200);
    expect(code(await ask('GET', '/account', { token }))).toEqual([401, 'not_signed_in']);
  });

  it('lasts 30 days from the last visit', async () => {
    const cookie = await signIn(ANN);
    later(20 * DAY);
    const visit = await ask('GET', '/account', { cookie });
    expect(visit.headers.getSetCookie()).toEqual([expect.stringContaining('Max-Age=2592000')]);
    later(20 * DAY);
    expect((await ask('GET', '/account', { cookie })).status).toBe(200);
    later(31 * DAY);
    expect(code(await ask('GET', '/account', { cookie }))).toEqual([401, 'not_signed_in']);
  });
});

describe('a code', () => {
  it('has to be the right one, for the right address', async () => {
    await askCode(ANN);
    const good = lastCode();
    for (const bad of [wrong(good), '', '1', `${good}0`]) expect(code(await enter(ANN, bad)).slice(0, 2)).toEqual([400, 'wrong_code']);
    await askCode(BOB);
    expect(code(await enter(BOB, good === lastCode() ? wrong(good) : good))).toEqual([400, 'wrong_code']);
    expect(await db.query('select 1 from auth."user"')).toEqual([]);
  });

  it('works for ten minutes', async () => {
    await askCode(ANN);
    later(10 * MINUTE + 1000);
    expect(code(await enter(ANN, lastCode()))).toEqual([400, 'wrong_code']);
    await askCode(ANN);
    later(10 * MINUTE - 1000);
    expect((await enter(ANN, lastCode())).status).toBe(200);
  });

  it('works once, even when sent many times at once', async () => {
    await askCode(ANN);
    const all = await Promise.all(Array.from({ length: 5 }, () => enter(ANN, lastCode())));
    expect(all.map((r) => r.status).sort()).toEqual([200, 400, 400, 400, 400]);
    expect(code(await enter(ANN, lastCode()))).toEqual([400, 'wrong_code']);
  });

  it('is worth nothing after five wrong guesses, or once there is a newer one', async () => {
    await askCode(ANN);
    const good = lastCode();
    for (let i = 1; i < CODE_ATTEMPTS; i++) await enter(ANN, wrong(good, i));
    expect((await enter(ANN, good)).status).toBe(200); // four are fine
    await askCode(ANN);
    const second = lastCode();
    for (let i = 1; i < CODE_ATTEMPTS; i++) expect(code(await enter(ANN, wrong(second, i)))).toEqual([400, 'wrong_code']);
    for (const c of [wrong(second, 5), wrong(second, 6), second, second]) expect(code(await enter(ANN, c))).toEqual([400, 'code_used_up']); // and it goes on saying so
    await askCode(ANN);
    const old = lastCode();
    await askCode(ANN);
    if (old !== lastCode()) expect(code(await enter(ANN, old))).toEqual([400, 'wrong_code']);
    expect((await enter(ANN, lastCode())).status).toBe(200);
  });

  it('says that it is used up in the same way with and without an account', async () => {
    await signIn(ANN);
    const tries = async (email: string): Promise<unknown[]> => {
      later(2 * MINUTE);
      await askCode(email);
      const good = lastCode(), out = [];
      for (let i = 1; i <= CODE_ATTEMPTS + 2; i++) { const a = await enter(email, wrong(good, i)); out.push([a.status, a.text]); }
      return out;
    };
    expect(await tries(BOB)).toEqual(await tries(ANN));
    expect(await db.query('select 1 from auth."user" where email = $1', [BOB])).toEqual([]);
    for (let i = 0; i < CODE_ATTEMPTS + 1; i++) expect(code(await enter('cy@players.example', '123456'))).toEqual([400, 'wrong_code']); // nobody asked for one there
    later(11 * MINUTE);
    expect(code(await enter(BOB, '123456'))).toEqual([400, 'wrong_code']); // run out by now
  });

  it('and the address it went to cannot be read in the database', async () => {
    await askCode(ANN);
    const text = JSON.stringify([await db.query('select * from auth."verification"'), await db.query('select * from auth.attempts')]);
    expect(text).not.toContain(lastCode());
    expect(text).not.toMatch(/ann|players|192\.0/);
  });
});

describe('asking for a code', () => {
  it('is answered alike and does the same work with and without an account', async () => {
    await signIn(ANN);
    const queries: string[] = [], spy = vi.spyOn(lite, 'query'), of = make();
    const one = async (email: string) => { spy.mockClear(); const a = await askCode(email, { of }); queries.push(spy.mock.calls.map(([sql]) => sql).join('\n')); return [a.status, a.text, [...a.headers]]; };
    await one('cat@players.example'); // the library looks around once at first
    const known = await one(ANN), unknown = await one(BOB);
    spy.mockRestore();
    expect(unknown).toEqual(known);
    expect(queries[2]).toBe(queries[1]);
    expect(queries[1]).not.toContain('"user"');
    expect(sent.slice(-2).map((m) => m.text.replace(/\d{6}/, ''))).toEqual([sent[0], sent[0]].map((m) => m.text.replace(/\d{6}/, '')));
    // Guessing does not tell either.
    const guess = async (email: string) => { const a = await enter(email, wrong(lastCode())); return [a.status, a.text]; };
    expect(await guess(BOB)).toEqual(await guess(ANN));
  });

  it('is limited for each email address, on every server', async () => {
    const [max, window] = SIGN_IN_LIMITS.emailHour;
    for (let i = 0; i < max; i++) { address = `192.0.2.${i}`; expect((await askCode(ANN)).status).toBe(200); }
    later(MINUTE);
    for (const of of [app, make()]) {
      const no = await askCode(` ${ANN.toUpperCase()}`, { of });
      expect(code(no)).toEqual([429, 'too_many_requests']);
      expect(no.headers.get('retry-after')).toBe(String((window - MINUTE) / 1000));
    }
    expect(sent).toHaveLength(max);
    expect((await askCode(BOB)).status).toBe(200);
    later(window);
    expect((await askCode(ANN)).status).toBe(200);
    for (let i = 0; i < 20; i++) { later(window); address = `198.51.100.${i}`; await askCode(ANN); }
    expect(sent.filter((m) => m.to === ANN)).toHaveLength(SIGN_IN_LIMITS.emailDay[0]);
  });

  it('is limited for each network address, and so is guessing', async () => {
    for (let i = 0; i < SIGN_IN_LIMITS.addressCodes[0]; i++) expect((await askCode(`p${i}@players.example`)).status).toBe(200);
    expect(code(await askCode(ANN))).toEqual([429, 'too_many_requests']);
    for (let i = 0; i < SIGN_IN_LIMITS.addressTries[0]; i++) expect(code(await enter(`q${i}@players.example`, '123456'))).toEqual([400, 'wrong_code']);
    expect(code(await enter(ANN, '123456'))).toEqual([429, 'too_many_requests']);
    address = '198.51.100.7';
    expect((await askCode(ANN)).status).toBe(200); // being refused elsewhere did not count against the email address
    expect((await enter(ANN, lastCode())).status).toBe(200);
  });

  it('and anything else, without being signed in, is limited too', async () => {
    const of = make(mailer, { limits: { signedOut: 3 } });
    for (let i = 0; i < 3; i++) expect(code(await ask('GET', '/me', { of }))).toEqual([401, 'not_signed_in']);
    expect(code(await ask('GET', '/me', { of }))).toEqual([429, 'too_many_requests']);
    expect(code(await askCode(ANN, { of }))).toEqual([429, 'too_many_requests']);
    address = '198.51.100.7';
    expect(code(await ask('GET', '/me', { of }))).toEqual([401, 'not_signed_in']);
  });

  it('takes email addresses only', async () => {
    for (const bad of ['', 'ann', 'ann@', '@x.example', 'a b@x.example', 'ann@x.example\nBcc: all@x.example', 'ann@x.example,bob@x.example', 'Ann <ann@x.example>', `${'a'.repeat(250)}@x.example`, 5, null, ['a@x.example']]) {
      expect(code(await askCode(bad as string))).toEqual([400, 'bad_email']);
    }
    expect(normalEmail(' A.b+c@X.Example ')).toBe('a.b+c@x.example');
    expect(code(await ask('POST', '/sign-in/code', { body: [] }))).toEqual([400, 'bad_request']);
    expect(code(await ask('POST', '/sign-in', { body: { email: ANN, code: 123456 } }))).toEqual([400, 'bad_request']);
    expect(code(await ask('POST', '/sign-in/code', { body: { email: ANN }, headers: { 'content-type': 'text/plain' } }))).toEqual([415, 'not_json']);
    expect(sent).toEqual([]);
  });

  it('says so when the email cannot be sent, and keeps the address out of the log', async () => {
    const r = await askCode(ANN, { of: make(() => Promise.reject(new Error(`550 <${ANN}>: mailbox unavailable`))) });
    expect(code(r)).toEqual([500, 'internal']);
    expect(faults.map(String)).toEqual([expect.stringContaining('mailbox unavailable')]);
    expect(faults.map((e) => `${(e as Error).stack} ${JSON.stringify(e)}`).join()).not.toContain(ANN);
  });

  it('does not count a code that could not be sent, and that code does not work', async () => {
    const lost: Email[] = [], down = make((m) => { lost.push(m); return Promise.reject(new Error('down')); });
    for (let i = 0; i < SIGN_IN_LIMITS.emailDay[0] + 1; i++) {
      const r = await askCode(ANN, { of: down });
      expect([r.status, r.body.error.message]).toEqual([500, 'The email could not be sent. Try again in a moment']);
    }
    expect(code(await enter(ANN, /\b\d{6}\b/.exec(lost.at(-1)!.text)![0]))).toEqual([400, 'wrong_code']);
    // All the codes the address may have are still there, and no more.
    for (let i = 0; i < SIGN_IN_LIMITS.emailHour[0]; i++) expect((await askCode(ANN)).status).toBe(200);
    expect(code(await askCode(ANN))).toEqual([429, 'too_many_requests']);
    expect((await enter(ANN, lastCode())).status).toBe(200);
  });

  it('keeps a newer code when an older one turns out not to have been sent', async () => {
    let fails = (): void => {}, begun = (): void => {};
    const sending = new Promise<void>((r) => { begun = r; }), slow = make(() => new Promise((_, no) => { fails = () => no(new Error('down')); begun(); }));
    const first = askCode(ANN, { of: slow });
    await sending;
    expect((await askCode(ANN)).status).toBe(200);
    fails();
    expect((await first).status).toBe(500);
    expect((await enter(ANN, lastCode())).status).toBe(200);
  });

  it('still counts for the network address when the email could not be sent', async () => {
    const down = make(() => Promise.reject(new Error('down')));
    for (let i = 0; i < SIGN_IN_LIMITS.addressCodes[0]; i++) expect((await askCode(ANN, { of: down })).status).toBe(500);
    expect(code(await askCode(ANN, { of: down }))).toEqual([429, 'too_many_requests']);
  });
});

describe('signing out', () => {
  it('ends this session, or all of them, and nobody else\'s', async () => {
    const [phone, laptop, tablet, bob] = [await signIn(ANN), await signIn(ANN), await signIn(ANN), await signIn(BOB)], status = async (cookie: string) => (await ask('GET', '/account', { cookie })).status;
    const out = await ask('POST', '/sign-out', { cookie: phone });
    expect([out.status, out.body]).toEqual([200, { signedIn: false }]);
    expect(out.headers.getSetCookie()[0]).toMatch(/^__Secure-capital\.session_token=; Max-Age=0; .*HttpOnly/);
    expect(await Promise.all([phone, laptop, tablet, bob].map(status))).toEqual([401, 200, 200, 200]);
    expect((await ask('POST', '/sign-out', { cookie: phone })).status).toBe(200); // twice is fine
    expect(code(await ask('POST', '/sign-out/everywhere', { cookie: phone }))).toEqual([401, 'not_signed_in']);

    later(2 * DAY); // so that the cookie would be renewed on the way
    const all = await ask('POST', '/sign-out/everywhere', { cookie: laptop });
    expect(all.status).toBe(200);
    expect(all.headers.getSetCookie().every((c) => c.includes('Max-Age=0'))).toBe(true);
    expect(await Promise.all([phone, laptop, tablet, bob].map(status))).toEqual([401, 401, 401, 200]);
  });
});

describe('a session', () => {
  it('is for its own account, whatever the request says', async () => {
    const ann = await signIn(ANN), bob = await signIn(BOB);
    await givesCompany(ANN);
    const annId = await idOf(ANN), body = { name: 'payTaxes', clientId: randomUUID(), accountId: annId, companyId: 'you' };
    for (const headers of [{}, { [DEV_HEADER]: annId }] as Record<string, string>[]) {
      expect(code(await ask('GET', '/me', { cookie: bob, headers }))).toEqual([409, 'no_company']);
      expect(code(await ask('POST', '/orders', { cookie: bob, headers, body }))).toEqual([409, 'no_company']);
      expect((await ask('GET', `/account?id=${annId}`, { cookie: bob, headers })).body.email).toBe(BOB);
    }
    expect(code(await ask('GET', '/me', { headers: { [DEV_HEADER]: annId } }))).toEqual([401, 'not_signed_in']);
    expect((await ask('GET', '/me', { cookie: ann })).status).toBe(200);
    await db.query('delete from game.accounts where id = $1', [annId]);
    expect(code(await ask('GET', '/me', { cookie: ann }))).toEqual([401, 'not_signed_in']);
  });

  it('cannot be used by the pages of another site', async () => {
    const cookie = await signIn(ANN);
    for (const origin of [EVIL, 'null', `${ORIGIN}.evil.example`, null]) {
      for (const path of ['/orders', '/sign-out', '/sign-out/everywhere', '/sign-in', '/sign-in/code']) expect(code(await ask('POST', path, { cookie, origin, body: {} }))).toEqual([403, 'origin_not_allowed']);
    }
    expect(code(await askCode(ANN, { origin: EVIL }))).toEqual([403, 'origin_not_allowed']);
    expect((await ask('GET', '/account', { cookie, origin: EVIL })).headers.get('access-control-allow-origin')).toBeNull();
    expect((await ask('GET', '/account', { cookie })).status).toBe(200);
    expect(sent).toHaveLength(1);
  });
});

describe('email addresses', () => {
  it('are in no answer but one\'s own account, and nowhere in the tables of the game', async () => {
    const ann = await signIn(ANN), bob = await signIn(BOB);
    await givesCompany(ANN);
    await ask('POST', '/orders', { cookie: ann, body: { name: 'renameCompany', args: { name: 'Quiet' }, clientId: randomUUID() } });
    for (const cookie of [ann, bob]) for (const path of ['/me', '/orders', '/clock']) expect((await ask('GET', path, { cookie })).text).not.toMatch(/players\.example|@/);
    for (const { name } of await db.query<{ name: string }>(`select table_name as name from information_schema.tables where table_schema = 'game'`)) {
      expect(JSON.stringify(await db.query(`select t::text from game."${name}" t`)), name).not.toContain('players.example');
    }
  });

  it('are cut short in the development log', async () => {
    const lines: string[] = [];
    await logEmail((l) => lines.push(l))({ to: ANN, subject: 'Hello', text: '123456' });
    expect(lines.join()).toMatch(/a…@players\.example.*Hello\n123456/);
    expect(maskEmail(ANN)).toBe('a…@players.example');
  });
});

describe('the server in production', () => {
  const PROD = { ...ENV, NODE_ENV: 'production' };
  it('starts with real sign-in only', async () => {
    expect(() => signInFrom({ NODE_ENV: 'production', DEV_SIGN_IN: '1' })).toThrow(/No sign-in/);
    expect(() => signInFrom({ ...PROD, DEV_SIGN_IN: '1' }, mailer)).toThrow(/DEV_SIGN_IN/);
    expect(() => signInFrom({ ...PROD, AUTH_SECRET: 'short' }, mailer)).toThrow(/too short/);
    expect(() => signInFrom({ ...PROD, ALLOWED_ORIGIN: '' }, mailer)).toThrow(/ALLOWED_ORIGIN/);
    const { development, connect } = signInFrom(PROD, mailer), of = make(mailer, connect(db, 1)), [{ id }] = await accountsForFounders(db, 1);
    expect(development).toBe(false);
    expect(code(await ask('GET', '/me', { of, headers: { [DEV_HEADER]: id } }))).toEqual([401, 'not_signed_in']);
  });
  it('does not start without a way to send emails', () => {
    expect(() => signInFrom(PROD)).toThrow(/EMAIL_API_KEY/);
    expect(() => signInFrom({ ...PROD, EMAIL_API_KEY: 'k' })).toThrow(/EMAIL_FROM/);
    expect(signInFrom({ ...PROD, EMAIL_API_KEY: 'k', EMAIL_FROM: 'game@example.com' }).development).toBe(false);
  });
  it('listens where it is told, but never with development sign-in', () => {
    expect(readConfig({ ...PROD, DATABASE_URL: 'x', HOST: '0.0.0.0', TRUSTED_PROXIES: '1' })).toMatchObject({ host: '0.0.0.0', trustedProxies: 1 });
    expect(() => readConfig({ ...PROD, DATABASE_URL: 'x', ALLOWED_ORIGIN: 'http://play.example.com' })).toThrow(/https/);
    expect(() => signInFrom({ DEV_SIGN_IN: '1', HOST: '0.0.0.0' })).toThrow(/HOST/);
    expect(signInFrom({ DEV_SIGN_IN: '1', HOST: '127.0.0.1' }).development).toBe(true);
  });
});

describe('where a request comes from', () => {
  it('is believed only from our own proxies', () => {
    expect(clientAddress('192.0.2.1', '1.1.1.1', 0)).toBe('192.0.2.1');
    expect(clientAddress('10.0.0.1', '6.6.6.6, 192.0.2.1', 1)).toBe('192.0.2.1');
    expect(clientAddress('10.0.0.1', '6.6.6.6, 192.0.2.1, 10.0.0.2', 2)).toBe('192.0.2.1');
    expect(clientAddress('10.0.0.1', null, 1)).toBe('10.0.0.1');
    expect(clientAddress('::ffff:192.0.2.1', null, 0)).toBe('192.0.2.1');
    expect(new Set(['2001:db8:1:2::1', '2001:db8:1:2:ffff:1:2:3', '2001:0db8:1:2::'].map((a) => clientAddress(a, null, 0)))).toEqual(new Set(['2001:db8:1:2::/64']));
    expect(clientAddress('::1', null, 0)).toBe('0:0:0:0::/64');
    expect(clientAddress(undefined, 'nonsense', 1)).toBe('unknown');
  });
});

it('the library finds its tables as it wants them', async () => {
  const { toBeCreated, toBeAdded } = await getMigrations(betterAuthOptions(db, SECRET, ORIGIN));
  expect([toBeCreated, toBeAdded]).toEqual([[], []]);
});

/** Many connections at once. Against a real server: TEST_DATABASE_URL=... npx vitest run tests/auth.test.ts. It must be a database for tests. */
describe.skipIf(!process.env.TEST_DATABASE_URL)('on a real Postgres', () => {
  it('a code works once and no try goes uncounted, however many come at once', async () => {
    vi.useRealTimers();
    const pg = openPg(process.env.TEST_DATABASE_URL!, { max: 10 }), email = `${randomUUID()}@players.example`, key = randomUUID();
    try {
      await migrate(pg);
      const of = createApp({ db: pg, worldId: 1, allowedOrigin: ORIGIN, addressOf: () => email, ...signInFrom(ENV, mailer).connect(pg, 1) });
      expect((await askCode(email, { of })).status).toBe(200);
      const all = await Promise.all(Array.from({ length: 10 }, () => enter(email, lastCode(), { of }))), won = all.filter((r) => r.status === 200);
      expect(won).toHaveLength(1);
      expect((await ask('GET', '/account', { of, cookie: cookieOf(won[0]) })).body.email).toBe(email);
      const tries = await Promise.all(Array.from({ length: 40 }, () => countAttempt(pg, key, 7, MINUTE, new Date())));
      expect(tries.filter((seconds) => seconds === 0)).toHaveLength(7);
    } finally {
      await pg.query('delete from game.accounts where id in (select id from auth."user" where email = $1)', [email]);
      await pg.query('delete from auth."user" where email = $1', [email]);
      await pg.query('delete from auth.attempts where key = $1', [key]);
      await pg.close();
    }
  });
});
