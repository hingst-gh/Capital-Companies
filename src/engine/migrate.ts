/** Brings saves made by older versions up to date, one numbered shape at a time, and reads and writes copies of the game. */
import { DEFAULT_COMPANY_NAME, SAVE_SCHEMA, companyNameRefusal, holdingOf } from './state.ts';
import type { GameState } from './state.ts';
import type { Ledger } from './ledger.ts';
import { K } from '../data/constants.ts';
import { F, MAX_SHARES, SHARE } from '../data/finance.ts';
import { homeDistrict, landRef, landUnits } from '../data/land.ts';
import { ensureDistricts, publishLand, recountLand } from './districts.ts';
import { economyOf } from './economy.ts';
import { assertBalanced, post } from './ledger.ts';
import { addLot } from './lots.ts';
import { beginAbsence } from './freeze.ts';
import { beginRest } from './statements.ts';
import { isCrop } from './physical.ts';
import { ensureHouseholds } from './owners.ts';
import { countOf, levelScale, machineUnitCost } from './company.ts';
import { addBlock, choosePremiumMaker, seedRivals, sellBlock } from './rivals.ts';
import { isRetired, mergeRetired } from './retired.ts';
import { resettleResearch } from './research.ts';
import { ensureGround } from './survey.ts';
import { assertIds, companiesOf, computersOf, humansOf, takeCompanyId, takeFounderId, takeLandOfferId } from './realm.ts';
import { noteLicenceTotal } from './licences.ts';
import { founderOf } from './skills.ts';
import { adoptTargets } from './stock.ts';
import { openPrestige } from './prestige.ts';
import { linkRealm, packState } from './tick.ts';
import { assertCapitalConserved } from './capital.ts';
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { researchWeightOf, tunedRecipes } from '../data/balance.ts';
import { labCosts, spentOnResearch } from './researchSale.ts';

const NEWER_SAVE = 'This saved game was made by a newer version of the game';
export const DAMAGED_SAVE = 'This saved game is damaged and cannot be loaded';
/** A save that must not be loaded. The message is a sentence for the player. */
export class SaveRefused extends Error {}

/**
 * 0 to 1: saves from before shapes were numbered. They came from many versions, so each step here runs only when what it adds is
 * missing. Finished: a save already numbered 1 never comes through here, so anything new to add to saves needs its own entry below.
 */
function upgradeUnnumbered(s: GameState): void {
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
  if (!s.rivals) {
    seedRivals(s);
    // Lanes and terminals such a save already had belong to the new companies of the same names.
    for (const x of [...(s.haul?.lanes ?? []), ...(s.haul?.terminals ?? [])]) {
      const c = computersOf(s).find((r) => r.name === s.gone?.[x.owner]);
      if (c) x.owner = c.id;
    }
    for (const c of computersOf(s)) for (const [id, name] of Object.entries(s.gone ?? {})) if (name === c.name) delete s.gone![id];
  }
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

/** A company as saves had it before shape 7: known by its name, or as 'you'. */
type Named = GameState & { companyName?: string; ai?: { name?: string } };
/**
 * Gives every company and founder an id, and puts it wherever a book or record named a company. It runs before the numbered upgrades, whatever shape
 * the save is in, because the engine functions they call file what they make under ids.
 */
function giveIds(s: GameState): void {
  if (s.nextCompanyId !== undefined) return; // it has them, whatever its number says
  s.nextCompanyId = 1; s.nextFounderId = 1; s.nextLandOfferId = 1;
  const ids = new Map<string, string>(), all: Named[] = [s, ...(s.rivals ?? [])];
  for (const c of all) {
    c.id = takeCompanyId(s);
    c.kind = c.ai ? 'computer' : 'human';
    c.name = c.ai?.name ?? c.companyName ?? DEFAULT_COMPANY_NAME;
    ids.set(c.ai?.name ?? 'you', c.id);
    delete c.ai?.name; delete c.companyName;
    if (c.founder) c.founder.id = takeFounderId(s);
  }
  // A company that is gone still stands in old records: it gets an id too, and its name is kept with it.
  const idOf = (key: string): string => {
    let id = ids.get(key);
    if (id === undefined) { ids.set(key, id = takeCompanyId(s)); (s.gone ??= {})[id] = key; }
    return id;
  };
  const refile = <T>(by: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(by).map(([key, x]) => [idOf(key), x]));
  const book = s.capital;
  for (const x of [...(book?.bonds ?? []), ...(book?.closed ?? []), ...(book?.offers ?? [])]) x.issuer = idOf(x.issuer);
  for (const b of book?.bonds ?? []) if (b.held.companies) b.held.companies = refile(b.held.companies);
  for (const d of book?.dues ?? []) if (d.to !== undefined) d.to = idOf(d.to);
  for (const x of book?.listings ?? []) { x.key = idOf(x.key); if (x.bought) x.bought.by = refile(x.bought.by); }
  for (const x of [...(book?.takeovers ?? []), ...(s.trades ?? []), ...all.flatMap((c) => c.early?.trades ?? [])] as { buyer: string; target?: string; seller?: string }[]) {
    x.buyer = idOf(x.buyer);
    if (x.target !== undefined) x.target = idOf(x.target);
    if (x.seller !== undefined) x.seller = idOf(x.seller);
  }
  for (const x of [...(s.haul?.lanes ?? []), ...(s.haul?.terminals ?? [])]) x.owner = idOf(x.owner);
  for (const c of all) {
    if (c.personal.portfolio) c.personal.portfolio.shares = refile(c.personal.portfolio.shares);
    for (const p of c.plots ?? []) if (p.from !== undefined) p.from = idOf(p.from);
    for (const r of c.founder?.resets ?? []) if (r.soldTo !== undefined) r.soldTo = idOf(r.soldTo);
  }
}
/** Shape 6 to 7: a founder behind every person's company, an id for each offer of land, and a count of the month's sales that starts now: past closes have none. The ids of companies and founders are given out by then (`giveIds`). */
function upgradeIds(s: GameState): void {
  for (const c of humansOf(s)) founderOf(c);
  for (const c of companiesOf(s)) c.monthSales ??= {};
  for (const c of companiesOf(s)) for (const p of c.plots ?? []) if (p.ask !== undefined) p.offerId ??= takeLandOfferId(s);
}
/** Shape 7 to 8: a limit on what automations may borrow, and what they borrowed. A game from before it has neither, which is how it always played. */
function upgradeAutoCredit(): void { /* unset means the whole line */ }
/**
 * Shape 8 to 9: the account for what the government lends while a player is away, and the record of a company that stands still. One that
 * already does had no debts; what it and its founder hold is sold in the coming week, as in a new freeze.
 */
function upgradeAbsence(s: GameState): void {
  for (const c of companiesOf(s)) for (const l of [c.ledger, ...c.history.map((h) => h.ledger)]) l.absenceLoan ??= 0;
  for (const c of humansOf(s)) if (c.frozen && !c.absence) { beginAbsence(c); beginRest(c); }
}
/** Shape 9 to 10: what a founder's own cash paid of the debts at a freeze. A company that is frozen already was frozen under the rules of its day, and its founder pays nothing now. */
function upgradeFreezeShare(s: GameState): void {
  // The loan had a last week then. Now it is paid back out of profit.
  for (const c of humansOf(s)) if (c.absenceLoan) delete (c.absenceLoan as { ticksLeft?: number }).ticksLeft;
}
/** Shape 10 to 11: stock targets. Each player's stores and services start with exactly what they held by the rule until now, and their last week as the history the forecast begins with. */
function upgradeStockTargets(s: GameState): void {
  for (const c of humansOf(s)) adoptTargets(c);
}

/** Shape 11 to 12: what a company's own cash paid of its debts at a freeze, and what it was left with. In one that is frozen already it paid nothing and was promised nothing. */
function upgradeCompanyShare(s: GameState): void {
  for (const c of humansOf(s)) if (c.absence?.sold) c.absence.company ??= { toDebts: 0, kept: 0 };
}
/** Shape 12 to 13: what a person's company buys in a month, counted from the next month that begins, and what its own cash pays while it is frozen, from now on. */
function upgradeMonthBought(s: GameState): void {
  for (const c of humansOf(s)) {
    c.monthBought = c.tick % K.ticksPerMonth ? null : {};
    if (c.absence) c.absence.spent ??= { lanes: 0, terminals: 0, tax: 0 };
  }
}

/** Shape 13 to 14: what changed hands of each product in a month, counted from the next month that begins. One in which somebody has bought already is not counted in full. */
function upgradeMonthTraded(s: GameState): void {
  s.monthTraded = { now: s.tick % K.ticksPerMonth || humansOf(s).some((c) => c.monthBought === null || Object.keys(c.monthBought ?? {}).length > 0) ? null : {}, closes: [] };
}

/** Shape 14 to 15: a building may be closed for retooling (`Facility.retool`). No building was before, so there is nothing to fill in. */
function upgradeRetool(_s: GameState): void {}

/** Shape 15 to 16: machines on the market (`GameState.usedMachines`). Nobody had any before, so there is nothing to fill in. */
function upgradeUsedMachines(_s: GameState): void {}

/** Shape 16 to 17: a reserve for the restart grants of each account (`account.grants`). It starts full, less a grant that is in the company now, counted from the week it was paid. Older grants and wipes were not kept apart, and count for nothing. */
function upgradeGrantReserve(s: GameState): void {
  for (const c of humansOf(s)) {
    const run = c.founder?.run, n = Math.min(run?.grant ?? 0, F.restartWealth);
    if (run && n > 0) (c.account ??= { wipes: 0 }).grants ??= { missing: n, recent: n, tick: run.startTick };
  }
}

/** Shape 17 to 18: research (`GameState.research`, and `researched` on the world). Nobody had any before, so there is nothing to fill in. */
function upgradeResearch(_s: GameState): void {}

/**
 * Shape 18 to 19: labs do research for their own company, and what they used to make for sale is no longer a good. A player's lab starts on the product of
 * that company's own buildings that research counts most for. What anybody still held of the old good is bought back by the government for what it cost, which
 * counts as its purchase like any other, and computer-run companies sell the buildings that made it, as they sell any they close. Settings, prices and
 * counts that named it go; the closed months keep what was sold in them. An order that still waits for the week and names it is refused when its turn comes.
 */
function upgradeLabs(s: GameState): void {
  const labs = ALL_PRODUCT_IDS.filter(isLab), named = (key: string): boolean => labs.some((id) => key === id || key.endsWith(`:${id}`));
  const forget = (book: object | undefined): void => { for (const key of Object.keys(book ?? {})) if (named(key)) delete (book as Record<string, unknown>)[key]; };
  for (const c of companiesOf(s)) {
    for (const id of labs) for (const held of [c.wip?.[id], c.inv[id]]) {
      if (!held?.cost) continue;
      post(c.ledger, { cash: held.cost, inventory: -held.cost }, c.cf, 'operating');
      if (s.gov) s.gov.purchases = (s.gov.purchases ?? 0) + held.cost;
    }
    // `T15:T14` is a limit on buying it and goes; `T14:T11` is one of the lab's own and stays.
    for (const book of [c.wip, c.inv, c.invAt, c.policy, c.flows, c.lastLocal, c.salesLog, c.brand, c.buyLimits, c.stockTargets, c.stockLog]) forget(book);
    if (c.early) { forget(c.early.flows); forget(c.early.soldLocal); }
    c.exceptions = c.exceptions.filter((x) => !x.product || !isLab(x.product));
    if (c.ai) {
      for (const f of c.facilities) if (isLab(f.recipe)) sellBlock(c, f);
      c.facilities = c.facilities.filter((f) => !isLab(f.recipe));
      continue;
    }
    let product: ProductId | undefined;
    for (const f of c.facilities) if (researchWeightOf(f.recipe) > (product ? researchWeightOf(product) : 0)) product = f.recipe;
    for (const f of c.facilities) if (isLab(f.recipe)) { f.lastQuality = 0; if (product) f.researching = product; }
  }
  for (const book of [s.market.pressure, s.market.runRate, s.market.cityPrice, s.realmMakers, s.realmNeeds, s.wanted, s.offered, s.firstSale, s.orphaned]) forget(book);
}

/** Shape 19 to 20: goods carry the research in them (`Grade.rp`), which ages as the bar advances. What is in stock was made before that was written down: it has none and does not age. */
function upgradeAging(_s: GameState): void {}

/** Shape 20 to 21: licences on research (`ProductPolicy.royalty` and `maxRoyalty`, `GameState.licences` and `royalties`). Nobody offered or used any before, so there is nothing to fill in. */
function upgradeLicences(_s: GameState): void {}

/** Shape 21 to 22: hired executives (`GameState.execs`). Nobody had any before, so only the lines for what they cost are opened in the books. */
function upgradeExecutives(s: GameState): void {
  for (const c of companiesOf(s)) for (const l of [c.ledger, ...c.history.map((h) => h.ledger)]) { l.execPay ??= 0; l.hiring ??= 0; l.severance ??= 0; }
}

/**
 * Shape 22 to 23: synthetic rubber (M33) is a product of its own, and M7 is tires alone, which are made from it. Nobody made rubber before, so the
 * computer-run makers of tires open plants for all the realm uses, paid in by their owners like those they began with, with some weeks of it in stock.
 * Clothing is made with rubber instead of tires: what a clothing maker held of M7 for that becomes rubber of the same worth on the books, and its
 * limit for buying it goes over too. What a tire maker holds of the oil and polymers it no longer uses stays its own, to sell.
 */
function upgradeRubber(s: GameState): void {
  const T = tunedRecipes(), RUBBER: ProductId = 'M33', TIRES: ProductId = 'M7', CLOTHES: ProductId = 'M18', all = companiesOf(s);
  const uses = (c: GameState, good: ProductId, by?: ProductId): number => c.facilities.reduce((a, f) => (by && f.recipe !== by ? a : a + countOf(f) * levelScale(f.level) * T[f.recipe].capacityMilli * (T[f.recipe].inputs.find((i) => i.productId === good && !i.optional)?.qty ?? 0)), 0);
  const perTire = RECIPES[TIRES].referenceUnitPriceCents / RECIPES[RUBBER].referenceUnitPriceCents;
  for (const c of all) {
    const had = c.buyLimits?.[`${CLOTHES}:${TIRES}`];
    if (had) { c.buyLimits![`${CLOTHES}:${RUBBER}`] = { ...had, ...(had.maxPrice ? { maxPrice: Math.round(had.maxPrice / perTire) } : {}), ...(had.maxValue ? { maxValue: Math.round(had.maxValue / perTire) } : {}) }; delete c.buyLimits![`${CLOTHES}:${TIRES}`]; }
    for (const old of ['E1', 'M6']) delete c.buyLimits?.[`${TIRES}:${old}`];
    // A company that makes tires keeps them all, as does one whose other buildings fit them: it shares them out by what each uses.
    const h = c.inv[TIRES], clothes = uses(c, RUBBER, CLOTHES) / perTire, other = uses(c, TIRES);
    if (!h?.qty || clothes <= 0 || c.facilities.some((f) => f.recipe === TIRES)) continue;
    const qty = Math.round(h.qty * (clothes / (clothes + other))), cost = qty === h.qty ? h.cost : Math.round((h.cost * qty) / h.qty);
    c.inv[RUBBER] = { ...h, qty: Math.round(qty * perTire), cost };
    delete c.inv[RUBBER]!.rp; // what was researched about tires says nothing about rubber
    h.qty -= qty; h.cost -= cost;
    delete c.invAt?.[TIRES]; // both are counted again where they are used
    if (h.qty <= 0) delete c.inv[TIRES];
  }
  const computers = all.filter((c) => c.ai);
  if (!computers.length || computers.some((c) => c.facilities.some((f) => f.recipe === RUBBER))) return;
  const need = all.reduce((a, c) => a + uses(c, RUBBER), 0), sites = (K.aiCoverage * need) / T[RUBBER].capacityMilli;
  if (sites <= 0) return;
  let makers = computers.flatMap((c) => c.facilities.filter((f) => f.recipe === TIRES).map((f) => ({ c, city: f.city ?? 0, n: countOf(f) })));
  if (!makers.length) makers = computers.filter((c) => c.ai!.domain === RECIPES[RUBBER].domain).slice(0, 1).map((c) => ({ c, city: c.facilities[0]?.city ?? 0, n: 1 }));
  const tires = makers.reduce((a, m) => a + m.n, 0);
  for (const { c, city, n } of makers) {
    const count = Math.max(1, Math.round((sites * n) / tires)), made = count * T[RUBBER].capacityMilli, qty = Math.round(made * RUBBER_WEEKS), cost = Math.round((qty * RECIPES[RUBBER].referenceUnitPriceCents) / 1000);
    addBlock(c, RUBBER, city, count);
    addLot(holdingOf(c, RUBBER), { qty, cost, quality: K.marketQuality });
    // Its first weeks of supplies and wages come with it, as for the companies a realm opens with.
    const cash = Math.round((made * RECIPES[RUBBER].referenceUnitPriceCents * K.aiStartCashWeeks) / 1000);
    post(c.ledger, { inventory: cost, cash, paidIn: -cost - cash }, c.cf, 'financing');
    (c.lastLocal ??= {})[`x:${RUBBER}`] = (c.lastLocal[`x:${RUBBER}`] ?? 0) + made;
    // Its people come from the other employers of the city.
    const jobs = s.otherJobs?.[city], tier = T[RUBBER].wageTier - 1;
    if (jobs) jobs[tier] = Math.max(0, jobs[tier] - Math.ceil((T[RUBBER].fteTenths / 10) * count));
  }
}
/** Weeks of its output a rubber plant has in stock on the day of the upgrade, so that the makers of tires run on. */
const RUBBER_WEEKS = 4;

/** Shape 23 to 24: what a maker ever used of licences (`GameState.licensedIn`). Earlier weeks were not kept, so the count begins with the last one. */
function upgradeLicenceTotals(s: GameState): void {
  for (const c of humansOf(s)) for (const [id, w] of Object.entries(c.licences ?? {})) if (w.used.length) noteLicenceTotal(c, id as ProductId, w.tick, w.used);
}

/** Shape 24 to 25: the switch for farm chemicals also turns on the premium inputs of a maker. It could always be set at any building, where it did nothing, so there it is put off. */
function upgradePremium(s: GameState): void {
  // A company already marked as the premium maker comes from a later shape and keeps its switch.
  for (const c of companiesOf(s)) if (!c.ai?.premium) for (const f of c.facilities) if (f.useOptional && !isCrop(f.recipe)) f.useOptional = false;
}

/**
 * Shape 25 to 26: luxury fashion is no longer a product of its own. What a save held of it was merged into apparel before the numbered upgrades (`mergeRetired`),
 * and the buildings that made it take premium inputs. So does one of the computer-run companies (`choosePremiumMaker`).
 */
function upgradeApparel(s: GameState): void { choosePremiumMaker(s); }

/**
 * Shape 26 to 27: research that changes hands. The line for it is opened in the books. What a company has spent on a product was not kept before, so the labs that work
 * on it now count with what they have cost since they were built. Research that no lab works on any more counts as if it had cost nothing.
 */
function upgradeResearchSale(s: GameState): void {
  for (const c of companiesOf(s)) {
    for (const l of [c.ledger, ...c.history.map((h) => h.ledger)]) l.research ??= 0;
    if (!c.ai) for (const f of c.facilities) if (isLab(f.recipe) && f.researching && f.pnl) spentOnResearch(c, f.researching, labCosts(f.pnl));
  }
}

/** Shape 27 to 28: store prestige (`Facility.prestige`) and the clearance setting (`Facility.clearBelow`). Everybody in business starts at the ceiling of what they sell today, so that no store loses custom over it. Nothing is on clearance. */
function upgradePrestige(s: GameState): void { openPrestige(s); }

/** The upgrade at place n takes a save from shape n to n + 1. Add new ones at the end and never change the order. */
const UPGRADES = [upgradeUnnumbered, upgradeEntryTax, upgradeHouseholds, upgradeFinds, upgradeCapital, upgradeWelcome, upgradeIds, upgradeAutoCredit, upgradeAbsence, upgradeFreezeShare, upgradeStockTargets, upgradeCompanyShare, upgradeMonthBought, upgradeMonthTraded, upgradeRetool, upgradeUsedMachines, upgradeGrantReserve, upgradeResearch, upgradeLabs, upgradeAging, upgradeLicences, upgradeExecutives, upgradeRubber, upgradeLicenceTotals, upgradePremium, upgradeApparel, upgradeResearchSale, upgradePrestige] as const satisfies readonly ((s: GameState) => void)[] & { length: typeof SAVE_SCHEMA };

/** Saves of this shape and later know only the products there are now: the place of `upgradeApparel` in the list, and one. */
const RETIRED_BEFORE = UPGRADES.indexOf(upgradeApparel) + 1;

/** The shape a save is in. Throws `SaveRefused` when this version does not know it. */
export function checkSchema(s: { schema?: unknown }): number {
  const n = s.schema === undefined ? 0 : s.schema;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new SaveRefused(DAMAGED_SAVE);
  if (n > SAVE_SCHEMA) throw new SaveRefused(NEWER_SAVE);
  return n;
}
/** Makes a loaded save ready to play: every upgrade it has not had, in order. Throws `SaveRefused`, changing nothing, on a newer save. */
export function upgradeSave(s: GameState): GameState {
  const from = checkSchema(s);
  // Only a save that held research on a retired product has its levels set against the bar again.
  const researchMoved = from < RETIRED_BEFORE && (Object.keys(s.researched ?? {}).some(isRetired) || companiesOf(s).some((c) => Object.keys(c.research ?? {}).some(isRetired)));
  const merged = from < RETIRED_BEFORE ? mergeRetired(s) : [];
  if (from < 7) giveIds(s);
  for (let n = from; n < SAVE_SCHEMA; n++) { UPGRADES[n](s); s.schema = n + 1; }
  linkRealm(s); // a save leaves out what computer-run companies share with the player
  for (const f of merged) f.useOptional = true;
  if (researchMoved) resettleResearch(s);
  return s;
}

// --- a copy to keep -------------------------------------------------------------------------
// The id inside saved-game files. It keeps the game's working title on purpose, so files saved before the rename still load.
const SAVE_GAME = 'capital-companies', SAVE_FORMAT = 1;
const NOT_A_SAVE = 'This is not a saved game of Operating Capital';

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
    && Array.isArray(facilities) && facilities.every((f) => isObject(f) && typeof f.recipe === 'string' && (Object.hasOwn(RECIPES, f.recipe) || isRetired(f.recipe)) && isWhole(f.book) && isWhole(f.accumDep));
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
  if (raw.rivals !== undefined && !(Array.isArray(raw.rivals) && raw.rivals.every((r) => hasCompanyParts(r) && isObject(r) && (isObject(r.ai) || (r.ai === undefined && isObject(r.founder) && isWhole(r.rng)))))) return DAMAGED_SAVE;
  try {
    const s = upgradeSave(raw as unknown as GameState);
    for (const c of humansOf(s)) if (typeof c.name !== 'string' || companyNameRefusal(c.name)) c.name = DEFAULT_COMPANY_NAME;
    assertIds(s);
    for (const c of companiesOf(s)) assertBalanced(c.ledger);
    assertCapitalConserved(s);
    return s;
  } catch { return DAMAGED_SAVE; }
}
