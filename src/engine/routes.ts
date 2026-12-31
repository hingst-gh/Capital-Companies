/**
 * Routes between cities. Trucks link every pair of cities. Sea and air lanes link the specific pairs that carriers
 * have opened. A shipment takes the cheapest chain of legs (for example land, sea, land) and pays for each leg.
 * Nothing here takes time: modes differ only in what they cost and which cities they link.
 *
 * Route tables are worked out once per product when the set of lanes changes, never during a tick.
 */
import { RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { TRANSPORT } from '../data/transport.ts';
import type { LaneMode } from '../data/transport.ts';
import { distanceKm } from '../data/cities.ts';
import type { City } from '../data/cities.ts';
import type { GameState } from './state.ts';

/** A sea or air service a carrier runs between two cities. Several carriers may serve the same pair. */
export interface Lane {
  id: number;
  mode: LaneMode;
  /** The two cities it links, lower id first. */
  a: number;
  b: number;
  /** 'you' for the player, a computer-run company's name otherwise. */
  owner: string;
  level: number;
  /** Gross book value and write-off so far, in cents. */
  book: number;
  accumDep: number;
  opened: number;
}

/** What the realm's freight did in one week. */
export interface HaulWeek {
  /** Cents shippers paid in all. */
  paid: number;
  /** Of that: to company carriers for land haul, to lane owners, and to the public carrier (it leaves the realm). */
  carriers: number;
  lanes: number;
  public: number;
  /** Land freight in milli-units of Freight Capacity, and how much of it company carriers hauled. */
  landUnits: number;
  hauledUnits: number;
}

/** The realm's freight book. Every company in a realm shares one. */
export interface HaulBook {
  /** This week's freight price level against the base rate (1 = base). Published from what carriers charged last week. */
  index: number;
  lanes: Lane[];
  nextLaneId: number;
  /** Goes up whenever a lane opens or closes, so route tables are rebuilt. */
  net: number;
  /** Share of each sea or air link's traffic its lanes have room for, by link key. Published for the next week. */
  fill: Record<string, number>;
  /** This week so far. Cents paid in all, cents owed to each link, and the traffic each link would carry with room for all. */
  paid: number;
  linkCents: Record<string, number>;
  linkWant: Record<string, number>;
  /** Land-rate value of what moved between each pair of cities this week (all goods, and goods charged by size), by `a:b`. */
  pair: Record<string, [number, number]>;
  lastPair?: Record<string, [number, number]>;
  lastWant?: Record<string, number>;
  last?: HaulWeek;
}

export function newHaulBook(): HaulBook {
  return { index: 1, lanes: [], nextLaneId: 1, net: 0, fill: {}, paid: 0, linkCents: {}, linkWant: {}, pair: {} };
}

export const linkKey = (mode: LaneMode, a: number, b: number): string => `${mode}:${Math.min(a, b)}:${Math.max(a, b)}`;
export const pairKey = (a: number, b: number): string => `${Math.min(a, b)}:${Math.max(a, b)}`;

/** A city on the coast can be an end of a sea lane. The sea lies beyond the map's edges. */
export function isCoastal(city: City): boolean {
  const m = K.cities.mapKm;
  return Math.min(city.x, city.y, m - city.x, m - city.y) <= TRANSPORT.coastShare * m;
}

/** The size-only freight rate in cents per unit per km, before the bulk rate. Air lanes charge on this. */
function sizeRate(id: ProductId): number {
  return (RECIPES[id].freightWeightPer100 / 100) * K.freightFeePerM3KmCents;
}
/** The land rate in cents per unit per km: by size, but never above the bulk rate. */
function landRate(id: ProductId): number {
  return Math.min(sizeRate(id), (RECIPES[id].referenceUnitPriceCents * K.bulkFreightSharePer100Km) / 100);
}
/** True when a product is charged by its size (it is not riding at the bulk rate). */
export function chargedBySize(id: ProductId): boolean {
  return sizeRate(id) <= (RECIPES[id].referenceUnitPriceCents * K.bulkFreightSharePer100Km) / 100;
}
/** What one unit of a product costs on a lane of this length, at the base rate. */
export function laneLegCost(id: ProductId, mode: LaneMode, km: number): number {
  const t = TRANSPORT.lanes[mode];
  return (mode === 'air' ? sizeRate(id) : landRate(id)) * (t.perKm * km + t.terminalKm);
}

/** One sea or air leg of a route and what it costs per unit at the base rate. */
export interface Leg { link: string; mode: LaneMode; a: number; b: number; cents: number }
/** The cheapest way to carry one unit of a product between two cities, at the base rate, in cents (not rounded). */
export interface Route {
  /** By truck all the way. */
  land: number;
  /** By the cheapest chain of legs. Equal to `land` when no lane helps. */
  best: number;
  /** The sea and air legs of that chain. The rest of `best` is land haul. */
  legs: Leg[];
}

interface Tables { net: number; byProduct: Map<ProductId, Route[]> }
const CACHE = new WeakMap<City[], Tables>();

function buildRoutes(cities: City[], lanes: Lane[], id: ProductId): Route[] {
  const n = cities.length;
  const rate = landRate(id);
  const cost: number[] = new Array(n * n).fill(0);
  const next: number[] = new Array(n * n).fill(-1);
  // The lane, if any, that is the cheapest direct hop between two cities.
  const hop: (Leg | null)[] = new Array(n * n).fill(null);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { cost[i * n + j] = i === j ? 0 : rate * distanceKm(cities[i], cities[j]); next[i * n + j] = j; }
  const land = cost.slice();
  const seen = new Set<string>();
  for (const l of lanes) {
    const key = linkKey(l.mode, l.a, l.b);
    if (seen.has(key) || !cities[l.a] || !cities[l.b]) continue;
    seen.add(key);
    const c = laneLegCost(id, l.mode, distanceKm(cities[l.a], cities[l.b]));
    for (const [i, j] of [[l.a, l.b], [l.b, l.a]]) if (c < cost[i * n + j]) { cost[i * n + j] = c; hop[i * n + j] = { link: key, mode: l.mode, a: l.a, b: l.b, cents: c }; }
  }
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) {
    const ik = cost[i * n + k];
    for (let j = 0; j < n; j++) if (ik + cost[k * n + j] < cost[i * n + j] - 1e-9) { cost[i * n + j] = ik + cost[k * n + j]; next[i * n + j] = next[i * n + k]; }
  }
  const out: Route[] = new Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const legs: Leg[] = [];
    for (let u = i, guard = 0; u !== j && guard <= n; guard++) { const v = next[u * n + j]; const h = hop[u * n + v]; if (h) legs.push(h); u = v; }
    out[i * n + j] = { land: land[i * n + j], best: cost[i * n + j], legs };
  }
  return out;
}

/** The route for one unit of a product between two cities. */
export function routeOf(s: GameState, id: ProductId, from: number, to: number): Route {
  const cities = s.cities ?? [];
  const a = cities[from], b = cities[to];
  if (!a || !b || from === to) return { land: 0, best: 0, legs: [] };
  const book = s.haul;
  if (!book || !book.lanes.length) { const land = landRate(id) * distanceKm(a, b); return { land, best: land, legs: [] }; }
  let t = CACHE.get(cities);
  if (!t || t.net !== book.net) { t = { net: book.net, byProduct: new Map() }; CACHE.set(cities, t); }
  let routes = t.byProduct.get(id);
  if (!routes) { routes = buildRoutes(cities, book.lanes, id); t.byProduct.set(id, routes); }
  return routes[from * cities.length + to];
}

/** The share of a route's sea and air legs that the lanes have room for this week (the tightest leg decides). */
export function routeFill(s: GameState, r: Route): number {
  let fill = 1;
  for (const l of r.legs) fill = Math.min(fill, s.haul?.fill[l.link] ?? 1);
  return r.legs.length ? fill : 0;
}

/** The realm's freight price level this week (1 = the base rate). */
export function freightIndex(s: GameState): number {
  return s.haul?.index ?? 1;
}

/**
 * Cents to move one unit between two cities this week. Where lanes are too small for all the traffic, only their
 * share of it rides at the lane price and the rest goes by truck, so the price sits between the two.
 */
export function routeCents(s: GameState, id: ProductId, from: number, to: number): number {
  const r = routeOf(s, id, from, to);
  const fill = routeFill(s, r);
  return Math.round((r.land - fill * (r.land - r.best)) * freightIndex(s));
}

/** Lanes added together by link: the weekly room in cents at the base rate. */
export function linkCapacity(book: HaulBook): Record<string, number> {
  const cap: Record<string, number> = {};
  for (const l of book.lanes) { const k = linkKey(l.mode, l.a, l.b); cap[k] = (cap[k] ?? 0) + l.level * TRANSPORT.lanes[l.mode].capacityCents; }
  return cap;
}

/**
 * Records a freight payment against the legs it paid for. `from` is the city it left; without one it came from outside
 * the realm by truck. The money has already left the shipper; `settleHaul` hands it to the carriers at the end of the week.
 */
export function noteHaul(s: GameState, cents: number, id?: ProductId, from?: number, to?: number): void {
  const book = s.haul;
  if (!book || cents <= 0) return;
  book.paid += cents;
  if (id === undefined || from === undefined || to === undefined || from === to) return;
  const r = routeOf(s, id, from, to);
  const fill = routeFill(s, r);
  const price = r.land - fill * (r.land - r.best);
  if (price <= 0) return;
  // Units moved, from what was paid: the payer was quoted `price` a unit at this week's level.
  const units = cents / (price * book.index);
  const p = (book.pair[pairKey(from, to)] ??= [0, 0]);
  p[0] += units * r.land;
  if (chargedBySize(id)) p[1] += units * r.land;
  for (const l of r.legs) {
    book.linkWant[l.link] = (book.linkWant[l.link] ?? 0) + units * l.cents;
    book.linkCents[l.link] = (book.linkCents[l.link] ?? 0) + (cents * fill * l.cents) / price;
  }
}
