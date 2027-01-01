/**
 * Ports and airfields that companies build. A terminal stands on land in a city's harbor or airfield district, takes a few
 * weeks to build, needs a crew, and earns the handling fee on what sea and air lanes bring through the city. Company
 * terminals work first, up to their room; the city's own takes the rest. They can be grown without a limit: what slows a
 * large one is the price of its land. The fees themselves are paid out in `settleHaul`.
 */
import { K } from '../data/constants.ts';
import { TRANSPORT } from '../data/transport.ts';
import type { TerminalKind } from '../data/transport.ts';
import { complexity, terminalValue, trailingRevenue, weeklyWages } from './company.ts';
import { defaultTenure, quoteLand, saleProceeds, terminalRent } from './districts.ts';
import { landError, plotShortfall, releaseLand, settlePlot, takeLand } from './land.ts';
import { post } from './ledger.ts';
import { badPaying, pay, shortOf } from './paying.ts';
import type { Paying } from './paying.ts';
import {
  companyTerminalRoom, freightIndex, handlingAt, isCoastal, linkCapacity, linkShares, ownerKey, publicTerminalRoom, terminalKey, terminalLevels,
  terminalUnits, terminalWages, terminalsOf,
} from './routes.ts';
import type { Terminal } from './routes.ts';
import type { GameState, Tenure } from './state.ts';
import { badChoice, badCity } from './validate.ts';

type Result = string | null;
const badKind = badChoice(Object.keys(TRANSPORT.terminals));
export const TERMINAL_NAME: Record<TerminalKind, string> = { port: 'Port', airport: 'Airfield' };

/**
 * Handling a week, in cents at the base rate, that would come to a terminal if every terminal had room for all: what last
 * week's traffic brings on the lanes there are, or on lanes that had grown by a share of what they lack.
 */
export function handlingWanted(s: GameState, kind: TerminalKind, city: number, laneGrowth = 0): number {
  return allHandling(s, laneGrowth)[terminalKey(kind, city)] ?? 0;
}
function allHandling(s: GameState, laneGrowth: number): Record<string, number> {
  const book = s.haul, want = book?.lastWant;
  if (!book || !want) return {};
  const caps = linkCapacity(book), fees: Record<string, number> = {};
  for (const [link, w] of Object.entries(want)) caps[link] = (caps[link] ?? 0) + laneGrowth * Math.max(0, w - (caps[link] ?? 0));
  const share = linkShares(s, want, caps, 1, () => Infinity);
  for (const link of Object.keys(want)) fees[link] = want[link] * share[link];
  return handlingAt(s, fees);
}
/** Room of the company terminals of a kind in a city once everything being built is open and fully crewed. */
function roomPlanned(s: GameState, kind: TerminalKind, city: number): number {
  let levels = 0;
  for (const t of s.haul?.terminals ?? []) if (t.kind === kind && t.city === city) levels += terminalLevels(t);
  return levels * TRANSPORT.terminals[kind].capacityCents;
}

export interface TerminalQuote {
  error?: string;
  levels: number;
  /** Cents for the works, for the land if it is bought, and both together. */
  works: number; land: number; cost: number;
  landUnits: number; tenure: Tenure;
  /** Handling these levels can do in a week, in cents of fees at the base rate, and the Employees they need. */
  capacity: number; crew: number;
  /** Handling a week the city's lanes bring, in cents at the base rate, and the room there is for it: companies' (with what they are building) and the city's own. */
  traffic: number; companyRoom: number; publicRoom: number;
  /** Expected use of the new levels (0 to 1), and their week in cents at today's freight price. */
  use: number; fee: number; wages: number; upkeep: number; depreciation: number; propertyTax: number; rent: number; overhead: number;
  pretax: number; afterTax: number;
  /** Expected after-tax return a year on the cost. */
  roic: number;
}
/** What a new port or airfield in a city, or more levels on one we have, would cost and earn, judged on last week's lanes. */
export function terminalQuote(s: GameState, kind: TerminalKind, city: number, levels = 1, tenure: Tenure = defaultTenure()): TerminalQuote {
  const t = TRANSPORT.terminals[kind], c = s.cities?.[city];
  levels = Math.max(1, Math.round(levels) || 1);
  const landUnits = terminalUnits(kind, levels), works = t.worksCents * levels, capacity = t.capacityCents * levels, crew = t.crewPerLevel * levels;
  const q: TerminalQuote = { levels, works, land: 0, cost: works, landUnits, tenure, capacity, crew, traffic: 0, companyRoom: 0, publicRoom: 0, use: 0,
    fee: 0, wages: 0, upkeep: 0, depreciation: 0, propertyTax: 0, rent: 0, overhead: 0, pretax: 0, afterTax: 0, roic: 0 };
  if (!c) return { ...q, error: 'No such city' };
  if (kind === 'port' && !isCoastal(c)) return { ...q, error: 'A port needs a city on the coast' };
  const bad = s.ai ? null : landError(s, city, t.district, tenure);
  if (bad) return { ...q, error: bad };
  if (s.ai) q.rent = terminalRent(s, kind, levels, city);
  else {
    const lot = quoteLand(s, city, t.district, landUnits);
    if (tenure === 'buy') q.land = lot.cost; else q.rent = lot.weekly;
  }
  q.cost = works + q.land;
  q.traffic = Math.round(handlingWanted(s, kind, city));
  q.companyRoom = roomPlanned(s, kind, city);
  q.publicRoom = publicTerminalRoom(s, kind, city);
  // Company terminals share the work by size, and all of it before the city's own gets any.
  q.use = Math.min(1, q.traffic / (q.companyRoom + capacity));
  q.fee = capacity * q.use * freightIndex(s);
  q.wages = crew * (s.econ?.[city]?.wage[0] ?? K.weeklyWage[1]);
  q.upkeep = q.fee * t.upkeepShare;
  q.depreciation = works / K.depreciationTicks;
  q.propertyTax = (q.cost * K.propertyTaxRate) / K.ticksPerYear;
  const now = complexity(s).adminRate, admin = s.ai ? now : complexity(s, { recipe: 'M28', level: levels, crew }).adminRate;
  q.overhead = q.fee * K.sgaRevenueShare * (1 + admin) + q.wages * admin;
  if (admin > now) {
    // Going further over the Complexity cap raises the admin rate on everything else we run.
    const payroll = s.facilities.reduce((a, f) => a + weeklyWages(f), 0) + terminalsOf(s).reduce((a, x) => a + terminalWages(x), 0);
    q.overhead += (admin - now) * (payroll + K.sgaFixedWeekly + trailingRevenue(s) * K.sgaRevenueShare);
  }
  q.pretax = q.fee - q.wages - q.upkeep - q.depreciation - q.propertyTax - q.rent - q.overhead;
  q.afterTax = q.pretax > 0 ? q.pretax * (1 - K.corpTaxRate) : q.pretax;
  q.roic = (q.afterTax * K.ticksPerYear) / q.cost;
  return q;
}

/** Orders levels of works, on a new terminal or one the company has in that city. They open after `K.buildTicks` weeks. */
function addLevels(s: GameState, c: GameState, kind: TerminalKind, city: number, levels: number, at?: Terminal): Terminal {
  const book = s.haul!, cost = TRANSPORT.terminals[kind].worksCents * levels;
  let t = at;
  if (!t) {
    book.nextTerminalId ??= 1;
    t = { id: book.nextTerminalId++, kind, city, owner: ownerKey(c), level: 0, book: 0, accumDep: 0, opened: s.tick };
    (book.terminals ??= []).push(t);
  }
  post(c.ledger, { ppe: cost, cash: -cost }, c.cf, 'investing');
  t.book += cost;
  t.adding = { levels, ticksLeft: K.buildTicks };
  return t;
}
const wholeLevels = (n: number): boolean => Number.isSafeInteger(n) && n >= 1;

/**
 * Builds a port or airfield in a city. Its land is bought or rented in the harbor or airfield district, or taken from a plot
 * we hold there: what the plot lacks is bought or rented, what is left over goes back to the city.
 */
export function openTerminal(s: GameState, kind: TerminalKind, city: number, opts: { levels?: number; tenure?: Tenure; plotId?: number } & Paying = {}): Result {
  const bad = badKind(kind) ?? badCity(s, city) ?? badPaying(opts);
  if (bad) return bad;
  if (!s.haul) return 'Freight starts next week';
  const levels = opts.levels ?? 1, tenure = opts.tenure ?? defaultTenure();
  if (!wholeLevels(levels)) return 'Enter a whole number of levels';
  const plot = opts.plotId === undefined ? undefined : s.plots?.find((p) => p.id === opts.plotId);
  const rule = TRANSPORT.terminals[kind];
  if (opts.plotId !== undefined && !plot) return 'No such plot';
  if (plot && (plot.city !== city || plot.district !== rule.district)) return `The plot has to be ${rule.district} land in the same city`;
  const q = terminalQuote(s, kind, city, levels, tenure);
  if (q.error) return q.error;
  if (terminalsOf(s).some((t) => t.kind === kind && t.city === city)) return `We already run ${kind === 'port' ? 'a port' : 'an airfield'} here: expand it`;
  const total = q.works + (plot ? plotShortfall(s, plot, q.landUnits, tenure) : q.land);
  const refused = Number.isSafeInteger(total) ? pay(s, total, opts.credit) : shortOf(total);
  if (refused) return refused;
  const land = plot ? settlePlot(s, plot, q.landUnits, tenure) : takeLand(s, city, rule.district, q.landUnits, tenure);
  addLevels(s, s, kind, city, levels).land = land;
  return null;
}
/** How more land for a terminal would be taken when nobody says: the way it holds what it has. */
export function terminalTenure(t: Terminal): Tenure {
  const now: Tenure = t.land && t.land.owned <= 0 && t.land.rented > 0 ? 'rent' : 'buy';
  return now === 'rent' ? 'rent' : defaultTenure();
}
/** Adds levels to one of our terminals. What is open keeps working meanwhile. */
export function expandTerminal(s: GameState, id: number, levels = 1, tenure?: Tenure, opts: Paying = {}): Result {
  const bad = badPaying(opts);
  if (bad) return bad;
  const t = terminalsOf(s).find((x) => x.id === id);
  if (!t) return 'No such terminal';
  if (t.adding) return 'Still under construction';
  if (!wholeLevels(levels)) return 'Enter a whole number of levels';
  const how = tenure ?? terminalTenure(t);
  const q = terminalQuote(s, t.kind, t.city, levels, how);
  if (q.error) return q.error;
  const refused = Number.isSafeInteger(q.cost) ? pay(s, q.cost, opts.credit) : shortOf(q.cost);
  if (refused) return refused;
  t.land = takeLand(s, t.city, TRANSPORT.terminals[t.kind].district, q.landUnits, how, t.land);
  addLevels(s, s, t.kind, t.city, levels, t);
  return null;
}
/** What selling a terminal today would pay: its works at the discount every building sells at, and its land. */
export function terminalSaleValue(s: GameState, t: Terminal): number {
  const v = terminalValue(s, t);
  return Math.round(v.works * K.divestRecovery) + saleProceeds(v.land);
}
/** Sells one of our terminals: the works at a discount to their market value, and the land back to the city. A lease just ends. */
export function closeTerminal(s: GameState, id: number): Result {
  const book = s.haul, t = terminalsOf(s).find((x) => x.id === id);
  if (!book || !t) return 'No such terminal';
  const net = t.book - t.accumDep, proceeds = Math.round(terminalValue(s, t).works * K.divestRecovery);
  post(s.ledger, { cash: proceeds, accumDep: t.accumDep, disposal: net - proceeds, ppe: -t.book }, s.cf, 'investing');
  releaseLand(s, t.city, t.land);
  book.terminals = book.terminals!.filter((x) => x !== t);
  return null;
}

/** Start of the week: levels being built get nearer to opening. */
export function terminalTimers(c: GameState): void {
  for (const t of terminalsOf(c)) if (t.adding && --t.adding.ticksLeft <= 0) { t.level += t.adding.levels; delete t.adding; }
}
/** The week's write-off and property tax on a company's terminals. Levels still being built carry neither, as with buildings. */
export function chargeTerminals(s: GameState): void {
  let dep = 0, tax = 0;
  for (const t of terminalsOf(s)) {
    const open = t.level / Math.max(1, terminalLevels(t)), cost = Math.round(t.book * open);
    const d = Math.min(t.book - t.accumDep, Math.ceil(cost / K.depreciationTicks));
    const p = Math.round(((cost + (t.land?.cost ?? 0) * open) * K.propertyTaxRate) / K.ticksPerYear);
    t.accumDep += d; dep += d; tax += p;
    if (t.last) { t.last.depreciation = d; t.last.propertyTax = p; }
  }
  if (dep) post(s.ledger, { depreciation: dep, accumDep: -dep });
  if (tax) post(s.ledger, { propertyTax: tax, taxesPayable: -tax });
}

/**
 * A computer-run carrier builds ports and airfields, the shortest of room first. It builds at once what the lanes will need
 * over the coming quarter and nobody has room for, then part of what is missing to the companies' share of the work. It
 * builds only where a level should pay, with at most half its cash each time.
 */
export function buildTerminals(s: GameState, c: GameState): void {
  const soon = allHandling(s, TRANSPORT.aiTerminalLead), jobs: { kind: TerminalKind; city: number; gap: number }[] = [];
  for (const key of Object.keys(soon).sort()) {
    const [kind, at] = key.split(':') as [TerminalKind, string], city = +at;
    const room = roomPlanned(s, kind, city);
    const short = soon[key] - room - publicTerminalRoom(s, kind, city), share = TRANSPORT.aiTerminalStep * (soon[key] * TRANSPORT.aiTerminalCoverage - room);
    const gap = Math.max(short, share);
    if (gap >= TRANSPORT.terminals[kind].capacityCents) jobs.push({ kind, city, gap });
  }
  for (const j of jobs.sort((a, b) => b.gap - a.gap)) {
    const t = TRANSPORT.terminals[j.kind], mine = terminalsOf(c).find((x) => x.kind === j.kind && x.city === j.city);
    const levels = Math.min(Math.floor(j.gap / t.capacityCents), Math.floor((c.ledger.cash * 0.5) / t.worksCents));
    if (levels < 1 || mine?.adding || terminalQuote(c, j.kind, j.city, levels).roic < TRANSPORT.aiTerminalReturn) continue;
    addLevels(s, c, j.kind, j.city, levels, mine);
  }
}
