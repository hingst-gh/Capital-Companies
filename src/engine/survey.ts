/**
 * Looking for land worth having, and what is left in the ground to find.
 *
 *   Surveys   A company pays to have Outskirts land in a city searched for a deposit or for soil that suits a crop. The dice are
 *             thrown when the search is ordered and shown when it ends. The find is then on offer for a while: claiming it takes
 *             the land as an empty plot that a building can go up on with the find's own grade and deposit.
 *   Ore       Every city was given so much of each mineral. Every mine in the realm draws on it, and as it goes the deposits
 *             still to be found there get smaller and poorer, down to a floor. Forests and fishing grounds grow back and have none.
 */
import type { City, CityKind } from '../data/cities.ts';
import { K } from '../data/constants.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { buildCostCents, tunedRecipes } from '../data/balance.ts';
import { LAND, homeDistrict, landUnits } from '../data/land.ts';
import { cityHash, climateYield, defaultTenure, quoteLand } from './districts.ts';
import type { LandQuote } from './districts.ts';
import { buyPlot, pay, shortOf } from './land.ts';
import { post } from './ledger.ts';
import { averageReserve, isCrop, isExtraction, isRenewable, rollGrade, rollReserve } from './physical.ts';
import { realmSiteNeeds } from './rivals.ts';
import type { GameState, Survey, Tenure } from './state.ts';
import { badCity, badProduct } from './validate.ts';

// --- Ore ------------------------------------------------------------------------------------

/** What can run out: everything dug or pumped that does not grow back. */
export const ORES: ProductId[] = ALL_PRODUCT_IDS.filter((id) => isExtraction(id) && !isRenewable(id));

/** How much of a mineral a city was given against the others, before it is shared out. */
function oreWeight(c: City, id: ProductId): number {
  const [lo, hi] = LAND.oreSpread;
  return (lo + (hi - lo) * cityHash(c, `ore:${id}`)) * LAND.oreKind[c.kind as CityKind];
}
/** Gives every city its minerals if it has none yet: `oreYears` of what the realm needs today, shared out by the cities' own traits. */
export function ensureOre(s: GameState): void {
  if (!s.cities?.length || s.cities.every((c) => c.ore)) return;
  const T = tunedRecipes(), sites = realmSiteNeeds(s);
  for (const c of s.cities) c.ore = {};
  for (const id of ORES) {
    const total = Math.max(1, sites[id] ?? 0) * T[id].capacityMilli * K.ticksPerYear * LAND.oreYears;
    const weights = s.cities.map((c) => oreWeight(c, id)), all = weights.reduce((a, b) => a + b, 0);
    s.cities.forEach((c, i) => { const size = Math.max(1, Math.round((total * weights[i]) / all)); c.ore![id] = { size, left: size }; });
  }
}
/** Share of a city's mineral that has not been dug yet, 0 to 1. 1 for anything that does not run out. */
export function oreLeft(s: GameState, id: ProductId, city: number): number {
  const o = s.cities?.[city]?.ore?.[id];
  return o && o.size > 0 ? Math.min(1, Math.max(0, o.left / o.size)) : 1;
}
/** Size of the deposits still to be found in a city against those it opened with. It never falls under the floor. */
export function outlook(s: GameState, id: ProductId, city: number): number { return LAND.oreFloor + (1 - LAND.oreFloor) * oreLeft(s, id, city); }
/** The same for their grade. */
export function gradeOutlook(s: GameState, id: ProductId, city: number): number { return LAND.gradeFloor + (1 - LAND.gradeFloor) * oreLeft(s, id, city); }
/** Takes what a mine dug out of the city's stock. */
export function drawDown(s: GameState, id: ProductId, city: number, qty: number): void {
  const o = s.cities?.[city]?.ore?.[id];
  if (o && qty > 0) o.left = Math.max(0, o.left - qty);
}

// --- Surveys --------------------------------------------------------------------------------

export interface SurveyQuote {
  /** Cents for the search, and the weeks it takes. */
  cost: number;
  weeks: number;
  /** The land a find would take, at today's price and rent. */
  land: LandQuote;
  /** Size of the deposits still to be found here against the opening ones, and the share of the city's mineral left. 1 for crops. */
  outlook: number;
  left: number;
  /** The worst and best grade a search can turn up today, and the smallest and largest deposit, in milli-units. */
  grade: [number, number];
  reserve?: [number, number];
  /** Share of a normal harvest a crop brings in here. */
  climate: number;
}
/** True for what land can be searched for: crops and everything taken out of the ground, the forest or the sea. */
export function canSurvey(id: ProductId): boolean { return isCrop(id) || isExtraction(id); }
export function surveyCost(id: ProductId): number { return Math.round(LAND.surveyCostShare * buildCostCents(id)); }
/** What a search in a city costs and what it could find, before paying for it. */
export function surveyQuote(s: GameState, city: number, id: ProductId): SurveyQuote {
  const size = outlook(s, id, city), g = gradeOutlook(s, id, city), [lo, hi] = K.reserveSizeSpread, normal = averageReserve(id, 1) * size;
  return {
    cost: surveyCost(id), weeks: LAND.surveyWeeks, land: quoteLand(s, city, homeDistrict(id), landUnits(id, 1)),
    outlook: size, left: oreLeft(s, id, city), grade: [0.3 * g, g], climate: climateYield(s, id, city),
    ...(isExtraction(id) ? { reserve: [Math.round(normal * lo), Math.round(normal * hi)] as [number, number] } : {}),
  };
}
/** Orders a search. It is paid for now and is an expense: nothing is owned until a find is claimed. */
export function surveyLand(s: GameState, city: number, id: ProductId): string | null {
  const bad = badCity(s, city) ?? badProduct(id);
  if (bad) return bad;
  if (!s.cities?.[city]) return 'No such city';
  if (!canSurvey(id)) return 'Only farmland and deposits can be surveyed';
  const cost = surveyCost(id);
  if (!pay(s, cost)) return shortOf(cost);
  post(s.ledger, { sga: cost, cash: -cost }, s.cf, 'operating');
  // Paid between two weeks, so the week's close does not see it: count it in the year's taxable profit here.
  s.tax.ytdPretax -= cost;
  s.nextSurveyId ??= 1;
  // The same dice in the same order as putting a building up unsurveyed.
  const grade = rollGrade(s, id, city), reserve = isExtraction(id) ? rollReserve(s, id, 1, 1, city) : undefined;
  (s.surveys ??= []).push({ id: s.nextSurveyId++, city, recipe: id, ticksLeft: LAND.surveyWeeks, grade, ...(reserve === undefined ? {} : { reserve }) });
  return null;
}
/** Searches that have ended and whose find can be claimed. What a search under way will find is not to be shown. */
export function surveyOffers(s: GameState): Survey[] { return (s.surveys ?? []).filter((x) => x.ticksLeft <= 0); }
/** Takes the land of a find as an empty plot. From then on it is like any other: taxed while idle, and back to the city after a year. */
export function claimSurvey(s: GameState, surveyId: number, tenure: Tenure = defaultTenure()): string | null {
  const x = s.surveys?.find((y) => y.id === surveyId);
  if (!x) return 'No such survey';
  if (x.ticksLeft > 0) return `The survey ends in ${x.ticksLeft} wk`;
  const bad = buyPlot(s, x.city, homeDistrict(x.recipe), landUnits(x.recipe, 1), tenure);
  if (bad) return bad;
  s.plots!.at(-1)!.find = { recipe: x.recipe, grade: x.grade, ...(x.reserve === undefined ? {} : { reserve: x.reserve }) };
  s.surveys = s.surveys!.filter((y) => y !== x);
  return null;
}
/** Lets a find go, or calls a search off. What it cost is not paid back. */
export function dropSurvey(s: GameState, surveyId: number): string | null {
  if (!s.surveys?.some((x) => x.id === surveyId)) return 'No such survey';
  s.surveys = s.surveys.filter((x) => x.id !== surveyId);
  return null;
}
/** A week of searching: finds come in, and offers nobody claimed lapse. Runs at the start of the week. */
export function surveyStep(s: GameState): void {
  if (!s.surveys?.length) return;
  const tick = s.tick + 1;
  s.surveys = s.surveys.filter((x) => {
    const what = `${RECIPES[x.recipe].name} in ${s.cities?.[x.city]?.name ?? 'the city'}`;
    if (x.ticksLeft > 0) {
      if (--x.ticksLeft > 0) return true;
      x.expires = tick + LAND.offerWeeks;
      const size = x.reserve === undefined ? '' : ` It holds about ${Math.round((x.reserve / averageReserve(x.recipe, 1)) * 100)}% of an average deposit.`;
      s.exceptions.push({ level: 'info', role: 'COO', text: `Survey found ${what} · grade ${Math.round(x.grade * 100)}`, note: `Claim the land within ${LAND.offerWeeks} weeks or let it go.${size}` });
      return true;
    }
    const left = (x.expires ?? tick) - tick;
    if (left <= 0) { s.exceptions.push({ level: 'info', role: 'COO', text: `The offer on ${what} has lapsed`, note: 'Nobody claimed the land in time.' }); return false; }
    if (left <= K.ticksPerMonth) s.exceptions.push({ level: 'warn', role: 'COO', text: `The offer on ${what} lapses in ${left} wk`, note: 'Buy or rent the land before then, or let it go.' });
    return true;
  });
}
