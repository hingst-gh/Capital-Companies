/** Orders that wait while the company they were given for comes to an end: each dies with it, and the founder's next company is left alone. Through the database, the pages and the tick job. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { FROZEN, GONE } from '../src/db/orders.ts';
import type { Order } from '../src/db/orders.ts';
import { closeTick, openFirstTick } from '../src/db/ticks.ts';
import { createWorld, loadWorld, readWorld, writeWorld } from '../src/db/worldRows.ts';
import { F, SHARE } from '../src/data/finance.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { createApp } from '../src/server/http/app.ts';
import { DEV_HEADER, signInFrom } from '../src/server/http/auth.ts';
import { ORDER_TYPES } from '../src/server/orders/registry.ts';
import { AWAY_TICKS } from '../src/server/tick/absence.ts';
import { resolveWeek } from '../src/server/tick/resolve.ts';
import { runTick } from '../src/server/tick/run.ts';
import { BAD_LIVES, fresh, named, ORDERS } from './orderCases.ts';

const ORIGIN = 'https://play.example.com', T0 = Date.parse('2030-01-01T06:00:00Z'), LIMITS = { read: 1e6, order: 1e6, trade: 1e6, join: 1e6, signedOut: 1e6 };
let lite: PGlite, db: Db, dir: string, clock: number, faults: unknown[];
const now = (): Date => new Date(clock);
async function ask(method: string, path: string, as: string, body?: unknown): Promise<{ status: number; body: any }> {
  const app = createApp({ db, worldId: 1, allowedOrigin: ORIGIN, now, limits: LIMITS, log: (_, e) => { faults.push(e); }, ...signInFrom({ DEV_SIGN_IN: '1' }).connect(db, 1) });
  const r = await app.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { origin: ORIGIN, [DEV_HEADER]: as, ...(body === undefined ? {} : { 'content-type': 'application/json' }) } });
  return { status: r.status, body: await r.json() };
}
/** An order that ends the company is for the one of the player's page, unless it says otherwise. */
const send = async (as: string, name: string, args: object = {}) => ask('POST', '/orders', as, { name, args: { ...(ORDER_TYPES[name].life ? { life: await lifeOn(as) } : {}), ...args }, clientId: randomUUID() });
const lifeOn = async (as: string): Promise<string> => (await ask('GET', '/me', as)).body.view.me.company.life;
const sent = async (as: string, name: string, args: object = {}): Promise<number> => { const r = await send(as, name, args); expect(r.status, JSON.stringify(r.body)).toBe(200); expect(r.body.wouldRefuse ?? null).toBeNull(); return r.body.order.id; };
/** Resolves a week, and says why orders were refused in it. */
async function week(): Promise<Record<number, string>> {
  const r = await runTick(db, now, { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: null });
  if (r.status !== 'published') throw new Error(JSON.stringify(r));
  return Object.fromEntries(r.rejected.map((x) => [x.seq, x.reason]));
}
async function player(name: string): Promise<string> {
  const as = (await db.query<{ id: string }>('insert into game.accounts default values returning id'))[0].id, r = await ask('POST', '/join', as, { name });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return as;
}
const founderOf = async (as: string): Promise<string> => (await db.query<{ id: string }>('select founder_id as id from game.accounts where id = $1', [as]))[0].id;
const mine = async (as: string): Promise<GameState> => { const id = await founderOf(as); return E.humansOf((await loadWorld(db, 1)).state).find((c) => c.founder!.id === id)!; };
/** Changes the world between two weeks. */
async function change(...who: [...string[], (...c: GameState[]) => void]): Promise<void> {
  const act = who.pop() as (...c: GameState[]) => void, ids = await Promise.all((who as string[]).map(founderOf));
  await db.tx(async (q) => { const { state, saved } = await readWorld(q, 1); act(...ids.map((id) => E.humansOf(state).find((c) => c.founder!.id === id)!)); E.assertSound(state); await writeWorld(q, state, saved); });
}
/** What became of an order, as its player's own list has it. */
const fate = async (as: string, seq: number): Promise<any> => (await ask('GET', '/orders', as)).body.orders.find((o: any) => o.id === seq);
const closes = (c: GameState): number => c.founder!.resets.length;
/** Ben's company goes public, mostly in the hands of investors, and Ann gets the money and half of the shares that a takeover takes. */
const forSale = (ann: string, ben: string): Promise<void> => change(ann, ben, (a, b) => {
  for (const p of [a, b]) { p.personal.cash += 900_000_000_00; E.post(p.ledger, { cash: 40_000_000_00, paidIn: -40_000_000_00 }, p.cf, 'financing'); }
  const x = E.listingOf(b)!, all = 1_000_000 * SHARE, part = 0.48 * all, own = 0.3 * all, pool = all - part - own, cost = (k: number): number => (k / SHARE) * 20_00, book = E.portfolioOf(a);
  Object.assign(x, { public: true, shares: all, held: { founder: own, pool, personal: part }, poolCost: cost(pool) });
  E.worldOf(b).capital!.pool.contributed += x.poolCost;
  book.shares[E.keyOf(b)] = { n: part, cost: cost(part) }; book.bought += cost(part);
  for (const p of [a, b]) E.reprice(p, E.listingOf(p)!);
});
async function buyOut(ann: string, ben: string): Promise<void> {
  const key = E.keyOf(await mine(ben));
  await sent(ann, 'buyShares', { key, n: 30_000 * SHARE, confirmTakeover: true, credit: 1e12 });
}
/** Ben's company has owed more than it is worth for so long that it is wound up with the next week. */
const sink = (ben: string): Promise<void> => change(ben, (b) => {
  const c = b.ledger.cash;
  E.post(b.ledger, { disposal: c + 500_000_00, cash: -c, overdraft: -500_000_00 }, b.cf, 'operating');
});

beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); dir = mkdtempSync(join(tmpdir(), 'orphans-')); });
afterAll(async () => { await lite.close(); rmSync(dir, { recursive: true }); });
beforeEach(async () => {
  await lite.exec('drop schema if exists game cascade; drop schema if exists auth cascade; drop table if exists schema_migrations');
  await migrate(db);
  await createWorld(db, 1, E.newWorld(7));
  clock = T0 - 3_600_000; faults = [];
  await openFirstTick(db, 1, { cutoffAt: new Date(T0 - 30_000), resolvesAt: new Date(T0) });
});

describe('orders that wait when their company ends', () => {
  it('a close dies in a takeover, and the company that the seller starts stays', async () => {
    const ann = await player('Ann'), ben = await player('Ben');
    await forSale(ann, ben);
    const close = await sent(ben, 'resetCompany'), name = await sent(ben, 'renameCompany', { name: 'Ben Two' });
    await buyOut(ann, ben);
    const next = await mine(ben);
    expect(closes(next)).toBe(1);
    // The player reads it before the week comes, and may close the new company, which the dead order does not stand in the way of.
    expect((await ask('POST', '/preview', ben, { order: 'resetCompany', args: { life: await lifeOn(ben) } })).body.result).toMatchObject({ refusal: null });
    const given = await sent(ben, 'setAutoCredit', { cents: 0 });
    expect(await week()).toEqual({ [close]: GONE, [name]: GONE });
    expect(await fate(ben, close)).toMatchObject({ status: 'rejected', reason: GONE });
    expect(await fate(ben, given)).toMatchObject({ status: 'applied' });
    const c = await mine(ben);
    expect([closes(c), c.founder!.run.startTick, c.name]).toEqual([1, next.founder!.run.startTick, next.name]);
    expect(closes(await mine(ann))).toBe(0);
    expect(faults).toEqual([]);
  });

  it('a close given after the takeover is for the new company, with the dead one still on the list', async () => {
    const ann = await player('Ann'), ben = await player('Ben');
    await forSale(ann, ben);
    const dead = await sent(ben, 'resetCompany');
    await buyOut(ann, ben);
    const good = await sent(ben, 'resetCompany');
    expect((await send(ben, 'resetCompany')).body).toMatchObject({ error: { message: 'A close is already waiting for this company' } });
    expect(await week()).toEqual({ [dead]: GONE });
    expect(await fate(ben, good)).toMatchObject({ status: 'applied' });
    expect(closes(await mine(ben))).toBe(2);
  });

  it('a wipe dies in a takeover', async () => {
    const ann = await player('Ann'), ben = await player('Ben');
    await forSale(ann, ben);
    const wipe = await sent(ben, 'wipeAccount', { confirmName: 'Ben' }), id = await founderOf(ben);
    await buyOut(ann, ben);
    expect(await week()).toEqual({ [wipe]: GONE });
    expect(await founderOf(ben)).toBe(id);
    expect((await mine(ben)).personal.cash).toBeGreaterThan(2_000_000_00);
  });

  it('a close given while the week is resolved dies when the company fails in that week', async () => {
    const ben = await player('Ben');
    await sink(ben);
    for (let n = 1; n < F.defaultWeeks + F.windUpWeeks; n++) expect(await week()).toEqual({});
    expect(closes(await mine(ben))).toBe(0);
    expect(await closeTick(db, 1, (await loadWorld(db, 1)).state.tick + 1, now())).toBe(true);
    const close = await sent(ben, 'resetCompany'), name = await sent(ben, 'renameCompany', { name: 'Ben Two' });
    expect(await week()).toEqual({}); // they are for the week after
    const next = await mine(ben);
    expect(next.founder!.resets).toMatchObject([{ forced: true }]);
    expect(await week()).toEqual({ [close]: GONE, [name]: GONE });
    const c = await mine(ben);
    expect([closes(c), c.founder!.run.startTick]).toEqual([1, next.founder!.run.startTick]);
  });

  it('after the player\'s own close the other orders of the week, and those of the next, are for the company it starts', async () => {
    const ben = await player('Ben');
    await sent(ben, 'resetCompany');
    const name = await sent(ben, 'renameCompany', { name: 'Ben Two' });
    await closeTick(db, 1, 1, now());
    const later = await sent(ben, 'renameCompany', { name: 'Ben Three' });
    expect(await week()).toEqual({});
    expect([closes(await mine(ben)), (await mine(ben)).name]).toEqual([1, 'Ben Two']);
    expect(await week()).toEqual({});
    expect((await mine(ben)).name).toBe('Ben Three');
    expect([await fate(ben, name), await fate(ben, later)]).toMatchObject([{ status: 'applied' }, { status: 'applied' }]);
  });

  it('an order that follows a wipe never reaches the founder who starts over', async () => {
    const ben = await player('Ben'), id = await founderOf(ben);
    await sent(ben, 'wipeAccount', { confirmName: 'Ben' });
    await closeTick(db, 1, 1, now());
    expect((await send(ben, 'resetCompany')).body).toMatchObject({ error: { message: 'Starting over completely is already waiting for this company' } });
    const late = await sent(ben, 'setAutoCredit', { cents: 0 });
    expect(await week()).toEqual({});
    expect(await founderOf(ben)).not.toBe(id);
    expect(await week()).toEqual({ [late]: 'The company is no longer there' });
  });

  it('a close is refused when the company stands still, and does not come back with the player', async () => {
    const ben = await player('Ben');
    const close = await sent(ben, 'resetCompany');
    await db.query('update game.accounts set last_seen_tick = $2 where founder_id = $1', [await founderOf(ben), -AWAY_TICKS - 5]);
    expect(await week()).toEqual({ [close]: FROZEN });
    expect((await ask('POST', '/rejoin', ben)).status).toBe(200);
    expect(await week()).toEqual({});
    expect(closes(await mine(ben))).toBe(0);
    expect(await fate(ben, close)).toMatchObject({ status: 'rejected', reason: FROZEN });
  });

  it('an old page cannot close or wipe the company that came after the one it shows', async () => {
    const ann = await player('Ann'), ben = await player('Ben'), args = { resetCompany: {}, wipeAccount: { confirmName: 'Ben' } } as const;
    const served = async (as: string): Promise<string> => {
      const view = (await ask('GET', '/me', as)).body.view.me.company.life, of = async (preview: string) => (await ask('POST', '/preview', as, { preview, args: {} })).body.result.life;
      expect([await of('reset'), await of('wipe')]).toEqual([view, view]);
      return view;
    };
    await forSale(ann, ben);
    const old = await served(ben);
    await buyOut(ann, ben);
    const life = await served(ben), closed = async () => (await db.query<{ n: number }>('select count(*)::int as n from game.orders where founder_id = $1', [await founderOf(ben)]))[0].n;
    expect(life).not.toBe(old);
    for (const name of ['resetCompany', 'wipeAccount'] as const) {
      const bad = [{ life: old, code: 'order_refused', says: GONE }, ...BAD_LIVES(life, await served(ann))];
      for (const x of bad) {
        const r = await send(ben, name, { ...args[name], life: x.life });
        expect([r.status >= 400, r.body.error?.code, r.body.error?.message], `${name} ${JSON.stringify(x.life)}`).toEqual([true, x.code, x.says]);
        const p = (await ask('POST', '/preview', ben, { order: name, args: { ...args[name], life: x.life } })).body;
        expect(p.result?.refusal ?? p.error.message).toBe(x.says);
      }
      expect(await closed()).toBe(0);
    }
    for (const name of ['reset', 'wipe']) expect((await ask('POST', '/preview', ben, { preview: name, args: { life: old } })).body.result).toMatchObject({ refusal: GONE, refusalKind: 'life', life });
    const close = await sent(ben, 'resetCompany', { life });
    expect(await served(ben)).toBe(life); // the company there is, not the one the waiting close will start
    expect(await week()).toEqual({});
    expect(await fate(ben, close)).toMatchObject({ status: 'applied' });
    // After a wipe, which begins the count again, an old page is of another company still.
    const first = await served(ann);
    await sent(ann, 'wipeAccount', { confirmName: 'Ann', life: first });
    expect(await week()).toEqual({});
    expect((await send(ann, 'resetCompany', { life: first })).body.error.message).toBe(GONE);
    await sent(ann, 'resetCompany', { life: await served(ann) });
    expect(faults).toEqual([]);
  });

  it('the migration marks what already waits for the open week, and no page shows the mark', async () => {
    const ben = await player('Ben'), seq = await sent(ben, 'resetCompany'), life = async () => (await db.query<{ life: number | null }>('select life from game.orders where seq = $1', [seq]))[0].life;
    expect(await fate(ben, seq)).toMatchObject({ args: { life: await lifeOn(ben) } }); // only what they sent themselves
    expect(await fate(ben, seq)).not.toHaveProperty('life');
    await db.query('update game.orders set life = null');
    const sql = readFileSync(new URL('../src/db/migrations/014_order_lives.sql', import.meta.url), 'utf8');
    await lite.exec(sql.slice(sql.indexOf('update game.orders')));
    expect(await life()).toBe(0);
  });
});

describe('every order that waits', () => {
  const queued = Object.entries(ORDERS).filter(([type]) => ORDER_TYPES[type].when === 'queued');
  it.each(queued)('%s is refused for the company that follows a failure', async (type, cases) => {
    for (const o of [cases].flat()) {
      const s = fresh(o), args = JSON.parse(JSON.stringify(named(ORDER_TYPES[type], o.args(s))));
      const order = { seq: 1, worldId: 1, founderId: s.founder!.id, companyId: E.keyOf(s), clientId: '', forTick: s.tick + 1, type, args, source: 'player', status: 'queued', reason: null, receivedAt: new Date(0), appliedTick: null, replacedBy: null, life: 0 } as Order;
      const run = (state: GameState) => resolveWeek(async () => ({ state: E.cloneWorld(state), saved: null as never }), [order], ORDER_TYPES);
      expect(await run(s), type).toMatchObject({ ok: true, applied: [1], rejected: [] });
      E.windUpPlayer(s);
      expect(await run(s), type).toMatchObject({ ok: true, applied: [], rejected: [{ seq: 1, reason: GONE }] });
    }
  });
});
