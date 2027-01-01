/** Coming into the shared world, beginning again, and staying away: over HTTP and across weeks. `Date` is moved by the tests, as the sign-in library reads it. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountsForFounders } from '../src/db/accounts.ts';
import { pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld, loadWorld, saveWorld } from '../src/db/worldRows.ts';
import { K } from '../src/data/constants.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { createApp } from '../src/server/http/app.ts';
import type { AppOptions } from '../src/server/http/app.ts';
import { DEV_HEADER, signInFrom } from '../src/server/http/auth.ts';
import { AWAY_TICKS } from '../src/server/tick/absence.ts';
import { runTick } from '../src/server/tick/run.ts';
import type { TickOptions, TickRun } from '../src/server/tick/run.ts';

const ORIGIN = 'https://play.example.com', T0 = Date.parse('2030-01-01T06:00:00Z'), CUTOFF = T0 - 30_000;
let lite: PGlite, db: Db, dir: string, app: ReturnType<typeof createApp>, mail: string, faults: unknown[];
const now = (): Date => new Date();
const LIMITS = { read: 1e6, order: 1e6, trade: 1e6, join: 1e6, signedOut: 1e6 };
const make = (rest: Partial<AppOptions> = {}) => createApp({ db, worldId: 1, allowedOrigin: ORIGIN, now, limits: LIMITS, log: (_, e) => { faults.push(e); }, ...signInFrom({ DEV_SIGN_IN: '1' }).connect(db, 1), ...rest });
type Answer = { status: number; headers: Headers; body: any };
async function ask(method: string, path: string, { as, body, cookie, of = app }: { as?: string; body?: unknown; cookie?: string; of?: typeof app } = {}): Promise<Answer> {
  const r = await of.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { origin: ORIGIN, ...(as ? { [DEV_HEADER]: as } : {}), ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) } });
  const text = await r.text();
  return { status: r.status, headers: r.headers, body: text ? JSON.parse(text) : null };
}
const code = (a: Answer): [number, string] => [a.status, a.body?.error?.code];
const newcomer = async (): Promise<string> => (await db.query<{ id: string }>('insert into game.accounts default values returning id'))[0].id;
const enter = (as: string, name: unknown, of = app): Promise<Answer> => ask('POST', '/join', { as, body: { name }, of });
const order = (who: { as?: string; cookie?: string; of?: typeof app }, name: string, args: unknown = {}): Promise<Answer> => ask('POST', '/orders', { ...who, body: { name, args, clientId: randomUUID() } });
const world = async (): Promise<GameState> => (await loadWorld(db, 1)).state;
const company = async (id: string): Promise<GameState> => E.companyById(await world(), id)!;
const row = async (id: string): Promise<Record<string, any>> => (await db.query<Record<string, any>>('select * from game.accounts where id = $1', [id]))[0];
const run = (rest: Partial<TickOptions> = {}): Promise<TickRun> => runTick(db, now, { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: async (t) => { vi.setSystemTime(Math.max(Date.now(), +t)); }, ...rest });
async function tick(): Promise<Extract<TickRun, { status: 'published' }>> {
  const [due] = await db.query<{ at: Date }>("select cutoff_at as at from game.ticks where status <> 'published' order by number limit 1");
  vi.setSystemTime(Math.max(Date.now(), +due.at));
  const r = await run();
  if (r.status !== 'published') throw new Error(JSON.stringify(r));
  E.assertSound(await world());
  return r;
}
const counts = async (): Promise<unknown> => db.query('select (select count(*) from game.companies) as companies, (select count(*) from game.founders) as founders, (select version from game.worlds) as version');

beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); dir = mkdtempSync(join(tmpdir(), 'join-')); });
afterAll(async () => { await lite.close(); rmSync(dir, { recursive: true }); });
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: CUTOFF - 5 * 60_000 });
  await lite.exec('drop schema if exists game cascade; drop schema if exists auth cascade; drop table if exists schema_migrations');
  await migrate(db);
  await createWorld(db, 1, E.newGame(1));
  await openFirstTick(db, 1, { cutoffAt: new Date(CUTOFF), resolvesAt: new Date(T0) });
  [faults, mail] = [[], ''];
  app = make();
});
afterEach(() => { vi.useRealTimers(); });

describe('joining', () => {
  it('founds a company at once, which takes part in the coming week', async () => {
    const as = await newcomer();
    expect(code(await ask('GET', '/me', { as }))).toEqual([409, 'no_company']);
    const r = await enter(as, '  Ann & Co ');
    expect([r.status, r.body]).toEqual([200, { companyId: expect.any(String), name: 'Ann & Co', week: 1 }]);
    const c = await company(r.body.companyId), account = await row(as);
    expect(c.founder!.welcomeUntil).toBe(K.welcomeTicks);
    expect(c.personal.cash).toBe(K.startingPersonalCash - K.startingInjection);
    expect(account).toMatchObject({ world_id: 1, founder_id: c.founder!.id, welcome_until: K.welcomeTicks, joined_at: now(), last_seen_at: now(), last_seen_tick: 0, away: false, wipe_count: 0 });
    E.assertSound(await world());
    const { view } = (await ask('GET', '/me', { as })).body;
    expect(view.me.company).toMatchObject({ id: c.id, name: 'Ann & Co', frozen: null });
    expect(view.me.quickStart).toEqual({ welcomeLeft: K.welcomeTicks, finishNow: expect.objectContaining({ left: K.welcomeTicks, items: [] }), sourceNow: { available: true, wait: 0, free: true } });
    await tick();
    expect((await ask('GET', '/me', { as })).body.view.me.quickStart.welcomeLeft).toBe(K.welcomeTicks - 1);
    expect(faults).toEqual([]);
  });

  it('gives one company to an account, also when it asks twice at once', async () => {
    const as = await newcomer(), two = await Promise.all([enter(as, 'One'), enter(as, 'Two')]);
    expect(two.map((a) => a.status).sort()).toEqual([200, 409]);
    expect(code(two.find((a) => a.status === 409)!)).toEqual([409, 'already_playing']);
    expect(code(await enter(as, 'Three'))).toEqual([409, 'already_playing']);
    expect(E.humansOf(await world())).toHaveLength(2);
  });

  it('refuses a name that is taken or none, and leaves the world alone', async () => {
    const [a, b] = [await newcomer(), await newcomer()];
    await enter(a, 'Ann & Co');
    const before = await counts();
    for (const name of ['Ann & Co', ' ann & co', E.nameOf(await world())]) expect(code(await enter(b, name)), name).toEqual([409, 'name_taken']);
    for (const name of ['', '   ', 5, null, {}, ['x'], 'x'.repeat(500)]) expect(code(await enter(b, name)), String(name)).toEqual([400, 'bad_name']);
    expect(code(await ask('POST', '/join', { as: b, body: [] }))[0]).toBe(400);
    expect(await counts()).toEqual(before);
    expect((await enter(b, 'Bob')).status).toBe(200);
  });

  it('lets two people have a name only once when both ask at the same time', async () => {
    const two = [await newcomer(), await newcomer()], r = await Promise.all(two.map((as) => enter(as, 'Same')));
    expect(r.map((a) => a.status).sort()).toEqual([200, 409]);
    expect(code(r.find((a) => a.status === 409)!)).toEqual([409, 'name_taken']);
  });

  it('waits from the cutoff until the week is published, and while one is held', async () => {
    const as = await newcomer(), before = await counts();
    vi.setSystemTime(CUTOFF);
    const no = await enter(as, 'Late');
    expect(code(no)).toEqual([409, 'joining_paused']);
    expect(no.body.error.reopensAt).toBe(new Date(T0).toISOString());
    for (const status of ['closed', 'held']) {
      await db.query('update game.ticks set status = $1', [status]);
      expect(code(await enter(as, 'Late'))).toEqual([409, 'joining_paused']);
    }
    expect(await counts()).toEqual(before);
    await db.query("update game.ticks set status = 'open'");
    await tick();
    expect((await enter(as, 'Late')).body.week).toBe(2);
    expect((await row(as)).welcome_until).toBe(1 + K.welcomeTicks);
  });

  it('is for who has signed in, and only so often', async () => {
    expect(code(await ask('POST', '/join', { body: { name: 'X' } }))).toEqual([401, 'not_signed_in']);
    expect(code(await ask('POST', '/dev/claim', { as: await newcomer(), of: make({ development: false }) }))).toEqual([404, 'not_found']);
    const of = make({ limits: { ...LIMITS, join: 2 } }), as = await newcomer();
    for (let i = 0; i < 2; i++) expect(code(await enter(as, '', of))).toEqual([400, 'bad_name']);
    expect(code(await enter(as, 'Fine', of))).toEqual([429, 'too_many_requests']);
  });
});

/** Signs in as a browser does, by a code from an email. */
async function byEmail(email: string): Promise<{ cookie: string; of: typeof app }> {
  const of = make({ ...signInFrom({ AUTH_SECRET: 'only-for-tests-0123456789-abcdefghijk', ALLOWED_ORIGIN: ORIGIN }, async (m) => { mail = m.text; }).connect(db, 1) });
  expect((await ask('POST', '/sign-in/code', { body: { email }, of })).status).toBe(200);
  const r = await ask('POST', '/sign-in', { body: { email, code: /\b\d{6}\b/.exec(mail)![0] }, of });
  expect(r.status).toBe(200);
  return { cookie: r.headers.getSetCookie()[0].split(';')[0], of };
}

describe('a complete wipe', () => {
  it('gives the same account and session a new company when the week is published', async () => {
    const who = await byEmail('ann@players.example');
    const old = (await ask('POST', '/join', { ...who, body: { name: 'Ann & Co' } })).body.companyId as string;
    const [{ id }] = await db.query<{ id: string }>('select id from game.accounts where founder_id is not null'), founder = (await row(id)).founder_id;
    await db.query(`update game.accounts set boost_used = '{"finishNow": 1}' where id = $1`, [id]);
    for (let i = 0; i < 3; i++) await tick();
    expect((await order(who, 'wipeAccount', { confirmName: 'Ann & Co' })).status).toBe(200);
    expect((await row(id)).founder_id).toBe(founder); // it waits for the week
    expect((await tick()).rejected).toEqual([]);

    const account = await row(id), me = await ask('GET', '/me', who), c = await company(me.body.view.me.company.id);
    expect(me.status).toBe(200);
    expect(c.id).not.toBe(old);
    expect(await company(old)).toBeUndefined();
    expect(c.founder).toMatchObject({ id: account.founder_id, replaces: founder, welcomeUntil: 3 + K.welcomeTicks });
    expect(account).toMatchObject({ wipe_count: 1, last_wipe_tick: 3, last_wipe_at: expect.any(Date), welcome_until: 3 + K.welcomeTicks, boost_used: {} });
    expect(me.body.view.me.quickStart.welcomeLeft).toBe(K.welcomeTicks - 1);
    expect((await order(who, 'renameCompany', { name: 'Ann Again' })).status).toBe(200);
    expect((await tick()).rejected).toEqual([]);
    expect((await ask('GET', '/me', who)).body.view.me.company).toMatchObject({ id: c.id, name: 'Ann Again' });
    expect(code(await ask('POST', '/join', { ...who, body: { name: 'Another' } }))).toEqual([409, 'already_playing']);
  });

  it('is limited by the accounts, whatever the world remembers', async () => {
    const as = await newcomer(), { companyId } = (await enter(as, 'Ann & Co')).body;
    const wipe = async (name: string) => { expect((await order({ as }, 'wipeAccount', { confirmName: name })).status).toBe(200); return (await tick()).rejected; };
    // The world says it was wiped just now; the account never was.
    const { state, saved } = await loadWorld(db, 1);
    E.companyById(state, companyId)!.account = { wipes: 9, lastWipeTick: 0 };
    await saveWorld(db, state, saved);
    expect(await wipe('Ann & Co')).toEqual([]);
    const name = async (): Promise<string> => (await ask('GET', '/me', { as })).body.view.me.company.name;
    expect((await row(as)).wipe_count).toBe(1);

    expect(await wipe(await name())).toEqual([{ seq: expect.any(Number), reason: expect.stringMatching(/once in/) }]);
    await db.query('update game.accounts set last_wipe_tick = $2 where id = $1', [as, 2 - K.wipeEveryTicks + 1]);
    expect(await wipe(await name())).toHaveLength(1); // one week short
    await db.query('update game.accounts set last_wipe_tick = $2 where id = $1', [as, 3 - K.wipeEveryTicks]);
    expect(await wipe(await name())).toEqual([]);
    expect(await row(as)).toMatchObject({ wipe_count: 2, last_wipe_tick: 3 });
  });
});

describe('staying away', () => {
  const left = (as: string, weeks: number, at: number) => db.query('update game.accounts set last_seen_tick = $2 where id = $1', [as, at - weeks]);
  const state = async (as: string): Promise<any> => (await ask('GET', '/me', { as })).body.view.me.company.frozen;

  it('freezes the company after forty weeks, and wakes it the week after its player is back', async () => {
    const as = await newcomer(), { companyId } = (await enter(as, 'Ann & Co')).body;
    await left(as, AWAY_TICKS, 0);
    expect((await tick()).absent).toEqual({ frozen: [], woken: [], away: [] });
    const r = await tick(), books = (await company(companyId)).ledger;
    expect(r.absent.frozen).toEqual([companyId]);
    expect((await company(companyId)).frozen).toBe(true);
    expect((await tick()).absent).toEqual({ frozen: [], woken: [], away: [] }); // once is enough
    expect((await company(companyId)).ledger).toEqual(books);

    expect(await state(as)).toEqual({ wakesInWeek: 4 });
    expect((await ask('GET', '/me', { as })).body.view.me.quickStart.sourceNow.available).toBe(false);
    expect(await state(as)).toEqual({ wakesInWeek: 4 }); // still, until the week is over
    expect((await order({ as }, 'renameCompany', { name: 'Back Again' })).status).toBe(200);
    expect(await tick()).toMatchObject({ rejected: [], absent: { woken: [companyId] } });
    expect(await state(as)).toBeNull();
    expect(E.nameOf(await company(companyId))).toBe('Back Again');
    // Nobody reads about the system's orders among their own.
    expect((await ask('GET', '/orders', { as })).body.orders.map((o: { name: string }) => o.name)).toEqual(['renameCompany']);
  });

  it('leaves a company that others depend on running, and says so', async () => {
    const as = await newcomer(), { companyId } = (await enter(as, 'Ann & Co')).body;
    await tick();
    const { state: s, saved } = await loadWorld(db, 1), c = E.companyById(s, companyId)!;
    E.post(c.ledger, { cash: 1_000_00, revolver: -1_000_00 }, c.cf, 'financing');
    E.assertSound(s);
    await saveWorld(db, s, saved);
    await left(as, AWAY_TICKS + 1, 1);
    expect((await tick()).absent).toEqual({ frozen: [], woken: [], away: [{ companyId, reason: 'It has debts' }] });
    expect((await row(as)).away).toBe(true);
    await ask('GET', '/me', { as });
    expect(await row(as)).toMatchObject({ away: false, last_seen_tick: 2 });
  });

  it('counts from the first week it can, for an account nobody has written down', async () => {
    const [{ id }] = await accountsForFounders(db, 1);
    expect((await row(id)).last_seen_tick).toBeNull();
    expect((await tick()).absent.frozen).toEqual([]);
    expect((await row(id)).last_seen_tick).toBe(0);
  });

  it('is looked at again when a week could not be resolved', async () => {
    const as = await newcomer(), { companyId } = (await enter(as, 'Ann & Co')).body;
    await left(as, AWAY_TICKS + 1, 0);
    const broken = await loadWorld(db, 1), cash = broken.state.personal.cash;
    broken.state.personal.cash += 0.5;
    await saveWorld(db, broken.state, broken.saved);
    expect((await run()).status).toBe('held');
    expect(await db.query("select 1 from game.orders where source = 'system'")).toEqual([]);
    await ask('GET', '/me', { as }); // back before the next try
    const again = await loadWorld(db, 1);
    again.state.personal.cash = cash;
    await saveWorld(db, again.state, again.saved);
    vi.setSystemTime(Date.now() + 6 * 3600_000);
    expect((await tick()).absent.frozen).toEqual([]);
    expect((await company(companyId)).frozen).toBeUndefined();
  });

  it('is nothing a player can order', async () => {
    const as = await newcomer(), { companyId } = (await enter(as, 'Ann & Co')).body;
    for (const name of ['freezeCompany', 'wakeCompany']) {
      expect(code(await order({ as }, name, { companyId }))).toEqual([400, 'unknown_order']);
      expect(code(await ask('POST', '/preview', { as, body: { preview: name, args: {} } }))).toEqual([400, 'unknown_preview']);
    }
  });
});

describe('a frozen company, in the engine', () => {
  /** Two companies in one world: a working factory with money, and a joiner. */
  const running = (): GameState => {
    const s = E.newGame(1, { personalCash: 60_000_000_00, injection: 20_000_000_00 });
    expect(E.build(s, 'F1', 0)).toBeNull();
    E.joinWorld(s, { name: 'Neighbour' });
    E.advance(s, 30);
    return s;
  };

  it('stands still with balanced books, through the end of a year, while the world goes on', () => {
    const s = running();
    expect(E.freezeCompany(s, E.keyOf(s))).toBeNull();
    const before = E.cloneWorld(s), others = s.rivals!.map((c) => c.ledger.cash);
    for (let i = 0; i < 60; i++) { E.advanceTick(s); E.assertSound(s); }
    expect(s.tick).toBe(90);
    for (const k of ['cash', 'inventory', 'revenue', 'revolver', 'ppe'] as const) if (k in before.ledger) expect(s.ledger[k as keyof typeof s.ledger], k).toBe(before.ledger[k as keyof typeof s.ledger]);
    expect(s.facilities).toEqual(before.facilities);
    expect(s.rivals!.map((c) => c.ledger.cash)).not.toEqual(others);
    expect(E.wakeCompany(s, E.keyOf(s))).toBeNull();
    for (let i = 0; i < 12; i++) { E.advanceTick(s); E.assertSound(s); }
    expect(s.ledger).not.toEqual(before.ledger);
  });

  it('is saved and read back as it is', () => {
    const s = running();
    E.freezeCompany(s, E.keyOf(s));
    const back = JSON.parse(JSON.stringify(E.packState(s))) as GameState;
    E.linkRealm(back);
    E.advance(s, 5); E.advance(back, 5);
    expect(JSON.stringify(E.packState(back))).toBe(JSON.stringify(E.packState(s)));
  });

  it('is refused for computer players, twice, with debts, and with others in it', () => {
    const s = running(), id = E.keyOf(s);
    expect(E.freezeCompany(s, E.keyOf(s.rivals!.find((c) => c.ai)!))).toMatch(/player/);
    expect(E.wakeCompany(s, id)).toMatch(/not frozen/);
    E.post(s.ledger, { cash: 1_00, revolver: -1_00 }, s.cf, 'financing');
    expect(E.freezeCompany(s, id)).toMatch(/debts/);
    E.post(s.ledger, { cash: -1_00, revolver: 1_00 }, s.cf, 'financing');
    expect(E.freezeCompany(s, id)).toBeNull();
    expect(E.freezeCompany(s, id)).toMatch(/already/);
  });
});
