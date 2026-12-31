/**
 * Seeded city generator. It runs once, when a realm is created, and gives the same cities for the
 * same seed and count. Nothing here is rolled during ticks.
 */
import type { CropAgricultureConfig, ProductId } from './recipes.ts';

export type CityKind = 'service' | 'industrial' | 'farm';

/** The parts of a city, each with its own land price. Only a city on the coast has a harbor. */
export type DistrictId = 'downtown' | 'commercial' | 'industrial' | 'outskirts' | 'harbor' | 'airfield';
export type Climate = CropAgricultureConfig['suitableClimates'][number];
export interface District {
  /** Land units at the opening population. */
  area: number;
  /** Cents per unit with nothing in use, and this week's published price. */
  base: number;
  price: number;
  /** Units held by companies, recounted every week. */
  used: number;
}

export interface City {
  id: number;
  name: string;
  kind: CityKind;
  /** Working people by labor tier: [general, skilled, degreed]. */
  people: [number, number, number];
  /** Local wage level against the base wage table (1 = base). Rent follows it. */
  wageIndex: number;
  /** Position on the realm map, in km. */
  x: number;
  y: number;
  /** Worked out from the city itself when the realm opens or an old save is loaded (see districts.ts). */
  districts?: Partial<Record<DistrictId, District>>;
  /** What grows here at full yield (see `climateYield`). */
  climate?: Climate;
  /** Each mineral the city was given and what has not been dug yet, in milli-units (see survey.ts). */
  ore?: Partial<Record<ProductId, { size: number; left: number }>>;
  /** Net people who moved here from other cities, counted in the opening population's terms (see migration.ts). */
  moved?: number;
}

export interface CityTuning {
  /** Working people in the whole realm. The same for every seed and every city count. */
  realmPopulation: number;
  /** How far a city's size may sit from its kind's typical size, as a share (0.3 = 30% either way). */
  sizeSpread: number;
  /** How far each labor tier's share may sit from its kind's typical share. */
  mixSpread: number;
  /** Side of the square map the cities are placed on, in km. */
  mapKm: number;
  rankExponent: number;
  kinds: Record<CityKind, { tierMix: [number, number, number]; wageIndex: number; size: number }>;
}

const KIND_ORDER: CityKind[] = ['service', 'industrial', 'farm'];
const HEADS = ['Harl', 'Bren', 'Cald', 'Mar', 'Ash', 'Wex', 'Tor', 'Lin', 'Dun', 'Kes', 'Ald', 'Vey', 'Ros', 'Stan', 'Pell', 'Gray'];
const TAILS = ['ow', 'ford', 'wick', 'ton', 'mere', 'field', 'haven', 'by', 'stead', 'mouth', 'bridge', 'dale'];

function rng(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateCities(seed: number, count: number, tuning: CityTuning): City[] {
  const r = rng(seed ^ 0x9e3779b9);
  const used = new Set<string>();
  const cities: City[] = [];
  const draft: { kind: CityKind; name: string; weight: number; wageIndex: number; x: number; y: number; mix: number[] }[] = [];
  for (let i = 0; i < count; i++) {
    // The first three are always one of each kind, largest first; later cities draw a kind.
    const kind = i < 3 ? KIND_ORDER[i] : KIND_ORDER[Math.floor(r() * 3)];
    const k = tuning.kinds[kind];
    let name = '';
    do { name = HEADS[Math.floor(r() * HEADS.length)] + TAILS[Math.floor(r() * TAILS.length)]; } while (used.has(name));
    used.add(name);
    const rank = i < 3 ? 1 : i - 1;
    const wageIndex = Math.round(k.wageIndex * (0.97 + 0.06 * r()) * 100) / 100;
    // Keep cities at least a tenth of the map apart so no two sit on top of each other.
    let x = 0, y = 0;
    for (let tries = 0; tries < 40; tries++) {
      x = Math.round(r() * tuning.mapKm); y = Math.round(r() * tuning.mapKm);
      if (draft.every((d) => Math.hypot(d.x - x, d.y - y) >= tuning.mapKm / 10)) break;
    }
    // Each city is its own place: its size and its mix of general, skilled and degreed people
    // vary around what is typical for its kind.
    const size = 1 + tuning.sizeSpread * (2 * r() - 1);
    const raw = k.tierMix.map((m) => m * (1 + tuning.mixSpread * (2 * r() - 1)));
    const sum = raw[0] + raw[1] + raw[2];
    draft.push({ kind, name, wageIndex, x, y, mix: [raw[0] / sum, raw[1] / sum, raw[2] / sum], weight: (k.size * size) / Math.pow(rank, tuning.rankExponent) });
  }
  // The realm total is fixed, so realms are comparable; how it is spread across cities is not.
  const totalWeight = draft.reduce((a, d) => a + d.weight, 0);
  draft.forEach((d, i) => {
    const total = (tuning.realmPopulation * d.weight) / totalWeight;
    const mix = d.mix;
    cities.push({ id: i, name: d.name, kind: d.kind, wageIndex: d.wageIndex, x: d.x, y: d.y,
      people: [Math.round(total * mix[0]), Math.round(total * mix[1]), Math.round(total * mix[2])] });
  });
  return cities;
}

/** Straight-line distance between two cities in km. */
export function distanceKm(a: City, b: City): number {
  return Math.hypot((a.x ?? 0) - (b.x ?? 0), (a.y ?? 0) - (b.y ?? 0));
}
