/**
 * Seeded city generator. It runs once, when a realm is created, and gives the same cities for the
 * same seed and count. Nothing here is rolled during ticks.
 */
export type CityKind = 'service' | 'industrial' | 'farm';

export interface City {
  id: number;
  name: string;
  kind: CityKind;
  /** Working people by labor tier: [general, skilled, degreed]. */
  people: [number, number, number];
  /** Local wage level against the base wage table (1 = base). Rent follows it. */
  wageIndex: number;
}

export interface CityTuning {
  basePopulation: number;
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
  for (let i = 0; i < count; i++) {
    // The first three are always one of each kind, largest first; later cities draw a kind.
    const kind = i < 3 ? KIND_ORDER[i] : KIND_ORDER[Math.floor(r() * 3)];
    const k = tuning.kinds[kind];
    let name = '';
    do { name = HEADS[Math.floor(r() * HEADS.length)] + TAILS[Math.floor(r() * TAILS.length)]; } while (used.has(name));
    used.add(name);
    const rank = i < 3 ? 1 : i - 1;
    const total = (tuning.basePopulation * k.size * (0.9 + 0.2 * r())) / Math.pow(rank, tuning.rankExponent);
    const wageIndex = Math.round(k.wageIndex * (0.97 + 0.06 * r()) * 100) / 100;
    cities.push({
      id: i, name, kind, wageIndex,
      people: [Math.round(total * k.tierMix[0]), Math.round(total * k.tierMix[1]), Math.round(total * k.tierMix[2])],
    });
  }
  return cities;
}
