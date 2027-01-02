/** Player commands. Each returns an error string, or null when it succeeded. */
import { RECIPES, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { FEATURES, FEATURE_RULES, costShareOf } from '../data/features.ts';
import type { FeatureId } from '../data/features.ts';
import { isConsumerProduct } from '../data/households.ts';
import type { DistrictId } from '../data/cities.ts';
import { LAND, homeDistrict, landUnits, roundUnits } from '../data/land.ts';
import { post, valueOf } from './ledger.ts';
import { ASK_OFFSET, LEAST_MARKUP, TOP_QUALITY, badCents, badChoice, badCity, badCredit, badFields, badNumber, badGood, badProduct, badStock, badSwitch, STOCK_TARGET, badUnitPrice, badRoyalty, badResearchQuality, orNull } from './validate.ts';
import { defaultTenure, quoteLand } from './districts.ts';
import { surveyCost } from './survey.ts';
import { growLand, landError, plotShortfall, releaseLand, settlePlot, takeLand, upgradeLandCost, writeOffFee } from './land.ts';
import { badPaying, pay } from './paying.ts';
import type { Paying } from './paying.ts';
import { disposeMachines, machineQuote } from './tick.ts';
import { addUsed, milliPerMachine, sellToDealer, takeOut, takeUsed, usedCount, weakestMachines, weeksListed } from './usedMachines.ts';
import { canResearch } from './research.ts';
import { coverageOf } from './licences.ts';
import { haulBook } from './carriers.ts';
import { freightPerUnit } from './economy.ts';
import { noteHaul } from './routes.ts';
import { humanNameRefusal, worldOf } from './realm.ts';
import { policyOf, zeroSitePnl } from './state.ts';
import type { Facility, GameState, Stance, StockTarget, Tenure } from './state.ts';
import { autoStockAllowed, holdsByTarget, mostStock, stockGoods, stockKey, stocksBySales } from './stock.ts';
import { dropCrop, isCrop, isExtraction, isRenewable, openDeposit, prospectCost, rollGrade, startProspect, POWER } from './physical.ts';
import { dividendRefusal } from './bonds.ts'; // capital-markets:
import { BLOCK, RETOOLING, dropFeature, plainSite } from './switching.ts';
import { entryTax, takeEntryTax } from './progression.ts';
import { injectForShares, isPublic, payDividendProRata } from './shares.ts'; // capital-markets:
import { NO_BETTER_MACHINE, betterMachine, machineAsk, usedAsk, usedTradeIn, countOf, usesMachines, bestCityFor, automationCost, automationOf, creditAvailable, marketValue, tradeInValue, machineCount, machineUnitCost, normalMachines, poolMachines, shellCost, upgradeCost, usesComputers, featureCost, featureFits, featureSlots, hasOptional, machineRoom } from './company.ts';
import { freightPartOf } from './executives.ts';

type Result = string | null;
const badStance = badChoice(Object.keys(K.stanceSkill));

/** Where a building stands and how it holds its land. Left out: its home district, bought if buying is allowed. */
export interface Site { district?: DistrictId; tenure?: Tenure }
/** What a new building costs before it can go up: its shell, and its land if that is bought. It goes up without machines: those are bought once it stands. */
export function nextBuildCost(s: GameState, recipe: ProductId, city = bestCityFor(s, recipe), site: Site = {}): number {
  const district = site.district ?? homeDistrict(recipe);
  const land = (site.tenure ?? defaultTenure()) === 'buy' ? quoteLand(s, city, district, landUnits(recipe, 1)).cost : 0;
  return shellCost(recipe, 1, s.facilities.length + 1, district) + land;
}

/** Puts up a building. With a `plotId` it goes on that plot: what the plot lacks is bought or rented, what is left over goes back to the city. */
export function build(s: GameState, recipe: ProductId, city?: number, opts: Site & { plotId?: number } & Paying = {}): Result {
  const wrong = badProduct(recipe) ?? (city === undefined ? null : badCity(s, city)) ?? badPaying(opts);
  if (wrong) return wrong;
  const def = RECIPES[recipe];
  const plot = opts.plotId === undefined ? undefined : s.plots?.find((p) => p.id === opts.plotId);
  if (opts.plotId !== undefined && !plot) return 'No such plot';
  const where = plot?.city ?? city ?? bestCityFor(s, recipe);
  if (!s.cities?.some((c) => c.id === where)) return 'No such city';
  const district = plot?.district ?? opts.district ?? homeDistrict(recipe), tenure = opts.tenure ?? defaultTenure();
  const bad = landError(s, where, district, tenure);
  if (bad) return bad;
  // Land surveyed for this kind of building comes with what was found on it.
  const find = plot?.find?.recipe === recipe ? plot.find : undefined;
  const need = landUnits(recipe, 1);
  const cost = shellCost(recipe, 1, s.facilities.length + 1, district);
  const total = cost + (plot ? plotShortfall(s, plot, need, tenure) : tenure === 'buy' ? quoteLand(s, where, district, need).cost : 0);
  const refused = pay(s, total, opts.credit);
  if (refused) return refused;
  const land = plot ? settlePlot(s, plot, need, tenure) : takeLand(s, where, district, need, tenure);
  post(s.ledger, { ppe: cost, cash: -cost }, s.cf, 'investing');
  const w = def.qualityWeights;
  const prospected = (w.deposit ?? 0) + (w.fertility ?? 0) > 0;
  const f: Facility = {
    id: s.nextFacilityId++, recipe, city: where, level: 1, staffPct: 100, automation: 0, extraMachines: 0, machines: usesMachines(recipe) ? [] : undefined, machineWant: 0, stance: 'standard', paused: false, condition: 1,
    // Only land is prospected. Capital fit and creative alignment (a lender, a lab, an agency, a studio) are not a roll of the
    // dice: a lucky lab used to earn twice the target for good. A location is chosen: its district sets how good it is.
    site: plainSite(recipe, district) ?? find?.grade ?? rollGrade(s, recipe), buildTicksLeft: K.buildTicks, book: cost, accumDep: 0, land,
    features: [], maintFloor: K.defaultUpkeep, useOptional: false, lastUtil: 0, lastQuality: 0, lastNote: '', pnl: zeroSitePnl(),
  };
  // A survey has already found this deposit; otherwise the prospecting roll also sets how much the deposit holds.
  openDeposit(s, f, find?.reserve);
  if (prospected && !find) f.unsurveyed = s.tick + LAND.unsurveyedWeeks;
  // What the survey cost goes with what it found: into a mine's deposit, written down as it is dug, or into a farm's own land
  // (into the building where the land is rented). A find that something else is built on is written off.
  const fee = find?.fee ?? 0;
  if (!fee) writeOffFee(s, plot?.find);
  else if (land.owned > 0 && !isExtraction(recipe)) { post(s.ledger, { land: fee, surveys: -fee }); land.cost += fee; }
  else { post(s.ledger, { ppe: fee, surveys: -fee }); f.book += fee; if (f.depositCost !== undefined) f.depositCost += fee; }
  s.facilities.push(f);
  if (!isLab(recipe)) policyOf(s, recipe).sell = true;
  return null;
}

export function upgrade(s: GameState, id: number, opts: Paying = {}): Result {
  const bad = badPaying(opts);
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (f.buildTicksLeft > 0) return 'Still under construction';
  if (f.retool) return RETOOLING;
  if (countOf(f) > 1) return BLOCK; // capital-markets:
  const cost = upgradeCost(s, f), total = cost + upgradeLandCost(s, f);
  const refused = pay(s, total, opts.credit);
  if (refused) return refused;
  growLand(s, f);
  post(s.ledger, { ppe: cost, cash: -cost }, s.cf, 'investing');
  // The part of the cost that grew the upgrades is theirs, so taking one out later writes off the right amount.
  const held = (f.features ?? []).filter((x) => !x.leaving);
  const shares = held.reduce((a, x) => a + costShareOf(x.id, f.recipe), 0);
  for (const x of held) x.v += Math.round((cost * costShareOf(x.id, f.recipe)) / (1 + shares));
  f.book += cost;
  f.level++;
  f.buildTicksLeft = K.upgradeTicks;
  return null;
}

/**
 * Puts an upgrade in one of a building's slots, optionally in place of one it holds. Either way it takes
 * FEATURE_RULES.buildTicks weeks, during which neither the new upgrade nor the one it replaces does anything.
 */
export function addFeature(s: GameState, id: number, feature: FeatureId, replace?: FeatureId, opts: Paying = {}): Result {
  const bad = badPaying(opts);
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (f.buildTicksLeft > 0) return 'Still under construction';
  if (f.retool) return RETOOLING;
  if (countOf(f) > 1) return BLOCK; // capital-markets:
  if (!Object.hasOwn(FEATURES, feature)) return 'No such upgrade';
  if (!featureFits(f.recipe, feature)) return 'This kind of building cannot use that upgrade';
  if (s.ai && feature === 'dedicatedLine') return 'Computer-run companies do not change their buildings, so they have nothing to give up for it';
  if (replace !== undefined && replace !== null && !Object.hasOwn(FEATURES, replace)) return 'No such upgrade to replace';
  const has = f.features ?? [];
  if (has.some((x) => x.id === feature && !x.leaving)) return 'Already installed';
  const out = replace ? has.find((x) => x.id === replace && !x.leaving) : undefined;
  if (replace && !out) return 'Nothing to replace';
  // A swap clears the old upgrade at once, which would let the building change specialization without waiting for the works.
  if (replace === 'dedicatedLine') return `The ${FEATURES.dedicatedLine.name} cannot be swapped. Take it out first, which takes ${FEATURE_RULES.buildTicks} weeks`;
  if (!out && has.length >= featureSlots(f.level)) return 'No free upgrade slot: expand the building or replace an upgrade';
  const cost = featureCost(s, f, feature);
  const refused = pay(s, cost, opts.credit);
  if (refused) return refused;
  post(s.ledger, { ppe: cost, cash: -cost }, s.cf, 'investing');
  f.book += cost;
  f.features ??= [];
  if (out) dropFeature(s, f, out);
  f.features.push({ id: feature, ticksLeft: FEATURE_RULES.buildTicks, v: cost });
  return null;
}
/** Takes an upgrade out. Its slot frees after FEATURE_RULES.buildTicks weeks; what it cost and has not been written down is lost. */
export function removeFeature(s: GameState, id: number, feature: FeatureId): Result {
  const f = s.facilities.find((x) => x.id === id);
  const x = f?.features?.find((y) => y.id === feature && !y.leaving);
  if (!f || !x) return 'No such upgrade';
  dropFeature(s, f, x);
  x.leaving = true;
  x.ticksLeft = FEATURE_RULES.buildTicks;
  f.features!.push(x);
  return null;
}
/** Buys one automation level: fewer work hours per unit for a capital cost. */
export function automate(s: GameState, id: number, opts: Paying = {}): Result {
  const bad = badPaying(opts);
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (f.buildTicksLeft > 0) return 'Still under construction';
  if (f.retool) return RETOOLING;
  if (countOf(f) > 1) return BLOCK; // capital-markets:
  if (automationOf(f) >= K.automationMaxLevel) return 'Already fully automated';
  const cost = automationCost(f.recipe, f.level);
  const refused = pay(s, cost, opts.credit);
  if (refused) return refused;
  post(s.ledger, { ppe: cost, cash: -cost }, s.cf, 'investing');
  f.book += cost;
  f.automation = automationOf(f) + 1;
  f.buildTicksLeft = K.automationTicks;
  return null;
}

/**
 * How many machines the building should hold. It buys up to that many at the week's close from the offers within its own
 * limits, so a new building makes nothing until this is set. Internal setting: applies from the upcoming tick.
 */
export function setMachineWant(s: GameState, id: number, want: number): Result {
  const bad = badNumber(want);
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (!usesMachines(f.recipe)) return 'A farm runs on its land and has no machines';
  if (!f.machines) return 'This building came with its machines';
  const room = machineRoom(f);
  if (want > room) return 'No room for more machines';
  f.machineWant = Math.max(0, Math.round(want));
  return null;
}
/** A building's own limits for the machines and parts it buys. Null clears a limit. Internal setting: applies from the next purchase. */
export function setMachineLimits(s: GameState, id: number, patch: { minQ?: number | null; maxPrice?: number | null }): Result {
  const bad = badFields(patch, { minQ: orNull(badNumber), maxPrice: orNull(badCents) });
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (patch.minQ !== undefined) { if (patch.minQ === null || patch.minQ <= 0) delete f.machineMinQ; else f.machineMinQ = Math.min(TOP_QUALITY, patch.minQ); }
  if (patch.maxPrice !== undefined) { if (patch.maxPrice === null || patch.maxPrice <= 0) delete f.machineMaxPrice; else f.machineMaxPrice = Math.round(patch.maxPrice); }
  return null;
}
/** The quality under which a building trades its machines in for new ones by itself. 0 = never; null = back to the default. Internal setting. */
export function setReplaceBelow(s: GameState, id: number, q: number | null): Result {
  const bad = orNull(badNumber)(q);
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (!f.machines) return 'This building came with its machines';
  if (q === null) delete f.replaceBelowQ; else f.replaceBelowQ = Math.min(TOP_QUALITY, Math.max(0, Math.round(q)));
  return null;
}
/**
 * Trades in this many of a building's weakest machines for new ones at the coming week's close. Each is given up only
 * when a better one was bought within the building's limits, and the dealer's price for the old one comes off the cost.
 * Refused while none of those on offer would do for the weakest. A building under construction for longer than the coming week is not asked: its order waits.
 */
export function replaceMachines(s: GameState, id: number, count: number): Result {
  const bad = badNumber(count);
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (!f.machines || machineCount(f) < 0.01) return 'No machine to replace';
  if (Math.round(count) > 0 && f.buildTicksLeft <= 1) {
    const q = Math.min(...f.machines.filter((m) => m.n > 1e-9).map((m) => m.q)), quote = machineQuote(s, f, false);
    if (!betterMachine(quote, q)) return NO_BETTER_MACHINE;
  }
  f.replaceNow = Math.max(0, Math.min(Math.ceil(machineCount(f)), Math.round(count)));
  return null;
}

/** capital-markets: takes this many buildings out of a block that came with a takeover, with their part of everything in it. */
function splitBlock(s: GameState, f: Facility, count: number): Facility {
  const share = count / countOf(f), part: Facility = { ...f, id: s.nextFacilityId++, count, pnl: zeroSitePnl(), pnlPrev: undefined };
  const cut = (n: number): number => Math.floor(n * share);
  for (const k of ['book', 'accumDep', 'depositCost', 'depletionDue', 'reserve', 'reserve0'] as const) if (f[k] !== undefined) { part[k] = cut(f[k]!); f[k]! -= part[k]!; }
  part.machines = f.machines?.map((m) => ({ ...m, n: m.n * share, d: cut(m.d ?? 0) }));
  f.machines?.forEach((m, i) => { m.n -= part.machines![i].n; m.d = (m.d ?? 0) - part.machines![i].d!; });
  part.crop = f.crop?.map((l) => ({ ...l, qty: cut(l.qty), cost: cut(l.cost) }));
  f.crop?.forEach((l, i) => { l.qty -= part.crop![i].qty; l.cost -= part.crop![i].cost; });
  if (f.land) { part.land = { ...f.land, owned: 0, cost: 0, rented: roundUnits(f.land.rented * share) }; f.land.rented = roundUnits(f.land.rented - part.land.rented); } // a block only ever rents
  if (f.prospect) { part.prospect = { ...f.prospect, reserve: cut(f.prospect.reserve), cost: cut(f.prospect.cost ?? 0) }; f.prospect.reserve -= part.prospect.reserve; f.prospect.cost = (f.prospect.cost ?? 0) - part.prospect.cost!; }
  f.count = countOf(f) - count;
  if (f.reserveSites !== undefined) { part.reserveSites = count; f.reserveSites = f.count; }
  if (f.machineWant) f.machineWant *= 1 - share;
  s.facilities.push(part);
  return part;
}
/**
 * What a sale loses on a building that went up on ground nobody had surveyed, for a year: the price of the search it did without.
 * Otherwise putting farms up, looking at the soil and selling the poor ones would be a cheaper survey with no limit to it.
 */
export function searchOwed(s: GameState, f: Facility): number { return f.unsurveyed !== undefined && s.tick < f.unsurveyed ? surveyCost(f.recipe) : 0; }
/** Sells a building: the shell at a discount to its market value, the machines at resale value, and its land back to the city. A lease just ends. */
export function divest(s: GameState, id: number, /** capital-markets: how many of a block's buildings; left out, all. */ count?: number): Result {
  const whole = s.facilities.find((x) => x.id === id);
  if (!whole) return 'No such facility';
  if (count !== undefined && !(Number.isInteger(count) && count >= 1 && count <= countOf(whole))) return 'Enter how many of the buildings to sell';
  const f = count !== undefined && count < countOf(whole) ? splitBlock(s, whole, count) : whole, i = s.facilities.indexOf(f);
  const net = f.book - f.accumDep;
  // The buyer pays for what is there today: the shell at a discount to its market value, the machines at their resale value.
  const mv = marketValue(s, f);
  const proceeds = Math.max(0, Math.round(mv.shell * K.divestRecovery) + mv.machines - searchOwed(s, f));
  post(s.ledger, { cash: proceeds, accumDep: f.accumDep, disposal: net - proceeds, ppe: -f.book }, s.cf, 'investing');
  releaseLand(s, f.city ?? 0, f.land);
  // Crops still in the ground go with the land.
  dropCrop(s, f);
  s.facilities.splice(i, 1);
  return null;
}

/**
 * Farm settings: the soil level to hold with chemicals (0 = none), the most to spend on them in a week (null = no cap),
 * and whether the fields rest in winter. Internal settings: they apply from the upcoming tick.
 */
export function setSoilCare(s: GameState, id: number, set: { floor?: number; cap?: number | null; winterFallow?: boolean }): Result {
  const bad = badFields(set, { floor: badNumber, cap: orNull(badCents), winterFallow: badSwitch });
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (!isCrop(f.recipe)) return 'Only farms have soil to care for';
  if (set.floor !== undefined) f.soilFloor = Math.min(1, Math.max(0, set.floor));
  if (set.cap !== undefined) { if (set.cap === null) delete f.chemCap; else f.chemCap = Math.max(0, Math.round(set.cap)); }
  if (set.winterFallow !== undefined) f.winterFallow = set.winterFallow;
  return null;
}

/**
 * Orders a search for a new deposit under a mine, well or quarry. It costs a share of the building's price, takes a few
 * weeks, and replaces the old deposit with whatever is found: this is the game's one dice roll. `auto` only sets whether
 * the building orders the search itself when the deposit runs low.
 */
export function prospect(s: GameState, id: number, auto?: boolean, opts: Paying = {}): Result {
  const wrong = badPaying(opts);
  if (wrong) return wrong;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (!isExtraction(f.recipe)) return 'This building has no deposit';
  if (isRenewable(f.recipe)) return 'This stock grows back by itself: take less and it recovers';
  if (auto !== undefined) { const bad = badSwitch(auto); if (bad) return bad; f.autoProspect = auto; return null; }
  if (f.buildTicksLeft > 0) return 'Still under construction';
  if (f.retool) return RETOOLING;
  if (f.prospect) return 'A search is already under way';
  const cost = prospectCost(f, s);
  const refused = pay(s, cost, opts.credit);
  if (refused) return refused;
  startProspect(s, f);
  return null;
}

/** The product a lab works on, or null for none. Changing it costs nothing, and what the company knows of each product stays. Internal setting. */
export function setResearch(s: GameState, id: number, product: ProductId | null): Result {
  const bad = orNull(badProduct)(product);
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (!isLab(f.recipe)) return 'Only labs do research';
  if (product !== null && !canResearch(product)) return `There is nothing to research about ${RECIPES[product].name}`;
  // What it did last week still counts for the product it was done on, and for no other (`coverageOf`).
  if (f.lastUtil > 0 && product !== (f.researching ?? null)) {
    const was = f.workedOn === undefined ? f.researching ?? null : f.workedOn;
    if (was === product) delete f.workedOn; else f.workedOn = was;
  }
  if (product === null) delete f.researching; else f.researching = product;
  return null;
}

const nothingToLicense = (product: ProductId): string => `There is no research on ${RECIPES[product].name} to license`;
/**
 * Offers others our research on a product for a royalty on each unit they make with it, in cents. Null ends the offer. It takes a lab that worked on the
 * product last week. Public quote: takes effect after the next tick's activation step.
 */
export function setRoyalty(s: GameState, product: ProductId, cents: number | null): Result {
  const bad = badProduct(product) ?? (canResearch(product) ? orNull(badRoyalty(product))(cents) : nothingToLicense(product));
  if (bad) return bad;
  if (s.ai) return 'Only a player can license research';
  if (cents !== null && coverageOf(s, product) <= 0) return `Only a company with a lab that worked on ${RECIPES[product].name} last week can license its research`;
  policyOf(s, product).pendingRoyalty = cents === null ? null : Math.round(cents);
  return null;
}
/**
 * As a maker of a product: the highest royalty a unit to pay for a licence on better research than ours, in cents, and the lowest research quality to accept.
 * `null` clears either, and without a highest royalty no licence is used. Internal setting: applies when the next tick resolves.
 */
export function setLicenceLimits(s: GameState, product: ProductId, limits: { maxRoyalty?: number | null; minQuality?: number | null }): Result {
  const bad = badProduct(product) ?? (canResearch(product) ? badFields(limits, { maxRoyalty: orNull(badRoyalty(product)), minQuality: orNull(badResearchQuality) }) : nothingToLicense(product));
  if (bad) return bad;
  if (s.ai) return 'Only a player can use a license';
  if (!s.facilities.some((f) => f.recipe === product || f.retool?.to === product)) return `We have no building that makes ${RECIPES[product].name}`;
  const p = policyOf(s, product);
  if (limits.maxRoyalty !== undefined) { if (limits.maxRoyalty === null) delete p.maxRoyalty; else p.maxRoyalty = Math.round(limits.maxRoyalty); }
  if (limits.minQuality !== undefined) { const q = Math.round(limits.minQuality ?? 0); if (q <= 0) delete p.minResearch; else p.minResearch = q; }
  return null;
}

/**
 * A power plant's peaker reserve: extra output at a higher fuel cost, switched in only while the city's going price is at
 * or above `minPrice` (cents per MWh). Internal setting: applies from the upcoming tick.
 */
export function setPeaker(s: GameState, id: number, on: boolean, minPrice?: number): Result {
  const bad = badSwitch(on) ?? (minPrice === undefined ? null : badUnitPrice(minPrice));
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (f.recipe !== POWER) return 'Only power plants have a peaker reserve';
  f.peaker = { on, minPrice: Math.max(0, Math.round(minPrice ?? f.peaker?.minPrice ?? RECIPES[POWER].referenceUnitPriceCents)) };
  return null;
}

export function configure(s: GameState, id: number, patch: Partial<Pick<Facility, 'staffPct' | 'stance' | 'paused' | 'maintFloor' | 'useOptional'>>): Result {
  const bad = badFields(patch, { staffPct: badNumber, stance: badStance, paused: badSwitch, maintFloor: badNumber, useOptional: badSwitch });
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (patch.useOptional && !hasOptional(f.recipe)) return 'This building has no optional inputs';
  const staffPct = patch.staffPct === undefined ? f.staffPct : Math.min(K.staffMaxPct, Math.max(0, Math.round(patch.staffPct))), stance = (patch.stance ?? f.stance) as Stance;
  if (f.retool && (staffPct !== f.staffPct || stance !== f.stance || patch.paused)) return RETOOLING;
  f.staffPct = staffPct;
  f.stance = stance;
  if (patch.paused !== undefined) f.paused = patch.paused;
  if (patch.maintFloor !== undefined) f.maintFloor = Math.min(1, Math.max(0, patch.maintFloor));
  if (patch.useOptional !== undefined) f.useOptional = patch.useOptional;
  return null;
}

/** What selling the most worn machine would bring in today, or null with none to sell. */
export function machineResaleValue(s: GameState, f: Facility): number | null {
  const m = f.machines?.filter((x) => x.n > 0).sort((a, b) => a.q - b.q)[0];
  if (!m) return null;
  return Math.round(tradeInValue(s, f, m.q) * Math.min(1, m.n));
}
/**
 * Sells one machine, the most worn first, to a dealer outside the realm for less than it is worth to keep. Its cost and
 * its share of the building's depreciation leave the books, the shortfall is a loss on disposal, and the building is set
 * to hold one machine fewer so that it is not bought again. With `count`, it sells that many in one go.
 */
export function sellMachine(s: GameState, id: number, count?: number): Result {
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  const m = f.machines?.filter((x) => x.n > 0).sort((a, b) => a.q - b.q)[0];
  if (!f.machines || !m) return 'No machine to sell';
  if (f.retool) return RETOOLING;
  if (count !== undefined) {
    const bad = badMachineCount(f, count);
    if (bad) return bad;
    for (const x of weakestMachines(f, count)) disposeMachines(s, f, x.m, x.n, Math.round(tradeInValue(s, f, x.m.q) * x.n));
  } else disposeMachines(s, f, m, Math.min(1, m.n), machineResaleValue(s, f) ?? 0);
  wantFewer(f);
  return null;
}
/** After machines have left a building: it is not to buy them again. */
function wantFewer(f: Facility): void {
  poolMachines(f);
  f.machineWant = Math.max(0, Math.min(f.machineWant ?? 0, Math.round(machineCount(f))));
}
/** The most machines one order can take out of a building. A part of a machine, left by repairs or a change of product, counts as one. */
export const machinesToSell = (f: Facility): number => Math.ceil(machineCount(f) - 0.01);
function badMachineCount(f: Facility, count: number): Result {
  if (!Number.isInteger(count) || count < 1) return 'Enter how many machines, 1 or more';
  const most = machinesToSell(f);
  return count > most ? `The building has only ${most} machine${most === 1 ? '' : 's'}` : null;
}
/** What the most worn `count` machines of a building are offered at on the market, what a dealer pays for them at once, and what they stand at in the books, in cents, with their average quality. Changes nothing. */
export function machineSale(s: GameState, f: Facility, count: number): { n: number; quality: number; market: number; dealer: number; book: number } {
  let n = 0, q = 0, market = 0, dealer = 0, book = 0;
  for (const x of weakestMachines(f, count)) {
    n += x.n; q += x.m.q * x.n;
    market += Math.round(machineAsk(s, f, x.m.q) * x.n); dealer += Math.round(tradeInValue(s, f, x.m.q) * x.n);
    book += Math.round((x.m.v ?? machineUnitCost(s, f)) * x.n) - Math.round(((x.m.d ?? 0) * x.n) / x.m.n);
  }
  return { n, quality: n > 0 ? q / n : 0, market, dealer, book };
}
/**
 * Puts a building's most worn machines on the market at the market price for their quality. They leave it at once, at what they stand at in the
 * books, and wait in inventory until a building of any player buys them. The building is set to hold that many fewer.
 */
export function listMachines(s: GameState, id: number, count: number): Result {
  if (s.ai) return 'Only a player can put machines on the market';
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (!usesMachines(f.recipe)) return 'A farm runs on its land and has no machines';
  if (f.buildTicksLeft > 0) return 'Still under construction';
  if (f.retool) return RETOOLING;
  if (countOf(f) > 1) return BLOCK; // capital-markets:
  if (machineCount(f) < 0.01) return 'No machine to sell';
  const bad = badMachineCount(f, count);
  if (bad) return bad;
  for (const { m, n } of weakestMachines(f, count)) {
    const q = m.q, { gross, dep } = takeOut(s, f, m, n);
    if (gross > 0) post(s.ledger, { inventory: gross - dep, accumDep: dep, ppe: -gross });
    addUsed(s, f, { units: Math.max(1, Math.round(n * milliPerMachine(f))), q, cost: gross - dep, dep });
  }
  wantFewer(f);
  return null;
}
const NOT_LISTED = 'These machines are no longer on the market';
/**
 * Takes machines off the market into one of the company's own buildings, as many as it has room for; the rest stays on offer. They go back on
 * the books as they were. One machine is another amount of the product in another building, so their number can change. Carrying them to
 * another city costs freight, from cash or as much of the credit line as the player allows.
 */
export function unlistMachines(s: GameState, listing: number, id: number, opts: Paying = {}): Result {
  const wrong = badPaying(opts);
  if (wrong) return wrong;
  const x = s.usedMachines?.find((y) => y.id === listing), f = s.facilities.find((y) => y.id === id);
  if (!x) return NOT_LISTED;
  if (!f) return 'No such facility';
  if (!f.machines || RECIPES[f.recipe].maintenanceOemId !== x.product) return `This building does not run on ${RECIPES[x.product].name}`;
  if (f.buildTicksLeft > 0) return 'Still under construction';
  if (f.retool) return RETOOLING;
  const each = milliPerMachine(f), units = Math.min(x.units, Math.round(roomForUsed(f) * each));
  if (units <= 0) return 'The building has no room for more machines';
  const city = f.city ?? 0, freight = valueOf(units, freightPerUnit(s, x.product, x.city, city) * freightPartOf(s)), refused = pay(s, freight, opts.credit);
  if (refused) return refused;
  if (freight > 0) {
    post(s.ledger, { freight, cash: -freight }, s.cf, 'operating');
    s.tax.ytdPretax -= freight; // booked between two weeks, so the week's own count of its profit does not see it
    haulBeforeWeek(s, freight, x.product, x.city, city);
  }
  const { cost, dep } = takeUsed(s, x, units);
  if (cost + dep > 0) post(s.ledger, { ppe: cost + dep, accumDep: -dep, inventory: -cost });
  f.book += cost + dep; f.accumDep += dep;
  f.machines.push({ n: units / each, q: x.q, v: ((cost + dep) * each) / units, d: dep });
  poolMachines(f);
  f.machineWant = Math.max(f.machineWant ?? 0, Math.floor(machineCount(f) + 0.01));
  return null;
}
/** One of the company's offers of machines, with what can be done with it. Money in cents, for all that is left of it. */
export interface UsedOffer { id: number; product: ProductId; machines: number; quality: number; /** What buyers pay, before freight. */ ask: number; /** What a dealer pays at once. */ dealer: number; /** What they stand at in the books. */ book: number; weeks: number; city: number; from: number;
  /** The company's own buildings that can take them, as many as there is room for, each in its own number of machines. */ into: { id: number; machines: number; all: boolean; freight: number }[] }
export function usedOffers(s: GameState): UsedOffer[] {
  return (s.usedMachines ?? []).map((x) => ({
    id: x.id, product: x.product, machines: usedCount(x), quality: x.q, ask: valueOf(x.units, usedAsk(s, x.product, x.q)), dealer: usedTradeIn(s, x), book: x.cost, weeks: weeksListed(s, x), city: x.city, from: x.from,
    into: s.facilities.filter((f) => f.machines && RECIPES[f.recipe].maintenanceOemId === x.product && f.buildTicksLeft === 0 && !f.retool).flatMap((f) => {
      const each = milliPerMachine(f), units = Math.min(x.units, Math.round(roomForUsed(f) * each));
      return units > 0 ? [{ id: f.id, machines: units / each, all: units === x.units, freight: valueOf(units, freightPerUnit(s, x.product, x.city, f.city ?? 0) * freightPartOf(s)) }] : [];
    }),
  }));
}
/** Machines a building still has room for. */
export const roomForUsed = (f: Facility): number => Math.max(0, machineRoom(f) - machineCount(f));
/** Freight paid between two weeks goes to the carriers of the coming one. */
function haulBeforeWeek(s: GameState, cents: number, product: ProductId, from: number, to: number): void {
  const book = haulBook(worldOf(s) as GameState), { paid, linkCents, linkWant, pair } = book;
  Object.assign(book, book.early ?? { paid: 0, linkCents: {}, linkWant: {}, pair: {} });
  noteHaul(s, cents, product, from, to);
  book.early = { paid: book.paid, linkCents: book.linkCents, linkWant: book.linkWant, pair: book.pair };
  Object.assign(book, { paid, linkCents, linkWant, pair });
}
/** Sells what is left of machines on the market to a dealer at once, for the same as `sellMachine` pays. */
export function sellListedNow(s: GameState, listing: number): Result {
  const x = s.usedMachines?.find((y) => y.id === listing);
  if (!x) return NOT_LISTED;
  sellToDealer(s, x);
  return null;
}

/**
 * Rents Enterprise SaaS seats for a building that runs on computers: up to `pct` percent more hours than its working
 * computers carry. Seats are bought each week only for crew hours the computers cannot carry. Internal setting: upcoming tick.
 */
export function setSaas(s: GameState, id: number, pct: number): Result {
  const bad = badNumber(pct);
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  if (!usesComputers(f.recipe)) return 'Only buildings that run on computers can rent SaaS seats';
  f.saasPct = Math.min(K.saasMaxTopUp * 100, Math.max(0, Math.round(pct)));
  return null;
}

/**
 * A service's price in one city, as an offset on that city's going price. Null goes back to the company-wide setting.
 * Public quote: takes effect after the next tick's activation step. Products have one price across the realm.
 */
export function setCityAskOffset(s: GameState, product: ProductId, city: number, offset: number | null): Result {
  const bad = badGood(product) ?? badCity(s, city) ?? orNull(badNumber)(offset);
  if (bad) return bad;
  if (RECIPES[product].storable) return 'Products have one price across the realm';
  (policyOf(s, product).pendingCityOffset ??= {})[city] = offset === null ? null : Math.min(ASK_OFFSET.most, Math.max(ASK_OFFSET.least, offset));
  return null;
}

/**
 * A fixed selling price per unit in cents, whatever the market does. Null goes back to the offset on the going price.
 * Public quote: takes effect after the next tick's activation step.
 */
export function setAskPrice(s: GameState, product: ProductId, price: number | null): Result {
  const bad = badGood(product) ?? orNull(badUnitPrice)(price);
  if (bad) return bad;
  policyOf(s, product).pendingAskPrice = price === null ? null : Math.max(1, Math.round(price));
  return null;
}

/** Public quote: takes effect after the next tick's activation step. */
export function setAskOffset(s: GameState, product: ProductId, offset: number): Result {
  const bad = badGood(product) ?? badNumber(offset);
  if (bad) return bad;
  policyOf(s, product).pendingAskOffset = Math.min(ASK_OFFSET.most, Math.max(ASK_OFFSET.least, offset));
  return null;
}
/** Internal: weeks of inputs a building type keeps on hand. Takes effect next tick. Not for buildings that sell to households only: those hold stock to targets (`setStockTarget`). */
export function setParWeeks(s: GameState, recipe: ProductId, weeks: number): Result {
  const bad = badProduct(recipe) ?? badNumber(weeks);
  if (bad) return bad;
  if (!stocksBySales(s) && holdsByTarget(recipe)) return `${RECIPES[recipe].facilityName} keeps the stock you set for each supply, not weeks of it. Change its stock targets`;
  (s.parByType ??= {})[recipe] = Math.min(K.maxParWeeks, Math.max(1, Math.round(weeks)));
  return null;
}
/** Internal: the most a building type pays for an input, and the lowest quality it accepts. `null` clears a limit. Takes effect next tick. */
export function setBuyLimit(s: GameState, recipe: ProductId, input: ProductId, lim: { maxPrice?: number | null; minQ?: number | null }): Result {
  const bad = badProduct(recipe) ?? badGood(input) ?? badFields(lim, { maxPrice: orNull(badUnitPrice), minQ: orNull(badNumber) });
  if (bad) return bad;
  const all = (s.buyLimits ??= {}), key = `${recipe}:${input}`;
  const cur = { ...all[key] };
  if (lim.maxPrice !== undefined) { if (lim.maxPrice === null) delete cur.maxPrice; else cur.maxPrice = Math.max(1, Math.round(lim.maxPrice)); }
  if (lim.minQ !== undefined) { if (lim.minQ === null || lim.minQ <= 0) delete cur.minQ; else cur.minQ = Math.min(TOP_QUALITY, Math.round(lim.minQ)); }
  if (cur.maxPrice === undefined && cur.minQ === undefined) delete all[key]; else all[key] = cur;
  return null;
}
/**
 * Internal: how much of a good or supply a type of store or service holds, in milli-units. Once less than `min` is left it buys up to
 * `max`; the same number for both tops it up every week. Takes effect next tick and stays until the player changes it, or for as long as automatic stocking is off:
 * while that is on, the coming tick replaces it. The building need not stand yet, as with a buying limit.
 */
export function setStockTarget(s: GameState, user: ProductId, good: ProductId, target: StockTarget): Result {
  const bad = badProduct(user) ?? badProduct(good) ?? badFields(target, { min: badStock, max: badStock }) ?? badStock(target.min) ?? badStock(target.max);
  if (bad) return bad;
  const { min, max } = target;
  if (!holdsByTarget(user)) return `${RECIPES[user].facilityName} keeps weeks of supplies, not a stock target`;
  if (!stockGoods(user).includes(good)) return `${RECIPES[user].facilityName} does not stock ${RECIPES[good].name}`;
  if (min > max) return 'The stock to buy at cannot be above the stock to buy up to';
  const most = mostStock(s, user, good);
  if (max > most) return `That is more than it could sell in a long while. Enter ${(most / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 })} or less`;
  (s.stockTargets ??= {})[stockKey(user, good)] = { min: Math.round(min), max: Math.round(max) };
  return null;
}
/** Internal: automatic stocking. While it is on, every tick begins by setting all stock targets to what the forecast suggests. Switched off, the last targets stay. */
export function setStockAuto(s: GameState, on: boolean): Result {
  const bad = badSwitch(on);
  if (bad) return bad;
  if (on && !autoStockAllowed(s)) return 'Automatic stocking is not open to this account';
  if (on) s.stockAuto = true; else delete s.stockAuto;
  return null;
}
/** Internal: how many weeks of unsold output to hold before production stops. Takes effect next tick. */
export function setStockWeeks(s: GameState, product: ProductId, weeks: number): Result {
  const bad = badGood(product) ?? badNumber(weeks);
  if (bad) return bad;
  policyOf(s, product).stockWeeks = Math.min(K.maxStockWeeks, Math.max(0, Math.round(weeks)));
  return null;
}
/**
 * Sets what our stores charge for a good: a markup on what it cost us, or a fixed shelf price (which
 * wins while set; pass null to clear either). With neither set the store follows the going price. Published for the next cycle, like every public price.
 */
export function setShelf(s: GameState, good: ProductId, set: { markup?: number | null; price?: number | null }): Result {
  const bad = badProduct(good) ?? badFields(set, { markup: orNull(badNumber), price: orNull(badUnitPrice) });
  if (bad) return bad;
  if (!isConsumerProduct(good) || !RECIPES[good].storable) return 'Stores only sell household goods';
  const p = policyOf(s, good);
  const next = { ...(p.pendingRetail ?? {}) };
  if (set.markup !== undefined) next.shelfMarkup = set.markup === null ? null : Math.min(K.maxShelfMarkup, Math.max(LEAST_MARKUP, set.markup));
  if (set.price !== undefined) next.shelfPrice = set.price === null ? null : Math.max(1, Math.round(set.price));
  p.pendingRetail = next;
  return null;
}
/** Internal: money to spend on ad campaigns for a household good each week, in cents. Staged for the upcoming tick. */
export function setMarketing(s: GameState, good: ProductId, weeklyCents: number): Result {
  const bad = badProduct(good) ?? badCents(weeklyCents);
  if (bad) return bad;
  if (!isConsumerProduct(good) || !RECIPES[good].storable) return 'Marketing works on household goods';
  policyOf(s, good).adBudget = Math.max(0, Math.round(weeklyCents));
  return null;
}
/** Chooses whether a good we make is also sold straight to households, and at what markup on our wholesale price. */
export function setDirect(s: GameState, good: ProductId, set: { on?: boolean; markup?: number }): Result {
  const bad = badProduct(good) ?? badFields(set, { on: badSwitch, markup: badNumber });
  if (bad) return bad;
  if (!isConsumerProduct(good) || !RECIPES[good].storable) return 'Only household goods can be sold direct';
  const p = policyOf(s, good);
  const next = { ...(p.pendingRetail ?? {}) };
  if (set.on !== undefined) next.direct = set.on;
  if (set.markup !== undefined) next.directMarkup = Math.min(K.maxShelfMarkup, Math.max(LEAST_MARKUP, set.markup));
  p.pendingRetail = next;
  return null;
}
export function setSell(s: GameState, product: ProductId, sell: boolean): Result {
  const bad = badGood(product) ?? badSwitch(sell);
  if (bad) return bad;
  policyOf(s, product).sell = sell;
  return null;
}
export function setAllowImport(s: GameState, product: ProductId, allow: boolean): Result {
  const bad = badGood(product) ?? badSwitch(allow);
  if (bad) return bad;
  policyOf(s, product).allowImport = allow;
  return null;
}

export function borrow(s: GameState, amount: number): Result {
  const bad = badNumber(amount);
  if (bad) return bad;
  amount = Math.round(amount);
  if (amount <= 0) return 'Enter an amount';
  if (amount > creditAvailable(s)) return 'Over the borrowing base';
  post(s.ledger, { cash: amount, revolver: -amount }, s.cf, 'financing');
  return null;
}
export function repay(s: GameState, amount: number): Result {
  const bad = badNumber(amount);
  if (bad) return bad;
  amount = Math.min(Math.round(amount), -s.ledger.revolver, Math.max(0, s.ledger.cash));
  if (amount <= 0) return 'Nothing to repay';
  post(s.ledger, { revolver: amount, cash: -amount }, s.cf, 'financing');
  // The player's own part of the line is paid first, then what the automations drew.
  if (s.creditWeek) s.creditWeek.owed = Math.min(s.creditWeek.owed, Math.max(0, -s.ledger.revolver));
  return null;
}
/**
 * How much of the credit line the tick's automatic buying may have drawn and still owe, in whole cents: 0 for cash only, null for the
 * whole line. What the player drew and what wages, taxes and other fixed costs drew does not count, and is not held back by it. Counting
 * starts when a limit is set: what was owed before is the player's own. Internal setting: applies from the upcoming tick.
 */
export function setAutoCredit(s: GameState, cents: number | null): Result {
  const bad = orNull(badCredit)(cents);
  if (bad) return bad;
  if (cents === null) { delete s.autoCredit; delete s.creditWeek; } else s.autoCredit = cents;
  return null;
}
export function payTaxes(s: GameState, opts: Paying = {}): Result {
  const due = -s.ledger.taxesDuePriorYear;
  if (due <= 0) return 'No prior-year taxes are due';
  const refused = badPaying(opts) ?? pay(s, due, opts.credit);
  if (refused) return refused;
  post(s.ledger, { taxesDuePriorYear: due, cash: -due }, s.cf, 'operating');
  if (s.gov) s.gov.taxesReceived += due;
  return null;
}
export function inject(s: GameState, amount: number): Result {
  const bad = badNumber(amount);
  if (bad) return bad;
  amount = Math.round(amount);
  if (amount <= 0 || amount > s.personal.cash) return 'Not enough personal cash';
  if (isPublic(s)) { // capital-markets: for new shares at fair value, after the entry tax
    const refused = injectForShares(s, amount, amount - entryTax(s, amount));
    if (!refused) takeEntryTax(s, amount);
    return refused;
  }
  // What goes in above the restart allowance over the company's life pays the entry tax on its way.
  const net = takeEntryTax(s, amount);
  s.personal.cash -= amount;
  s.personal.invested += net;
  if (net) post(s.ledger, { cash: net, paidIn: -net }, s.cf, 'financing');
  return null;
}
export function payDividend(s: GameState, amount: number): Result {
  const bad = badNumber(amount);
  if (bad) return bad;
  amount = Math.round(amount);
  if (amount <= 0 || amount > s.ledger.cash) return 'Not enough corporate cash';
  const refused = dividendRefusal(s, amount); // capital-markets: promises to bondholders and the government
  if (refused) return refused;
  if (isPublic(s)) return payDividendProRata(s, amount); // capital-markets: every shareholder gets a part
  post(s.ledger, { dividends: amount, cash: -amount }, s.cf, 'financing');
  s.personal.cash += amount;
  s.personal.dividends += amount;
  return null;
}
/** Gives the company another name, which no other person's company in the world may have. It is only a label: no book or market goes by it. */
export function renameCompany(s: GameState, name: string): Result {
  if (typeof name !== 'string') return 'Enter a name';
  const next = name.normalize('NFC').trim(), refused = humanNameRefusal(worldOf(s), next, s);
  if (refused) return refused;
  s.name = next;
  return null;
}
