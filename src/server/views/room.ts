/**
 * What companies can make in a city, what they use, and the room of their ports and airfields, without telling what one private company has. How many buildings
 * and levels it runs is its own business, and a sum that only it is in gives that away, as what one building or level can do is in the catalog.
 *
 *  - In what everybody is sent, a sum of one or two companies is left out if one of them is private: with two, each would know the other by taking away
 *    its own.
 *  - In what one company asks, its own part is exact, and so is the rest unless that is exactly one company and private. Then the rest is given in
 *    quarters: of what is wanted for what it makes (all of that is the most that is told), of what the exchange deals in a week for what it uses, and of
 *    the city's own room for a port. What follows from a rounded figure is worked out from the rounded one.
 *
 * Where a listed company is in the sum too, the sum stays exact: what that one has is not told either, so nothing can be taken away.
 */
import { isLab } from '../../data/recipes.ts';
import type { ProductId } from '../../data/recipes.ts';
import { tunedRecipes } from '../../data/balance.ts';
import { TRANSPORT } from '../../data/transport.ts';
import type { TerminalKind } from '../../data/transport.ts';
import * as E from '../../engine/index.ts';
import type { BuildBrief, GameState, World } from '../../engine/index.ts';
import { num } from './plain.ts';

const STEP = 0.25;
const steps = (x: number, step: number): number => Math.round(x / step) * step;
const nearest = (x: number, whole: number): number => steps(x, whole * STEP);
const hides = (some: GameState[]): boolean => some.some((c) => !E.isPublic(c));
/** Whether a sum over these companies may not be told to everybody. */
const traceable = (some: GameState[]): boolean => some.length <= 2 && hides(some);

// --- what can be made -----------------------------------------------------------------------
/** The companies that `w.realmSites` counts for a product, in one city each. */
const makersIn = (w: World, id: ProductId, city: number): GameState[] => E.runningOf(w).filter((c) => c.facilities.some((f) => f.recipe === id && (f.city ?? 0) === city));
/** What the buildings of all companies in a city can make of each product a week, for everybody. Null where it is left out. Labs are not in it at all: nobody is told where others do research. */
export const capacityIn = (w: World, city: number): Partial<Record<ProductId, number | null>> =>
  Object.fromEntries((Object.entries(w.realmSites ?? {}) as [ProductId, number[]][]).filter(([id]) => !isLab(id)).map(([id, at]) => [id, at[city] && traceable(makersIn(w, id, city)) ? null : num(at[city] ?? 0)]));

/**
 * What each running company needs of a product a week, by product: the sum of these is the engine's `realmNeeds`. Computer-run companies are companies like
 * any other here. What homes, the government and the exchange want is not in this sum, and is no company's secret.
 */
type Needs = Map<ProductId, Map<GameState, number>>;
export function needsOf(w: World): Needs {
  const out: Needs = new Map();
  for (const c of E.runningOf(w)) for (const [id, n] of E.weeklyNeeds(c, w.tick)) if (n > 0) { if (!out.has(id)) out.set(id, new Map()); out.get(id)!.set(c, n); }
  return out;
}
/** What companies use of a product a week, for everybody. Null where it is left out. */
export const needIn = (w: World, id: ProductId, needs: Needs): number | null => (traceable([...(needs.get(id)?.keys() ?? [])]) ? null : num(w.realmNeeds?.[id] ?? 0));
/** The same as `c` is told it: where the only other user is private, its part is in quarters of what the exchange deals in a week (`depthMilli`), which is the same whoever asks and whatever it has ordered. */
function needFor(c: GameState, id: ProductId, all: number, needs: Needs): { business: number; /** That without our own where it is rounded, for measuring: orders of ours that wait change our own. */ fixed: number; rough: boolean } {
  const users = needs.get(id), others = [...(users?.keys() ?? [])].filter((o) => o !== c);
  if (others.length !== 1 || !hides(others)) return { business: all, fixed: all, rough: false };
  const theirs = nearest(users!.get(others[0])!, tunedRecipes()[id].depthMilli);
  return { business: (users!.get(c) ?? 0) + theirs, fixed: theirs, rough: true };
}

interface Supply { capacity: number | null; /** The part of what is wanted that today's makers cannot make; below zero they make too much. Null where too little is known of what is wanted. */ room: number | null; /** The part of one private company in `capacity` is in quarters of what is wanted. */ rough: boolean }
/** What can be made in the realm and in each city, and what companies use, as `c` is told it. With `roughNeed` the part of one private company in `business` is rounded, and every `room` goes by that. */
export function supplyFor(c: GameState, id: ProductId, brief: BuildBrief, needs: Needs = needsOf(E.worldOf(c))): { business: number | null; roughNeed: boolean; all: Supply; cities: Supply[] } {
  // Nobody buys what a lab does, and nobody is told of the labs of others.
  if (isLab(id)) { const none: Supply = { capacity: null, room: null, rough: false }; return { business: 0, roughNeed: false, all: none, cities: brief.cities.map(() => none) }; }
  const w = E.worldOf(c), people = brief.households, { business, fixed, rough: roughNeed } = needFor(c, id, brief.business, needs), want = people + business;
  const roomOf = (of: number, made: number): number | null => num(of > 0 ? (of - made) / of : roughNeed ? null : made > 0 ? -1 : 0);
  const wantIn = (i: number, used = business): number => brief.cities[i].demand + (people > 0 ? (used * brief.cities[i].demand) / people : used / Math.max(1, brief.cities.length));
  // What can be shipped is measured against the whole realm: one city often makes it for all.
  const shown = (hidden: number, of: number): number => (of > 0 ? Math.min(of, nearest(hidden, of)) : 0);
  let hidden = 0, told = 0; const whose = new Set<GameState>();
  const cities = brief.cities.map((x, i): Supply => {
    const others = makersIn(w, id, x.city).filter((o) => o !== c);
    if (others.length !== 1 || !hides(others)) return { capacity: num(x.capacity), room: roughNeed ? roomOf(wantIn(i), x.capacity) : num(brief.roomByCity[i]), rough: false };
    // Theirs, not the sum without ours: orders of ours that wait would move what is left over a step, and so tell how near it is.
    const rest = Math.min(x.capacity, E.realmSitesOf(others, brief.cities.length)[id]?.[x.city] ?? 0), own = x.capacity - rest;
    hidden += rest; whose.add(others[0]);
    const of = brief.local ? wantIn(i, fixed) : people + fixed, part = shown(rest, of), capacity = own + part;
    told += part;
    return { capacity: of > 0 ? num(capacity) : null, room: of > 0 ? roomOf(wantIn(i), capacity) : roughNeed ? null : -1, rough: true };
  });
  const need = { business: num(business), roughNeed };
  // The cities that are exact could be taken away from an exact sum. What is left then may be of two companies, but not of one.
  if (whose.size !== 1) return { ...need, all: { capacity: num(brief.capacity), room: roughNeed ? roomOf(want, brief.capacity) : num(brief.room), rough: false }, cities };
  // What can be sold only where it is made is the sum of the cities, each at most what it wants.
  const of = people + fixed, capacity = brief.capacity - hidden + (brief.local ? told : shown(hidden, of));
  return { ...need, all: { capacity: of > 0 ? num(capacity) : null, room: of > 0 ? roomOf(want, capacity) : roughNeed ? null : -1, rough: true }, cities };
}

// --- ports and airfields --------------------------------------------------------------------
/** The steps in which room at a city's ports or airfields is told: quarters of the city's own, or three levels of a company's where that is more. In a small city a quarter is about one level, and would tell how many there are. */
const portStep = (kind: TerminalKind, cityRoom: number): number => Math.max(STEP * cityRoom, 3 * TRANSPORT.terminals[kind].capacityCents);
/** The companies with a port or airfield in a city, or building one there. */
function operatorsAt(w: World, kind: TerminalKind, city: number): GameState[] {
  const keys = new Set((w.haul?.terminals ?? []).filter((t) => t.kind === kind && t.city === city).map((t) => t.owner));
  return E.companiesOf(w).filter((c) => keys.has(E.keyOf(c)));
}
/**
 * Last week's handling at a city's ports or airfields against their room, for everybody. Companies' own come first, the city's take the rest.
 * With `rough` the companies' figures are null and the use of the city's own is in steps (`portStep`), as the companies' follows from it.
 */
export function terminalUse(s: GameState, kind: TerminalKind, city: number) {
  const key = E.terminalKey(kind, city), companyRoom = E.companyTerminalRoom(s, kind, city), cityRoom = E.publicTerminalRoom(s, kind, city), rough = traceable(operatorsAt(E.worldOf(s), kind, city));
  const moved = Math.min(companyRoom + cityRoom, (s.haul?.lastTermPaid?.[key] ?? 0) / (s.haul?.index || 1)), company = Math.min(moved, companyRoom), rest = moved - company;
  return { companyRoom: rough ? null : num(companyRoom), cityRoom: num(cityRoom), companyUsed: rough ? null : num(company), cityUsed: num(rough ? Math.min(cityRoom, steps(rest, portStep(kind, cityRoom))) : rest), wanted: num(s.haul?.lastTermWant?.[key] ?? 0), rough };
}
/**
 * The quote for a port or airfield, as `c` is told it. Where what everybody is sent leaves the companies' room out for the sake of somebody else, the room of
 * the others is in steps (`portStep`), and one step at least. That is so with two others as well, one of them private: levels
 * are few and all alike, so a sum of two levels is one each. The expected use and the money follow from that, or they would tell the real one.
 */
export function quoteFor(c: GameState, ...[kind, city, levels, tenure]: Parameters<typeof E.terminalQuote> extends [GameState, ...infer R] ? R : never): E.TerminalQuote & { rough: boolean } {
  const all = operatorsAt(E.worldOf(c), kind, city), others = all.filter((o) => o !== c), keys = others.map(E.keyOf);
  if (!traceable(all) || !hides(others)) return { ...E.terminalQuote(c, kind, city, levels, tenure), rough: false };
  const x = E.trialWorld(c), theirs = x.haul!.terminals!.filter((y) => keys.includes(y.owner) && y.kind === kind && y.city === city), one = TRANSPORT.terminals[kind].capacityCents, step = portStep(kind, E.publicTerminalRoom(c, kind, city));
  const told = Math.max(step, steps(theirs.reduce((a, t) => a + E.terminalLevels(t), 0) * one, step));
  theirs.forEach((t, i) => { t.level = i === 0 ? told / one : 0; t.adding = undefined; });
  return { ...E.terminalQuote(x, kind, city, levels, tenure), rough: true };
}

// --- who was paid for freight ----------------------------------------------------------------
type Paid = 'carriers' | 'lanes' | 'terminals';
/**
 * Who was paid for last week's freight, for everybody. What the companies with depots, lanes, or ports and airfields took is a sum of its own each. One that
 * would tell what a private company took is in quarters of all that was paid. So is what the public carrier and the cities took, as all the parts add up to what
 * was paid, and the cities' ports with the companies'. `rough` lists what is rounded.
 */
export function freightWeek(w: World) {
  const book = w.haul, last = book?.last;
  if (!last) return null;
  const took: Record<Paid, (c: GameState) => boolean> = {
    carriers: (c) => (c.hauled ?? 0) > 0, lanes: (c) => Object.values(c.laneFees ?? {}).some((n) => n > 0), terminals: (c) => E.terminalsOf(c).some((t) => (t.last?.fee ?? 0) > 0),
  };
  const hidden = (['carriers', 'lanes', 'terminals'] as Paid[]).filter((k) => last[k] > 0 && traceable(E.companiesOf(w).filter(took[k])));
  const rough: (Paid | 'public' | 'cityTerminals')[] = [...hidden, ...(hidden.length ? ['public' as const] : []), ...(hidden.includes('terminals') ? ['cityTerminals' as const] : [])];
  const of = (k: typeof rough[number]): number | null => num(rough.includes(k) ? Math.round(nearest(last[k] ?? 0, last.paid)) : last[k] ?? 0);
  return { paid: num(last.paid), carriers: of('carriers'), lanes: of('lanes'), terminals: of('terminals'), public: of('public'), cityTerminals: of('cityTerminals'), rough };
}
