/**
 * Store standard and store prestige, and which goods a store sells off as clearance.
 *
 * The STANDARD of a store in a week is the lowest quality among the goods on its shelves. For a building that serves households itself (a
 * restaurant) or ships to their homes, it is the quality of what it sold. PRESTIGE, 0 to 100, climbs toward that standard week by week, falls to
 * it at once when it is lower, and fades while nothing is sold. Every building that sells to households has its own, computer-run ones
 * too. What prestige does for a seller is in retail.ts: `priceRoom` and `prestigeDraw`.
 *
 * The record of a building is replaced each week and never written into, as copies of a building may share it.
 */
import { K } from '../data/constants.ts';
import { isConsumerProduct } from '../data/households.ts';
import { RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { isStore, merchOf } from '../data/retail.ts';
import { capacityOf, featureLive, makerQuality } from './company.ts';
import { fasterPrestige } from './executives.ts';
import { companiesOf } from './realm.ts';
import { forShelf, parTargets } from './stock.ts';
import type { World } from './realm.ts';
import type { Facility, GameState } from './state.ts';
import { TOP_QUALITY, badNumber, orNull } from './validate.ts';

/** One week of a building's prestige: where it stood after it, that week's standard (null when it sold nothing that has one), and the product that set it. */
export interface PrestigeWeek { tick: number; now: number; std: number | null; low?: ProductId }
/** What a store sold of a good as clearance in the last week: milli-units and cents. */
export interface Cleared { units: number; revenue: number }
export interface StorePrestige {
  now: number;
  /** The last week's standard and, in a store, the product on the shelf that set it. Left out after a week without one. */
  std?: number;
  low?: ProductId;
  /** A player's building only: its last weeks, oldest first. */
  log?: PrestigeWeek[];
  /** A player's store only: milli-units and cents of each of its last weeks with sales off the shelf, by good, oldest first. The clearance price goes by them. */
  sold?: Partial<Record<ProductId, [number, number][]>>;
  cleared?: Partial<Record<ProductId, Cleared>>;
}

/**
 * `focus` lowers the ceiling of a company that spreads over many product groups, and is 1 for everybody until later work switches it on.
 * `pace` is how much faster a marketing chief builds prestige: it goes on the climb alone, never on the fall to a lower standard.
 */
export const PRESTIGE_HOOKS = {
  focus: (_c: GameState, _f: Facility | undefined): number => 1,
  pace: (c: GameState): number => 1 + fasterPrestige(c),
};
/** The most prestige a standard allows. */
export const ceilingOf = (c: GameState, f: Facility | undefined, std: number): number => Math.min(100, Math.max(0, std * PRESTIGE_HOOKS.focus(c, f)));
/** A building's prestige today. One that has never sold anything stands where every new one starts. */
export const prestigeOf = (f: Facility): number => f.prestige?.now ?? K.prestige.start;
/** Prestige after a number of weeks of steady sales at one standard. */
export function prestigeAfter(c: GameState, std: number, weeks: number, from = K.prestige.start): number {
  const top = ceilingOf(c, undefined, std);
  return from >= top ? top : top - (top - from) * Math.pow(1 - climbOf(c), weeks);
}
const climbOf = (c: GameState): number => Math.min(1, K.prestige.rise * PRESTIGE_HOOKS.pace(c));
export const hasQuality = (id: ProductId): boolean => RECIPES[id].qualityModel !== 'QUALITYLESS_CAPACITY';

/** How a building sells to households: over a shelf, by serving them, by parcel, or not at all. */
export function homeSeller(f: Facility): 'store' | 'service' | 'direct' | null {
  if (isStore(f.recipe)) return 'store';
  if (!isConsumerProduct(f.recipe) || !hasQuality(f.recipe)) return null;
  return !RECIPES[f.recipe].storable ? 'service' : featureLive(f, 'shipHome') ? 'direct' : null;
}
/** Prestige counted over several buildings by size, each held to the ceiling of what they sell today. Undefined where there are none. */
export function jointPrestige(c: GameState, all: Facility[], tick: number, quality?: number): number | undefined {
  let size = 0, sum = 0;
  for (const f of all) { const n = capacityOf(f, tick); if (n > 0) { size += n; sum += n * (quality === undefined ? prestigeOf(f) : Math.min(prestigeOf(f), ceilingOf(c, f, quality))); } }
  return size > 0 ? sum / size : undefined;
}

/** What is on a store's shelves for sale: everything in stock that it does not hold back as clearance. `has` tells how much there is of a good to sell. */
export function shelfStandard(c: GameState, f: Facility, has: (id: ProductId) => number): { std?: number; low?: ProductId } {
  let std: number | undefined, low: ProductId | undefined;
  for (const id of merchOf(f.recipe)) {
    if (!hasQuality(id) || has(id) <= 0) continue;
    const q = c.inv[id]!.quality;
    if (!clears(f, id, q) && (std === undefined || q < std)) { std = q; low = id; }
  }
  return std === undefined ? {} : { std, low };
}
/** A lower standard takes prestige down with it at once, before anybody shops. */
export function dropToStandard(c: GameState, f: Facility, std: number | undefined): void {
  if (std === undefined) return;
  const top = ceilingOf(c, f, std);
  if (prestigeOf(f) > top) f.prestige = { ...f.prestige, now: top };
}
const fine = (x: number): number => Math.round(x * 1e4) / 1e4;
/** A building's week is over: `sold` says whether households bought anything from it at its standard. */
export function prestigeWeek(c: GameState, f: Facility, tick: number, week: { std?: number; low?: ProductId; sold: boolean }): void {
  dropToStandard(c, f, week.std);
  const was = prestigeOf(f), top = week.std === undefined ? undefined : ceilingOf(c, f, week.std);
  const now = week.sold && top !== undefined ? Math.min(top, fine(was + (top - was) * climbOf(c))) : fine(was * (1 - K.prestige.fade));
  const { log = [], std: _s, low: _l, ...rest } = f.prestige ?? { now: K.prestige.start };
  const seen = { ...(week.std === undefined ? {} : { std: fine(week.std) }), ...(week.low ? { low: week.low } : {}) };
  f.prestige = { ...rest, now, ...seen, ...(c.ai ? {} : { log: [...log, { tick, now, std: seen.std ?? null, ...(week.low ? { low: week.low } : {}) }].slice(-K.prestige.historyWeeks) }) };
}

// --- clearance --------------------------------------------------------------------------------
/** Whether a store sells a lot of this quality off instead of putting it on the shelf. */
export const clears = (f: Facility, id: ProductId, quality: number): boolean => f.clearBelow !== undefined && hasQuality(id) && quality < f.clearBelow;
/** The goods a store would offer as clearance in the coming week. One that is held only as supplies is not for sale, and a closed store sells nothing. */
export function clearsNow(c: GameState, f: Facility, tick = c.tick + 1): ProductId[] {
  if (!isStore(f.recipe) || capacityOf(f, tick) <= 0) return [];
  const under = merchOf(f.recipe).filter((id) => (c.inv[id]?.qty ?? 0) > 0 && clears(f, id, c.inv[id]!.quality));
  if (!under.length) return [];
  const par = parTargets(c, tick);
  return under.filter((id) => forShelf(c, id, par) > 0);
}
/** The lowest quality a store format buys because of clearance: the highest line of its stores, as they all sell from one stock. Undefined while none has a line. */
export function clearanceLine(c: GameState, store: ProductId): number | undefined {
  let line: number | undefined;
  for (const f of c.facilities) if (f.recipe === store && f.clearBelow !== undefined && !(line! >= f.clearBelow)) line = f.clearBelow;
  return line;
}
/** The company's other stores of the same kind: they sell from one stock with this one, and the highest line among them all holds for what each of them buys. */
export const storesBeside = (c: GameState, f: Facility): Facility[] => (isStore(f.recipe) ? c.facilities.filter((x) => x.id !== f.id && x.recipe === f.recipe) : []);
/** What a store got for a unit of a good on average in its last weeks with sales off the shelf, in cents, or null. */
export function lastSoldAt(f: Facility, id: ProductId): number | null {
  let units = 0, paid = 0;
  for (const [n, cents] of f.prestige?.sold?.[id] ?? []) { units += n; paid += cents; }
  return units > 0 ? (paid * 1000) / units : null;
}
/** Writes down what a player's store sold in the week, off the shelf and as clearance. */
export function noteShelfSales(f: Facility, shelf: Partial<Record<ProductId, [number, number]>>, cleared: Partial<Record<ProductId, Cleared>>): void {
  const { cleared: _, sold = {}, ...rest } = f.prestige ?? { now: K.prestige.start }, next = { ...sold };
  for (const [id, week] of Object.entries(shelf) as [ProductId, [number, number]][]) next[id] = [...(sold[id] ?? []), week].slice(-K.prestige.clearanceWeeks);
  f.prestige = { ...rest, ...(Object.keys(next).length ? { sold: next } : {}), ...(Object.keys(cleared).length ? { cleared } : {}) };
}
/**
 * Internal: a store takes every good of less than this quality off its shelves and sells it off as clearance. Null or 0 ends that. All stores
 * of a company sell from one stock with one quality for each good, so it goes for all there is of it. Takes effect when the next week is resolved.
 */
export function setClearance(s: GameState, id: number, minQuality: number | null): string | null {
  const bad = orNull(badNumber)(minQuality);
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (!isStore(f.recipe)) return 'Only a store has shelves to clear';
  const q = minQuality === null ? 0 : Math.round(minQuality);
  if (q < 0 || q > TOP_QUALITY) return `Quality goes from 0 to ${TOP_QUALITY}`;
  if (q === 0) delete f.clearBelow; else f.clearBelow = q;
  return null;
}

// --- where prestige starts --------------------------------------------------------------------
/** The ceiling a building would have on what its company holds or makes now, or null when that tells nothing. */
function startOf(c: GameState, f: Facility): number | null {
  const kind = homeSeller(f);
  if (!kind) return null;
  const made = (id: ProductId): number | undefined => ((c.inv[id]?.qty ?? 0) > 0 ? c.inv[id]!.quality : c.ai ? makerQuality(c, id) : undefined);
  const q = kind === 'store' ? merchOf(f.recipe).filter(hasQuality).map(made).filter((x) => x !== undefined) : [f.lastQuality > 0 ? f.lastQuality : made(f.recipe)].filter((x) => x !== undefined);
  return q.length ? ceilingOf(c, f, Math.min(...q)) : K.prestige.neutral;
}
/** Buildings that are in business already when prestige begins to count start at their ceiling: those of a new realm, and all in a save from before it. */
export function openPrestige(w: World | GameState, only: (c: GameState) => boolean = () => true): void {
  for (const c of companiesOf(w as World)) if (only(c)) for (const f of c.facilities) {
    if (f.prestige || f.buildTicksLeft > 0) continue;
    const now = startOf(c, f);
    if (now !== null) f.prestige = { now: fine(now) };
  }
}
/** The stores a shopper finds in a city, as one line for each company and format: how many buildings stand behind a line is the company's own business. */
export interface StoreFront { company: GameState; store: ProductId; /** Null while nothing stood on its shelves last week. */ standard: number | null; prestige: number }
export function storeFronts(w: World | GameState, city: number): StoreFront[] {
  return companiesOf(w as World).flatMap((c) => {
    const open = c.facilities.filter((f) => isStore(f.recipe) && (f.city ?? 0) === city && f.buildTicksLeft === 0 && f.prestige);
    return [...new Set(open.map((f) => f.recipe))].map((store) => {
      const all = open.filter((f) => f.recipe === store), stds = all.flatMap((f) => f.prestige!.std ?? []);
      return { company: c, store, standard: stds.length ? Math.min(...stds) : null, prestige: jointPrestige(c, all, c.tick + 1) ?? Math.max(...all.map(prestigeOf)) };
    });
  }).sort((a, b) => (a.store < b.store ? -1 : a.store > b.store ? 1 : b.prestige - a.prestige || (b.standard ?? 0) - (a.standard ?? 0)));
}
/** A company's stores of one format in a city, by size: for a look at what another one would meet. */
export const storesAt = (c: GameState, store: ProductId, city: number): Facility[] => c.facilities.filter((f) => f.recipe === store && (f.city ?? 0) === city);
