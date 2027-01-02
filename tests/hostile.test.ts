/** What a player sends over the network can be anything. No order may break the books, leave a bad number, or make a later week throw. */
import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { QUIET, KINDS, LAB, NOT_ORDERS, ORDERS, SYSTEM_CASES, at, engine, fresh, overLimit, trouble } from './orderCases.ts';

const NUMBERS = [NaN, Infinity, -Infinity, -1, 0, 1e308, -1e308, 1.5, Number.MAX_SAFE_INTEGER, 1e13, 1e11];
const HOSTILE: unknown[] = [...NUMBERS, '5', '0', '', 'zzz', 'constructor', '__proto__', 'length', null, undefined, {}, [], [1], true];
const show = (x: unknown): string => (typeof x === 'number' || x === undefined ? String(x) : JSON.stringify(x, (_, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v)));
/** Every way to put a hostile value in place of one argument, or of one field of a settings object. `good` is the value it replaces. */
function variants(args: unknown[]): { args: unknown[]; good: unknown; bad: unknown }[] {
  const out: { args: unknown[]; good: unknown; bad: unknown }[] = [];
  const spots = (x: unknown, rebuild: (v: unknown) => unknown[]): void => {
    for (const bad of HOSTILE) out.push({ args: rebuild(bad), good: x, bad });
    if (typeof x === 'object' && x !== null) for (const [k, v] of Object.entries(x)) spots(v, (y) => rebuild(Array.isArray(x) ? x.map((z, i) => (String(i) === k ? y : z)) : { ...x, [k]: y }));
  };
  args.forEach((x, i) => spots(x, (v) => args.map((a, j) => (j === i ? v : a))));
  return out;
}
/** A value no order may take here: the wrong type, or a number that is none. Leaving something out, null, and an empty list in place of a list may be fine. */
const mustRefuse = (good: unknown, bad: unknown, text?: boolean): boolean => bad !== undefined && bad !== null
  && (typeof bad !== typeof good || (Array.isArray(bad) && !(Array.isArray(good) && !bad.length)) || (typeof bad === 'number' && !Number.isFinite(bad)) || (typeof bad === 'string' && !text));

describe('orders that broke the realm before', () => {
  const cases: [string, (s: GameState) => unknown][] = [
    ['setAskOffset NaN', (s) => E.setAskOffset(s, 'F18', NaN)],
    ['setAskPrice as text', (s) => E.setAskPrice(s, 'F18', 'x' as unknown as number)],
    ['configure staffPct NaN', (s) => E.configure(s, at(s, 'F18').id, { staffPct: NaN })],
    ['configure unknown stance', (s) => E.configure(s, at(s, 'F18').id, { stance: 'zzz' as 'elite' })],
    ['inject NaN', (s) => E.inject(s, NaN)],
    ['build an unknown product', (s) => E.build(s, 'ZZ' as ProductId)],
    ['rent land without end', (s) => E.buyPlot(s, 0, 'downtown', 1e15, 'rent')],
  ];
  it.each(cases)('%s is refused and changes nothing', (_, act) => {
    const s = fresh({ args: () => [] }), before = E.cloneWorld(s);
    expect(act(s)).toEqual(expect.any(String));
    expect(s).toEqual(before);
    expect(trouble(s, 4)).toBeNull();
  });
});

describe('hostile orders', () => {
  it('lists every order the engine has', () => {
    const dir = new URL('../src/engine/', import.meta.url), found: string[] = [];
    for (const file of readdirSync(dir)) for (const m of readFileSync(new URL(file, dir), 'utf8').matchAll(/^export function (\w+)\(.*\): (?:Result|string \| null) \{/gm)) found.push(m[1]);
    expect(found.length).toBeGreaterThan(50);
    expect(found.filter((x) => x in engine && !(x in ORDERS) && !(x in SYSTEM_CASES) && !NOT_ORDERS.includes(x))).toEqual([]);
    expect([...Object.keys(ORDERS), ...Object.keys(SYSTEM_CASES), ...NOT_ORDERS].filter((x) => !found.includes(x))).toEqual([]);
  });

  const all = { ...ORDERS, ...SYSTEM_CASES };
  it.each(Object.keys(all))('%s', (name) => {
    const wrong: string[] = [];
    for (const o of [all[name]].flat()) {
      const start = fresh(o), good = o.args(start), ok = E.cloneWorld(start);
      expect(engine[name](ok, ...good), `${name} with good arguments`).toBeNull();
      expect(trouble(ok, 6)).toBeNull();
      for (const v of variants(good)) {
        const s = E.cloneWorld(start), call = `${name}(${v.args.map(show).join(', ')})`;
        let r: unknown;
        try { r = engine[name](s, ...v.args); } catch (e) { wrong.push(`${call} throws ${(e as Error).message}`); continue; }
        if (typeof r === 'string') { if (!r || !isDeepStrictEqual(s, start)) wrong.push(`${call} was refused (${r}) and changed the state`); continue; }
        if (r !== null) { wrong.push(`${call} returned ${String(r)}`); continue; }
        if (mustRefuse(v.good, v.bad, o.text)) { wrong.push(`${call} was taken`); continue; }
        const t = trouble(s, 6);
        if (t) wrong.push(`${call} was taken: ${t}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('refuses a bond to a player\'s company that owes more than its rating allows, and to no other', () => {
    const s = fresh({ args: () => [] }), [o] = [ORDERS.issueBond].flat()[0].args(s) as [E.BondOrder], room = E.debtRoom(s);
    // The sandbox\'s window goes by the debt after the sale and what the rating then allows. An offer larger than the room is taken and sells up to it.
    const over = (c: GameState, face: number): boolean => { const p = E.bondIssuePreview(c, face, o.termTicks / 48, o.couponBp / 10_000, o.mode); return p.debtAfter > p.debtCapAfter; };
    for (const face of [o.face, Math.ceil(room / 100_000) * 100_000 + 1_000_00, 1e12]) { expect(over(s, face)).toBe(false); expect(E.issueBond(E.cloneWorld(s), { ...o, face })).toBeNull(); }
    overLimit(s);
    const before = E.cloneWorld(s);
    for (const face of [50_000_00, o.face, 1e12]) { expect(over(s, face)).toBe(true); expect(E.issueBond(s, { ...o, face })).toBe('The company owes more than this rating allows'); }
    expect(isDeepStrictEqual(s, before)).toBe(true);
    expect(E.canIssueBond(s)).toBe(false);
    const other = s.rivals![0], [theirs] = [ORDERS.issueBond].flat()[0].args(other) as [E.BondOrder];
    overLimit(other);
    expect(E.computerRun(other)).toBe(true);
    expect(E.issueBond(other, theirs)).toBeNull();
  });

  it('refuses a sale to a bidder with bad terms before anything changes hands', () => {
    const s = fresh({ args: () => [], listed: true }), before = E.cloneWorld(s);
    for (const opts of [null, 5, { injection: NaN }, { weights: { vertical: 'x' } }]) expect(engine.sellToBidder(s, QUIET, opts)).toEqual(expect.any(String));
    expect(s).toEqual(before);
  });

  it('keeps a whole realm running when every order it takes is as extreme as it can be', () => {
    const start = E.newGame(1, { personalCash: 60_000_000_00, injection: 30_000_000_00 });
    for (const id of [...KINDS, LAB, 'M21'] as const) E.build(start, id, 0);
    for (const f of start.facilities) if (f.machines) E.setMachineWant(start, f.id, Math.min(2, E.machineRoom(f)));
    E.advance(start, 8);
    const settings = Object.keys(ORDERS).filter((n) => n.startsWith('set') || n === 'configure');
    for (const x of [-1, 0, 1.5, 1e11, 1e13]) {
      const s = E.cloneWorld(start);
      for (const name of settings) for (const o of [ORDERS[name]].flat()) for (const v of variants(o.args(s))) if (v.bad === x) engine[name](s, ...v.args);
      expect(trouble(s, 8), `every setting at ${x}`).toBeNull();
    }
  });
});

describe('the guarded tick', () => {
  it('gives the same week as the plain tick and leaves the state it was given alone', () => {
    const s = E.newGame(3);
    E.build(s, 'F18');
    E.advance(s, 2);
    const before = E.cloneWorld(s), plain = E.cloneWorld(s), r = E.tryAdvanceTick(s);
    E.advanceTick(plain);
    expect(r.ok && isDeepStrictEqual(r.state, plain)).toBe(true);
    expect(isDeepStrictEqual(s, before)).toBe(true);
    expect(r.ok && E.tryAdvanceTick(r.state).ok).toBe(true);
  });

  const spoil: [string, (s: GameState) => void, RegExp][] = [
    ['a price that is no number', (s) => { s.policy.F18!.askOffset = NaN; }, /NaN/],
    ['a crew that is no number', (s) => { at(s, 'F18').staffPct = NaN; }, /NaN/],
    ['personal cash that is no number, which the tick itself does not notice', (s) => { s.personal.cash = NaN; }, /personal\.cash is NaN/],
    ['half a cent', (s) => { s.personal.cash += 0.5; }, /personal\.cash/],
    ['a ledger that does not balance', (s) => { s.ledger.cash += 1; }, /out of balance/],
    ['a computer-run company out of balance', (s) => { s.rivals![0].ledger.cash += 1; }, /out of balance/],
    ['shares nobody holds', (s) => { s.capital!.listings[0].shares += 1; }, /not fully held/],
    ['a building of an unknown kind', (s) => { at(s, 'M1').recipe = 'ZZ' as ProductId; }, /./],
  ];
  it.each(spoil)('refuses a week with %s and keeps the week before', (_, act, why) => {
    const s = fresh({ args: () => [] });
    act(s);
    const before = E.cloneWorld(s), r = E.tryAdvanceTick(s);
    expect(r).toEqual({ ok: false, error: expect.stringMatching(why) });
    expect(isDeepStrictEqual(s, before)).toBe(true);
    // A week that failed leaves nothing behind that could spoil another realm's.
    expect(E.tryAdvanceTick(fresh({ args: () => [] })).ok).toBe(true);
  });
});
