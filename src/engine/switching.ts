/**
 * Changing what a standing building makes. Two things decide what it costs (src/data/shells.ts): inside its building type and its specialization
 * nothing, to another specialization of its building type a tooling charge ('pay') or a closure with the crew on full pay ('close'), and to
 * another building type it cannot change at all, not even inside its specialization. Only people do this: computer-run companies sell and build.
 *
 * `switchPreview` and `switchOptions` only read: the world they are given may be frozen.
 */
import { K } from '../data/constants.ts';
import type { DistrictId } from '../data/cities.ts';
import { FEATURES } from '../data/features.ts';
import type { FeatureId } from '../data/features.ts';
import { LAND, homeDistrict, landUnits, roundUnits } from '../data/land.ts';
import { RECIPES, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { isStore, merchOf } from '../data/retail.ts';
import { BUILDING_TYPE_IDS, buildingTypeName, buildingTypeOf, specializationOf } from '../data/shells.ts';
import type { SpecializationId } from '../data/shells.ts';
import { automationOf, capacityOf, complexity, countOf, estimate, featureFits, featureLive, levelScale, machineCount, machineRoom, machineSetPrice, normalMachines, poolMachines, shellCost, unitsPerMachine, usesComputers, usesMachines, weeklyWages } from './company.ts';
import type { Estimate } from './company.ts';
import { tunedRecipes } from '../data/balance.ts';
import { climateSuits, quoteLand } from './districts.ts';
import { growTenure, landError, takeLand } from './land.ts';
import { post } from './ledger.ts';
import { badPaying, pay } from './paying.ts';
import type { Paying } from './paying.ts';
import { POWER, isCrop, isExtraction } from './physical.ts';
import { tryOn } from './realm.ts';
import { policyOf, sitePnlOf, zeroSitePnl } from './state.ts';
import type { Facility, GameState } from './state.ts';
import { badChoice, badProduct } from './validate.ts';

export type SwitchRoute = 'pay' | 'close';
export const RETOOLING = 'This building is closed for retooling. Its crew stays as it is until it reopens';
/** capital-markets: buildings that came with a takeover are run as one block. */
export const BLOCK = 'These buildings came with a takeover and are run as one. They can be sold, all or some, but not changed one by one';
export const retoolNote = (left: number): string => `Retooling, ${left} wk left`;
/** A dedicated line ties a building to its specialization from the day it is ordered until the works to take it out are over. */
function tiedBy(f: Facility, to: ProductId): string | null {
  const x = f.features?.find((y) => y.id === 'dedicatedLine');
  if (!x || sameSpecialization(f.recipe, to)) return null;
  const { name } = FEATURES.dedicatedLine;
  return x.leaving ? `Its ${name} is still being taken out, ${x.ticksLeft} wk left` : `Its ${name} ties it to ${specializationOf(f.recipe).name}. Take the upgrade out first`;
}
const sameSpecialization = (a: ProductId, b: ProductId): boolean => specializationOf(a).id === specializationOf(b).id;

/** Whether an upgrade stays in through the change. A dedicated line is for the specialization, so it stays inside it, also where the building type has come to hold no other. */
const keeps = (f: Facility, to: ProductId, id: FeatureId): boolean => featureFits(to, id) || (id === 'dedicatedLine' && sameSpecialization(f.recipe, to));

/**
 * How good a site is for a recipe where that is no roll of the dice: its district, or for lenders, labs, agencies and studios a set figure.
 * Null where it lies in the ground and has to be found.
 */
export function plainSite(recipe: ProductId, district: DistrictId): number | null {
  const def = RECIPES[recipe], w = def.qualityWeights;
  if (def.qualityModel === 'FINANCIAL_SOLVENCY' || (w.capitalOrAlignment ?? 0) > 0) return K.financeCapitalFit;
  if ((w.deposit ?? 0) + (w.fertility ?? 0) > 0) return null;
  return w.nodeFit ? LAND.districts[district].siteFit : 1;
}
/** Writes an upgrade off the books and takes it off the building's list. */
export function dropFeature(s: GameState, f: Facility, x: NonNullable<Facility['features']>[number]): void {
  let machineCost = 0, machineDep = 0;
  for (const m of f.machines ?? []) { machineCost += Math.round((m.v ?? 0) * m.n); machineDep += m.d ?? 0; }
  const shell = Math.max(1, f.book - machineCost), shellDep = Math.max(0, f.accumDep - machineDep);
  const v = Math.min(x.v, shell);
  const dep = Math.min(shellDep, Math.round((v * shellDep) / shell));
  post(s.ledger, { accumDep: dep, disposal: v - dep, ppe: -v }, s.cf, 'investing');
  f.book -= v;
  f.accumDep -= dep;
  x.v = 0;
  f.features!.splice(f.features!.indexOf(x), 1);
}

// --- what a change would be -----------------------------------------------------------------------
interface Plan {
  level: number;
  /** Cents of building work the player pays when even one level of the new product costs more than the building is worth. */
  topUp: number;
  land: SwitchLand;
}
/** Land the new product needs beyond what the building holds, in units, and what taking it costs: cents to buy it, or a week's rent. */
export interface SwitchLand { units: number; cost: number; rentPerWeek: number }
const heldLand = (f: Facility): number => (f.land ? roundUnits(f.land.owned + f.land.rented) : 0);
/** Land units it still lacks for this product and level. A building with no land on record (an old save) never needs any. */
const lackOf = (f: Facility, to: ProductId, level: number): number => (f.land ? Math.max(0, roundUnits(landUnits(to, level) - heldLand(f))) : 0);
/**
 * How big the building comes out. The price of a building rises with level^1.7 while its output rises in step with the level, and one
 * level costs several times as much for one product as for another. Keeping the level would hand a dear building out for the price of a cheap one, so the
 * building keeps its shell's worth instead: the highest whole level of the new product whose shell costs no more than the one that stands, at the
 * same place in the company's list of sites and in the same district. What is lost in the rounding is lost: changing back and forth never gains.
 * Land it lacks is taken like the land for an expansion, in its district and the way it holds what it has. Land it no longer needs stays with it.
 */
function planFor(s: GameState, f: Facility, to: ProductId): Plan {
  const k = Math.max(1, s.facilities.indexOf(f) + 1), district = f.land?.district;
  const worth = shellCost(f.recipe, f.level, k, district);
  let level = 1;
  while (shellCost(to, level + 1, k, district) <= worth) level++;
  const units = lackOf(f, to, level), q = units > 0 ? quoteLand(s, f.city ?? 0, f.land!.district, units) : null, buys = growTenure(f) === 'buy';
  return { level, topUp: Math.max(0, shellCost(to, 1, k, district) - worth), land: { units, cost: q && buys ? q.cost : 0, rentPerWeek: q && !buys ? q.weekly : 0 } };
}
/** Why this building cannot become this, or null. In a building that is `reopening` the works are over, and its size and land were settled when they began. */
function refusalOf(s: GameState, f: Facility, to: ProductId, reopening = false): string | null {
  if (s.ai) return 'Computer-run companies do not change their buildings';
  if (f.buildTicksLeft > 0) return 'Still under construction';
  if (countOf(f) > 1) return BLOCK;
  if (f.retool && !reopening) return 'This building is already closed for retooling';
  if (to === f.recipe) return 'This building makes that already';
  if (buildingTypeOf(to) !== buildingTypeOf(f.recipe)) return `This kind of building cannot make ${RECIPES[to].name}. Sell it and build a new one`;
  const tied = tiedBy(f, to);
  if (tied) return tied;
  // What `build` asks of a site: something in the ground where the recipe lives off it, and land the city can give.
  if (isExtraction(to)) return `No deposit of ${RECIPES[to].name} is known under this site. Survey land for it and build there`;
  if (plainSite(to, f.land?.district ?? homeDistrict(to)) === null && plainSite(f.recipe, f.land?.district ?? homeDistrict(f.recipe)) !== null) return 'Nobody knows how good this soil is. Survey land for it and build there';
  if (f.crop?.length) return 'There is a crop in the ground. Change the farm in the week its harvest comes in, before the fields are sown again';
  const going = f.features?.find((x) => x.ticksLeft > 0 && !x.leaving && !keeps(f, to, x.id));
  if (going) return `${FEATURES[going.id].name} is being installed and would not fit. Wait until it is in, or take it out first`;
  if (reopening) return lackOf(f, to, f.retool!.level) > 0 ? `Its land is too small for ${RECIPES[to].name}` : null;
  return planFor(s, f, to).land.units > 0 ? landError(s, f.city ?? 0, f.land!.district, growTenure(f)) : null;
}
/** The tooling charge, and the price of the new machine set it is a part of. */
function toolingOf(s: GameState, f: Facility, to: ProductId, level: number): { machineSet: number; charge: number } {
  const machineSet = machineSetPrice(s, to, level, f.city ?? 0, Math.max(1, s.facilities.indexOf(f) + 1)).cost;
  return { machineSet, charge: Math.round(K.retool.chargeShare * machineSet) };
}
/** The machine groups and the wanted number as the new recipe counts them: the same amount of the machine product, in machines of another size. */
function recount(f: Facility, to: ProductId, level: number): number { return unitsPerMachine(f.recipe, f.level) / unitsPerMachine(to, level); }

export type SwitchPreview = { ok: false; reason: string } | {
  ok: true; sameSpecialization: boolean;
  level: { from: number; to: number };
  /** Building work to pay by either route, in cents. */
  topUp: number;
  /** Land it takes by either route, at once. Zeros when it holds enough. */
  land: SwitchLand;
  /** Cents. `machineSet`: the new machine set the charge is a part of. `cashNeeded`: the charge, the building work and the land that is bought. */
  pay: { charge: number; machineSet: number; cashNeeded: number };
  /** In cents for the whole closure. `cost`: how much lower pre-tax profit comes out, which is the profit forgone and every cost that runs on, wages included. `cashNeeded`: the building work and the land that is bought. */
  close: { cashNeeded: number; weeks: number; wagesWhileClosed: number; profitForgone: number; cost: number };
  lost: { features: { id: FeatureId; name: string }[]; notes: string[] };
  /** A week as the building runs today, and as it would run on the new product, both at full use and with a full machine set. */
  before: Estimate; after: Estimate;
  /**
   * The building as it is, judged the way `after` is: at the price that lasts. A good no computer-run company makes sells at a price that
   * swings with the seasons of the economy, so `before` reads 29% in a good year and nothing in a poor one while `after` shows the steady
   * figure for every other product. Set beside each other those two sent a player back and forth between two such goods at a loss.
   * Compare `like` with `after`, and show `before` as what it earns this week.
   */
  like: Estimate;
};
/** What changing a building to another product would take and bring. Changes nothing. */
export function switchPreview(s: GameState, id: number, product: ProductId): SwitchPreview {
  const f = s.facilities.find((x) => x.id === id), reason = badProduct(product) ?? (f ? refusalOf(s, f, product) : 'No such facility');
  // What `estimate` reads makes default policies as it goes, so the figures are worked out on a copy.
  return reason ? { ok: false, reason } : tryOn(s, (c) => figures(c, c.facilities.find((x) => x.id === id)!, product));
}
function figures(s: GameState, f: Facility, product: ProductId): SwitchPreview {
  const plan = planFor(s, f, product), { land } = plan, same = sameSpecialization(f.recipe, product), k = s.facilities.indexOf(f) + 1, city = f.city ?? 0;
  const site = { district: f.land?.district, tenure: growTenure(f), holds: heldLand(f), dedicated: featureLive(f, 'dedicatedLine'), ...(f.researching ? { researching: f.researching } : {}) }, premium = f.useOptional;
  const { machineSet, charge } = same ? { machineSet: toolingOf(s, f, product, plan.level).machineSet, charge: 0 } : toolingOf(s, f, product, plan.level);
  const before = estimate(s, f.recipe, f.level, f.staffPct, false, automationOf(f), city, k, { ...site, premium });
  // Judged like a new site, so that other sites of ours with this product count, but with its load in place of this building's.
  const after: Estimate = estimate(s, product, plan.level, f.staffPct, true, automationOf(f), city, k, { ...site, replaces: f });
  // Inside a specialization the customers stay with the building.
  if (same) delete after.opening;
  const like: Estimate = estimate(s, f.recipe, f.level, f.staffPct, true, automationOf(f), city, k, { ...site, premium, replaces: f });
  delete like.opening;
  const weeks = same ? 0 : K.retool.closeTicks;
  const wages = weeklyWages({ ...f, ...CLOSED, retool: { to: product, level: plan.level, left: weeks } }), admin = complexity(s).adminRate;
  const profitForgone = Math.round(before.pretax * weeks), runsOn = wages * (1 + admin) + before.depreciation + before.propertyTax + before.rent + land.rentPerWeek;
  const lost = (f.features ?? []).filter((x) => !x.leaving && !keeps(f, product, x.id)).map((x) => ({ id: x.id, name: FEATURES[x.id].name }));
  const notes: string[] = [];
  if (lost.length) notes.push('Upgrades that do not fit are taken out. What they cost and has not been written down is lost');
  if (f.machines) {
    const have = machineCount(f) * recount(f, product, plan.level), norm = normalMachines(product, plan.level);
    if (have < norm - 0.01) notes.push(`Its machines carry ${Math.round((100 * have) / norm)}% of a normal crew for ${RECIPES[product].name}`);
  }
  if (isCrop(product) && !climateSuits(s, product, city)) notes.push('This climate does not suit the crop: harvests are smaller');
  if (after.opening) notes.push(`Customers have to find it: it takes about ${after.opening.weeks} weeks to fill`);
  if (isLab(f.recipe)) notes.push('The company keeps what it has researched. This building adds nothing more to it');
  else if (!s.facilities.some((x) => x !== f && x.recipe === f.recipe)) notes.push(`What you hold of ${RECIPES[f.recipe].name} and its supplies stays in stock. Its supply limits and stock targets are cleared`);
  return { ok: true, sameSpecialization: same, level: { from: f.level, to: plan.level }, topUp: plan.topUp, land,
    pay: { charge, machineSet, cashNeeded: plan.topUp + land.cost + charge },
    close: { cashNeeded: plan.topUp + land.cost, weeks, wagesWhileClosed: wages * weeks, profitForgone, cost: profitForgone + Math.round(runsOn * weeks) },
    lost: { features: lost, notes }, before, after, like };
}

export interface SwitchOption { product: ProductId; name: string; ok: boolean; /** Why not, or null. */ reason: string | null }
export interface SwitchGroup { specialization: SpecializationId; name: string; /** The one the building is in: changes inside it are free. */ current: boolean; products: SwitchOption[] }
/** Every other product of the building's type, by specialization, the building's own first. Empty for a building that is not there. Changes nothing. */
export function switchOptions(s: GameState, id: number): SwitchGroup[] {
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return [];
  const own = specializationOf(f.recipe).id, groups: SwitchGroup[] = [];
  for (const g of productTree().find((t) => t.type === buildingTypeOf(f.recipe))!.specializations) {
    const products = g.products.filter((p) => p.product !== f.recipe).map((p) => { const reason = refusalOf(s, f, p.product); return { ...p, ok: reason === null, reason }; });
    if (products.length) groups.push({ specialization: g.specialization, name: g.name, current: g.specialization === own, products });
  }
  return groups.sort((a, b) => Number(b.current) - Number(a.current));
}
/** The catalog by building type, specialization and product, with the names to show. A specialization that spans building types stands under each of them, with the products made there. */
export function productTree() {
  const tree = BUILDING_TYPE_IDS.map((type) => ({ type, name: buildingTypeName(type), specializations: [] as { specialization: SpecializationId; name: string; products: { product: ProductId; name: string }[] }[] }));
  for (const id of Object.keys(RECIPES) as ProductId[]) {
    const { specializations } = tree.find((t) => t.type === buildingTypeOf(id))!, spec = specializationOf(id);
    let at = specializations.find((x) => x.specialization === spec.id);
    if (!at) specializations.push(at = { specialization: spec.id, name: spec.name, products: [] });
    at.products.push({ product: id, name: RECIPES[id].name });
  }
  return tree;
}

/** No software is rented for a closed building, so none of it stands in for its crew. */
const CLOSED = { aiLive: 0, compLive: 0 };

// --- doing it -------------------------------------------------------------------------------------
/**
 * Customers of a service are counted for the company, by product and city (`lastLocal`), not for the building. A building that stops making it
 * takes its part of them away, by its part of the capacity: left behind, they would make the sites that stay grow faster than any shop can. What it
 * turns to gets nothing of them, so it starts from K.customStart of its capacity, like a new site, also next to full sites of ours with that
 * product. Inside a specialization the customers stay with the building: `to` and `scale` move them over.
 */
function moveCustom(s: GameState, f: Facility, to?: ProductId, scale = 1): void {
  const last = s.lastLocal;
  if (!last) return;
  const city = f.city ?? 0, tick = s.tick + 1, mine = capacityOf(f, tick);
  const move = (key: string, toKey: string, sites: Facility[]): void => {
    if (!last[key]) return;
    const all = sites.reduce((a, x) => a + capacityOf(x, tick), 0), part = all > 0 ? Math.floor((last[key] * mine) / all) : last[key];
    last[key] -= part;
    if (!last[key]) delete last[key];
    if (to && part > 0) last[toKey] = (last[toKey] ?? 0) + Math.floor(part * scale);
  };
  const all = s.facilities.filter((x) => x.recipe === f.recipe);
  move(`${city}:${f.recipe}`, `${city}:${to}`, all.filter((x) => (x.city ?? 0) === city));
  move(`x:${f.recipe}`, `x:${to}`, all);
}
/** Forgets settings that were for the product a company no longer makes anywhere, so that nothing goes on buying, stocking or advertising for it. */
function clearSettings(s: GameState, old: ProductId): void {
  if (s.facilities.some((x) => x.recipe === old)) return;
  delete s.parByType?.[old];
  for (const book of [s.buyLimits, s.stockTargets, s.stockLog]) for (const key of Object.keys(book ?? {})) if (key.startsWith(`${old}:`)) delete book![key];
  if (!RECIPES[old].storable) delete s.policy[old]?.adBudget;
  if (!isStore(old)) return;
  for (const good of merchOf(old)) {
    const p = s.policy[good];
    if (!p || s.facilities.some((x) => x.recipe === good || (isStore(x.recipe) && merchOf(x.recipe).includes(good)))) continue;
    delete p.shelfMarkup; delete p.shelfPrice; delete p.adBudget;
    if (p.pendingRetail) { delete p.pendingRetail.shelfMarkup; delete p.pendingRetail.shelfPrice; }
  }
}
/** Turns the building to its new product there and then. What had to be paid has been paid. */
function turn(s: GameState, f: Facility, to: ProductId, level: number): void {
  const old = f.recipe, T = tunedRecipes();
  const size = (id: ProductId, l: number): number => T[id].capacityMilli * levelScale(l);
  if (sameSpecialization(old, to)) moveCustom(s, f, to, size(to, level) / size(old, f.level)); else moveCustom(s, f);
  for (const x of [...(f.features ?? [])]) if (!x.leaving && !keeps(f, to, x.id)) dropFeature(s, f, x);
  // The machines stay. One machine is another amount of the machine product for each recipe and level, so their number changes and their amount does not.
  const scale = recount(f, to, level);
  if (f.machines) for (const m of f.machines) { m.n *= scale; if (m.v !== undefined) m.v /= scale; }
  else if (usesMachines(to)) f.extraMachines = machineCount(f) * scale - normalMachines(to, level);
  const graded = plainSite(to, f.land?.district ?? homeDistrict(to));
  f.recipe = to;
  f.level = level;
  if (graded !== null) f.site = graded;
  if (f.machines) {
    poolMachines(f);
    // More than it has room for stays where it is, and is not bought again once it is worn out or sold.
    f.machineWant = Math.min(machineRoom(f), (f.machineWant ?? 0) * scale);
  }
  for (const k of ['retool', 'replaceNow', 'traded', 'wageRate', 'laborFill', 'aiLive', 'compLive', 'saasLive', 'legacyClimate', 'climateFit', 'crop'] as const) delete f[k];
  if (!isLab(to)) delete f.researching;
  if (!isStore(to)) { delete f.clearBelow; if (f.prestige) { const { now, log } = f.prestige; f.prestige = { now, log }; } }
  if (!usesComputers(to)) delete f.saasPct;
  if (to !== POWER) { delete f.peaker; delete f.peaking; }
  if (!isCrop(to)) { delete f.soil; delete f.soilFloor; delete f.chemCap; delete f.winterFallow; delete f.resting; }
  // A switch for farm chemicals stays for another crop. Premium inputs are another choice for each product, so it makes the plain one until told otherwise.
  if (!isCrop(to)) f.useOptional = false;
  delete f.premium;
  Object.assign(f, { lastUtil: 0, lastQuality: 0, lastNote: '' });
  if (!isLab(to)) policyOf(s, to).sell = true;
  clearSettings(s, old);
}
/**
 * Changes what a building makes, from the coming week. Inside its specialization that is free and `route` does not matter. To another one of the same
 * building type, 'pay' costs the tooling charge at once, and 'close' shuts the building for K.retool.closeTicks weeks, after which it
 * reopens on the new product by itself.
 */
export function switchProduct(s: GameState, id: number, product: ProductId, route?: SwitchRoute, opts: Paying = {}): string | null {
  const bad = badProduct(product) ?? (route === undefined || route === null ? null : badChoice(['pay', 'close'])(route)) ?? badPaying(opts);
  if (bad) return bad;
  const f = s.facilities.find((x) => x.id === id);
  if (!f) return 'No such facility';
  const no = refusalOf(s, f, product);
  if (no) return no;
  const same = sameSpecialization(f.recipe, product);
  if (!same && !route) return `Choose how to change it: pay for the tooling, or close for ${K.retool.closeTicks} weeks`;
  const { level, topUp, land } = planFor(s, f, product), at = s.facilities.indexOf(f);
  // Priced on a copy, as in the preview, so that an order that is refused leaves nothing behind.
  const charge = !same && route === 'pay' ? tryOn(s, (c) => toolingOf(c, c.facilities[at], product, level).charge) : 0;
  const refused = pay(s, topUp + land.cost + charge, opts.credit);
  if (refused) return refused;
  if (land.units > 0) takeLand(s, f.city ?? 0, f.land!.district, land.units, growTenure(f), f.land);
  if (topUp > 0) { post(s.ledger, { ppe: topUp, cash: -topUp }, s.cf, 'investing'); f.book += topUp; }
  if (charge > 0) {
    post(s.ledger, { maintenance: charge, cash: -charge }, s.cf, 'operating');
    // Booked between two weeks, so the week's own count of its profit does not see it: it comes off the year's taxable profit here.
    s.tax.ytdPretax -= charge;
    // It is the building's cost, but no part of what a unit made in the coming week costs.
    sitePnlOf(f).maintenance += charge;
    (f.pnlPrev ??= zeroSitePnl()).maintenance += charge;
  }
  if (same || route === 'pay') { turn(s, f, product, level); return null; }
  moveCustom(s, f);
  Object.assign(f, CLOSED, { paused: false, retool: { to: product, level, left: K.retool.closeTicks }, lastNote: retoolNote(K.retool.closeTicks) });
  return null;
}
/** The end of a week for buildings closed for retooling: one week less to go, and after the last one the building reopens on its new product. */
export function retoolStep(s: GameState): void {
  for (const f of s.facilities) {
    const r = f.retool;
    if (!r) continue;
    if (--r.left > 0) { f.lastNote = retoolNote(r.left); continue; }
    const no = refusalOf(s, f, r.to, true), from = RECIPES[f.recipe].name;
    if (no) { delete f.retool; f.lastNote = ''; } else turn(s, f, r.to, r.level);
    s.exceptions.push(no
      ? { level: 'warn', role: 'COO', facilityId: f.id, product: f.recipe, text: `Retooling for ${RECIPES[r.to].name} failed · back to ${from}`, note: `${no}. The building has reopened and makes ${from} as before.` }
      : { level: 'info', role: 'COO', facilityId: f.id, product: f.recipe, text: `Retooled from ${from} to ${RECIPES[f.recipe].name}`, note: isLab(f.recipe) ? 'The building has reopened as a lab. Choose the product it researches, and check its machines and supplies.' : 'The building has reopened and makes its new product from the coming week on. Check its machines, supplies and price.' });
  }
}
