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
import { inTurn } from '../src/server/tick/resolve.ts';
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
    expect(view.me.company).toMatchObject({ id: c.id, name: 'Ann & Co', frozen: false, rejoining: null });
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
  const me = async (as: string): Promise<any> => (await ask('GET', '/me', { as })).body.view.me;
  const state = async (as: string): Promise<unknown[]> => { const { frozen, rejoining } = (await me(as)).company; return [frozen, rejoining]; };
  const rejoin = async (as: string): Promise<unknown> => { const r = await ask('POST', '/rejoin', { as }); expect(r.status).toBe(200); return r.body; };
  /** Ann's company, frozen in week 1. */
  const frozen = async (change: (c: GameState) => void = () => {}): Promise<{ as: string; companyId: string }> => {
    const as = await newcomer(), { companyId } = (await enter(as, 'Ann & Co')).body, { state: s, saved } = await loadWorld(db, 1);
    change(E.companyById(s, companyId)!);
    E.assertSound(s);
    await saveWorld(db, s, saved);
    await left(as, AWAY_TICKS + 1, 0);
    expect((await tick()).absent).toEqual({ frozen: [companyId], woken: [] });
    return { as, companyId };
  };
  const time = (week: number): string => new Date(T0 + (week - 1) * 6 * 3600_000).toISOString();

  it('freezes the company after forty weeks, and keeps it so however often its player looks', async () => {
    const as = await newcomer(), { companyId } = (await enter(as, 'Ann & Co')).body;
    await left(as, AWAY_TICKS, 0);
    expect((await tick()).absent).toEqual({ frozen: [], woken: [] });
    const r = await tick(), books = (await company(companyId)).ledger, { last_seen_tick, last_seen_at } = await row(as);
    expect(r.absent).toEqual({ frozen: [companyId], woken: [] });
    for (let i = 0; i < 2; i++) {
      // Signing in again, looking, asking what something would do, and trying to play.
      expect(await state(as)).toEqual([true, null]);
      for (const path of ['/clock', '/orders', '/account', '/catalog']) expect((await ask('GET', path, { as })).status, path).toBe(200);
      expect((await ask('POST', '/preview', { as, body: { preview: 'bondIssue', args: { face: 100_000_00, years: 5, coupon: 0.07, mode: 'all' } } })).status).toBeLessThan(500);
      expect((await ask('POST', '/preview', { as, body: { order: 'renameCompany', args: { name: 'Back Again' } } })).status).toBe(200);
      for (const [name, args] of [['renameCompany', { name: 'Back Again' }], ['sourceNow', {}], ['buyShares', { key: 'c2', n: 1000 }], ['wipeAccount', { confirmName: 'Ann & Co' }]] as const) expect(code(await order({ as }, name, args)), name).toEqual([409, 'frozen']);
      expect(await row(as)).toMatchObject({ last_seen_tick, last_seen_at });
      expect((await tick()).absent).toEqual({ frozen: [], woken: [] });
      expect((await company(companyId)).ledger).toEqual(books);
    }
  });

  it('ends with the week after the player rejoins, and then counts again', async () => {
    const { as, companyId } = await frozen();
    expect(code(await ask('POST', '/rejoin'))).toEqual([401, 'not_signed_in']);
    expect((await app.request('/rejoin', { method: 'POST', headers: { origin: 'https://elsewhere.example', [DEV_HEADER]: as } })).status).toBe(403);
    const answer = { rejoining: true, resumesAt: time(2) };
    expect(await Promise.all([rejoin(as), rejoin(as), rejoin(as)])).toEqual([answer, answer, answer]);
    expect(await db.query("select for_tick from game.orders where type = 'wakeCompany'")).toEqual([{ for_tick: 2 }]);
    expect(await state(as)).toEqual([true, { resumesAt: time(2) }]);
    expect((await me(as)).company).toMatchObject({ frozenSinceWeek: 1, resumesInWeek: 2 });
    // What is ordered now comes after the company has gone on, and what would happen at once has to wait.
    const sent = await order({ as }, 'renameCompany', { name: 'Back Again' });
    expect([sent.status, sent.body.order.week, sent.body.wouldRefuse]).toEqual([200, 2, null]);
    expect(code(await order({ as }, 'sourceNow'))).toEqual([409, 'frozen']);
    const r = await tick();
    expect([r.rejected, r.absent, r.applied.length]).toEqual([[], { frozen: [], woken: [companyId] }, 2]);
    expect(await state(as)).toEqual([false, null]);
    expect(E.nameOf(await company(companyId))).toBe('Back Again');
    expect((await me(as)).company).toMatchObject({ resumesInWeek: 2 }); // told for the first week back
    expect(await rejoin(as)).toEqual({ rejoining: false });
    expect((await ask('GET', '/orders', { as })).body.orders.map((o: { name: string }) => o.name)).toEqual(['renameCompany']);
    // Forty weeks from the return.
    expect((await row(as)).last_seen_tick).toBe(2);
    await left(as, AWAY_TICKS, 2);
    expect((await tick()).absent.frozen).toEqual([]);
    expect((await tick()).absent.frozen).toEqual([companyId]);
  });

  it('counts from the return when the player is not seen again after it', async () => {
    const { as } = await frozen();
    await rejoin(as);
    await tick();
    expect((await row(as)).last_seen_tick).toBe(1); // the tick the week they came back with began at
    expect((await tick()).absent.frozen).toEqual([]);
  });

  it('can end at any moment: between the cutoff and the week, and while a week is held', async () => {
    const { as, companyId } = await frozen();
    vi.setSystemTime(Date.parse(time(2)) - 5_000);
    expect(await rejoin(as)).toEqual({ rejoining: true, resumesAt: null }); // week 3 has no time yet
    expect((await order({ as }, 'renameCompany', { name: 'Back Again' })).body.order.week).toBe(3);
    expect((await tick()).absent.woken).toEqual([]);
    expect(await state(as)).toEqual([true, { resumesAt: time(3) }]);
    const broken = await loadWorld(db, 1), cash = broken.state.personal.cash;
    broken.state.personal.cash += 0.5;
    await saveWorld(db, broken.state, broken.saved);
    vi.setSystemTime(Date.parse(time(3)) - 30_000);
    expect((await run()).status).toBe('held');
    expect(await rejoin(as)).toEqual({ rejoining: true, resumesAt: null });
    const again = await loadWorld(db, 1);
    again.state.personal.cash = cash;
    await saveWorld(db, again.state, again.saved);
    expect(await tick()).toMatchObject({ rejected: [], absent: { woken: [companyId] } });
    expect(E.nameOf(await company(companyId))).toBe('Back Again');
  });

  it('leaves out an order that reaches a company after it was frozen', async () => {
    const as = await newcomer(), { companyId } = (await enter(as, 'Ann & Co')).body;
    await left(as, AWAY_TICKS + 1, 0);
    vi.setSystemTime(CUTOFF + 1_000); // for week 2, while week 1 is about to freeze it
    expect((await order({ as }, 'renameCompany', { name: 'Too Late' })).body.order.week).toBe(2);
    await left(as, AWAY_TICKS + 1, 0);
    expect((await tick()).absent.frozen).toEqual([companyId]);
    expect((await tick()).rejected).toEqual([{ seq: expect.any(Number), reason: expect.stringMatching(/Rejoin/) }]);
    expect(E.nameOf(await company(companyId))).toBe('Ann & Co');
  });

  it('puts one loan of the government in the place of all debts, and tells the player and the report', async () => {
    const { as, companyId } = await frozen((c) => { E.post(c.ledger, { cash: 1_000_00, revolver: -1_000_00 }, c.cf, 'financing'); });
    const c = await company(companyId);
    expect([c.ledger.revolver, c.ledger.absenceLoan]).toEqual([0, -1_000_00]);
    const mine = (await me(as)).company;
    expect(mine).toMatchObject({ debtsReplaced: { total: 1_000_00, items: [{ kind: 'creditLine', amount: 1_000_00 }] }, govLoan: { balance: 1_000_00, firstPaymentWeek: 6 } });
    await rejoin(as);
    const r = await tick();
    expect(r.advances).toEqual([]);
    expect((await company(companyId)).ledger.absenceLoan).toBeLessThan(-1_000_00); // interest again
    const paid = await order({ as }, 'repayAbsenceLoan', { amount: 400_00 });
    expect([paid.status, paid.body.wouldRefuse]).toEqual([200, null]);
    expect((await tick()).rejected).toEqual([]);
  });

  it('is carried out in the order of the realm, whoever pressed first', () => {
    const o = (seq: number, companyId: string, source: 'system' | 'player') => ({ seq, companyId, source }) as Parameters<typeof inTurn>[0][number];
    const turns = (list: ReturnType<typeof o>[]): string[] => inTurn(list, ['c1', 'c5', 'c9'], 4).map((x) => `${x.source} ${x.companyId}`);
    expect(turns([o(1, 'c9', 'system'), o(2, 'c1', 'system'), o(3, 'c9', 'player'), o(4, 'c5', 'system')])).toEqual(['system c1', 'system c5', 'system c9', 'player c9']);
    expect(turns([o(1, 'c5', 'system'), o(2, 'c9', 'system'), o(3, 'c9', 'player'), o(4, 'c1', 'system')])).toEqual(['system c1', 'system c5', 'system c9', 'player c9']);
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
    for (const k of ['cash', 'inventory', 'ppe', 'accumDep', 'land', 'revolver', 'overdraft', 'paidIn'] as const) expect(s.ledger[k], k).toBe(before.ledger[k]);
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

  it('is refused for computer players, and twice', () => {
    const s = running(), id = E.keyOf(s);
    expect(E.freezeCompany(s, E.keyOf(s.rivals!.find((c) => c.ai)!))).toMatch(/player/);
    expect(E.wakeCompany(s, id)).toMatch(/not frozen/);
    expect(E.freezeCompany(s, id)).toBeNull();
    expect(E.freezeCompany(s, id)).toMatch(/already/);
  });
});
