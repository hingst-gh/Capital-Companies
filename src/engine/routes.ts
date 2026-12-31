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
import { TERMINAL_OF, TRANSPORT } from '../data/transport.ts';
import type { LaneMode, TerminalKind } from '../data/transport.ts';
import { distanceKm } from '../data/cities.ts';
import type { City } from '../data/cities.ts';
import { roundUnits } from '../data/land.ts';
import type { GameState, LandHolding } from './state.ts';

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

/** What a company's terminal took in and cost in its last week, in cents. */
export interface TerminalWeek { fee: number; upkeep: number; wages: number; depreciation: number; propertyTax: number; rent: number }
/** A port or airfield a company runs in a city, next to the city's own. It loads and unloads what sea and air lanes carry. */
export interface Terminal {
  id: number;
  kind: TerminalKind;
  city: number;
  /** 'you' for the player, a computer-run company's name otherwise. */
  owner: string;
  /** Levels open for work, and levels being built. */
  level: number;
  adding?: { levels: number; ticksLeft: number };
  /** Gross book value of the works and write-off so far, in cents. */
  book: number;
  accumDep: number;
  /** The land it stands on. Computer-run companies rent theirs; it is worked out from the level and never stored. */
  land?: LandHolding;
  opened: number;
  /** Set each week: the share of its crew it could hire, what it pays each of them, and what their work counts for (see Facility). */
  laborFill?: number;
  wageRate?: number;
  laborValue?: number;
  last?: TerminalWeek;
}

/** What the realm's freight did in one week. */
export interface HaulWeek {
  /** Cents shippers paid in all. */
  paid: number;
  /**
   * Of that: to company carriers for land haul, to lane owners, to company terminals, and to the public carrier and the
   * cities' own terminals (this part leaves the realm).
   */
  carriers: number;
  lanes: number;
  terminals: number;
  public: number;
  /** The part of `public` that was handling fees at the cities' own ports and airfields. */
  cityTerminals: number;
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
  /** Ports and airfields run by companies. */
  terminals?: Terminal[];
  nextTerminalId?: number;
  /** Goes up whenever a lane opens or closes, so route tables are rebuilt. */
  net: number;
  /** Share of each sea or air link's traffic that its lanes and the terminals at both ends have room for, by link key. Published for the next week. */
  fill: Record<string, number>;
  /**
   * This week so far. Cents paid in all, cents owed to each link's lanes, and the lane fees each link would earn with room
   * for all. Handling is left out of both; `handlingAt` works it out from them.
   */
  paid: number;
  linkCents: Record<string, number>;
  linkWant: Record<string, number>;
  /** Land-rate value of what moved between each pair of cities this week (all goods, and goods charged by size), by `a:b`. */
  pair: Record<string, [number, number]>;
  /** The same tallies for goods bought between two ticks. The coming week starts from them, so their freight is paid out with it. */
  early?: Pick<HaulBook, 'paid' | 'linkCents' | 'linkWant' | 'pair'>;
  lastPair?: Record<string, [number, number]>;
  lastWant?: Record<string, number>;
  /** Last week at each terminal, by `terminalKey`: handling fees at the base rate with room for all, and cents really paid. */
  lastTermWant?: Record<string, number>;
  lastTermPaid?: Record<string, number>;
  /** Weekly room of a city's own terminal where it is more than the default, by `terminalKey`. Set when an older save is loaded. */
  publicRoom?: Record<string, number>;
  last?: HaulWeek;
}

export function newHaulBook(): HaulBook {
  return { index: 1, lanes: [], nextLaneId: 1, net: 0, fill: {}, paid: 0, linkCents: {}, linkWant: {}, pair: {}, publicRoom: {}, terminals: [], nextTerminalId: 1 };
}

/** The name a company's lanes and terminals are listed under. */
export const ownerKey = (c: GameState): string => c.ai?.name ?? 'you';
export const linkKey = (mode: LaneMode, a: number, b: number): string => `${mode}:${Math.min(a, b)}:${Math.max(a, b)}`;
export const terminalKey = (kind: TerminalKind, city: number): string => `${kind}:${city}`;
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

/** One sea or air leg of a route and what it costs per unit at the base rate. `handle` is the part of `cents` that is handling, both ends together. */
export interface Leg { link: string; mode: LaneMode; a: number; b: number; cents: number; handle: number }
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
    const c = laneLegCost(id, l.mode, distanceKm(cities[l.a], cities[l.b])), handle = laneLegCost(id, l.mode, 0);
    for (const [i, j] of [[l.a, l.b], [l.b, l.a]]) if (c < cost[i * n + j]) { cost[i * n + j] = c; hop[i * n + j] = { link: key, mode: l.mode, a: l.a, b: l.b, cents: c, handle }; }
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

/** The share of a route's sea and air legs that lanes and terminals have room for this week (the tightest leg decides). */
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
 * Cents to move one unit between two cities this week. Where lanes or terminals are too small for all the traffic, only their
 * share of it rides at the lane price and the rest goes by truck, so the price sits between the two.
 */
export function routeCents(s: GameState, id: ProductId, from: number, to: number): number {
  const r = routeOf(s, id, from, to);
  const fill = routeFill(s, r);
  return Math.round((r.land - fill * (r.land - r.best)) * freightIndex(s));
}

/** Lanes added together by link: the weekly room in cents of lane fees at the base rate. */
export function linkCapacity(book: HaulBook): Record<string, number> {
  const cap: Record<string, number> = {};
  for (const l of book.lanes) { const k = linkKey(l.mode, l.a, l.b); cap[k] = (cap[k] ?? 0) + l.level * TRANSPORT.lanes[l.mode].capacityCents; }
  return cap;
}

/** Weekly room of the city's own terminal, in cents of handling fees at the base rate. An inland city has no port. */
export function publicTerminalRoom(s: GameState, kind: TerminalKind, city: number): number {
  const c = s.cities?.[city];
  if (!c || (kind === 'port' && !isCoastal(c))) return 0;
  const t = TRANSPORT.terminals[kind];
  return Math.max(t.publicMinCents, Math.round(t.publicPerPersonCents * c.people.reduce((a, b) => a + b, 0)), s.haul?.publicRoom?.[terminalKey(kind, city)] ?? 0);
}
/** The ports and airfields a company runs. */
export function terminalsOf(c: GameState): Terminal[] {
  return (c.haul?.terminals ?? []).filter((t) => t.owner === ownerKey(c));
}
/** Every level of a terminal, open or being built. */
export const terminalLevels = (t: Terminal): number => t.level + (t.adding?.levels ?? 0);
/** Land units this many levels of a terminal need. */
export const terminalUnits = (kind: TerminalKind, levels: number): number => roundUnits(TRANSPORT.terminals[kind].landPerLevel * levels);
/** Employees a terminal wants, those it has, and what it pays them a week in cents. */
export const terminalCrew = (t: Terminal): number => t.level * TRANSPORT.terminals[t.kind].crewPerLevel;
export const terminalStaff = (t: Terminal): number => terminalCrew(t) * (t.laborFill ?? 1);
export const terminalWages = (t: Terminal): number => Math.round(terminalStaff(t) * (t.wageRate ?? K.weeklyWage[1]));
/** Weekly room of one company terminal with the crew it has, in cents of handling fees at the base rate. */
export function roomOfTerminal(t: Terminal): number {
  return Math.floor(t.level * TRANSPORT.terminals[t.kind].capacityCents * (t.laborFill ?? 1) * (t.laborValue ?? 1));
}
/** Weekly room of all company terminals of a kind in a city. */
export function companyTerminalRoom(s: GameState, kind: TerminalKind, city: number): number {
  let room = 0;
  for (const t of s.haul?.terminals ?? []) if (t.kind === kind && t.city === city) room += roomOfTerminal(t);
  return room;
}
/** Weekly handling room of every terminal of a kind in a city: the companies' and the city's own. */
export function terminalRoom(s: GameState, kind: TerminalKind, city: number): number {
  return companyTerminalRoom(s, kind, city) + publicTerminalRoom(s, kind, city);
}

/** The two terminals a link uses, and the handling fee paid at each of them per cent of lane fee. */
export function linkEnds(s: GameState, link: string): { kind: TerminalKind; cities: [number, number]; perEnd: number } {
  const [mode, a, b] = link.split(':') as [LaneMode, string, string];
  const t = TRANSPORT.lanes[mode], A = s.cities?.[+a], B = s.cities?.[+b];
  const km = A && B ? Math.max(1, distanceKm(A, B)) : 1;
  return { kind: TERMINAL_OF[mode], cities: [+a, +b], perEnd: t.terminalKm / (t.perKm * km) / 2 };
}
/** Handling fees at each terminal, by `terminalKey`, that come with these lane fees by link. */
export function handlingAt(s: GameState, fees: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const link of Object.keys(fees).sort()) {
    const e = linkEnds(s, link);
    for (const c of e.cities) { const k = terminalKey(e.kind, c); out[k] = (out[k] ?? 0) + fees[link] * e.perEnd; }
  }
  return out;
}

/**
 * The share of each link's traffic that can really move: the least of what its lanes and the terminals at both ends have
 * room for. A full terminal serves the same share of every link, except that a link whose lanes bring less than that
 * leaves its room to the others. `fees` is the traffic in cents of lane fees at `level` times the base rate. `roomAt` can
 * stand in for the terminals' real room, to ask what would move if one were larger.
 */
export function linkShares(s: GameState, fees: Record<string, number>, caps: Record<string, number>, level = 1,
  roomAt: (kind: TerminalKind, city: number) => number = (kind, city) => terminalRoom(s, kind, city)): Record<string, number> {
  const share: Record<string, number> = {};
  const calls = new Map<string, { kind: TerminalKind; city: number; loads: { load: number; most: number }[]; links: string[] }>();
  for (const link of Object.keys(fees).sort()) {
    const e = linkEnds(s, link), want = fees[link] / level;
    share[link] = want > 0 ? Math.min(1, (caps[link] ?? 0) / want) : 1;
    for (const city of e.cities) {
      const k = terminalKey(e.kind, city);
      let t = calls.get(k);
      if (!t) { t = { kind: e.kind, city, loads: [], links: [] }; calls.set(k, t); }
      t.links.push(link);
      if (want > 0) t.loads.push({ load: want * e.perEnd, most: share[link] });
    }
  }
  const limits: [string, number][] = [];
  for (const t of calls.values()) {
    let room = roomAt(t.kind, t.city), rest = t.loads.reduce((a, l) => a + l.load, 0), limit = 1;
    for (const l of t.loads.sort((x, y) => x.most - y.most)) {
      if (rest > 0 && l.most * rest >= room) { limit = Math.min(1, room / rest); break; }
      room -= l.most * l.load; rest -= l.load;
    }
    for (const link of t.links) limits.push([link, limit]);
  }
  for (const [link, limit] of limits) share[link] = Math.min(share[link], limit);
  return share;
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
    book.linkWant[l.link] = (book.linkWant[l.link] ?? 0) + units * (l.cents - l.handle);
    book.linkCents[l.link] = (book.linkCents[l.link] ?? 0) + (cents * fill * (l.cents - l.handle)) / price;
  }
}
