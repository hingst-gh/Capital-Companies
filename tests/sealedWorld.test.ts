/**
 * The server reads and tries things out on copies that share every company but one with a world that is sealed, which means frozen all the way
 * down (`tryOn`). Here each result has to be what a full copy gives, to the byte, and a trade has to leave in the database what writing the whole world would.
 */
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recallAccounts } from '../src/db/accounts.ts';
import { pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { lifeMark, stagedView, submitOrder } from '../src/db/orders.ts';
import { holdTick, openFirstTick } from '../src/db/ticks.ts';
import { createWorld, KeptRows, readKept, readWorld, toRows } from '../src/db/worldRows.ts';
import { joinAccount } from '../src/server/join.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { pageText } from '../src/server/http/me.ts';
import { carryOut, ORDER_TYPES, readArgs, SYSTEM_ORDERS } from '../src/server/orders/registry.ts';
import type { Args } from '../src/server/orders/registry.ts';
import { tradeNow } from '../src/server/orders/trade.ts';
import { orderEffect } from '../src/server/previews.ts';
import { PAST, pastStatements, playerView, publicView } from '../src/server/views/index.ts';
import { byName, packed, pair } from './freezeWorld.ts';
import { fresh, named, ORDERS, SYSTEM_CASES } from './orderCases.ts';
import type { Order } from './orderCases.ts';

const text = (x: unknown): string => JSON.stringify(x);
const hostOf = (c: GameState): GameState => E.worldOf(c) as GameState;
/** The same company in another copy of its world. */
const same = (c: GameState, w: GameState): GameState => E.companyById(w, E.keyOf(c))!;
const sealedCopy = (s: GameState): GameState => { const c = E.cloneWorld(s); E.sealWorld(c); return c; };

/** Hands out research as `research.test.ts` does: every person some, on the products of the first buildings, and the last of them the most. */
function studied(s: GameState): void {
  const all = E.humansOf(s), ids = [...new Set(all.flatMap((c) => c.facilities.slice(0, 3).map((f) => f.recipe)))];
  all.forEach((c, i) => { c.research = { ...Object.fromEntries(ids.map((id) => [id, (i + 1) / all.length])), ...c.research }; }); // what a case of an order has set up stays
  // What is in stock has some of it too, so that it ages wherever a bar moves.
  for (const c of E.companiesOf(s)) for (const id of ids) if (c.inv[id]) c.inv[id] = { ...c.inv[id], rp: 40 };
  E.resettleResearch(E.worldOf(s));
}
/** Twenty people, run by bots, in a world of some age: shares of each other and of computer-run companies, debts, and some who stay away. */
function crowd(weeks = 50): GameState {
  const s = E.newGame(11, { stockBySales: true, personalCash: 50_000_000_00 }), bots = [E.strategies.manager(true), E.strategies.manager(false), E.strategies.greedy()];
  for (let i = 2; i <= 20; i++) expect(E.joinWorld(s, { name: `Company ${i}` })).toEqual(expect.any(Object));
  for (const c of E.humansOf(s)) { c.stockBySales = true; c.personal.cash += 5_000_000_00; }
  for (let t = 0; t < weeks; t++) {
    E.humansOf(s).forEach((c, i) => {
      bots[i % 3](c);
      const all = E.companiesOf(s).filter((x) => E.isPublic(x) && x !== c);
      if (t > 10 && (t + i) % 7 === 0) E.buyShares(c, E.keyOf(all[(t * 3 + i) % all.length]), 20);
    });
    E.advanceTick(s);
  }
  studied(s);
  for (const i of [3, 8]) expect(E.freezeCompany(s, E.keyOf(E.humansOf(s)[i]))).toBeNull();
  E.advanceTick(s);
  E.assertSound(s);
  return s;
}
let CROWD: GameState, PAIR: GameState;
beforeAll(() => {
  CROWD = crowd();
  PAIR = pair();
  expect(E.joinWorld(PAIR, { name: 'Cat' })).toEqual(expect.any(Object));
  studied(PAIR);
  expect(E.freezeCompany(PAIR, E.keyOf(byName(PAIR, 'Ben')))).toBeNull();
}, 240_000);

describe('a light copy of a sealed world', () => {
  const ways = Object.entries(ORDERS).flatMap(([name, o]) => [o].flat().map((x, i): [string, string, Order] => [`${name} ${i + 1}`, name, x]));
  it.each(ways)('%s does what it does on a full copy, and so do six weeks after it', (_, name, o) => {
    const s = fresh(o), type = ORDER_TYPES[name], args = readArgs(type, named(type, o.args(s))) as Args;
    for (const other of ['Beth', 'Carl']) expect(E.joinWorld(s, { name: other })).toEqual(expect.any(Object));
    studied(s);
    expect(E.freezeCompany(s, E.keyOf(byName(s, 'Carl')))).toBeNull();
    const before = packed(s), sealed = sealedCopy(s), whole = E.cloneWorld(s);
    expect(text(E.tryOn(sealed, (c) => orderEffect(type, c, args)))).toBe(text(orderEffect(type, E.cloneWorld(s), args)));
    const done = E.tryOn(sealed, (c) => { const error = carryOut(type, c, args); E.assertSound(hostOf(c)); return [error, hostOf(c)] as const; });
    expect([done[0], carryOut(type, whole, args)]).toEqual([null, null]);
    expect(packed(done[1])).toBe(packed(whole));
    // The server makes a copy before anything else is done with it, as what is shared stays frozen.
    const on = E.trialWorld(done[1]);
    for (let i = 0; i < 6; i++) { E.advanceTick(on); E.advanceTick(whole); }
    expect(packed(on)).toBe(packed(whole));
    expect(packed(sealed)).toBe(before);
  });
  it.each(Object.keys(SYSTEM_CASES))('%s too', (name) => {
    const s = fresh(SYSTEM_CASES[name]), sealed = sealedCopy(s), last = E.humansOf(s).at(-1)!;
    const [error, w] = E.tryOn(same(last, sealed), (c) => [carryOut(SYSTEM_ORDERS[name], c, {}), hostOf(c)] as const);
    expect([error, carryOut(SYSTEM_ORDERS[name], last, {})]).toEqual([null, null]);
    expect(packed(w)).toBe(packed(s));
  });
  it('lets nobody write to another company, and nothing that was tried stays', () => {
    const sealed = sealedCopy(PAIR), before = packed(sealed), ben = byName(PAIR, 'Ben'), was = { ...E.tried };
    const kinds: boolean[] = [];
    expect(E.tryOn(sealed, (c, light) => { kinds.push(light); c.ledger.cash += 5; same(ben, hostOf(c)).ledger.cash++; return same(ben, hostOf(c)).ledger.cash; })).toBe(ben.ledger.cash + 1);
    expect(kinds).toEqual([true, false]);
    expect([E.tried.light - was.light, E.tried.full - was.full]).toEqual([0, 1]);
    expect(() => { sealed.ledger.cash++; }).toThrow(TypeError);
    expect(packed(sealed)).toBe(before);
    // A copy of a light copy does not write through to it, not even to what the first has put in place of a frozen part.
    E.tryOn(sealed, (c, light) => {
      const other = same(ben, hostOf(c));
      other.flows = {};
      const second = E.trialWorld(c);
      expect(light).toBe(true);
      second.ledger.cash++; second.market.price.F1 = 1; (same(ben, hostOf(second)).flows as Args).F1 = 1;
      expect([c.ledger.cash, c.market.price.F1, other.flows]).toEqual([sealed.ledger.cash, sealed.market.price.F1, {}]);
    });
    // Outside `tryOn` nobody catches the throw, so a copy is a full one.
    const kept = E.tryOn(sealed, (c) => c), full = E.trialWorld(kept);
    same(ben, hostOf(full)).ledger.cash++;
    expect(same(ben, hostOf(kept)).ledger.cash).toBe(ben.ledger.cash);
  });
  it('what throws on a full copy too is thrown, and the next one is a light one again', () => {
    const sealed = sealedCopy(PAIR);
    expect(() => E.tryOn(sealed, () => { throw new Error('no'); })).toThrow('no');
    expect(E.tryOn(sealed, (_, light) => light)).toBe(true);
  });
});

describe('what a building could be turned into', () => {
  it.each(['twenty people', 'two with two years of books and debts', 'one with a building of every sort'])('is the same from a sealed world as from a full copy of the world: %s', (which) => {
    const s = which === 'twenty people' ? CROWD : which.startsWith('two') ? PAIR : fresh({ args: () => [] }), sealed = sealedCopy(s), before = packed(sealed), was = { ...E.tried };
    let shown = 0;
    for (const c of E.humansOf(s)) for (const f of c.facilities.slice(0, 8)) {
      const me = same(c, sealed), options = E.switchOptions(me, f.id), copy = () => same(c, E.cloneWorld(s));
      expect(text(options)).toBe(text(E.switchOptions(copy(), f.id)));
      for (const o of options.flatMap((g) => g.products).slice(0, 3)) {
        const whole = text(E.switchPreview(copy(), f.id, o.product));
        expect(text(E.switchPreview(me, f.id, o.product))).toBe(whole);
        expect(text(E.tryOn(me, (x) => E.switchPreview(x, f.id, o.product)))).toBe(whole); // as the server asks
        if (o.ok) shown++;
      }
    }
    expect(shown).toBeGreaterThan(0);
    expect(packed(sealed)).toBe(before);
    expect(E.tried.light).toBeGreaterThan(was.light);
  }, 240_000);
});

describe('what every player of a world sees', () => {
  it.each(['twenty people', 'two with two years of books and debts'])('is the same from a sealed world as from a full copy of the world: %s', (which) => {
    const s = which === 'twenty people' ? CROWD : PAIR, sealed = sealedCopy(s), before = packed(sealed), everybody = publicView(sealed), was = { ...E.tried };
    expect(text(everybody)).toBe(text(publicView(E.cloneWorld(s))));
    for (const c of E.humansOf(s)) {
      const me = same(c, sealed), view = playerView(me, me, null, undefined, undefined, everybody), old = playerView(same(c, E.cloneWorld(s)));
      expect(text(view)).toBe(text(old));
      for (const p of Object.keys(PAST)) expect(text(pastStatements(me, p as keyof typeof PAST))).toBe(text(pastStatements(same(c, E.cloneWorld(s)), p as keyof typeof PAST)));
      const refused = [{ id: 3, name: 'build', reason: 'No "room"' }];
      expect(pageText({ view, refused }, text(everybody))).toBe(text({ view, refused }));
    }
    expect(packed(sealed)).toBe(before);
    expect(E.tried.full - was.full).toBe(0); // none of them needed a full copy
  }, 120_000);
});

describe('in the database', () => {
  let lite: PGlite, db: Db;
  beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); await migrate(db); });
  afterAll(async () => { await lite.close(); });
  const start = async (id: number, s: GameState): Promise<void> => { await createWorld(db, id, s); await openFirstTick(db, id, { cutoffAt: new Date(Date.now() + 3_600_000), resolvesAt: new Date(Date.now() + 3_700_000) }); };
  const as = (id: number, c: GameState) => ({ worldId: id, companyId: E.keyOf(c), founderId: c.founder!.id, clientId: randomUUID() });

  it('orders that wait come out the same from a sealed world', async () => {
    await start(1, CROWD);
    const sealed = sealedCopy(CROWD), before = packed(sealed);
    for (const [n, c] of E.humansOf(CROWD).entries()) {
      if (c.frozen || n > 9) continue;
      const list: [string, Args][] = [['build', { recipe: 'F18', city: n % 3, tenure: 'rent' }], ['setAutoCredit', { cents: 1_000_00 * n }], ['borrow', { amount: 1e13 }], ['configure', { id: c.facilities[0]?.id ?? 1, staffPct: 90 }]];
      if (n % 3 === 0) list.push(['resetCompany', { give: 0.1, life: lifeMark(c) }]);
      if (n % 3 === 1) list.push(['wipeAccount', { confirmName: E.nameOf(c), life: lifeMark(c) }]);
      for (const [type, args] of list) expect(await submitOrder(db, { ...as(1, c), type, args })).toMatchObject({ ok: true });
      const o = as(1, c), [a, b] = [await stagedView(db, same(c, sealed), o, undefined, { dice: 'fixed' }), await stagedView(db, E.cloneWorld(c), o, undefined, { dice: 'fixed' })];
      for (const x of [a.company, a.inForce]) E.sealWorld(x);
      expect([packed(hostOf(a.company)), packed(hostOf(a.inForce)), [...a.done], a.refused, a.settings]).toEqual([packed(hostOf(b.company)), packed(hostOf(b.inForce)), [...b.done], b.refused, b.settings]);
      expect(text(playerView(same(c, sealed), a.company, null, a))).toBe(text(playerView(c, b.company, null, b)));
    }
    expect(packed(sealed)).toBe(before);
  }, 120_000);

  it('three hundred trades leave every row as writing the whole world would, and a program that keeps its rows reads the same world', async () => {
    // Everybody wants more machines, which Source Now buys, and has a building under way, which the first days let them finish.
    const first = E.cloneWorld(CROWD);
    for (const c of E.humansOf(first)) {
      c.founder!.welcomeUntil = first.tick + 20;
      for (const f of c.facilities) if (f.machines) f.machineWant = (f.machineWant ?? E.normalMachines(f.recipe, f.level)) + 3;
      if (!c.frozen) { E.post(c.ledger, { cash: 9_000_000_00, paidIn: -9_000_000_00 }, c.cf, 'financing'); expect(E.build(c, 'F18', 0, { tenure: 'rent' })).toBeNull(); }
    }
    if (!first.capital!.bonds.length) throw new Error('This world has no bonds to trade');
    await start(2, first);
    for (const c of E.humansOf(first)) await db.query('insert into game.accounts (world_id, founder_id) values (2, $1)', [c.founder!.id]);
    const people = E.humansOf(first), others = E.companiesOf(first).filter((c) => E.isPublic(c)).map(E.keyOf), kept = new KeptRows(), reader = new KeptRows();
    let seed = 7;
    const roll = (n: number): number => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const stored = async () => ({
      world: (await db.query('select tick, schema_no as schema, state::text as text, hash from game.worlds where id = 2'))[0],
      companies: await db.query(`select id, founder_id as "founderId", kind, name, state::text as text, hash from game.companies where world_id = 2 and status = 'active' order by id`),
      founders: await db.query('select id, company_id as "companyId", state::text as text, hash from game.founders where world_id = 2 order by id'),
    });
    const versions = async () => new Map((await db.query<{ id: string; v: number }>(`select id, version as v from game.companies where world_id = 2 union all select id, version from game.founders where world_id = 2`)).map((r) => [r.id, r.v]));
    const worldVersion = async () => (await db.query<{ v: number }>('select version as v from game.worlds where id = 2'))[0].v;
    const byId = <T extends { id: string }>(rows: T[]): T[] => [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
    const count: Record<string, number> = {};
    let waited = false;
    for (let i = 0; i < 300; i++) {
      // The week cannot be resolved for a while, and somebody waits to join.
      if (i === 150) {
        await db.query(`update game.ticks set status = 'closed' where world_id = 2`);
        const [{ id }] = await db.query<{ id: string }>('insert into game.accounts default values returning id');
        waited = !!(await joinAccount(db, 2, id, 'Late Comer') as { waiting?: boolean }).waiting;
        await holdTick(db, 2, CROWD.tick + 1, 'a fault');
      }
      if (i === 160) await db.query(`update game.ticks set status = 'open' where world_id = 2`);
      const { state: full } = await db.tx((q) => readWorld(q, 2)), who = people[roll(people.length)], c = same(who, full), key = others[roll(others.length)], bond = full.capital!.bonds[roll(full.capital!.bonds.length)];
      const some: [string, Args][] = [['buyShares', { key, n: 1 + roll(30) }], ['sellShares', { key: Object.keys(c.personal.portfolio?.shares ?? {})[0] ?? key, n: 1 + roll(10) }], ['sourceNow', {}], ['sourceNow', { credit: 10_000_00 }]];
      if (bond) some.push(['buyBond', { id: bond.id, face: 1000_00 * (1 + roll(5)) }], ['sellBond', { id: bond.id, face: 1000_00 }]);
      const going = c.facilities.find((f) => f.buildTicksLeft > 0);
      if (going) some.push(['finishNow', { kind: 'building', id: going.id }]);
      const [type, args] = some[roll(some.length)], had = await stored(), old = await versions(), version = await worldVersion();
      const r = await tradeNow(db, { ...as(2, who), type, args }, undefined, undefined, kept);
      const said = r.ok ? 'done' : r.code;
      count[`${type} ${said}`] = (count[`${type} ${said}`] ?? 0) + 1;
      const now = await stored();
      if (!r.ok) {
        expect(now).toEqual(had);
        expect(await worldVersion()).toBe(version);
        if (i >= 150 && i < 160) expect(r.code).toBe(who.frozen ? 'frozen' : 'market_paused');
        continue;
      }
      expect(await worldVersion()).toBe(version + 1);
      // The old way: the order on a world of its own, and all of that world written.
      expect(carryOut(ORDER_TYPES[type], c, readArgs(ORDER_TYPES[type], args) as Args)).toBeNull();
      const whole = toRows(full);
      expect(now.world).toEqual(whole.world);
      expect(now.companies).toEqual(byId(whole.companies));
      expect(now.founders).toEqual(byId(whole.founders));
      // And no row was written that did not change.
      const changed = new Set<string>();
      for (const k of ['companies', 'founders'] as const) (now[k] as { id: string; hash: string }[]).forEach((x, n) => { if (x.hash !== (had[k][n] as { hash: string }).hash) changed.add(x.id); });
      for (const [id, v] of await versions()) expect([id, v - old.get(id)!]).toEqual([id, changed.has(id) ? 1 : 0]);
      if (i % 10 === 0) {
        const a = await db.tx((q) => readKept(q, 2, reader)), b = await db.tx((q) => readWorld(q, 2));
        await recallAccounts(db, 2, a.state); await recallAccounts(db, 2, b.state);
        expect(packed(a.state)).toBe(packed(b.state));
        expect(a.saved).toEqual(b.saved);
      }
    }
    expect(waited).toBe(true);
    for (const kind of ['buyShares done', 'sellShares done', 'buyBond done', 'sourceNow done', 'finishNow done', 'buyShares frozen', 'buyShares market_paused']) expect([kind, (count[kind] ?? 0) > 0]).toEqual([kind, true]);
  }, 400_000);
});
