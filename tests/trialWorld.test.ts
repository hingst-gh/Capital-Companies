/**
 * `trialWorld` shares the figures of closed months with the world it copies, so nothing may ever write to them. Here they are frozen, which
 * makes a write throw, while everything the server does on such a copy is done: each result has to be that of a full copy, to the byte, and the world stays as it was.
 */
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accountsForFounders } from '../src/db/accounts.ts';
import { pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { lifeMark, stagedView, submitOrder } from '../src/db/orders.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld } from '../src/db/worldRows.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { carryOut, ORDER_TYPES, readArgs, SYSTEM_ORDERS } from '../src/server/orders/registry.ts';
import type { Args } from '../src/server/orders/registry.ts';
import { orderEffect } from '../src/server/previews.ts';
import { rejoin } from '../src/server/rejoin.ts';
import { companyStatements, meView, PAST, pastStatements, playerView, publicView } from '../src/server/views/index.ts';
import { byName, packed, pair } from './freezeWorld.ts';
import { freezeBooks, frozenFigures } from './frozenBooks.ts';
import { fresh, named, ORDERS, SYSTEM_CASES } from './orderCases.ts';
import type { Order } from './orderCases.ts';

const text = (x: unknown): string => JSON.stringify(x);
/** Everybody's company, one frozen: two with two years of books and one new. */
let PAIR: GameState;
beforeAll(() => {
  PAIR = pair();
  expect(E.joinWorld(PAIR, { name: 'Cat' })).toEqual(expect.any(Object));
  E.advance(PAIR, 5);
  expect(E.freezeCompany(PAIR, E.keyOf(byName(PAIR, 'Ben')))).toBeNull();
  expect(E.humansOf(PAIR).map((c) => [E.nameOf(c), !!c.frozen, c.history.length > 24])).toEqual([['Ann', false, true], ['Ben', true, true], ['Cat', false, false]]);
  freezeBooks(PAIR);
}, 120_000);
/** Does the same on a copy that shares and on a full one. */
function both(s: GameState, act: (c: GameState) => unknown, c = s, weeks = 0): unknown {
  freezeBooks(s);
  const before = packed(s), shares = E.trialWorld(c), whole = E.cloneWorld(c), [a, b] = [shares, whole].map(act);
  expect(text(a)).toBe(text(b));
  const [x, y] = [shares, whole].map((w) => E.worldOf(w) as GameState);
  expect(packed(x)).toBe(packed(y));
  for (let i = 0; i < weeks; i++) { E.advanceTick(x); E.advanceTick(y); freezeBooks(x); }
  if (weeks) expect(packed(x)).toBe(packed(y));
  expect(packed(s)).toBe(before);
  return a;
}

describe('with the books of closed months frozen', () => {
  it('a write to them throws, and the copy has them and not its own', () => {
    expect(frozenFigures(PAIR)).toBeGreaterThan(5_000);
    const t = E.trialWorld(PAIR);
    expect(t.history[1].ledger).toBe(PAIR.history[1].ledger);
    expect(() => { t.history[1].ledger.cash++; }).toThrow(TypeError);
    expect(t.history[1]).not.toBe(PAIR.history[1]);
    expect(E.cloneWorld(PAIR).history[1].ledger).not.toBe(PAIR.history[1].ledger);
  });

  const cases = Object.entries(ORDERS).flatMap(([name, o]) => [o].flat().map((x, i): [string, string, Order] => [`${name} ${i + 1}`, name, x]));
  it('there is a case for every order', () => { expect([...new Set(cases.map(([, name]) => name))].sort()).toEqual(Object.keys(ORDER_TYPES).sort()); });
  it.each(cases)('%s, its effect looked at, and six weeks after it', (_, name, o) => {
    const s = fresh(o), type = ORDER_TYPES[name], args = readArgs(type, named(type, o.args(s))) as Args;
    expect(args).toEqual(expect.any(Object));
    // Two more people, one of whom stays away.
    for (const other of ['Beth', 'Carl']) expect(E.joinWorld(s, { name: other })).toEqual(expect.any(Object));
    expect(E.freezeCompany(s, E.keyOf(byName(s, 'Carl')))).toBeNull();
    both(s, (c) => orderEffect(type, c, args));
    expect(both(s, (c) => carryOut(type, c, args), s, 6)).toBeNull();
  });
  it.each(Object.keys(SYSTEM_CASES))('%s, and six weeks after it', (name) => {
    const s = fresh(SYSTEM_CASES[name]);
    expect(both(s, (c) => carryOut(SYSTEM_ORDERS[name], c, {}), E.humansOf(s).at(-1)!, 6)).toBeNull();
  });
  it('wiping, resetting, freezing and waking a company with two years of books, public and owned by others', () => {
    const ann = PAIR, ben = byName(PAIR, 'Ben');
    expect(both(PAIR, (c) => carryOut(ORDER_TYPES.wipeAccount, c, { confirmName: 'Ann' }), ann, 6)).toBeNull();
    expect(both(PAIR, (c) => carryOut(ORDER_TYPES.resetCompany, c, { give: 0.1 }), ann, 6)).toBeNull();
    expect(both(PAIR, (c) => carryOut(SYSTEM_ORDERS.freezeCompany, c, {}), ann, 6)).toBeNull();
    expect(both(PAIR, (c) => carryOut(SYSTEM_ORDERS.wakeCompany, c, {}), ben, 6)).toBeNull();
  });

  it('fifteen months of weeks, with the ends of months and of a year, and a company that is woken', () => {
    const from = PAIR.tick;
    both(PAIR, (c) => { for (let i = 0; i < 20; i++) { E.advanceTick(c); freezeBooks(c); } return E.wakeCompany(c, E.keyOf(byName(c, 'Ben'))); }, PAIR, 40);
    expect(Math.floor((from + 60) / 48)).toBeGreaterThan(Math.floor(from / 48));
  }, 120_000);

  it('every view, and the statements of every company and period', () => {
    both(PAIR, (c) => E.humansOf(c).map((x) => [meView(x), playerView(x), Object.keys(PAST).flatMap((p) => [1, 2, 99, undefined].map((back) => pastStatements(x, p as keyof typeof PAST, back))), E.companiesOf(c).map((y) => companyStatements(c, x, E.keyOf(y)))]));
    both(PAIR, (c) => publicView(c));
    // As the server has them: read from the published world itself.
    const before = packed(PAIR);
    for (const c of E.humansOf(PAIR)) { playerView(c, E.trialWorld(c)); for (const p of Object.keys(PAST)) pastStatements(c, p as keyof typeof PAST); }
    expect(packed(PAIR)).toBe(before);
  });
});

describe('the view with waiting orders, with the books frozen', () => {
  let lite: PGlite, db: Db;
  beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); await migrate(db); });
  afterAll(async () => { await lite.close(); });
  it('of a player with a reset or a wipe waiting, and of one who rejoins', async () => {
    await createWorld(db, 1, PAIR);
    await openFirstTick(db, 1, { cutoffAt: new Date(Date.now() + 3_600_000), resolvesAt: new Date(Date.now() + 3_700_000) });
    const accounts = await accountsForFounders(db, 1), before = packed(PAIR);
    const who = (name: string) => { const c = byName(PAIR, name); return { c, o: { worldId: 1, companyId: E.keyOf(c), founderId: c.founder!.id }, accountId: accounts.find((a) => a.companyId === E.keyOf(c))!.id }; };
    const ann = who('Ann'), ben = who('Ben'), send = async (type: string, args: Args) => { const r = await submitOrder(db, { ...ann.o, clientId: randomUUID(), type, args }); if (!r.ok) throw new Error(r.error); return r.order.seq; };
    for (const [type, args] of [['setStockAuto', { on: true }], ['configure', { id: ann.c.facilities[0].id, staffPct: 90 }], ['resetCompany', { give: 0.1, life: lifeMark(ann.c) }], ['wipeAccount', { confirmName: 'Ann', life: lifeMark(ann.c) }]] as [string, Args][]) {
      const seq = await send(type, args), v = await stagedView(db, ann.c, ann.o, undefined, { dice: 'fixed' });
      expect([type, v.refused, v.done.has(seq)]).toEqual([type, [], true]);
      playerView(ann.c, v.company, null, v);
      if (type === 'resetCompany') await db.query(`update game.orders set status = 'cancelled' where seq = $1`, [seq]);
    }
    expect(await rejoin(db, { ...ben.o, accountId: ben.accountId })).toMatchObject({ rejoining: true });
    const back = await stagedView(db, ben.c, ben.o, undefined, { dice: 'fixed' });
    expect([!!ben.c.frozen, !!back.company.frozen]).toEqual([true, false]);
    playerView(ben.c, back.company, { resumesAt: null }, back);
    expect(packed(PAIR)).toBe(before);
  });
});
