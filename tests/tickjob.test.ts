/** The job that closes, resolves and publishes a week. Time is a variable here: nothing waits. */
import { spawn } from 'node:child_process';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openDb, openPg, pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { submitOrder } from '../src/db/orders.ts';
import type { Order } from '../src/db/orders.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld, loadWorld, saveWorld } from '../src/db/worldRows.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { ORDER_TYPES } from '../src/server/orders/registry.ts';
import type { Args, Registry } from '../src/server/orders/registry.ts';
import { STARTER_NAME } from '../src/server/starter.ts';
import { ALL_LEFT_OUT, BROKE_WEEK, inTurn, MAX_CULPRITS } from '../src/server/tick/resolve.ts';
import { nextTimes, runTick, WEEK_MS } from '../src/server/tick/run.ts';
import type { TickOptions, TickRun } from '../src/server/tick/run.ts';

const packed = (s: GameState): string => JSON.stringify(E.packState(s));
const T0 = Date.parse('2030-01-01T00:00:00Z'), LEAD = 30_000;
const you = E.keyOf(E.newGame(1, { rivals: false }));

/** Orders that misbehave, for these tests only. */
const registry: Registry = {
  ...ORDER_TYPES,
  poison: { when: 'queued', args: [], act: (c) => { c.ledger.cash += 5; c.name = 'Half done'; throw new Error('poison'); } },
  spoil: { when: 'queued', args: [], act: (c) => { c.personal.cash = NaN; return null; } },
};

let lite: PGlite, db: Db, dir: string, clock: number;
/** Every reading of the clock takes this long. */
let step = 0;
const now = (): Date => new Date((clock += step));
const options = (rest: Partial<TickOptions> = {}): TickOptions => ({ worldId: 1, snapshotDir: dir, engineSha: 'abc', registry, waitUntil: async (t) => { clock = Math.max(clock, +t); }, ...rest });
const run = (rest?: Partial<TickOptions>): Promise<TickRun> => runTick(db, now, options(rest));
const published = (r: TickRun): Extract<TickRun, { status: 'published' }> => { if (r.status !== 'published') throw new Error(JSON.stringify(r)); return r; };
async function send(type: string, args: Args = {}): Promise<number> {
  const r = await submitOrder(db, { worldId: 1, founderId: 'f1', companyId: you, clientId: randomUUID(), type, args }, new Date(clock), registry);
  if (!r.ok) throw new Error(r.error);
  return r.order.seq;
}
const world = async (): Promise<GameState> => (await loadWorld(db, 1)).state;
const rows = <R = Record<string, unknown>>(sql: string): Promise<R[]> => db.query<R>(sql);
const orders = (): Promise<Record<string, unknown>[]> => rows('select seq::int as seq, status, reason, applied_tick, for_tick from game.orders order by seq');
const tick = async (n: number): Promise<Record<string, unknown>> => (await rows(`select status, cutoff_at, resolves_at, attempts, error, engine_ms, total_ms from game.ticks where number = ${n}`))[0];

beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); });
afterAll(async () => { await lite.close(); });
beforeEach(async () => {
  await lite.exec('drop schema if exists game cascade; drop schema if exists auth cascade; drop table if exists schema_migrations');
  await migrate(db);
  dir = mkdtempSync(join(tmpdir(), 'tick-'));
  await createWorld(db, 1, E.newGame(1));
  await openFirstTick(db, 1, { cutoffAt: new Date(T0 - LEAD), resolvesAt: new Date(T0) });
  [clock, step] = [T0 - 5 * 60_000, 0];
  return () => rmSync(dir, { recursive: true });
});

describe('a week', () => {
  it('with orders is the week the engine makes of them, to the byte', async () => {
    const twin = E.newGame(1);
    const ids = [await send('build', { recipe: 'F18', city: 0, tenure: 'rent' }), await send('borrow', { amount: 1e13 }), await send('renameCompany', { name: 'Bakers & Co' })];
    expect(E.build(twin, 'F18', 0, { tenure: 'rent' })).toBeNull();
    const why = E.borrow(twin, 1e13);
    expect(E.renameCompany(twin, 'Bakers & Co')).toBeNull();
    E.advanceTick(twin);

    const r = published(await run());
    expect([r.tick, r.applied, r.rejected, r.notes]).toEqual([1, [ids[0], ids[2]], [{ seq: ids[1], reason: why }], []]);
    expect(packed(await world())).toBe(packed(twin));
    expect(await orders()).toEqual([
      { seq: ids[0], status: 'applied', reason: null, applied_tick: 1, for_tick: 1 },
      { seq: ids[1], status: 'rejected', reason: why, applied_tick: null, for_tick: 1 },
      { seq: ids[2], status: 'applied', reason: null, applied_tick: 1, for_tick: 1 },
    ]);
    expect(await rows('select tick, engine_sha from game.worlds')).toEqual([{ tick: 1, engine_sha: 'abc' }]);
    expect(await tick(1)).toMatchObject({ status: 'published', attempts: 1, error: null });
  });

  it('refuses a name another person\'s company has, and goes on', async () => {
    const s = await world(), other = E.blankCompany(s, 'Second Street');
    s.rivals!.push(other);
    other.history.push({ tick: 0, ledger: { ...other.ledger }, cf: { ...other.cf } });
    E.linkRealm(s);
    await lite.exec('delete from game.worlds');
    await createWorld(db, 1, s);
    await openFirstTick(db, 1, { cutoffAt: new Date(T0 - LEAD), resolvesAt: new Date(T0) });
    const no = await send('renameCompany', { name: 'second STREET' });
    await db.query('update game.orders set replace_key = null'); // or the next name would take its place
    const yes = await send('renameCompany', { name: 'Third Street' });
    const r = published(await run());
    expect([r.applied, r.rejected]).toEqual([[yes], [{ seq: no, reason: 'Another company already has this name' }]]);
    expect(E.humansOf(await world()).map(E.nameOf)).toEqual(['Third Street', 'Second Street']);
  });

  it('leaves orders for the week after waiting', async () => {
    clock = T0 - LEAD;
    const late = await send('renameCompany', { name: 'Next Week' });
    expect(published(await run()).applied).toEqual([]);
    expect(await orders()).toMatchObject([{ seq: late, status: 'queued', for_tick: 2 }]);
    clock = T0 + WEEK_MS - LEAD;
    expect(published(await run()).applied).toEqual([late]);
  });

  it('keeps a copy of the world from before it', async () => {
    const before = packed(await world());
    await run();
    const [{ uri, ...rest }] = await rows<{ uri: string }>('select tick, uri, sha256, engine_sha from game.snapshots');
    const text = gunzipSync(readFileSync(join(dir, uri))).toString();
    expect(text === before).toBe(true);
    expect(rest).toEqual({ tick: 0, sha256: createHash('sha256').update(text).digest('hex'), engine_sha: 'abc' });
  });

  it('50 weeks through the job are 50 weeks in memory', async () => {
    const twin = E.newGame(1), plan: Record<number, [string, Args, (s: GameState) => string | null][]> = {
      1: [['build', { recipe: 'F18', city: 0 }, (s) => E.build(s, 'F18', 0)], ['renameCompany', { name: 'x' }, (s) => E.renameCompany(s, 'x')]],
      6: [['setAskOffset', { product: 'F18', offset: 0.05 }, (s) => E.setAskOffset(s, 'F18', 0.05)]],
      12: [['configure', { id: 1, staffPct: 90 }, (s) => E.configure(s, 1, { staffPct: 90 })], ['repay', { amount: 5 }, (s) => E.repay(s, 5)]],
      30: [['inject', { amount: 1000_00 }, (s) => E.inject(s, 1000_00)], ['enroll', { domain: 'MANUFACTURING_LOGISTICS' }, (s) => E.enroll(s, 'MANUFACTURING_LOGISTICS')]],
    };
    let taken = 0;
    for (let n = 1; n <= 50; n++) {
      for (const [type, args, act] of plan[n] ?? []) { await send(type, args); if (act(twin) === null) taken++; }
      E.advanceTick(twin);
      const r = published(await run());
      expect(r.tick).toBe(n);
      clock = +r.next.cutoffAt - 60_000;
    }
    expect(taken).toBeGreaterThan(3);
    expect(await rows("select 1 from game.orders where status = 'applied'")).toHaveLength(taken);
    expect(packed(await world()) === packed(twin)).toBe(true);
  }, 120_000);

  it('gives the hook for records the new week, and tells about it only once it stands', async () => {
    const seen: string[] = [];
    await run({
      onResolved: async (q, w) => { seen.push(`${w.tick} ${w.state.tick} ${(await q.query<{ tick: number }>('select tick from game.worlds'))[0].tick}`); },
      onFinished: async (r) => { seen.push(`${r.status} ${(await world()).tick}`); },
    });
    expect(seen).toEqual(['1 1 0', 'published 1']);
  });
});

describe('whose turn it is', () => {
  const o = (seq: number, companyId: string, source: Order['source'] = 'player'): Order => ({ seq, companyId, source } as Order);
  it('the system first, then company by company, another one first each week', () => {
    const list = [o(1, 'c'), o(2, 'a'), o(3, 'b'), o(4, 'a'), o(5, 'gone'), o(6, 'c', 'system')], turn = (t: number): number[] => inTurn(list, ['a', 'b', 'c'], t).map((x) => x.seq);
    expect(turn(3)).toEqual([6, 2, 4, 3, 1, 5]);
    expect(turn(4)).toEqual([6, 3, 1, 2, 4, 5]);
    expect(turn(5)).toEqual([6, 1, 2, 4, 3, 5]);
  });

  it('orders of the system go before those that came in earlier', async () => {
    await send('renameCompany', { name: 'By Player' });
    await db.query('update game.orders set replace_key = null');
    const second = await send('renameCompany', { name: 'By System' });
    await db.query("update game.orders set source = 'system' where seq = $1", [second]);
    await run();
    expect((await world()).name).toBe('By Player');
  });
});

describe('orders that would stop the week', () => {
  it('one that throws is left out and leaves nothing behind', async () => {
    const twin = E.newGame(1);
    E.renameCompany(twin, 'First Name');
    E.build(twin, 'F18');
    E.advanceTick(twin);
    const a = await send('renameCompany', { name: 'First Name' }), bad = await send('poison'), b = await send('build', { recipe: 'F18' }), bad2 = await send('poison');
    const r = published(await run());
    expect(r.applied).toEqual([a, b]);
    expect(r.rejected).toEqual([bad, bad2].map((seq) => ({ seq, reason: 'This order could not be carried out' })));
    expect(packed(await world())).toBe(packed(twin));
    expect((await tick(1)).error).toMatch(/Order 2 \(poison\) left out: poison/); // the owner sees more than the player
  });

  it('those after which the engine refuses the week are found, and the others still count', async () => {
    const a = await send('build', { recipe: 'F18' }), bad = await send('spoil'), b = await send('renameCompany', { name: 'Still Here' }), bad2 = await send('spoil'), c = await send('borrow', { amount: 1e13 });
    const r = published(await run());
    expect(r.applied).toEqual([a, b]);
    expect(r.rejected.slice(0, 2).map((x) => x.reason)).toEqual([BROKE_WEEK, BROKE_WEEK]);
    expect(r.rejected.map((x) => x.seq).sort()).toEqual([bad, bad2, c]);
    expect((await world()).name).toBe('Still Here');
  });

  it('too many of them take all players\' orders with them, and the week still comes', async () => {
    const good = await send('renameCompany', { name: 'Unlucky' });
    for (let i = 0; i <= MAX_CULPRITS; i++) await send('spoil');
    const r = published(await run());
    expect(r.applied).toEqual([]);
    expect(r.rejected).toHaveLength(MAX_CULPRITS + 2);
    expect(r.rejected.find((x) => x.seq === good)!.reason).toBe(ALL_LEFT_OUT);
    expect((await world()).tick).toBe(1);
  });
});

describe('a week the engine refuses whatever the orders', () => {
  it('is held: last week stands, orders keep coming in, and it runs once the fault is gone', async () => {
    const broken = await loadWorld(db, 1), cash = broken.state.personal.cash;
    broken.state.personal.cash += 0.5;
    await saveWorld(db, broken.state, broken.saved);
    const before = packed(await world()), a = await send('renameCompany', { name: 'Patient' }), told: string[] = [];
    const r = await run({ onFinished: async (x) => { told.push(x.status); } });
    expect(r).toEqual({ status: 'held', tick: 1, error: expect.stringMatching(/personal\.cash/) });
    expect(told).toEqual(['held']);
    expect(packed(await world())).toBe(before);
    expect(await tick(1)).toMatchObject({ status: 'held', error: expect.stringMatching(/personal\.cash/) });
    expect(await tick(2)).toMatchObject({ status: 'open', cutoff_at: null });
    const b = await send('renameCompany', { name: 'Later' });
    expect(await orders()).toMatchObject([{ seq: a, status: 'queued', for_tick: 1 }, { seq: b, status: 'queued', for_tick: 2 }]);

    clock += WEEK_MS; // the next run tries again
    expect((await run()).status).toBe('held');
    const again = await loadWorld(db, 1);
    again.state.personal.cash = cash;
    await saveWorld(db, again.state, again.saved);
    expect(published(await run())).toMatchObject({ tick: 1, applied: [a] });
    expect(await tick(1)).toMatchObject({ status: 'published', attempts: 3, error: null });
  });
});

describe('running it again', () => {
  it('does nothing when the week is published', async () => {
    await send('build', { recipe: 'F18' });
    await run();
    const all = async () => [await rows('select * from game.ticks order by number'), await rows('select version, hash from game.worlds'), await orders()], after = await all();
    expect(await run()).toEqual({ status: 'not due', tick: 2 });
    expect(await all()).toEqual(after);
  });

  it('two runs of the same week publish it once', async () => {
    const both = await Promise.all([run(), run()]);
    expect(both.map((r) => r.status).sort()).toEqual(['done', 'published']);
    expect((await world()).tick).toBe(1);
  });

  it('after a crash halfway starts from the old week', async () => {
    const before = packed(await world()), id = await send('renameCompany', { name: 'Survivor' });
    for (const crash of [{ onResolved: () => Promise.reject(new Error('crash')) }, { waitUntil: (t: Date) => { if (+t === T0) throw new Error('crash'); return Promise.resolve(); } }]) {
      await expect(run(crash)).rejects.toThrow('crash');
      expect(packed(await world())).toBe(before);
      expect(await orders()).toMatchObject([{ seq: id, status: 'queued' }]);
      expect(await tick(1)).toMatchObject({ status: 'closed' });
      expect(await rows('select 1 from game.snapshots')).toEqual([]);
    }
    expect(published(await run()).applied).toEqual([id]);
    expect(await tick(1)).toMatchObject({ status: 'published', attempts: 3 });
  });

  it('is refused for a world without a timetable', async () => {
    await expect(run({ worldId: 7 })).rejects.toThrow(/World 7/);
  });
});

describe('the timetable', () => {
  it('waits for the cutoff and for the end of the week, and does nothing long before', async () => {
    const waits: number[] = [], waitUntil = async (t: Date): Promise<void> => { waits.push(+t); clock = +t; };
    clock = T0 - 3_600_000;
    expect(await run({ waitUntil })).toEqual({ status: 'not due', tick: 1 });
    expect(await tick(1)).toMatchObject({ status: 'open', attempts: 0 });
    clock = T0 - 5 * 60_000;
    await run({ waitUntil });
    expect(waits).toEqual([T0 - LEAD, T0]);
  });

  it('runs at once when there is no waiting', async () => {
    clock = T0 - 3_600_000;
    expect(published(await run({ waitUntil: null })).next.resolvesAt).toEqual(new Date(T0)); // the next one takes the free place
    expect(clock).toBe(T0 - 3_600_000);
  });

  it('leaves twice the time of the last run before the end, at least 30 seconds, and never changes it', async () => {
    expect(published(await run()).next).toEqual({ cutoffAt: new Date(T0 + WEEK_MS - LEAD), resolvesAt: new Date(T0 + WEEK_MS) });
    clock = T0 + WEEK_MS - LEAD;
    step = 10_000; // a slow machine
    const r = published(await run());
    expect(r.totalMs).toBeGreaterThan(20_000);
    expect(+r.next.resolvesAt - +r.next.cutoffAt).toBe(2 * r.totalMs);
    expect(await tick(2)).toMatchObject({ total_ms: r.totalMs, engine_ms: r.engineMs, cutoff_at: new Date(T0 + WEEK_MS - LEAD) });
    expect(await tick(3)).toMatchObject(({ cutoff_at: r.next.cutoffAt, resolves_at: r.next.resolvesAt }));

    // Times that are set stay, whatever the run before them took.
    step = 0;
    const set = new Date(T0 + 9 * WEEK_MS);
    clock = +r.next.cutoffAt;
    await db.query('insert into game.ticks (world_id, number, cutoff_at, resolves_at) values (1, 4, $1, $1)', [set]);
    await run();
    expect(await tick(4)).toMatchObject({ status: 'open', cutoff_at: set });
  });

  it('after an outage runs one week and goes back to its hours', async () => {
    clock = T0 + 2.5 * WEEK_MS;
    expect(published(await run()).next.resolvesAt).toEqual(new Date(T0 + 3 * WEEK_MS));
    expect((await run()).status).toBe('not due');
    const at = (after: number): number => +nextTimes(new Date(T0 + after), new Date(T0), WEEK_MS, LEAD).resolvesAt - T0;
    expect([0, WEEK_MS - LEAD - 1, WEEK_MS - LEAD, WEEK_MS].map(at)).toEqual([WEEK_MS, WEEK_MS, 2 * WEEK_MS, 2 * WEEK_MS]);
  });

  /** Runs the job at these times, in hours after the end of week 1, and says when each week was published and when the next closes and ends. */
  const hours = (d: Date | number): number => (+d - T0) / 3_600_000, CLOSE = LEAD / 3_600_000;
  async function runsAt(...starts: number[]): Promise<{ tick: number; at: number; closes: number; ends: number }[]> {
    const out = [];
    for (const h of starts) {
      clock = T0 + h * 3_600_000;
      const due = await rows<{ cutoff_at: Date }>(`select cutoff_at from game.ticks where status <> 'published' order by number limit 1`), r = published(await run());
      expect(clock).toBeGreaterThanOrEqual(+due[0].cutoff_at); // never before the time that players were shown
      expect(+r.next.cutoffAt - clock).toBeGreaterThan(15 * 60_000); // and they get time for the next
      out.push({ tick: r.tick, at: hours(clock), closes: hours(r.next.cutoffAt), ends: hours(r.next.resolvesAt) });
    }
    return out;
  }
  const EARLY = -1 / 6; // the schedule starts the job ten minutes before the hour
  it('is right again with the first run after one that was missed', async () => {
    expect(await runsAt(6 + EARLY, 12 + EARLY, 18 + EARLY)).toEqual([
      { tick: 1, at: 6 + EARLY, closes: 12 - CLOSE, ends: 12 }, { tick: 2, at: 12, closes: 18 - CLOSE, ends: 18 }, { tick: 3, at: 18, closes: 24 - CLOSE, ends: 24 },
    ]);
  });
  it('and after many', async () => {
    expect(await runsAt(EARLY, 48 + EARLY, 54 + EARLY, 60 + EARLY)).toEqual([
      { tick: 1, at: 0, closes: 6 - CLOSE, ends: 6 }, { tick: 2, at: 48 + EARLY, closes: 54 - CLOSE, ends: 54 }, { tick: 3, at: 54, closes: 60 - CLOSE, ends: 60 }, { tick: 4, at: 60, closes: 66 - CLOSE, ends: 66 },
    ]);
  });
  it('leaves no week out for a run that is a few seconds or hours late', async () => {
    const late = 5 / 3600;
    expect(await runsAt(late, 6 + late, 15, 18 + EARLY)).toEqual([
      { tick: 1, at: late, closes: 6 - CLOSE, ends: 6 }, { tick: 2, at: 6 + late, closes: 12 - CLOSE, ends: 12 }, { tick: 3, at: 15, closes: 18 - CLOSE, ends: 18 }, { tick: 4, at: 18, closes: 24 - CLOSE, ends: 24 },
    ]);
  });
  it('is right again after a week that was held, which is held until it is mended', async () => {
    const broken = await loadWorld(db, 1), cash = broken.state.personal.cash;
    broken.state.personal.cash += 0.5;
    await saveWorld(db, broken.state, broken.saved);
    for (const h of [EARLY, 6 + EARLY]) { clock = T0 + h * 3_600_000; expect(await run()).toMatchObject({ status: 'held', tick: 1 }); }
    const again = await loadWorld(db, 1);
    again.state.personal.cash = cash;
    await saveWorld(db, again.state, again.saved);
    expect(await runsAt(12 + EARLY, 18 + EARLY)).toEqual([{ tick: 1, at: 12 + EARLY, closes: 18 - CLOSE, ends: 18 }, { tick: 2, at: 18, closes: 24 - CLOSE, ends: 24 }]);
  });
});

/** The job as the host starts it. The first answer of `job` is the exit code. */
const MAIN = fileURLToPath(new URL('../src/server/tick/main.ts', import.meta.url));
const job = (DATABASE_URL: string, ...args: string[]): Promise<[number | null, string]> => new Promise((done) => {
  const p = spawn(process.execPath, [MAIN, ...args], { env: { ...process.env, DATABASE_URL, SNAPSHOT_DIR: dir, ENGINE_SHA: 'abc' } });
  let said = '';
  for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d: string) => { said += d; });
  p.on('close', (code) => done([code, said]));
});
describe('the exit code', () => {
  it('is 0 when there is nothing to do over, 20 for a held week, and 1 for a fault that may pass', async () => {
    const url = `pglite:${join(dir, 'world')}`;
    expect(await job(url, '--new', '--now')).toEqual([0, expect.stringMatching(/Week 1 published/)]);
    const at = await openDb(url);
    await at.query(`update game.ticks set cutoff_at = now() + interval '5 hours', resolves_at = now() + interval '6 hours' where number = 2`);
    await at.close();
    expect(await job(url)).toEqual([0, 'Week 2: not due\n']);
    const db2 = await openDb(url), broken = await loadWorld(db2, 1);
    expect(broken.state.name).toBe(STARTER_NAME);
    broken.state.personal.cash += 0.5;
    await saveWorld(db2, broken.state, broken.saved);
    // With an order that waits, and a player so long away that the week would freeze the company
    const order = await submitOrder(db2, { worldId: 1, founderId: 'f1', companyId: you, clientId: randomUUID(), type: 'renameCompany', args: { name: 'Patient' } });
    expect(order).toMatchObject({ ok: true, order: { forTick: 2 } });
    await db2.query(`insert into game.accounts (id, world_id, founder_id, last_seen_tick) values ($1, 1, 'f1', -100)`, [randomUUID()]);
    await db2.close();
    // One line, by which an alert finds it and a person knows what to do
    const HELD = [20, expect.stringMatching(/^Week 2 is HELD, last week stands: .*personal\.cash.* run this job again \(npm run tick\).*docs\/operator-tools\.md\n$/)];
    expect(await job(url, '--now')).toEqual(HELD);

    // The host starts it again up to three times, with and without `--new`. All it leaves is the count of its tries and the time of the last.
    const everything = async (): Promise<{ all: Record<string, unknown>; attempts: unknown }> => {
      const at = await openDb(url), all: Record<string, unknown> = {};
      for (const { name } of await at.query<{ name: string }>(`select schemaname || '."' || tablename || '"' as name from pg_tables where schemaname in ('game', 'auth', 'public') order by 1`)) {
        all[name] = (await at.query<{ row: string }>(`select (to_jsonb(t) ${name === 'game."ticks"' ? "- 'attempts' - 'started_at'" : ''})::text as row from ${name} t order by 1`)).map((r) => r.row);
      }
      const [{ attempts }] = await at.query('select attempts from game.ticks where number = 2');
      await at.close();
      return { all, attempts };
    };
    const before = await everything();
    expect(Object.keys(before.all)).toEqual(expect.arrayContaining(['game."companies"', 'game."orders"', 'game."ticks"', 'game."worlds"']));
    for (const args of [[], [], ['--new']]) {
      const from = Date.now();
      expect(await job(url, ...args)).toEqual(HELD); // also when its times are still hours ahead: a week that is held waits for nothing
      expect(Date.now() - from).toBeLessThan(30_000);
    }
    expect(await everything()).toEqual({ all: before.all, attempts: Number(before.attempts) + 3 });
    expect(await job(url, '--watch', '1')).toEqual(HELD);

    const db3 = await openDb(url), mended = await loadWorld(db3, 1);
    mended.state.personal.cash -= 0.5;
    await saveWorld(db3, mended.state, mended.saved);
    await db3.close();
    expect(await job(url, '--now')).toEqual([0, expect.stringMatching(/^Week 2 published[^]*Companies frozen: /)]);

    // A plain line first, then the error with its stack
    expect(await job('postgres://nobody@127.0.0.1:1/none')).toEqual([1, expect.stringMatching(/^The database cannot be reached: connect ECONNREFUSED 127\.0\.0\.1:1\n[^]*\n +at /)]);
    expect((await job(url, '--world', '7'))[0]).toBe(1);
  }, 240_000);
});

/** Two connections at once. Against a real server: TEST_DATABASE_URL=... npx vitest run tests/tickjob.test.ts. It must be a database for tests; the world is removed again. */
describe.skipIf(!process.env.TEST_DATABASE_URL)('on a real Postgres', () => {
  it('two jobs started at once resolve the week once, and both end well', async () => {
    const pg = openPg(process.env.TEST_DATABASE_URL!), id = randomInt(1_000_000, 2_000_000_000);
    try {
      await migrate(pg);
      await createWorld(pg, id, E.newGame(1));
      await openFirstTick(pg, id, { cutoffAt: new Date(Date.now() + 4_000), resolvesAt: new Date(Date.now() + 5_000) });
      // Both are up before the cutoff, wait for it, and go for the week at the same moment.
      const both = await Promise.all([1, 2].map(() => job(process.env.TEST_DATABASE_URL!, '--world', String(id))));
      expect(both.map(([code]) => code)).toEqual([0, 0]);
      expect(both.map(([, said]) => /^Week 1( published|: done)/.exec(said)?.[1]).sort()).toEqual([' published', ': done']);
      expect((await loadWorld(pg, id)).state.tick).toBe(1);
      expect(await pg.query('select number, status from game.ticks where world_id = $1 order by number', [id])).toEqual([{ number: 1, status: 'published' }, { number: 2, status: 'open' }]);
    } finally {
      await pg.query('delete from game.worlds where id = $1', [id]);
      await pg.close();
    }
  });

  it('lets orders in and readers read while a week is resolved, and runs it once', async () => {
    const pg = openPg(process.env.TEST_DATABASE_URL!), id = randomInt(1_000_000, 2_000_000_000), twin = E.newGame(1);
    const submit = async (type: string, args: Args): Promise<Order> => {
      const r = await submitOrder(pg, { worldId: id, founderId: 'f1', companyId: you, clientId: randomUUID(), type, args });
      if (!r.ok) throw new Error(r.error);
      return r.order;
    };
    try {
      await migrate(pg);
      await createWorld(pg, id, twin);
      await openFirstTick(pg, id, { cutoffAt: new Date(Date.now() + 60_000), resolvesAt: new Date(Date.now() + 90_000) });

      // An order that is being taken in holds the closing up, and is in the week.
      let release!: () => void, holding!: () => void;
      const held = new Promise<void>((r) => { holding = r; }), go = new Promise<void>((r) => { release = r; });
      const slow: Db = { query: pg.query, tx: (work) => pg.tx(async (q) => { const r = await work(q); holding(); await go; return r; }) };
      const inFlight = submitOrder(slow, { worldId: id, founderId: 'f1', companyId: you, clientId: randomUUID(), type: 'build', args: { recipe: 'F18' } });
      await held;

      let during: unknown[] = [];
      const o = options({ worldId: id, waitUntil: null, registry: ORDER_TYPES, onResolved: async () => {
        const late = await submit('renameCompany', { name: 'Meanwhile' });
        during = [late.forTick, (await loadWorld(pg, id)).state.tick];
      } });
      const first = runTick(pg, () => new Date(), o), second = runTick(pg, () => new Date(), o);
      await new Promise((r) => setTimeout(r, 200));
      expect(await pg.query('select status from game.ticks where world_id = $1', [id])).toEqual([{ status: 'open' }]);
      release();
      expect(await inFlight).toMatchObject({ ok: true, order: { forTick: 1 } });
      expect((await Promise.all([first, second])).map((r) => r.status).sort()).toEqual(['done', 'published']);
      expect(during).toEqual([2, 0]);
      E.build(twin, 'F18');
      E.advanceTick(twin);
      expect(packed((await loadWorld(pg, id)).state)).toBe(packed(twin));
      expect(await pg.query('select type, status from game.orders where world_id = $1 order by seq', [id])).toEqual([{ type: 'build', status: 'applied' }, { type: 'renameCompany', status: 'queued' }]);

      // Orders that come in while the week closes are each in one week or the other.
      const rush = await Promise.all([runTick(pg, () => new Date(), { ...o, onResolved: undefined }), ...Array.from({ length: 20 }, () => submit('setStockWeeks', { product: 'F18', weeks: 2 }))]);
      const weeks = await pg.query<{ for_tick: number; status: string }>(`select for_tick, status from game.orders where world_id = $1 and type = 'setStockWeeks'`, [id]);
      expect(rush[0].status).toBe('published');
      expect(weeks).toHaveLength(20);
      // All set the same thing, so the last of each week takes the place of those before it.
      const inWeek = (n: number): string[] => weeks.filter((w) => w.for_tick === n).map((w) => w.status).sort(), last = (n: number, status: string): string[] => (n ? [status, ...Array<string>(n - 1).fill('replaced')] : []);
      expect(inWeek(2).length + inWeek(3).length).toBe(20);
      expect(inWeek(2)).toEqual(last(inWeek(2).length, 'applied'));
      expect(inWeek(3)).toEqual(last(inWeek(3).length, 'queued'));
    } finally {
      await pg.query('delete from game.worlds where id = $1', [id]);
      await pg.close();
    }
  });
});
