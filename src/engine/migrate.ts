/** Brings saves made by older versions up to date, one numbered shape at a time, and reads and writes copies of the game. */
import { DEFAULT_COMPANY_NAME, SAVE_SCHEMA, companyNameRefusal } from './state.ts';
import type { GameState } from './state.ts';
import type { Ledger } from './ledger.ts';
import { K } from '../data/constants.ts';
import { MAX_SHARES, SHARE } from '../data/finance.ts';
import { homeDistrict, landRef, landUnits } from '../data/land.ts';
import { ensureDistricts, publishLand, recountLand } from './districts.ts';
import { economyOf } from './economy.ts';
import { assertBalanced, post } from './ledger.ts';
import { isCrop } from './physical.ts';
import { ensureHouseholds } from './owners.ts';
import { machineUnitCost } from './company.ts';
import { seedRivals } from './rivals.ts';
import { ensureGround } from './survey.ts';
import { linkWorld } from './realm.ts';
import { founderOf } from './skills.ts';
import { companiesOf, linkRealm, packState } from './tick.ts';
import { assertCapitalConserved } from './capital.ts';
import { RECIPES } from '../data/recipes.ts';

const NEWER_SAVE = 'This saved game was made by a newer version of the game';
export const DAMAGED_SAVE = 'This saved game is damaged and cannot be loaded';
/** A save that must not be loaded. The message is a sentence for the player. */
export class SaveRefused extends Error {}

/**
 * 0 to 1: saves from before shapes were numbered. They came from many versions, so each step here runs only when what it adds is
 * missing. Finished: a save already numbered 1 never comes through here, so anything new to add to saves needs its own entry below.
 */
function upgradeUnnumbered(s: GameState): void {
  s.companyName ??= DEFAULT_COMPANY_NAME;
  for (const f of s.facilities) f.city ??= 0;
  // Accounts added since the save was made start at nothing, for every company and in every past close.
  const open = (l: Ledger): void => { l.freight ??= 0; l.land ??= 0; l.rent ??= 0; };
  for (const c of [s, ...(s.rivals ?? [])]) { open(c.ledger); for (const h of c.history) open(h.ledger); }
  // Saves from before the city map: redraw the cities.
  if (s.cities && s.cities.some((c) => c.x === undefined)) { s.cities = undefined; s.econ = undefined; }
  economyOf(s);
  ensureHouseholds(s);
  const landless = !!s.cities?.some((c) => !c.districts);
  ensureDistricts(s);
  // Farms already standing keep their full harvests, whatever the climate turns out to be.
  if (landless) for (const c of [s, ...(s.rivals ?? [])]) for (const f of c.facilities) if (isCrop(f.recipe)) f.legacyClimate = true;
  // Saves from before computer-run companies get them now.
  if (!s.rivals) seedRivals(s);
  linkRealm(s);
  for (const f of s.facilities) {
    if (f.land) continue;
    // A building from before land: part of what it cost was always its plot. That part moves from the shell to land, never more
    // than the shell still carries, so the company is worth the same.
    let cost = 0, charged = 0;
    if (f.machines) for (const m of f.machines) { cost += Math.round((m.v ?? machineUnitCost(s, f)) * m.n); charged += m.d ?? 0; }
    // An older building's machines are not on record one by one: their usual share of the book is left alone.
    else { cost = Math.round(f.book * K.restoreCostShareOfCapex); charged = Math.round(f.accumDep * K.restoreCostShareOfCapex); }
    const left = Math.max(0, f.book - cost) - Math.max(0, f.accumDep - charged);
    const x = Math.max(0, Math.min(landRef(f.recipe) * f.level, left, f.book - f.accumDep));
    f.land = { district: homeDistrict(f.recipe), owned: landUnits(f.recipe, f.level), cost: x, rented: 0, rent: 0 };
    if (x > 0) { post(s.ledger, { land: x, ppe: -x }); f.book -= x; }
  }
  if (landless) { recountLand(s); publishLand(s, { settle: true }); }
}

/**
 * Shape 1 to 2: the tax on personal money put into a company counts what has gone in this run. A save from before it has
 * no count, so everything put in so far is taken as this run's and as already cleared: none of it is taxed after the fact,
 * and the company does not get a second tax-free allowance on top of it.
 */
function upgradeEntryTax(s: GameState): void {
  const run = s.founder?.run;
  if (!run || run.putIn !== undefined) return;
  run.putIn = Math.max(0, s.personal?.invested ?? 0);
  run.freeIn ??= run.putIn;
}

/** Shape 2 to 3: a purse for each city's company owners, and the government's purchase counts. */
function upgradeHouseholds(s: GameState): void {
  ensureHouseholds(s);
}

/**
 * Shape 3 to 4: minerals follow what the whole realm digs and searches for instead of a stock in each city, and surveys come in
 * rounds that wait for a review. Everything an old save had found or ordered becomes one round: finds no longer lapse, and as
 * their fees were expenses when they were paid, nothing is held for them. What else came with this (the public list, prices
 * asked for land, a founder's own survey limit) starts out missing.
 */
function upgradeFinds(s: GameState): void {
  for (const c of [s, ...(s.rivals ?? [])]) { c.ledger.surveys ??= 0; for (const h of c.history) h.ledger.surveys ??= 0; }
  linkRealm(s); // computer-run mines need their cities to be counted
  for (const c of s.cities ?? []) delete (c as { ore?: unknown }).ore;
  ensureGround(s);
  for (const x of s.surveys ?? []) { delete (x as { expires?: number }).expires; x.fee ??= 0; }
}

/** What a takeover left on record up to shape 4: everyone was paid cash, and only the buyer's own shares were exchanged. */
interface CashTakeover { toPool: number; toFounder: number; toOther: number; contributed: number; newShares: number }
/**
 * Shape 4 to 5: shares are counted in thousandths, companies can hold bonds of others, and new bonds are offered for sale before they are
 * sold. Every share count is multiplied by `SHARE`. Prices are per whole share, so no price, value or part of a company changes.
 */
function upgradeCapital(s: GameState): void {
  for (const c of companiesOf(s)) for (const l of [c.ledger, ...c.history.map((h) => h.ledger)]) { l.bondsHeld ??= 0; l.bondIncome ??= 0; }
  const book = s.capital as (NonNullable<GameState['capital']> & { unit?: number }) | undefined;
  if (!book) return; // it gets one after the last upgrade
  book.offers ??= []; book.nextOfferId ??= 1;
  // Test versions of this change wrote saves without a number, already in thousandths, and said so here.
  const done = book.unit === SHARE;
  delete book.unit;
  if (done) return;
  const byKey = new Map<string, number>();
  for (const x of book.listings) {
    // A company diluted beyond what thousandths can count exactly gets fewer, dearer shares instead.
    const by = Math.min(SHARE, Math.floor(MAX_SHARES / x.shares)), dearer = SHARE / by;
    byKey.set(x.key, by);
    x.shares *= by;
    x.held.founder *= by; x.held.pool *= by; x.held.personal *= by;
    for (const k of Object.keys(x.bought?.by ?? {})) x.bought!.by[k] *= by;
    if (dearer > 1) { x.mid *= dearer; for (const h of x.history) h.mid *= dearer; }
  }
  for (const [key, h] of Object.entries(s.personal.portfolio?.shares ?? {})) h.n *= byKey.get(key) ?? SHARE;
  book.takeovers = book.takeovers?.map((now) => {
    const { toPool, toOther, contributed, newShares, ...t } = now as unknown as Omit<typeof now, keyof CashTakeover> & CashTakeover;
    return {
      ...t, premium: 0, toOthers: toPool + toOther, exchanged: contributed, listed: false,
      buyerPrice: newShares > 0 ? contributed / newShares : 0, newShares: { founder: newShares * SHARE, pool: 0, personal: 0, others: 0 },
    };
  });
  if (!book.takeovers) delete book.takeovers;
}

/** Shape 5 to 6: the end of the founder's first days, which a game past them has had, and the account's record of wipes. */
function upgradeWelcome(s: GameState): void {
  founderOf(s).welcomeUntil ??= K.welcomeTicks;
  s.account ??= { wipes: 0 };
}
/** Shape 6 to 7: a limit on what automations may borrow, and what they borrowed. A game from before it has neither, which is how it always played. */
function upgradeAutoCredit(): void { /* unset means the whole line */ }

/** The upgrade at place n takes a save from shape n to n + 1. Add new ones at the end and never change the order. */
const UPGRADES = [upgradeUnnumbered, upgradeEntryTax, upgradeHouseholds, upgradeFinds, upgradeCapital, upgradeWelcome, upgradeAutoCredit] as const satisfies readonly ((s: GameState) => void)[] & { length: typeof SAVE_SCHEMA };

/** The shape a save is in. Throws `SaveRefused` when this version does not know it. */
export function checkSchema(s: { schema?: unknown }): number {
  const n = s.schema === undefined ? 0 : s.schema;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new SaveRefused(DAMAGED_SAVE);
  if (n > SAVE_SCHEMA) throw new SaveRefused(NEWER_SAVE);
  return n;
}
/** Makes a loaded save ready to play: every upgrade it has not had, in order. Throws `SaveRefused`, changing nothing, on a newer save. */
export function upgradeSave(s: GameState): GameState {
  for (let n = checkSchema(s); n < SAVE_SCHEMA; n++) { UPGRADES[n](s); s.schema = n + 1; }
  linkRealm(s); // a save leaves out what computer-run companies share with the player
  linkWorld(s);
  return s;
}

// --- a copy to keep -------------------------------------------------------------------------
const SAVE_GAME = 'capital-companies', SAVE_FORMAT = 1;
const NOT_A_SAVE = 'This is not a saved game of Capital Companies';

/** The whole game as text, to keep outside the browser. */
export function exportSave(s: GameState): string {
  return JSON.stringify({ game: SAVE_GAME, format: SAVE_FORMAT, state: packState(s) });
}

type Loose = Record<string, unknown>;
const isObject = (x: unknown): x is Loose => typeof x === 'object' && x !== null && !Array.isArray(x);
const isWhole = (x: unknown): boolean => Number.isSafeInteger(x);
/** Whether a company in a save has the parts every version has had. What later versions added is left to `upgradeSave`. */
function hasCompanyParts(c: unknown): boolean {
  if (!isObject(c) || !isWhole(c.tick) || (c.tick as number) < 0) return false;
  const { ledger, cf, personal, facilities, history, tax, taxLoan, inv, policy, exceptions } = c;
  return isObject(ledger) && Object.values(ledger).every(isWhole) && isWhole(ledger.cash) && isObject(cf) && isObject(tax) && isObject(taxLoan) && isObject(inv) && isObject(policy)
    && isObject(personal) && [personal.cash, personal.invested, personal.dividends].every(isWhole)
    && Array.isArray(exceptions) && Array.isArray(history) && history.length > 0 && history.every((h) => isObject(h) && isWhole(h.tick) && isObject(h.ledger) && isObject(h.cf))
    && Array.isArray(facilities) && facilities.every((f) => isObject(f) && typeof f.recipe === 'string' && Object.hasOwn(RECIPES, f.recipe) && isWhole(f.book) && isWhole(f.accumDep));
}
/** Reads a copy made by `exportSave`, brought up to date and with its books checked: the game, or a sentence on why it cannot be loaded. */
export function importSave(text: string): GameState | string {
  let file: unknown;
  try { file = JSON.parse(text); } catch { return NOT_A_SAVE; }
  if (!isObject(file) || file.game !== SAVE_GAME || !isWhole(file.format)) return NOT_A_SAVE;
  if ((file.format as number) > SAVE_FORMAT) return NEWER_SAVE;
  const raw = file.state;
  // Before looking at its parts: a newer shape may not have them.
  try { if (isObject(raw)) checkSchema(raw); } catch (e) { return (e as SaveRefused).message; }
  if (!hasCompanyParts(raw) || !isObject(raw) || !isWhole(raw.rng) || !isObject(raw.market) || raw.ai !== undefined) return DAMAGED_SAVE;
  if (raw.rivals !== undefined && !(Array.isArray(raw.rivals) && raw.rivals.every((r) => hasCompanyParts(r) && isObject(r) && isObject(r.ai)))) return DAMAGED_SAVE;
  if (typeof raw.companyName !== 'string' || companyNameRefusal(raw.companyName)) raw.companyName = DEFAULT_COMPANY_NAME;
  try {
    const s = upgradeSave(raw as unknown as GameState);
    for (const c of companiesOf(s)) assertBalanced(c.ledger);
    assertCapitalConserved(s);
    return s;
  } catch { return DAMAGED_SAVE; }
}
