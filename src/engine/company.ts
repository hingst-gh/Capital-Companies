import { RECIPES, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { FEATURES, FEATURE_RULES, RESTAURANTS, costShareOf } from '../data/features.ts';
import type { FeatureId } from '../data/features.ts';
import { isStore, qualitySlopeOf } from '../data/retail.ts';
import { K, wearRateAt, machineHoursAt } from '../data/constants.ts';
import { tunedRecipes, usesMachines, buildCostCents, qualityWeightsOf, researchWeightOf } from '../data/balance.ts';
import { F, ltvMult, termsOf } from '../data/finance.ts'; // capital-markets: the only capital file this module may import

export { usesMachines, buildCostCents, qualityWeightsOf, researchWeightOf };
import { researchLately, researchOf, withComputerResearch, withResearch } from './research.ts';
import { dateOf, valueOf } from './ledger.ts';
import { keyOf } from './credit.ts';
import { companiesOf, computersOf, runningOf, worldOf } from './realm.ts';
import type { Facility, GameState, Tenure, UsedMachines } from './state.ts';
import type { DistrictId } from '../data/cities.ts';
import { homeDistrict, landRef, landUnits, misfitFactor, suitedDistricts } from '../data/land.ts';
import { blockRent, climateYield, defaultTenure, districtOf, landValue, quoteLand, saleProceeds, trafficIn } from './districts.ts';
import { fasterCustom, freightPartOf, spanLifts } from './executives.ts';
import { terminalStaff, terminalWages, terminalsOf } from './routes.ts';
import type { Terminal } from './routes.ts';
import { madeByComputers, makerPremium, priceIn, priceOf, qualityMult, soldAgainstImports } from './market.ts';
import { isConsumerProduct } from '../data/households.ts';
import { distanceDiscount, inboundFreight } from './freight.ts';
import { industryRelief, laborSkill, spanFactors } from './skills.ts';
import type { Spans } from './skills.ts';
import { freightForKm, freightPerUnit, sellsLocally, shelfStockCost } from './economy.ts';
import { isExtraction, physicalFactor, physicalUpkeep } from './physical.ts';
import { averageFind } from './survey.ts';
import { buildingTypeOf, specializationOf } from '../data/shells.ts';

/** Base build cost for a level, before the k-th site step. */
export function baseCapex(recipe: ProductId, level: number): number {
  return Math.round(buildCostCents(recipe) * Math.pow(level, K.capexGamma));
}
/** Capex(b) = B_0 * (1 + beta * (k - 1)) * L^gamma, with k the player's k-th site. */
export function capexFor(recipe: ProductId, level: number, k: number): number {
  return Math.round(baseCapex(recipe, level) * (1 + K.capexBeta * (k - 1)));
}
/** Cents of building work for one more level. The land it needs is on top (see `upgradeLandCost`). */
export function upgradeCost(s: GameState, f: Facility): number {
  const k = Math.max(1, s.facilities.indexOf(f) + 1);
  // A building that buys its own machines pays for the shell only; the bigger shell then has room for more machines.
  const share = f.machines && usesMachines(f.recipe) ? 1 - K.restoreCostShareOfCapex : 1;
  // Upgrades are the size of their building, so each one adds its share to the cost of growing it.
  const work = (capexFor(f.recipe, f.level + 1, k) - capexFor(f.recipe, f.level, k)) * share - landRef(f.recipe);
  return Math.round(Math.round(work * misfitFactor(f.recipe, f.land?.district)) * (1 + featureShare(f)));
}

/** Upgrade slots a building of this level has. They come with expansion, up to a fixed most. */
export function featureSlots(level: number): number {
  return Math.min(FEATURE_RULES.slotsMax, FEATURE_RULES.slotsBase + Math.floor((level - 1) / FEATURE_RULES.levelsPerSlot));
}
/** Whether a building has an upgrade working: installed, finished, and not being taken out. Old buildings and computer-run blocks count as having the ones that used to be free. */
export function featureLive(f: Facility, id: FeatureId): boolean {
  if (!f.features) return id === 'shipHome' || id === 'machineRoom';
  return f.features.some((x) => x.id === id && x.ticksLeft === 0 && !x.leaving);
}
export function featureFits(recipe: ProductId, id: FeatureId): boolean {
  const fits = FEATURES[id].fits;
  if (fits === 'stores') return isStore(recipe);
  if (fits === 'machines') return usesMachines(recipe);
  if (fits === 'makers') return !isStore(recipe);
  if (fits === 'computers') return usesComputers(recipe);
  if (fits === 'noComputers') return !usesComputers(recipe);
  if (fits === 'restaurants') return RESTAURANTS.includes(recipe);
  // A mine or well lives off what lies under it and never changes its product, so it would give nothing up.
  if (fits === 'choices') return !isExtraction(recipe) && (Object.keys(RECIPES) as ProductId[]).some((id) => buildingTypeOf(id) === buildingTypeOf(recipe) && specializationOf(id).id !== specializationOf(recipe).id);
  return isConsumerProduct(recipe) && RECIPES[recipe].storable && !isStore(recipe);
}
/** Cost shares of the upgrades a building holds, being taken out or not. */
export function featureShare(f: Facility): number {
  return (f.features ?? []).reduce((a, x) => a + (x.leaving ? 0 : costShareOf(x.id, f.recipe)), 0);
}
/** What an upgrade costs this building today: its share of the shell at the building's level, counted with its land so that land prices do not move it. */
export function featureCost(s: GameState, f: Facility, id: FeatureId): number {
  const k = Math.max(1, s.facilities.indexOf(f) + 1);
  return Math.round((shellCost(f.recipe, f.level, k) + landRef(f.recipe) * f.level) * costShareOf(id, f.recipe));
}
/** Machines a building has room for. */
export function machineRoom(f: Facility): number {
  return normalMachines(f.recipe, f.level) * countOf(f) * (featureLive(f, 'machineRoom') ? K.machineMaxMultiple : FEATURE_RULES.machineBaseMultiple);
}
/** Whether a company can sell a good straight to households: one of its working buildings that make it ships to homes. */
export function shipsHome(c: GameState, id: ProductId): boolean {
  return c.facilities.some((f) => f.recipe === id && f.buildTicksLeft === 0 && featureLive(f, 'shipHome'));
}

export function levelScale(level: number): number {
  return Math.pow(level, K.capacityGamma);
}
export function conditionFactor(condition: number): number {
  return condition > 0.001 ? 1 : 0;
}
/** Hours a machine carries, as a multiple of a rated machine's: set by its quality alone. At nothing it has broken. */
export function machineHours(q: number): number {
  return machineHoursAt(q);
}
/** A number of machines in a note: whole, unless a part of one is really there. Dust from adding parts up is none, and a part that one decimal would round away gets two. */
export function machinesSaid(n: number): string {
  const whole = Math.round(n), one = n.toFixed(1);
  return Math.abs(n - whole) <= 0.01 ? String(whole) : one.endsWith('.0') ? n.toFixed(2) : one;
}
/** Rated machines' worth of hours the installed machines carry. Computer-run blocks keep a plain count. */
export function workingMachines(f: Facility): number {
  // A farm has no machines to break: the building carries its normal crew.
  if (!usesMachines(f.recipe)) return normalMachines(f.recipe, f.level) * countOf(f);
  if (f.machines) return f.machines.reduce((a, m) => a + m.n * machineHours(m.q), 0);
  return machineCount(f) * conditionFactor(f.condition);
}
/** Worker hours a week the working machines can carry. A normal set in good repair carries the normal crew. */
export function machineHoursCap(f: Facility): number {
  return (workingMachines(f) / normalMachines(f.recipe, f.level)) * normalCrew(f.recipe, f.level) * K.hoursPerEmployeeWeek * saasBoost(f);
}
/** True for a building whose equipment is computers: workstations or servers. Only these can rent SaaS seats. */
export function usesComputers(recipe: ProductId): boolean {
  const oem = RECIPES[recipe].maintenanceOemId;
  return oem === 'T9' || oem === 'T10';
}
/** Employees the working computers carry. */
export function computerCrew(f: Facility): number {
  return (workingMachines(f) / normalMachines(f.recipe, f.level)) * normalCrew(f.recipe, f.level);
}
/** How much further the rented seats stretch the computers' hours: 1 with none. Seats count only up to the building's setting. */
export function saasBoost(f: Facility): number {
  const comp = computerCrew(f);
  if (!f.saasLive || comp <= 0) return 1;
  return 1 + Math.min(f.saasLive, (comp * Math.min(f.saasPct ?? 0, K.saasMaxTopUp * 100)) / 100) / comp;
}
/** Staffing, in percent of normal, that actually has a machine to work at. */
export function staffedPct(f: Facility): number {
  const cap = ((100 * workingMachines(f)) / (normalMachines(f.recipe, f.level) * countOf(f))) * saasBoost(f);
  return Math.min(staffPctOf(f) * (f.laborFill ?? 1), cap);
}
/** Units of the equipment product in one machine of a building. */
export function unitsPerMachine(recipe: ProductId, level: number): number {
  const oem = RECIPES[RECIPES[recipe].maintenanceOemId];
  return machineSetValue(recipe, level) / normalMachines(recipe, level) / oem.referenceUnitPriceCents;
}
/** Hours the average installed machine carries against a rated one. */
export function machineHoursFactor(f: Facility): number {
  const n = machineCount(f);
  return n > 0 ? workingMachines(f) / n : 0;
}
/** Brings the pooled view in line with the machines: average quality. Groups at the same quality merge. */
export function poolMachines(f: Facility): void {
  if (!f.machines) return;
  const out: NonNullable<Facility['machines']> = [];
  // A save from when a machine had a grade and a condition: the two fold into the one quality.
  for (const m of f.machines) if (m.c !== undefined) { m.q *= m.c; delete m.c; }
  for (const m of [...f.machines].sort((a, b) => a.q - b.q)) {
    if (m.n <= 1e-9) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last.q - m.q) < 0.1) {
      const n = last.n + m.n;
      if (last.d !== undefined || m.d !== undefined) last.d = (last.d ?? 0) + (m.d ?? 0);
      if (last.v !== undefined || m.v !== undefined) last.v = ((last.v ?? m.v ?? 0) * last.n + (m.v ?? last.v ?? 0) * m.n) / n;
      last.w = ((last.w ?? 0) * last.n + (m.w ?? 0) * m.n) / n;
      last.q = (last.q * last.n + m.q * m.n) / n; last.n = n;
    } else out.push({ ...m });
  }
  f.machines = out;
  const n = out.reduce((a, m) => a + m.n, 0);
  if (n > 0) f.machineQ = out.reduce((a, m) => a + m.n * m.q, 0) / n; else delete f.machineQ;
  // The old pooled condition, kept for screens that still read it: quality against a new standard machine.
  f.condition = n > 0 ? Math.min(1, (f.machineQ ?? 0) / K.marketQuality) : 1;
}
/** A week of use. The hours are shared by the machines that work, so each wears from where it stands. `part`: how much of the ordinary wear they see (`machineWearOf`). */
export function wearMachines(f: Facility, util: number, part = 1): void {
  if (!usesMachines(f.recipe)) return;
  if (!f.machines) { f.condition = Math.max(0, f.condition - weeklyWear(f, util) * part); return; }
  // The lower a machine has run, the faster it goes.
  for (const m of f.machines) {
    const before = m.q;
    m.q = Math.max(0, m.q - K.marketQuality * weeklyWear(f, util, m.q / K.marketQuality) * part);
    m.w = before - m.q;
  }
  poolMachines(f);
}
/**
 * What a machine of this quality fetches from a dealer today: the market's price for that quality, by the rule the
 * exchange and the import desk price machines with, less the dealer's fee. It never depends on a player's own listing.
 */
export function tradeInValue(s: GameState, f: Facility, q: number): number {
  if (q <= K.machineBrokenQ) return 0;
  return Math.round(unitsPerMachine(f.recipe, f.level) * machineWorth(s, RECIPES[f.recipe].maintenanceOemId, q) * (1 - K.machineTradeInFee));
}
/** The market's price for one unit of a machine product at a quality, in (fractional) cents: what a used one is offered at, and what a dealer's price is worked out from. */
export function machineWorth(s: GameState, product: ProductId, q: number): number {
  return Math.min(priceOf(s, product), RECIPES[product].referenceUnitPriceCents * K.importMarkup) * qualityMult(product, q);
}
/** What one machine of a building's would be offered at on the market. */
export function machineAsk(s: GameState, f: Facility, q: number): number {
  return valueOf(Math.max(1, Math.round(unitsPerMachine(f.recipe, f.level) * 1000)), usedAsk(s, RECIPES[f.recipe].maintenanceOemId, q));
}
/** The asking price for a unit of used machines, in whole cents. */
export const usedAsk = (s: GameState, product: ProductId, q: number): number => Math.max(1, Math.round(machineWorth(s, product, q)));
/** What a dealer pays at once for what is left of machines on the market. */
export function usedTradeIn(s: GameState, x: UsedMachines): number {
  return x.q <= K.machineBrokenQ ? 0 : Math.round((x.units / 1000) * machineWorth(s, x.product, x.q) * (1 - K.machineTradeInFee));
}
/**
 * A company's stock as lenders and investors count it: goods at cost, and machines on the market as they count them in a building (`marketValue`):
 * at the dealer's price and never at more than was paid. So nobody is worth more for listing machines.
 */
export function stockWorth(s: GameState): number { return s.ledger.inventory + (s.usedMachines ?? []).reduce((a, x) => a + usedFloor(s, x) - x.cost, 0); }
const usedFloor = (s: GameState, x: UsedMachines): number => Math.min(x.cost + x.dep, usedTradeIn(s, x));
/** What winding a player's company up brings in for its stock: goods at a share of their cost, and machines on the market what they would have in their building. */
export function stockClearance(s: GameState, failed = false): number {
  const used = s.usedMachines ?? [], listed = used.reduce((a, x) => a + x.cost, 0), machines = used.reduce((a, x) => a + usedFloor(s, x), 0);
  return Math.round((s.ledger.inventory - listed) * K.resetInventoryFloor) + Math.round(machines * K.resetAssetFloor * (failed ? F.distressFactor : 1));
}
/** The quality under which this building trades its machines in. */
export function replaceBelowOf(f: Facility): number { return f.replaceBelowQ ?? K.machineReplaceBelow; }
/**
 * What the building costs to put up without its machines and its land. The land part of the catalog price is a fixed amount for
 * every level, so at the usual land price the three add up to the catalog price at any level. A district that does not suit it costs more.
 */
export function shellCost(recipe: ProductId, level: number, k: number, district?: DistrictId): number {
  const all = capexFor(recipe, level, k);
  return Math.round((all - machinePart(recipe, all) - landRef(recipe) * level) * misfitFactor(recipe, district));
}
/** What one computer-run building costs without its land. Their blocks rent the land they stand on. */
export function blockCost(recipe: ProductId, level: number, k: number): number {
  return capexFor(recipe, level, k) - landRef(recipe) * level;
}
/** The part of a catalog price that is machines. */
function machinePart(recipe: ProductId, capex: number): number {
  return usesMachines(recipe) ? capex - Math.round(capex * (1 - K.restoreCostShareOfCapex)) : 0;
}
/** Set by the tick module: what a normal machine set costs a new building in a city from the offer it would buy first, or null with none on offer. */
let equipQuote: ((s: GameState, recipe: ProductId, level: number, city: number) => { cost: number; quality: number } | null) | null = null;
export function setEquipQuote(fn: typeof equipQuote): void { equipQuote = fn; }
/** What a new normal machine set costs a player's building today, and its quality: the offer it would buy first, or the machine part of the catalog price with none on offer. */
export function machineSetPrice(s: GameState, recipe: ProductId, level: number, city: number, k: number): { cost: number; quality: number } {
  return (usesMachines(recipe) ? equipQuote?.(s, recipe, level, city) : null) ?? { cost: machinePart(recipe, capexFor(recipe, level, k)), quality: K.marketQuality };
}
/** Set by the tick module: what a player's store keeps on a unit of shelf space sold, from today's shelf prices and the goods on offer. */
let storeMargin: ((s: GameState, store: ProductId, city: number) => number | null) | null = null;
export function setStoreMargin(fn: typeof storeMargin): void { storeMargin = fn; }
/** Set by the tick module: how much of a store's shelf space would sell in a city, and what a player's store keeps on a unit of it, by what shoppers there spend and who else sells to them. */
let storeOutlook: ((s: GameState, store: ProductId, city: number, open: number, traffic: number, quality: number, extra: boolean) => { sold: number; kept: number }) | null = null;
/** How full a computer-run company's shelves in a city would be with some stores more (`storeFill` in `tick.ts`). */
export let storeFill: ((c: GameState, store: ProductId, city: number, more: number) => number) | null = null;
export function setStoreFill(fn: typeof storeFill): void { storeFill = fn; }
/** How many buildings a computer-run company adds to a block of `n` in one step. */
export const growStep = (n: number): number => Math.max(1, Math.round(n * K.aiGrowStep));
/** How many of `n` idle stores it closes at a time: the emptier they sit the more, up to a set share. */
export const idleStores = (n: number, util: number): number => Math.min(n - 1, Math.max(1, Math.round(n * Math.min(K.aiShrinkMax, 1 - util / K.aiPlanUtil))));
export function setStoreOutlook(fn: typeof storeOutlook): void { storeOutlook = fn; }
/** Set by the tick module: what a player's building can expect to buy an input at in a city, by the offers of today and its own limits: price, freight and quality. Null when nothing passes them. */
let supplyQuote: ((s: GameState, recipe: ProductId, input: ProductId, city: number) => { unit: number; freight: number; quality: number } | null) | null = null;
export function setSupplyQuote(fn: typeof supplyQuote): void { supplyQuote = fn; }
/** Set by the tick module: how many weeks a player's new building that serves households takes to gain `open` milli-units a week of custom in a city, or null where there is none. */
let fillWeeks: ((s: GameState, id: ProductId, city: number, open: number, traffic: number, quality: number) => number | null) | null = null;
export function setFillWeeks(fn: typeof fillWeeks): void { fillWeeks = fn; }
/** Set by the tick module, which loads after this one and the rivals: what a computer-run company would ask for a good nobody makes yet, were it to open in a city today, or null with none in the realm. */
let entrantQuote: ((s: GameState, id: ProductId, city: number) => number | null) | null = null;
export function setEntrantQuote(fn: typeof entrantQuote): void { entrantQuote = fn; }
export function seasonFactor(recipe: ProductId, tick: number): number {
  const ag = RECIPES[recipe].agriculture;
  return ag ? ag.seasonalYieldMultiplier[dateOf(tick).season] : 1;
}
// --- Machines: separate from the building shell and from labor ----------------------------
/** Reference value of a building's normal machine set. */
function machineSetValue(recipe: ProductId, level: number): number {
  return baseCapex(recipe, level) * K.restoreCostShareOfCapex;
}
/** Machines a building of this recipe and level comes with: its machine value in OEM units, at least one. */
export function normalMachines(recipe: ProductId, level: number): number {
  const oem = RECIPES[RECIPES[recipe].maintenanceOemId];
  return Math.max(1, Math.round(machineSetValue(recipe, level) / oem.referenceUnitPriceCents));
}
/** Identical buildings in the block (1 for a player's building). */
export function countOf(f: Facility): number { return f.count ?? 1; }
export function machineCount(f: Facility): number {
  if (f.machines) return f.machines.reduce((a, m) => a + m.n, 0);
  return (normalMachines(f.recipe, f.level) + (f.extraMachines ?? 0)) * countOf(f);
}
/** Price of one machine today: its share of the set's value, moved by the OEM product's market price. */
export function machineUnitCost(s: GameState, f: Facility): number {
  const oem = RECIPES[f.recipe].maintenanceOemId;
  const ratio = priceOf(s, oem) / RECIPES[oem].referenceUnitPriceCents;
  return Math.round((machineSetValue(f.recipe, f.level) / normalMachines(f.recipe, f.level)) * ratio);
}
/** Machine-hours the building runs in a week at full utilisation: its normal crew hours times output. */
export function machineHoursPerWeek(f: Facility): number {
  return normalCrew(f.recipe, f.level) * countOf(f) * K.hoursPerEmployeeWeek * staffOutputFactor(f.recipe, staffPctOf(f));
}
/** Workable hours in one machine's life. */
export function machineLifeHours(recipe: ProductId, level: number): number {
  return (normalCrew(recipe, level) * K.hoursPerEmployeeWeek) / (normalMachines(recipe, level) * K.wearPerShiftTick);
}
/** Share of machine life used in a week: hours of operation / number of machines / life hours. */
export function weeklyWear(f: Facility, util: number, condition = f.condition): number {
  const n = f.machines ? workingMachines(f) : machineCount(f);
  if (n <= 0) return 0;
  // Machines' worth of hours the crew actually works, shared by the machines that run.
  const carried = (staffedPct(f) / 100) * normalMachines(f.recipe, f.level) * countOf(f);
  return (wearRateAt(condition) * util * Math.min(n, carried)) / n;
}
/** Quality contribution of the machines, 0 to 1, falling on a curve as life is used up. */
export function machineQuality(condition: number): number {
  return 1 - Math.pow(Math.min(1, Math.max(0, 1 - condition)), K.machineQualityExponent);
}

export function automationOf(f: Facility): number { return f.automation ?? 0; }
/** Share of the recipe's work hours per unit that remain at an automation level. */
export function automationHoursFactor(automation: number): number {
  return Math.pow(1 - K.automationHoursCut, automation);
}
export function automationCost(recipe: ProductId, level: number): number {
  return Math.round(baseCapex(recipe, level) * K.automationCostShare);
}
/** The normal crew of a building, after its automation. */
export function crewOf(f: Facility): number {
  return crewBeforeAi(f) * (1 - (f.aiLive ?? 0));
}
/** Share of the recipe's work hours a building still needs per unit: after its automation, of which a control station makes each level save more, and its dedicated line. */
function hoursLeft(f: Facility): number {
  const cut = K.automationHoursCut + (f.features && featureLive(f, 'controlStation') ? FEATURE_RULES.controlStationCut : 0);
  return Math.pow(1 - cut, automationOf(f)) * (featureLive(f, 'dedicatedLine') ? FEATURE_RULES.dedicatedHours : 1);
}
/** The crew the building's automation and its dedicated line leave, before any of its hours go to rented software. */
export function crewBeforeAi(f: Facility): number {
  return normalCrew(f.recipe, f.level) * countOf(f) * hoursLeft(f);
}
/** Work hours one unit takes in this building, before any go to rented software. */
export function siteHoursPerUnit(f: Facility): number {
  return hoursPerUnit(f.recipe) * hoursLeft(f);
}
/** What a building uses of each input per unit: its recipe's, changed by its upgrades. */
export function inputsOf(f: Facility): ReturnType<typeof tunedRecipes>[ProductId]['inputs'] {
  const ins = tunedRecipes()[f.recipe].inputs;
  if (!f.features?.length) return ins;
  const menu = featureLive(f, 'specialMenu') ? FEATURE_RULES.menuInputs : 1;
  const comp = featureLive(f, 'computerization');
  if (menu === 1 && !comp) return ins;
  return ins.map((i) => ({ ...i, qty: i.qty * menu * (comp && i.productId === 'M14' ? FEATURE_RULES.computerSupplies : 1) }));
}
/** Whether a product has premium inputs: ones its maker can do without, that add to its quality. */
export const takesPremium = (recipe: ProductId): boolean => tunedRecipes()[recipe].inputs.some((i) => i.premium !== undefined);
/** Whether a building has inputs it uses only when told to: a farm its chemicals, a maker its premium inputs. One switch a building covers them (`Facility.useOptional`). */
export const hasOptional = (recipe: ProductId): boolean => qualityWeightsOf(recipe).agChem !== undefined || takesPremium(recipe);
/** Whether a building uses this line of its recipe: always what it cannot do without, and the others while it is switched on for them. */
export const usesInput = (f: Pick<Facility, 'recipe' | 'useOptional'>, i: { optional: boolean }): boolean => !i.optional || (f.useOptional && hasOptional(f.recipe));
/**
 * The points premium inputs add to a batch whose other parts come to `quality`. Each part covers a share of the units (`cover`) and adds `points` to those, to
 * no more than 100. The units that got none are plain, and what comes out is the average over all of them. What is short of one input is taken to be
 * short of the scarcer ones too.
 */
export function premiumLift(quality: number, parts: readonly { cover: number; points: number }[]): number {
  const room = Math.max(0, 100 - quality);
  let lift = 0, done = 0;
  for (const { cover } of [...parts].sort((a, b) => a.cover - b.cover)) {
    if (cover <= done) continue;
    lift += (cover - done) * Math.min(room, parts.reduce((a, p) => (p.cover >= cover ? a + p.points : a), 0));
    done = cover;
  }
  return lift;
}
/** The points a premium input of some quality adds to a unit that got all of it: a better one adds more. */
export const premiumPoints = (most: number, quality: number): number => most * (0.5 + quality / 200);
/** Floor area one Employee needs. */
export function areaPerEmployee(): number { return K.personalSpaceM2; }
/** A building's floor area in m2. It grows in step with level, like output. */
export function floorAreaM2(recipe: ProductId, level: number): number {
  return normalCrew(recipe, level) * (K.staffMaxPct / 100) * areaPerEmployee();
}
/** The most Employees a building's floor area has room for. */
export function maxEmployees(f: Facility): number {
  return (floorAreaM2(f.recipe, f.level) * countOf(f)) / areaPerEmployee();
}
/** The most work hours a building has room for in a week. Its floor area sets it. */
export function maxWeeklyHours(f: Facility): number {
  return maxEmployees(f) * K.hoursPerEmployeeWeek;
}
/** Staffing percent, tolerating saves made when buildings ran one to three shifts. */
export function staffPctOf(f: Facility): number {
  // Closed for retooling it keeps a full normal crew on, whatever it was set to: that is the price of closing, and no staffing set beforehand gets round it.
  if (f.retool) return 100;
  const old = (f as unknown as { shifts?: number }).shifts;
  // A building that has never been given a machine hires nobody: there is nothing to work at.
  if (f.machines && !f.machines.some((m) => m.n > 0)) return 0;
  return f.staffPct ?? Math.min(K.staffMaxPct, (old ?? 1) * 100);
}
function bell(x: number, peak: number, width: number): number {
  const d = (x - peak) / (width * peak);
  return Math.exp(-0.5 * d * d);
}
/**
 * Output as a multiple of normal output for a staffing level (1 = the normal crew).
 * A bell curve centred on peak staffing, shifted so that no Employees means no output and
 * scaled so that the normal crew gives exactly 1.
 */
export function staffOutputFactor(recipe: ProductId, staffPct: number): number {
  const o = K.staffCurves[recipe];
  const peak = o?.peak ?? K.staffPeakRatio, width = o?.width ?? K.staffCurveWidth;
  const zero = bell(0, peak, width);
  const x = staffPct / 100;
  // Past the peak the fall depends on who is being crowded in: steep for general labor.
  const over = o?.width ?? K.overstaffWidth[tunedRecipes()[recipe].wageTier] ?? width;
  return Math.max(0, (bell(x, peak, x > peak ? over : width) - zero) / (bell(1, peak, width) - zero));
}
/**
 * Labor hours one unit of output takes at normal staffing. This is the recipe's labor requirement;
 * Employees are derived from it: hours per unit x normal weekly output / hours per Employee.
 */
export function hoursPerUnit(recipe: ProductId, automation = 0): number {
  const t = tunedRecipes()[recipe];
  return t.hoursPerUnit * automationHoursFactor(automation);
}
/** Work hours a building's Employees supply in a week. */
export function weeklyHours(f: Facility): number {
  return headcount(f) * K.hoursPerEmployeeWeek;
}
/** The normal crew for a recipe at a level, in Employees: the hours its normal output needs. */
export function normalCrew(recipe: ProductId, level: number): number {
  return (tunedRecipes()[recipe].fteTenths / 10) * levelScale(level);
}
/** Output capacity in milli-units for the given tick. */
export function capacityOf(f: Facility, tick: number): number {
  if (f.buildTicksLeft > 0 || f.paused || f.retool) return 0;
  const t = tunedRecipes()[f.recipe];
  // Physical rules: resting fields make nothing, a thinning deposit gives less and never more than is left, a peaker reserve adds.
  return Math.min(f.reserve ?? Infinity, Math.floor(t.capacityMilli * countOf(f) * levelScale(f.level) * staffOutputFactor(f.recipe, staffedPct(f)) * (f.laborValue ?? 1) * seasonFactor(f.recipe, tick) * physicalFactor(f)));
}

/** Share of its crew a building keeps on: a skeleton while it is paused or its fields rest, nobody once its deposit is dug out, everybody while it is closed for retooling. */
export function crewKept(f: Facility): number {
  if (f.retool) return 1;
  if (f.reserve === 0 && (f.reserve0 ?? 0) > 0) return 0;
  return f.paused || f.resting ? 0.3 : 1;
}
export function weeklyWages(f: Facility): number {
  if (f.buildTicksLeft > 0) return 0;
  const t = tunedRecipes()[f.recipe];
  const normal = crewOf(f) * (f.wageRate ?? K.weeklyWage[t.wageTier]) * K.stanceWage[f.retool ? 'standard' : f.stance];
  return Math.round(normal * (staffPctOf(f) / 100) * (f.laborFill ?? 1) * crewKept(f));
}
export function headcount(f: Facility): number {
  if (f.buildTicksLeft > 0) return 0;
  return crewOf(f) * (staffPctOf(f) / 100) * (f.laborFill ?? 1) * crewKept(f);
}

/** Admin overhead as a share of payroll and base overhead, by load against the Complexity cap. */
export function adminRateAt(ratio: number): number {
  const under = K.adminFloorRate + (K.adminBaseRate - K.adminFloorRate) * Math.pow(Math.min(1, Math.max(0, ratio)), K.adminUnderPower);
  return under + K.adminOverScale * (Math.exp(K.adminOverK * Math.min(K.adminOverMaxShare, Math.max(0, ratio - 1))) - 1);
}
export interface Complexity {
  /** Load and cap in Complexity units. The cap is what this founder can run of a company shaped like this one. */
  total: number; cap: number; ratio: number; adminRate: number;
  /** The same cap and ratio by the founder's own spans, without what the executives add. Learning and the reset go by these. */
  ownCap: number; ownRatio: number;
  /** The load by the span that carries it, before the founder's skills are counted. */
  parts: Spans;
}
/** How much of an Employee's work counts at a given Complexity load: all of it up to the cap, less beyond. */
export function laborValueAt(ratio: number): number {
  return Math.exp(-K.overCapLaborK * Math.max(0, ratio - 1));
}
/** `extra`: one more building. `without`: a building left out, for what the load would be with `extra` in its place. */
/** What running `steps` production steps adds on top of the charge per building type: nothing for two, then more for each further step. */
export function furtherStepLoad(steps: number): number {
  const n = Math.max(0, steps - 2);
  return (K.cuFurtherStepRise * n * (n + 1)) / 2;
}
/**
 * What running several things weighs, before the steps of a chain: a further product a little, a further specialization more, a further
 * building type a lot.
 * - Specializations and building types are drawn as a web, joined where the company makes a product of the one in the other. Every separate piece
 *   after the first is something wholly new and weighs like a building type. Inside a piece, a specialization in a type already run, or a type
 *   inside a specialization already run, weighs like a specialization. Every product beyond that weighs like a product.
 * - A type that works at two production steps counts once for each, so making your own parts is a step like any other.
 * - Making a product and its own ingredient in one type and one specialization is a step up the chain too: it weighs like a second specialization.
 */
function rangeLoad(ids: readonly ProductId[]): number {
  if (!ids.length) return 0;
  const lines = new Set(ids.map((id) => buildingTypeOf(id) + '|' + RECIPES[id].tier)), specs = new Set(ids.map((id) => specializationOf(id).id)), types = new Set(ids.map(buildingTypeOf));
  // Each specialization starts as a piece of its own, and each building type joins those it holds.
  const piece = new Map([...specs].map((x) => [x, x]));
  for (const t of types) {
    const held = new Set(ids.filter((id) => buildingTypeOf(id) === t).map((id) => piece.get(specializationOf(id).id)!)), [into] = held;
    for (const [x, at] of piece) if (held.has(at)) piece.set(x, into);
  }
  const pieces = new Set(piece.values()).size, within = specs.size + types.size - 2 * pieces;
  return K.cuPerExtraBuildingType * (pieces - 1 + lines.size - types.size) + K.cuPerExtraSpecialization * within + K.cuPerExtraProduct * (ids.length - pieces - within)
    + (K.cuPerExtraSpecialization - K.cuPerExtraProduct) * ownChainSteps(ids);
}
/** How many steps up a chain these products make inside one building type and one specialization: for each such pair the longest run of products that go into one another, less one. */
export function ownChainSteps(ids: readonly ProductId[]): number {
  const place = (id: ProductId): string => buildingTypeOf(id) + '|' + specializationOf(id).id, depth = new Map<ProductId, number>();
  const steps = (id: ProductId): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    depth.set(id, 0);
    const from = RECIPES[id].inputs.filter((x) => !x.optional && !x.isEquipmentWear && x.productId !== id && ids.includes(x.productId) && place(x.productId) === place(id));
    const n = from.reduce((a, x) => Math.max(a, 1 + steps(x.productId)), 0);
    depth.set(id, n);
    return n;
  };
  const most = new Map<string, number>();
  for (const id of ids) most.set(place(id), Math.max(most.get(place(id)) ?? 0, steps(id)));
  return [...most.values()].reduce((a, n) => a + n, 0);
}
export function complexity(s: GameState, extra?: { recipe: ProductId; level: number; crew: number }, without?: Facility): Complexity {
  // Computer-run companies pay a flat admin rate; the Complexity ladder is the player's game.
  if (s.ai) return { total: 0, cap: K.cuCap, ratio: 0, ownCap: K.cuCap, ownRatio: 0, adminRate: K.aiAdminRate, parts: { workforce: 0, footprint: 0, vertical: 0 } };
  const built: { recipe: ProductId; level: number; crew: number; features?: number; count?: number }[] = (without ? s.facilities.filter((f) => f !== without) : s.facilities).map((f) => ({
    recipe: f.recipe, level: f.level, crew: headcount(f), count: countOf(f), features: (f.features ?? []).filter((x) => !x.leaving && x.id !== 'computerization').length,
  }));
  // A port or airfield is one more site of the freight trade, with its crew.
  for (const t of terminalsOf(s)) built.push({ recipe: 'M28', level: Math.max(1, t.level), crew: terminalStaff(t) });
  // What the load would be with one more building.
  if (extra) built.push(extra);
  const schooled = industryRelief(s);
  const count = new Map<ProductId, number>();
  const tiers = new Set<string>();
  const domains = new Set<string>();
  let sites = 0;
  let labor = 0;
  for (const b of built) {
    // Running wide: every building after the first of one type weighs less, wherever it stands.
    const nth = count.get(b.recipe) ?? 0, n = b.count ?? 1;
    count.set(b.recipe, nth + n);
    if (!isLab(b.recipe)) { tiers.add(RECIPES[b.recipe].tier); domains.add(RECIPES[b.recipe].domain); }
    // A founder who knows the industry runs its people and buildings with less effort.
    const ease = 1 - (schooled[RECIPES[b.recipe].domain] ?? 0);
    sites += ease * (K.cuPerSite * (1 + K.cuPerSiteLevel * (b.level - 1)) * ((nth ? K.cuSiteRepeat : 1) + (n - 1) * K.cuSiteRepeat) /* capital-markets: a bought block counts every building in it */ + FEATURE_RULES.cuEach * (b.features ?? 0));
    labor += ease * K.cuPerFte * b.crew;
  }
  // A lab is run like any other building, with its crew and its site, but it is no further thing to run: it leaves this part as it is.
  const vertical = rangeLoad([...count.keys()].filter((id) => !isLab(id))) + furtherStepLoad(tiers.size);
  const sector = 1 + K.cuSectorPenalty * Math.max(0, domains.size - 1);
  const parts: Spans = { workforce: sector * labor, footprint: sector * sites, vertical: sector * vertical };
  const total = parts.workforce + parts.footprint + parts.vertical;
  // Each span of the founder carries its own kind of load: a span at twice the starting level carries twice as much.
  const against = (g: Spans): { ratio: number; cap: number } => {
    const felt = parts.workforce / g.workforce + parts.footprint / g.footprint + parts.vertical / g.vertical;
    return { ratio: felt / K.cuCap, cap: felt > 0 ? (K.cuCap * total) / felt : (K.cuCap * (g.workforce + g.footprint + g.vertical)) / 3 };
  };
  const g = spanFactors(s), lifts = spanLifts(s), own = against(g);
  // An executive adds to the one span it looks after.
  const { ratio, cap } = lifts ? against({ workforce: g.workforce * lifts.workforce, footprint: g.footprint * lifts.footprint, vertical: g.vertical * lifts.vertical }) : own;
  return { total, cap, ratio, ownCap: own.cap, ownRatio: own.ratio, adminRate: adminRateAt(ratio), parts };
}

/**
 * What a building would fetch today, apart from its books: the shell at its cost less age, never under the residual share,
 * and each machine at what a dealer pays for its quality today. Neither can exceed what was paid, so building or
 * buying to resell never pays, and values cannot feed more borrowing than was spent.
 */
export function marketValue(s: GameState, f: Facility): { shell: number; machines: number; /** The land it owns, before the cost of selling it. */ land: number; total: number } {
  const land = landValue(s, f.city ?? 0, f.land);
  if (!f.machines) { const net = f.book - f.accumDep; return { shell: net, machines: 0, land, total: net + land }; }
  let cost = 0, charged = 0, machines = 0;
  for (const m of f.machines) {
    const v = m.v ?? machineUnitCost(s, f);
    cost += Math.round(v * m.n); charged += m.d ?? 0;
    // Never more than was paid, so that buying to resell or to borrow against cannot pay.
    machines += m.n * Math.min(v, tradeInValue(s, f, m.q));
  }
  const shellCost = Math.max(0, f.book - cost), shellDep = Math.max(0, f.accumDep - charged);
  const shell = Math.round(shellCost * Math.max(K.shellResidual, 1 - (shellCost > 0 ? shellDep / shellCost : 0)) * landFactor(f));
  return { shell, machines: Math.round(machines), land, total: shell + Math.round(machines) + land };
}
/** The same for a port or airfield: its works at their cost less age, never under the residual share, and the land it owns. */
export function terminalValue(s: GameState, t: Terminal): { works: number; land: number; total: number } {
  const works = Math.round(t.book * Math.max(K.shellResidual, 1 - (t.book > 0 ? t.accumDep / t.book : 0)));
  const land = landValue(s, t.city, t.land);
  return { works, land, total: works + land };
}
/** What the land under a building does to its worth: a mine with half its deposit dug, or a farm on worn soil, fetches less. 1 for other buildings. */
export function landFactor(f: Facility): number {
  if (f.reserve !== undefined && f.reserve0) return 1 - K.depositShareOfValue * (1 - Math.min(1, Math.max(0, f.reserve / f.reserve0)));
  if (RECIPES[f.recipe].agriculture && f.soil !== undefined && f.site > 0) return 1 - K.soilShareOfValue * (1 - Math.min(1, Math.max(0, f.soil / f.site)));
  return 1;
}
/** Set by the carriers module: what a company's freight lanes would fetch if closed today. */
let laneWorth: ((s: GameState) => number) | null = null;
export function setLaneWorth(fn: typeof laneWorth): void { laneWorth = fn; }
export function netPpe(s: GameState): number {
  return s.ledger.ppe + s.ledger.accumDep;
}
/**
 * capital-markets: what a lender counts for the buildings, machines, land, terminals and lanes: what they would fetch today,
 * not what the books still carry. Computer-run companies rent their land, and their terminals are in their books.
 */
export function siteWorth(s: GameState): number {
  return s.ai ? netPpe(s) : s.facilities.reduce((a, f) => a + marketValue(s, f).total, 0) + (s.plots ?? []).reduce((a, p) => a + landValue(s, p.city, p), 0)
    + terminalsOf(s).reduce((a, t) => a + terminalValue(s, t).total, 0) + (laneWorth?.(s) ?? 0);
}
/**
 * capital-markets: what winding the company up brings in for all of that. The cities buy land back at its worth less the selling
 * fee, whatever the reason. Buildings, terminal works and lanes go at the audited floor, and for less after a failure.
 */
export function clearance(s: GameState, failed = false): { land: number; total: number } {
  const factor = failed ? F.distressFactor : 1;
  if (s.ai) return { land: 0, total: Math.max(0, Math.round(factor * K.resetAssetFloor * netPpe(s))) };
  let land = (s.plots ?? []).reduce((a, p) => a + saleProceeds(landValue(s, p.city, p)), 0), built = 0;
  for (const f of s.facilities) { const v = marketValue(s, f); built += v.shell + v.machines; land += saleProceeds(v.land); }
  for (const t of terminalsOf(s)) { const v = terminalValue(s, t); built += v.works; land += saleProceeds(v.land); }
  return { land, total: Math.max(0, Math.round(factor * K.resetAssetFloor * built) + Math.round(factor * (laneWorth?.(s) ?? 0))) + land };
}
/** capital-markets: what the bonds a company holds are worth: at this week's prices, or at the part lenders count of them. */
export function heldBondsWorth(s: GameState, how: 'price' | 'lenders'): number {
  let sum = 0;
  for (const [id, h] of Object.entries(s.bondsOwned ?? {})) {
    const b = s.capital?.bonds.find((x) => x.id === Number(id));
    if (b) sum += Math.floor(h.face * (how === 'price' ? b.mark ?? 1 : F.heldBondShare[b.grade ?? b.gradeAtIssue]));
  }
  return sum;
}
/**
 * capital-markets: the bonds held that a company paid for itself: what lenders count of them, less everything it owes that carries
 * interest. Lenders ignore the rest, so borrowing to lend lifts neither a rating nor a limit. Negative when debt is larger.
 */
function ownHeldBonds(s: GameState): number {
  const l = s.ledger;
  return s.bondsOwned ? heldBondsWorth(s, 'lenders') + l.revolver + l.overdraft + l.taxLoan + l.bonds + l.bondInterest + l.acquisitionLoan + l.absenceLoan : 0;
}
/** capital-markets: the borrowing limit before the credit rating moves it (the limit of a BBB company). */
export function borrowingBase(s: GameState): number {
  return K.ltvPpe * siteWorth(s) + K.ltvInventory * stockWorth(s) + F.heldBondLtv * Math.max(0, ownHeldBonds(s)); // capital-markets: the last one
}
export function creditLimit(s: GameState): number {
  return Math.max(0, Math.round(ltvMult(s.credit?.grade) * borrowingBase(s))); // capital-markets: scaled by the rating
}
export function creditAvailable(s: GameState): number {
  let line = creditLimit(s) + s.ledger.revolver;
  // capital-markets: drawing the line uses up what the bonds held add to it, so less is left than the limit shows.
  const held = ownHeldBonds(s), part = ltvMult(s.credit?.grade) * F.heldBondLtv;
  if (held > 0 && line > 0) line = Math.floor(line / (1 + part) <= held ? line / (1 + part) : line - part * held);
  return Math.max(0, s.ledger.bonds + s.ledger.acquisitionLoan + s.ledger.absenceLoan < 0 ? Math.min(line, debtRoom(s)) : line); // capital-markets: bonds, a takeover loan and a government absence loan use up part of the debt cap
}
/** capital-markets: what lenders count as the company's assets: buildings at what they would fetch, stock and cash. */
export function creditAssets(s: GameState): number {
  return siteWorth(s) + stockWorth(s) + Math.max(0, s.ledger.cash) + Math.max(0, ownHeldBonds(s));
}
/** capital-markets: how far the credit line, bonds, takeover loan and absence loan together are below the most the rating allows. Negative when over it. */
export function debtRoom(s: GameState): number {
  return Math.floor(termsOf(s.credit?.grade).debtCap * creditAssets(s)) + s.ledger.revolver + s.ledger.bonds + s.ledger.acquisitionLoan + s.ledger.absenceLoan;
}
/** capital-markets: set by `ensureCapital`: what the founder's own securities would sell for. */
let portfolioWorth: ((s: GameState) => number) | null = null;
export function setPortfolioWorth(fn: typeof portfolioWorth): void { portfolioWorth = fn; }
export function founderNetWorth(s: GameState): number {
  const company = s.ledger.cash + s.ledger.inventory + netPpe(s) + s.ledger.land + s.ledger.surveys + s.ledger.research
    + s.ledger.revolver + s.ledger.overdraft + s.ledger.taxLoan + s.ledger.taxesPayable + s.ledger.taxesDuePriorYear
    + s.ledger.bonds + s.ledger.bondInterest + s.ledger.goodwill + s.ledger.acquisitionLoan + s.ledger.absenceLoan + s.ledger.bondsHeld; // capital-markets:
  // capital-markets: outside shareholders own their part of a public company; the founder's securities are the founder's.
  const own = s.capital?.listings.find((x) => x.key === keyOf(s));
  return s.personal.cash + (own?.public ? Math.floor(company * (own.held.founder / own.shares)) : company) + (portfolioWorth?.(s) ?? 0);
}

export interface Estimate {
  capex: number;
  /** For a player's new building: the part of `capex` that is machines, bought after it is built, and the quality that price buys. */
  machines: number; machineQ: number;
  /** A player's store: the goods it keeps on its shelves, which `roic` counts as money tied up beside `capex`. */
  stock?: number;
  /** Land it needs, in units, where, and how it is taken: the price to buy it (part of `capex`), or a week's rent. */
  landUnits: number; district: DistrictId; tenure: Tenure; land: number; rent: number;
  /**
   * At today's going price. For a player's good no computer-run company makes, a new site is at the going price once one has entered,
   * and a building that stands at what it can ask today.
   */
  weeklyRevenue: number; materials: number; wages: number; maintenance: number;
  depreciation: number; overhead: number; propertyTax: number; pretax: number; afterTax: number;
  /** Expected weekly freight to reach households in other cities. */
  freight: number;
  /** After-tax annual return on the build cost, on the same price as `weeklyRevenue`. */
  roic: number; quality: number;
  /** True when local household demand, not the building, limits what it can sell. */
  demandLimited: boolean;
  /**
   * For a new site of a player's good no computer-run company makes: the share over today's going price it can ask until one does, and the
   * return a year at that price. Neither is in the figures above.
   */
  early?: { premium: number; roic: number };
  /**
   * For a player's new site of a service whose customers build up from week to week: how many weeks that takes, from the first to a full
   * building. The figures above are for the full building.
   */
  opening?: { weeks: number };
  /**
   * A lab: it sells nothing, so `weeklyRevenue` is 0 and the profit and return are its costs. `cost`: what it costs a week, before tax. `research`: what it
   * adds in a week at full work to our own research on the product asked about, at the level we have now, as a share of the bar. Left out when none was named.
   */
  lab?: { cost: number; research?: number };
}
/** How a service of a player gains customers each week: `growth` times last week's, and `start` of its capacity. A marketing chief makes both larger. */
export function customPace(s: GameState): { growth: number; start: number } {
  const more = fasterCustom(s);
  return more > 0 ? { growth: 1 + (K.customGrowth - 1) * (1 + more), start: K.customStart * (1 + more) } : { growth: K.customGrowth, start: K.customStart };
}
/** Weeks a new service takes to fill at that pace, where nothing but the pace holds it back. Households are won more slowly: see `fillWeeks` in the tick. */
function weeksToFill(s: GameState): number {
  const { growth, start } = customPace(s);
  let share = start, weeks = 0;
  while (share < 1 && weeks < K.ticksPerYear) { share = share * growth + start; weeks++; }
  return weeks;
}
/** True when a player's new site of this can only fill as fast as customers find it. The rule is in `customAllowance` and `exchangeAllowance` in the tick. */
function fillsSlowly(s: GameState, id: ProductId): boolean {
  // A store opens all its shelves at once.
  if (s.ai || RECIPES[id].storable || isStore(id) || isLab(id)) return false;
  if (sellsLocally(id)) return true;
  // Freight (M28) is also handed a share of the realm's traffic, and the outside book takes a service at once where no computer-run company makes it or nobody uses it.
  return id !== 'M28' && madeByComputers(s, id) && (!s.realmNeeds || (s.realmNeeds[id] ?? 0) > 0);
}
/**
 * Milli-units a week our sites of a service could do and have no customers for: idle hours and unsold work. A service sold to households
 * counts its sites in that city alone, any other counts them all. Sites that sold nearly all they made are held back by how fast
 * customers find them, not by a lack of them, so their idle hours do not count.
 */
function idleService(s: GameState, id: ProductId, city: number): number {
  const { sites, unsold, gaining } = serviceWork(s, id, city);
  return gaining ? unsold : sites.reduce((a, f) => a + (f.lastNote.startsWith('Limited') ? capacityOf(f, s.tick + 1) * (1 - f.lastUtil) : 0), unsold);
}
/** True while the sites of a service, those in one city for one sold to households, sell about all they make and so are still gaining customers. Also before their first week. */
export function gainsCustom(s: GameState, id: ProductId, city: number): boolean {
  const { made, gaining } = serviceWork(s, id, city);
  return made <= 0 || gaining;
}
/** Last week of a service, those sites of ours counted that `idleService` counts. */
function serviceWork(s: GameState, id: ProductId, city: number): { sites: Facility[]; made: number; unsold: number; gaining: boolean } {
  const local = sellsLocally(id), all = s.facilities.filter((f) => f.recipe === id && f.buildTicksLeft === 0 && !f.paused);
  const sites = local ? all.filter((f) => (f.city ?? 0) === city) : all;
  const made = sites.reduce((a, f) => a + capacityOf(f, s.tick) * f.lastUtil, 0);
  // Work left unsold at the week's close is kept for the company as a whole. With sites in other cities too, ours here is what they made less what sold.
  let unsold = sites.length ? s.wip?.[id]?.qty ?? 0 : 0;
  if (sites.length < all.length) unsold = Math.min(unsold, Math.max(0, made - (s.lastLocal?.[`${city}:${id}`] ?? 0)));
  // Each week a service makes K.customGrowth times what it sold and K.customStart of its capacity more. So one that has stopped gaining
  // customers leaves a tenth or more of its work unsold, and half of what the growth adds tells the two apart. A company alone in its
  // world has no such allowance for what it sells to other companies.
  const gaining = made > 0 && unsold < (made * (1 - 1 / K.customGrowth)) / 2 && (local || companiesOf(worldOf(s)).length > 1);
  return { sites, made, unsold, gaining };
}
/**
 * Milli-units a week of a service that a computer-run company plans for its own buildings: what they needed for the work they found takers for last week.
 * Its stores are not among them, as they buy services on the exchange. A building that ran short of something, or has no week behind it, is planned at full.
 */
export function ownWork(c: GameState, id: ProductId, tick: number): number {
  let need = 0;
  for (const f of c.facilities) {
    if (isStore(f.recipe)) continue;
    const busy = f.lastUtil > 0 && !f.lastNote.startsWith('Short of') ? f.lastUtil : 1;
    for (const i of inputsOf(f)) if (i.productId === id && !i.optional) need += Math.ceil(capacityOf(f, tick) * busy * i.qty);
  }
  return need;
}
/** What a building of ours makes, or will make once it is changed over. */
const becomes = (f: Facility): ProductId => f.retool?.to ?? f.recipe;
/** Milli-units a week it can do with its crew and machines in place, also while it is being built or changed over. */
const whenReady = (f: Facility): number => tunedRecipes()[becomes(f)].capacityMilli * levelScale(f.retool?.level ?? f.level) * staffOutputFactor(becomes(f), f.staffPct);
/**
 * Milli-units a week one more site of a service sold to companies would sell, while a site of ours is not full yet: under construction, or still gaining
 * customers. Null where all of ours are full, or we have none. Companies share their orders among all makers at the going price, by what each has on
 * offer. So our sites are first given the customers they will end up with, and the new one gets what it adds to that.
 */
function customersForAnother(s: GameState, id: ProductId, size: number, replaces?: Facility): number | null {
  // What homes buy is counted by city. Freight, and a service that no computer-run company makes, sell to others than companies.
  if (sellsLocally(id) || !fillsSlowly(s, id)) return null;
  const ours = s.facilities.filter((f) => f !== replaces && !f.paused && becomes(f) === id);
  if (!ours.some((f) => f.buildTicksLeft > 0 || f.retool || f.lastUtil < 0.999)) return null;
  const all = ours.reduce((a, f) => a + whenReady(f), 0);
  const wanted = s.wanted?.[id] ?? 0, offered = s.offered?.[id] ?? 0;
  // A realm's first weeks have no sales to go by.
  if (s.tick < 4 || wanted <= 0 || offered <= 0) return null;
  const others = Math.max(0, offered - (s.lastLocal?.[`x:${id}`] ?? 0) - (s.wip?.[id]?.qty ?? 0));
  const { growth, start } = customPace(s);
  const sells = (most: number): number => {
    let sold = 0;
    for (let week = 0; week < K.ticksPerYear; week++) { const offer = Math.min(most, sold * growth + most * start); sold = offer * Math.min(1, wanted / (others + offer)); }
    return sold;
  };
  return sells(all + size) - sells(all);
}
/** Steady-state weekly economics of one facility at today's prices, full utilisation, for a staffing percent. */
/** Last week's sales, from the flows the tick recorded. */
export function trailingRevenue(s: GameState): number {
  let r = 0;
  for (const fl of Object.values(s.flows)) r += fl?.revenue ?? 0;
  return r;
}
/** How many quality points a computer-run maker of this product trails by: worth K.aiQualityEdge of return on its buildings. */
export function rivalQualityGap(id: ProductId): number {
  const t = tunedRecipes()[id];
  if (t.def.qualityModel === 'QUALITYLESS_CAPACITY') return K.aiQualityGap;
  const [lo, hi] = K.aiQualityGapRange;
  return Math.min(hi, Math.max(lo, (50 * K.aiQualityEdge) / Math.max(0.01, qualitySlopeOf(id) * t.turnover)));
}
/** The quality a well-kept building on standard pay makes from inputs of a quality, ordinary ones if none is given. */
export function naturalQuality(recipe: ProductId, input = K.marketQuality): number {
  const w = qualityWeightsOf(recipe);
  return 100 * ((w.input ?? 0) * (input / 100) + (w.machinery ?? 0) * K.machineQualityFixed + (w.labor ?? 0) * K.stanceSkill.standard
    + ((w.deposit ?? 0) + (w.fertility ?? 0) + (w.nodeFit ?? 0) + (w.capitalOrAlignment ?? 0)) * 0.65);
}
/** What a computer-run maker's quality is worth over the going price, which is for standard quality. Same rule as `costPrice` in the rivals module. */
export function makerMult(s: GameState, id: ProductId): number {
  return RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, makerQuality(s, id));
}
/** The quality a computer-run maker's goods come out at, in the world of `s`. */
export const makerQuality = (s: GameState, id: ProductId): number => Math.max(0, withComputerResearch(s, id, naturalQuality(id)) - rivalQualityGap(id));
export function estimate(s: GameState, recipe: ProductId, level = 1, staffPct = 100, extraSite = true, automation = 0, city = 0, siteIndex?: number, site: { district?: DistrictId; tenure?: Tenure; /** A building of ours that would be turned into this one: the load counts the new site in its place. Goes with `extraSite`. */ replaces?: Facility; /** Land units it stands on already. What it does not need stays with it. */ holds?: number; /** It runs a dedicated line. */ dedicated?: boolean; /** For a lab: what it would research. */ researching?: ProductId; /** It uses the premium inputs of its product. Left out, it makes the plain one. */ premium?: boolean; /** It ships to homes. Left out, it does where we sell this product to homes already. */ shipHome?: boolean } = {}): Estimate {
  const district = site.district ?? homeDistrict(recipe), tenure = site.tenure ?? defaultTenure();
  // Shoppers passing by. It only counts where trade, not the building, is the limit.
  const traffic = s.ai ? 1 : trafficIn(recipe, district);
  const t = tunedRecipes()[recipe];
  const w = qualityWeightsOf(recipe);
  // A player's workforce is as skilled as the founder's expertise in the industry makes it.
  const lab = isLab(recipe);
  // A player's building works with what it would really be sold: better inputs than standard ones where makers offer them, at their price. A lab's work has
  // no quality, and what its week costs also sets what research is worth in the books, so that goes by the going prices alone.
  const supplies = new Map(s.ai || lab ? [] : t.inputs.filter((i) => !i.optional || (site.premium && i.premium !== undefined)).map((i) => [i.productId, supplyQuote?.(s, recipe, i.productId, city) ?? null]));
  let inputQ = K.marketQuality, graded = 0, points = 0;
  // Each input counts by its worth, as in production.
  for (const i of t.inputs) { const q = i.optional ? null : supplies.get(i.productId); if (q && RECIPES[i.productId].qualityModel !== 'QUALITYLESS_CAPACITY') { const n = i.qty * RECIPES[i.productId].referenceUnitPriceCents; graded += n; points += n * q.quality; } }
  if (graded > 0) inputQ = points / graded;
  const { research, royalty } = researchLately(s, recipe), plain = naturalQuality(recipe, inputQ) + 100 * (w.labor ?? 0) * (laborSkill(s, recipe) - K.stanceSkill.standard),
    extras = site.premium ? t.inputs.filter((i) => i.premium !== undefined) : [], quality = withResearch(s, recipe, plain + premiumLift(plain, extras.map((i) => ({ cover: 1, points: premiumPoints(i.premium!, supplies.get(i.productId)?.quality ?? K.marketQuality) }))), research);
  const after = extraSite && !s.ai ? complexity(s, { recipe, level, crew: normalCrew(recipe, level) * (staffPct / 100) }, site.replaces) : complexity(s);
  // Over the cap every hour is still paid, but each unit takes more of them.
  const out = staffOutputFactor(recipe, staffPct) * (s.ai ? 1 : laborValueAt(after.ratio));
  let units = (t.capacityMilli * levelScale(level) * out) / 1000;
  // A crop in the wrong climate brings in less for the same land, crew and care.
  const harvest = climateYield(s, recipe, city);
  units *= harvest;
  const local = s.econ?.[city];
  let demandLimited = false;
  if (local && isConsumerProduct(recipe) && !t.def.storable) {
    // It cannot be shipped, so it sells only to this city's households, less what our sites there already make.
    let mine = 0;
    if (extraSite) for (const f of s.facilities) if (becomes(f) === recipe && (f.city ?? 0) === city && f !== site.replaces) mine += (f.buildTicksLeft > 0 || f.retool ? whenReady(f) : capacityOf(f, s.tick + 1)) / 1000;
    // One company gets at most this share of the money the city's households have for a service (`clearHouseholds`), which buys fewer units the better and dearer they are.
    const unit = priceIn(s, recipe, city) * (t.def.qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(recipe, quality));
    const reach = Math.max(0, ((local.budget[recipe] ?? 0) * K.maxHouseholdShare * traffic) / unit - mine);
    if (reach < units) { units = reach; demandLimited = true; }
  }
  if (extraSite && !t.def.storable && !lab) {
    // A service we already run with idle hours or unsold work has no customers waiting for another site.
    const spare = idleService(s, recipe, city);
    if (spare > 0) { units = Math.max(0, units - spare / 1000); demandLimited = true; }
    // Sites of ours that are being built or filling up will want customers too.
    const left = customersForAnother(s, recipe, units * 1000, site.replaces);
    if (left !== null && left < units * 1000) { demandLimited ||= left < units * 970; units = left / 1000; }
  }
  // A store sells only what the city's shoppers buy, and they have other stores to go to.
  const outlook = isStore(recipe) && !s.ai && s.tick >= 4 ? storeOutlook?.(s, recipe, city, Math.round(units * 1000), traffic, quality, extraSite) ?? null : null;
  if (outlook) { units *= outlook.sold; demandLimited = outlook.sold < 0.97; }
  else if (isStore(recipe) && !s.ai) {
    // A realm's first weeks have no sales to go by. The stores already there are taken to sell 95% of their space, and one more shares that trade.
    let space = 0;
    for (const c of runningOf(worldOf(s))) for (const f of c.facilities) if (f.recipe === recipe && (f.city ?? 0) === city && f.buildTicksLeft === 0 && !f.paused) space += (capacityOf(f, s.tick + 1) * countOf(f)) / 1000;
    if (space > 0) { units = Math.min(units, (units * space * 0.95 * traffic) / (space + (extraSite ? units : 0))); demandLimited = true; }
  }
  // A player's store keeps the going shelf price less what the goods cost delivered. The city's figure for the store type is
  // what all its stores kept, computer-run ones on their thinner markup included, and a store's own quality draws shoppers
  // but adds nothing to the price of the goods, so neither is a guide to it.
  const kept = outlook ? outlook.kept : isStore(recipe) && !s.ai ? storeMargin?.(s, recipe, city) ?? null : null;
  const flat = t.def.qualityModel === 'QUALITYLESS_CAPACITY';
  // A good nobody else makes sells at a premium over a going price that is itself only the catalog's. Both end when a computer-run
  // company enters and prices from its cost, long before the building has paid for itself. So the figures for a new site are at the
  // price that entrant would set. It asks for goods of its own quality, and a going price is for standard quality, so its ask is restated.
  // A building that already stands is judged on what it earns today, premium and all.
  const entrant = extraSite && !lab && soldAgainstImports(s, recipe) ? entrantQuote?.(s, recipe, city) ?? null : null;
  const premium = makerPremium(s, recipe) - 1;
  const going = priceIn(s, recipe, city);
  const lasting = entrant !== null ? entrant / makerMult(s, recipe) : extraSite ? going : going * (1 + premium);
  const revenueAt = (price: number): number => (lab ? 0 : kept !== null ? units * kept : units * price * (flat || isStore(recipe) ? 1 : qualityMult(recipe, quality)));
  let materials = 0;
  // A player's inputs cost what the offers it would buy from ask for their quality, carried to the city. Where something cannot be had within its limits, all go at the going prices.
  const offered = supplies.size > 0 && [...supplies.values()].every((q) => q !== null);
  for (const i of t.inputs) if (!i.optional || extras.includes(i)) {
    const q = offered ? supplies.get(i.productId) : null;
    materials += units * i.qty * (q ? q.unit + q.freight : priceOf(s, i.productId) * (entrant !== null ? makerMult(s, i.productId) : 1 + K.defaultBidPremium / 2));
  }
  const wages = normalCrew(recipe, level) * automationHoursFactor(automation) * (site.dedicated ? FEATURE_RULES.dedicatedHours : 1) * (local?.wage[t.wageTier - 1] ?? K.weeklyWage[t.wageTier]) * (staffPct / 100);
  const base = baseCapex(recipe, level);
  const kth = siteIndex ?? s.facilities.length + (extraSite ? 1 : 0);
  // A player's building goes up empty. Its machines are an expected cost, priced at the cheapest on offer today.
  const { cost: machines, quality: machineQ } = s.ai ? { cost: 0, quality: K.marketQuality } : machineSetPrice(s, recipe, level, city, kth);
  // A player's machines are written down on their own clock below, so upkeep here is the parts alone. Counting the wearing
  // out as well, as the rate for a pooled set does, charged for the same machine twice.
  const machineUpkeep = !usesMachines(recipe) ? 0 : s.ai ? wearRateAt(K.defaultMaintFloor) * out * K.restoreCostShareOfCapex * base
    : K.wearPerShiftTick * K.defaultUpkeep * K.machineUpkeepMaxUndo * K.machineRepairCostShare * out * machines;
  // The land is bought at today's price or rented by the week. A building we already run holds its land, so nothing is added to our share.
  const held = site.holds ?? 0, need = Math.max(landUnits(recipe, level), held);
  const lot = s.ai ? null : quoteLand(s, city, district, need, extraSite ? need - held : 0);
  const land = lot && tenure === 'buy' ? lot.cost : 0, rent = !lot ? blockRent(s, recipe, level, city) : tenure === 'rent' ? lot.weekly : 0;
  const capex = (s.ai ? blockCost(recipe, level, kth) : shellCost(recipe, level, kth, district) + machines + land) + automation * automationCost(recipe, level)
    + (site.dedicated ? Math.round((shellCost(recipe, level, kth) + landRef(recipe) * level) * costShareOf('dedicatedLine', recipe)) : 0);
  // The shell is written down over twenty years, the machines on their own five-year clock. Land is not written down.
  const depreciation = s.ai ? capex / K.depreciationTicks : (capex - machines - land) / K.depreciationTicks + machines / K.machineDepreciationTicks;
  const propertyTax = (capex * K.propertyTaxRate) / K.ticksPerYear;
  const now = complexity(s).adminRate;
  const admin = extraSite && !s.ai ? complexity(s, { recipe, level, crew: normalCrew(recipe, level) * (staffPct / 100) }, site.replaces).adminRate : now;
  let overCap = 0;
  // A new building that pushes the company past its Complexity cap raises the admin rate on everything it already runs.
  if (admin > now) {
    let payroll = 0;
    for (const f of s.facilities) payroll += weeklyWages(f);
    for (const t of terminalsOf(s)) payroll += terminalWages(t);
    const last = trailingRevenue(s);
    overCap = (admin - now) * (payroll + K.sgaFixedWeekly + last * K.sgaRevenueShare);
  }
  // Inputs are carried in from where the realm makes them, unless the offers say from where, and buyers far away have to be met on price.
  const pays = freightPartOf(s);
  materials += units * ((offered ? 0 : inboundFreight(s, recipe, city, extras.length > 0) * pays) + royalty);
  // A store also ties money up in the goods on its shelves.
  const stock = isStore(recipe) && !s.ai ? Math.round(shelfStockCost(recipe) * levelScale(level)) : 0;
  // Shippable consumer goods sell into every city in proportion to its demand; freight is this week's price of the cheapest route.
  let freight = s.ai || lab ? 0 : units * distanceDiscount(s, recipe, city);
  if (s.econ && s.cities && isConsumerProduct(recipe) && t.def.storable) {
    let total = 0, weighted = 0;
    s.cities.forEach((c, i) => {
      const d = s.econ![i].demand[recipe] ?? 0;
      total += d; weighted += d * freightPerUnit(s, recipe, city, c.id);
    });
    // Sold straight to homes: the way there, parcel handling and pick-and-pack hours.
    const vol = t.def.freightWeightPer100 / 100, parcel = vol * (K.parcelFeePerM3Cents + (K.parcelHoursPerM3 * (local?.wage[0] ?? K.weeklyWage[1])) / K.hoursPerEmployeeWeek);
    const home = total > 0 ? (weighted / total) * pays : s.ai ? 0 : freight / Math.max(units, 1e-9);
    // Companies and stores carry what they buy themselves. So a player's building has these costs only on what it ships to homes, which is no more than those who see its offers want.
    let direct = 1;
    if (!s.ai) {
      let made = units * 1000;
      if (extraSite) for (const f of s.facilities) if (becomes(f) === recipe && f !== site.replaces) made += whenReady(f);
      direct = !(site.shipHome ?? shipsHome(s, recipe)) ? 0 : Math.min(1, (K.directReach * total) / Math.max(1, made));
    }
    freight = freight * (1 - direct) + units * (home + parcel) * direct;
  }
  // What is left of a week's revenue, with the costs that move with it: the selling and admin share, what the land takes, and tax.
  // The flat part of the overhead is paid once, whatever the company runs, so it is counted for the only building it has.
  const others = s.facilities.length + terminalsOf(s).length - (extraSite ? Number(!!site.replaces) : 1);
  const flatCost = s.ai || lab || others > 0 ? 0 : K.sgaFixedWeekly;
  const earn = (weeklyRevenue: number) => {
    // Upkeep of the machines, plus what the land takes: chemicals to hold a farm's soil, the search for a mine's next deposit.
    const maintenance = machineUpkeep + physicalUpkeep(recipe, weeklyRevenue / harvest, base, averageFind(s, recipe));
    const overhead = (flatCost + weeklyRevenue * K.sgaRevenueShare) * (1 + admin) + wages * admin + overCap;
    const pretax = weeklyRevenue - materials - wages - maintenance - depreciation - overhead - propertyTax - rent - freight;
    const afterTax = pretax > 0 ? pretax * (1 - K.corpTaxRate) : pretax;
    return { weeklyRevenue, maintenance, overhead, pretax, afterTax, roic: (afterTax * K.ticksPerYear) / (capex + stock) };
  };
  const week = earn(revenueAt(lasting)), studied = site.researching;
  return { capex, landUnits: need, district, tenure, land, rent, machines, machineQ, materials, wages, depreciation, propertyTax, freight,
    stock, quality, demandLimited, ...week, ...(lab ? { lab: { cost: -week.pretax, ...(studied ? { research: researchOf(s, recipe, units * 1000, studied) } : {}) } } : {}), ...(entrant !== null ? { early: { premium, roic: earn(revenueAt(going * (1 + premium))).roic } } : {}),
    ...(extraSite && fillsSlowly(s, recipe) ? { opening: { weeks: (sellsLocally(recipe) ? fillWeeks?.(s, recipe, city, units * 1000, traffic, quality) : null) ?? weeksToFill(s) } } : {}) };
}

/** The district of a city where one more building of this recipe would earn the best return, of its home and the others that suit it. */
export function bestDistrictFor(s: GameState, recipe: ProductId, city: number, tenure?: Tenure): DistrictId {
  let best = homeDistrict(recipe), bestRoic = -Infinity;
  for (const district of suitedDistricts(recipe)) {
    if (!districtOf(s, city, district)) continue;
    const r = estimate(s, recipe, 1, 100, true, 0, city, undefined, { district, tenure }).roic;
    if (r > bestRoic + 1e-12) { bestRoic = r; best = district; }
  }
  return best;
}

/** The city where one more building of this recipe would earn the best return today, in its home district. */
export function bestCityFor(s: GameState, recipe: ProductId): number {
  let best = 0, bestRoic = -Infinity;
  for (const c of s.cities ?? []) {
    const r = estimate(s, recipe, 1, 100, true, 0, c.id).roic;
    if (r > bestRoic + 1e-12) { bestRoic = r; best = c.id; }
  }
  return best;
}

// --- replacing machines -----------------------------------------------------------------------------
/** Whether a machine on offer is enough better than an old one to trade it in for. */
export const betterMachine = (quote: { quality: number } | null, old: number): boolean => quote !== null && quote.quality > old + 1;
export const NO_BETTER_MACHINE = "No new machine more than a point better than the weakest one is on offer within the building's limits";
