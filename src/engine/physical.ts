/**
 * Physical production rules (supply web, piece 5). Everything here is deterministic except the
 * prospecting roll for a new deposit.
 *
 *   Crops     A farm tends its fields every week, but the crop only reaches stock when it has grown for the
 *             recipe's growth time. A single farm brings it in as one harvest; a block of many farms plants in
 *             turn, so its harvests arrive week by week, each one growth time after it was sown.
 *   Soil      Each harvest wears the soil a little. Soil is the "fertility" part of crop quality. Chemicals and
 *             farm labor win it back up to a level the farm sets; fields rested in winter recover a little free.
 *   Deposits  Mines, wells and quarries hold a finite reserve. The best is dug first, so grade fades as it empties,
 *             and the last of it comes out slowly. A new deposit has to be prospected. Forests and fishing
 *             grounds grow back at about a normal week's take.
 *   Power     Cannot be stored. Households want more of it in summer and winter, and a plant can hold a peaker
 *             reserve that switches in above a price the owner sets, at a higher fuel cost.
 */
import { RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { tunedRecipes, isRenewable, soilUpkeepShare, depletionCapexShare, soilWearPerWeek, usesMachines } from '../data/balance.ts';
import { dateOf, post } from './ledger.ts';
import { blendOf, setGrade } from './lots.ts';
import { nextRandom } from './state.ts';
import type { Facility, GameState, Holding } from './state.ts';
import { priceIn } from './market.ts';
import { fitOf } from './districts.ts';
import { searchCostOf } from './executives.ts';
import { averageFind, countSearch, findGrade, findSize } from './survey.ts';

export { isRenewable, soilUpkeepShare, depletionCapexShare, soilWearPerWeek };

export const POWER: ProductId = 'E3';
export const CHEMICALS: ProductId = 'M9';
const WINTER = 3;

export function isCrop(id: ProductId): boolean { return !!RECIPES[id].agriculture; }
export function isExtraction(id: ProductId): boolean { return RECIPES[id].qualityModel === 'DEPLETING_EXTRACTION'; }
function sitesOf(f: Facility): number { return f.count ?? 1; }
/** Normal weekly output of the building or block, in milli-units, before staffing and season. */
function normalOutput(f: Facility): number {
  return tunedRecipes()[f.recipe].capacityMilli * sitesOf(f) * Math.pow(f.level, K.capacityGamma);
}

// --- Crops ----------------------------------------------------------------------------------

/** Weeks from sowing to harvest. */
export function growthTicks(id: ProductId): number { return RECIPES[id].agriculture?.growthCycleTicks ?? 0; }
/** A computer-run block stands for many farms sown in turn, so it harvests every week; a player's farm brings its crop in all at once. */
export function plantsInTurn(f: Facility): boolean { return f.count !== undefined; }
/** Weeks until this farm's next harvest reaches stock (0 = nothing in the ground). */
export function weeksToHarvest(f: Facility): number {
  const n = f.crop?.length ?? 0;
  if (!n) return 0;
  return plantsInTurn(f) ? 1 : Math.max(1, growthTicks(f.recipe) - n);
}
/** Units growing, in milli-units, and what they have cost so far. */
export function cropInGround(f: Facility): { qty: number; cost: number } {
  let qty = 0, cost = 0;
  for (const l of f.crop ?? []) { qty += l.qty; cost += l.cost; }
  return { qty, cost };
}
/** What a company's growing crops have cost so far. It sits in inventory until the harvest is sold. */
export function growingCropCost(c: GameState): number {
  let cost = 0;
  for (const f of c.facilities) for (const l of f.crop ?? []) cost += l.cost;
  return cost;
}
/**
 * Adds a week's growth to the fields and returns what is ready to harvest, if anything.
 * A single farm harvests everything once the first lot has grown its full time; a block harvests its oldest lot.
 */
export function growCrop(f: Facility, lot: Holding, share = 1): Holding | null {
  const cycle = growthTicks(f.recipe);
  const crop = (f.crop ??= []);
  crop.push({ ...lot, share });
  if (crop.length < cycle) return null;
  const ready = plantsInTurn(f) ? crop.splice(0, crop.length - cycle + 1) : crop.splice(0, crop.length);
  const out: Holding = { qty: 0, cost: 0, quality: 0 };
  for (const l of ready) { out.qty += l.qty; out.cost += l.cost; }
  const all = out.qty > 0 ? blendOf(ready) : lot;
  setGrade(out, all.quality, all.rp);
  return out;
}
/** Crops lost with their fields (a farm sold or closed): their cost leaves inventory as a loss. */
export function dropCrop(c: GameState, f: Facility): void {
  const { cost } = cropInGround(f);
  if (cost > 0) post(c.ledger, { cogs: cost, inventory: -cost });
  delete f.crop;
}
/**
 * How much a farm may tend this week before it would be growing more than it can sell. A crop sown now is sold a growth
 * time from now, so the farm looks at its unsold stock and at everything already in the ground, against what it expects
 * to sell over the growth time plus the weeks of stock it is allowed to hold. Sizes are in milli-units; `total` is this
 * week's capacity of all the company's working farms of the crop and `cap` this farm's part of it.
 */
export function cropRoom(c: GameState, f: Facility, cap: number, total: number, unsold: number, stockWeeks: number, tick: number): number {
  const ag = RECIPES[f.recipe].agriculture!;
  const season = ag.seasonalYieldMultiplier[dateOf(tick).season];
  // Sales run at the year's average, not at this season's yield.
  const normal = season > 0 ? total / season : total;
  // A single farm finishes the crop it has started. It only holds off sowing the next one while a whole harvest and more sits unsold.
  if (!plantsInTurn(f)) return f.crop?.length || unsold <= (stockWeeks + ag.growthCycleTicks) * normal ? cap : 0;
  // What is in the ground is counted in weeks of work, so a strong season's bigger lots do not read as a glut.
  let weeks = 0, farms = 0;
  for (const x of c.facilities) if (x.recipe === f.recipe && x.buildTicksLeft === 0 && !x.paused) { farms += sitesOf(x); for (const l of x.crop ?? []) weeks += (l.share ?? 1) * sitesOf(x); }
  const room = stockWeeks + ag.growthCycleTicks - unsold / Math.max(1, normal) - (farms > 0 ? weeks / farms : 0);
  return Math.max(0, Math.floor(cap * Math.min(1, room)));
}
/** Weeks of unsold output a single farm holds as a matter of course: its whole harvest lands at once. */
export function extraStockWeeks(f: Facility): number {
  return isCrop(f.recipe) && !plantsInTurn(f) ? growthTicks(f.recipe) : 0;
}
/** A going concern's fields are already sown: fills a computer-run block's fields with the weeks of growth behind it. */
export function sowGoingConcern(c: GameState, f: Facility, quality: number, fromOwners = true): void {
  if (!isCrop(f.recipe) || !plantsInTurn(f)) return;
  const t = tunedRecipes()[f.recipe];
  const ag = RECIPES[f.recipe].agriculture!;
  let unitCost = 0;
  for (const i of t.inputs) if (!i.optional) unitCost += i.qty * RECIPES[i.productId].referenceUnitPriceCents;
  f.crop = [];
  f.cropSites = sitesOf(f);
  let total = 0;
  for (let k = ag.growthCycleTicks - 1; k >= 1; k--) {
    const season = dateOf((((c.tick - k) % K.ticksPerYear) + K.ticksPerYear) % K.ticksPerYear).season;
    const qty = Math.floor(normalOutput(f) * ag.seasonalYieldMultiplier[season] * fitOf(c, f));
    const cost = Math.round((qty * unitCost) / 1000);
    f.crop.push({ qty, cost, quality });
    total += cost;
  }
  if (total > 0) { if (fromOwners) post(c.ledger, { inventory: total, paidIn: -total }); else post(c.ledger, { inventory: total, cash: -total }, c.cf, 'operating'); }
}
/**
 * A computer-run block stands for many farms sown in turn, so its fields follow its size: farms it adds come already sown
 * (it pays for what is in the ground), farms it closes still bring in what they had sown.
 */
function syncFields(c: GameState, f: Facility): void {
  if (!c.ai || !isCrop(f.recipe) || !plantsInTurn(f) || f.buildTicksLeft > 0) return;
  const n = sitesOf(f);
  if (!f.crop || !f.cropSites) { sowGoingConcern(c, f, f.lastQuality || K.marketQuality, false); return; }
  if (f.cropSites === n) return;
  // Farms that close still bring in what they had sown; only added farms change what is in the ground.
  if (n < f.cropSites) { f.cropSites = n; return; }
  const share = n / f.cropSites;
  let delta = 0;
  for (const l of f.crop) { const cost = Math.round(l.cost * share); delta += cost - l.cost; l.cost = cost; l.qty = Math.round(l.qty * share); }
  if (delta > 0) post(c.ledger, { inventory: delta, cash: -delta }, c.cf, 'operating');
  f.cropSites = n;
}

// --- Soil -----------------------------------------------------------------------------------

/** The soil today. Until it is first worked it is the grade the land was prospected at. */
export function soilOf(f: Facility): number { return f.soil ?? f.site; }
/** A week on the land: tending wears the soil in step with the work done; a resting winter field recovers. `part`: how much of the ordinary wear it sees (`soilWearOf`). */
export function wearSoil(f: Facility, util: number, tick: number, part = 1): void {
  const ag = RECIPES[f.recipe].agriculture;
  if (!ag || f.buildTicksLeft > 0) return;
  let soil = soilOf(f);
  if (util > 0) { soil = Math.max(K.soilMin, soil - soilWearPerWeek(f.recipe, f.site) * util * part); if (soil < 1e-9) soil = 0; }
  else if (dateOf(tick).season === WINTER) soil = Math.min(Math.max(soil, f.site), soil + K.fallowRecoveryPerWeek);
  f.soil = soil;
}
/** Share of a normal crop the soil grows: all of it while any soil is left, and a cut once it is truly at nothing. */
export function soilYield(f: Facility): number {
  if (!isCrop(f.recipe)) return 1;
  return soilOf(f) <= 1e-9 ? K.deadSoilYield : 1;
}
/** Chemicals, in milli-units, that lift this farm's soil by one whole point. */
export function chemPerSoilPoint(f: Facility): number {
  const value = (normalOutput(f) / 1000) * RECIPES[f.recipe].referenceUnitPriceCents * K.soilRestoreWeeksOfRevenue;
  return (value / RECIPES[CHEMICALS].referenceUnitPriceCents) * 1000;
}
/** The soil level a farm is working to hold. Computer-run farms keep theirs where it started. */
export function soilFloorOf(c: GameState, f: Facility): number {
  return f.soilFloor ?? (c.ai ? K.aiSoilFloor : 0);
}
/** Soil points the farm wants to win back this week, once the week's work has worn off `wear` more. */
export function soilWanted(c: GameState, f: Facility, wear = 0): number {
  if (!isCrop(f.recipe) || f.buildTicksLeft > 0) return 0;
  return Math.min(K.soilMaxRestorePerWeek, Math.max(0, Math.min(1, soilFloorOf(c, f)) - (wear > 0 ? Math.max(K.soilMin, soilOf(f) - wear) : soilOf(f))));
}

// --- Deposits -------------------------------------------------------------------------------

/** What an average deposit holds for one site of this building, in milli-units. */
export function averageReserve(id: ProductId, level: number): number {
  const years = isRenewable(id) ? K.renewableYears : K.reserveYears;
  return Math.round(tunedRecipes()[id].capacityMilli * Math.pow(level, K.capacityGamma) * K.ticksPerYear * years);
}
/** The prospecting roll for a deposit's size (see `findSize`). A living stock keeps its plain spread. */
export function rollReserve(c: GameState, id: ProductId, level: number, sites: number): number {
  // Computer-run blocks stand for many deposits, so theirs are what the average find is today.
  return Math.round(averageReserve(id, level) * sites * (c.ai ? averageFind(c, id) : findSize(c, id, nextRandom(c))));
}
/** The roll for the grade of a piece of land (see `findGrade`). */
export function rollGrade(c: GameState, id: ProductId): number { return findGrade(c, id, nextRandom(c)); }
/** Opens the deposit under a new building: the one a survey found there, or a roll. */
export function openDeposit(c: GameState, f: Facility, found?: number): void {
  if (!isExtraction(f.recipe)) return;
  f.reserve0 = found ?? rollReserve(c, f.recipe, f.level, sitesOf(f));
  if (found === undefined) countSearch(c, f.recipe, sitesOf(f));
  f.reserve = f.reserve0;
  f.reserveSites = sitesOf(f);
  // Part of what the building cost was finding this deposit.
  f.depositCost = prospectCost(f);
}
/** Share of the deposit still in the ground, 0 to 1 (1 for buildings with no deposit). */
export function reserveLeft(f: Facility): number {
  if (f.reserve === undefined || !f.reserve0) return 1;
  return Math.min(1, Math.max(0, f.reserve / f.reserve0));
}
/** Grade of what is being dug today: the prospected grade, fading as the deposit empties. */
export function depositGrade(f: Facility): number {
  const gone = 1 - reserveLeft(f);
  return f.site * (1 - K.gradeFade * gone * gone);
}
/** Share of normal output the deposit still gives up: all of it until the tail, then in step with what is left. */
export function reserveFactor(f: Facility): number {
  if (f.reserve === undefined) return 1;
  return Math.min(1, reserveLeft(f) / K.reserveTailShare);
}
/** Weeks the deposit lasts at the normal take (Infinity for buildings with none, or a living stock taken no faster than it grows). */
export function reserveWeeks(f: Facility): number {
  if (f.reserve === undefined) return Infinity;
  const net = normalOutput(f) * (1 - (K.regrowthShare[f.recipe] ?? 0));
  return net > 0 ? f.reserve / net : Infinity;
}
/** Takes what was dug out of the deposit. Returns how much there was to take. */
export function deplete(f: Facility, qty: number): number {
  if (f.reserve === undefined) return 0;
  const dug = Math.min(qty, f.reserve);
  f.reserve -= dug;
  // The deposit is an asset that is used up as it is dug: its cost is written down unit by unit.
  if (f.reserve0 && !isRenewable(f.recipe)) f.depletionDue = (f.depletionDue ?? 0) + ((f.depositCost ?? 0) * dug) / f.reserve0;
  return dug;
}
/** Takes the week's write-down of the deposit, in whole cents, leaving any fraction for next week. */
export function takeDepletion(f: Facility): number {
  const d = Math.floor(f.depletionDue ?? 0);
  if (d > 0) f.depletionDue = (f.depletionDue ?? 0) - d;
  return d;
}
/** What a search for a new deposit costs this building: for the company `c` that orders it, or the ordinary cost. */
export function prospectCost(f: Facility, c?: GameState): number {
  return Math.round(RECIPES[f.recipe].baseFacilityCapexCents * Math.pow(f.level, K.capexGamma) * sitesOf(f) * K.prospectCostShare * (c ? searchCostOf(c) : 1));
}
/**
 * Orders a search for a new deposit. The roll is made now and found when the weeks are up; the mine works its
 * old deposit meanwhile. The cost is added to the building's value. Returns false if one is already under way.
 */
export function startProspect(c: GameState, f: Facility): boolean {
  if (!isExtraction(f.recipe) || isRenewable(f.recipe) || f.prospect) return false;
  const cost = prospectCost(f, c);
  post(c.ledger, { ppe: cost, cash: -cost }, c.cf, 'investing');
  f.book += cost;
  // Computer-run blocks keep an average grade; a player's find is a fresh roll.
  const site = c.ai ? f.site : rollGrade(c, f.recipe);
  f.prospect = { ticksLeft: K.prospectTicks, site, reserve: rollReserve(c, f.recipe, f.level, sitesOf(f)), cost };
  countSearch(c, f.recipe, sitesOf(f));
  return true;
}

// --- Power ----------------------------------------------------------------------------------

/** How much of a product households want this season, against the yearly average. Only power moves. */
export function seasonalDemand(id: ProductId, tick: number): number {
  return id === POWER ? K.powerSeasonDemand[dateOf(tick).season] : 1;
}
/** Output a building adds while its peaker reserve is switched in. */
export function peakerFactor(f: Facility): number {
  return f.recipe === POWER && f.peaking ? 1 + K.peakerExtra : 1;
}
/** Of a week's output, the units that came from the reserve: whatever was made beyond the plant's ordinary capacity. */
export function peakerUnits(f: Facility, made: number, capacity: number): number {
  if (f.recipe !== POWER || !f.peaking) return 0;
  return Math.max(0, made - Math.floor(capacity / (1 + K.peakerExtra)));
}

// --- The week -------------------------------------------------------------------------------

/** Output this week as a share of what the building would otherwise make: resting fields, worn soil, a thinning deposit, a peaker switched in, a climate that does not suit the crop. */
export function physicalFactor(f: Facility): number {
  if (f.resting) return 0;
  return reserveFactor(f) * peakerFactor(f) * soilYield(f) * (f.climateFit ?? 1);
}
/** The site's part of product quality: live soil for a farm, the fading grade for a mine, the prospected grade otherwise. */
export function siteGrade(f: Facility): number {
  if (isCrop(f.recipe)) return soilOf(f);
  if (isExtraction(f.recipe)) return depositGrade(f);
  return f.site;
}
/** What the physical rules cost a building in a normal week, for estimates: soil upkeep on revenue, the next deposit on build cost. Where the average find is smaller (`size` under 1) the next search comes round sooner. */
export function physicalUpkeep(id: ProductId, weeklyRevenue: number, buildCost: number, size = 1): number {
  return weeklyRevenue * soilUpkeepShare(id) + (buildCost * depletionCapexShare(id)) / K.ticksPerYear / size;
}
/** What a block that starts in another city must not take along: it opens new ground there. Nothing changes before deposits are first counted. */
export function newGround(f: Facility): Partial<Facility> {
  return f.reserve === undefined ? {} : { reserve: 0, reserve0: 0, reserveSites: 0, depletionDue: undefined, prospect: undefined };
}

/** Start of the week for one company: deposits found, grown back or re-sized, fields rested, reserves switched. */
export function beginPhysical(c: GameState): void {
  const tick = c.tick + 1;
  const season = dateOf(tick).season;
  for (const f of c.facilities) {
    if (isCrop(f.recipe)) f.climateFit = fitOf(c, f);
    f.resting = isCrop(f.recipe) && !!f.winterFallow && season === WINTER;
    // A farm from before farms ran without machines: the machines go, and what was paid for them stays in the building's book value.
    if (!usesMachines(f.recipe) && (f.machines || f.condition !== 1)) { f.machines = undefined; f.condition = 1; }
    syncFields(c, f);
    if (f.recipe === POWER) {
      const going = priceIn(c, POWER, f.city ?? 0);
      const at = f.peaker?.on ? f.peaker.minPrice : c.ai ? Math.round((c.policy[POWER]?.cityAsk?.[f.city ?? 0] ?? c.policy[POWER]?.askPrice ?? Infinity) * K.aiPeakerTrigger) : Infinity;
      f.peaking = f.buildTicksLeft === 0 && !f.paused && going >= at;
    }
    if (!isExtraction(f.recipe)) continue;
    const n = sitesOf(f);
    if (f.reserve === undefined || f.reserve0 === undefined) {
      // A building from before deposits were counted, or a computer-run block: it is part-way through an average deposit.
      f.reserve0 = Math.round(averageReserve(f.recipe, f.level) * n);
      f.reserve = Math.round(f.reserve0 * (c.ai ? 0.4 + 0.6 * (((f.id * 7 + f.recipe.charCodeAt(1) * 13) % 10) / 10) : 1));
      f.reserveSites = n;
      f.depositCost = prospectCost(f);
    } else if ((f.reserveSites ?? n) !== n) {
      // The block grew or shrank: sites added come with the deposits still to be found there, sites closed take their share with them.
      const was = f.reserveSites ?? n;
      if (n < was || was <= 0) { const share = was > 0 ? n / was : 0; f.reserve = Math.round(f.reserve * share); f.reserve0 = Math.round(f.reserve0 * share); }
      const each = averageReserve(f.recipe, f.level) * averageFind(c, f.recipe);
      if (was <= 0) { f.reserve0 = Math.round(each * n); f.reserve = f.reserve0; }
      else if (n > was) { const add = Math.round(each * (n - was)); f.reserve += add; f.reserve0 += add; }
      f.reserveSites = n;
      f.depositCost = prospectCost(f);
    }
    const grow = K.regrowthShare[f.recipe];
    if (grow && f.buildTicksLeft === 0) f.reserve = Math.min(f.reserve0, f.reserve + Math.round(normalOutput(f) * grow));
    if (f.prospect && --f.prospect.ticksLeft <= 0) {
      f.site = f.prospect.site; f.reserve = f.prospect.reserve; f.reserve0 = f.prospect.reserve; f.reserveSites = n; f.depositCost = f.prospect.cost ?? prospectCost(f);
      delete f.prospect;
      if (!c.ai) c.exceptions.push({ level: 'info', role: 'COO', facilityId: f.id, text: `${RECIPES[f.recipe].facilityName} opened a new deposit · grade ${Math.round(f.site * 100)}`,
        note: `It holds about ${Math.round(reserveWeeks(f) / K.ticksPerYear)} years at the normal take.` });
    }
    if (isRenewable(f.recipe) || f.buildTicksLeft > 0) continue;
    const left = reserveLeft(f);
    if (!f.prospect && left <= K.autoProspectAt && (c.ai || f.autoProspect) && prospectCost(f, c) <= c.ledger.cash) startProspect(c, f);
    if (c.ai || f.prospect) continue;
    if (left <= 0) c.exceptions.push({ level: 'bad', role: 'COO', facilityId: f.id, text: `${RECIPES[f.recipe].facilityName} deposit is exhausted`, note: 'Nothing is left to dig and the crew has been let go. Prospect a new deposit or sell the building.', amount: prospectCost(f, c) });
    else if (left <= K.autoProspectAt) c.exceptions.push({ level: 'warn', role: 'COO', facilityId: f.id, text: `${RECIPES[f.recipe].facilityName} deposit ${Math.round(left * 100)}% left`,
      note: `About ${Math.round(reserveWeeks(f))} weeks are left at the normal take. Output falls once less than ${Math.round(K.reserveTailShare * 100)}% is left. A search for a new deposit takes ${K.prospectTicks} weeks.`, amount: prospectCost(f, c) });
  }
}
