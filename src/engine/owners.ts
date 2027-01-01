/**
 * Households that live off company profits (docs/plans/households-government.md). What the investor pool gives back each quarter
 * is money that left company ledgers as dividends and interest, or that households saved. It goes into a purse in each city, which
 * pays the city's owners a steady weekly income. The purse belongs to the group: no household has wealth of its own.
 *
 * This module must not import `tick.ts` or `carriers.ts`: `state.ts` loads it through `capital.ts`.
 */
import { K } from '../data/constants.ts';
import { keyOf } from './credit.ts';
import { companiesOf } from './realm.ts';
import { livingCosts } from './economy.ts';
import type { GameState } from './state.ts';

/** One city's owners. All money is cents, and `received` is always `paid` + `drawn` + `purse`. */
export interface OwnerCity {
  /** Owner households, and what they are paid together this week. */
  people: number; income: number;
  purse: number;
  /** To date: put into the purse, paid out as income, and taken for new money that companies asked of their owners. */
  received: number; paid: number; drawn: number;
}

/** Gives a realm every household and government record it lacks. Safe to call at any time, so old saves heal. */
export function ensureHouseholds(s: GameState): void {
  const rows = (s.owners ??= []), cities = s.cities?.length ?? 0;
  while (rows.length < cities) rows.push({ people: 0, income: 0, purse: 0, received: 0, paid: 0, drawn: 0 });
  if (s.gov) { s.gov.purchases ??= 0; s.gov.purchaseFreight ??= 0; s.gov.week ??= {}; }
}

const total = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
/** Splits whole cents over weights. Rounding goes to the largest weight. */
function split(cents: number, weights: number[]): number[] {
  const all = total(weights), out = weights.map((w) => (all > 0 ? Math.floor(cents * (w / all)) : 0));
  if (out.length) out[weights.indexOf(Math.max(...weights))] += cents - total(out);
  return out;
}
/** Book value of a company's buildings by city. */
function plantByCity(c: GameState, cities: number): number[] {
  const out = new Array<number>(cities).fill(0);
  for (const f of c.facilities) out[f.city ?? 0] += Math.max(0, f.book - f.accumDep);
  return out;
}

/** Puts money the investors were paid into the purses: to each city by the buildings that stand there of the companies they hold. */
export function payOwners(s: GameState, cents: number): void {
  ensureHouseholds(s);
  const rows = s.owners!;
  if (cents <= 0 || !rows.length) return;
  let weights = rows.map(() => 0);
  for (const c of companiesOf(s)) {
    const x = s.capital?.listings.find((y) => y.key === keyOf(c));
    if (x?.held.pool) plantByCity(c, rows.length).forEach((v, i) => { weights[i] += v * (x.held.pool / x.shares); });
  }
  // Investors who hold no company with a building live where everyone else does.
  if (total(weights) <= 0) weights = s.cities!.map((c) => total(c.people));
  split(cents, weights).forEach((n, i) => { rows[i].purse += n; rows[i].received += n; });
}

/** New money a company asks of its owners comes out of the purses of its cities, as far as they reach. Returns what they paid. */
export function callOwners(s: GameState, cents: number, c = s): number {
  const rows = s.owners;
  if (!rows?.length || cents <= 0) return 0;
  const has = plantByCity(c, rows.length).map((v, i) => (v > 0 ? rows[i].purse : 0)), ask = Math.min(cents, total(has));
  if (ask <= 0) return 0;
  let paid = 0;
  split(ask, has).forEach((n, i) => { const x = Math.min(n, rows[i].purse); rows[i].purse -= x; rows[i].drawn += x; paid += x; });
  return paid;
}

/** One week: moves the number of owner households toward what a purse's income supports, and pays that income out. */
export function ownerWeek(s: GameState): void {
  s.owners?.forEach((o, i) => {
    const city = s.cities![i], survival = livingCosts(s, city).survival, due = Math.floor(o.purse / K.ownerPayoutWeeks);
    const target = Math.round(due / (K.ownerTargetWealth * survival));
    const step = Math.ceil(Math.max(K.ownerMaxWeeklyChange * o.people, K.ownerMinStepShare * total(city.people)));
    // Whatever is paid out has somebody to spend it.
    o.people = Math.max(due > 0 ? 1 : 0, o.people + Math.max(-step, Math.min(step, target - o.people)));
    o.income = Math.min(due, Math.floor(o.people * K.ownerMaxWealth * survival));
    o.purse -= o.income; o.paid += o.income;
  });
}

/** Number, from 1, of the first city whose purse does not add up, or 0. */
export function ownersOff(s: GameState): number {
  return (s.owners ?? []).findIndex((o) => ![o.people, o.income, o.purse, o.received, o.paid, o.drawn].every((n) => Number.isSafeInteger(n) && n >= 0) || o.received !== o.paid + o.drawn + o.purse) + 1;
}
