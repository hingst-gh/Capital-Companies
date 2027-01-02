/** The grant reserve of an account on the real server: through the database, the tick job, the pages and the operator's commands. What it pays by itself is in `tests/grants.test.ts`. */
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { storeOrder } from '../src/db/orders.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld, loadWorld, readWorld, writeWorld } from '../src/db/worldRows.ts';
import { K } from '../src/data/constants.ts';
import { F } from '../src/data/finance.ts';
import { LAND } from '../src/data/land.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { createApp } from '../src/server/http/app.ts';
import { DEV_HEADER, signInFrom } from '../src/server/http/auth.ts';
import { runCommand } from '../src/server/operator/commands.ts';
import type { Command } from '../src/server/operator/commands.ts';
import { applyOrder } from '../src/server/orders/registry.ts';
import type { Args } from '../src/server/orders/registry.ts';
import { AWAY_TICKS } from '../src/server/tick/absence.ts';
import { runTick } from '../src/server/tick/run.ts';
import type { TickRun } from '../src/server/tick/run.ts';

const ORIGIN = 'https://play.example.com', T0 = Date.parse('2030-01-01T06:00:00Z'), FULL = F.restartWealth;
const LIMITS = { read: 1e6, order: 1e6, trade: 1e6, join: 1e6, signedOut: 1e6 };
let lite: PGlite, db: Db, dir: string, clock: number, faults: unknown[];
const now = (): Date => new Date(clock);
/** Every request goes to a server that has just been started, and the tick job keeps nothing between two weeks: what they know is in the database. */
async function ask(method: string, path: string, as: string, body?: unknown): Promise<{ status: number; body: any }> {
  const app = createApp({ db, worldId: 1, allowedOrigin: ORIGIN, now, limits: LIMITS, log: (_, e) => { faults.push(e); }, ...signInFrom({ DEV_SIGN_IN: '1' }).connect(db, 1) });
  const r = await app.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { origin: ORIGIN, [DEV_HEADER]: as, ...(body === undefined ? {} : { 'content-type': 'application/json' }) } });
  return { status: r.status, body: await r.json() };
}
const order = (as: string, name: string, args: unknown = {}) => ask('POST', '/orders', as, { name, args, clientId: randomUUID() });
const sent = async (as: string, name: string, args: unknown = {}): Promise<number> => { const r = await order(as, name, args); if (r.status !== 200) throw new Error(JSON.stringify(r.body)); return r.body.order.seq; };
const preview = async (as: string, name: string): Promise<any> => { const r = await ask('POST', '/preview', as, { preview: name, args: {} }); expect(r.status).toBe(200); return r.body.result; };
async function week(n = 1): Promise<Extract<TickRun, { status: 'published' }>> {
  for (;;) {
    const r = await runTick(db, now, { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: null });
    if (r.status !== 'published') throw new Error(JSON.stringify(r));
    if (!--n) return r;
  }
}
const signUp = async (): Promise<string> => (await db.query<{ id: string }>('insert into game.accounts default values returning id'))[0].id;
async function player(name: string): Promise<string> {
  const as = await signUp(), r = await ask('POST', '/join', as, { name });
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  return as;
}
const row = async (as: string): Promise<Record<string, any>> => (await db.query<Record<string, any>>('select * from game.accounts where id = $1', [as]))[0];
const world = async (): Promise<GameState> => (await loadWorld(db, 1)).state;
/** An account's company as the world's rows have it. */
async function mine(as: string, w?: GameState): Promise<GameState> { const { founder_id: id } = await row(as); return E.humansOf(w ?? await world()).find((c) => c.founder!.id === id)!; }
/** Takes all that somebody's company and founder have, as bad luck would. */
async function ruin(as: string): Promise<void> {
  const { id } = await mine(as);
  await db.tx(async (q) => {
    const { state, saved } = await readWorld(q, 1), c = E.companyById(state, id)!, cash = c.ledger.cash;
    if (cash > 0) E.post(c.ledger, { disposal: cash, cash: -cash }, c.cf, 'operating');
    c.personal.cash = 0;
    await writeWorld(q, state, saved);
  });
}
/** Closes the company with nothing left, and says what the next one got. */
async function restart(as: string): Promise<number> {
  await ruin(as);
  await sent(as, 'resetCompany', { injection: 0 });
  expect((await week()).rejected).toEqual([]);
  return (await mine(as)).founder!.run.grant ?? 0;
}
const back = (weeks: number): number => Math.floor((FULL * weeks) / K.grantRefillTicks);
const reserve = async (as: string): Promise<number> => { const r = (await preview(as, 'reset')).reserve.now; expect((await preview(as, 'wipe')).reserve.now).toBe(r); return r; };

beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); dir = mkdtempSync(join(tmpdir(), 'reserve-')); });
afterAll(async () => { await lite.close(); rmSync(dir, { recursive: true }); });
beforeEach(async () => {
  await lite.exec('drop schema if exists game cascade; drop schema if exists auth cascade; drop table if exists schema_migrations');
  await migrate(db);
  await createWorld(db, 1, E.newWorld(7));
  clock = T0 - 3_600_000; faults = [];
  await openFirstTick(db, 1, { cutoffAt: new Date(T0 - 30_000), resolvesAt: new Date(T0) });
});

describe('the grant reserve on the server', () => {
  it('pays a second restart only what has come back, through the tick job and a server that starts anew', async () => {
    const ann = await player('Ann'), ben = await player('Ben');
    expect(await reserve(ann)).toBe(FULL);
    expect(await restart(ann)).toBe(FULL); // drawn at the start of the week, which then passes
    expect(await reserve(ann)).toBe(back(1));
    await week(11);
    expect(await reserve(ann)).toBe(back(12));
    await ruin(ann);
    expect(await preview(ann, 'reset')).toMatchObject({ grant: back(12), reserve: { now: back(12), after: 0 } });
    expect(await preview(ann, 'wipe')).toMatchObject({ grant: back(12), start: { company: back(12), personal: 0 }, reserve: { now: back(12), after: 0 } });
    expect(await restart(ann)).toBe(back(12));
    expect(await reserve(ben)).toBe(FULL);
    E.assertSound(await world());
    expect(faults).toEqual([]);
  });

  const op = async (c: Command): Promise<string> => { const r = await runCommand(db, c, { worldId: 1, now, confirm: 'world-1' }); clock += 1000; return r.copy ?? ''; };
  const rejoinWorld = async (as: string): Promise<void> => { const r = await ask('POST', '/join', as, { name: 'Again' }); expect(r.status, JSON.stringify(r.body)).toBe(200); };
  /** Ann's reserve is what comes back in `weeks` weeks after one full grant, on the pages and in what a restart pays. */
  const holds = async (as: string, weeks: number): Promise<void> => {
    expect(await reserve(as)).toBe(back(weeks));
    expect(await restart(as)).toBe(back(weeks));
  };

  it('outlives a complete wipe, which draws on it for the new founder', async () => {
    const ann = await player('Ann');
    await restart(ann);
    const { founder_id: old } = await row(ann);
    await week(11); await ruin(ann);
    const shown = await preview(ann, 'wipe');
    await sent(ann, 'wipeAccount', { confirmName: 'Ann' });
    expect((await week()).rejected).toEqual([]);
    expect(await row(ann)).toMatchObject({ wipe_count: 1, grant_reserve: { missing: FULL, tick: 12 } });
    expect((await row(ann)).founder_id).not.toBe(old);
    const c = await mine(ann);
    expect(c.ledger.cash + c.personal.cash).toBeLessThanOrEqual(back(12));
    expect(shown.grant).toBe(back(12));
    expect(await reserve(ann)).toBeLessThan(back(1)); // slower after the second
  });

  it('outlives a freeze and the return from it', async () => {
    const ann = await player('Ann');
    await restart(ann);
    await db.query('update game.accounts set last_seen_tick = $2 where id = $1', [ann, 1 - AWAY_TICKS - 1]);
    expect((await week()).absent.frozen).toHaveLength(1);
    await week(3);
    expect((await ask('POST', '/rejoin', ann)).status).toBe(200);
    expect((await week()).absent.woken).toHaveLength(1);
    expect(await reserve(ann)).toBe(back(6));
    await ruin(ann); await sent(ann, 'resetCompany');
    await week();
    expect((await mine(ann)).founder!.run.grant).toBe(back(6));
  });

  it('stays with the account when the operator sends every player away, and goes on with the new founder', async () => {
    const ann = await player('Ann');
    await restart(ann);
    const { founder_id: old } = await row(ann);
    await op({ do: 'reset players' });
    expect(await row(ann)).toMatchObject({ founder_id: null, world_id: null, grant_reserve: { missing: FULL, tick: 0 } });
    await week(5); // the world goes on without her, and the reserve fills up
    await rejoinWorld(ann);
    expect((await row(ann)).founder_id).not.toBe(old);
    // Somebody else who joins or trades changes nothing about it, before the first week too.
    await player('Cleo');
    expect(await row(ann)).toMatchObject({ grant_reserve: { missing: FULL, tick: 0 } });
    await holds(ann, 6);
  });

  it('is full for everybody in a new world, also for who was sent away before', async () => {
    const ann = await player('Ann'), dan = await player('Dan');
    await restart(ann); await restart(dan);
    await op({ do: 'reset players' });
    await rejoinWorld(ann); // Dan stays away
    await week(2);
    expect(await reserve(ann)).toBeLessThan(FULL);
    await op({ do: 'reset world', seed: 3 });
    for (const as of [ann, dan]) { expect(await row(as)).toMatchObject({ founder_id: null, grant_reserve: null }); const r = await ask('POST', '/join', as, { name: as === ann ? 'Ann' : 'Dan' }); expect(r.status).toBe(200); }
    expect(await restart(ann)).toBe(FULL);
    expect([await reserve(ann), await reserve(dan)]).toEqual([back(1), FULL]);
  });

  it('goes back with a copy that gives the companies back, and stays as it is with one that does not', async () => {
    const ann = await player('Ann');
    await restart(ann);
    await op({ do: 'copy save', name: 'one' });
    await week(5);
    await restart(ann); // the second grant
    const now = (await row(ann)).grant_reserve, tick = (await world()).tick;
    const undo = await op({ do: 'copy restore', name: 'one', players: 'keep' });
    expect(await reserve(ann)).toBe(back(1));
    await week();
    expect(await reserve(ann)).toBe(back(2));
    await op({ do: 'copy restore', name: undo, players: 'keep' });
    expect((await row(ann)).grant_reserve).toEqual(now);
    const held = await reserve(ann);
    await op({ do: 'copy restore', name: 'one', players: 'detach' });
    expect((await row(ann)).grant_reserve.tick).toBe(1);
    expect(tick).toBeGreaterThan(1);
    await op({ do: 'reset players' });
    await rejoinWorld(ann);
    expect(await reserve(ann)).toBe(held);
  });

  it('stays as it is with a copy from before the accounts had one', async () => {
    const ann = await player('Ann');
    await restart(ann);
    await op({ do: 'copy save', name: 'old' });
    const [{ data }] = await db.query<{ data: Uint8Array }>(`select data from game.world_copies where name = 'old'`), p = JSON.parse(gunzipSync(data).toString());
    for (const a of p.accounts) delete a.grant_reserve;
    const text = JSON.stringify(p);
    await db.query(`update game.world_copies set data = $1, sha256 = $2 where name = 'old'`, [gzipSync(text), createHash('sha256').update(text).digest('hex')]);
    await week(3);
    await op({ do: 'copy restore', name: 'old', players: 'keep' });
    expect(await reserve(ann)).toBe(back(4));
  });

  it('comes from the world when an account is tied to a founder for the first time, and the account keeps it from then on', async () => {
    const as = await signUp();
    await db.tx(async (q) => {
      const { state, saved } = await readWorld(q, 1);
      state.account = { wipes: 0, grants: { missing: 519_167_00, recent: 519_167_00, tick: 0 } };
      await writeWorld(q, state, saved);
    });
    expect((await ask('POST', '/dev/claim', as)).status).toBe(200);
    expect(await reserve(as)).toBe(180_833_00);
    await op({ do: 'reset players' }); // at once, before a week has written it down
    expect((await row(as)).grant_reserve).toEqual({ missing: 519_167_00, recent: 519_167_00, tick: 0 });
    await rejoinWorld(as);
    expect(await reserve(as)).toBe(180_833_00);
    // An account that has a record of its own brings it along, whatever the founder had.
    await db.query(`update game.accounts set grant_reserve = '{"tick": 0, "recent": 70000000, "missing": 70000000}' where id = $1`, [as]);
    await week();
    expect(await reserve(as)).toBe(back(1));
  });

  it('starts in an old database from the grant each company has', async () => {
    const ann = await player('Ann'), ben = await player('Ben');
    await restart(ann);
    await week(3);
    // As the server left it before: nothing in the world, nothing with the account.
    await db.tx(async (q) => { await q.query('update game.accounts set grant_reserve = null'); const { state, saved } = await readWorld(q, 1); for (const c of E.humansOf(state)) delete c.account; await writeWorld(q, state, saved); });
    expect(await reserve(ann)).toBe(FULL);
    const sql = readFileSync(new URL('../src/db/migrations/013_grant_reserves.sql', import.meta.url), 'utf8');
    await db.query(sql.slice(sql.indexOf('update game.accounts')));
    expect(await reserve(ann)).toBe(back(4));
    expect(await reserve(ben)).toBe(FULL);
  });

  it('is not forgotten when its player trades before a week has passed', async () => {
    const ann = await player('Ann');
    await restart(ann); await op({ do: 'reset players' }); await rejoinWorld(ann); // the world's rows know nothing of it yet
    const key = E.shareBoard(await mine(ann)).find((x) => x.capRoom !== null)!.key;
    expect((await order(ann, 'buyShares', { key, n: 100 })).body.order?.status).toBe('applied');
    expect((await row(ann)).grant_reserve).toMatchObject({ missing: FULL, tick: 0 });
    expect(await reserve(ann)).toBe(back(1));
  });

  it('shows no player anything of another\'s', async () => {
    const ann = await player('Ann'), ben = await player('Ben');
    await restart(ann); await week();
    const r = (await row(ann)).grant_reserve, text = JSON.stringify([(await ask('GET', '/me', ben)).body, await preview(ben, 'reset'), await preview(ben, 'wipe'), (await ask('GET', `/companies/${(await mine(ann)).id}`, ben)).body]);
    expect(r.missing).toBe(FULL);
    expect(text).not.toContain('grant_reserve'); expect(text).not.toContain('"grants"');
    expect(await reserve(ben)).toBe(FULL);
  });

  it('refuses a second close while one waits, in the preview too', async () => {
    const ann = await player('Ann'), says = 'A close is already waiting for this company';
    expect((await preview(ann, 'reset')).refusal).toBeNull();
    await sent(ann, 'resetCompany');
    const r = await order(ann, 'resetCompany');
    expect([r.status, r.body.error]).toEqual([422, { code: 'order_refused', message: says }]);
    expect((await preview(ann, 'reset')).refusal).toBe(says);
    expect((await ask('POST', '/preview', ann, { order: 'resetCompany', args: {} })).body.result.refusal).toBe(says);
    const { id } = await mine(ann);
    expect((await week()).applied).toHaveLength(1);
    expect((await mine(ann)).founder!.resets).toHaveLength(1);
    expect((await mine(ann)).id).toBe(id);
    expect((await preview(ann, 'reset')).refusal).toBeNull();
    expect((await order(ann, 'resetCompany')).status).toBe(200);
  });
});

describe('passing money to a friend before each restart, as players on the server', () => {
  const usd = (c: number): string => `$${Math.round(c / 100).toLocaleString('en-US')}`;
  const paid = (w: GameState): number => w.gov!.grantsPaid ?? 0;
  /** Ann pays Ben `PRICE` for a tiny plot each time. The same is done to a copy of the world that only the engine ever touches. */
  async function setUp(plots: number) {
    const ann = await player('Ann'), ben = await player('Ben');
    for (const as of [ann, ben]) await sent(as, 'inject', { amount: (await mine(as)).personal.cash });
    for (let i = 0; i < plots; i++) await sent(ben, 'buyPlot', { city: 0, district: 'outskirts', units: LAND.minUnits });
    await week();
    for (const p of (await mine(ben)).plots!) await sent(ben, 'askForPlot', { id: p.id, price: K.startingPersonalCash });
    expect((await week()).rejected).toEqual([]);
    const offers = (await mine(ben)).plots!.map((p) => String(p.offerId)), twin = await world(), ids = [(await mine(ann)).id, (await mine(ben)).id];
    const wealth = (w: GameState): number => ids.reduce((a, id) => a + E.founderNetWorth(E.companyById(w, id)!), 0);
    return { ann, offers, twin, wealth, before: wealth(twin), engine: (type: string, args: Args) => applyOrder(E.companyById(twin, ids[0]), { type, args }) };
  }

  it('brings one grant less the friend\'s tax for 20 rounds in one week, as the engine alone says', async () => {
    const { ann, offers, twin, wealth, before, engine } = await setUp(20), { founder_id: founderId } = await row(ann), companyId = (await mine(ann)).id;
    let refused = 0;
    for (const id of offers) {
      await sent(ann, 'buyOffer', { id });
      if ((await order(ann, 'resetCompany')).status === 422) {
        refused++;
        // The order list takes one close a week. These go straight into the queue, as they could until now.
        await storeOrder(db, { worldId: 1, founderId, companyId, clientId: randomUUID(), type: 'resetCompany', args: {} }, '{}', twin.tick + 1, 'queued', now());
      }
      engine('buyOffer', { id }); engine('resetCompany', {});
    }
    expect(refused).toBe(19);
    const r = await week(), w = await world();
    E.advanceTick(twin);
    const gain = wealth(w) - before;
    console.log(`20 rounds in one week: ${r.applied.length} orders carried out, ${r.rejected.length} refused, grants paid ${usd(paid(w))}, the pair gains ${usd(gain)}`);
    expect([gain, paid(w)]).toEqual([wealth(twin) - before, paid(twin)]);
    expect(paid(w)).toBeLessThanOrEqual(FULL);
    expect(gain).toBeGreaterThan(340_000_00); expect(gain).toBeLessThan(360_000_00);
    E.assertSound(w);
  });

  it('brings only what has come back in the weeks that follow', async () => {
    const { ann, offers, twin, wealth, before, engine } = await setUp(6), grants: number[] = [];
    for (const id of offers) {
      await sent(ann, 'buyOffer', { id }); await sent(ann, 'resetCompany');
      engine('buyOffer', { id }); engine('resetCompany', {});
      await week();
      E.advanceTick(twin);
      const w = await world();
      expect([wealth(w), paid(w)]).toEqual([wealth(twin), paid(twin)]);
      grants.push(paid(w));
    }
    console.log(`6 rounds, one a week: grants paid in all ${grants.map(usd).join(', ')}; the pair gains ${usd(wealth(await world()) - before)}`);
    expect(grants[0]).toBeGreaterThan(0.99 * FULL);
    expect(grants[5] - grants[0]).toBeLessThanOrEqual(back(5));
  });
});
