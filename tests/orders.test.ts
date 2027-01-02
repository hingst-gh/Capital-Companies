/** The list of orders a server takes, and the queue they wait in. */
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { cancelOrder, MAX_ARGS, MAX_WAITING, stagedView, submitOrder } from '../src/db/orders.ts';
import type { NewOrder, Order, Taken } from '../src/db/orders.ts';
import { createWorld, loadWorld } from '../src/db/worldRows.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { handleOf } from '../src/server/orders/handles.ts';
import { applyOrder, argList, NO_LIFE, ORDER_TYPES, readArgs } from '../src/server/orders/registry.ts';
import type { Args } from '../src/server/orders/registry.ts';
import { fresh, named, NOT_AFTER, NOT_ORDERS, ORDERS } from './orderCases.ts';

/** What the engine's functions take that no player may send. */
const ENGINE_ONLY: Record<string, string[]> = { callBond: ['realm'], sellHeldBond: ['realm'], buyback: ['owner'] };

describe('the order registry', () => {
  it('has every order the engine takes from players, and nothing else', () => {
    expect(Object.keys(ORDER_TYPES).sort()).toEqual(Object.keys(ORDERS).sort());
    for (const name of NOT_ORDERS) expect(ORDER_TYPES).not.toHaveProperty(name);
    expect(Object.keys(ORDER_TYPES).filter((n) => ORDER_TYPES[n].when === 'immediate').sort()).toEqual(['buyBond', 'buyShares', 'finishNow', 'sellBond', 'sellShares', 'sourceNow']);
  });

  it.each(Object.keys(ORDERS))('%s: puts the arguments where the engine wants them', (name) => {
    const type = ORDER_TYPES[name];
    // The names come from the function itself: a new or moved argument shows up here.
    const params = /^function \w+\((.*?)\) \{/s.exec(type.act.toString().replace(/\/\*.*?\*\//gs, ''))![1].split(/,(?![^(]*\))/).map((p) => p.trim().split(/\s*=/)[0]).filter(Boolean).slice(1);
    const known = params.filter((p) => !ENGINE_ONLY[name]?.includes(p));
    expect(type.args).toHaveLength(known.length);
    type.args.forEach((a, i) => { if (typeof a === 'string') expect(a.replace('?', '')).toBe(known[i]); });
    for (const o of [ORDERS[name]].flat()) {
      const s = fresh(o), good = o.args(s), direct = E.cloneWorld(s);
      const args = readArgs(type, JSON.parse(JSON.stringify(named(type, good))));
      if (typeof args === 'string') throw new Error(args);
      expect(argList(type, args).slice(0, good.length)).toEqual(good);
      expect((type.act as (...a: unknown[]) => unknown)(s, ...argList(type, args))).toBeNull();
      expect((type.act as (...a: unknown[]) => unknown)(direct, ...good)).toBeNull();
      expect(JSON.stringify(s) === JSON.stringify(direct)).toBe(true);
    }
  });

  it('drops what is not described, the engine\'s own arguments among it', () => {
    const reset = { life: 'c1-0', give: 0.5, forced: true, weights: { workforce: 1, forced: true }, opts: { forced: true } };
    expect(readArgs(ORDER_TYPES.resetCompany, reset)).toEqual({ life: 'c1-0', give: 0.5, weights: { workforce: 1 } });
    expect(argList(ORDER_TYPES.resetCompany, reset)).toEqual([{ give: 0.5, weights: { workforce: 1 } }]);
    const bond = { face: 1, termTicks: 2, couponBp: 3, mode: 'all' };
    expect(argList(ORDER_TYPES.issueBond, { ...bond, budget: 9, 1: 9 })).toEqual([bond]);
    for (const name of ['callBond', 'sellHeldBond']) expect(argList(ORDER_TYPES[name], { id: 1, face: 2, realm: {} })).toEqual(name === 'callBond' ? [1, {}] : [1, 2]);
    const conditions = { minCouponBp: 1, worstGrade: 2, minFace: 3, maxFace: 4, maxTerm: 5, limit: 6, perIssuer: 7 };
    for (const get of [(a: Args) => argList(ORDER_TYPES.setBondOrder, a)[0], (a: Args) => (readArgs(ORDER_TYPES.setBondOrder, a) as Args).order]) {
      expect(get({ order: { ...conditions, spent: -9 } })).toEqual(conditions);
      expect(get({ order: null })).toBeNull();
    }
    const takes = [{ id: 1, tenure: 'buy', fee: 9 }];
    expect(readArgs(ORDER_TYPES.reviewSurvey, { takes })).toEqual({ takes: [{ id: 1, tenure: 'buy' }] });
    expect(argList(ORDER_TYPES.reviewSurvey, { takes })).toEqual([[{ id: 1, tenure: 'buy' }], {}]);
    expect(argList(ORDER_TYPES.buyback, { n: 1, premium: 0.1, owner: {} })).toEqual([1, 0.1, {}]);
    expect(argList(ORDER_TYPES.build, { recipe: 'F18' })).toEqual(['F18', undefined, {}]);
  });

  it('refuses arguments that are missing or that JSON cannot carry', () => {
    const { setAskPrice, resetCompany, borrow, setBondOrder, reviewSurvey } = ORDER_TYPES;
    expect(readArgs(setAskPrice, { product: 'F18', price: null })).toEqual({ product: 'F18', price: null });
    for (const bad of [null, [], 'x', undefined]) expect(readArgs(borrow, bad)).toMatch(/object/);
    expect(readArgs(borrow, {})).toMatch(/amount/);
    expect(readArgs(borrow, Object.create({ amount: 5 }))).toMatch(/amount/);
    for (const amount of [{}, [1], JSON.parse('1e999'), NaN]) expect(readArgs(borrow, { amount })).toMatch(/cannot be read/);
    expect(readArgs(reviewSurvey, {})).toEqual({});
    for (const takes of [5, null, {}, [5], [[]], [{ id: 1, tenure: {} }]]) expect(readArgs(reviewSurvey, { takes })).toMatch(/cannot be read/);
    expect(readArgs(reviewSurvey, { takes: [{ id: 1 }] })).toMatch(/tenure/);
    expect(readArgs(setBondOrder, {})).toMatch(/order/);
    for (const order of [5, [], 'x']) expect(readArgs(setBondOrder, { order })).toMatch(/cannot be read/);
    for (const weights of [5, null, { workforce: {} }]) expect(readArgs(resetCompany, { weights, life: 'c1-0' })).toMatch(/cannot be read/);
    for (const [type, args] of [[resetCompany, { give: 0.5 }], [ORDER_TYPES.wipeAccount, { confirmName: 'Us' }]] as const) for (const more of [{}, { life: undefined }, Object.create({ life: 'c1-0' })]) expect(readArgs(type, Object.assign(more, args))).toBe(NO_LIFE);
  });

  it('refuses names that are no queued order, whatever they are', () => {
    const s = E.newGame(1, { rivals: false });
    for (const type of ['injectForShares', 'payDividendProRata', 'constructor', '__proto__', 'buyShares', 'advanceTick']) expect(applyOrder(s, { type, args: {} })).toBe('There is no such order');
    expect(applyOrder(undefined, { type: 'payTaxes', args: {} })).toMatch(/no longer/);
  });
});

const CUTOFF = new Date('2030-01-01T06:00:00Z'), BEFORE = new Date(+CUTOFF - 1000), LATE = CUTOFF;
let lite: PGlite, db: Db, game: GameState, you: string, founder: string;
beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); });
afterAll(async () => { await lite.close(); });
const newWorld = async (): Promise<void> => {
  await lite.exec('drop schema if exists game cascade; drop schema if exists auth cascade; drop table if exists schema_migrations');
  await migrate(db);
  game = E.newGame(1);
  you = E.keyOf(game); founder = game.founder!.id;
  await createWorld(db, 1, game);
  await db.query('insert into game.ticks (world_id, number, cutoff_at, resolves_at) values (1, 1, $1, $2)', [CUTOFF, new Date(+CUTOFF + 30_000)]);
};
const order = (type: string, args: unknown, rest: Partial<NewOrder> = {}): NewOrder => ({ worldId: 1, founderId: founder, companyId: you, clientId: randomUUID(), type, args, ...rest });
const taken = (r: Taken): Order => { if (!r.ok) throw new Error(r.error); return r.order; };
const send = async (type: string, args: unknown, now = BEFORE): Promise<Order> => taken(await submitOrder(db, order(type, args), now));
const count = async (): Promise<number> => (await db.query<{ n: number }>('select count(*)::int as n from game.orders'))[0].n;

describe('sending an order', () => {
  beforeEach(newWorld);
  it.each(NOT_AFTER)('refuses $order while $waits waits, until that is taken back or dealt with', async ({ order: name, waits, says }) => {
    const args = (n: string) => named(ORDER_TYPES[n], [ORDERS[n]].flat()[0].args(game)), first = order(waits, args(waits)), had = taken(await submitOrder(db, first, BEFORE));
    const empty = name === 'wipeAccount' ? args(name) : named(ORDER_TYPES[name], []);
    for (const sent of [args(name), empty]) expect(await submitOrder(db, order(name, sent), BEFORE)).toEqual({ ok: false, code: 'order_refused', error: says });
    // While the week is being resolved it would be for the next one, and the player has not seen the new company yet.
    expect(await submitOrder(db, order(name, empty), LATE)).toEqual({ ok: false, code: 'order_refused', error: says });
    expect(await count()).toBe(1);
    expect(taken(await submitOrder(db, first, BEFORE))).toEqual(had); // the same one sent twice is no second one
    taken(await cancelOrder(db, { worldId: 1, founderId: founder, seq: had.seq }, BEFORE));
    const again = await send(name, empty);
    await db.query(`update game.orders set status = 'applied', applied_tick = 1 where seq = $1`, [again.seq]);
    await send(name, empty, LATE);
    expect(Object.values(ORDER_TYPES).flatMap((t) => Object.keys(t.notAfter ?? {}))).toHaveLength(NOT_AFTER.length);
  });
  it('stores it for the open week with only the arguments it takes', async () => {
    const o = order('build', { recipe: 'F18', city: 0, tenure: 'rent', forced: true });
    expect(taken(await submitOrder(db, o, BEFORE))).toEqual({
      seq: 1, worldId: 1, founderId: founder, companyId: you, clientId: o.clientId, forTick: 1, type: 'build', args: { recipe: 'F18', city: 0, tenure: 'rent' },
      source: 'player', status: 'queued', reason: null, receivedAt: BEFORE, appliedTick: null, replacedBy: null, life: 0,
    });
  });

  it('sent twice is one order, but an id cannot be used for another', async () => {
    const o = order('borrow', { amount: 1000 }), first = taken(await submitOrder(db, o, BEFORE));
    expect(taken(await submitOrder(db, o, LATE))).toEqual(first);
    expect(taken(await submitOrder(db, { ...o, clientId: o.clientId.toUpperCase() }, BEFORE))).toEqual(first);
    expect(await submitOrder(db, { ...o, args: { amount: 2000 } }, BEFORE)).toMatchObject({ ok: false, error: expect.stringMatching(/already/) });
    expect(await count()).toBe(1);
  });

  it('from the cutoff on, or once the week has closed, is for the next week', async () => {
    expect((await send('payTaxes', {}, BEFORE)).forTick).toBe(1);
    expect((await send('payTaxes', {}, LATE)).forTick).toBe(2);
    for (const status of ['closed', 'held', 'published']) {
      await db.query('update game.ticks set status = $1', [status]);
      expect((await send('payTaxes', {}, BEFORE)).forTick).toBe(2);
    }
  });

  it('goes by the clock of the database when no time is given', async () => {
    expect(taken(await submitOrder(db, order('payTaxes', {}))).forTick).toBe(1); // years ahead of the cutoff
    await db.query("update game.ticks set cutoff_at = now() - interval '1 second'");
    expect(taken(await submitOrder(db, order('payTaxes', {}))).forTick).toBe(2);
  });

  it('is refused with a sentence when it is not a proper order', async () => {
    const no = async (o: NewOrder, why: RegExp): Promise<void> => expect(await submitOrder(db, o, BEFORE)).toMatchObject({ ok: false, error: expect.stringMatching(why) });
    await no(order('constructor', {}), /no such order/);
    await no(order(5 as unknown as string, {}), /no such order/);
    await no(order('payDividendProRata', { amount: 5 }), /no such order/);
    await no(order('buyShares', { key: 'x', n: 5 }), /at once/);
    await no(order('borrow', [5]), /object/);
    await no(order('borrow', { amount: 5 }, { clientId: 'x' }), /id/);
    await no(order('renameCompany', { name: 'x'.repeat(MAX_ARGS) }), /too long/);
    await no(order('borrow', { amount: 5 }, { companyId: E.keyOf(game.rivals![0]) }), /not your company/);
    await no(order('borrow', { amount: 5 }, { founderId: 'somebody' }), /not your company/);
    expect(await count()).toBe(0);
    await db.query('delete from game.ticks');
    await expect(submitOrder(db, order('payTaxes', {}), BEFORE)).rejects.toThrow(/no week open/);
  });

  it('is refused when too many are waiting', async () => {
    await db.query(`insert into game.orders (world_id, founder_id, company_id, client_id, for_tick, type, args) select 1, $3, $1, gen_random_uuid(), 1, 'payTaxes', '{}' from generate_series(1, $2::int)`, [you, MAX_WAITING - 1, founder]);
    const last = await send('payTaxes', {});
    expect(await submitOrder(db, order('payTaxes', {}), BEFORE)).toMatchObject({ ok: false, error: expect.stringMatching(/500/) });
    await cancelOrder(db, { worldId: 1, founderId: founder, seq: last.seq }, BEFORE);
    await send('payTaxes', {});
  });
});

describe('cancelling an order', () => {
  beforeEach(newWorld);
  const cancel = (seq: number, now = BEFORE, founderId = founder): Promise<Taken> => cancelOrder(db, { worldId: 1, founderId, seq }, now);

  it('works until the cutoff of its week', async () => {
    const a = await send('payTaxes', {}), b = await send('payTaxes', {}), next = await send('payTaxes', {}, LATE);
    expect(taken(await cancel(a.seq)).status).toBe('cancelled');
    expect(taken(await cancel(a.seq, LATE)).status).toBe('cancelled');
    expect(await cancel(b.seq, LATE)).toMatchObject({ ok: false, error: expect.stringMatching(/closed/) });
    expect(taken(await cancel(next.seq, LATE)).status).toBe('cancelled');
    await db.query("update game.ticks set status = 'closed'");
    expect((await cancel(b.seq)).ok).toBe(false);
  });

  it('is only for one\'s own orders that are still waiting', async () => {
    const a = await send('payTaxes', {});
    for (const seq of [99, NaN, 1.5, 1e300]) expect((await cancel(seq)).ok).toBe(false);
    expect((await cancel(a.seq, BEFORE, 'somebody')).ok).toBe(false);
    await db.query("update game.orders set status = 'applied', applied_tick = 1");
    expect(await cancel(a.seq)).toMatchObject({ ok: false, error: expect.stringMatching(/dealt with/) });
  });
});

describe('the staged view', () => {
  beforeEach(newWorld);
  it('shows the company as its waiting orders would leave it, and which are refused', async () => {
    await send('build', { recipe: 'F18', city: 0 });
    const no = await send('borrow', { amount: 1e13 });
    await send('renameCompany', { name: 'Later Name' }, LATE);
    const dropped = await send('renameCompany', { name: 'Never' });
    await cancelOrder(db, { worldId: 1, founderId: founder, seq: dropped.seq }, BEFORE);
    const { state } = await loadWorld(db, 1), before = structuredClone(state), direct = E.cloneWorld(state);
    expect(E.build(direct, 'F18', 0)).toBeNull();
    const why = E.borrow(direct, 1e13);
    expect(E.renameCompany(direct, 'Later Name')).toBeNull();
    const view = await stagedView(db, state, { worldId: 1, companyId: you });
    expect(view.refused).toEqual([{ seq: no.seq, type: 'borrow', error: why }]);
    // The building that is only ordered goes by a handle, so the company's own count does not move.
    direct.facilities.at(-1)!.id = handleOf(1); direct.nextFacilityId = state.nextFacilityId;
    expect(view.company).toEqual(direct);
    expect(state).toEqual(before);
    expect(await db.query("select 1 from game.orders where status = 'queued'")).toHaveLength(3);
  });

  it('starts again without an order that throws halfway', async () => {
    const registry = { ...ORDER_TYPES, spoil: { when: 'queued' as const, args: [], act: (c: GameState) => { c.ledger.cash += 5; throw new Error('secret'); } } };
    await send('renameCompany', { name: 'First' });
    const bad = taken(await submitOrder(db, order('spoil', {}), BEFORE, registry));
    await send('build', { recipe: 'F18' });
    const { company, refused } = await stagedView(db, (await loadWorld(db, 1)).state, { worldId: 1, companyId: you }, registry);
    expect(refused).toEqual([{ seq: bad.seq, type: 'spoil', error: 'This order could not be carried out' }]);
    E.assertBalanced(company.ledger);
    expect([company.name, company.facilities.length]).toEqual(['First', 1]);
  });
});
