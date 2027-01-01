/**
 * City districts: how much land each has, how much of it companies use, and what it costs. Prices are published once a week,
 * after everything else, from a fresh count of every building in the realm, so the use of a district can never drift.
 * Everything here is worked out from the city itself and the state; nothing is rolled.
 */
import { K } from '../data/constants.ts';
import type { City, Climate, District, DistrictId } from '../data/cities.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { DISTRICT_IDS, LAND, groupOf, homeDistrict, landUnits, roundUnits, useFactor } from '../data/land.ts';
import { TRANSPORT } from '../data/transport.ts';
import type { TerminalKind } from '../data/transport.ts';
import { isCoastal, terminalLevels, terminalUnits, terminalsOf } from './routes.ts';
import { computersOf, humansOf, worldOf } from './realm.ts';
import type { Facility, GameState, LandHolding, Tenure } from './state.ts';

/** A fixed number from 0 to 1 for a city and a purpose. It comes from the city itself, so new realms and old saves agree. */
export function cityHash(c: City, salt: string): number {
  let h = 0x811c9dc5;
  for (const ch of `${c.id}|${c.name}|${c.x}|${c.y}|${salt}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const sum = (p: readonly number[]): number => p.reduce((a, b) => a + b, 0);

// --- Climate --------------------------------------------------------------------------------

/** A city's climate from how far south it lies, with some dry and some mild exceptions. */
export function climateFor(c: City): Climate {
  const t = c.y / K.cities.mapKm, d = cityHash(c, 'climate');
  if (t < 0.2) return 'CONTINENTAL';
  if (t < 0.55) return d > 0.75 ? 'MEDITERRANEAN' : 'TEMPERATE';
  if (t < 0.88) return d > 0.8 ? 'ARID_IRRIGATED' : 'SUBTROPICAL';
  return 'TROPICAL';
}
const CROPS = ALL_PRODUCT_IDS.filter((id) => RECIPES[id].agriculture);
const grows = (id: ProductId, climate: Climate): boolean => RECIPES[id].agriculture!.suitableClimates.includes(climate);
/**
 * Sets every city's climate, then makes sure each crop can grow somewhere: while one cannot, the city nearest the middle of the
 * missing band takes that climate instead. A realm of one city keeps the climate it has.
 */
function setClimates(cities: City[]): void {
  for (const c of cities) c.climate = climateFor(c);
  const changed = new Set<number>();
  while (cities.length > 1 && changed.size < cities.length) {
    const missing = CROPS.filter((id) => !cities.some((c) => grows(id, c.climate!)));
    if (!missing.length) return;
    const to: Climate = missing.some((id) => !grows(id, 'TEMPERATE')) ? 'SUBTROPICAL' : 'TEMPERATE';
    const mid = to === 'SUBTROPICAL' ? 0.715 : 0.375, off = (c: City): number => Math.abs(c.y / K.cities.mapKm - mid);
    const pick = cities.filter((c) => !changed.has(c.id)).sort((a, b) => off(a) - off(b) || a.id - b.id)[0];
    pick.climate = to;
    changed.add(pick.id);
  }
}
/** Share of a normal harvest a recipe brings in here: all of it in a climate that suits the crop, and for anything that is not a crop. */
export function climateYield(s: GameState, id: ProductId, city: number): number {
  const climate = s.cities?.[city]?.climate;
  return !RECIPES[id].agriculture || !climate || grows(id, climate) ? 1 : LAND.climatePenalty;
}
/** True where a recipe loses nothing to the climate. */
export function climateSuits(s: GameState, id: ProductId, city: number): boolean { return climateYield(s, id, city) === 1; }
/** The same for a building, which keeps full harvests if it stood there before climates counted. */
export function fitOf(s: GameState, f: Facility): number { return f.legacyClimate ? 1 : climateYield(s, f.recipe, f.city ?? 0); }

// --- Districts ------------------------------------------------------------------------------

/** Gives every city its districts and climate if it has none yet. */
export function ensureDistricts(s: GameState): void {
  if (s.cities?.some((c) => !c.climate)) setClimates(s.cities);
  s.cities?.forEach((c, i) => {
    if (c.districts) return;
    const people = sum(s.popBase?.[i] ?? c.people);
    const out: City['districts'] = {};
    for (const id of DISTRICT_IDS) {
      if (id === 'harbor' && !isCoastal(c)) continue;
      const r = LAND.districts[id];
      const size = 1 + LAND.areaSpread * (2 * cityHash(c, `area:${id}`) - 1), dear = 1 + LAND.priceSpread * (2 * cityHash(c, `price:${id}`) - 1);
      const base = Math.round((r.ref / useFactor(LAND.typicalUse)) * c.wageIndex * dear);
      out[id] = { area: Math.max(LAND.minArea, Math.round((r.flat + r.perPerson * people) * r.kinds[c.kind] * size)), base, price: Math.round(base * useFactor(LAND.cityUse)), used: 0 };
    }
    c.districts = out;
  });
}
/** A city's district, or undefined where the city has none of that kind (a harbor away from the coast). */
export function districtOf(s: GameState, city: number, id: DistrictId): District | undefined {
  const c = s.cities?.[city];
  if (c && !c.districts) ensureDistricts(s);
  return c?.districts?.[id];
}
/** Land units in a district today. A city that grows with the realm gets more of it, so newcomers are not priced out. */
export function effectiveArea(s: GameState, city: number, id: DistrictId): number {
  const d = districtOf(s, city, id), now = s.cities?.[city]?.people;
  if (!d || !now) return LAND.minArea;
  const then = worldOf(s).popBase?.[city], before = then ? sum(then) : 0;
  return Math.max(1, d.area * (before > 0 ? sum(now) / before : 1));
}
/** The price a district is heading for with this many units held by companies, in cents. */
function targetPrice(s: GameState, city: number, id: DistrictId, used: number): number {
  const d = districtOf(s, city, id)!;
  return Math.round(d.base * useFactor(LAND.cityUse + Math.max(0, used) / effectiveArea(s, city, id)));
}
/** This week's published price per land unit, in cents. */
export function landPrice(s: GameState, city: number, id: DistrictId): number {
  return districtOf(s, city, id)?.price ?? LAND.districts[id].ref;
}

/** Every piece of land a company holds, under buildings, ports and airfields, and empty. */
export function holdingsOf(s: GameState): { city: number; land: LandHolding }[] {
  const out: { city: number; land: LandHolding }[] = [];
  for (const f of s.facilities) if (f.land) out.push({ city: f.city ?? 0, land: f.land });
  for (const t of terminalsOf(s)) if (t.land) out.push({ city: t.city, land: t.land });
  for (const p of s.plots ?? []) out.push({ city: p.city, land: p });
  return out;
}
/** Units a company holds in a district, bought and rented. */
export function ownUnits(s: GameState, city: number, id: DistrictId): number {
  let n = 0;
  for (const h of holdingsOf(s)) if (h.city === city && h.land.district === id) n += h.land.owned + h.land.rented;
  return n;
}
/** What a company's own share of a district does to the price it pays: holding 10% of it adds 20%. */
function shareFactor(s: GameState, city: number, id: DistrictId, units: number): number {
  return LAND.ownShareSurcharge ? 1 + (LAND.b * units) / effectiveArea(s, city, id) : 1;
}

export interface LandQuote {
  units: number;
  /** Cents to buy one unit, with the surcharge for what the company already holds there. */
  price: number;
  /** Cents to buy it all. */
  cost: number;
  /** Rent for one unit for a year, and for all of it for a week, in cents. */
  rent: number;
  weekly: number;
}
/** What more land in a district would cost a company today. */
export function quoteLand(s: GameState, city: number, id: DistrictId, units: number, extra = units): LandQuote {
  const price = Math.round(landPrice(s, city, id) * shareFactor(s, city, id, ownUnits(s, city, id) + extra));
  const rent = Math.round(price * LAND.rentYield);
  return { units, price, cost: Math.round(units * price), rent, weekly: weeklyRent(units, rent) };
}
export function weeklyRent(units: number, perYear: number): number { return Math.round((units * perYear) / K.ticksPerYear); }
/** How land is taken when nobody says: bought if that is allowed. */
export function defaultTenure(): Tenure { return LAND.allowBuy ? 'buy' : 'rent'; }

/**
 * What a unit of a company's land is worth, in cents: today's price, but never more than the district would cost without the
 * company's own holding. Otherwise a large buyer could push the price up and sell into it.
 */
export function marketPriceWithout(s: GameState, city: number, id: DistrictId): number {
  const d = districtOf(s, city, id);
  if (!d) return 0;
  return Math.min(d.price, targetPrice(s, city, id, d.used - (s.frozen ? 0 : ownUnits(s, city, id))));
}
/** What the bought part of a holding would fetch, before the cost of selling it. */
export function landValue(s: GameState, city: number, h: LandHolding | undefined): number {
  return h && h.owned > 0 ? Math.round(h.owned * marketPriceWithout(s, city, h.district)) : 0;
}
/** What a sale really pays. */
export function saleProceeds(value: number): number { return Math.round(value * (1 - LAND.sellFee)); }

/** How many shoppers pass a company's shops of a kind in a city, averaged over them by size. 1 on a commercial street and for anything that is not a shop. */
export function trafficOf(c: GameState, recipe: ProductId, city: number): number {
  if (c.ai || groupOf(recipe) !== 'shop') return 1;
  let all = 0, seen = 0;
  for (const f of c.facilities) {
    if (f.recipe !== recipe || (f.city ?? 0) !== city || f.buildTicksLeft > 0 || f.paused || f.retool) continue;
    const size = Math.pow(f.level, K.capacityGamma) * (f.count ?? 1);
    all += size; seen += size * trafficIn(recipe, f.land?.district);
  }
  return all > 0 ? seen / all : 1;
}
/** The same for one shop in a district. */
export function trafficIn(recipe: ProductId, district?: DistrictId): number {
  return groupOf(recipe) === 'shop' ? LAND.districts[district ?? homeDistrict(recipe)].traffic : 1;
}

/** Counts the land every company that runs uses: one that stands still while its player is away is left out until it goes on. Computer-run blocks stand in their home district. */
export function recountLand(any: GameState): void {
  const w = worldOf(any), s = w as GameState;
  ensureDistricts(s);
  const cities = s.cities ?? [];
  for (const c of cities) for (const d of Object.values(c.districts!)) d.used = 0;
  const add = (city: number, id: DistrictId, units: number): void => { const d = cities[city]?.districts?.[id]; if (d) d.used += units; };
  for (const c of humansOf(w)) if (!c.frozen) for (const h of holdingsOf(c)) add(h.city, h.land.district, h.land.owned + h.land.rented);
  for (const r of computersOf(w)) for (const f of r.facilities) add(f.city ?? 0, homeDistrict(f.recipe), blockUnits(f));
  for (const t of s.haul?.terminals ?? []) if (!t.land) add(t.city, TRANSPORT.terminals[t.kind].district, terminalUnits(t.kind, terminalLevels(t)));
  for (const c of cities) for (const d of Object.values(c.districts!)) d.used = roundUnits(d.used);
}
/** Land a computer-run block stands on. It is worked out from the block, never stored. */
export function blockUnits(f: Facility): number { return landUnits(f.recipe, f.level) * (f.count ?? 1); }

/** A week's rent for the land of one computer-run building: its footprint at the published price of its home district. */
export function blockRent(s: GameState, recipe: ProductId, level: number, city: number): number {
  return (landUnits(recipe, level) * landPrice(s, city, homeDistrict(recipe)) * LAND.rentYield) / K.ticksPerYear;
}

/** A week's rent for the land under this many levels of a computer-run terminal. */
export function terminalRent(s: GameState, kind: TerminalKind, levels: number, city: number): number {
  return (terminalUnits(kind, levels) * landPrice(s, city, TRANSPORT.terminals[kind].district) * LAND.rentYield) / K.ticksPerYear;
}

/** Publishes next week's land prices, part of the way to what today's use asks for (all of the way with `settle`), and reprices the players' leases. */
export function publishLand(s: GameState, opts: { settle?: boolean } = {}): void {
  s.cities?.forEach((c, city) => {
    for (const [id, d] of Object.entries(c.districts ?? {}) as [DistrictId, District][]) {
      const target = targetPrice(s, city, id, d.used);
      d.price = opts.settle ? target : Math.round(d.price + LAND.smooth * (target - d.price));
    }
  });
  for (const c of humansOf(s)) for (const { city, land } of holdingsOf(c)) {
    if (land.rented <= 0) continue;
    const fair = quoteLand(c, city, land.district, land.rented, 0).rent;
    // A landlord can raise the rent only a little each week; it falls at once.
    land.rent = land.rent > 0 ? Math.min(fair, Math.floor(land.rent * (1 + LAND.rentRiseCap))) : fair;
  }
}
