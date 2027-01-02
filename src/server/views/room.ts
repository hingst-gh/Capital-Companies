/**
 * What companies can make in a city, and the room of their ports and airfields, without telling what one private company has. How many buildings
 * and levels it runs is its own business, and a sum that only it is in gives that away, as what one building or level can do is in the catalog.
 *
 *  - In what everybody is sent, a sum of one or two companies is left out if one of them is private: with two, each would know the other by taking away
 *    its own.
 *  - In what one company asks, its own part is exact, and so is the rest unless that is exactly one company and private. Then the rest is given in
 *    quarters, of what is wanted or of the city's own room. All that is wanted is the most that is told.
 *
 * Where a listed company is in the sum too, the sum stays exact: what that one has is not told either, so nothing can be taken away.
 */
import { isLab } from '../../data/recipes.ts';
import type { ProductId } from '../../data/recipes.ts';
import { TRANSPORT } from '../../data/transport.ts';
import type { TerminalKind } from '../../data/transport.ts';
import * as E from '../../engine/index.ts';
import type { BuildBrief, GameState, World } from '../../engine/index.ts';
import { num } from './plain.ts';

const STEP = 0.25;
const nearest = (x: number, whole: number): number => Math.round(x / (whole * STEP)) * whole * STEP;
const hides = (some: GameState[]): boolean => some.some((c) => !E.isPublic(c));
/** Whether a sum over these companies may not be told to everybody. */
const traceable = (some: GameState[]): boolean => some.length <= 2 && hides(some);

// --- what can be made -----------------------------------------------------------------------
/** The companies that `w.realmSites` counts for a product, in one city each. */
const makersIn = (w: World, id: ProductId, city: number): GameState[] => E.runningOf(w).filter((c) => c.facilities.some((f) => f.recipe === id && (f.city ?? 0) === city));
/** What the buildings of all companies in a city can make of each product a week, for everybody. Null where it is left out. Labs are not in it at all: nobody is told where others do research. */
export const capacityIn = (w: World, city: number): Partial<Record<ProductId, number | null>> =>
  Object.fromEntries((Object.entries(w.realmSites ?? {}) as [ProductId, number[]][]).filter(([id]) => !isLab(id)).map(([id, at]) => [id, at[city] && traceable(makersIn(w, id, city)) ? null : num(at[city] ?? 0)]));

interface Supply { capacity: number | null; /** The part of what is wanted that today's makers cannot make; below zero they make too much. */ room: number | null; /** The part of one private company is in quarters of what is wanted. */ rough: boolean }
const roomOf = (want: number, made: number): number => (want > 0 ? (want - made) / want : made > 0 ? -1 : 0);
/** What can be made in the realm and in each city, as `c` is told it. */
export function supplyFor(c: GameState, id: ProductId, brief: BuildBrief): { all: Supply; cities: Supply[] } {
  // Nobody buys what a lab does, and nobody is told of the labs of others.
  if (isLab(id)) { const none: Supply = { capacity: null, room: null, rough: false }; return { all: none, cities: brief.cities.map(() => none) }; }
  const w = E.worldOf(c), people = brief.households, want = people + brief.business;
  const wantIn = (i: number): number => brief.cities[i].demand + (people > 0 ? (brief.business * brief.cities[i].demand) / people : brief.business / Math.max(1, brief.cities.length));
  // What can be shipped is measured against the whole realm: one city often makes it for all.
  const shown = (hidden: number, of: number): number => (of > 0 ? Math.min(of, nearest(hidden, of)) : 0);
  let hidden = 0, told = 0; const whose = new Set<GameState>();
  const cities = brief.cities.map((x, i): Supply => {
    const others = makersIn(w, id, x.city).filter((o) => o !== c);
    if (others.length !== 1 || !hides(others)) return { capacity: num(x.capacity), room: num(brief.roomByCity[i]), rough: false };
    // Theirs, not the sum without ours: orders of ours that wait would move what is left over a step, and so tell how near it is.
    const rest = Math.min(x.capacity, E.realmSitesOf(others, brief.cities.length)[id]?.[x.city] ?? 0), own = x.capacity - rest;
    hidden += rest; whose.add(others[0]);
    const of = brief.local ? wantIn(i) : want, part = shown(rest, of), capacity = own + part;
    told += part;
    return { capacity: of > 0 ? num(capacity) : null, room: num(wantIn(i) > 0 ? roomOf(wantIn(i), capacity) : -1), rough: true };
  });
  // The cities that are exact could be taken away from an exact sum. What is left then may be of two companies, but not of one.
  if (whose.size !== 1) return { all: { capacity: num(brief.capacity), room: num(brief.room), rough: false }, cities };
  // What can be sold only where it is made is the sum of the cities, each at most what it wants.
  const capacity = brief.capacity - hidden + (brief.local ? told : shown(hidden, want));
  return { all: { capacity: want > 0 ? num(capacity) : null, room: num(want > 0 ? roomOf(want, capacity) : -1), rough: true }, cities };
}

// --- ports and airfields --------------------------------------------------------------------
/** The companies with a port or airfield in a city, or building one there. */
function operatorsAt(w: World, kind: TerminalKind, city: number): GameState[] {
  const keys = new Set((w.haul?.terminals ?? []).filter((t) => t.kind === kind && t.city === city).map((t) => t.owner));
  return E.companiesOf(w).filter((c) => keys.has(E.keyOf(c)));
}
/**
 * Last week's handling at a city's ports or airfields against their room, for everybody. Companies' own come first, the city's take the rest.
 * With `rough` the companies' figures are null and the use of the city's own is in quarters of its room, as the companies' follows from it.
 */
export function terminalUse(s: GameState, kind: TerminalKind, city: number) {
  const key = E.terminalKey(kind, city), companyRoom = E.companyTerminalRoom(s, kind, city), cityRoom = E.publicTerminalRoom(s, kind, city), rough = traceable(operatorsAt(E.worldOf(s), kind, city));
  const moved = Math.min(companyRoom + cityRoom, (s.haul?.lastTermPaid?.[key] ?? 0) / (s.haul?.index || 1)), company = Math.min(moved, companyRoom), rest = moved - company;
  return { companyRoom: rough ? null : num(companyRoom), cityRoom: num(cityRoom), companyUsed: rough ? null : num(company), cityUsed: num(rough ? nearest(rest, cityRoom) : rest), wanted: num(s.haul?.lastTermWant?.[key] ?? 0), rough };
}
/**
 * The quote for a port or airfield, as `c` is told it. Where the only other company there is private, its room counts as the nearest quarter of the
 * city's own room, and one quarter at least. The expected use and the money follow from that, or they would tell the real one.
 */
export function quoteFor(c: GameState, ...[kind, city, levels, tenure]: Parameters<typeof E.terminalQuote> extends [GameState, ...infer R] ? R : never): E.TerminalQuote & { rough: boolean } {
  const others = operatorsAt(E.worldOf(c), kind, city).filter((o) => o !== c), theirs = others.length === 1 && hides(others) ? E.keyOf(others[0]) : null;
  if (theirs === null) return { ...E.terminalQuote(c, kind, city, levels, tenure), rough: false };
  const x = E.trialWorld(c), t = x.haul!.terminals!.find((y) => y.owner === theirs && y.kind === kind && y.city === city)!, one = TRANSPORT.terminals[kind].capacityCents, whole = E.publicTerminalRoom(c, kind, city);
  t.level = Math.max(STEP * whole, nearest(E.terminalLevels(t) * one, whole)) / one; delete t.adding;
  return { ...E.terminalQuote(x, kind, city, levels, tenure), rough: true };
}
