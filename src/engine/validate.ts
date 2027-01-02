/**
 * Checks on what a player sends. An order comes over the network, so an argument can be anything JSON can hold, whatever the
 * types say. Every action checks its arguments with these before it reads or changes the state: each check gives a sentence on
 * what is wrong, or null. An id that is looked up in a list of the state (a building, a plot, a bond) needs no check here:
 * nothing matches a bad one.
 */
import { RECIPES, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import type { GameState } from './state.ts';

type Check = (x: unknown) => string | null;

/** The highest price, budget or land bill an order may name, in cents. Far past any real one, and far enough under the largest safe integer for a week's sums. */
export const MAX_ORDER_CENTS = 1e13;
/** The same for the price of a single unit, which the tick multiplies by quantities. */
export const MAX_UNIT_CENTS = 1e11;
/** How far our price may be set below and above the going one, as a part of it. */
export const ASK_OFFSET = { least: -0.5, most: 1 };
/** The least a markup of ours may be: half of what it is taken on. The most is `K.maxShelfMarkup`. */
export const LEAST_MARKUP = -0.5;
/** The top of the quality scale. */
export const TOP_QUALITY = 100;

export const badNumber: Check = (x) => (typeof x === 'number' && Number.isFinite(x) ? null : 'Enter a number');
const upTo = (max: number): Check => (x) => badNumber(x) ?? (Math.abs(x as number) <= max ? null : 'That number is too large');
/** An amount of money, in cents. A part of a cent is rounded by the action. */
export const badCents = upTo(MAX_ORDER_CENTS);
/** Credit a purchase or a setting allows: whole cents, 0 or more. */
export const badCredit: Check = (x) => badCents(x) ?? (Number.isInteger(x) && (x as number) >= 0 ? null : 'Enter the credit to use in whole cents, 0 or more');
export const badUnitPrice = upTo(MAX_UNIT_CENTS);
/** What a stock target may be: milli-units, up to so many weeks of what the buildings could sell at most (`mostStock`). */
export const STOCK_TARGET = { least: 0, mostWeeks: K.stockMaxWeeks };
export const badStock: Check = (x) => badNumber(x) ?? ((x as number) < STOCK_TARGET.least ? 'Enter the stock to hold, 0 or more' : null);
export const badSwitch: Check = (x) => (typeof x === 'boolean' ? null : 'Choose on or off');
export const badChoice = (among: readonly unknown[]): Check => (x) => (among.includes(x) ? null : 'No such choice');
/** How land is taken. */
export const badTenure = badChoice(['buy', 'rent']);
/** Null clears the setting. */
export const orNull = (check: Check): Check => (x) => (x === null ? null : check(x));
export const badProduct: Check = (x) => (typeof x === 'string' && Object.hasOwn(RECIPES, x) ? null : 'No such product');
/** A product that changes hands. Research does not: a lab does it for its own company. */
export const badGood: Check = (x) => badProduct(x) ?? (isLab(x as ProductId) ? 'Research is not bought or sold' : null);
export const badCity = (s: GameState, x: unknown): string | null => (Number.isInteger(x) && s.cities?.[x as number] ? null : 'No such city');

/** The highest royalty a unit of a product may carry, in cents. */
export const mostRoyalty = (id: ProductId): number => Math.max(1, Math.floor(RECIPES[id].referenceUnitPriceCents * K.research.royaltyMax));
/** A royalty for a unit of this product, in cents: something, and no more than it may be. */
export const badRoyalty = (id: ProductId): Check => (x) => badUnitPrice(x) ?? (Math.round(x as number) < 1 ? 'Enter a royalty above zero' : Math.round(x as number) > mostRoyalty(id) ? `A royalty on ${RECIPES[id].name} can be $${(mostRoyalty(id) / 100).toLocaleString('en-US')} a unit at most` : null);
/** A research quality to ask for. */
export const badResearchQuality: Check = (x) => badNumber(x) ?? ((x as number) < 0 || (x as number) > TOP_QUALITY ? 'Research quality goes from 0 to 100' : null);

/** Checks the fields of a settings object. A field that is left out passes, and so does one the action does not know: it is never read. */
export function badFields(x: unknown, checks: Record<string, Check>): string | null {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return 'These settings cannot be read';
  for (const [key, check] of Object.entries(checks)) {
    const v = (x as Record<string, unknown>)[key], bad = v === undefined ? null : check(v);
    if (bad) return bad;
  }
  return null;
}

/** Checks a list: every entry has to be an object whose fields, all of them, pass. */
export function badList(x: unknown, checks: Record<string, Check>): string | null {
  if (!Array.isArray(x)) return 'This list cannot be read';
  for (const one of x) {
    const bad = badFields(one, checks) ?? (Object.keys(checks).some((k) => one[k] === undefined) ? 'This list has a gap' : null);
    if (bad) return bad;
  }
  return null;
}

// --- the state itself ------------------------------------------------------------------------------
/** Objects whose every number is whole cents, and fields that are whole cents wherever they stand but in the household economy, which is worked out in fractions. */
const CENTS_IN = new Set(['ledger', 'cf', 'personal', 'researchOffers', 'researchSpent']);
const CENTS = new Set(['cash', 'cost', 'book', 'accumDep', 'rent', 'd', 'poolCost', 'face', 'accrued', 'overdue', 'ytdPretax', 'ytdAccrued', 'adBudget', 'chemCap', 'machineMaxPrice', 'depositCost', 'least']);
/** Every number in a state that would break its books: NaN, an infinity, or money that is not whole cents. Each is given as its path and value. Parts that `skip` says yes to are left out. */
export function findBadNumbers(state: unknown, skip: (x: object) => boolean = () => false): string[] {
  const out: string[] = [], seen = new Set<object>();
  const walk = (x: unknown, path: string, key: string, cents: boolean, loose: boolean): void => {
    if (typeof x === 'number') { if (!Number.isFinite(x) || ((cents || (!loose && CENTS.has(key))) && !Number.isSafeInteger(x))) out.push(`${path} is ${x}`); return; }
    if (typeof x !== 'object' || x === null || seen.has(x) || skip(x)) return;
    seen.add(x); // companies share the realm's cities, prices and books
    for (const [k, v] of Object.entries(x)) walk(v, path ? `${path}.${k}` : k, k, CENTS_IN.has(key), loose || key === 'econ');
  };
  walk(state, '', '', false, false);
  return out;
}
