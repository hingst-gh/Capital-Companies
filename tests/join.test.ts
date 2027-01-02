/** Coming into the shared world, beginning again, and staying away: over HTTP and across weeks. `Date` is moved by the tests, as the sign-in library reads it. */
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountsForFounders } from '../src/db/accounts.ts';
import { openPg, pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld, loadWorld, saveWorld } from '../src/db/worldRows.ts';
import { K } from '../src/data/constants.ts';
import * as E from '../src/engine/index.ts';
import { humanNameRefusal } from '../src/engine/realm.ts';
import type { GameState } from '../src/engine/index.ts';
import { createClient } from '../src/live/client.ts';
import { startFacts } from '../src/live/door/join.ts';
import { createStore } from '../src/live/store.ts';
import { createApp } from '../src/server/http/app.ts';
import type { AppOptions } from '../src/server/http/app.ts';
import { DEV_HEADER, signInFrom } from '../src/server/http/auth.ts';
import { joinAccount, nameKey } from '../src/server/join.ts';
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
const lifeOn = async (who: { as?: string; cookie?: string; of?: typeof app }): Promise<string> => (await ask('GET', '/me', who)).body.view.me.company.life;
const order = async (who: { as?: string; cookie?: string; of?: typeof app }, name: string, args: object = {}): Promise<Answer> => ask('POST', '/orders', { ...who, body: { name, args: name === 'wipeAccount' ? { life: await lifeOn(who), ...args } : args, clientId: randomUUID() } });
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

  it('is for who has signed in, and only so often', async () => {
    expect(code(await ask('POST', '/join', { body: { name: 'X' } }))).toEqual([401, 'not_signed_in']);
    expect(code(await ask('POST', '/dev/claim', { as: await newcomer(), of: make({ development: false }) }))).toEqual([404, 'not_found']);
    const of = make({ limits: { ...LIMITS, join: 2 } }), as = await newcomer();
    for (let i = 0; i < 2; i++) expect(code(await enter(as, '', of))).toEqual([400, 'bad_name']);
    expect(code(await enter(as, 'Fine', of))).toEqual([429, 'too_many_requests']);
  });
});

const queue = async (): Promise<string[]> => (await db.query<{ name: string }>('select join_name as name from game.accounts where join_name is not null order by join_asked_at, id')).map((r) => r.name);
const names = async (): Promise<string[]> => E.humansOf(await world()).map((c) => E.nameOf(c));
const OPENS = new Date(T0).toISOString();

describe('what /info promises a newcomer', () => {
  it('is the money they start with', async () => {
    const { start } = (await ask('GET', '/info')).body, as = await newcomer();
    const c = await company((await enter(as, 'Ann & Co')).body.companyId);
    expect(start).toEqual({ ownCash: c.personal.cash + c.ledger.cash, forCourses: c.personal.cash });
    expect(start).toEqual({ ownCash: 700_000_00, forCourses: 60_000_00 });
  });

  it('is the time after which their company is frozen', async () => {
    const { freezeAfterDays } = (await ask('GET', '/info')).body, as = await newcomer(), { companyId } = (await enter(as, 'Ann & Co')).body;
    expect(freezeAfterDays).toBe(10);
    await db.query('update game.accounts set last_seen_tick = $2 where id = $1', [as, -freezeAfterDays * 4]); // four weeks a day
    expect((await tick()).absent.frozen).toEqual([]);
    expect((await tick()).absent.frozen).toEqual([companyId]);
  });
});

describe('joining while the week is resolved', () => {
  it('takes the request, keeps the name, and opens the company with the new week', async () => {
    const as = await newcomer(), before = await counts();
    vi.setSystemTime(CUTOFF);
    const r = await enter(as, ' Late & Co ');
    expect([r.status, r.body]).toEqual([200, { waiting: true, name: 'Late & Co', opensAt: OPENS }]);
    expect(await counts()).toEqual(before);
    expect(await row(as)).toMatchObject({ founder_id: null, joined_at: null, welcome_until: null, join_name: 'Late & Co', join_asked_at: now() });
    const me = await ask('GET', '/me', { as });
    expect([me.status, me.body]).toEqual([200, { joining: { name: 'Late & Co', opensAt: OPENS } }]);
    expect(code(await order({ as }, 'payTaxes'))).toEqual([409, 'no_company']);
    expect((await ask('GET', '/me', { as: await newcomer() })).body).toEqual({ error: { code: 'no_company', message: expect.any(String) } });

    const run = await tick(), account = await row(as), c = await company(run.joined[0]);
    expect(run).toMatchObject({ joined: [expect.any(String)], notes: [] });
    expect(c.founder).toMatchObject({ id: account.founder_id, welcomeUntil: 1 + K.welcomeTicks });
    expect(account).toMatchObject({ world_id: 1, joined_at: new Date(T0), welcome_until: 1 + K.welcomeTicks, last_seen_tick: 1, last_seen_at: new Date(CUTOFF), join_name: null, join_asked_at: null });
    const { body } = await ask('GET', '/me', { as });
    expect(Object.keys(body).sort()).toEqual(['refused', 'view']);
    expect(body.view.me.company).toMatchObject({ id: c.id, name: 'Late & Co' });
    expect(body.view.me.quickStart.welcomeLeft).toBe(K.welcomeTicks);
    expect(code(await enter(as, 'Another'))).toEqual([409, 'already_playing']);
    expect((await tick()).joined).toEqual([]);
    expect(faults).toEqual([]);
  });

  it('gives the same world as joining right after the week', async () => {
    const as = await newcomer();
    vi.setSystemTime(CUTOFF);
    await enter(as, 'Ann & Co');
    await tick();
    const twin = E.newGame(1);
    E.advanceTick(twin);
    E.companyById(twin, (E.joinWorld(twin, { name: 'Ann & Co' }) as { companyId: string }).companyId)!.founder!.welcomeUntil = 1 + K.welcomeTicks;
    expect(JSON.stringify(E.packState(await world()))).toBe(JSON.stringify(E.packState(twin)));
  });

  it('answers the same when asked again, and keeps the first name', async () => {
    const as = await newcomer();
    vi.setSystemTime(CUTOFF);
    const all = await Promise.all([enter(as, 'First'), enter(as, 'First'), enter(as, 'Second')]);
    for (const r of [...all, await enter(as, 'Third')]) expect([r.status, r.body]).toEqual([200, { waiting: true, name: 'First', opensAt: OPENS }]);
    expect(await queue()).toEqual(['First']);
    expect(code(await enter(as, ''))).toEqual([400, 'bad_name']);
    await tick();
    expect((await names()).slice(1)).toEqual(['First']);
  });

  it('keeps the name from every other join and rename', async () => {
    const [old, a, b, c] = [await newcomer(), await newcomer(), await newcomer(), await newcomer()];
    await enter(old, 'Old Hand');
    expect((await order({ as: old }, 'renameCompany', { name: 'New Hand' })).status).toBe(200);
    vi.setSystemTime(CUTOFF);
    const two = await Promise.all([enter(a, 'Same Name'), enter(b, ' same name')]);
    expect(two[0].body).toMatchObject({ waiting: true, name: 'Same Name' });
    expect(code(two[1])).toEqual([409, 'name_taken']);
    for (const name of ['Old Hand', 'new hand', E.nameOf(await world())]) expect(code(await enter(b, name)), name).toEqual([409, 'name_taken']);
    expect(code(await order({ as: old }, 'renameCompany', { name: 'SAME NAME' }))).toEqual([409, 'name_taken']);
    vi.setSystemTime(CUTOFF + 1000);
    expect((await enter(c, 'Third')).body.waiting).toBe(true);
    await tick();
    expect((await names()).slice(1)).toEqual(['New Hand', 'Same Name', 'Third']);
    expect((await enter(b, 'Old Hand')).body).toMatchObject({ name: 'Old Hand', week: 2 }); // given up by now
  });

  it('opens them by the time they asked, then by account', async () => {
    const ids = [await newcomer(), await newcomer(), await newcomer()].sort();
    vi.setSystemTime(CUTOFF + 1000);
    await enter(ids[2], 'Ccc'); await enter(ids[0], 'Aaa');
    vi.setSystemTime(CUTOFF);
    await enter(ids[1], 'Bbb');
    await tick();
    expect((await names()).slice(1)).toEqual(['Bbb', 'Aaa', 'Ccc']);
  });

  it('founds exactly one company when the job dies before publishing and runs again', async () => {
    const as = await newcomer(), before = await counts();
    vi.setSystemTime(CUTOFF);
    await enter(as, 'Late');
    let founded = 0;
    const dying: Db = { ...db, tx: (work) => db.tx((q) => work({ query: async (sql, params) => {
      if (sql.includes("status = 'published', engine_ms")) { founded = (await q.query("select 1 from game.companies where name = 'Late'")).length; throw new Error('killed'); }
      return q.query(sql, params);
    } })) };
    await expect(runTick(dying, now, { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: null })).rejects.toThrow('killed');
    expect(founded).toBe(1); // it was written, and is gone with the rest
    expect(await counts()).toEqual(before);
    expect(await queue()).toEqual(['Late']);
    expect((await enter(as, 'Late')).body.waiting).toBe(true);
    await tick();
    expect((await names()).slice(1)).toEqual(['Late']);
    expect(await queue()).toEqual([]);
    expect((await row(as)).welcome_until).toBe(1 + K.welcomeTicks);
  });

  it('waits on while a week is held, without a time', async () => {
    const [a, b] = [await newcomer(), await newcomer()];
    vi.setSystemTime(CUTOFF);
    await enter(a, 'Early');
    await db.query("update game.ticks set status = 'held' where number = 1");
    vi.setSystemTime(T0 + 86_400_000);
    for (const [as, name] of [[a, 'Early'], [b, 'During']]) {
      expect((await enter(as, name)).body).toEqual({ waiting: true, name, opensAt: null });
      expect((await ask('GET', '/me', { as })).body.joining).toEqual({ name, opensAt: null });
    }
    await tick();
    expect((await names()).slice(1)).toEqual(['Early', 'During']);
    expect(await row(a)).toMatchObject({ joined_at: new Date(T0 + 86_400_000), welcome_until: 1 + K.welcomeTicks });
  });

  it('opens at the next press who was missed by the week, under the first name', async () => {
    const [a, b] = [await newcomer(), await newcomer()];
    await db.query("update game.accounts set world_id = 1, join_name = 'Missed', join_asked_at = now() where id = $1", [a]);
    expect(code(await enter(b, 'missed'))).toEqual([409, 'name_taken']);
    expect((await enter(a, 'Other')).body).toEqual({ companyId: expect.any(String), name: 'Missed', week: 1 });
  });

  it('answers with the company when the job opens it before the answer is out', async () => {
    const as = await newcomer();
    vi.setSystemTime(CUTOFF);
    let looked = 0;
    // The look at the clock after the request is written down comes when the job has just finished.
    const racing: Db = { ...db, query: async (sql, params) => { if (sql.includes('clock_timestamp') && !looked++) await tick(); return db.query(sql, params); } };
    expect(await joinAccount(racing, 1, as, 'Quick', now)).toEqual({ ok: true, waiting: false, companyId: E.humansOf(await world())[1].id, name: 'Quick', week: 2 });
  });

  it('adds a number when the name is gone after all, and never stops the week', async () => {
    const as = await newcomer(), long = 'L'.repeat(32);
    await enter(await newcomer(), long);
    await db.query('update game.accounts set world_id = 1, join_name = $2, join_asked_at = now() where id = $1', [as, long]);
    await tick();
    expect((await names()).slice(1)).toEqual([long, `${'L'.repeat(30)} 2`]);
  });

  it('is the same for an account whose old company was wiped', async () => {
    const as = await newcomer();
    await db.query(`update game.accounts set world_id = 1, wipe_count = 1, last_wipe_at = now(), last_wipe_tick = 0, joined_at = $2, boost_used = '{"finishNow": 1}' where id = $1`, [as, new Date(T0 - 1e9)]);
    vi.setSystemTime(CUTOFF);
    expect((await enter(as, 'Again')).body).toEqual({ waiting: true, name: 'Again', opensAt: OPENS });
    await tick();
    expect(await row(as)).toMatchObject({ wipe_count: 1, joined_at: new Date(T0 - 1e9), welcome_until: 1 + K.welcomeTicks, boost_used: {}, join_name: null });
    expect((await ask('GET', '/me', { as })).body.view.me.company.name).toBe('Again');
  });

  it('is understood by the page, from pressing the button to going in', async () => {
    const as = await newcomer(), client = createClient({ base: 'http://game', fetch: async (url, init) => app.request(String(url).replace('http://game', ''), { ...init, headers: { ...(init!.headers as Record<string, string>), origin: ORIGIN } }) });
    client.actAs(as);
    let next: (() => void) | null = null;
    const store = createStore(client, { now: Date.now, hidden: () => false, later: (work) => { next = work; return () => { if (next === work) next = null; }; } });
    const round = async (): Promise<void> => { const work = next!; next = null; work(); await vi.waitFor(() => expect(next).not.toBeNull(), 10_000); };
    store.start();
    await vi.waitFor(() => expect(store.get().phase).toBe('noCompany'), 10_000);
    expect(startFacts(await client.request('GET', '/info'), store.get().clock, Date.now())).toMatchObject({ ownCash: '$700,000', forCourses: '$60,000' });
    vi.setSystemTime(CUTOFF);
    await store.join('Ann & Co');
    await vi.waitFor(() => expect(next).not.toBeNull(), 10_000);
    const waiting = { phase: 'joining', joining: { name: 'Ann & Co', opensAt: OPENS }, view: null, trouble: null };
    expect(store.get()).toMatchObject(waiting);
    await db.query("update game.ticks set status = 'held' where number = 1");
    await round();
    expect(store.get()).toMatchObject({ ...waiting, joining: { name: 'Ann & Co', opensAt: null } });
    await tick();
    await round();
    expect(store.get()).toMatchObject({ phase: 'playing', joining: null, trouble: null, view: { me: { company: { name: 'Ann & Co' } } } });
    store.stop();
  });

  it('compares names as the engine does, and no longer knows a pause', async () => {
    const all = ['Straße', 'STRASSE', 'İzmir Co', 'izmir co', 'Σας', 'σασ', 'Cafe\u0301', 'CAFÉ', 'Ann', 'Ann B'];
    const w = E.newGame(1);
    for (const a of all) for (const b of all) {
      w.name = a;
      expect(nameKey(a) === nameKey(b), `${a} / ${b}`).toBe(/already/.test(humanNameRefusal(w, b.normalize('NFC')) ?? ''));
    }
    for (const at of ['../src/server', '../src/shared', '../src/db']) for (const f of readdirSync(new URL(at, import.meta.url), { recursive: true, withFileTypes: true })) {
      if (f.isFile()) expect(readFileSync(join(f.parentPath, f.name), 'utf8'), f.name).not.toContain('joining_paused');
    }
  });
});

/** Against a real server: TEST_DATABASE_URL=... npx vitest run tests/join.test.ts. It must be a database for tests; the world is removed again. */
describe.skipIf(!process.env.TEST_DATABASE_URL)('joining on a real Postgres', () => {
  it('answers at once while the job has its transaction open, and misses nobody', async () => {
    vi.useRealTimers();
    const pg = openPg(process.env.TEST_DATABASE_URL!, { max: 10 }), id = randomInt(1_000_000, 2_000_000_000), people: string[] = [];
    const stop = () => { let go!: () => void, there!: () => void; const gate = new Promise<void>((r) => { go = r; }), reached = new Promise<void>((r) => { there = r; }); return { go, reached, wait: async () => { there(); await gate; } }; };
    const saved = stop(), publishing = stop();
    const slow: Db = { query: pg.query, tx: (work) => pg.tx((q) => work({ query: async (sql, params) => { if (sql.includes("status = 'published', engine_ms")) await publishing.wait(); return q.query(sql, params); } })) };
    const press = async (as: string, name: string): Promise<any> => {
      const t = performance.now(), r = await joinAccount(pg, id, as, name);
      expect(performance.now() - t).toBeLessThan(1000);
      return r;
    };
    try {
      await migrate(pg);
      for (let i = 0; i < 4; i++) people.push((await pg.query<{ id: string }>('insert into game.accounts default values returning id'))[0].id);
      const [a, b, c, d] = people;
      await createWorld(pg, id, E.newGame(1));
      await openFirstTick(pg, id, { cutoffAt: new Date(Date.now() - 1000), resolvesAt: new Date(Date.now() + 3000) });
      const week = runTick(slow, now, { worldId: id, snapshotDir: dir, engineSha: 'abc', waitUntil: saved.wait });
      await saved.reached; // the week is worked out and saved, and waits for its time
      const two = await Promise.all([press(a, 'Same'), press(b, 'same')]);
      expect(two.map((r) => r.waiting ?? r.code).sort()).toEqual(['name_taken', true].sort());
      const first = two[0].ok ? a : b, second = first === a ? b : a;
      saved.go();
      await publishing.reached; // those who waited have their companies, unseen: their rows are locked
      expect(await press(first, 'Other')).toMatchObject({ waiting: true });
      expect(await press(second, 'Same')).toMatchObject({ code: 'name_taken' });
      expect(await press(c, 'Just Missed')).toMatchObject({ waiting: true, name: 'Just Missed' });
      publishing.go();
      const r = await week;
      expect(r).toMatchObject({ status: 'published', notes: [] });
      expect(r.status === 'published' && r.joined).toHaveLength(2); // the second by the look after publishing
      expect(await press(d, 'Afterwards')).toMatchObject({ waiting: false, week: 2 });
      expect(E.humansOf((await loadWorld(pg, id)).state).map((x) => E.nameOf(x).toLowerCase()).slice(1)).toEqual(['same', 'just missed', 'afterwards']);

      // Pressing all the time while weeks go by: everybody gets one company.
      const many = await Promise.all(Array.from({ length: 24 }, async () => (await pg.query<{ id: string }>('insert into game.accounts default values returning id'))[0].id));
      people.push(...many);
      const weeks = (async () => { for (let i = 0; i < 6; i++) await runTick(pg, now, { worldId: id, snapshotDir: dir, engineSha: 'abc', waitUntil: null }); })();
      await Promise.all(many.map(async (as, i) => { await new Promise((done) => setTimeout(done, i * 25)); expect(await joinAccount(pg, id, as, `Player ${i}`)).toMatchObject({ ok: true }); }));
      await weeks;
      const { state } = await loadWorld(pg, id);
      E.assertSound(state);
      expect(E.humansOf(state)).toHaveLength(4 + many.length);
      expect(await pg.query('select 1 from game.accounts where world_id = $1 and (join_name is not null or founder_id is null)', [id])).toEqual([]);
    } finally {
      saved.go(); publishing.go();
      await pg.query('delete from game.accounts where id = any($1::uuid[])', [people]);
      for (const t of ['orders', 'snapshots', 'ticks', 'founders', 'companies']) await pg.query(`delete from game.${t} where world_id = $1`, [id]).catch(() => {});
      await pg.query('delete from game.worlds where id = $1', [id]).catch((e) => { console.error(e); });
      await pg.close();
    }
  }, 60_000);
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
  /** The same, with a credit line of so much. A tenth of its cash went on running costs last week, so it has less than it keeps to start again, and the government lends all of it. */
  const lent = (line: number): Promise<{ as: string; companyId: string }> => frozen((c) => {
    const spent = Math.floor(c.ledger.cash / 10);
    E.post(c.ledger, { wages: spent, cash: -spent }, c.cf, 'operating');
    E.post(c.ledger, { cash: line, revolver: -line }, c.cf, 'financing');
  });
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
      for (const [name, args] of [['renameCompany', { name: 'Back Again' }], ['sourceNow', {}], ['setStockTarget', { user: 'F18', good: 'F1', min: 0, max: 1000 }], ['setStockAuto', { on: true }], ['buyShares', { key: 'c2', n: 1000 }], ['wipeAccount', { confirmName: 'Ann & Co' }]] as const) expect(code(await order({ as }, name, args)), name).toEqual([409, 'frozen']);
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

  it('shows after rejoining what waits beside what is in force, and a loan paid back as done', async () => {
    const { as } = await lent(1_000_00);
    const preview = async (body: unknown) => (await ask('POST', '/preview', { as, body })) as { status: number; body: any };
    const before = await me(as), owed = before.company.govLoan.balance;
    for (const body of [{ preview: 'debt', args: { kind: 'repayAbsenceLoan', amount: 100_00 } }, { order: 'repayAbsenceLoan', args: { amount: 100_00 } }, { preview: 'build', args: { recipe: 'F18' } }]) expect((await preview(body)).status).toBe(200);
    await rejoin(as);
    const named = await order({ as }, 'renameCompany', { name: 'Back Again' }), paid = await order({ as }, 'repayAbsenceLoan', { amount: 100_00 });
    expect([named, paid].map((x) => [x.status, x.body.wouldRefuse, x.body.held])).toEqual([[200, null, []], [200, null, []]]);
    const after = await me(as);
    expect(after.company.name).toBe('Ann & Co');
    expect(after.waiting).toMatchObject([{ order: named.body.order.id, name: 'renameCompany', values: { name: 'Back Again' } }]);
    expect(after.waiting).toHaveLength(1); // paying is no setting: like every order that does something it shows as carried out
    expect(after.funding.borrowed.find((b: { kind: string }) => b.kind === 'absenceLoan').owed).toBe(owed - 100_00);
    expect((await tick()).rejected).toEqual([]);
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

  it('tells the week of the return and of the first payment after the cutoff and while a week is held, asked to come back or not', async () => {
    const { as } = await lent(100_000_00);
    const weeks = async (): Promise<unknown[]> => { const c = (await me(as)).company; return [c.resumesInWeek, c.govLoan.firstPaymentWeek]; };
    expect(await weeks()).toEqual([2, 6]);
    vi.setSystemTime(Date.parse(time(2)) - 5_000);
    expect(await weeks()).toEqual([3, 7]); // it is too late for week 2
    expect(await rejoin(as)).toEqual({ rejoining: true, resumesAt: null });
    expect([await weeks(), await state(as)]).toEqual([[3, 7], [true, { resumesAt: null }]]);
    await tick();
    expect([await weeks(), await state(as)]).toEqual([[3, 7], [true, { resumesAt: time(3) }]]);
    await db.query("update game.ticks set status = 'held' where number = 3");
    expect([await weeks(), await state(as)]).toEqual([[3, 7], [true, { resumesAt: null }]]);
    await db.query("update game.orders set status = 'cancelled' where type = 'wakeCompany'");
    expect([await weeks(), await state(as)]).toEqual([[4, 8], [true, null]]);
  });

  describe('the next payment on the funding screen is the one the notice tells of', () => {
    /** The two, and the week it all counts from. The row has to agree with the notice, and with what `weeks` means on every other row. */
    const agree = async (as: string, first: number, say = ''): Promise<void> => {
      const view = (await ask('GET', '/me', { as })).body.view, loan = view.me.company.govLoan, rows = view.me.funding.borrowed.filter((b: { kind: string }) => b.kind === 'absenceLoan');
      expect(rows, say).toHaveLength(1);
      expect([view.tick + rows[0].next.weeks, rows[0].next.amount, rows[0].owed, rows[0].graceWeeks, rows[0].profitShare], say).toEqual([loan.firstPaymentWeek, loan.weeklyPayment, loan.balance, loan.graceWeeks, loan.profitShare]);
      expect([loan.firstPaymentWeek, loan.graceWeeks, loan.profitShare], say).toEqual([first, 4, 0.25]);
    };
    const indebted = () => lent(100_000_00);
    const late = (n: number): void => { vi.setSystemTime(Date.parse(time(n)) - 5_000); };
    it('frozen', async () => { const { as } = await indebted(); await agree(as, 6); await tick(); await agree(as, 7); });
    it('frozen, after the cutoff', async () => { const { as } = await indebted(); late(2); await agree(as, 7); });
    it('rejoining', async () => { const { as } = await indebted(); await rejoin(as); await agree(as, 6); late(2); await agree(as, 6); });
    it('rejoining after the cutoff', async () => { const { as } = await indebted(); late(2); await rejoin(as); await agree(as, 7); await tick(); await agree(as, 7); });
    it('while a week is held, asked to come back or not', async () => {
      const { as } = await indebted();
      await db.query("update game.ticks set status = 'held' where number = 2");
      await agree(as, 7); await rejoin(as); await agree(as, 7);
    });
    it('in the first weeks back, and after the notice has gone', async () => {
      const { as, companyId } = await indebted();
      await rejoin(as); await tick(); await agree(as, 6);
      late(3); await agree(as, 6);
      const due: unknown[] = [];
      for (let n = 3; n <= 7; n++) {
        await tick();
        const view = (await ask('GET', '/me', { as })).body.view, [row] = view.me.funding.borrowed.filter((b: { kind: string }) => b.kind === 'absenceLoan'), c = await company(companyId);
        expect(view.me.company.govLoan).toBeUndefined();
        expect(row).toMatchObject({ graceWeeks: 4, profitShare: 0.25, owed: -c.ledger.absenceLoan });
        due.push(view.tick + row.next.weeks);
      }
      expect(due).toEqual([6, 6, 6, 7, 8]); // every week, once it has begun
    });
    it('frozen a second time with the first loan still owed', async () => {
      const { as, companyId } = await indebted();
      await rejoin(as);
      for (let n = 2; n <= 7; n++) await tick();
      expect((await company(companyId)).absenceLoan!.graceLeft).toBe(0); // the first loan is being paid back
      // It has running costs again, so its cash stays and the loan is still there.
      const { state: w, saved } = await loadWorld(db, 1), own = E.companyById(w, companyId)!, spent = Math.floor(own.ledger.cash / 2);
      E.post(own.ledger, { wages: spent, cash: -spent }, own.cf, 'operating');
      await saveWorld(db, w, saved);
      await left(as, AWAY_TICKS + 1, 7);
      expect((await tick()).absent.frozen).toEqual([companyId]);
      const c = await company(companyId), { rate } = c.absenceLoan!, owed = -c.ledger.absenceLoan;
      await agree(as, 13);
      const { next } = (await me(as)).funding.borrowed.find((b: { kind: string }) => b.kind === 'absenceLoan');
      expect(next.amount).toBeGreaterThan(Math.round((owed * rate) / 48) + next.principal); // with the interest of the weeks of grace
      late(9); await agree(as, 14);
      await rejoin(as); await agree(as, 14);
    });
  });

  it('goes on in the same week as somebody who waits gets their company, and before it', async () => {
    const { as, companyId } = await frozen(), late = await newcomer(), next = await newcomer();
    expect(await rejoin(as)).toEqual({ rejoining: true, resumesAt: time(2) });
    await order({ as }, 'renameCompany', { name: 'Back Again' });
    vi.setSystemTime(Date.parse(time(2)) - 5_000);
    expect((await enter(late, 'Ann & Co')).body).toEqual(expect.objectContaining({ error: expect.objectContaining({ code: 'name_taken' }) })); // hers until the week is out
    expect((await enter(late, 'Late')).body).toEqual({ waiting: true, name: 'Late', opensAt: time(2) });
    expect(await rejoin(as)).toEqual({ rejoining: true, resumesAt: time(2) });
    const r = await tick(), w = await world(), c = E.humansOf(w).find((x) => E.nameOf(x) === 'Late')!;
    expect(r).toMatchObject({ tick: 2, rejected: [], absent: { frozen: [], woken: [companyId] }, joined: [c.id] });
    expect(E.companyById(w, companyId)!.frozen).toBeUndefined();
    expect([c.ledger.revenue, c.tick]).toEqual([0, 2]); // it did not take part in that week
    expect((await enter(next, 'Ann & Co')).body).toMatchObject({ name: 'Ann & Co', week: 3 });
    expect(await state(as)).toEqual([false, null]);
    expect((await tick()).rejected).toEqual([]);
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
    const { as, companyId } = await lent(1_000_00);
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
    for (const k of ['inventory', 'ppe', 'accumDep', 'land', 'revolver', 'overdraft', 'paidIn', 'absenceLoan'] as const) expect(s.ledger[k], k).toBe(before.ledger[k]);
    // The tax of the year that ended, and nothing else.
    expect(before.ledger.cash - s.ledger.cash).toBe(-before.ledger.taxesPayable);
    expect(s.ledger.cash).toBeLessThan(before.ledger.cash);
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
