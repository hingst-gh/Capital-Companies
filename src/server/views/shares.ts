/**
 * Who sold what in a closed month, for other players. Listed companies have a row each. All private companies together have one without a name,
 * as what a private company sells is its own business. A company always sees its own part, in `me.about`.
 *
 * One row can still be one company, and a part of the market next to a known number of units gives the whole market, from which the rest follows.
 * So where the private companies somebody does not belong to, and that sold the product, could be worked out one by one, every part is given to
 * the nearest tenth and no units are given:
 *  - for all players alike, while only one or two private companies sold it. With two, each of them would know the other by taking away its own;
 *  - in a company's own part, while exactly one private company besides it sold the product. With none there is nobody to protect, and with two or
 *    more only what they sold together can be worked out.
 * Each of the two months goes by its own sellers.
 */
import { ALL_PRODUCT_IDS } from '../../data/recipes.ts';
import type { ProductId } from '../../data/recipes.ts';
import * as E from '../../engine/index.ts';
import type { GameState, World } from '../../engine/index.ts';
import { num, pick } from './plain.ts';
import { allowed, OTHER_BOOKS } from './rules.ts';
import { lastMonthEnd, TICKS } from './statements.ts';

type By<T> = Partial<Record<ProductId, T>>;
/** The last month end others may see the books of. */
export const booksEnd = (c: Pick<GameState, 'tick'>): number => lastMonthEnd(c) - OTHER_BOOKS.monthsLate * TICKS.month;
/** The engine gives units as of the last month end, so they wait with everything else when other companies' books are shown later. */
export const unitsShown = (): boolean => OTHER_BOOKS.monthsLate === 0;
const salesOf = (c: GameState, end: number) => E.closeAt(c, end)?.sales;
const open = (c: GameState): boolean => allowed('marketShare', E.isPublic(c));
const tenth = (x: number): number => Math.round(x * 10) / 10;
const rounded = (x: number | null, rough: boolean): number | null => (x === null ? null : rough ? tenth(x) : num(x));

interface Month { /** What all companies took for a product, in cents. */ taken: By<number>; /** How many companies without a row of their own sold it, and how much. */ hidden: By<number>; hiddenUnits: By<number> }
/** The sums over all companies, added up once for each month end. */
export interface Months { at: (end: number) => Month }
export function monthsOf(w: World): Months {
  const kept = new Map<number, Month>();
  return { at: (end) => {
    let m = kept.get(end);
    if (!m) {
      kept.set(end, m = { taken: {}, hidden: {}, hiddenUnits: {} });
      for (const c of E.companiesOf(w)) for (const [id, x] of Object.entries(salesOf(c, end) ?? {}) as [ProductId, { units: number; revenue: number }][]) {
        m.taken[id] = (m.taken[id] ?? 0) + (x.revenue ?? 0);
        if (!open(c) && (x.units > 0 || x.revenue > 0)) { m.hidden[id] = (m.hidden[id] ?? 0) + 1; m.hiddenUnits[id] = (m.hiddenUnits[id] ?? 0) + (x.units ?? 0); }
      }
    }
    return m;
  } };
}
/** Whether the parts of a product are given in tenths: to everybody, or to one company in its own part. */
function isRough(m: Month, id: ProductId, own?: { c: GameState; end: number }): boolean {
  const all = m.hidden[id] ?? 0;
  if (!own) return all === 1 || all === 2;
  const mine = salesOf(own.c, own.end)?.[id];
  return all - (!open(own.c) && mine && (mine.units > 0 || mine.revenue > 0) ? 1 : 0) === 1;
}
/** A company's part, from 0 to 1, of the money all companies took for each product in the month that closed at `end`. Only what it sold is listed. Null when it has not closed that month. A company that has ended since is in nobody's sum. */
function byMoney(c: GameState, end: number, months: Months, own: boolean): By<number> | null {
  const mine = salesOf(c, end), m = months.at(end);
  if (!mine) return null;
  const out: By<number> = {};
  for (const id of ALL_PRODUCT_IDS) if (mine[id]?.revenue) out[id] = rounded(mine[id].revenue / m.taken[id]!, isRough(m, id, own ? { c, end } : undefined))!;
  return out;
}
/** Its parts of the money in the last closed month and in the one before, and of all units that changed hands. `own`: as the company itself sees them. */
export function sharesOf(c: GameState, months: Months, own = false) {
  const end = booksEnd(c), before = end - TICKS.month, v = unitsShown() ? E.companyShares(c, E.keyOf(c)) : null, rough = (id: ProductId, at: number): boolean => isRough(months.at(at), id, own ? { c, end: at } : undefined);
  return {
    marketShare: byMoney(c, end, months, own), marketShareBefore: byMoney(c, before, months, own),
    unitShare: v && Object.fromEntries(v.rows.map((r) => [r.product, { share: rounded(r.share, rough(r.product, end))!, was: rounded(r.was, rough(r.product, before)) }])),
  };
}
/** What we bought, as a part of all that changed hands. Next to our own purchases it gives the whole market too, so it goes by the same rule. */
export function boughtShareOf(c: GameState, id: ProductId, months: Months) {
  const x = unitsShown() ? E.boughtShare(c, id) : null, end = booksEnd(c), rough = (at: number): boolean => isRough(months.at(at), id, { c, end: at });
  return x && { share: rounded(x.share, rough(end))!, was: rounded(x.was, rough(end - TICKS.month)), rough: rough(end), roughBefore: rough(end - TICKS.month) };
}
/** The products whose parts of the last closed month are in tenths in a company's own view. */
export const roughFor = (c: GameState, months: Months, end = booksEnd(c)): ProductId[] => ALL_PRODUCT_IDS.filter((id) => salesOf(c, end)?.[id] && isRough(months.at(end), id, { c, end }));
/** The same for the month before that one. */
export const roughBeforeFor = (c: GameState, months: Months): ProductId[] => roughFor(c, months, booksEnd(c) - TICKS.month);

interface Row { /** Null for all private companies together. */ company: { id: string; name: string } | null; units: number | null; share: number; was: number | null; avgPrice: number | null }
/**
 * Who sold a product in the last closed month, the largest first and the private companies, as one, last. `units` is all that companies sold together,
 * in milli-units. `share` is of all that changed hands, so the shares add up to less than 1 where the exchange supplied some itself; `was` is the share the
 * month before, `avgPrice` what a unit went for. With `rough` the shares are in tenths and the units null. With `roughBefore`
 * `was` is in tenths, here and in `unitShare` and `marketShareBefore` of the list of companies.
 */
export function soldOf(s: GameState, w: World, id: ProductId, months: Months) {
  const v = unitsShown() ? E.marketShares(s, id) : null;
  if (!v) return null;
  const end = v.toTick, now = months.at(end), then = months.at(end - TICKS.month), rough = isRough(now, id), roughBefore = isRough(then, id);
  const named = (r: { key: string }): boolean => { const c = E.companyById(w, r.key); return !!c && open(c); }, rest = v.rows.filter((r) => !named(r)), sum = (of: (r: typeof rest[number]) => number): number => rest.reduce((a, r) => a + of(r), 0);
  const rows = v.rows.filter(named).map((r): Row => ({ company: { id: r.key, name: r.name }, units: rough ? null : num(r.units), share: rounded(r.share, rough)!, was: rounded(r.was, roughBefore), ...pick(r, 'avgPrice') }));
  if (rest.length) {
    // All units of the month before, from any row that sold some then: a private company that sold then and not now is in no row.
    const known = v.rows.find((r) => r.was), units = known && E.closeAt(E.companyById(w, known.key)!, end - TICKS.month)?.sales?.[id]?.units, all = units ? units / known.was! : null;
    const was = all ? (then.hiddenUnits[id] ?? 0) / all : rest.every((r) => r.was === null) ? null : 0;
    rows.push({ company: null, units: rough ? null : num(sum((r) => r.units)), share: rounded(sum((r) => r.share), rough)!, was: rounded(was, roughBefore), avgPrice: rough ? null : num(Math.round(sum((r) => r.avgPrice * r.units) / sum((r) => r.units))) });
  }
  // In tenths two rows can look alike, and then their order would say which is the larger.
  if (rough) rows.sort((a, b) => (a.company ? 0 : 1) - (b.company ? 0 : 1) || b.share - a.share || (a.company && b.company ? (a.company.id < b.company.id ? -1 : 1) : 0));
  return { toTick: end, units: rough ? null : num(v.rows.reduce((a, r) => a + r.units, 0)), rough, roughBefore, rows };
}
