/**
 * Weekly tick resolution. `advanceTick` takes every company of the realm through one week together, in this order:
 *  1. Before the week: goods made ahead go back, what newly frozen companies hold is sold, computer-run companies enter markets,
 *     work on their carriers, and set their prices and size, and automatic stocking sets its targets.
 *  2. Each running company's queued prices take effect and its timers move on (`begin`). Frozen companies stand still.
 *  3. People, owners, jobs, wages and household demand for the week, then stock targets and the plan for freight.
 *  4. Licences on research are fixed (`openLicences`). Company by company: inputs, then machines, production with royalties, upkeep and soil (`produce`). Then stores fill their shelves and campaigns run.
 *  5. Sales: households, then the government, then the exchange between companies. Freight is settled after them.
 *  6. Each company's remaining sales, accruals, interest, tax and periodic closes (`close`; `frozenWeek` for frozen ones, which go first).
 *  7. Land, then ratings, bonds and shares, then next week's market prices.
 */
import { RECIPES, ALL_PRODUCT_IDS, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { F } from '../data/finance.ts'; // capital-markets:
import { capitalStep, ensureCapital } from './capital.ts'; // capital-markets:
import { bondWeek } from './bonds.ts'; // capital-markets:
import { acquisitionWeek } from './takeover.ts'; // capital-markets:
import { FEATURE_RULES } from '../data/features.ts';
import { tunedRecipes, TIER_ORDER } from '../data/balance.ts';
import type { TunedRecipe } from '../data/balance.ts';
import { assertBalanced, post, pretaxIncome, valueOf } from './ledger.ts';
import { holdingOf, policyOf, sitePnlOf, takeBackBatches, zeroSitePnl } from './state.ts';
import type { CityEconomy, Government, HouseholdGroup } from './economy.ts';
import { beginDeals, endDeals, noteDeal } from './deals.ts';
import type { BuyLimit, Facility, Flow, GameState, Grade, Holding, LicenceUse, Trade, UsedMachines } from './state.ts';
import { milliPerMachine, sellUsed, takeOut, takeUsed, usedNotes } from './usedMachines.ts';
import { isEquipment, madeByComputers, priceIn, priceOf, qualityMult, refreshPrices, soldAgainstImports, makerPremium, worthOf } from './market.ts';
import { laborSkill, priceRelief, studyStep } from './skills.ts';
import { learningStep, windUpPlayer } from './progression.ts'; // capital-markets: the second
import { unitVolumeM3, freightForKm, freightPerUnit, refreshEconomy, economyOf, sellDepth, sellsLocally, originsOf, buyDepth, shelfRef, storeThroughput, governmentBudget, weekBudgets } from './economy.ts';
import { CONSUMER_PRODUCTS } from '../data/households.ts';
import { GOVERNMENT_BASKET, GOVERNMENT_SUPPLIED } from '../data/government.ts';
import { careOf, isStore, merchOf, prestigeDraw, priceRoom, shipsEverywhere, storesFor, willingAt } from '../data/retail.ts';
import { entrantPrice, entryStep, rivalStep, realmSitesOf } from './rivals.ts';
import { populationStep } from './population.ts';
import { noteHaul } from './routes.ts';
import { absenceWeek, loanWeek } from './absence.ts';
import { closeAbsence, frozenWeek, sellHoldingsOfFrozen, standStill } from './freeze.ts';
import { accrueIncomeTax, closeMonth, closeTaxYear } from './periods.ts';
import { chargeLand, idleLandStep } from './land.ts';
import { retoolNote, retoolStep } from './switching.ts';
import { countDug, groundStep, surveyStep } from './survey.ts';
import { ensureHouseholds, ownerWeek } from './owners.ts';
import { migrationStep } from './migration.ts';
import { publishLand, recountLand, trafficOf } from './districts.ts';
import { clearanceLine, clears, dropToStandard, hasQuality, homeSeller, jointPrestige, lastSoldAt, noteShelfSales, prestigeAfter, prestigeOf, prestigeWeek, shelfStandard, storesAt } from './prestige.ts';
import type { Cleared } from './prestige.ts';
import { FREIGHT, carrierStep, haulBook, planHaul, settleHaul } from './carriers.ts';
import { chargeTerminals, terminalTimers } from './terminals.ts';
import { terminalWages, terminalsOf } from './routes.ts';
import { forShelf, isShelfGood, noteStock, parParts, parTargets, restock, setBySuggestion, setStartingStock, shelfTargets, splitOrder, stocksBySales } from './stock.ts';
import { stockNotes } from './stockView.ts';
import { OfferIndex, weeklyDraw } from './purchasing.ts';
import { keyOf } from './credit.ts';
import { companiesOf, computersOf, humansOf, linkWorld, nameOf, runningOf, worldOf } from './realm.ts';
import type { Lot } from './purchasing.ts';
import { inputFreight } from './freight.ts';
import { creditSpread, execEffect, fasterCustom, freightPartOf, machineWearOf, payExecutives, soilWearOf, startExecWeek } from './executives.ts';
import { takeDepletion, cropRoom, CHEMICALS, beginPhysical, chemPerSoilPoint, deplete, extraStockWeeks, growCrop, isCrop, peakerUnits, siteGrade, soilOf, soilWanted, soilWearPerWeek, wearSoil } from './physical.ts';
import { isConsumerProduct } from '../data/households.ts';
import { addLot, blendOf, partOf, setGrade } from './lots.ts';
import { agingResearch, researchLately, researchQuality, researchWeek, withResearch } from './research.ts';
import { coverTaken, coveredUnits, licencesFor, noteLicences, openLicences } from './licences.ts';
import type { OpenLicence } from './licences.ts';
import type { LabWork } from './research.ts';
import { closeAuctions, labCosts, researchNotes, researchWriteDown, spentOnResearch } from './researchSale.ts';
import { NO_BETTER_MACHINE, betterMachine, premiumLift, premiumPoints, takesPremium, usesInput, customPace, gainsCustom, featureLive, machineRoom, shipsHome, inputsOf, crewBeforeAi, tradeInValue, replaceBelowOf, rivalQualityGap, makerMult, makerQuality, usesMachines, usedAsk, qualityWeightsOf, computerCrew, usesComputers, normalCrew, staffPctOf, normalMachines, poolMachines, setEntrantQuote, setEquipQuote, setFillWeeks, setStoreFill, growStep, idleStores, setStoreMargin, setStoreOutlook, setSupplyQuote, wearMachines, unitsPerMachine, laborValueAt, capacityOf, ownWork, countOf, complexity, creditAvailable, machineCount, machineQuality, machineUnitCost, machinesSaid, weeklyWages, weeklyWear, levelScale } from './company.ts';

type Pool = Map<ProductId, Holding>;

function flowOf(s: GameState, id: ProductId): Flow {
  return (s.flows[id] ??= { produced: 0, sold: 0, bought: 0, imported: 0, revenue: 0, avgPrice: 0 });
}

/** All the money a company can lay its hands on: what it has to pay may take the whole credit line. */
function inReach(s: GameState): number {
  return s.ledger.cash + creditAvailable(s);
}
/** Cents the week's purchases by choice took cash below nothing so far. Money that came in since pays for them first. */
const autoDrawn = (s: GameState): number => Math.min(s.creditWeek?.auto ?? 0, Math.max(0, -s.ledger.cash));
/** What automations may still draw under the player's limit: it counts only what they drew themselves and still owe. */
const autoRoom = (s: GameState): number => Math.max(0, (s.autoCredit ?? Infinity) - (s.creditWeek?.owed ?? 0) - autoDrawn(s));
/** What the tick may spend on things it buys for the company by choice: cash, and the credit line as far as the player allows (`autoCredit`). */
function spendable(s: GameState): number {
  const all = inReach(s);
  return s.autoCredit === undefined ? all : Math.min(all, Math.max(0, s.ledger.cash) + autoRoom(s));
}
/** Whether it is the player's limit that ends that money: it is used up, or would be before the credit line is. */
function atLimit(s: GameState): boolean {
  const room = autoRoom(s);
  return s.autoCredit !== undefined && (room === 0 || Math.max(0, s.ledger.cash) + room <= inReach(s));
}
/** Counts how far a purchase the tick made by choice took cash below nothing: the credit line covers that at the close. */
function noteChoice(s: GameState, cashBefore: number): void {
  if (s.creditWeek && !early) s.creditWeek.auto = Math.min(s.creditWeek.auto, Math.max(0, -cashBefore)) + Math.max(0, -s.ledger.cash) - Math.max(0, -cashBefore);
}

/** What a player's company could not pay for this week of what it buys by choice, under a limit or not: which products, and how many cents. Only there while its week is worked out. */
const unpaid = new WeakMap<GameState, { goods: Set<ProductId>; cents: number }>();
/** True when a building did less than it could, or has no machines, because cash did not pay for something it needs. */
function lackedCash(s: GameState, f: Facility): boolean {
  const goods = unpaid.get(s)?.goods;
  if (!goods?.size || f.buildTicksLeft > 0 || f.paused || f.retool) return false;
  if (f.machines && goods.has(RECIPES[f.recipe].maintenanceOemId) && machinesShort(f) >= 0.01) return true;
  if (f.lastUtil >= 0.85) return false;
  return inputsOf(f).some((i) => goods.has(i.productId) && f.lastNote === `Short of ${RECIPES[i.productId].name}`) || (isStore(f.recipe) && merchOf(f.recipe).some((id) => goods.has(id)));
}

/** Units the exchange will still sell the player this tick, in milli-units. */
function marketAvailable(s: GameState, id: ProductId): number {
  const fl = s.flows[id]; // only read: previews ask too
  return Math.max(0, Math.floor(buyDepth(s, id) * K.maxTradeShare) - (fl ? fl.bought - (fl.direct ?? 0) : 0));
}

export function buyUnitPrice(s: GameState, id: ProductId): number {
  return Math.round(priceOf(s, id) * (1 + K.defaultBidPremium / 2));
}
export function importUnitPrice(id: ProductId): number {
  // An imported machine is a basic one, priced for the work in it like any machine below standard.
  return Math.round(RECIPES[id].referenceUnitPriceCents * K.importMarkup * (isEquipment(id) ? qualityMult(id, K.importQuality) : 1));
}

/** The companies whose stock is on offer this tick. Set only while a tick is producing. */
let activeRuns: Run[] | null = null;
/** Their offers, ranked once and shared by every buyer. Set with `activeRuns`. */
let offerIndex: OfferIndex | null = null;
/** Where this week's trades between companies are written down. Set with `activeRuns`. */
let tradeLog: Trade[] = [];
/** The week's licences on research, by product. Set while a tick makes goods and serves customers, and null between ticks: nothing made then pays a royalty. */
let licences: { open: Map<ProductId, OpenLicence[]>; runs: Run[] } | null = null;
/** For the computer-run company now producing: how much of each service it uses it leaves to better-value makers. */
let serviceYield: Map<ProductId, number> | null = null;

/** Set only while a company buys between two ticks: the rules for it on top of the usual ones (see `betweenTicks`). */
interface Early {
  /** The speed premium, as a share of the price of a unit. */
  rate: number;
  /** For the product being bought: milli-units that may still come from other companies' stock, and whether the exchange sells it. */
  room: number; exchange: boolean;
  /** Milli-units the coming week's production still needs of it: all that is imported while better local stock waits for the tick. And how much that left out. */
  need: number; held: number;
  /** What was bought so far, and whether money ran out. */
  taken: Map<InputOffer, EarlyBuy>; broke: boolean;
  /** Milli-units that could be had but are not taken, since they are only a part of a machine. */
  parts: number;
}
export interface EarlyBuy { offer: InputOffer; units: number; /** Cents for the goods with the premium, the premium in that, and the freight. */ cost: number; premium: number; freight: number }
let early: Early | null = null;
/** Whether better value than this import is about, but may not be taken before the tick. */
function betterWaits(s: GameState, id: ProductId, imported: InputOffer, lim: BuyLimit, to?: number): boolean {
  if (!early || !RECIPES[id].storable) return false;
  const better = (o: { unit: number; quality: number; freight: number; score: number }): boolean => o.score <= imported.score && offerPasses(id, o, lim);
  if (early.room <= 0 && offerIndex!.list(id, to).some(({ lot, freight, score }) => !lot.used && activeRuns![lot.seller].c !== s && lot.left > 0 && better({ unit: lot.unit, quality: lot.quality, freight: freight * freightPartOf(s), score }))) return true;
  if (early.exchange) return false;
  early.exchange = true;
  const there = outsideOffers(s, id, to).some((o) => o.kind === 'exchange' && better(o));
  early.exchange = false;
  return there;
}
/** The speed premium on a unit, in whole cents. */
const premiumOn = (unit: number): number => (early && early.rate > 0 ? Math.max(1, Math.round(unit * early.rate)) : 0);

/** What a building type may buy of an input: the player's own limits. A store never buys goods for its shelves that it would clear off them at once. */
export function buyLimitOf(s: GameState, recipe: ProductId, input: ProductId): BuyLimit {
  const own = s.buyLimits?.[`${recipe}:${input}`] ?? {}, line = isShelfGood(recipe, input) ? clearanceLine(s, recipe) : undefined;
  return line === undefined || (own.minQ ?? 0) >= line ? own : { ...own, minQ: line };
}
/** One source a company can buy an input from this week. */
export interface InputOffer extends Grade { from: string; kind: 'company' | 'exchange' | 'import'; /** The id of the company that offers it. */ seller?: string; /** The city a company's stock ships from. */ city?: number; left: number; unit: number; /** The part of `unit` that is a speed premium. Only when buying between ticks. */ premium?: number; /** Freight per unit to the buyer's city, in cents, as this buyer pays it on top of the price. */ freight: number; /** Price for the quality: unit price with the ordinary freight, over the quality multiplier. Lower is better value. */ score: number; run?: Run; /** Used machines, and whether they are the buyer's own: those change hands at what they stand at in the books, and only their freight costs cash. */ used?: UsedMachines; own?: boolean }
const EQUIPMENT = new Set<ProductId>(Object.values(RECIPES).map((r) => r.maintenanceOemId));
/** Quality the exchange sells. Machines get better each year, so the ones a company already runs fall behind what is on sale. */
export function exchangeQuality(s: GameState, id: ProductId): number {
  if (!EQUIPMENT.has(id)) return K.marketQuality;
  return Math.min(100, K.marketQuality * Math.pow(1 + K.machineProgressPerYear, s.tick / K.ticksPerYear));
}
interface Seller { c: GameState; par: Map<ProductId, number> }
const offerValue = (id: ProductId, unit: number, quality: number): number => unit / (RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, quality));
/** What a company has to spare of a stored product: one lot for each city it holds stock in. The buyer pays to carry it from there. */
function lotsOf({ c, par }: Seller, id: ProductId, seller: number): Lot[] {
  const h = c.inv[id];
  // Goods made ahead are on show only: they are not for sale before their week.
  if (c.ahead?.some((b) => b.product === id)) return [];
  // Household goods are sold on by their makers only: a store's stock is for its shelves.
  if (!h || h.qty <= 0 || !policyOf(c, id).sell || (isConsumerProduct(id) && !makes(c, id))) return [];
  const left = h.qty - (par.get(id) ?? 0) - directReserve(c, id);
  if (left <= 0) return [];
  const unit = sellUnitPrice(c, id, h.quality), lots: Lot[] = [];
  placeOf(c, id).forEach((n, city) => {
    const part = Math.floor((left * Math.min(n, h.qty)) / h.qty);
    if (part > 0) lots.push({ seller, city, left: part, unit, quality: h.quality, rp: h.rp });
  });
  return lots;
}
/** The machines a player has on the market. */
function usedLotsOf(c: GameState, id: ProductId, seller: number): Lot[] {
  return (c.usedMachines ?? []).filter((x) => x.product === id && x.units > 0).map((x) => ({ seller, city: x.city, left: x.units, unit: usedAsk(c, id, x.q), quality: x.q, used: x }));
}
/** A building does not buy a machine that it would trade in again at once. Anything else about quality is for its own limit to say. */
const takesUsed = (f: Facility | undefined, q: number): boolean => !!f && q >= replaceBelowOf(f);
/** Whether a lot is for sale to this buyer. `f` is the building that buys machines, if that is what is bought. A company can buy its own used machines, and nothing else of its own. */
const onOffer = (s: GameState, lot: Lot, f?: Facility): boolean => (lot.used ? takesUsed(f, lot.quality) : activeRuns![lot.seller].c !== s);
/** Every company's offers this week, ranked for each product and city as buyers ask for them. */
function indexOffers(runs: Run[]): OfferIndex {
  const all = (k: number, id: ProductId): Lot[] => (runs[k].c.usedMachines ? [...lotsOf(runs[k], id, k), ...usedLotsOf(runs[k].c, id, k)] : lotsOf(runs[k], id, k));
  const lots = (k: number, id: ProductId): Lot[] => (early?.rate ? all(k, id).map((x) => ({ ...x, unit: x.unit + premiumOn(x.unit), premium: premiumOn(x.unit) })) : all(k, id));
  return new OfferIndex(runs.length, lots, (lot, id, to) => {
    const freight = to === undefined ? 0 : freightPerUnit(runs[lot.seller].c, id, lot.city, to);
    return { lot, freight, score: offerValue(id, lot.unit + freight, lot.quality) };
  });
}
const OFFER_RANK = { company: 0, exchange: 1, import: 2 };
const byValue = (a: InputOffer, b: InputOffer): number => a.score - b.score || OFFER_RANK[a.kind] - OFFER_RANK[b.kind];
/** What a buyer can get from outside the realm's companies: the exchange and the import desk, best value first. */
function outsideOffers(s: GameState, id: ProductId, to?: number): InputOffer[] {
  const out: InputOffer[] = [], pays = freightPartOf(s);
  // Sellers outside the realm are a set distance away.
  const away = (km: number): number => (to === undefined || !RECIPES[id].storable ? 0 : freightForKm(id, km, s));
  // Where companies in the realm make and trade a stored good, there is no anonymous seller either: only them, then imports.
  const realOnly = RECIPES[id].storable && !outsideBuys(s, id);
  const m = realOnly || (early && !early.exchange) ? 0 : marketAvailable(s, id);
  if (m > 0) { const freight = away(K.exchangeFreightKm); const q = exchangeQuality(s, id); out.push({ from: 'OpsX', kind: 'exchange', left: m, unit: buyUnitPrice(s, id), freight, quality: q, score: offerValue(id, buyUnitPrice(s, id) + freight, q) }); }
  if (s.policy[id]?.allowImport ?? true) { const freight = away(K.importFreightKm); out.push({ from: 'Import desk', kind: 'import', left: Number.MAX_SAFE_INTEGER, unit: importUnitPrice(id), freight, quality: K.importQuality, score: offerValue(id, importUnitPrice(id) + freight, K.importQuality) }); }
  if (early?.rate) for (const o of out) { o.premium = premiumOn(o.unit); o.unit += o.premium; o.score = offerValue(id, o.unit + o.freight, o.quality); }
  if (pays !== 1) for (const o of out) o.freight *= pays;
  return out.sort(byValue);
}
function offersFor(s: GameState, id: ProductId, sellers: Seller[], to?: number, f?: Facility): InputOffer[] {
  const out: InputOffer[] = [], pays = freightPartOf(s);
  if (RECIPES[id].storable) for (const [k, x] of sellers.entries()) if (x.c !== s) for (const { city, left, unit, quality } of lotsOf(x, id, k)) {
    const freight = to === undefined ? 0 : freightPerUnit(x.c, id, city, to);
    out.push({ from: nameOf(x.c), kind: 'company', seller: keyOf(x.c), city, left, unit, freight: freight * pays, quality, score: offerValue(id, unit + freight, quality) });
  }
  if (f) for (const [k, c] of humansOf(worldOf(s)).entries()) if (!c.frozen && c.usedMachines) for (const { city, left, unit, quality, used } of usedLotsOf(c, id, k)) if (takesUsed(f, quality)) {
    const freight = to === undefined ? 0 : freightPerUnit(c, id, city, to);
    out.push({ from: nameOf(c), kind: 'company', seller: keyOf(c), city, left, unit, freight: freight * pays, quality, score: offerValue(id, unit + freight, quality), used, ...(c === s ? { own: true } : {}) });
  }
  return [...out, ...outsideOffers(s, id, to)].sort(byValue);
}
/**
 * The same offers in the same order while a tick is producing, one at a time from the shared index: only those that pass the
 * limits. `peek` shows the next one and `next` moves past it. Stock taken shows in the index after `refresh`, so finish with one
 * buyer first.
 */
function walkOffers(s: GameState, id: ProductId, lim: BuyLimit, to?: number, f?: Facility): { peek: () => InputOffer | undefined; next: () => void } {
  // Between ticks a company may take only so much from others. Its own used machines are not part of that.
  const listed = offerIndex && RECIPES[id].storable ? offerIndex.list(id, to) : [], closed = !!early && early.room <= 0, pays = freightPartOf(s);
  const outside = outsideOffers(s, id, to).filter((o) => offerPasses(id, o, lim));
  let i = 0, j = 0, at: InputOffer | undefined;
  const peek = (): InputOffer | undefined => {
    if (at) return at;
    for (; i < listed.length; i++) {
      const { lot, score } = listed[i], freight = listed[i].freight * pays, run = activeRuns![lot.seller];
      // Offers come in order of value, so none after this one is within a value limit either. Not so for a buyer who pays less than the freight they are ranked by.
      if (pays === 1 && lim.maxValue !== undefined && score > lim.maxValue) i = listed.length;
      else if (closed && run.c !== s) continue;
      else if (onOffer(s, lot, f) && offerPasses(id, { unit: lot.unit, quality: lot.quality, freight }, lim)) {
        if (j < outside.length && outside[j].score < score) break;
        // Nobody pays themselves for speed.
        if (run.c === s) return at = { from: nameOf(s), kind: 'company', seller: keyOf(s), city: lot.city, left: lot.left, unit: lot.unit - (lot.premium ?? 0), freight, quality: lot.quality, score, run, used: lot.used, own: true };
        return at = { from: nameOf(run.c), kind: 'company', seller: keyOf(run.c), city: lot.city, left: lot.left, unit: lot.unit, premium: lot.premium, freight, quality: lot.quality, rp: lot.rp, score, run, ...(lot.used ? { used: lot.used } : {}) };
      }
    }
    return at = outside[j];
  };
  return { peek, next: () => { if (peek()?.kind === 'company') i++; else j++; at = undefined; } };
}
/** How many offers a buyer's limits rule out right now. */
function countRuledOut(s: GameState, id: ProductId, lim: BuyLimit, to?: number, f?: Facility): number {
  if (lim.maxPrice === undefined && lim.maxValue === undefined && lim.minQ === undefined) return 0;
  const pays = freightPartOf(s);
  let n = 0;
  if (offerIndex && RECIPES[id].storable && !(early && early.room <= 0)) for (const { lot, freight } of offerIndex.list(id, to))
    if (onOffer(s, lot, f) && !offerPasses(id, { unit: lot.unit, quality: lot.quality, freight: freight * pays }, lim)) n++;
  for (const o of outsideOffers(s, id, to)) if (!offerPasses(id, o, lim)) n++;
  return n;
}
/** The city where a company runs most of a building type: where goods bought for it are delivered. */
export function mainCity(s: GameState, recipe: ProductId): number {
  let best: Facility | undefined;
  for (const f of s.facilities) if (f.recipe === recipe && (!best || countOf(f) * f.level > countOf(best) * best.level)) best = f;
  return best?.city ?? s.facilities[0]?.city ?? 0;
}
/** True when an offer passes a building type's limits. Quality is ignored for products that have none. */
export function offerPasses(id: ProductId, offer: { unit: number; quality: number; freight?: number }, lim: BuyLimit): boolean {
  // Limits are on the delivered price: what a unit costs once it is in our city.
  const o = { unit: offer.unit + (offer.freight ?? 0), quality: offer.quality };
  if (lim.maxPrice !== undefined && o.unit > lim.maxPrice) return false;
  if (lim.maxValue !== undefined && o.unit / stdMult(id, o.quality) > lim.maxValue) return false;
  return lim.minQ === undefined || RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' || o.quality >= lim.minQ;
}
/** What is on offer for an input right now, best value first: other companies' spare stock, the exchange, the import desk. For a building that buys machines (`f`) also the used ones players have on the market. */
export function inputOffers(s: GameState, id: ProductId, to?: number, f?: Facility): InputOffer[] {
  const tick = s.tick + 1;
  // Computer-run companies plan with outside prices only.
  // Who has none of it offers none, and what the others keep back for themselves takes a while to work out.
  const others = s.ai ? [] : runningOf(worldOf(s)).filter((c) => c !== s && (c.inv[id]?.qty ?? 0) > 0);
  return offersFor(s, id, others.map((c) => ({ c, par: parTargets(c, tick) })), to, s.ai ? undefined : f);
}
/** Where a store format gets a good for its shelves from today: the best quality a supplier offers at a price the company's limits allow, the best at any price, and the quality of what its own buildings make of it. Null where there is none. */
export interface ShelfSupply { product: ProductId; best: number | null; dear: number | null; made: number | null }
/** The same offers the store buys from, whatever lowest quality is set: for saying what a clearance line would leave it without. */
export function shelfSupply(s: GameState, store: ProductId): ShelfSupply[] {
  const city = mainCity(s, store), top = (all: { quality: number }[]): number | null => (all.length ? Math.max(...all.map((x) => x.quality)) : null);
  return merchOf(store).map((product) => {
    const offers = inputOffers(s, product, city).filter((o) => o.left > 0), lim = { ...s.buyLimits?.[`${store}:${product}`], minQ: undefined };
    return { product, best: top(offers.filter((o) => offerPasses(product, o, lim))), dear: top(offers), made: top(s.facilities.filter((f) => f.recipe === product && f.buildTicksLeft === 0 && !f.paused && !f.retool).map((f) => ({ quality: f.lastQuality }))) };
  });
}

/** Takes the best offer left and those that share an order with it: companies asking within the tie band of it. Nobody else shares. */
function nextBand(offers: { peek: () => InputOffer | undefined; next: () => void }): InputOffer[] {
  const first = offers.peek();
  if (!first) return [];
  offers.next();
  const band = [first];
  if (first.kind === 'company') for (let o = offers.peek(); o?.kind === 'company' && o.score - first.score <= K.priceTieBand * first.score; o = offers.peek()) { band.push(o); offers.next(); }
  return band;
}
/** What an order brings a unit of a good at, delivered to a city: its price, its freight and its quality. */
export interface BandQuote { kind: InputOffer['kind']; unit: number; freight: number; quality: number; /** No offer of today: what the realm's makers will ask once they have some again. */ awaited?: true }
/**
 * What `buy` would bring in for an order within these limits today: the best offers by value, blended as it shares an order among them, by what each
 * has. Null when nothing passes. Changes nothing.
 */
export function bandQuote(s: GameState, id: ProductId, city: number, lim: BuyLimit = {}): BandQuote | null {
  const all = inputOffers(s, id, city).filter((o) => o.left > 0 && offerPasses(id, o, lim));
  let i = 0;
  const band = nextBand({ peek: () => all[i], next: () => { i++; } });
  if (!band.length) return null;
  const total = band.reduce((a, o) => a + o.left, 0), mean = (of: (o: InputOffer) => number): number => band.reduce((a, o) => a + of(o) * (o.left / total), 0);
  return { kind: band[0].kind, unit: mean((o) => o.unit), freight: mean((o) => o.freight), quality: mean((o) => o.quality) };
}

/** What a purchase brought in. */
interface Bought extends Holding { /** Of `cost`, what our own used machines stood at in the books, for which no cash left, and what had been written off them. */ own?: number; dep?: number }
/**
 * Buys up to `want` milli-units from the offers that pass the limits, best value for the quality first. Stock bought from another
 * company moves cash to that company; the exchange and the import desk are outside the realm.
 * Returns what was acquired. Cash leaves as an inventory purchase. `due`: it is a running cost of work that goes ahead anyway, such as
 * power, so it may take the whole credit line. Everything else is bought by choice and stays within what the player allows.
 * `dry`, between ticks only: says what the order would get and buys nothing. `f`: the building the machines are for, which may take used ones.
 */
function buy(s: GameState, id: ProductId, want: number, lim: BuyLimit = {}, stat?: { skipped: number; freight?: number }, to?: number, due = false, dry = false, f?: Facility): Bought {
  const got: Bought = { qty: 0, cost: 0, quality: K.marketQuality };
  if (want <= 0) return got;
  const fl = flowOf(s, id);
  if (stat) stat.skipped += countRuledOut(s, id, lim, to, f);
  const offers = walkOffers(s, id, lim, to, f), sold = new Map<InputOffer, number>();
  // Between ticks only cash counts: the credit the player agreed to use is in it already (see `betweenTicks`).
  const cashBefore = s.ledger.cash, roomBefore = early?.room ?? 0;
  let budget = early ? cashBefore : due ? inReach(s) : spendable(s);
  // The player's limit on credit holds, not the end of the money. What it leaves out is counted for a warning.
  const limited = !early && !due && atLimit(s);
  const bare = early || due ? undefined : unpaid.get(s);
  let rest = want, missed = 0, missedAt = 0;
  const take = (o: InputOffer, ask: number): void => {
    let q = Math.min(ask, o.left, rest);
    const unit = o.own ? 0 : o.unit;
    if (early && o.run && !o.own) q = Math.min(q, early.room);
    // Imports are poorer and dearer: they cover the coming week's work, and do not take the place of better goods the tick can buy.
    if (early && o.kind === 'import' && q > early.need - got.qty && betterWaits(s, id, o, lim, to)) { const most = Math.max(0, early.need - got.qty); early.held = q - most; q = most; }
    // Price and freight are rounded apart, which can add a cent. Between ticks that must not take cash below nothing, nor past the player's limit.
    const bill = (n: number): number => (early || limited ? valueOf(n, unit) + valueOf(n, o.freight) : valueOf(n, unit + o.freight));
    if (q > 0 && bill(q) > (o.own ? Math.max(0, budget) : budget)) {
      const asked = q;
      q = Math.max(0, Math.floor((budget * 1000) / (unit + o.freight)));
      if (early) early.broke = true;
      if (early || limited) while (q > 0 && bill(q) > budget) q--;
      if (limited || bare) { missed += asked - q; missedAt ||= unit + o.freight; }
    }
    if (q <= 0) return;
    const cost = valueOf(q, unit);
    // Freight in is part of what the goods cost us. It goes into the realm's freight book for the carriers that hauled it.
    const carried = valueOf(q, o.freight);
    if (dry) { got.qty += q; budget -= cost + carried; rest -= q; o.left -= q; if (early && o.run && !o.own) early.room -= q; return; }
    noteHaul(s, carried, id, o.kind === 'company' ? o.city : undefined, to);
    if (o.own) {
      // From one of our own buildings to another: what it stands at moves along, and carrying it is a cost like carrying any stock of ours.
      const part = takeUsed(s, o.used!, q);
      if (carried > 0) post(s.ledger, { freight: carried, cash: -carried }, s.cf, 'operating');
      addLot(got, partOf(o, q, part.cost)); got.own = (got.own ?? 0) + part.cost; got.dep = (got.dep ?? 0) + part.dep;
      budget -= carried; rest -= q; o.left -= q; sold.set(o, q);
      if (early) { const x = early.taken.get(o) ?? { offer: o, units: 0, cost: 0, premium: 0, freight: 0 }; x.units += q; x.freight += carried; early.taken.set(o, x); }
      return;
    }
    if (o.run && o.used) {
      sellUsed(o.run.c, o.used, q, cost);
      sold.set(o, (sold.get(o) ?? 0) + q);
      fl.direct = (fl.direct ?? 0) + q; fl.used = (fl.used ?? 0) + q;
    } else if (o.run) {
      // The market price follows what the goods fetched. A premium for speed is not part of that.
      noteSale(sellStock(o.run, id, q, o.unit, o.city ?? to), id, o.premium ? valueOf(q, o.unit - o.premium) : cost, o.quality);
      sold.set(o, (sold.get(o) ?? 0) + q);
      o.run.soldLocal[`x:${id}`] = (o.run.soldLocal[`x:${id}`] ?? 0) + q;
      fl.direct = (fl.direct ?? 0) + q;
    }
    addLot(got, partOf(o, q, cost + carried));
    budget -= cost + carried; rest -= q; o.left -= q;
    if (carried > 0) { fl.freightIn = (fl.freightIn ?? 0) + carried; if (stat) stat.freight = (stat.freight ?? 0) + carried; }
    if (o.kind === 'import') fl.imported += q; else fl.bought += q;
    if (o.kind !== 'import') noteTraded(s, id, q);
    if (!s.ai && o.kind !== 'import' && s.monthBought !== null) { const month = (s.monthBought ??= {}); month[id] = (month[id] ?? 0) + q; }
    if (early) {
      if (o.run) early.room -= q;
      const x = early.taken.get(o) ?? { offer: o, units: 0, cost: 0, premium: 0, freight: 0 };
      x.units += q; x.cost += cost; x.premium += cost - valueOf(q, o.unit - (o.premium ?? 0)); x.freight += carried;
      early.taken.set(o, x);
    }
  };
  while (rest > 0) {
    // Companies asking within the tie band share the order by what they have.
    let group = nextBand(offers);
    if (!group.length) break;
    if (group.length > 1) group = drawPeople(group, (o) => o.run);
    const share = (among: InputOffer[]): void => {
      const total = among.reduce((x, o) => x + o.left, 0), pot = early ? Math.min(rest, early.room) : rest;
      if (total > 0) for (const o of among) take(o, Math.floor((pot * o.left) / total));
    };
    // Our own used machines go before what would have to be paid for at the same value.
    for (const o of group) if (o.own) take(o, rest);
    // A computer-run buyer gives players' offers the sale at equal value, before it shares the rest among its own kind.
    if (s.ai && group.length > 1) {
      const people = group.filter((o) => o.run && !o.run.c.ai);
      if (new Set(people.map((o) => o.run)).size > 1) share(people);
      for (const o of people) take(o, rest);
    }
    if (group.length > 1) share(group);
    for (const o of group) take(o, rest);
  }
  if (dry) { if (early) early.room = roomBefore; return got; }
  for (const [o, units] of sold) {
    offerIndex?.refresh(id, o.run!.at);
    if (o.own) continue;
    tradeLog.push({ tick: s.tick + 1, seller: keyOf(o.run!.c), buyer: keyOf(s), product: id, units, price: o.unit, quality: o.quality, market: priceOf(s, id) });
    if (!s.ai && !o.run!.c.ai) noteDeal(s, { kind: 'trade', tick: early ? s.tick : s.tick + 1, seller: keyOf(o.run!.c), buyer: keyOf(s), product: id, units, price: o.unit, ...(o.used ? { used: true as const, market: usedAsk(s, id, o.quality) } : { market: Math.round(priceOf(s, id) * stdMult(id, o.quality)) }) });
  }
  const paid = got.cost - (got.own ?? 0);
  if (paid > 0) post(s.ledger, { inventory: paid, cash: -paid }, s.cf, 'operating');
  if (!due) noteChoice(s, cashBefore);
  const lacking = Math.max(0, valueOf(Math.min(rest, missed), missedAt) - Math.max(0, budget));
  if (limited && s.creditWeek) s.creditWeek.short += lacking;
  if (bare && lacking > 0) { bare.goods.add(id); bare.cents += lacking; }
  return got;
}

/** Counts units that changed hands in the month. */
function noteTraded(s: GameState, id: ProductId, q: number): void {
  const w = worldOf(s), month = (w.monthTraded ??= { now: {}, closes: [] }).now;
  if (month) month[id] = (month[id] ?? 0) + q;
}
/** Adds what companies sold this week to others than companies, as purchases by companies are counted when they are made, and keeps the month at its end. `matched`: services sold to companies. */
function closeTraded(s: GameState, matched: Partial<Record<ProductId, number>>, tick: number): void {
  const companies = companiesOf(s);
  for (const id of ALL_PRODUCT_IDS) if (!isStore(id)) {
    let n = -(matched[id] ?? 0);
    for (const c of companies) { const fl = c.flows[id]; if (fl) n += fl.sold - (fl.direct ?? 0) + (fl.used ?? 0); }
    if (n > 0) noteTraded(s, id, n);
  }
  const t = (s.monthTraded ??= { now: {}, closes: [] });
  if (tick % K.ticksPerMonth) return;
  if (t.now) t.closes = [...t.closes, { tick, units: t.now }].slice(-2);
  t.now = {};
}

/** Books the sale of a stored good out of a company's stock: cash and revenue in, the goods out at cost. Returns the seller's week in that good. */
function sellStock(run: Run, id: ProductId, qty: number, unit: number, city?: number): Flow {
  const c = run.c, revenue = valueOf(qty, unit), slice = takeStock(c, id, qty, city).lot, fl = flowOf(c, id);
  post(c.ledger, { cash: revenue, revenue: -revenue }, c.cf, 'operating');
  if (slice.cost) post(c.ledger, { cogs: slice.cost, inventory: -slice.cost });
  fl.sold += qty; fl.revenue += revenue; fl.avgPrice = unit;
  run.revenue += revenue;
  return fl;
}

function addTo(h: Holding, add: Holding): void { if (add.qty > 0) addLot(h, add); }
/** Where a company's stock of a product sits, in milli-units per city. Stock with no record sits where the product is made. */
export function placeOf(c: GameState, id: ProductId): number[] {
  const all = (c.invAt ??= {});
  let a = all[id];
  if (!a) {
    a = all[id] = new Array(Math.max(1, c.cities?.length ?? 1)).fill(0);
    const h = c.inv[id];
    if (h && h.qty > 0) a[originsOf(c, id)[0] ?? 0] = h.qty;
  }
  return a;
}
/** Adds a lot to a company's stock in one city. */
function putStock(c: GameState, id: ProductId, lot: Holding, city: number): void {
  if (lot.qty <= 0) return;
  const a = placeOf(c, id);
  addTo(holdingOf(c, id), lot);
  a[city] = (a[city] ?? 0) + lot.qty;
}
/**
 * Takes stock for use or delivery in a city: from that city first, then from the nearest city that holds some. Returns the slice
 * at average cost and the freight owed for carrying what had to come from elsewhere. With no city, the largest pile goes first.
 */
interface Taken { lot: Holding; freight: number; id: ProductId; to?: number; /** Cents owed by the city each part came from. */ from: [number, number][] }
function takeStock(c: GameState, id: ProductId, qty: number, city?: number): Taken {
  const a = placeOf(c, id), pays = freightPartOf(c);
  const lot = takeFrom(holdingOf(c, id), qty);
  const far = (i: number): number => (city === undefined ? -a[i] : freightPerUnit(c, id, i, city));
  let left = lot.qty, freight = 0;
  const from: [number, number][] = [];
  for (const i of a.map((_, k) => k).filter((k) => a[k] > 0).sort((x, y) => far(x) - far(y) || x - y)) {
    if (left <= 0) break;
    const q = Math.min(left, a[i]);
    a[i] -= q; left -= q;
    if (city !== undefined && i !== city) { const cents = valueOf(q, freightPerUnit(c, id, i, city) * pays); freight += cents; if (cents > 0) from.push([i, cents]); }
  }
  return { lot, freight, id, to: city, from };
}
/** Takes from a holding; when it is the company's stock of a stored product, its location record moves with it. */
function takeHeld(c: GameState, id: ProductId, h: Holding, qty: number, city?: number): Holding {
  return h === c.inv[id] ? takeStock(c, id, qty, city).lot : takeFrom(h, qty);
}
/** Pays carriers for moving our own stock between cities. */
function payHaul(c: GameState, t: Taken): void {
  if (t.freight <= 0) return;
  post(c.ledger, { freight: t.freight, cash: -t.freight }, c.cf, 'operating');
  for (const [from, cents] of t.from) noteHaul(c, cents, t.id, from, t.to);
}
/** Removes `qty` from a holding at average cost and returns the removed slice. */
function takeFrom(h: Holding, qty: number): Holding {
  const q = Math.min(qty, h.qty);
  if (q <= 0) return partOf(h, 0, 0);
  const cost = q === h.qty ? h.cost : Math.round((h.cost * q) / h.qty);
  h.qty -= q;
  h.cost -= cost;
  return partOf(h, q, cost);
}

/**
 * Stock a maker keeps back from stores for its own direct customers: a little more than it sold
 * direct last week, plus a slice of a week's output, so a direct trade can start and grow.
 */
/** A company sells a good direct when it has switched that on and a building that makes it ships to homes. */
export function directOn(c: GameState, id: ProductId): boolean {
  return policyOf(c, id).direct !== false && shipsHome(c, id);
}
function directReserve(c: GameState, id: ProductId): number {
  if (!isConsumerProduct(id) || !directOn(c, id) || !makes(c, id)) return 0;
  let cap = 0;
  for (const f of c.facilities) if (f.recipe === id && f.buildTicksLeft === 0 && !f.paused) cap += capacityOf(f, c.tick);
  return Math.floor((c.lastLocal?.[`d:${id}`] ?? 0) * K.customGrowth + cap * K.customStart);
}
function makes(c: GameState, id: ProductId): boolean {
  return c.facilities.some((f) => f.recipe === id);
}
/** The going shelf price of a household good at standard quality: what sellers really charged lately, kept near the usual markup on wholesale. */
export function shelfGoing(s: GameState, id: ProductId): number {
  const ref = priceOf(s, id) * (1 + K.retailMarkupRef);
  return Math.min(ref * K.shelfBandHigh, Math.max(ref * K.shelfBandLow, s.shelf?.[id] ?? ref));
}
function stdMult(id: ProductId, quality: number): number {
  return RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, quality);
}
function askOffsetOf(s: GameState, id: ProductId): number {
  const p = policyOf(s, id);
  if (p.askPrice === undefined) return p.askOffset;
  return p.askPrice / Math.max(1, priceOf(s, id) * makerPremium(s, id) * stdMult(id, s.inv[id]?.quality ?? K.aiQualityCap)) - 1;
}
/** Books a sale's revenue restated at standard quality, which is what the market price is averaged from. */
function noteSale(fl: Flow, id: ProductId, revenue: number, quality: number): void {
  fl.norm = (fl.norm ?? 0) + revenue / stdMult(id, quality);
}
/**
 * True when the outside book still buys this: nobody in the realm makes it, or nobody in the realm
 * uses it (until building work consumes materials, construction goods have no customer here).
 */
export function outsideBuys(s: GameState, id: ProductId): boolean {
  if (!s.realmMakers?.[id]) return true;
  return !isConsumerProduct(id) && !((s.realmNeeds?.[id] ?? 0) > 0);
}
/** Milli-units the exchange will still take from the player this tick at the posted ask. */
function reach(s: GameState, id: ProductId, depth: number): number {
  const o = askOffsetOf(s, id);
  // The outside book can bring the same good in itself, so it pays nobody more than the import would cost it. Without this
  // a small maker could ask half as much again and still sell everything it made.
  // Computer-run companies ask what their costs come to and never test this, so it binds players alone.
  if (!s.ai && o > K.importMarkup / (soldAgainstImports(s, id) ? 1 + K.importParityPremium : 1) - 1) return 0;
  // A good that computer-run companies already make for the government has a going price: the outside book pays a player that and no more.
  if (!s.ai && o > K.priceTieBand && GOVERNMENT_SUPPLIED.has(id) && s.realmMakers?.[id]) return 0;
  const want = depth * K.baseSellShare * Math.pow(Math.max(0.05, 1 + o), -K.askElasticity);
  return Math.floor(Math.min(want, depth * K.maxTradeShare));
}
/** Milli-units one city's households will still take from the player this tick (products that cannot be shipped). */
export function sellableIn(s: GameState, id: ProductId, city: number): number {
  const c = economyOf(s)[city];
  if (!c) return 0;
  return Math.max(0, reach(s, id, c.demand[id] ?? 0) - (c.sold[id] ?? 0));
}
export function sellable(s: GameState, id: ProductId): number {
  if (sellsLocally(id)) {
    // Only the cities where we run this business count.
    const cities = new Set(s.facilities.filter((f) => f.recipe === id && f.buildTicksLeft === 0 && !f.paused && !f.retool).map((f) => f.city ?? 0));
    let total = 0;
    for (const c of cities) total += sellableIn(s, id, c);
    return total;
  }
  if (isConsumerProduct(id)) {
    // Goods ship to every city's households.
    let total = 0;
    for (let c = 0; c < economyOf(s).length; c++) total += sellableIn(s, id, c);
    return total;
  }
  if (!outsideBuys(s, id)) return 0;
  return Math.max(0, reach(s, id, sellDepth(s, id)) - flowOf(s, id).sold);
}
/** Clearing price per unit: surplus split below market, the posted ask above it. */
export function sellUnitPrice(s: GameState, id: ProductId, quality: number): number {
  const fixed = policyOf(s, id).askPrice;
  if (fixed !== undefined) return Math.max(1, Math.round(fixed));
  return askPriceAt(s, id, quality, askOffsetOf(s, id));
}
/** What a company charges in one city for something sold only where it is made: its ask setting on that city's going price. */
export function sellUnitPriceIn(s: GameState, id: ProductId, quality: number, city: number): number {
  const p = policyOf(s, id);
  const own = p.cityOffset?.[city];
  const fixed = own !== undefined ? undefined : p.cityAsk?.[city] ?? p.askPrice;
  if (fixed !== undefined) return Math.max(1, Math.round(fixed));
  const qm = RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, quality);
  const offset = own ?? askOffsetOf(s, id);
  return Math.max(1, Math.round(priceIn(s, id, city) * qm * (offset <= 0 ? 1 + offset / 2 : 1 + offset)));
}
/** The unit price an ask setting gives for a quality at today's market price. */
export function askPriceAt(s: GameState, id: ProductId, quality: number, offset: number): number {
  const qm = RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, quality);
  return Math.max(1, Math.round(priceOf(s, id) * makerPremium(s, id) * qm * (offset <= 0 ? 1 + offset / 2 : 1 + offset)));
}

/** What our stores charge households for a good: a fixed shelf price, or a markup on what it cost us. */
/** An online store adds what delivery costs it; pass the store format and its city to include that. */
export function shelfUnitPrice(c: GameState, id: ProductId, store?: ProductId, city = 0): number {
  if (store && shipsEverywhere(store)) { const [fee, hours] = parcelCostPerUnit(c, id, city); return shelfUnitPrice(c, id) + Math.round(fee + hours); }
  const p = policyOf(c, id);
  if (p.shelfPrice !== undefined) return Math.max(1, Math.round(p.shelfPrice));
  const h = c.inv[id];
  if (p.shelfAdd !== undefined && h && h.qty > 0) return Math.max(1, Math.round((h.cost * 1000) / h.qty + p.shelfAdd));
  // With nothing set, a store charges the going price for the quality, and never less than the goods cost it.
  if (p.shelfMarkup === undefined) return Math.max(1, Math.round(Math.max(shelfGoing(c, id) * stdMult(id, h?.quality ?? K.marketQuality), h && h.qty > 0 ? (h.cost * 1000) / h.qty : 0)));
  // A good we make ourselves is costed at our own wholesale price, so the store and the factory are judged apart.
  const basis = c.facilities.some((f) => f.recipe === id) ? sellUnitPrice(c, id, h?.quality ?? K.marketQuality)
    : h && h.qty > 0 ? (h.cost * 1000) / h.qty : priceOf(c, id);
  return Math.max(1, Math.round(basis * (1 + p.shelfMarkup)));
}
/** What a good of a quality is worth to households at its going price, in cents. */
export const shelfWorth = (c: GameState, id: ProductId, quality: number): number => shelfGoing(c, id) * stdMult(id, quality);
/**
 * What a store asks for a good it clears: a fixed share of what it really got for it on average in its last weeks with sales off the shelf, or of what
 * the good is worth if it has sold none. Never above what it is worth. The price on the shelf has no part in it.
 */
export function clearanceUnitPrice(c: GameState, f: Facility, id: ProductId, quality: number): number {
  const worth = shelfWorth(c, id, quality);
  return Math.max(1, Math.floor(Math.min(worth, K.prestige.clearance * (lastSoldAt(f, id) ?? worth))));
}
/** What a maker charges a household that buys direct. Computer-run makers charge wholesale plus what selling direct costs them. */
export function directUnitPrice(c: GameState, id: ProductId, quality: number, city = 0): number {
  const ask = sellUnitPrice(c, id, quality);
  if (c.ai) { const [fee, hours] = parcelCostPerUnit(c, id, city); return Math.max(1, Math.round((ask + fee + hours) / (1 - K.directHandlingShare))); }
  return Math.max(1, Math.round(ask * (1 + (policyOf(c, id).directMarkup ?? K.directMarkupDefault))));
}
function sell(s: GameState, id: ProductId, h: Holding, qty: number, city?: number): number {
  const q = Math.min(qty, h.qty, city === undefined ? sellable(s, id) : sellableIn(s, id, city));
  if (q <= 0) return 0;
  if (city !== undefined) { const c = economyOf(s)[city]; c.sold[id] = (c.sold[id] ?? 0) + q; }
  const unit = sellUnitPrice(s, id, h.quality);
  const revenue = valueOf(q, unit);
  const slice = takeHeld(s, id, h, q);
  post(s.ledger, { cash: revenue, revenue: -revenue }, s.cf, 'operating');
  if (slice.cost) post(s.ledger, { cogs: slice.cost, inventory: -slice.cost });
  const fl = flowOf(s, id);
  fl.sold += q;
  fl.revenue += revenue;
  fl.avgPrice = unit;
  noteSale(fl, id, revenue, slice.quality);
  return revenue;
}
/** Charges freight for moving `qty` milli-units at `perUnit` cents each. With a route given, the money goes to the carriers on it. */
function payFreight(s: GameState, qty: number, perUnit: number): void {
  const cost = valueOf(qty, perUnit);
  if (cost > 0) post(s.ledger, { freight: cost, cash: -cost }, s.cf, 'operating');
}
/** Full-rate weekly input need by product across running facilities, in milli-units. */
/** Cents per unit to send a product to homes as parcels: [carrier handling, the seller's own pick-and-pack wages]. */
export function parcelCostPerUnit(s: GameState, id: ProductId, city: number): [number, number] {
  const vol = unitVolumeM3(id);
  const wage = s.econ?.[city]?.wage[0] ?? K.weeklyWage[1];
  return [vol * K.parcelFeePerM3Cents, (vol * K.parcelHoursPerM3 * wage) / K.hoursPerEmployeeWeek];
}
/** Goods sold straight to households go out as parcels, which costs handling and extra hours. */
function shipToHome(s: GameState, id: ProductId, qty: number, city: number): void {
  const [fee, hours] = parcelCostPerUnit(s, id, city);
  payFreight(s, qty, fee);
  const wages = Math.round((qty * hours) / 1000);
  if (wages > 0) post(s.ledger, { wages, cash: -wages }, s.cf, 'operating');
}
export function weeklyNeeds(s: GameState, tick: number): Map<ProductId, number> {
  const needs = new Map<ProductId, number>();
  for (const f of s.facilities) {
    const cap = capacityOf(f, tick);
    if (cap <= 0 || (isLab(f.recipe) && !f.researching)) continue;
    for (const i of inputsOf(f)) {
      if (!usesInput(f, i)) continue;
      needs.set(i.productId, (needs.get(i.productId) ?? 0) + Math.ceil(cap * i.qty));
    }
  }
  return needs;
}
/**
 * What a company uses of each product in a week, for what the realm as a whole needs: what its recipes take, and the chemicals its farms spread to hold
 * their soil (`tendSoil`), which are in no recipe's required inputs. They are bought as they are spread, so nobody stocks up for them.
 */
export function weeklyUse(s: GameState, tick: number): Map<ProductId, number> {
  const use = weeklyNeeds(s, tick);
  let soil = 0;
  for (const f of s.facilities) if (isCrop(f.recipe)) soil += soilChemicals(s, f, capacityOf(f, tick) > 0 ? soilWearOf(s) : 0);
  if (soil > 0) use.set(CHEMICALS, (use.get(CHEMICALS) ?? 0) + soil);
  return use;
}
/** The chemicals a farm will spread this week, in milli-units, when the week's work wears its soil by `wear` times the ordinary. */
function soilChemicals(s: GameState, f: Facility, wear: number): number {
  const need = Math.round(soilWanted(s, f, soilWearPerWeek(f.recipe, f.site) * wear) * chemPerSoilPoint(f));
  return f.chemCap === undefined ? need : Math.min(need, chemicalsFor(f.chemCap, priceOf(s, CHEMICALS)));
}
/** The chemicals a farm's weekly cap pays for at a price, with the labor to spread them. */
const chemicalsFor = (cap: number, unit: number): number => Math.floor((cap * 1000) / Math.max(1, unit * (1 + K.soilRestoreLaborShare)));
/**
 * What a company plans to use of each product in the week. For a computer-run company that is less than `weeklyNeeds` of a service sold to companies: see
 * `ownWork`. What it planned on top would be work for nobody, on offer beside everybody else's.
 */
function plannedNeeds(s: GameState, tick: number): Map<ProductId, number> {
  const needs = weeklyNeeds(s, tick);
  if (!s.ai) return needs;
  for (const id of needs.keys()) if (!RECIPES[id].storable && !isConsumerProduct(id)) needs.set(id, ownWork(s, id, tick));
  return needs;
}
function ownOutput(s: GameState, tick: number): Map<ProductId, number> {
  const out = new Map<ProductId, number>();
  for (const f of s.facilities) out.set(f.recipe, (out.get(f.recipe) ?? 0) + capacityOf(f, tick));
  return out;
}

const AI_PACE = { growth: K.aiCustomGrowth, start: K.aiCustomStart }, PACE = { growth: K.customGrowth, start: K.customStart };
/** How fast a service gains customers this week. A marketing chief hurries it only while it is gaining them: after that it would be more work for nobody. */
const paceOf = (s: GameState, id: ProductId, city: number): { growth: number; start: number } => (fasterCustom(s) > 0 && gainsCustom(s, id, city) ? customPace(s) : PACE);
/**
 * How much of a local service a company's sites in one city may make this week: a little more than
 * they sold last week, plus a slice of their capacity. A new shop starts small and builds custom.
 */
function customAllowance(s: GameState, id: ProductId, city: number, tick: number): number {
  let cap = 0;
  for (const f of s.facilities) if (f.recipe === id && (f.city ?? 0) === city) cap += capacityOf(f, tick);
  const { growth, start } = s.ai && !isStore(id) ? AI_PACE : paceOf(s, id, city);
  return Math.floor((s.lastLocal?.[`${city}:${id}`] ?? 0) * growth + cap * start);
}

/**
 * The research quality that goes into `made` milli-units of fresh work, and the royalties paid for it. The maker takes the best offers it accepts, one
 * after the other, until all of it is covered, the offers are used up or its money is; the rest is made with its own research. Each royalty is paid at
 * once, out of the same money as any purchase by choice: cash, and the credit line as far as the player allows. It is a cost of goods in the week the
 * work is done and revenue of the company whose research it is. Between ticks nothing is paid, and the last week is the guide (`researchLately`).
 */
function licensed(s: GameState, id: ProductId, made: number, tick: number): { research: number; paid: number } {
  if (!licences) return { research: researchLately(s, id).research, paid: 0 };
  const own = researchQuality(s, id), offers = made > 0 ? licencesFor(s, id, licences.open.get(id) ?? []) : [], used: LicenceUse[] = [];
  if (!offers.length) return { research: own, paid: 0 };
  const cashBefore = s.ledger.cash, limited = atLimit(s);
  let rest = made, paid = 0, short = 0;
  for (const o of offers) {
    const want = Math.min(rest, coveredUnits(o)), budget = spendable(s);
    let units = want;
    if (valueOf(units, o.royalty) > budget) { units = Math.max(0, Math.floor((budget * 1000) / o.royalty)); while (units > 0 && valueOf(units, o.royalty) > budget) units--; }
    short ||= want > units ? valueOf(want - units, o.royalty) : 0;
    if (units <= 0) continue;
    const cents = valueOf(units, o.royalty), cover = coverTaken(id, units), week = o.c.royalties![id]!;
    if (cents > 0) {
      post(s.ledger, { cogs: cents, cash: -cents }, s.cf, 'operating');
      post(o.c.ledger, { cash: cents, revenue: -cents }, o.c.cf, 'operating');
      licences.runs.find((r) => r.c === o.c)!.revenue += cents;
      // Each lab behind the offer is credited with its part, so that its results show what it brings in.
      const all = o.labs.reduce((a, x) => a + x.part, 0);
      let left = cents;
      o.labs.forEach((x, i) => { const n = i === o.labs.length - 1 ? left : Math.round((cents * x.part) / all); left -= n; sitePnlOf(x.f).output += n; });
    }
    o.left -= cover; rest -= units; paid += cents;
    week.units += units; week.income += cents;
    week.week!.used += cover; week.week!.units += units; week.week!.income += cents;
    used.push({ from: o.c.id, units, quality: o.quality, royalty: o.royalty, paid: cents });
    noteDeal(s, { kind: 'royalty', tick, seller: keyOf(o.c), buyer: keyOf(s), product: id, units, price: o.royalty, market: RECIPES[id].referenceUnitPriceCents, quality: o.quality });
    if (rest <= 0) break;
  }
  noteChoice(s, cashBefore);
  if (short > 0) {
    if (limited && s.creditWeek) s.creditWeek.short += short;
    s.exceptions.push({ level: 'warn', role: 'CTO', product: id, amount: short, text: `Licenses on ${RECIPES[id].name} cut · not enough money`, note: 'A license covers only the units whose royalty is paid. The rest was made with our own research.' });
  }
  return { research: noteLicences(s, id, tick, made, own, used), paid };
}

/** What the buildings that work after this one this week cannot do without, in milli-units of a good: a premium input is never taken from under another line. */
function keptForOthers(s: GameState, f: Facility, good: ProductId, tick: number): number {
  const order = inWorkOrder(s);
  let n = 0;
  for (const x of order.slice(order.indexOf(f) + 1)) for (const i of inputsOf(x)) if (i.productId === good && !i.optional) n += Math.ceil(Math.max(0, capacityOf(x, tick)) * i.qty);
  return n;
}
/**
 * Uses a building's premium inputs on a batch whose other parts come to `quality`, as far as stock goes: the buying limits have decided what is in it. What they
 * cost goes into the batch, and the points they add to it come back. Too little of them stops nothing, it leaves part of the batch plain.
 */
function usePremium(s: GameState, f: Facility, out: Holding, quality: number, tick: number): number {
  const site = sitePnlOf(f), parts: { cover: number; points: number }[] = [];
  let cost = 0;
  for (const i of inputsOf(f)) {
    if (i.premium === undefined) continue;
    const need = Math.max(1, Math.round(out.qty * i.qty)), t = takeStock(s, i.productId, Math.min(need, Math.max(0, holdingOf(s, i.productId).qty - keptForOthers(s, f, i.productId, tick))), f.city ?? 0);
    if (t.freight > 0) { payHaul(s, t); site.materials += t.freight; }
    out.cost += t.lot.cost; cost += t.lot.cost + t.freight;
    site.materials += valueOf(t.lot.qty, priceOf(s, i.productId));
    parts.push({ cover: t.lot.qty / need, points: premiumPoints(i.premium, t.lot.quality) });
  }
  const lift = premiumLift(quality, parts);
  if (!s.ai) f.premium = { lift, cost, cover: parts.reduce((a, p) => a + p.cover, 0) / Math.max(1, parts.length) };
  return lift;
}

/** What each city's sites made this tick of products that sell only locally, after own use. */
type LocalMade = Map<string, number>;

function runFacility(s: GameState, f: Facility, t: TunedRecipe, tick: number, pool: Pool, needs: Map<ProductId, number>, needLeft: Map<ProductId, number>, local: LocalMade, par: Map<ProductId, number>, studied?: LabWork, shelves?: Map<number, number>): Holding | undefined {
  const def = t.def;
  const T = tunedRecipes();
  const cap = capacityOf(f, tick);
  f.lastUtil = 0;
  if (f.workedOn !== undefined) delete f.workedOn;
  if (f.premium) delete f.premium;
  f.lastNote = f.buildTicksLeft > 0 ? `Under construction, ${f.buildTicksLeft} wk left` : f.retool ? retoolNote(f.retool.left) : f.paused ? 'Paused' : '';
  if (cap <= 0) return;
  if (isStore(f.recipe)) {
    // A store opens all the shelf space its building, crew and supplies allow. What it uses is settled after the week's sales.
    let open = cap;
    for (const i of inputsOf(f)) {
      if (i.optional || !RECIPES[i.productId].storable) continue;
      const lim = Math.floor(holdingOf(s, i.productId).qty / i.qty);
      if (lim < open) { open = Math.max(0, lim); f.lastNote = `Short of ${RECIPES[i.productId].name}`; }
    }
    const key = `${f.city ?? 0}:${f.recipe}`;
    local.set(key, (local.get(key) ?? 0) + open);
    shelves?.set(f.id, open);
    return;
  }
  // A lab works for its own company alone: nobody has to buy what it does, and all of it is this week's.
  const lab = isLab(f.recipe);
  if (lab && (s.ai || !f.researching)) { f.lastNote = 'Nothing to research'; return; }
  let limit = cap;
  let note = '';
  if (lab) { /* its crew, machines and inputs are its only limits */ }
  else if (!def.storable) {
    const made = pool.get(f.recipe)?.qty ?? 0;
    const demand = sellsLocally(f.recipe)
      ? Math.max(0, Math.max(0, (needLeft.get(f.recipe) ?? 0) - (serviceYield?.get(f.recipe) ?? 0)) + customAllowance(s, f.recipe, f.city ?? 0, tick) - (local.get(`${f.city ?? 0}:${f.recipe}`) ?? 0))
      : Math.max(0, Math.max(0, (needs.get(f.recipe) ?? 0) - (serviceYield?.get(f.recipe) ?? 0)) + sellable(s, f.recipe) + exchangeAllowance(s, f.recipe, tick) + (f.recipe === FREIGHT ? s.haulPlan ?? 0 : 0) - made);
    if (demand < limit) { limit = demand; note = 'Limited by demand at your price'; }
  } else if (policyOf(s, f.recipe).sell) {
    // Stop adding to a pile that is not selling.
    let total = 0;
    for (const x of s.facilities) if (x.recipe === f.recipe && x.buildTicksLeft === 0 && !x.paused) total += capacityOf(x, tick);
    const unsold = (s.inv[f.recipe]?.qty ?? 0) - (par.get(f.recipe) ?? 0);
    const weeks = policyOf(s, f.recipe).stockWeeks ?? K.finishedStockWeeks;
    // A farm sows for sales a growth time away, so it also counts what is already in the ground.
    const room = isCrop(f.recipe) ? cropRoom(s, f, cap, total, unsold, weeks, tick) : Math.max(0, Math.floor(((weeks * total - unsold) * cap) / Math.max(1, total)));
    if (room < limit) { limit = room; note = 'Limited by unsold stock'; }
  }
  // Work a service prepared but did not sell last week is delivered first and needs no new inputs.
  const wip = def.storable ? undefined : s.wip?.[f.recipe];
  const ready = wip ? Math.min(Math.max(0, Math.floor(limit)), wip.qty) : 0;
  for (const i of inputsOf(f)) {
    if (i.optional) continue;
    const storable = RECIPES[i.productId].storable;
    let avail = storable ? holdingOf(s, i.productId).qty : pool.get(i.productId)?.qty ?? 0;
    if (!storable) {
      const lim = buyLimitOf(s, f.recipe, i.productId);
      for (const o of outsideOffers(s, i.productId)) if (offerPasses(i.productId, o, lim)) avail = Math.min(Number.MAX_SAFE_INTEGER, avail + o.left);
    }
    const lim = Math.floor(avail / i.qty) + ready;
    if (lim < limit) { limit = lim; note = `Short of ${RECIPES[i.productId].name}`; }
  }
  const runs = Math.max(0, Math.floor(limit));
  const carried = wip && ready > 0 ? takeFrom(wip, Math.min(ready, runs)) : null;
  const fresh = runs - (carried?.qty ?? 0);
  f.lastUtil = runs / cap;
  f.lastNote = note;
  if (runs <= 0) return;

  const out: Holding = { qty: runs, cost: 0, quality: 0 };
  const site = sitePnlOf(f);
  let qCost = 0;
  let qSum = 0;
  if (fresh > 0) for (const i of inputsOf(f)) {
    if (i.optional) continue;
    const need = Math.max(1, Math.round(fresh * i.qty));
    let used: Holding;
    if (RECIPES[i.productId].storable) {
      const t = takeStock(s, i.productId, need, f.city ?? 0);
      used = t.lot;
      // Stock held in another of our cities has to be carried here.
      if (t.freight > 0) { payHaul(s, t); site.materials += t.freight; }
    } else {
      const p = pool.get(i.productId);
      // The share left to better-value makers is bought first; the rest comes from our own output.
      const y = serviceYield?.get(i.productId) ?? 0;
      const pre = y > 0 ? Math.floor(need * Math.min(1, y / Math.max(1, needs.get(i.productId) ?? need))) : 0;
      const carry = { skipped: 0, freight: 0 };
      used = pre > 0 ? buy(s, i.productId, pre, buyLimitOf(s, f.recipe, i.productId), carry, f.city ?? 0, true) : { qty: 0, cost: 0, quality: K.marketQuality };
      if (p && used.qty < need) addTo(used, takeFrom(p, need - used.qty));
      if (used.qty < need) addTo(used, buy(s, i.productId, need - used.qty, buyLimitOf(s, f.recipe, i.productId), carry, f.city ?? 0, true));
      site.materials += carry.freight;
    }
    out.cost += used.cost;
    site.materials += valueOf(used.qty, priceOf(s, i.productId));
    if (RECIPES[i.productId].qualityModel !== 'QUALITYLESS_CAPACITY') {
      const weight = valueOf(used.qty, RECIPES[i.productId].referenceUnitPriceCents);
      qCost += weight;
      qSum += weight * used.quality;
    }
  }
  // Output from a power plant's peaker reserve burns more fuel than its ordinary output.
  const boost = peakerUnits(f, fresh, cap);
  if (boost > 0) for (const i of t.inputs) {
    if (i.optional || !RECIPES[i.productId].storable) continue;
    const t = takeStock(s, i.productId, Math.round(boost * i.qty * (K.peakerFuelMult - 1)), f.city ?? 0);
    if (t.freight > 0) { payHaul(s, t); site.materials += t.freight; }
    out.cost += t.lot.cost;
    site.materials += valueOf(t.lot.qty, priceOf(s, i.productId));
  }
  if (lab) {
    // What it used is a cost of the week. What it found out is counted once every company has run its week (`researchWeek`).
    if (out.cost > 0) post(s.ledger, { cogs: out.cost, inventory: -out.cost });
    spentOnResearch(s, f.researching!, out.cost);
    const work = studied?.get(f.researching!) ?? new Map<ProductId, number>();
    studied?.set(f.researching!, work.set(f.recipe, (work.get(f.recipe) ?? 0) + runs));
    wearMachines(f, f.lastUtil, machineWearOf(s));
    return;
  }
  const w = qualityWeightsOf(f.recipe);
  let chem = 0;
  if (w.agChem && f.useOptional) {
    for (const i of inputsOf(f)) {
      if (!i.optional) continue;
      const need = Math.max(1, Math.round(runs * i.qty));
      const t = takeStock(s, i.productId, need, f.city ?? 0);
      const used = t.lot;
      if (t.freight > 0) { payHaul(s, t); site.materials += t.freight; }
      out.cost += used.cost;
      site.materials += valueOf(used.qty, priceOf(s, i.productId));
      chem = Math.max(chem, (used.qty / need) * (0.5 + used.quality / 200));
    }
  }
  const inputAttr = qCost > 0 ? qSum / qCost / 100 : 0.5;
  const siteW = (w.deposit ?? 0) + (w.fertility ?? 0) + (w.nodeFit ?? 0) + (w.capitalOrAlignment ?? 0);
  // Work carried over from last week has its research in it, and any royalty on it is paid.
  const { research, paid } = licensed(s, f.recipe, fresh, tick);
  site.materials += paid;
  const plain = 100 * ((w.input ?? 0) * inputAttr + (w.machinery ?? 0) * K.machineQualityFixed
    + (w.labor ?? 0) * laborSkill(s, f.recipe, f.stance) + siteW * siteGrade(f) + (w.agChem ?? 0) * chem);
  out.quality = withResearch(s, f.recipe, plain, research);
  if (f.useOptional && takesPremium(f.recipe)) {
    // The lift is counted before research, which then is its own part of the whole.
    const made = withResearch(s, f.recipe, plain + usePremium(s, f, out, plain, tick), research);
    const week = f.premium as Facility['premium'];
    if (week) week.lift = made - out.quality;
    out.quality = made;
  }
  setGrade(out, out.quality, agingResearch(s, f.recipe, research));
  if (carried) {
    out.cost += carried.cost;
    const both = blendOf([{ ...out, qty: fresh }, carried]);
    setGrade(out, both.quality, both.rp);
  }
  if (f.features && featureLive(f, 'specialMenu')) out.quality = Math.min(100, out.quality + FEATURE_RULES.menuQuality);
  if (s.ai) out.quality = Math.max(0, out.quality - rivalQualityGap(f.recipe));
  f.lastQuality = out.quality;
  // A crop goes into the ground and reaches stock as a harvest once it has grown; everything else is made this week.
  const done = isCrop(f.recipe) ? growCrop(f, out, f.lastUtil) : out;
  const made = done === out ? fresh : done?.qty ?? 0;
  countDug(s, f.recipe, deplete(f, runs));
  if (done) {
    site.output += valueOf(made, Math.round(priceOf(s, f.recipe) * qualityMult(f.recipe, done.quality)));
    flowOf(s, f.recipe).produced += made;
    if (done !== out && !s.ai)
      s.exceptions.push({ level: 'info', role: 'COO', facilityId: f.id, product: f.recipe, text: `${RECIPES[f.recipe].facilityName} brought in its harvest · ${Math.round(made / 1000).toLocaleString()} ${def.unitLabel}`,
        note: 'The crop is in stock and on sale. The fields are sown again next week.' });
  }
  if (sellsLocally(f.recipe)) {
    const own = Math.min(runs, needLeft.get(f.recipe) ?? 0);
    needLeft.set(f.recipe, (needLeft.get(f.recipe) ?? 0) - own);
    const key = `${f.city ?? 0}:${f.recipe}`;
    local.set(key, (local.get(key) ?? 0) + runs - own);
  }
  if (def.storable) { if (done) putStock(s, f.recipe, done, f.city ?? 0); }
  else {
    const p = pool.get(f.recipe) ?? { qty: 0, cost: 0, quality: out.quality };
    addTo(p, out);
    pool.set(f.recipe, p);
  }
  wearMachines(f, f.lastUtil, machineWearOf(s));
  void T;
  return out;
}

/** A building's own limits for machines and parts. */
export function machineLimits(f: Facility): BuyLimit {
  return { maxPrice: f.machineMaxPrice, minQ: f.machineMinQ };
}
/** Buys machines or parts for a building from real offers, delivered to its city. Cash leaves; the caller books what they become. `used`: machines players have put on the market will do too. Parts are counted in units whatever their quality, so they never come from there. */
export function buyEquipment(s: GameState, f: Facility, milli: number, used = false): Bought {
  return buy(s, RECIPES[f.recipe].maintenanceOemId, milli, machineLimits(f), undefined, f.city ?? 0, false, false, used ? f : undefined);
}
/** What one more machine would cost this building today from the offers within its limits, or null when none can supply it. Without `used`, a new one: what an old machine is traded in for. */
export function machineQuote(s: GameState, f: Facility, used = true): { cost: number; quality: number } | null {
  const oem = RECIPES[f.recipe].maintenanceOemId;
  let left = Math.max(1, Math.round(unitsPerMachine(f.recipe, f.level) * 1000)), cost = 0, q = 0;
  const want = left;
  for (const o of inputOffers(s, oem, f.city ?? 0, used ? f : undefined)) {
    if (left <= 0) break;
    if (!offerPasses(oem, o, machineLimits(f))) continue;
    const n = Math.min(left, o.left);
    cost += valueOf(n, (o.own ? 0 : o.unit) + o.freight); q += n * o.quality; left -= n; // our own cost the freight alone
  }
  return left > 0 ? null : { cost, quality: q / want };
}
const quoteMemo = new WeakMap<GameState, { tick: number; low: Map<string, InputOffer | null> }>();
/**
 * The offer a new, empty building would buy its machines from first, delivered to a city, and what a normal set costs there.
 * It was the cheapest offer, but that is a worn-out machine no building buys by default, so the estimate ran at a quarter of
 * the real machine cost and half the real depreciation.
 */
export function equipmentQuote(s: GameState, recipe: ProductId, level: number, city: number): { cost: number; quality: number } | null {
  const oem = RECIPES[recipe].maintenanceOemId;
  // Offers only change at a week's close, so it is looked up once a week per product and city.
  let memo = quoteMemo.get(s);
  if (!memo || memo.tick !== s.tick) quoteMemo.set(s, memo = { tick: s.tick, low: new Map() });
  const key = `${oem}:${city}`;
  let low = memo.low.get(key);
  if (low === undefined) {
    low = null;
    // Offers come best value for the quality first, which is the order a building with no limits set buys them in. Used machines are left out:
    // a few that stand on the market today say nothing of a whole set, and a player could set their own retooling charge with them.
    low = inputOffers(s, oem, city).find((o) => o.left > 0) ?? null;
    memo.low.set(key, low);
  }
  if (!low) return null;
  return { cost: valueOf(Math.round(normalMachines(recipe, level) * unitsPerMachine(recipe, level) * 1000), low.unit + low.freight), quality: low.quality };
}
setEquipQuote(equipmentQuote);
const marginMemo = new WeakMap<GameState, { tick: number; kept: Map<string, number | null> }>();
/**
 * What a store at the usual markup can expect to keep on a unit of one good, in cents. This judges a building that stands for years, so a week
 * in which the realm's makers have nothing left does not count: the good is then priced as bought from one of them, at the quality they
 * make, carried as far as an import. Null when nobody offers the good and nobody makes it. `store`: the format whose own supply limits hold.
 */
export function goodMarginQuote(s: GameState, g: ProductId, city: number, store?: ProductId): number | null {
  const q = goodQuote(s, g, city, store && buyLimitOf(s, store, g));
  return q && q.unit - q.cost;
}
/** The quality of what the computer-run makers of a good hold, those a buyer's least quality rules out left aside. Their skill rises over the first year, so it is never taken for less than they are built to make. */
function makersQuality(s: GameState, g: ProductId, least = 0): number {
  let q = 0, n = 0;
  for (const c of computersOf(worldOf(s))) { const h = c.inv[g]; if (h && h.qty > 0 && h.quality >= least && makes(c, g)) { q += h.quality * h.qty; n += h.qty; } }
  return Math.max(makerQuality(s, g), n > 0 ? q / n : 0);
}
const supplyMemo = new WeakMap<GameState, { tick: number; of: Map<string, BandQuote | null> }>();
/** What a building that stands for years can expect to buy a good or an input at within its limits: today's offers as `buy` shares an order among them, or the realm's own makers in a week in which they have none left. */
function supplyQuote(s: GameState, id: ProductId, city: number, lim: BuyLimit = {}): BandQuote | null {
  // Offers only change at a week's close, and a build list asks for the same goods over and over.
  let memo = supplyMemo.get(s);
  if (!memo || memo.tick !== s.tick) supplyMemo.set(s, memo = { tick: s.tick, of: new Map() });
  const key = [id, city, limitKey(lim), s.policy[id]?.allowImport].join(':');
  let out = memo.of.get(key);
  if (out !== undefined) return out;
  // Services come from the exchange, and what is left there of last week says nothing of the weeks to come.
  const exchange: BandQuote = { kind: 'exchange', unit: buyUnitPrice(s, id), freight: 0, quality: exchangeQuality(s, id) };
  out = !RECIPES[id].storable && offerPasses(id, exchange, lim) ? exchange : bandQuote(s, id, city, lim);
  // Before a realm's first week the exchange still offers everything, which ends where the realm has makers.
  if ((!out || out.kind === 'import' || (out.kind === 'exchange' && !s.realmMakers)) && RECIPES[id].storable && madeByComputers(s, id)) {
    const quality = makersQuality(s, id, lim.minQ), made: BandQuote = { kind: 'company', unit: priceOf(s, id) * stdMult(id, quality), freight: freightForKm(id, K.importFreightKm, s) * freightPartOf(s), quality, awaited: true };
    if (offerPasses(id, made, lim)) out = made;
  }
  memo.of.set(key, out);
  return out;
}
const limitKey = (lim: BuyLimit): string => [lim.minQ, lim.maxPrice, lim.maxValue].join('/');
setSupplyQuote((s, recipe, input, city) => {
  const q = supplyQuote(s, input, city, buyLimitOf(s, recipe, input));
  // A factory belongs near its makers, also in a week in which they have sold out.
  return q?.awaited ? { ...q, freight: inputFreight(s, input, city) * freightPartOf(s) } : q;
});
/** The same good's shelf price, what it costs delivered and its quality. */
function goodQuote(s: GameState, g: ProductId, city: number, lim?: BuyLimit): { unit: number; cost: number; quality: number } | null {
  const o = supplyQuote(s, g, city, lim);
  if (!o) return null;
  const cost = o.unit + o.freight;
  // A store never asks less than the goods cost it (`shelfUnitPrice`), so the worst a good does is sell slowly and add nothing.
  return { unit: Math.max(shelfGoing(s, g) * stdMult(g, o.quality), cost), cost, quality: o.quality };
}
/**
 * What a store with nothing set keeps on a unit of shelf space sold in a city, with its goods counted alike. Null when a good can be had
 * from nobody. It serves a realm's first weeks; after those `storeOutlook` says it, with each good at the share shoppers give it.
 */
export function storeMarginQuote(s: GameState, store: ProductId, city: number): number | null {
  let memo = marginMemo.get(s);
  if (!memo || memo.tick !== s.tick) marginMemo.set(s, memo = { tick: s.tick, kept: new Map() });
  const key = [store, city, ...merchOf(store).map((g) => limitKey(buyLimitOf(s, store, g)))].join(':');
  let kept = memo.kept.get(key);
  if (kept === undefined) {
    const goods = merchOf(store);
    let sum = 0;
    kept = goods.length ? 0 : null;
    for (const g of goods) {
      const margin = goodMarginQuote(s, g, city, store);
      if (margin === null) { kept = null; break; }
      sum += margin / shelfRef(g);
    }
    if (kept !== null) kept = (sum / goods.length) * storeThroughput(store);
    memo.kept.set(key, kept);
  }
  return kept;
}
setStoreMargin(storeMarginQuote);
const outlookMemo = new WeakMap<GameState, { tick: number; kept: Map<string, StoreOutlook> }>();
/** The share of a store's shelf space that sells, and what the store keeps on a unit of the space that does, in cents. */
export interface StoreOutlook { sold: number; kept: number }
/**
 * What a store of ours at the usual markup can expect to sell in a city once things have settled, its supply limits kept. It goes through a week's shopping by the
 * rule of `clearGoods` (`shopAround`), with today's households, prices and stores and this one among them: `open` thousandths of shelf
 * space, in a place as busy as `traffic`, a store as good as `quality`. So each good gets the part of the shelf its shoppers give it, and
 * where a city has stores enough, part of the shelf stays full of goods nobody buys. Every seller is taken to have all it could sell.
 * `extra` false: the space is part of what we have there already. Nothing in the world is changed.
 */
export function storeOutlook(s: GameState, store: ProductId, city: number, open: number, traffic: number, quality: number, extra = true): StoreOutlook {
  let memo = outlookMemo.get(s);
  if (!memo || memo.tick !== s.tick) outlookMemo.set(s, memo = { tick: s.tick, kept: new Map() });
  const key = [store, city, open, traffic, quality, extra, ...merchOf(store).map((g) => limitKey(buyLimitOf(s, store, g)))].join(':');
  let out = memo.kept.get(key);
  if (!out) memo.kept.set(key, out = shopWithStore(s, store, city, open, traffic, quality, extra));
  return out;
}
/** Every company's shelf space of one format in one city, as the week opens it. `draw` is how many shoppers a thousandth of it brings. */
interface StreetShelf { c: GameState; store: ProductId; city: number; open: number; draw: number; f?: Facility; prestige?: number; cap: { left: number } }
/** A store of ours that does not stand yet, or a part of what we have that is looked at on its own (`extra` false). */
interface PlannedStore { store: ProductId; city: number; open: number; traffic: number; quality: number; extra: boolean }
/** The realm's stores, with `plan` among them when it is given, ready to go through a week's shopping as often as wanted: `shop` leaves in every `cap` the space that stays unsold, and says what our planned store keeps. */
function storeStreet(s: GameState, plan?: PlannedStore): { shelves: StreetShelf[]; ours: { left: number }; shop: () => number } {
  const companies = runningOf(worldOf(s)), econ = economyOf(s);
  const shelves = companies.map((c): StreetShelf[] => {
    const space = new Map<string, number>();
    for (const f of c.facilities) if (isStore(f.recipe)) { const k = `${f.city ?? 0}:${f.recipe}`; space.set(k, (space.get(k) ?? 0) + capacityOf(f, s.tick + 1)); }
    if (plan && !plan.extra && c === s) { const k = `${plan.city}:${plan.store}`; space.set(k, (space.get(k) ?? 0) - plan.open); }
    return [...space].filter(([, n]) => n > 0).map(([k, n]) => {
      const [at, id] = k.split(':') as [string, ProductId], f = openStore(c, id, Number(at));
      return { c, store: id, city: Number(at), open: n, draw: storeDraw(c, id, Number(at), 1, f), f, prestige: jointPrestige(c, storesAt(c, id, Number(at)), s.tick + 1), cap: { left: n } };
    });
  });
  const ours = { left: plan?.open ?? 0 }, own = plan && plannedShelf(s, plan);
  // Who sells each good, at what price. That stays as it is while the stores' sizes settle.
  const goods = CONSUMER_PRODUCTS.filter((id) => RECIPES[id].storable).map((id) => {
    // `space` is how much shelf a unit takes.
    const offers: (GOffer & { shelf?: StreetShelf; space: number })[] = [], space = (of: ProductId): number => (1000 * shelfRef(id)) / storeThroughput(of);
    companies.forEach((c, r) => {
      const h = c.inv[id];
      if (makes(c, id) && policyOf(c, id).sell && directOn(c, id)) {
        const home = originsOf(c, id)[0] ?? 0, q = h?.quality ?? K.marketQuality;
        offers.push({ r, home, everywhere: true, unit: directUnitPrice(c, id, q, home), quality: q, relief: 0, reach: K.directReach, weight: 0, basis: 0, space: 0, prestige: makersPrestige(c, id, q, s.tick + 1) });
      }
      if (h) { for (const x of shelves[r]) if (merchOf(x.store).includes(id))
        offers.push({ r, store: x.store, home: x.city, everywhere: shipsEverywhere(x.store), unit: shelfUnitPrice(c, id, x.store, x.city), quality: h.quality, relief: priceRelief(c, x.f), reach: 1, weight: 0, cap: x.cap, basis: 0, shelf: x, space: space(x.store), prestige: x.prestige });
      } else if (c.ai) {
        // A computer-run store that is out of a good this week has it again once its makers do, so its shoppers are not ours to count on.
        for (const x of shelves[r]) if (merchOf(x.store).includes(id)) {
          const o = goodQuote(s, id, x.city);
          if (o) offers.push({ r, store: x.store, home: x.city, everywhere: shipsEverywhere(x.store), unit: Math.round(o.unit), quality: o.quality, relief: priceRelief(c, x.f), reach: 1, weight: 0, cap: x.cap, basis: 0, shelf: x, space: space(x.store), prestige: x.prestige });
        }
      }
    });
    const o = own?.goods.get(id);
    if (plan && o) {
      const { store, city } = plan;
      // An online store adds what the parcel costs it to the price, and keeps none of that.
      const parcel = shipsEverywhere(store) ? parcelCostPerUnit(s, id, city).reduce((a, n) => a + n, 0) : 0;
      offers.push({ r: companies.indexOf(s), store, home: city, everywhere: shipsEverywhere(store), unit: o.unit + parcel, quality: o.quality, relief: priceRelief(s, undefined), reach: 1, weight: own!.draw, cap: ours, basis: o.cost + parcel, space: space(store), prestige: own!.prestige });
    }
    return { id, going: shelfGoing(s, id), offers, lift: companies.map((c) => brandLiftOf(c, id)) };
  });
  const budgets = econ.map((_, c) => weekBudgets(s, c));
  const shop = (): number => {
    let kept = 0;
    ours.left = plan?.open ?? 0;
    for (const x of shelves.flat()) x.cap.left = x.open;
    for (const { id, going, offers, lift } of goods) {
      for (const o of offers) if (o.shelf) o.weight = o.shelf.draw * o.shelf.open;
      econ.forEach((e, c) => { const here = offers.filter((o) => (o.everywhere || o.home === c) && o.shelf?.open !== 0); for (const g of budgets[c]) {
        const purse = { wealth: g.wealth, budget: { [id]: g.budget[id] ?? 0 } as HouseholdGroup['budget'] };
        shopAround(id, going, here, purse, c, e.budget[id] ?? 0, lift, (o: (typeof here)[number], money) => {
          let units = Math.min(money, purse.budget[id]!) / o.unit;
          if (o.cap) units = Math.min(units, o.cap.left / o.space);
          if (units <= 0) return 0;
          if (o.cap) o.cap.left = Math.max(0, o.cap.left - units * o.space);
          if (o.cap === ours) kept += units * (o.unit - o.basis);
          purse.budget[id]! -= units * o.unit;
          return units * o.unit;
        });
      } });
    }
    return kept;
  };
  return { shelves: shelves.flat(), ours, shop };
}
/** What ours would put on its shelves, how many shoppers it draws and how well thought of it is: a store that stands as it is today, a new one as it will be after a year with these goods. */
function plannedShelf(s: GameState, { store, city, open, traffic, quality, extra }: PlannedStore) {
  const goods = new Map(merchOf(store).map((g) => [g, goodQuote(s, g, city, buyLimitOf(s, store, g))]));
  const worst = Math.min(...[...goods].flatMap(([g, q]) => (q && hasQuality(g) ? [q.quality] : [])));
  const prestige = (extra ? undefined : jointPrestige(s, storesAt(s, store, city), s.tick + 1)) ?? (Number.isFinite(worst) ? prestigeAfter(s, worst, K.ticksPerYear) : K.prestige.neutral);
  return { goods, prestige, draw: ((open * storeThroughput(store)) / 1000 / merchOf(store).length) * (0.5 + quality / 100) * traffic };
}
function shopWithStore(s: GameState, store: ProductId, city: number, open: number, traffic: number, quality: number, extra: boolean): StoreOutlook {
  const { shelves, ours, shop } = storeStreet(s, { store, city, open, traffic, quality, extra }), T = tunedRecipes();
  const filled = (x: StreetShelf): number => 1 - x.cap.left / x.open;
  let kept = shop();
  // Computer-run companies close stores that stand idle and add to full ones (`rivalStep`), so a city with too many today has fewer by
  // the time ours is known. They keep one in each city unless it has next to no custom.
  for (let round = 0; round < OUTLOOK_ROUNDS; round++) {
    const full: StreetShelf[] = [];
    for (const x of shelves) if (x.c.ai && x.open > 0) {
      const one = T[x.store].capacityMilli, util = filled(x), n = Math.round(x.open / one);
      if (util > K.aiGrowAbove) {
        // One store more is a small part of a large block, and in another city it takes no shoppers from ours.
        if (n >= (n + growStep(n)) * K.aiShrinkBelow) x.open *= 1 + K.aiGrowStep;
        else if (x.city === city || shipsEverywhere(x.store)) full.push(x);
      }
      else if (util < K.aiShrinkBelow && n > 1) x.open *= (n - idleStores(n, util)) / n;
      else if (util < K.aiCloseBelow && x.c.facilities.some((f) => f.recipe === x.store && (f.city ?? 0) !== x.city)) x.open = 0;
    }
    // A small one that is full is added to where it would still be busy, each in turn, as each sees what the one before it did.
    for (const x of full) {
      const was = x.open, n = Math.max(1, Math.round(was / T[x.store].capacityMilli));
      x.open *= (n + growStep(n)) / n;
      shop();
      if (filled(x) < K.aiStoreGrowFill) x.open = was;
    }
    kept = shop();
  }
  const sold = open - ours.left;
  return sold > 0 ? { sold: sold / open, kept: (kept * 1000) / sold } : { sold: 0, kept: 0 };
}
/** The part of its shelf space a computer-run company would sell in a city with `more` stores added to those it has there, everybody else as they are. */
function storeFill(c: GameState, store: ProductId, city: number, more: number): number {
  const { shelves, shop } = storeStreet(c), x = shelves.find((y) => y.c === c && y.store === store && y.city === city);
  if (!x) return 0;
  x.open += more * tunedRecipes()[store].capacityMilli;
  shop();
  return 1 - x.cap.left / x.open;
}
setStoreFill(storeFill);
/** How often the computer-run stores are resized on the way to a settled city. More rounds move the answer by less than half a point of return. */
const OUTLOOK_ROUNDS = 4;
setStoreOutlook(storeOutlook);
/**
 * Weeks until a new building of ours that serves households has the customers it can hope for, `open` milli-units a week, at the going price. It
 * goes through its first weeks by the rules of the tick: it may make a little more each week than it sold in the last one (`customAllowance`), and
 * sells what the city's households give it beside the sellers there today (`shopForService`), who are better known: its prestige starts low and
 * climbs (`prestigeAfter`). Null where nobody there buys it. Changes nothing.
 */
export function fillWeeks(s: GameState, id: ProductId, city: number, open: number, traffic: number, quality: number): number | null {
  interface Seller extends ServiceOffer { took: number; c?: GameState }
  const e = economyOf(s)[city], budgets = weekBudgets(s, city), cap = (e.budget[id] ?? 0) * K.maxHouseholdShare, rated = hasQuality(id);
  if (open <= 0 || cap <= 0) return null;
  const others: Seller[] = runningOf(worldOf(s)).flatMap((c) => {
    const all = storesAt(c, id, city).filter((f) => capacityOf(f, s.tick + 1) > 0), made = all.reduce((a, f) => a + capacityOf(f, s.tick + 1) * f.lastUtil, 0);
    if (made <= 0) return [];
    const q = all.reduce((a, f) => a + f.lastQuality * capacityOf(f, s.tick + 1) * f.lastUtil, 0) / made;
    return [{ c, unit: sellUnitPriceIn(c, id, q, city), quality: q, left: made, draw: made * trafficOf(c, id, city), prestige: rated ? jointPrestige(c, all, s.tick + 1, q) : undefined, took: 0 }];
  });
  const { growth, start } = customPace(s), unit = Math.round(priceIn(s, id, city) * stdMult(id, quality));
  let sold = 0, made = 0, weeks = 0;
  for (; weeks < K.ticksPerYear; weeks++) {
    const was = made;
    made = Math.min(open, sold * growth + open * start);
    // Full, or as full as it gets.
    if (made >= open || (weeks > 0 && made <= was * (1 + 1e-3))) break;
    const ours: Seller = { unit, quality, left: made, draw: made * traffic, prestige: rated ? prestigeAfter(s, quality, weeks) : undefined, took: 0, last: true };
    const offers = [...others.map((o) => ({ ...o })), ours];
    for (const g of budgets) {
      const purse = { wealth: g.wealth, budget: { [id]: g.budget[id] ?? 0 } as HouseholdGroup['budget'] };
      shopForService(id, offers, purse, (o, want) => {
        const money = Math.max(0, Math.min((Math.min(want, o.left) * o.unit) / 1000, purse.budget[id]!, cap - o.took));
        o.left -= (money * 1000) / o.unit; o.took += money; purse.budget[id]! -= money;
      });
    }
    sold = made - ours.left;
  }
  return weeks;
}
setFillWeeks(fillWeeks);
setEntrantQuote(entrantPrice);
/** Machines a building is set to hold, has room for and does not have. */
const machinesShort = (f: Facility): number => Math.min(f.machineWant ?? 0, machineRoom(f)) - machineCount(f);
/** How much of an order for machines to place between ticks: all of it, or as many whole machines as can be had when something cuts it short. */
function wholeMachines(s: GameState, f: Facility, want: number, unit: number): number {
  let ask = want, most = want;
  while (ask > 0) {
    const can = buy(s, RECIPES[f.recipe].maintenanceOemId, ask, machineLimits(f), undefined, f.city ?? 0, false, true, f).qty;
    if (ask === want) most = can;
    if (can >= ask) break;
    ask = Math.floor(can / unit) * unit;
  }
  early!.parts = most - ask;
  return ask;
}
/** Buys the machines a building is set to hold and does not have yet. They join as new machines beside the worn ones. */
function equip(s: GameState, f: Facility): void {
  if (s.ai || !usesMachines(f.recipe)) return;
  // A building from before machines were tracked one by one: its set becomes one group in the state it was in.
  if (!f.machines) { const n = machineCount(f); const v = machineUnitCost(s, f); f.machines = [{ n, q: (f.machineQ ?? K.marketQuality) * f.condition, v, d: f.book > 0 ? Math.round((f.accumDep * Math.min(f.book, v * n)) / f.book) : 0 }]; f.machineWant = n; }
  if (f.buildTicksLeft > 0) return;
  const unit = milliPerMachine(f);
  const install = (got: Bought): number => {
    const dep = got.dep ?? 0, gross = got.cost + dep, paid = got.cost - (got.own ?? 0);
    post(s.ledger, { ppe: gross, inventory: -got.cost, accumDep: -dep });
    // The cash left as a purchase of goods; it is really money invested in the building.
    s.cf.operating += paid; s.cf.investing -= paid;
    f.book += gross; f.accumDep += dep;
    f.machines!.push({ n: got.qty / unit, q: got.quality, v: (gross * unit) / got.qty, d: dep });
    return got.qty / unit;
  };
  const short = machinesShort(f);
  if (short >= 0.01) { const want = Math.round(short * unit), got = buyEquipment(s, f, early ? wholeMachines(s, f, want, unit) : want, true); if (got.qty > 0) install(got); }
  // Between ticks only what is missing is bought: working machines wait for the week's close to be traded in.
  if (early) { poolMachines(f); return; }
  // Replacement: the weakest machines are traded in for new ones, on the player's word or once they fall under the
  // building's set quality. Nothing is given up unless a better machine was bought within the building's limits.
  const ordered = f.replaceNow;
  let asked = ordered ?? 0;
  delete f.replaceNow;
  const below = replaceBelowOf(f);
  for (const m of [...f.machines].sort((a, b) => a.q - b.q)) {
    if (m.n <= 1e-9) continue;
    const due = m.q < below ? m.n : Math.min(m.n, asked);
    if (due < 0.01) break;
    const quote = machineQuote(s, f, false);
    const got = betterMachine(quote, m.q) ? buyEquipment(s, f, Math.round(due * unit)) : null;
    if (!got || got.qty <= 0) {
      if (asked >= 0.01) s.exceptions.push({ level: 'warn', role: 'COO', facilityId: f.id, text: `${RECIPES[f.recipe].facilityName} · ${asked < (ordered ?? 0) ? 'not all machines were' : 'no machine was'} replaced`,
        note: `${got ? 'There was no money for a new machine' : NO_BETTER_MACHINE}. The order has lapsed: give it again, ${got ? 'with the money ready' : 'or change the limits first'}.` });
      break;
    }
    const n = Math.min(m.n, install(got));
    disposeMachines(s, f, m, n, Math.round(tradeInValue(s, f, m.q) * n));
    asked = Math.max(0, asked - n);
    f.traded = (f.traded ?? 0) + n;
  }
  poolMachines(f);
}
/** Tells a player a real day ahead that machines fall under the quality at which the building replaces them or, where it never does, near the end of their life. */
function wornSoon(s: GameState, f: Facility): void {
  const below = replaceBelowOf(f), at = below > 0 ? below : K.machineWarnQ;
  // At the pace of the week behind it, less what upkeep undoes.
  const falls = (m: NonNullable<Facility['machines']>[number]): number => K.marketQuality * weeklyWear(f, f.lastUtil, m.q / K.marketQuality) * machineWearOf(s) * (1 - f.maintFloor * K.machineUpkeepMaxUndo) * K.warnAheadWeeks;
  const n = f.machines!.filter((m) => m.n > 0 && m.q >= at && m.q - falls(m) < at).reduce((a, m) => a + m.n, 0);
  if (n < 0.01) return;
  const many = `${machinesSaid(n)} machine${machinesSaid(n) === '1' ? '' : 's'}`;
  s.exceptions.push({ level: 'warn', role: 'COO', facilityId: f.id, text: `${RECIPES[f.recipe].facilityName} · ${many} will fall below Q${at} within ${K.warnAheadWeeks} weeks`,
    note: below > 0 ? 'The building is set to trade in machines below that quality for new ones, as far as cash and its limits allow. Have the money ready, or change the setting.'
      : 'The building is set to keep its machines until they break. Trade them in, or set a quality at which it replaces them.' });
}
/** Takes machines out of a building: their cost and their own write-down leave the books, and what they fetched short of that is a loss on disposal. */
export function disposeMachines(s: GameState, f: Facility, m: NonNullable<Facility['machines']>[number], qty: number, proceeds: number): void {
  const { gross, dep } = takeOut(s, f, m, qty);
  if (gross > 0 || proceeds > 0) post(s.ledger, { cash: proceeds, accumDep: dep, disposal: gross - dep - proceeds, ppe: -gross }, s.cf, 'investing');
}
/**
 * A farm below the soil level it is set to hold spreads chemicals: its own stock first, then bought from real offers
 * delivered to its city, within the week's spend cap. The chemicals and the labor to spread them are expensed.
 */
function tendSoil(s: GameState, f: Facility): void {
  const want = soilWanted(s, f);
  if (want <= 0) return;
  const perPoint = chemPerSoilPoint(f);
  let need = Math.max(1, Math.round(want * perPoint));
  const quote = walkOffers(s, CHEMICALS, buyLimitOf(s, f.recipe, CHEMICALS), f.city ?? 0).peek();
  const unit = quote ? quote.unit + quote.freight : priceOf(s, CHEMICALS);
  if (f.chemCap !== undefined) need = Math.min(need, chemicalsFor(f.chemCap, unit));
  if (need <= 0) return;
  const held = takeStock(s, CHEMICALS, need, f.city ?? 0);
  if (held.freight > 0) payHaul(s, held);
  const got = held.lot;
  if (got.qty < need) addTo(got, buy(s, CHEMICALS, need - got.qty, buyLimitOf(s, f.recipe, CHEMICALS), undefined, f.city ?? 0));
  if (got.qty <= 0) {
    if (!s.ai) s.exceptions.push({ level: 'warn', role: 'COO', facilityId: f.id, product: CHEMICALS, text: `${RECIPES[f.recipe].facilityName} soil ${Math.round(soilOf(f) * 100)} · no farm chemicals bought`,
      note: 'No offer passed our price and quality limits, or cash ran short. The soil keeps wearing and crop quality falls with it.' });
    return;
  }
  if (got.cost > 0) post(s.ledger, { cogs: got.cost, inventory: -got.cost });
  const labor = Math.round(valueOf(got.qty, priceOf(s, CHEMICALS)) * K.soilRestoreLaborShare);
  if (labor > 0) post(s.ledger, { wages: labor, cash: -labor }, s.cf, 'operating');
  const site = sitePnlOf(f);
  site.materials += got.cost + held.freight;
  site.wages += labor;
  f.soil = Math.min(1, soilOf(f) + got.qty / perPoint);
}
/** A machine worn to nothing expires: it leaves the building, and what is left of its cost is written off. Only a new one brings its hours back. */
function expireMachines(s: GameState, f: Facility): void {
  if (s.ai || !f.machines) return;
  let gone = 0;
  for (const m of f.machines) {
    if (m.n <= 0 || m.q > K.machineBrokenQ) continue;
    gone += m.n;
    disposeMachines(s, f, m, m.n, 0);
  }
  if (gone > 0) {
    poolMachines(f);
    s.exceptions.push({ level: 'bad', role: 'COO', facilityId: f.id,
      text: `${RECIPES[f.recipe].facilityName} lost ${machinesSaid(gone)} machine${machinesSaid(gone) === '1' ? '' : 's'} to wear`,
      note: (f.machineWant ?? 0) > machineCount(f) + 0.01
        ? 'They were worn to nothing and broke for good. The building is set to hold more than it has, so it buys new ones at the week\'s close.'
        : 'They were worn to nothing and broke for good. Set the building to hold more machines to get their hours back.' });
  }
}
/** Rents this week's SaaS seats: only for crew hours the working computers cannot carry, and no more than the building's setting. */
function subscribe(s: GameState, f: Facility): void {
  if (s.ai) return;
  f.saasLive = 0;
  const pct = f.saasPct ?? 0;
  if (pct <= 0 || f.buildTicksLeft > 0 || f.paused || !usesComputers(f.recipe)) return;
  const comp = computerCrew(f);
  const crew = (normalCrew(f.recipe, f.level) * countOf(f) * staffPctOf(f) * (f.laborFill ?? 1)) / 100;
  const seats = Math.min(crew - comp, (comp * pct) / 100);
  if (seats <= 0.001) return;
  // The product's unit is 100 seats.
  const got = buy(s, 'T13', Math.max(1, Math.round(seats * 10)), buyLimitOf(s, f.recipe, 'T13'), undefined, f.city ?? 0);
  if (got.qty <= 0) return;
  post(s.ledger, { maintenance: got.cost, inventory: -got.cost });
  sitePnlOf(f).maintenance += got.cost;
  f.saasLive = got.qty / 10;
}
/**
 * Rents the software seats a building's upgrades run on. AI integration: seats that do part of the crew's hours, so
 * fewer Employees are needed. Computerization: seats for the office work. With no seats to be had, neither does anything.
 */
function rentUpgradeSeats(s: GameState, f: Facility): void {
  f.aiLive = 0; f.compLive = 0;
  if (s.ai || !f.features?.length || f.buildTicksLeft > 0 || f.paused) return;
  const rent = (seats: number): number => {
    if (seats <= 0.001) return 0;
    const ask = Math.max(1, Math.round(seats * 10));
    const got = buy(s, 'T13', ask, buyLimitOf(s, f.recipe, 'T13'), undefined, f.city ?? 0);
    if (got.qty <= 0) return 0;
    post(s.ledger, { maintenance: got.cost, inventory: -got.cost });
    sitePnlOf(f).maintenance += got.cost;
    return Math.min(1, got.qty / ask);
  };
  const crew = (crewBeforeAi(f) * staffPctOf(f)) / 100;
  if (featureLive(f, 'aiIntegration')) f.aiLive = FEATURE_RULES.aiShare * rent(crew * FEATURE_RULES.aiShare * FEATURE_RULES.aiSeatsPerEmployee);
  if (featureLive(f, 'computerization')) {
    f.compLive = rent(crew * FEATURE_RULES.computerSeats);
    // The computers draw power whether or not the seats came through.
    const power = buy(s, 'E3', Math.max(1, Math.round(crew * FEATURE_RULES.computerPowerPerEmployee * 1000)), buyLimitOf(s, f.recipe, 'E3'), undefined, f.city ?? 0, true);
    if (power.qty > 0) { post(s.ledger, { maintenance: power.cost, inventory: -power.cost }); sitePnlOf(f).maintenance += power.cost; }
  }
}
function maintain(s: GameState, f: Facility): void {
  if (f.buildTicksLeft > 0 || !usesMachines(f.recipe)) return;
  if (f.machines) {
    // Upkeep undoes part of the week's wear, never all of it, with parts bought under this building's own limits.
    const undo = Math.min(1, Math.max(0, f.maintFloor)) * K.machineUpkeepMaxUndo;
    const unit = unitsPerMachine(f.recipe, f.level) * 1000;
    for (const m of f.machines) {
      const worn = m.w ?? 0;
      m.w = 0;
      if (undo <= 0 || worn <= 0 || m.n <= 0 || m.q <= K.machineBrokenQ) continue;
      const need = Math.max(1, Math.round(m.n * unit * ((worn * undo) / K.marketQuality) * K.machineRepairCostShare));
      const got = buyEquipment(s, f, need);
      if (got.qty <= 0) continue;
      post(s.ledger, { maintenance: got.cost, inventory: -got.cost });
      sitePnlOf(f).maintenance += got.cost;
      m.q += worn * undo * Math.min(1, got.qty / need);
    }
    poolMachines(f);
    return;
  }
  if (f.condition >= f.maintFloor) return;
  const oem = RECIPES[f.recipe].maintenanceOemId;
  const delta = f.maintFloor - f.condition;
  if (!s.ai && RECIPES[oem].storable) {
    // Repairs are parts of the building's equipment product, bought from real offers under this building's own limits.
    const set = machineCount(f) * unitsPerMachine(f.recipe, f.level) * 1000;
    const got = buyEquipment(s, f, Math.max(1, Math.round(delta * set)));
    if (got.qty <= 0) return;
    post(s.ledger, { maintenance: got.cost, inventory: -got.cost });
    sitePnlOf(f).maintenance += got.cost;
    const renewed = Math.min(1 - f.condition, got.qty / set);
    f.machineQ = (f.machineQ ?? K.marketQuality) * (1 - renewed) + got.quality * renewed;
    f.condition += renewed;
    return;
  }
  let cost = Math.round(delta * machineCount(f) * machineUnitCost(s, f));
  let done = delta;
  const budget = spendable(s), cashBefore = s.ledger.cash;
  if (cost > budget && s.creditWeek && atLimit(s)) s.creditWeek.short += cost - Math.max(0, budget);
  if (cost > budget) { done = budget > 0 ? (delta * budget) / cost : 0; cost = Math.max(0, budget); }
  if (cost <= 0) return;
  post(s.ledger, { maintenance: cost, cash: -cost }, s.cf, 'operating');
  noteChoice(s, cashBefore);
  flowOf(s, oem).bought += Math.round((cost * 1000) / buyUnitPrice(s, oem));
  sitePnlOf(f).maintenance += cost;
  f.condition += done;
}

/** Settles negative cash against the revolver, then the overdraft; repays the overdraft when flush. */
function sweepCash(s: GameState): void {
  const l = s.ledger;
  if (l.cash < 0) {
    const draw = Math.min(-l.cash, creditAvailable(s));
    if (draw > 0) post(l, { cash: draw, revolver: -draw }, s.cf, 'financing');
    if (l.cash < 0) { const od = -l.cash; post(l, { cash: od, overdraft: -od }, s.cf, 'financing'); }
  } else if (l.overdraft < 0 && l.cash > 0) {
    const pay = Math.min(l.cash, -l.overdraft);
    post(l, { overdraft: pay, cash: -pay }, s.cf, 'financing');
  }
}

/** The buildings that a lack of cash kept from working: what to call them in a title and in a note, and whether one of them did nothing at all. */
function starvedOf(s: GameState): { title: string; names: string; many: boolean; idle: boolean } | null {
  const all = s.facilities.filter((f) => lackedCash(s, f)), stopped = all.filter((f) => f.lastUtil < 0.01);
  if (!all.length) return null;
  const how = stopped.length === all.length ? 'stood idle' : stopped.length ? 'stood idle or ran short' : 'ran short', names = [...new Set(all.map((f) => RECIPES[f.recipe].facilityName))];
  return { title: all.length === 1 ? `${names[0]} ${how}` : `${all.length} buildings ${how}`, names: names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`, many: all.length > 1, idle: stopped.length > 0 };
}
/** Tells a player who limits what automations may borrow how much of the week's new debt came from where, and what the limit kept from being bought. */
function creditWarnings(s: GameState, revolverBefore: number): void {
  const w = s.creditWeek, allowed = s.autoCredit, starved = starvedOf(s), lacked = unpaid.get(s)?.cents ?? 0;
  unpaid.delete(s);
  const cause = starved ? `${starved.names} could not buy all ${starved.many ? 'they need' : 'it needs'}, because cash ran out. ` : '', level = starved?.idle ? 'bad' : 'warn';
  // Without a limit in the way it is the money itself that ended, so there is no setting to change.
  if (starved && !(w && w.short > 0)) s.exceptions.push({ level, role: 'CFO', amount: lacked, text: `Out of cash and credit · ${starved.title}`, note: `${cause}Nothing is left on the credit line either. Put in cash of your own, or run a smaller crew so that less is bought.` });
  if (!w || allowed === undefined) return;
  const drew = Math.max(0, revolverBefore - s.ledger.revolver), usd = (cents: number): string => `$${Math.ceil(cents / 100).toLocaleString('en-US')}`;
  // Sales of the week pay for purchases first, so what is left on the line is theirs only as far as it was drawn.
  w.auto = Math.min(w.auto, drew);
  w.fixed = drew - w.auto;
  w.owed += w.auto;
  if (w.short > 0) s.exceptions.push({ level, role: 'CFO', amount: w.short, text: `Buying cut · ${usd(w.short)} short of cash${starved ? ` · ${starved.title}` : ''}`,
    note: `${cause}${allowed > 0 ? `Credit for automations is set to ${usd(allowed)}, and they have drawn that much of the credit line` : 'Credit for automations is set to $0, so they spend cash only'}. ${creditAvailable(s) > 0 ? `About ${usd(creditAvailable(s))} of the credit line is free. Let automations use ${allowed > 0 ? 'more' : 'some'} of it, put in cash of your own, or run a smaller crew so that less is bought.` : 'Nothing is free on the credit line either: put in cash of your own, or run a smaller crew so that less is bought.'}` });
  if (allowed > 0 && w.owed > K.autoCreditWarn * allowed) s.exceptions.push({ level: 'warn', role: 'CFO', amount: w.owed, text: `Automations have used ${Math.round((w.owed / allowed) * 100)}% of the credit you allow them`,
    note: 'Once they have drawn all of it, they buy with cash only. What you drew yourself does not count, but is paid back first. Pay the line down, raise the setting or let them buy less.' });
  if (w.fixed > 0) s.exceptions.push({ level: 'warn', role: 'CFO', amount: w.fixed, text: `Wages and other fixed costs drew ${usd(w.fixed)} from the credit line`,
    note: 'Cash did not cover what the company has to pay each week, such as wages, power, freight, rent, overhead and interest. Your credit setting for automations does not hold these back.' });
}

/** One company's working state for a tick. */
/** What a maker may plan to sell to other companies: last week's sales and a little more. */
function exchangeAllowance(s: GameState, id: ProductId, tick: number): number {
  if (!s.ai && companiesOf(worldOf(s)).length < 2) return 0;
  let cap = 0;
  for (const f of s.facilities) if (f.recipe === id) cap += capacityOf(f, tick);
  const { growth, start } = s.ai ? AI_PACE : paceOf(s, id, 0);
  return Math.floor((s.lastLocal?.[`x:${id}`] ?? 0) * growth + cap * start);
}
interface Run {
  /** Its place in the week's list of companies, and in this week's draw between tied sellers. */
  at: number; draw: number;
  c: GameState; pretaxBefore: number; revolverBefore: number; needs: Map<ProductId, number>; par: Map<ProductId, number>; own: Map<ProductId, number>;
  pool: Pool; local: LocalMade; /** Shelf space each store opened, by its id. */ open: Map<number, number>; revenue: number;
  /** Sales this week by `city:product`, or `x:product` for sales to other companies. */
  soldLocal: Record<string, number>;
  /** True when other companies share the realm, so company-to-company sales clear together. */
  joint: boolean;
  /** What its labs did. */
  studied: LabWork;
}

/** Computer-run companies share the realm's cities, prices and household economy with the player. */
export function linkRealm(s: GameState): void {
  linkWorld(s);
  ensureCapital(s); // capital-markets:
  ensureHouseholds(s);
  for (const r of companiesOf(s)) if (r !== s) { r.capital = s.capital; /* capital-markets: one shared book, saved on the player */ r.cities = s.cities; r.market = s.market; r.econ = s.econ; r.gov = s.gov; r.owners = s.owners; r.realmNeeds = s.realmNeeds; r.realmMakers = s.realmMakers; r.realmSites = s.realmSites; r.shelf = s.shelf; r.haul = s.haul; r.ground = s.ground; }
}

/** A copy for saving: computer-run companies drop the realm data they share with the player, and the week's trades and deals stay behind. */
export function packState(s: GameState): GameState {
  return { ...s, trades: undefined, deals: undefined, rivals: s.rivals?.map((r) => ({ ...r, cities: undefined, market: undefined as unknown as GameState['market'], econ: undefined, gov: undefined, owners: undefined, realmNeeds: undefined, realmMakers: undefined, realmSites: undefined, shelf: undefined, haul: undefined, ground: undefined, /* capital-markets: */ capital: undefined })) };
}

/** A company's empty week, or what it has traded since the last tick. */
function newRun(c: GameState, at: number): Run {
  const e = c.early;
  return { at, draw: 0, c, pretaxBefore: pretaxIncome(c.ledger) - (e?.pretax ?? 0), revolverBefore: c.ledger.revolver, needs: new Map(), par: new Map(), own: new Map(), pool: new Map(), local: new Map(), open: new Map(), revenue: e?.revenue ?? 0, soldLocal: e?.soldLocal ?? {}, joint: false, studied: new Map() };
}
// 1. Quote activation and timers.
function begin(c: GameState, at: number): Run {
  const run = newRun(c, at);
  startExecWeek(c);
  c.flows = c.early?.flows ?? {};
  delete c.early;
  c.exceptions = [];
  if (!c.ai) unpaid.set(c, { goods: new Set(), cents: 0 });
  // Whatever has been paid back since counts as the player's own part of the line first.
  if (!c.ai && c.autoCredit !== undefined) c.creditWeek = { short: 0, auto: 0, fixed: 0, owed: Math.min(c.creditWeek?.owed ?? 0, Math.max(0, -c.ledger.revolver)) };
  else delete c.creditWeek;
  for (const id of Object.keys(c.policy) as ProductId[]) {
    const p = c.policy[id]!;
    if (p.pendingAskOffset !== null) { p.askOffset = p.pendingAskOffset; p.pendingAskOffset = null; }
    if (p.pendingAskPrice !== undefined) { if (p.pendingAskPrice === null) delete p.askPrice; else p.askPrice = p.pendingAskPrice; delete p.pendingAskPrice; }
    if (p.pendingRoyalty !== undefined) { if (p.pendingRoyalty === null) delete p.royalty; else p.royalty = p.pendingRoyalty; delete p.pendingRoyalty; }
    if (p.pendingCityOffset) {
      for (const [city, v] of Object.entries(p.pendingCityOffset)) { if (v === null) delete p.cityOffset?.[Number(city)]; else (p.cityOffset ??= {})[Number(city)] = v; }
      delete p.pendingCityOffset;
    }
    if (p.pendingRetail) {
      // (shelf and direct settings published last week take effect now)
      const r = p.pendingRetail;
      if (r.shelfMarkup !== undefined) p.shelfMarkup = r.shelfMarkup ?? undefined;
      if (r.shelfPrice !== undefined) p.shelfPrice = r.shelfPrice ?? undefined;
      if (r.direct !== undefined) p.direct = r.direct;
      if (r.directMarkup !== undefined) p.directMarkup = r.directMarkup;
      p.pendingRetail = null;
    }
  }
  for (const id of Object.keys(c.brand ?? {}) as ProductId[]) { c.brand![id] = Math.floor(c.brand![id]! * (1 - K.brandDecay)); if (c.brand![id]! <= 0) delete c.brand![id]; }
  for (const f of c.facilities) {
    if (f.buildTicksLeft > 0) f.buildTicksLeft--;
    // Upgrades going in get nearer to working; ones coming out free their slot when the work ends.
    if (f.features) { for (const x of f.features) if (x.ticksLeft > 0) x.ticksLeft--; f.features = f.features.filter((x) => !(x.leaving && x.ticksLeft === 0)); }
  }
  terminalTimers(c);
  beginPhysical(c);
  if (!c.ai) surveyStep(c);
  // Over the Complexity cap, managers are stretched and each Employee's work counts for less.
  const cu = complexity(c);
  const value = c.ai ? 1 : laborValueAt(cu.ratio);
  for (const f of c.facilities) f.laborValue = value;
  for (const t of terminalsOf(c)) t.laborValue = value;
  if (value < 0.995)
    c.exceptions.push({ level: 'warn', role: 'COO', text: `Over the Complexity cap · labor counts for ${Math.round(value * 100)}%`,
      note: `The company runs at ${Math.round(cu.ratio * 100)}% of what its managers can handle. Every building makes less, and admin overhead is up.` });
  return run;
}

/**
 * The companies in the order they buy in: those people run, by the week's draw, so that nobody is always first at the cheap
 * stock; then the computer-run ones as they are listed. A company buys its inputs and produces in one go, so what it makes is on
 * offer that same week only to those after it.
 */
export function buyersInLine(runs: Run[], tick: number, phase: string): Run[] {
  return [...weeklyDraw(runs.filter((r) => !r.c.ai), tick, phase, (r) => keyOf(r.c)), ...runs.filter((r) => r.c.ai)];
}
/** Offers of equal value, with those of the companies people run put in the week's draw order among themselves. The rest keep their places. */
function drawPeople<T>(offers: T[], runOf: (o: T) => Run | undefined): T[] {
  const byPerson = (o: T): boolean => { const r = runOf(o); return !!r && !r.c.ai; };
  const people = offers.filter(byPerson).sort((a, b) => runOf(a)!.draw - runOf(b)!.draw);
  let k = 0;
  return offers.map((o) => (byPerson(o) ? people[k++] : o));
}

/** The buildings of a company in the order they work in: upstream tiers first. */
export function inWorkOrder(s: GameState): Facility[] {
  const T = tunedRecipes();
  return [...s.facilities].sort((a, b) => TIER_ORDER[T[a.recipe].tier] - TIER_ORDER[T[b.recipe].tier] || a.id - b.id);
}
/** What a person's company would order of each stored input at the coming tick, by building type, and the inputs that cannot be stored. Goods made ahead have to be taken back first. */
export function inputOrders(s: GameState): { orders: { id: ProductId; by: [ProductId, number][] }[]; unstored: ProductId[] } {
  const tick = s.tick + 1, needs = weeklyNeeds(s, tick), parts = parParts(s, tick), own = ownOutput(s, tick), orders: { id: ProductId; by: [ProductId, number][] }[] = [];
  for (const [id, need] of needs) {
    if (!RECIPES[id].storable) continue;
    const by = [...(parts.get(id) ?? [])], par = by.reduce((a, [, n]) => a + n, 0);
    const have = (s.inv[id]?.qty ?? 0) + Math.min(own.get(id) ?? 0, need), want = Math.max(0, par - have);
    const order = (want <= 0 ? [] : stocksBySales(s) ? splitOrder(want, by) : restock(s, id, by, have, false)).filter(([, n]) => n > 0);
    if (order.length) orders.push({ id, by: order });
  }
  return { orders, unstored: [...needs.keys()].filter((id) => !RECIPES[id].storable) };
}
/** What one order between ticks came to. */
export interface EarlyFill { wanted: number; bought: EarlyBuy[]; /** Offers the buyer's own limits ruled out. */ ruledOut: number; broke: boolean; /** Milli-units not imported, so that the tick can buy better goods. */ held: number; /** Milli-units that could be had but are only a part of a machine, so they wait for the tick. */ parts: number }
/** The market as one company finds it between two ticks. The caller says before each order what may be bought (see `allow`). */
export interface EarlyDesk {
  /** Milli-units other companies have to spare of a product, over how many lots. `f`: the building machines are bought for, which may take used ones. */
  spareOf: (id: ProductId, f?: Facility) => { units: number; lots: number };
  allow: (room: number, exchange: boolean) => void;
  input: (id: ProductId, units: number, recipe: ProductId) => EarlyFill;
  /** The machines a building is set to hold and lacks, or null when it lacks none. */
  machines: (f: Facility) => EarlyFill | null;
  took: NonNullable<GameState['early']>['took'];
}
/** Over the Complexity cap each Employee's work counts for less: sets by how much, as the coming tick will. */
function setWorkValue(s: GameState): void {
  const value = s.ai ? 1 : laborValueAt(complexity(s).ratio);
  for (const f of s.facilities) f.laborValue = value;
}
/**
 * Opens the market for one company between two ticks, at the prices of the last one. It buys through the same `buy` as at the tick.
 * What is traded waits in `early` on both companies, and its freight in the freight book, for the coming tick to count.
 * It spends cash, and of the credit line no more than `credit`: only what the purchases need of it stays drawn.
 */
export function betweenTicks<T>(s: GameState, rate: number, credit: number, work: (desk: EarlyDesk) => T): T {
  const host = worldOf(s) as GameState, tick = s.tick + 1, book = haulBook(host);
  linkRealm(host);
  const runs = runningOf(host).map(newRun), week = runs.map((r) => r.c.flows), me = runs.find((r) => r.c === s)!;
  const trades = s.early?.trades ?? [], took = s.early?.took ?? {};
  for (const r of runs) { r.par = parTargets(r.c, tick); r.c.flows = r.c.early?.flows ?? {}; }
  weeklyDraw(runs, tick, 'sales', (r) => keyOf(r.c)).forEach((r, i) => { r.draw = i; });
  const { paid, linkCents, linkWant, pair } = book;
  Object.assign(book, book.early ?? { paid: 0, linkCents: {}, linkWant: {}, pair: {} });
  // The credit the player allows is drawn first, as for any purchase between ticks, and what is not needed goes straight back.
  const drawn = Math.min(credit, creditAvailable(s));
  if (drawn > 0) post(s.ledger, { cash: drawn, revolver: -drawn }, s.cf, 'financing');
  // What opens at the coming tick already buys for it.
  const soon = s.facilities.filter((f) => f.buildTicksLeft === 1), fitted = s.facilities.flatMap((f) => (f.features ?? []).filter((x) => x.ticksLeft === 1 && !x.leaving));
  for (const f of soon) f.buildTicksLeft = 0;
  for (const x of fitted) x.ticksLeft = 0;
  // Its managers can be stretched further by a new building than they were last week, which lowers what every building makes and uses.
  const worth = s.facilities.map((f) => f.laborValue);
  setWorkValue(s);
  const now: Early = (early = { rate, room: 0, exchange: false, need: 0, held: 0, taken: new Map(), broke: false, parts: 0 });
  activeRuns = runs; offerIndex = indexOffers(runs); tradeLog = trades;
  const fill = (wanted: number, ruledOut: number, order: () => void): EarlyFill => {
    now.taken = new Map(); now.broke = false; now.held = 0; now.parts = 0;
    order();
    return { wanted, bought: [...now.taken.values()], ruledOut, broke: now.broke, held: now.held, parts: now.parts };
  };
  try {
    return work({
      took,
      spareOf: (id, f) => { const lots = offerIndex!.list(id, undefined).filter((x) => x.lot.seller !== me.at && x.lot.left > 0 && (!x.lot.used || takesUsed(f, x.lot.quality))); return { units: lots.reduce((a, x) => a + x.lot.left, 0), lots: lots.length }; },
      allow: (room, exchange) => { now.room = room; now.exchange = exchange; },
      input: (id, units, recipe) => {
        const lim = buyLimitOf(s, recipe, id), to = mainCity(s, recipe), week = weeklyNeeds(s, tick).get(id) ?? 0;
        now.need = Math.max(0, week - (s.inv[id]?.qty ?? 0) - Math.min(ownOutput(s, tick).get(id) ?? 0, week));
        return fill(units, countRuledOut(s, id, lim, to), () => putStock(s, id, buy(s, id, units, lim, undefined, to), to));
      },
      machines: (f) => {
        if (!usesMachines(f.recipe) || !f.machines || f.buildTicksLeft > 0) return null;
        const short = machinesShort(f), oem = RECIPES[f.recipe].maintenanceOemId;
        if (short < 0.01 || !RECIPES[oem].storable) return null;
        now.need = Infinity; // a machine is wanted at once or not at all: there is no week's need of it
        return fill(Math.round(short * Math.max(1, Math.round(unitsPerMachine(f.recipe, f.level) * 1000))), countRuledOut(s, oem, machineLimits(f), f.city ?? 0, f), () => equip(s, f));
      },
    });
  } finally {
    activeRuns = null; offerIndex = null; tradeLog = []; early = null;
    for (const f of soon) f.buildTicksLeft = 1;
    for (const x of fitted) x.ticksLeft = 1;
    s.facilities.forEach((f, i) => { if (worth[i] === undefined) delete f.laborValue; else f.laborValue = worth[i]; });
    const back = Math.min(drawn, Math.max(0, s.ledger.cash));
    if (back > 0) post(s.ledger, { cash: -back, revolver: back }, s.cf, 'financing');
    runs.forEach((r, i) => {
      const c = r.c, flows = c.flows, mine = c === s;
      c.flows = week[i];
      // Looking at an offer opens an empty line for the product: only what was traded is kept.
      for (const id of Object.keys(flows) as ProductId[]) { const fl = flows[id]!; if (!fl.bought && !fl.imported && !fl.sold) delete flows[id]; }
      // (used machines sold are no sale of goods, and show only in the profit)
      if (Object.keys(flows).length || c.early || pretaxIncome(c.ledger) !== r.pretaxBefore) c.early = { flows, revenue: r.revenue, pretax: pretaxIncome(c.ledger) - r.pretaxBefore, soldLocal: r.soldLocal, trades: mine ? trades : c.early?.trades ?? [], took: mine ? took : c.early?.took ?? {} };
    });
    const { paid: p, linkCents: a, linkWant: b, pair: d } = book;
    if (p > 0) book.early = { paid: p, linkCents: a, linkWant: b, pair: d };
    Object.assign(book, { paid, linkCents, linkWant, pair });
    // Quotes worked out earlier this week may name stock that is gone.
    quoteMemo.delete(s); marginMemo.delete(s);
  }
}
/**
 * One building's coming week, worked now from the stock on hand: how much it makes and how good. It runs on the state it is given
 * and does not finish the week's books, so give it a copy. `grade`: what each unit of it is like.
 */
export function workAhead(s: GameState, f: Facility): { made: number; grade: Grade } {
  const tick = s.tick + 1, needs = weeklyNeeds(s, tick);
  s.flows = s.early?.flows ?? {};
  for (const x of s.facilities) if (x.buildTicksLeft === 1) x.buildTicksLeft = 0;
  setWorkValue(s);
  const was = s.flows[f.recipe]?.produced ?? 0;
  const out = runFacility(s, f, tunedRecipes()[f.recipe], tick, new Map(), needs, new Map(needs), new Map(), parTargets(s, tick));
  return { made: (s.flows[f.recipe]?.produced ?? 0) - was, grade: out ?? { quality: f.lastQuality } };
}

// 2-4. Sourcing, production and maintenance.
function produce(run: Run, tick: number): void {
  const s = run.c;
  const T = tunedRecipes();
  const needs = run.needs = plannedNeeds(s, tick);
  const parts = parParts(s, tick);
  const par = run.par;
  const pool = run.pool, local = run.local;
  const needLeft = new Map(needs);
  // 2-3. Sourcing: top storable inputs up to par.
  const own = run.own = ownOutput(s, tick);
  for (const [id, need] of needs) {
    if (!RECIPES[id].storable) continue;
    const h = holdingOf(s, id);
    const mine = Math.min(own.get(id) ?? 0, need);
    // A computer-run company that makes its own input still buys it where another company offers better value,
    // and gives a player's offer the sale at equal value. Its own buildings then sit idle and shrink.
    let yielded = 0;
    if (s.ai && mine > 0) {
      const ask = policyOf(s, id).askPrice;
      const q = s.facilities.find((x) => x.recipe === id)?.lastQuality ?? K.aiQualityCap;
      if (ask !== undefined) {
        const ownScore = ask / (RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, q));
        for (const { lot, score } of offerIndex?.list(id, undefined) ?? []) {
          const c = activeRuns![lot.seller].c;
          if (!lot.used && c !== s && score <= ownScore * (c.ai ? 1 - K.aiSwitchEdge : 1 + K.playerTieEdge)) yielded += lot.left;
        }
        yielded = Math.min(yielded, mine);
      }
    }
    const all = [...(parts.get(id) ?? [])], order = stocksBySales(s) ? null : restock(s, id, all, h.qty + mine, false);
    const want = order ? order.reduce((a, [, n]) => a + n, 0) : Math.max(0, (par.get(id) ?? 0) - h.qty - mine) + yielded;
    if (want > 0) {
      // Each building type buys its share under its own price and quality limits.
      const stat = { skipped: 0 };
      let got = 0;
      (order ?? splitOrder(want, all)).forEach(([recipe, w]) => {
        const g = buy(s, id, w, buyLimitOf(s, recipe, id), stat, mainCity(s, recipe));
        putStock(s, id, g, mainCity(s, recipe));
        got += g.qty;
      });
      if (got < want && h.qty < Math.min(need, par.get(id) ?? 0))
        s.exceptions.push(stat.skipped > 0
          ? { level: 'warn', role: 'CPO', text: `${RECIPES[id].name} supply short · our limits ruled out ${stat.skipped} offer${stat.skipped === 1 ? '' : 's'}`, note: 'Our max price or min Q passed over offers that could have filled the order. Raise the price, lower the Q, or accept the shortfall.', product: id }
          : { level: 'warn', role: 'CPO', text: `${RECIPES[id].name} supply short`, note: unpaid.get(s)?.goods.has(id) ? 'Cash ran out before our order was filled.' : 'Other companies, the OpsX and the import desk could not fill our order this week.', product: id });
    }
  }

  // 4. Production and maintenance, upstream tiers first.
  // A computer-run company that makes a service it also uses stands aside where another company offers better value,
  // and gives a player the custom at equal value: it makes less itself and buys the rest.
  serviceYield = null;
  if (s.ai) for (const [id, need] of needs) {
    if (RECIPES[id].storable || isConsumerProduct(id) || !(own.get(id) ?? 0)) continue;
    const ask = policyOf(s, id).askPrice;
    if (ask === undefined) continue;
    const flat = RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY';
    const ownScore = ask / (flat ? 1 : qualityMult(id, s.facilities.find((x) => x.recipe === id)?.lastQuality ?? K.aiQualityCap));
    let others = 0;
    for (const r of activeRuns ?? []) {
      const c = r.c;
      if (c === s) continue;
      const fs = c.facilities.filter((x) => x.recipe === id && x.buildTicksLeft === 0 && !x.paused);
      if (!fs.length) continue;
      const q = fs[0].lastQuality ?? K.marketQuality;
      const score = sellUnitPrice(c, id, q) / (flat ? 1 : qualityMult(id, q));
      if (score <= ownScore * (c.ai ? 1 - K.aiSwitchEdge : 1 + K.playerTieEdge)) for (const x of fs) others += capacityOf(x, tick);
    }
    if (others > 0) (serviceYield ??= new Map()).set(id, Math.min(need, others));
  }
  for (const f of inWorkOrder(s)) {
    // Closed for retooling: the crew is paid at the week's close, and nothing is bought, made, worn or repaired.
    if (f.retool) { runFacility(s, f, T[f.recipe], tick, pool, needs, needLeft, local, par); continue; }
    equip(s, f);
    subscribe(s, f);
    rentUpgradeSeats(s, f);
    runFacility(s, f, T[f.recipe], tick, pool, needs, needLeft, local, par, run.studied, run.open);
    expireMachines(s, f);
    maintain(s, f);
    wearSoil(f, f.lastUtil, tick, soilWearOf(s));
    tendSoil(s, f);
    if (!s.ai && f.machines) {
      wornSoon(s, f);
      const near = f.machines.filter((m) => m.n > 0 && m.q < K.machineWarnQ).reduce((a, m) => a + m.n, 0);
      if (near > 0) s.exceptions.push({ level: 'warn', role: 'COO', facilityId: f.id,
        text: `${RECIPES[f.recipe].facilityName} has ${machinesSaid(near)} machine${machinesSaid(near) === '1' ? '' : 's'} near the end of ${machinesSaid(near) === '1' ? 'its' : 'their'} life`,
        note: 'It carries fewer hours each week and wears faster the lower it gets. At nothing it breaks for good. Upkeep only slows this: trade it in for a new one, or set the building to replace machines under a quality.' });
    }
    if (f.machines && usesMachines(f.recipe) && f.buildTicksLeft === 0 && machineCount(f) < normalMachines(f.recipe, f.level) * countOf(f) - 0.01) {
      const have = machineCount(f), norm = normalMachines(f.recipe, f.level) * countOf(f), want = f.machineWant ?? 0;
      s.exceptions.push({ level: have < 0.01 ? 'bad' : 'warn', role: 'COO', facilityId: f.id,
        text: `${RECIPES[f.recipe].facilityName} has ${have < 0.01 ? 'no machines' : `${machinesSaid(have)} of ${machinesSaid(norm)} machines`}`,
        note: want <= have + 0.01
          ? have < 0.01 ? `A building goes up empty and makes nothing without machines. Set how many it should hold: ${norm} carry a normal crew.`
            : `It is set to hold fewer machines than its crew needs, so part of the crew has none to work on. Set it to hold ${norm} to carry a normal crew.`
          : 'It could not buy the machines it is set to hold: cash ran short, or no offer met its machine quality and max price.' });
    }
    if (f.buildTicksLeft === 0 && !f.paused && f.lastUtil < 0.85 && f.lastNote) {
      const demand = f.lastNote.startsWith('Limited');
      // What a lab does not do has no price.
      if (isLab(f.recipe)) s.exceptions.push({ level: 'warn', role: 'CTO', facilityId: f.id, text: `${RECIPES[f.recipe].facilityName} at ${Math.round(f.lastUtil * 100)}% · ${f.lastNote.toLowerCase()}`,
        note: f.researching ? lackedCash(s, f) ? 'Cash did not pay for enough of an input, so the lab stood idle part of the week.' : 'An input ran out, so the lab stood idle part of the week.' : 'Its crew is paid with nothing to work on. Choose the product it researches, or pause it.' });
      else {
      const lost = -valueOf(Math.round(capacityOf(f, tick) * (1 - f.lastUtil)), priceOf(s, f.recipe));
      s.exceptions.push({ level: 'warn', role: demand ? 'CMO' : 'CPO', facilityId: f.id, amount: lost, perWeek: true,
        text: `${RECIPES[f.recipe].facilityName} at ${Math.round(f.lastUtil * 100)}% · ${demand ? 'weak demand' : f.lastNote.toLowerCase()}`,
        note: demand ? (sellsLocally(f.recipe) ? `Households in ${s.cities?.[f.city ?? 0]?.name ?? 'this city'} buy no more at our price. Cut the price or the crew.` : 'Buyers take less at our ask. Cut the price or the crew.') : lackedCash(s, f) ? 'Cash did not pay for enough of an input, so the line stood idle part of the week.' : 'An input ran out, so the line stood idle part of the week.' });
      }
    }
    if (f.buildTicksLeft === 0 && !f.paused && (f.laborFill ?? 1) < 0.98)
      s.exceptions.push({ level: 'warn', role: 'CHRO', facilityId: f.id,
        text: `${RECIPES[f.recipe].facilityName} short of Employees · ${Math.round((f.laborFill ?? 1) * 100)}% hired`,
        note: `${s.cities?.[f.city ?? 0]?.name ?? 'The city'} has too few people available to hire. Build elsewhere or automate.` });
    if (f.buildTicksLeft === 0 && usesMachines(f.recipe) && !f.machines && f.condition < f.maintFloor - 0.02)
      s.exceptions.push({ level: 'warn', role: 'COO', facilityId: f.id,
        text: `${RECIPES[f.recipe].facilityName} cond. ${Math.round(f.condition * 100)}% < ${Math.round(f.maintFloor * 100)}% floor`,
        note: 'Repairs could not reach the upkeep level: cash ran short, or no parts on offer met this building\'s machine quality and max price. Worn machines lower quality and wear faster the lower they get; at nothing they break for good.' });
  }
}

/** One seller of a service in a city: what it has left to sell, and how many shoppers it draws. */
export interface ServiceOffer { unit: number; quality: number; left: number; draw: number; /** Left out: it has none that counts. */ prestige?: number; /** Previews only: what the shares leave over goes to the others first. */ last?: boolean }
/**
 * One income group of a city spends its money for one service. It goes to the best offer first, by price for the quality as the group values it, and offers
 * within the tie band share its custom by what they draw, prestige included. `sellTo` sells at most that many milli-units, takes the money off the group's budget and the units off the offer.
 */
export function shopForService<O extends ServiceOffer>(id: ProductId, offers: O[], g: Pick<HouseholdGroup, 'wealth' | 'budget'>, sellTo: (o: O, want: number) => void): void {
  const care = careOf(g.wealth);
  // Offers come in the order of their companies, and the sort keeps that order among equals.
  const ranked = offers.map((o) => ({ o, score: o.unit / worthOf(id, o.quality, care) })).sort((a, b) => a.score - b.score);
  for (let a = 0; a < ranked.length && (g.budget[id] ?? 0) > 0;) {
    let b = a + 1;
    while (b < ranked.length && ranked[b].score - ranked[a].score <= K.priceTieBand * ranked[a].score) b++;
    const able = ranked.slice(a, b).map((x) => x.o).filter((o) => o.left > 0);
    const draw = (o: O): number => o.draw * (o.prestige === undefined ? 1 : prestigeDraw(o.prestige, g.wealth));
    const total = able.reduce((x, o) => x + draw(o), 0), pot = g.budget[id] ?? 0;
    if (total > 0) for (const o of able) sellTo(o, Math.floor(((pot * draw(o)) / total) * 1000 / o.unit));
    // Whatever the shares left unspent goes to whoever still has some to sell.
    for (const o of able) if (!o.last) sellTo(o, o.left);
    for (const o of able) if (o.last) sellTo(o, o.left);
    a = b;
  }
}

/**
 * Households shop: first for goods, then for services. Services sell only where they are made. In each city every income group, richest
 * first, has a budget for each of them and takes the best offer first: the lowest price for the quality, where quality counts for more
 * the better off the group is. So a seller with a lower ask sells first, and the same budget buys more from it.
 */
function clearHouseholds(s: GameState, runs: Run[], tick: number): void {
  const econ = economyOf(s);
  s.offered = {};
  // The buildings that had a week of sales to be judged by.
  const judged = new Set<Facility>();
  clearGoods(s, runs, tick, judged);
  interface Offer extends ServiceOffer { r: number; h: Holding; took: number; sold: number }
  for (const id of CONSUMER_PRODUCTS) {
    if (RECIPES[id].storable) continue;
    const offers = econ.map((): Offer[] => []);
    runs.forEach((run, r) => {
      const p = run.pool.get(id);
      if (!p || p.qty <= 0) return;
      for (const [key, made] of run.local) {
        const [city, pid] = key.split(':');
        if (pid !== id || made <= 0) continue;
        const left = Math.min(made, p.qty);
        // More shoppers pass a shop in a busier district.
        offers[Number(city)].push({ r, h: p, left, unit: sellUnitPriceIn(run.c, id, p.quality, Number(city)), quality: p.quality, draw: left * trafficOf(run.c, id, Number(city)), took: 0, sold: 0,
          prestige: hasQuality(id) ? jointPrestige(run.c, storesAt(run.c, id, Number(city)), tick, p.quality) : undefined });
      }
    });
    if (!offers.some((o) => o.length)) continue;
    s.offered[id] = offers.flat().reduce((a, o) => a + o.left, 0);
    econ.forEach((e, city) => {
      // The city's going price follows what was really paid there, or what was asked if nothing sold, restated at standard quality.
      const paid = { qty: 0, norm: 0 }, asked = { n: 0, sum: 0 };
      for (const o of offers[city]) { asked.n += o.left; asked.sum += (o.left * o.unit) / stdMult(id, o.quality); }
      const cap = Math.floor((e.budget[id] ?? 0) * K.maxHouseholdShare);
      for (const g of e.groups ?? []) shopForService(id, offers[city], g, (o, want) => {
        const c = runs[o.r].c, q = Math.min(want, o.left, o.h.qty, Math.floor((Math.min(g.budget[id] ?? 0, cap - o.took) * 1000) / o.unit));
        if (q <= 0) return;
        const revenue = valueOf(q, o.unit);
        const slice = takeHeld(c, id, o.h, q, city);
        post(c.ledger, { cash: revenue, revenue: -revenue }, c.cf, 'operating');
        if (slice.cost) post(c.ledger, { cogs: slice.cost, inventory: -slice.cost });
        const fl = flowOf(c, id);
        fl.sold += q; fl.revenue += revenue; fl.avgPrice = o.unit; noteSale(fl, id, revenue, slice.quality);
        o.left -= q; o.sold += q; o.took += revenue; g.budget[id] = (g.budget[id] ?? 0) - revenue;
        runs[o.r].revenue += revenue;
        e.sold[id] = (e.sold[id] ?? 0) + q;
        e.spent[id] = (e.spent[id] ?? 0) + revenue;
        paid.qty += q; paid.norm += revenue / stdMult(id, slice.quality);
        const sl = runs[o.r].soldLocal; sl[`${city}:${id}`] = (sl[`${city}:${id}`] ?? 0) + q;
      });
      // What each of its houses in town served was of one quality.
      for (const o of offers[city]) if (o.sold > 0 && o.prestige !== undefined) for (const f of storesAt(runs[o.r].c, id, city)) if (capacityOf(f, tick) > 0) { prestigeWeek(runs[o.r].c, f, tick, { std: o.quality, sold: true }); judged.add(f); }
      if (runs.length < 2) return;
      const row = ((s.market.cityPrice ??= {})[id] ??= econ.map(() => priceOf(s, id)));
      const seen = paid.qty > 0 ? (paid.norm * 1000) / paid.qty : asked.n > 0 ? asked.sum / asked.n : undefined;
      if (seen !== undefined) row[city] = Math.max(1, Math.round((row[city] ?? priceOf(s, id)) + K.realPriceBlend * (seen - (row[city] ?? priceOf(s, id)))));
    });
  }
  restPrestige(runs, tick, judged);
}

/** One seller of a good to households: a company's stores of one format in one city, or a maker selling direct. `r` is the company's place in the week's list. */
export interface GOffer { r: number; store?: ProductId; home: number; everywhere: boolean; unit: number; quality: number; relief: number; reach: number; weight: number; cap?: { left: number; part?: number }; basis: number;
  /** How well thought of the seller is. Left out: it draws nobody more or less, and the ordinary price limit holds. */ prestige?: number;
  /** Goods a store clears. They draw no more than their floor space: no prestige, no busy street, no signs and no campaigns. */ clear?: boolean }
/** The prestige with which a maker sells a good straight to homes: that of its buildings that ship there. */
const makersPrestige = (c: GameState, id: ProductId, quality: number, tick: number): number | undefined => (hasQuality(id) ? jointPrestige(c, c.facilities.filter((f) => f.recipe === id && homeSeller(f) === 'direct'), tick, quality) : undefined);
const openStore = (c: GameState, store: ProductId, city: number): Facility | undefined => c.facilities.find((x) => x.recipe === store && (x.city ?? 0) === city && x.buildTicksLeft === 0 && !x.retool);
/** How many shoppers each good of a store draws by its shelf space alone. */
const plainDraw = (store: ProductId, open: number): number => open * storeThroughput(store) / 1000 / merchOf(store).length;
/** How many shoppers a company's stores of one format draw to each of their goods in a city: their shelf space (`open`), better stores and passers-by counting for more. */
function storeDraw(c: GameState, store: ProductId, city: number, open: number, f: Facility | undefined): number {
  const sq = f?.lastQuality || K.marketQuality;
  return plainDraw(store, open) * (0.5 + sq / 100) * (f && featureLive(f, 'signage') ? 1 + FEATURE_RULES.signageLift : 1) * trafficOf(c, store, city);
}
/** One income group of a city spends its money for one good among the sellers it can reach. `sellTo` makes a sale for up to that much money, takes it off the group's budget and returns what was spent. */
export function shopAround<O extends GOffer>(id: ProductId, going: number, offers: O[], g: Pick<HouseholdGroup, 'wealth' | 'budget'>, city: number, cityBudget: number, lift: number[], sellTo: (o: O, money: number) => number): void {
  const b0 = g.budget[id] ?? 0;
  if (b0 <= 0) return;
  const afford = (K.affordBase + K.affordPerWealth * g.wealth) * going;
  const care = careOf(g.wealth);
  const able = offers.filter((o) => (o.everywhere || o.home === city) && o.unit <= afford).map((o) => {
    const willing = willingAt(id, o.unit / (going * stdMult(id, o.quality)) - 1, o.relief, o.prestige === undefined ? 1 : priceRoom(o.prestige));
    const draw = o.prestige === undefined ? 1 : prestigeDraw(o.prestige, g.wealth);
    return { o, willing, taken: 0, room: willing * o.reach * b0, weight: (o.store ? o.weight : K.directReach * cityBudget) * willing * (o.clear ? 1 : 1 + lift[o.r]) * draw, score: o.unit / worthOf(id, o.quality, care) };
  }).filter((x) => x.willing > 0);
  if (!able.length) return;
  const share = (set: typeof able, pot: number): void => {
    const total = set.reduce((a, x) => a + x.weight, 0);
    if (total <= 0 || pot <= 0) return;
    for (const x of set) x.taken += sellTo(x.o, Math.min(x.room - x.taken, (pot * x.weight) / total));
  };
  // Foot traffic first: some of the money is spent wherever the shoppers already are.
  share(able, b0 * K.convenienceShare);
  // The rest compares prices for the quality. The best deal draws the most, and a dearer seller keeps
  // a share that shrinks fast with the gap. Money a full or empty store could not take is offered round again.
  const best = able.reduce((a, x) => Math.min(a, x.score), Infinity);
  for (const x of able) x.weight *= Math.pow(best / x.score, K.priceSensitivity);
  for (let pass = 0; pass < 4 && (g.budget[id] ?? 0) > 0; pass++) share(able, g.budget[id] ?? 0);
}

/**
 * Households shop for goods. Each income group in each city has money for each good and can buy it
 * from a store in town, from an online store, or straight from a maker. A group skips what it cannot
 * afford, and fewer of its shoppers accept a price the further it sits above the going rate for that
 * quality, down to nobody at the product's limit. Part of the money goes where the shoppers already
 * are (shelf space, store quality, and for the better off its prestige); the rest is split by the same foot traffic weighted by how good
 * each price is for the quality as that group values it. Poor groups weigh price, rich groups weigh quality. Prestige also moves the
 * limit itself. What a store clears is one more offer of that store, at the clearance price and without any of its advantages.
 */
function clearGoods(s: GameState, runs: Run[], tick: number, judged: Set<Facility>): void {
  const econ = economyOf(s);
  // Shelf space each store opened this week. All its goods share it.
  interface Shelf { f: Facility; store: ProductId; city: number; open: number; left: number; part?: number; /** Taken by the good being cleared now. */ clearing?: number; std?: number; low?: ProductId; sold: Partial<Record<ProductId, [number, number]>>; cleared: Partial<Record<ProductId, Cleared>> }
  const stockOf = (r: number, id: ProductId): number => forShelf(runs[r].c, id, runs[r].par);
  const shelves = runs.map((run, r) => [...run.open].filter(([, n]) => n > 0).map(([id, open]): Shelf => {
    const f = run.c.facilities.find((x) => x.id === id)!, seen = shelfStandard(run.c, f, (g) => stockOf(r, g));
    dropToStandard(run.c, f, seen.std);
    return { f, store: f.recipe, city: f.city ?? 0, open, left: open, ...seen, sold: {}, cleared: {} };
  }));
  const direct = new Map<Facility, { units: number; quality: number }>();
  s.shelf ??= {};
  linkRealm(s);
  for (const id of CONSUMER_PRODUCTS) {
    if (!RECIPES[id].storable) continue;
    const going = shelfGoing(s, id);
    const ref = shelfRef(id);
    const stock = (r: number): number => stockOf(r, id);
    for (const x of shelves.flat()) delete x.clearing;
    const offers: (GOffer & { cap?: Shelf })[] = [];
    runs.forEach((run, r) => {
      const c = run.c, h = c.inv[id];
      if (!h || stock(r) <= 0) return;
      const maker = makes(c, id);
      const wholesale = maker ? sellUnitPrice(c, id, h.quality) : (h.cost * 1000) / Math.max(1, h.qty);
      for (const store of storesFor(id)) for (const cap of shelves[r]) {
        if (cap.store !== store) continue;
        const { f, city } = cap, offer = { r, store, home: city, everywhere: shipsEverywhere(store), quality: h.quality, reach: 1, cap, basis: wholesale };
        if (clears(f, id, h.quality)) offers.push({ ...offer, unit: clearanceUnitPrice(c, f, id, h.quality), relief: 0, weight: plainDraw(store, cap.open), clear: true });
        else offers.push({ ...offer, unit: shelfUnitPrice(c, id, store, city), relief: priceRelief(c, f), weight: storeDraw(c, store, city, cap.open, f), prestige: prestigeOf(f) });
      }
      if (maker && policyOf(c, id).sell && directOn(c, id))
        offers.push({ r, home: originsOf(c, id)[0] ?? 0, everywhere: true, unit: directUnitPrice(c, id, h.quality, originsOf(c, id)[0] ?? 0), quality: h.quality, relief: 0, reach: K.directReach, weight: 0, basis: wholesale, prestige: makersPrestige(c, id, h.quality, tick) });
    });
    const lift = runs.map((run) => brandLiftOf(run.c, id));
    let soldQty = 0, soldStd = 0;
    const sellTo = (o: (typeof offers)[number], city: number, g: { budget: Partial<Record<ProductId, number>> }, money: number): number => {
      const run = runs[o.r], c = run.c, h = c.inv[id]!;
      let q = Math.min(Math.floor((Math.min(money, g.budget[id] ?? 0) * 1000) / o.unit), stock(o.r));
      if (o.cap && o.store) {
        // What is cleared gets no more of the floor than an even part, so that it does not keep the goods on the shelf from selling.
        const space = o.clear ? Math.min(o.cap.left, o.cap.open / merchOf(o.store).length - (o.cap.clearing ??= 0)) : o.cap.left;
        q = Math.min(q, Math.floor((Math.max(0, space) * storeThroughput(o.store)) / ref));
      }
      if (q <= 0) return 0;
      const revenue = valueOf(q, o.unit);
      // A store sells from its own city; a direct sale ships from the nearest stock to the customer.
      const taken = takeStock(c, id, q, o.store ? o.home : city);
      const slice = taken.lot;
      payHaul(c, taken);
      post(c.ledger, { cash: revenue, revenue: -revenue }, c.cf, 'operating');
      if (slice.cost) post(c.ledger, { cogs: slice.cost, inventory: -slice.cost });
      const fl = flowOf(c, id);
      if (o.store) {
        // Shelf space is counted in whole thousandths, with the part-thousandths carried to the next sale. Rounding
        // each small sale up used to cost a store that sells in many small lots a third of its shelves.
        const exact = (q * ref) / storeThroughput(o.store) + (o.cap!.part ?? 0);
        const used = Math.floor(exact);
        o.cap!.part = exact - used;
        o.cap!.left = Math.max(0, o.cap!.left - used);
        if (o.clear) { o.cap!.clearing! += (q * ref) / storeThroughput(o.store); const x = (o.cap!.cleared[id] ??= { units: 0, revenue: 0 }); x.units += q; x.revenue += revenue; }
        else { const x = (o.cap!.sold[id] ??= [0, 0]); x[0] += q; x[1] += revenue; }
        const margin = revenue - valueOf(q, o.basis);
        fl.retail = (fl.retail ?? 0) + q; fl.retailRevenue = (fl.retailRevenue ?? 0) + revenue;
        const sf = flowOf(c, o.store);
        sf.sold += used; sf.revenue += revenue; sf.norm = (sf.norm ?? 0) + margin;
        // A store pays selling overhead on what it adds, not on the goods passing through it.
        run.revenue += Math.max(0, margin);
        const sl = run.soldLocal;
        sl[`${o.home}:${o.store}`] = (sl[`${o.home}:${o.store}`] ?? 0) + used;
        sl[`m:${o.store}:${id}`] = (sl[`m:${o.store}:${id}`] ?? 0) + q;
        econ[o.home].sold[o.store] = (econ[o.home].sold[o.store] ?? 0) + used;
        if (o.everywhere) shipToHome(c, id, q, o.home);
      } else {
        // Selling direct: parcels, plus the order handling, returns and service a store would have done.
        fl.sold += q; fl.revenue += revenue; fl.avgPrice = o.unit; noteSale(fl, id, valueOf(q, o.basis), slice.quality);
        run.revenue += revenue;
        run.soldLocal[`d:${id}`] = (run.soldLocal[`d:${id}`] ?? 0) + q;
        if (hasQuality(id)) for (const f of c.facilities) if (f.recipe === id && homeSeller(f) === 'direct') {
          const x = direct.get(f) ?? { units: 0, quality: 0 };
          direct.set(f, { units: x.units + q, quality: (x.quality * x.units + slice.quality * q) / (x.units + q) });
        }
        shipToHome(c, id, q, o.home);
        const handling = Math.round(revenue * K.directHandlingShare);
        if (handling > 0) post(c.ledger, { sga: handling, cash: -handling }, c.cf, 'operating');
      }
      g.budget[id] = (g.budget[id] ?? 0) - revenue;
      econ[city].sold[id] = (econ[city].sold[id] ?? 0) + q;
      econ[city].spent[id] = (econ[city].spent[id] ?? 0) + revenue;
      soldQty += q; soldStd += revenue / stdMult(id, slice.quality);
      return revenue;
    };
    econ.forEach((e, city) => {
      const cityBudget = e.budget[id] ?? 0;
      for (const g of e.groups ?? []) {
        shopAround(id, going, offers, g, city, cityBudget, lift, (o, money) => sellTo(o, city, g, money));
      }
    });
    if (soldQty > 0) s.shelf[id] = (s.shelf[id] ?? going) * (1 - K.shelfBlend) + ((soldStd * 1000) / soldQty) * K.shelfBlend;
    s.offered![id] = runs.reduce((a, _, r) => a + stock(r), 0);
  }
  // A store uses power, packaging and services only for the shelf space that sold, and is as busy as that.
  const T = tunedRecipes();
  // What a store sells is the shelf space it used, so that is what a licence on its format is paid for. They take their turns as makers do.
  // A company's stores of one format in a city work as one: they take their supplies together.
  interface Shop { run: Run; c: GameState; store: ProductId; city: number; mine: Shelf[]; used: number; studied?: { research: number; paid: number } }
  const shops = runs.flatMap((run, r) => {
    const by = new Map<string, Shop>();
    for (const x of shelves[r]) {
      const key = `${x.city}:${x.store}`, shop = by.get(key) ?? { run, c: run.c, store: x.store, city: x.city, mine: [], used: 0 };
      shop.mine.push(x); shop.used += x.open - x.left;
      by.set(key, shop);
    }
    return [...by.values()];
  });
  for (const run of licences?.open.size ? buyersInLine(runs, tick, 'inputs') : []) for (const shop of shops) if (shop.run === run) shop.studied = licensed(run.c, shop.store, shop.used, tick);
  for (const { c, store, city, mine, used, studied } of shops) {
    const t = T[store];
    const total = mine.reduce((a, x) => a + capacityOf(x.f, tick), 0);
    const { research, paid } = studied ?? { research: researchQuality(c, store), paid: 0 };
    let cost = 0, value = paid, qCost = 0, qSum = 0;
    if (used > 0) for (const i of t.inputs) {
      if (i.optional) continue;
      const need = Math.max(1, Math.round(used * i.qty));
      const held = RECIPES[i.productId].storable ? takeStock(c, i.productId, need, city) : undefined;
      if (held) payHaul(c, held);
      const got = held ? held.lot : buy(c, i.productId, need, buyLimitOf(c, store, i.productId), undefined, undefined, true);
      cost += got.cost;
      value += valueOf(got.qty, priceOf(c, i.productId));
      if (RECIPES[i.productId].qualityModel !== 'QUALITYLESS_CAPACITY') { const w = valueOf(got.qty, RECIPES[i.productId].referenceUnitPriceCents); qCost += w; qSum += w * got.quality; }
    }
    if (cost > 0) post(c.ledger, { cogs: cost, inventory: -cost });
    flowOf(c, store).produced += used;
    const w = qualityWeightsOf(store);
    for (const x of mine) {
      const f = x.f, here = capacityOf(f, tick), sold = x.open - x.left, part = used > 0 ? sold / used : here / total;
      f.lastUtil = sold / here;
      if (!f.lastNote && x.left > x.open * 0.25) f.lastNote = 'Shelf space went unused: too little stock, or shoppers bought elsewhere';
      const q = withResearch(c, store, 100 * ((w.input ?? 0) * (qCost > 0 ? qSum / qCost / 100 : 0.5) + (w.machinery ?? 0) * K.machineQualityFixed + (w.labor ?? 0) * laborSkill(c, f.recipe, f.stance)
        + ((w.deposit ?? 0) + (w.fertility ?? 0) + (w.nodeFit ?? 0) + (w.capitalOrAlignment ?? 0)) * f.site), research);
      f.lastQuality = c.ai ? Math.max(0, q - rivalQualityGap(store)) : q;
      const site = sitePnlOf(f);
      site.materials += Math.round(value * part);
      site.output += valueOf(Math.round(used * part), Math.round(priceOf(c, store) * qualityMult(store, f.lastQuality)));
      wearMachines(f, f.lastUtil, machineWearOf(c));
      prestigeWeek(c, f, tick, { std: x.std, low: x.low, sold: Object.keys(x.sold).length > 0 }); judged.add(f);
      if (!c.ai) noteShelfSales(f, x.sold, x.cleared);
    }
  }
  // Makers that sold straight to homes are judged by what they sold.
  runs.forEach((run) => { for (const f of run.c.facilities) { const x = direct.get(f); if (x) { prestigeWeek(run.c, f, tick, { std: x.quality, sold: true }); judged.add(f); } } });
}
/** A week in which a building has sold nothing to households takes a little of its prestige. Those that have had their week are left alone. */
function restPrestige(runs: Run[], tick: number, judged: Set<Facility>): void {
  for (const { c } of runs) for (const f of c.facilities) if (f.prestige && !judged.has(f)) { prestigeWeek(c, f, tick, { sold: false }); if (!c.ai && f.prestige.cleared) noteShelfSales(f, {}, {}); }
}

/** Stock of a good a maker keeps back for the companies that buy it, so that the government and the outside book do not take it first. */
function keptForCompanies(run: Run, id: ProductId): number {
  const c = run.c, k = `x:${id}`;
  let cap = 0;
  for (const f of c.facilities) if (f.recipe === id) cap += capacityOf(f, c.tick + 1);
  return Math.floor(Math.max(c.lastLocal?.[k] ?? 0, run.soldLocal[k] ?? 0) * K.customGrowth + cap * K.customStart);
}
/**
 * The most the government pays for a unit of this quality: a little over what makers of it get today, and never more than the
 * outside book or the import desk would make of it, so that a good with one maker cannot be sold to it at any price.
 */
export function governmentCeiling(s: GameState, id: ProductId, quality: number): number {
  const going = priceOf(s, id), ref = RECIPES[id].referenceUnitPriceCents;
  return Math.floor(Math.min(K.govCeilingOverGoing * going * makerPremium(s, id), K.govCeilingOverRef * ref, K.importMarkup * going, K.importMarkup * ref) * stdMult(id, quality));
}
/**
 * The government buys for each city from what companies have left once companies, stores and households have bought: best price
 * for the quality first, freight counted, and nothing over its ceiling. The money is household saving that would otherwise leave
 * the game. These sales move no market price.
 */
function governmentBuys(s: GameState, runs: Run[], tick: number): void {
  const econ = economyOf(s), gov = s.gov!, week = (gov.week = {} as NonNullable<Government['week']>);
  const basket = Object.entries(GOVERNMENT_BASKET) as [ProductId, number][], all = basket.reduce((a, [, w]) => a + w, 0);
  const budgets = econ.map(governmentBudget);
  for (const e of econ) e.govBought = {};
  interface Offer { run: Run; city: number; left: number; unit: number; quality: number }
  for (const [id, weight] of basket) {
    const offers: Offer[] = [];
    for (const run of runs) {
      const c = run.c, h = c.inv[id];
      if (!h || h.qty <= 0 || !policyOf(c, id).sell || !makes(c, id)) continue;
      const spare = h.qty - (run.par.get(id) ?? 0) - keptForCompanies(run, id), unit = sellUnitPrice(c, id, h.quality);
      if (spare <= 0 || unit > governmentCeiling(s, id, h.quality)) continue;
      placeOf(c, id).forEach((n, city) => {
        const left = Math.floor((spare * Math.min(n, h.qty)) / h.qty);
        if (left > 0) offers.push({ run, city, left, unit, quality: h.quality });
      });
    }
    // The cities take turns at going first.
    if (offers.length) for (let k = 0; k < econ.length; k++) {
      const to = (k + tick) % econ.length;
      let money = Math.floor((budgets[to] * weight) / all);
      const ranked = offers.filter((o) => o.left > 0).map((o) => { const freight = freightPerUnit(s, id, o.city, to); return { o, freight, score: (o.unit + freight) / stdMult(id, o.quality) }; }).sort((a, b) => a.score - b.score);
      const take = ({ o, freight }: (typeof ranked)[number], most: number): void => {
        let q = Math.min(o.left, Math.floor((Math.min(most, money) * 1000) / (o.unit + freight)));
        while (q > 0 && valueOf(q, o.unit) + valueOf(q, freight) > money) q--;
        const cost = valueOf(q, o.unit), carried = valueOf(q, freight);
        if (q <= 0 || cost <= 0) return;
        const fl = sellStock(o.run, id, q, o.unit, o.city);
        fl.gov = (fl.gov ?? 0) + q;
        noteHaul(s, carried, id, o.city, to);
        o.left -= q; money -= cost + carried;
        gov.purchases = (gov.purchases ?? 0) + cost; gov.purchaseFreight = (gov.purchaseFreight ?? 0) + carried;
        const w = (week[id] ??= { qty: 0, paid: 0, freight: 0 });
        w.qty += q; w.paid += cost; w.freight += carried;
        econ[to].govBought![id] = (econ[to].govBought![id] ?? 0) + cost + carried;
      };
      for (let a = 0; a < ranked.length && money > 0;) {
        let b = a + 1;
        while (b < ranked.length && ranked[b].score - ranked[a].score <= K.priceTieBand * ranked[a].score) b++;
        // At equal value players are served first, sharing by what they have; then the others do the same.
        const group = drawPeople(ranked.slice(a, b), (x) => x.o.run), people = group.filter((x) => !x.o.run.c.ai);
        const share = (among: typeof group): void => {
          const total = among.reduce((n, x) => n + x.o.left, 0), pot = money;
          if (total > 0) for (const x of among) take(x, (pot * x.o.left) / total);
        };
        if (new Set(people.map((x) => x.o.run)).size > 1) share(people);
        for (const x of people) take(x, money);
        share(group);
        for (const x of group) take(x, money);
        a = b;
      }
    }
  }
}

/**
 * Companies sell to each other. What every company bought of a product this week is the custom;
 * makers fill it cheapest ask first, sharing it when their asks are within the tie band. Anything
 * a maker of a non-household product has left can still go to the outside book, as before.
 * Returns how much of each service companies bought from companies.
 */
function clearExchange(s: GameState, runs: Run[]): Partial<Record<ProductId, number>> {
  const matched: Partial<Record<ProductId, number>> = {};
  const T = tunedRecipes();
  s.wanted = {};
  s.offered ??= {};
  interface Offer { r: number; h: Holding; left: number; unit: number; score: number }
  for (const id of ALL_PRODUCT_IDS) {
    // Shelf space is used by the store that opened it, never traded.
    if (isStore(id) || isLab(id)) continue;
    const consumer = isConsumerProduct(id);
    const storable = RECIPES[id].storable;
    // What companies bought through the exchange is matched to sellers here; stock bought straight from a company already changed hands.
    let use = 0, direct = 0;
    for (const run of runs) { const fl = run.c.flows[id]; if (fl) { use += fl.bought - (fl.direct ?? 0); direct += fl.direct ?? 0; } }
    const offers: Offer[] = [];
    runs.forEach((run, r) => {
      const c = run.c;
      const h = storable ? c.inv[id] : run.pool.get(id);
      if (!h || h.qty <= 0 || (storable && !policyOf(c, id).sell)) return;
      const left = storable ? h.qty - (run.par.get(id) ?? 0) : h.qty;
      if (left <= 0) return;
      const unit = sellUnitPrice(c, id, h.quality);
      offers.push({ r, h, left, unit, score: unit / (RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, h.quality)) });
    });
    const households = consumer ? s.econ?.reduce((a, e) => a + (e.demand[id] ?? 0), 0) ?? 0 : 0;
    if (use + direct > 0 || households > 0) s.wanted[id] = households + use + direct;
    if (!offers.length) continue;
    const offeredAll = offers.reduce((a, o) => a + o.left, 0);
    offers.sort((a, b) => a.score - b.score || a.r - b.r);
    const sellTo = (o: Offer, want: number, outside: boolean): number => {
      const c = runs[o.r].c;
      const q = Math.min(want, o.left, o.h.qty);
      if (q <= 0) return 0;
      const revenue = valueOf(q, o.unit);
      const slice = takeHeld(c, id, o.h, q);
      post(c.ledger, { cash: revenue, revenue: -revenue }, c.cf, 'operating');
      if (slice.cost) post(c.ledger, { cogs: slice.cost, inventory: -slice.cost });
      const fl = flowOf(c, id);
      fl.sold += q; fl.revenue += revenue; fl.avgPrice = o.unit; noteSale(fl, id, revenue, slice.quality);
      o.left -= q;
      runs[o.r].revenue += revenue;
      if (!outside) {
        const sl = runs[o.r].soldLocal;
        if (sellsLocally(id)) {
          // Spread over the cities this company makes it in, by capacity.
          const sites = c.facilities.filter((f) => f.recipe === id && f.buildTicksLeft === 0);
          const total = sites.reduce((a, f) => a + capacityOf(f, c.tick + 1), 0);
          for (const f of sites) { const k = `${f.city ?? 0}:${id}`; sl[k] = (sl[k] ?? 0) + (total > 0 ? Math.floor((q * capacityOf(f, c.tick + 1)) / total) : 0); }
        } else sl[`x:${id}`] = (sl[`x:${id}`] ?? 0) + q;
      }
      return q;
    };
    // Stored goods were bought straight from sellers' stock; only what cannot be stored is matched here.
    let remaining = storable ? 0 : use;
    for (let a = 0; a < offers.length && remaining > 0;) {
      let b = a + 1;
      while (b < offers.length && offers[b].score - offers[a].score <= K.priceTieBand * offers[a].score) b++;
      const group = drawPeople(offers.slice(a, b), (o) => runs[o.r]);
      const total = group.reduce((x, o) => x + o.left, 0);
      const pot = remaining;
      for (const o of group) remaining -= sellTo(o, Math.floor((pot * o.left) / total), false);
      for (const o of group) if (remaining > 0) remaining -= sellTo(o, remaining, false);
      a = b;
    }
    if (!storable && use > remaining) matched[id] = use - remaining;
    // Stock kept back for the companies that buy from us, so the outside book does not take it first.
    const hold = new Map<Offer, number>();
    const held = (o: Offer): number => {
      if (!storable) return 0;
      return keptForCompanies(runs[o.r], id);
    };
    if (!consumer && outsideBuys(s, id)) {
      for (const o of offers) {
        const c = runs[o.r].c;
        // Computer-run makers of government goods stay the size of the government's orders: the outside book would take twenty times as much.
        if (c.ai && GOVERNMENT_SUPPLIED.has(id)) continue;
        const keep = hold.set(o, held(o)).get(o)!;
        sellTo(o, Math.max(0, Math.min(reach(c, id, T[id].depthMilli), o.left - keep)), true);
      }
    }
    if (storable) s.offered[id] = offers.reduce((a, o) => a + Math.max(0, o.left - (hold.get(o) ?? 0)), 0);
    else if (!consumer) s.offered[id] = offeredAll;
    // Sales to the outside book are custom too, so a maker that sells everything abroad is not read as a glut.
    let soldAll = 0;
    for (const run of runs) soldAll += run.c.flows[id]?.sold ?? 0;
    if (soldAll > (s.wanted[id] ?? 0)) s.wanted[id] = soldAll;
  }
  return matched;
}

/**
 * Stores top up the goods they sell once the week's production is in, each format under its own price
 * and quality limits. When makers have less than the stores want, the stores take turns in small lots,
 * so no company empties the market because it happens to be first in line.
 */
function stockShelves(runs: Run[], tick: number): void {
  const wants: { run: Run; id: ProductId; store: ProductId; left: number }[] = [];
  for (const run of buyersInLine(runs, tick, 'shelves')) for (const [id, by] of shelfTargets(run.c, tick)) {
    const have = (run.c.inv[id]?.qty ?? 0) - (run.par.get(id) ?? 0);
    for (const [store, want] of restock(run.c, id, [...by], have, true)) wants.push({ run, id, store, left: want });
  }
  // What makers have to spare of each good, against what all the stores want of it.
  const spare: Partial<Record<ProductId, number>> = {}, wanted: Partial<Record<ProductId, number>> = {};
  for (const w of wants) {
    wanted[w.id] = (wanted[w.id] ?? 0) + w.left;
    if (spare[w.id] === undefined) {
      let n = 0;
      for (const run of runs) { const c = run.c, h = c.inv[w.id]; if (h && makes(c, w.id) && policyOf(c, w.id).sell) n += Math.max(0, h.qty - (run.par.get(w.id) ?? 0) - directReserve(c, w.id)); }
      spare[w.id] = n;
    }
  }
  // First everyone takes the same share of what they want; then whatever is left goes round in turn.
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < wants.length; i++) {
    const w = wants[(i + tick) % wants.length];
    if (w.left <= 0) continue;
    // A computer-run store will not stock what it could only sell far above the going price.
    const lim = w.run.c.ai ? { maxValue: priceOf(w.run.c, w.id) * K.aiStoreBuyOver } : buyLimitOf(w.run.c, w.store, w.id);
    const share = pass === 0 ? Math.min(1, spare[w.id]! / Math.max(1, wanted[w.id]!)) : 1;
    const short = w.run.c.creditWeek?.short ?? 0, bare = unpaid.get(w.run.c), was = bare?.cents ?? 0, got = buy(w.run.c, w.id, Math.ceil(w.left * share), lim, undefined, mainCity(w.run.c, w.store));
    // What the first pass could not pay for is asked for again in the second, which counts it.
    if (pass === 0 && w.run.c.creditWeek) w.run.c.creditWeek.short = short;
    if (pass === 0 && bare) bare.cents = was;
    putStock(w.run.c, w.id, got, mainCity(w.run.c, w.store));
    offerIndex?.refresh(w.id, w.run.at);
    w.left -= got.qty;
  }
  // Tell a company whose shelves stay thin for lack of money, not for lack of goods.
  const flagged = new Set<GameState>();
  for (const w of wants) {
    const c = w.run.c;
    if (flagged.has(c) || w.left <= 0 || inReach(c) >= valueOf(w.left, priceOf(c, w.id)) / 4) continue;
    flagged.add(c);
    c.exceptions.push({ level: 'bad', role: 'CFO', product: w.store, text: `${RECIPES[w.store].name} cannot pay for stock`,
      note: 'The shelves are thin because cash and credit have run out. A store needs money for about two weeks of goods on top of its building.' });
  }
}

/** Half-saturating effect of remembered campaigns against the size of the good's market: 0 with none, toward 1 with a lot. */
function brandPull(s: GameState, id: ProductId, brand: number): number {
  const market = (s.econ ?? []).reduce((a, e) => a + (e.budget[id] ?? 0), 0) * K.brandScale;
  return brand <= 0 || market <= 0 ? 0 : brand / (brand + market);
}
/** How much a company's own marketing lifts its foot traffic for a good, measured against what it can sell of it in a week. */
export function brandLiftOf(c: GameState, id: ProductId): number {
  const brand = c.brand?.[id] ?? 0;
  if (brand <= 0) return 0;
  let reach = 0;
  for (const f of c.facilities) if (isStore(f.recipe) && merchOf(f.recipe).includes(id)) reach += (capacityOf(f, c.tick + 1) / 1000) * storeThroughput(f.recipe) / merchOf(f.recipe).length;
  if (makes(c, id) && directOn(c, id)) reach += K.directReach * (c.econ ?? []).reduce((a, e) => a + (e.budget[id] ?? 0), 0);
  return reach > 0 ? (K.brandSellerLift * brand) / (brand + K.brandOwnScale * reach) : 0;
}
/**
 * Companies buy the ad campaigns they ordered and expense them. Campaigns are remembered for a while:
 * they pull shoppers to that seller for the good, and all sellers' campaigns together raise how much of
 * the household need the good fills.
 */
function runCampaigns(s: GameState, runs: Run[], tick: number): void {
  const total: Partial<Record<ProductId, number>> = {};
  for (const run of buyersInLine(runs, tick, 'campaigns')) {
    const c = run.c;
    for (const id of Object.keys(c.policy) as ProductId[]) {
      const budget = c.policy[id]!.adBudget ?? 0;
      if (budget <= 0 || !isConsumerProduct(id) || !RECIPES[id].storable) continue;
      const got = buy(c, 'C1', Math.floor((budget * 1000) / buyUnitPrice(c, 'C1')));
      if (got.cost <= 0) continue;
      post(c.ledger, { sga: got.cost, inventory: -got.cost });
      (c.brand ??= {})[id] = (c.brand[id] ?? 0) + Math.round(got.cost * (0.5 + got.quality / 100) * (1 + execEffect(c, 'CMO', 'advertising')));
    }
    for (const id of Object.keys(c.brand ?? {}) as ProductId[]) total[id] = (total[id] ?? 0) + c.brand![id]!;
  }
  s.adLift = {};
  for (const id of Object.keys(total) as ProductId[]) s.adLift[id] = K.brandNeedLift * brandPull(s, id, total[id]!);
}

// 5. Sales of everything households do not buy, then 6. accruals and closes.
function close(run: Run, tick: number): void {
  const s = run.c;
  const l = s.ledger;
  const { needs, own, pool, pretaxBefore } = run;
  let revenue = run.revenue;
  for (const id of ALL_PRODUCT_IDS) {
    const h = s.inv[id];
    if (!h || h.qty <= 0 || !policyOf(s, id).sell) continue;
    const reserve = run.par.get(id) ?? 0;
    const surplus = h.qty - reserve;
    if (surplus > 0 && !isConsumerProduct(id) && !run.joint) revenue += sell(s, id, h, surplus);
    const weekly = own.get(id) ?? 0;
    if (weekly > 0 && h.qty - reserve > weekly * (4 + Math.max(0, ...s.facilities.filter((f) => f.recipe === id).map(extraStockWeeks))))
      s.exceptions.push({ level: 'warn', role: 'CMO', product: id, amount: h.cost,
        text: `${RECIPES[id].name} unsold · ${Math.round((h.qty - reserve) / weekly)} wk of output`,
        note: 'Stock is piling up at our ask. Cash is tied up until it sells.' });
  }
  // A computer-run maker of a service sold to companies was as busy as the work that found a taker, and all its sites shared that work. What is left
  // over is delivered next week, so counted as it was done it would read as a full week for ever, and the maker would go on growing.
  if (s.ai) for (const id of new Set(s.facilities.map((f) => f.recipe))) {
    if (RECIPES[id].storable || isConsumerProduct(id) || isStore(id)) continue;
    const sites = s.facilities.filter((f) => f.recipe === id), all = sites.reduce((a, f) => a + capacityOf(f, tick), 0);
    const taken = sites.reduce((a, f) => a + capacityOf(f, tick) * f.lastUtil, 0) - (pool.get(id)?.qty ?? 0);
    for (const f of sites) f.lastUtil = all > 0 ? Math.max(0, taken) / all : 0;
  }
  for (const [id, p] of pool) {
    if (p.qty > 0 && !isConsumerProduct(id) && !isStore(id) && !run.joint) revenue += sell(s, id, p, p.qty);
    if (p.qty > 0) {
      // Unsold work keeps its inputs: they are used for next week's customers instead of being lost. Wages were paid in full.
      const w = ((s.wip ??= {})[id] ??= { qty: 0, cost: 0, quality: p.quality });
      addTo(w, p);
      s.exceptions.push({ level: 'info', role: 'CMO', product: id, text: `${RECIPES[id].name} had spare capacity`, note: 'Staff were paid for work nobody bought. The supplies for it carry over to next week.' });
    } else if (p.cost > 0) post(l, { cogs: p.cost, inventory: -p.cost });
  }
  // Supplies held for a service we no longer run are written off.
  for (const id of Object.keys(s.wip ?? {}) as ProductId[]) {
    const w = s.wip![id]!;
    if (w.qty > 0 && s.facilities.some((f) => f.recipe === id && f.buildTicksLeft === 0 && !f.paused)) continue;
    if (w.cost > 0) post(l, { cogs: w.cost, inventory: -w.cost });
    delete s.wip![id];
  }
  for (const id of Object.keys(s.inv) as ProductId[]) if (s.inv[id]!.qty <= 0 && s.inv[id]!.cost === 0) { delete s.inv[id]; if (s.invAt) delete s.invAt[id]; }

  // 6. Weekly accruals.
  let wages = 0;
  // Computerized buildings carry less admin: part of their payroll is left out of what overhead is charged on.
  let adminRelief = 0;
  for (const f of s.facilities) { const w = weeklyWages(f); wages += w; sitePnlOf(f).wages += w; adminRelief += w * (f.compLive ?? 0) * FEATURE_RULES.computerAdminCut; }
  const docks = terminalsOf(s);
  for (const t of docks) { const w = terminalWages(t); wages += w; if (t.last) t.last.wages = w; }
  if (wages) post(l, { wages, cash: -wages }, s.cf, 'operating');
  payExecutives(s, wages);
  const cu = complexity(s);
  s.lastAdminRate = cu.adminRate;
  const baseSga = s.facilities.length + docks.length > 0 ? K.sgaFixedWeekly + Math.round(revenue * K.sgaRevenueShare) : 0;
  const sga = baseSga + Math.round((wages - adminRelief + baseSga) * cu.adminRate);
  if (sga) post(l, { sga, cash: -sga }, s.cf, 'operating');

  let dep = 0;
  let propertyTax = 0;
  for (const f of s.facilities) {
    if (f.buildTicksLeft > 0) continue;
    let d: number;
    if (f.machines) {
      // Each machine group runs its own five-year clock; what is left of the book is the shell, on twenty years.
      let cost = 0, charged = 0;
      d = 0;
      for (const m of f.machines) {
        const c = Math.round((m.v ?? 0) * m.n);
        const md = Math.max(0, Math.min(c - (m.d ?? 0), Math.ceil(c / K.machineDepreciationTicks)));
        cost += c; charged += m.d ?? 0;
        m.d = (m.d ?? 0) + md;
        d += md;
      }
      const shell = Math.max(0, f.book - cost), shellDep = Math.max(0, f.accumDep - charged);
      d += Math.max(0, Math.min(shell - shellDep, Math.ceil(shell / K.depreciationTicks)));
      d = Math.min(d, f.book - f.accumDep);
    } else d = Math.min(f.book - f.accumDep, Math.ceil(f.book / K.depreciationTicks));
    // A mine's deposit is also written down as it is dug.
    d = Math.min(f.book - f.accumDep, d + takeDepletion(f));
    f.accumDep += d;
    dep += d;
    const pt = Math.round(((f.book + (f.land?.cost ?? 0)) * K.propertyTaxRate) / K.ticksPerYear);
    propertyTax += pt;
    sitePnlOf(f).depreciation += d;
    sitePnlOf(f).propertyTax += pt;
  }
  if (dep) post(l, { depreciation: dep, accumDep: -dep });
  if (propertyTax) post(l, { propertyTax, taxesPayable: -propertyTax });
  chargeTerminals(s);
  chargeLand(s);

  const interest = Math.round((-l.revolver * (K.baseRate + creditSpread(s))) / K.ticksPerYear) // capital-markets: the rating sets the spread
    + Math.round((-l.overdraft * (K.baseRate + K.overdraftSpread)) / K.ticksPerYear);
  if (interest) post(l, { interest, cash: -interest }, s.cf, 'operating');
  if (s.taxLoan.ticksLeft > 0 && l.taxLoan < 0) {
    const { interest: i, principal } = loanWeek(-l.taxLoan, s.taxLoan);
    post(l, { interest: i, cash: -i }, s.cf, 'operating');
    post(l, { taxLoan: principal, cash: -principal }, s.cf, 'financing');
    s.taxLoan.ticksLeft--;
  }

  absenceWeek(s);
  researchWriteDown(s);
  acquisitionWeek(s); // capital-markets: the loan and goodwill of a takeover
  bondWeek(s, tick); // capital-markets: bond interest, coupons and repayments

  accrueIncomeTax(s, pretaxBefore);

  sweepCash(s);
  creditWarnings(s, run.revolverBefore);
  s.tick = tick;

  // Periodic closes.
  if (s.tax.graceTicksLeft > 0) {
    s.tax.graceTicksLeft--;
    if (s.tax.graceTicksLeft === 0 && l.taxesDuePriorYear < 0) {
      const due = -l.taxesDuePriorYear;
      const fee = Math.round(due * K.taxLoanFee);
      post(l, { taxesDuePriorYear: due, interest: fee, taxLoan: -(due + fee) });
      s.tax.ytdPretax -= fee;
      s.taxLoan = { ticksLeft: K.taxLoanTicks, rate: K.baseRate + K.taxLoanSpread };
      s.exceptions.push({ level: 'bad', role: 'CFO', amount: due + fee, text: 'Unpaid tax became a Government Tax Loan', note: `It now amortises over ${K.taxLoanTicks} weeks with a ${Math.round(K.taxLoanFee * 100)}% fee added.` });
    }
  }
  closeTaxYear(s, tick);
  const month = (s.monthSales ??= {});
  for (const id of Object.keys(s.flows) as ProductId[]) {
    const { sold, revenue: got } = s.flows[id]!;
    if (!sold && !got) continue;
    const x = (month[id] ??= { units: 0, revenue: 0 });
    x.units += sold; x.revenue += got;
  }
  closeMonth(s, tick);
  closeAbsence(s, tick);

  if (l.taxesDuePriorYear < 0)
    s.exceptions.push({ level: s.tax.graceTicksLeft <= 4 ? 'bad' : 'warn', role: 'CFO', amount: -l.taxesDuePriorYear,
      text: `Q1 tax due in ${s.tax.graceTicksLeft} wk`, note: `Pay within ${s.tax.graceTicksLeft} weeks or it becomes a loan.` });
  if (l.overdraft < 0) s.exceptions.push({ level: 'bad', role: 'CFO', amount: -l.overdraft, text: 'Overdraft at penalty interest', note: 'Cash and the credit line ran out. Raise cash or cut costs.' });
  else if (l.cash < -(l.taxesPayable + l.taxesDuePriorYear))
    s.exceptions.push({ level: 'info', role: 'CFO', amount: -(l.taxesPayable + l.taxesDuePriorYear) - l.cash, text: 'Cash is below taxes owed', note: 'Part of the tax bill is already spent. Plan how to cover it.' });
  const weekCost = new Map<ProductId, number>();
  if (!s.ai) for (const f of s.facilities) {
    const now = sitePnlOf(f), was = f.pnlPrev ?? zeroSitePnl();
    weekCost.set(f.recipe, (weekCost.get(f.recipe) ?? 0) + (now.materials - was.materials) + (now.wages - was.wages) + (now.maintenance - was.maintenance) + (now.depreciation - was.depreciation) + (now.propertyTax - was.propertyTax) + ((now.rent ?? 0) - (was.rent ?? 0)));
    if (isLab(f.recipe) && f.researching && f.buildTicksLeft === 0 && !f.paused) spentOnResearch(s, f.researching, labCosts(now) - labCosts(was));
    f.pnlPrev = { ...now };
  }
  if (!s.ai) for (const id of new Set(s.facilities.map((f) => f.recipe))) {
    const fl = s.flows[id];
    if (isStore(id) || !fl || (fl.produced <= 0 && fl.sold <= 0)) continue;
    const q = s.facilities.find((f) => f.recipe === id && f.lastQuality)?.lastQuality ?? K.marketQuality;
    const log = ((s.salesLog ??= {})[id] ??= []);
    log.push({ tick, offset: askOffsetOf(s, id), price: sellUnitPrice(s, id, q), market: priceOf(s, id), made: fl.produced, sold: fl.sold, cost: fl.produced > 0 ? Math.round(((weekCost.get(id) ?? 0) * 1000) / fl.produced) : 0 });
    if (log.length > K.ticksPerYear) log.splice(0, log.length - K.ticksPerYear);
  }
  if (!s.ai) { learningStep(s, tick); studyStep(s); retoolStep(s); }
  const rank = { bad: 0, warn: 1, info: 2 };
  s.exceptions.sort((a, b) => rank[a.level] - rank[b.level]);
  assertBalanced(l);
  if (s.ai && s.history.length > K.rivalCloses + 1) s.history.splice(1, s.history.length - K.rivalCloses - 1); // the start of its books stays
}

export function advanceTick(s: GameState): void {
  const tick = s.tick + 1;
  // Sales made since the last tick belong to this week's list. Goods made ahead go back, to be made in the ordinary way.
  s.trades = companiesOf(s).flatMap((c) => c.early?.trades ?? []);
  beginDeals(s);
  for (const c of companiesOf(s)) takeBackBatches(c);
  if (Object.keys(s.market.price).length === 0) refreshPricesFor(s);
  haulBook(s);
  linkRealm(s);
  if (s.researchLots) closeAuctions(s);
  sellHoldingsOfFrozen(s);
  entryStep(s);
  carrierStep(s);
  for (const r of computersOf(s)) rivalStep(r);
  // Automatic stocking goes by what its player could see before the week began.
  for (const c of humansOf(s)) if (!c.frozen) setBySuggestion(c);
  const runs = runningOf(s).map(begin), still = humansOf(s).filter((c) => c.frozen).map(standStill);
  populationStep(s);
  migrationStep(s);
  ownerWeek(s);
  // Jobs, wages and household demand for the week, from today's prices and every company's staffing.
  refreshEconomy(s);
  const realmNeeds: Partial<Record<ProductId, number>> = {};
  for (const run of runs) for (const [id, n] of weeklyUse(run.c, tick)) realmNeeds[id] = (realmNeeds[id] ?? 0) + n;
  s.realmNeeds = realmNeeds;
  const makers: Partial<Record<ProductId, true>> = {};
  for (const r of computersOf(s)) for (const f of r.facilities) makers[f.recipe] = true;
  s.realmMakers = makers;
  s.realmSites = realmSitesOf(runningOf(s), s.cities?.length ?? 1);
  linkRealm(s);
  for (const run of runs) { setStartingStock(run.c, tick); run.par = parTargets(run.c, tick); }
  planHaul(s, runs.map((r) => r.c), tick);
  weeklyDraw(runs, tick, 'sales', (r) => keyOf(r.c)).forEach((r, i) => { r.draw = i; });
  activeRuns = runs; offerIndex = indexOffers(runs); tradeLog = s.trades; licences = { open: openLicences(runs.map((r) => r.c), tick), runs };
  try {
    try {
      for (const run of buyersInLine(runs, tick, 'inputs')) { produce(run, tick); offerIndex.refreshAll(run.at); }
      stockShelves(runs, tick);
      runCampaigns(s, runs, tick);
    } finally { activeRuns = null; offerIndex = null; tradeLog = []; serviceYield = null; }
    groundStep(s);
    for (const run of runs) run.joint = runs.length > 1;
    clearHouseholds(s, runs, tick);
  } finally { licences = null; }
  for (const run of runs) { noteStock(run.c, run.soldLocal, tick); stockNotes(run.c, tick); }
  governmentBuys(s, runs, tick);
  const matched = runs.length > 1 ? clearExchange(s, runs) : {};
  // Freight paid this week goes to the carriers that had the capacity; the public carrier takes the rest.
  settleHaul(s, runs, still);
  for (const run of runs) {
    // In a week in which no company bought a service at all, such as a realm's first, a computer-run maker of it has not lost its custom.
    if (run.c.ai) for (const f of run.c.facilities) { const key = `x:${f.recipe}`, had = run.c.lastLocal?.[key]; if (had && !RECIPES[f.recipe].storable && !(s.wanted?.[f.recipe])) run.soldLocal[key] ??= had; }
    run.c.lastLocal = run.soldLocal;
  }
  // How full the realm's computer-run makers of each good really ran last week, against their best-case capacity,
  // smoothed over about a year. They price on it together, so one falling behind does not price itself out.
  {
    const T = tunedRecipes(), full: Partial<Record<ProductId, number>> = {}, made: Partial<Record<ProductId, number>> = {};
    for (const c of computersOf(s)) {
      const seen = new Set<ProductId>();
      for (const f of c.facilities) if (f.buildTicksLeft === 0 && !f.paused && RECIPES[f.recipe].storable) { full[f.recipe] = (full[f.recipe] ?? 0) + T[f.recipe].capacityMilli * countOf(f) * levelScale(f.level) * (f.climateFit ?? 1); seen.add(f.recipe); }
      for (const id of seen) made[id] = (made[id] ?? 0) + (c.flows[id]?.produced ?? 0);
    }
    const rate = (s.market.runRate ??= {});
    for (const id of Object.keys(full) as ProductId[]) {
      const now = Math.min(1.5, (made[id] ?? 0) / Math.max(1, full[id]!));
      rate[id] = (rate[id] ?? K.aiPlanUtil) + (now - (rate[id] ?? K.aiPlanUtil)) / K.ticksPerYear;
    }
  }
  for (const run of still) frozenWeek(run, tick);
  for (const run of runs) close(run, tick);
  researchWeek(s, tick, new Map(runs.filter((r) => r.studied.size > 0).map((r) => [r.c, r.studied])));
  closeTraded(s, matched, tick);
  // Land: empty plots left too long go back to the city, then the week's use sets next week's prices and rents.
  for (const c of humansOf(s)) if (!c.frozen) idleLandStep(c);
  recountLand(s);
  publishLand(s);
  capitalStep(s, tick, windUpPlayer); // capital-markets: pool, ratings, bonds and shares, after every company has closed and land is priced
  refreshPrices(s);
  endDeals(s);
  // These name an amount, which is at the prices of the week that starts.
  for (const c of humansOf(s)) if (!c.frozen) { usedNotes(c); researchNotes(s, c); }
}

function refreshPricesFor(s: GameState): void {
  refreshPrices(s);
  for (const id of ALL_PRODUCT_IDS) s.market.history[id] = [s.market.price[id]!];
}

export function advance(s: GameState, ticks: number): void {
  for (let i = 0; i < ticks; i++) advanceTick(s);
}
