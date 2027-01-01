/**
 * Looking for land worth having, and how good what is found turns out to be.
 *
 *   Surveys   A company pays for a round: a few plots of Outskirts land in one city searched for a deposit or for soil that suits
 *             a crop, each plot dearer than the one before. The dice are thrown when the round is ordered and shown when it comes
 *             back. Then the company reviews it: it buys or rents the plots it wants and passes on the rest. Until then the finds
 *             touch nothing in the world and no other round can be ordered. The fee is an asset until the round is reviewed; the
 *             part of a plot that is taken goes with what was found, the rest becomes an expense.
 *   List      What a company passes on goes on a list open to every company, at the normal land price. A company can also put
 *             empty land it owns on the list at a price of its own.
 *   Finds     A search always finds something and no mineral ever runs out. We set how good the average find is. The more of a
 *             mineral the realm has lately dug and searched for against what it needs, the poorer the average; it comes back when
 *             things calm down. Even then a very good deposit stays possible, at small odds. Farmland, forests and fishing
 *             grounds keep the same dice whatever the realm does.
 */
import { K } from '../data/constants.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { buildCostCents, tunedRecipes } from '../data/balance.ts';
import { LAND, homeDistrict, landUnits } from '../data/land.ts';
import { climateYield, defaultTenure, quoteLand } from './districts.ts';
import type { LandQuote } from './districts.ts';
import { buyPlot, landError, writeOffFee } from './land.ts';
import { badPaying, pay } from './paying.ts';
import type { Paying } from './paying.ts';
import { post } from './ledger.ts';
import { averageReserve, isCrop, isExtraction, isRenewable, rollGrade, rollReserve } from './physical.ts';
import { realmSiteNeeds } from './rivals.ts';
import { worldOf } from './realm.ts';
import type { GameState, Plot, Survey, Tenure } from './state.ts';
import { badCity, badList, badNumber, badProduct, badTenure } from './validate.ts';

// --- What there is to find -----------------------------------------------------------------

/** True for what is dug or pumped and does not grow back. */
const isOre = (id: ProductId): boolean => isExtraction(id) && !isRenewable(id);
export const ORES: ProductId[] = ALL_PRODUCT_IDS.filter(isOre);

/**
 * Starts the realm's record of digging and searching if it has none. Both sums reach back about `findPeriod` weeks, and it opens
 * as if the realm had always dug just what it needs.
 */
export function ensureGround(s: GameState): void {
  if (s.ground || !s.cities?.length) return;
  const T = tunedRecipes(), sites = realmSiteNeeds(s);
  s.ground = {};
  for (const id of ORES) {
    const open = Math.round(Math.max(1, sites[id] ?? 0) * T[id].capacityMilli);
    s.ground[id] = { open, taken: open * LAND.findPeriod, need: open * LAND.findPeriod };
  }
}
/** How hard the realm has lately worked a mineral against what it needs of it: 1 when it dug just that and searched for nothing. */
export function pressureOn(s: GameState, id: ProductId): number {
  const g = s.ground?.[id];
  return g ? g.taken / Math.max(1, g.need) : 1;
}
/** Where the realm stands between its normal finds (1) and its poorest (0). */
function ease(s: GameState, id: ProductId): number { return 1 / Math.max(1, pressureOn(s, id)); }
/** Size of the average find today against an average deposit. */
export function averageFind(s: GameState, id: ProductId): number {
  return isOre(id) ? (LAND.findAverageOf[id] ?? LAND.findAverage) * (LAND.findLow + (1 - LAND.findLow) * ease(s, id)) : 1;
}
/** Grade of the average find today. */
export function averageGrade(s: GameState, id: ProductId): number {
  return isOre(id) ? LAND.gradeLow + (LAND.gradeAverage - LAND.gradeLow) * ease(s, id) : LAND.gradeAverage;
}
/** The chance that a search turns up a very big deposit. It shrinks as finds get poorer, and never to nothing. */
export function bigFindOdds(s: GameState, id: ProductId): number { return isOre(id) ? LAND.bigFindOdds * averageFind(s, id) : 0; }
/** Smallest and largest ordinary find against an average deposit, set so that ordinary and very big finds together average `averageFind`. */
export function ordinaryFinds(s: GameState, id: ProductId): [number, number] {
  const odds = bigFindOdds(s, id), [lo, hi] = K.reserveSizeSpread, [from, to] = LAND.bigFind;
  const middle = (averageFind(s, id) - (odds * (from + to)) / 2) / (1 - odds);
  return [(lo * middle * 2) / (lo + hi), (hi * middle * 2) / (lo + hi)];
}
/** Size of a find for one throw of the dice, 0 to 1, against an average deposit. */
export function findSize(s: GameState, id: ProductId, u: number): number {
  const odds = bigFindOdds(s, id), [lo, hi] = ordinaryFinds(s, id), [from, to] = LAND.bigFind;
  return u < 1 - odds ? lo + ((hi - lo) * u) / (1 - odds) : from + ((to - from) * (u - (1 - odds))) / odds;
}
/** How far the dice lean toward poor grades: 1 when every grade is as likely as any other. */
function lean(s: GameState, id: ProductId): number { return (1 - LAND.gradeWorst) / (averageGrade(s, id) - LAND.gradeWorst) - 1; }
/** Grade of a find for one throw. The worst and the best are always the same; a poorer average only makes good grades rarer. */
export function findGrade(s: GameState, id: ProductId, u: number): number { return LAND.gradeWorst + (1 - LAND.gradeWorst) * Math.pow(u, lean(s, id)); }
/** Counts what a mine dug. */
export function countDug(s: GameState, id: ProductId, qty: number): void { const g = s.ground?.[id]; if (g && qty > 0) g.taken += qty; }
/** Counts searches for a mineral, each as so many weeks of a mine's digging. */
export function countSearch(s: GameState, id: ProductId, sites = 1): void { countDug(s, id, Math.round(LAND.searchWeeks * tunedRecipes()[id].capacityMilli * sites)); }
/** A week goes by: what was dug and searched for long ago stops counting, and this week's need is added. Runs once the week's digging is done. */
export function groundStep(s: GameState): void {
  const keep = 1 - 1 / LAND.findPeriod;
  for (const id of ORES) {
    const g = s.ground?.[id];
    if (!g) continue;
    g.need = Math.round(g.need * keep + Math.max(g.open, s.realmNeeds?.[id] ?? 0));
    g.taken = Math.round(g.taken * keep);
  }
}

// --- Surveys --------------------------------------------------------------------------------

export interface SurveyQuote {
  /** Cents for the round, and the weeks it takes. */
  cost: number;
  weeks: number;
  /** What one more plot in the round would cost. Nothing when the round is as large as this founder's can be. */
  next?: number;
  /** The land a find would take, at today's price and rent. */
  land: LandQuote;
  /** The average find today: its size against an average deposit (1 for crops) and its grade. */
  size: number;
  average: number;
  /** The worst and best grade a search can turn up. */
  grade: [number, number];
  /** The smallest and largest ordinary deposit in milli-units, and the chance of a very big one. */
  reserve?: [number, number];
  bigOdds: number;
  /** Share of a normal harvest a crop brings in here. */
  climate: number;
}
/** True for what land can be searched for: crops and everything taken out of the ground, the forest or the sea. */
export function canSurvey(id: ProductId): boolean { return isCrop(id) || isExtraction(id); }
/** The most plots this founder can have searched in one round. */
export function surveyLimitOf(s: GameState): number { return Math.min(LAND.surveyMaxPlots, Math.max(1, Math.floor(s.surveyLimit ?? LAND.surveyPlots))); }
/** What a round of so many plots costs: each plot a step more than the one before. */
export function surveyCost(id: ProductId, plots = 1): number {
  let cost = 0;
  for (let i = 0; i < plots; i++) cost += Math.round(LAND.surveyCostShare * buildCostCents(id) * (1 + LAND.surveyStepUp * i));
  return cost;
}
/** What a round of searches in a city costs and what it could find, before paying for it. */
export function surveyQuote(s: GameState, city: number, id: ProductId, plots = 1): SurveyQuote {
  return {
    cost: surveyCost(id, plots), weeks: LAND.surveyWeeks, ...(plots < surveyLimitOf(s) ? { next: surveyCost(id, plots + 1) - surveyCost(id, plots) } : {}),
    land: quoteLand(s, city, homeDistrict(id), landUnits(id, 1)),
    size: averageFind(s, id), average: averageGrade(s, id), grade: [LAND.gradeWorst, 1], bigOdds: bigFindOdds(s, id), climate: climateYield(s, id, city),
    ...(isExtraction(id) ? { reserve: ordinaryFinds(s, id).map((x) => Math.round(averageReserve(id, 1) * x)) as [number, number] } : {}),
  };
}
/** Why this company cannot order a round now, or null when it can: one round is open at a time, until it has been reviewed. */
export function surveyBlock(s: GameState): string | null {
  const wait = Math.max(0, ...(s.surveys ?? []).map((x) => x.ticksLeft));
  return !s.surveys?.length ? null : wait > 0 ? `A survey is under way: ${wait} wk left` : 'Review the finds of your last survey first';
}
/** Orders a round of searches. The fee is paid now and is held as an asset, an equal part on each plot, until the round is reviewed. */
export function surveyLand(s: GameState, city: number, id: ProductId, plots = 1, opts: Paying = {}): string | null {
  const wrong = badCity(s, city) ?? badProduct(id) ?? badPaying(opts);
  if (wrong) return wrong;
  if (!canSurvey(id)) return 'Only farmland and deposits can be surveyed';
  if (!Number.isInteger(plots) || plots < 1) return 'Enter how many plots to survey';
  const limit = surveyLimitOf(s), busy = surveyBlock(s);
  if (plots > limit) return `A round can hold ${limit} plot${limit > 1 ? 's' : ''} at most`;
  const cost = surveyCost(id, plots); // adds up plot by plot, so only once the number is known to be small
  if (busy) return busy;
  const refused = pay(s, cost, opts.credit);
  if (refused) return refused;
  post(s.ledger, { surveys: cost, cash: -cost }, s.cf, 'investing');
  s.nextSurveyId ??= 1;
  s.surveys ??= [];
  const each = Math.floor(cost / plots);
  for (let i = 0; i < plots; i++) {
    // The same dice in the same order as putting a building up unsurveyed.
    const grade = rollGrade(s, id), reserve = isExtraction(id) ? rollReserve(s, id, 1, 1) : undefined;
    s.surveys.push({ id: s.nextSurveyId++, city, recipe: id, ticksLeft: LAND.surveyWeeks, fee: each + (i === 0 ? cost - each * plots : 0), grade, ...(reserve === undefined ? {} : { reserve }) });
  }
  // The whole round is searched at the odds it was quoted; what it adds to the realm's searching counts from now on.
  countSearch(s, id, plots);
  return null;
}
/** The finds of a round that has come back and waits for its review. Empty while any plot is still being searched: what that will find is not to be shown. */
export function surveyFinds(s: GameState): Survey[] { return (s.surveys ?? []).some((x) => x.ticksLeft > 0) ? [] : s.surveys ?? []; }
/** Cents it takes today to buy these finds, the rented ones counted for free. Each piece of land makes the next a little dearer. */
export function reviewCost(s: GameState, takes: { id: number; tenure: Tenure }[]): number {
  const held = new Map<string, number>();
  let cost = 0;
  for (const t of takes) {
    const x = s.surveys?.find((y) => y.id === t.id);
    if (!x) continue;
    const need = landUnits(x.recipe, 1), district = homeDistrict(x.recipe), key = `${x.city}:${district}`, units = (held.get(key) ?? 0) + need;
    held.set(key, units);
    if (t.tenure === 'buy') cost += quoteLand(s, x.city, district, need, units).cost;
  }
  return cost;
}
/**
 * Closes a round: takes these finds as empty plots, bought or rented, and passes on the others, which go on the public list. A
 * plot taken is like any other from then on: taxed while idle, and back to the city after a year. All or nothing: when the
 * money does not reach, the round stays open.
 */
export function reviewSurvey(s: GameState, takes: { id: number; tenure: Tenure }[] = [], opts: Paying = {}): string | null {
  const wrong = badList(takes, { id: badNumber, tenure: badTenure }) ?? badPaying(opts), finds = surveyFinds(s);
  if (wrong) return wrong;
  if (!finds.length) return s.surveys?.length ? surveyBlock(s) : 'No survey to review';
  if (new Set(takes.map((t) => t.id)).size !== takes.length || takes.some((t) => !finds.some((x) => x.id === t.id))) return 'No such find';
  for (const t of takes) { const x = finds.find((y) => y.id === t.id)!, bad = landError(s, x.city, homeDistrict(x.recipe), t.tenure); if (bad) return bad; }
  const refused = pay(s, reviewCost(s, takes), opts.credit);
  if (refused) return refused;
  for (const t of takes) {
    const x = finds.find((y) => y.id === t.id)!, bad = takeFind(s, x, t.tenure);
    if (bad) throw new Error(`Review went wrong after it was paid for: ${bad}`);
    if (x.fee) s.plots!.at(-1)!.find!.fee = x.fee;
  }
  s.surveys = [];
  for (const x of finds) if (!takes.some((t) => t.id === x.id)) { writeOffFee(s, x); listFind(s, x); }
  return null;
}
/** Buys or rents the land of a find at today's price and notes on the plot what is there. */
function takeFind(s: GameState, x: { city: number; recipe: ProductId; grade: number; reserve?: number }, tenure: Tenure, opts: Paying = {}): string | null {
  const bad = buyPlot(s, x.city, homeDistrict(x.recipe), landUnits(x.recipe, 1), tenure, opts);
  if (bad) return bad;
  s.plots!.at(-1)!.find = { recipe: x.recipe, grade: x.grade, ...(x.reserve === undefined ? {} : { reserve: x.reserve }) };
  return null;
}
/**
 * True while the round that is open is the first this company ever ordered. Numbers start at 1 and are never given out again, so the open
 * surveys hold all of them only when none was ever closed. Surveys that came with a company bought in the meantime count with the round they joined.
 */
export function inFirstRound(s: GameState): boolean { const open = s.surveys?.length ?? 0; return open > 0 && s.nextSurveyId === open + 1; }
/** Ends the wait for one survey that is under way, as its last week would. What it finds was settled when it was ordered. Whether the player may do this is for the caller to check. */
export function endSurvey(s: GameState, id: number): void {
  s.surveys!.find((x) => x.id === id)!.ticksLeft = 0;
  const finds = surveyFinds(s);
  if (finds.length) reportFinds(s, finds, false);
}
/** Tells the player of a round that is back: what it found, or, when it was `waiting` already, that it has to be reviewed. */
function reportFinds(s: GameState, finds: Survey[], waiting: boolean): void {
  // After a takeover one review can hold the rounds of both companies.
  const mixed = finds.some((x) => x.recipe !== finds[0].recipe || x.city !== finds[0].city);
  const what = mixed ? 'land in several places' : `${RECIPES[finds[0].recipe].name} in ${s.cities?.[finds[0].city]?.name ?? 'the city'}`, many = finds.length > 1;
  if (!waiting) s.exceptions.push({ level: 'info', role: 'COO', text: `Survey found ${what} · ${many ? 'grades' : 'grade'} ${finds.map((x) => Math.round(x.grade * 100)).join(', ')}`, note: 'Review it: take the land you want and pass on the rest.' });
  else s.exceptions.push({ level: 'info', role: 'COO', text: `Survey of ${what} waits for your review`, note: 'No other survey can be ordered until you take or pass on what was found.' });
}
/** A week of searching. A company that is frozen reviews nothing: its finds go on the public list as they come in. Runs at the start of the week. */
export function surveyStep(s: GameState): void {
  const tick = s.tick + 1;
  const w = worldOf(s);
  if (w.listed) w.listed = w.listed.filter((x) => x.until > tick);
  if (!s.surveys?.length) return;
  const waiting = surveyFinds(s).length > 0;
  for (const x of s.surveys) if (x.ticksLeft > 0) x.ticksLeft--;
  const finds = surveyFinds(s);
  if (!finds.length) return;
  if (s.frozen) {
    s.surveys = [];
    for (const x of finds) { writeOffFee(s, x, true); listFind(s, x, tick); }
    s.exceptions.push({ level: 'info', role: 'COO', text: 'Survey finds were released', note: 'The company is frozen, so what it found is on the public list.' });
    return;
  }
  reportFinds(s, finds, waiting);
}

// --- The public list ------------------------------------------------------------------------

/** Puts a find nobody owns on the list, for `listWeeks` weeks from `now`. */
export function listFind(s: GameState, x: { city: number; recipe: ProductId; grade: number; reserve?: number }, now = s.tick): void {
  const w = worldOf(s);
  w.nextListedId ??= 1;
  (w.listed ??= []).push({ id: w.nextListedId++, city: x.city, recipe: x.recipe, grade: x.grade, ...(x.reserve === undefined ? {} : { reserve: x.reserve }), until: now + LAND.listWeeks });
}
/**
 * Takes a find from the list at the normal land price, bought or rented. It is settled at once, so the
 * first to ask for it gets it.
 */
export function takeListed(s: GameState, id: number, tenure: Tenure = defaultTenure(), opts: Paying = {}): string | null {
  const w = worldOf(s), x = w.listed?.find((y) => y.id === id);
  if (!x) return 'No longer on the list';
  const bad = takeFind(s, x, tenure, opts);
  if (bad) return bad;
  w.listed = w.listed!.filter((y) => y !== x);
  return null;
}
/** Empty land that companies ask a price for, the cheapest first. A frozen company sells nothing. */
export function plotsForSale(sellers: GameState[]): { seller: GameState; plot: Plot }[] {
  return sellers.filter((c) => !c.frozen).flatMap((seller) => (seller.plots ?? []).filter((p) => p.ask !== undefined).map((plot) => ({ seller, plot }))).sort((a, b) => a.plot.ask! - b.plot.ask!);
}
