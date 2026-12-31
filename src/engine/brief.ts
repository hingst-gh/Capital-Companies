// What a player can know about a product before building: who wants it, who already makes it, and what it would earn, city by city.
import type { ProductId } from '../data/recipes.ts';
import { tunedRecipes } from '../data/balance.ts';
import type { GameState } from './state.ts';
import { estimate } from './company.ts';
import { sellsLocally } from './economy.ts';
import { priceIn } from './market.ts';

export interface CityBrief {
  city: number;
  /** Units households in the city want a week at today's price, in milli-units. */
  demand: number;
  /** Units every company's buildings in the city can make a week at a normal crew, in milli-units. */
  capacity: number;
  /** Going price in the city, in cents. */
  price: number;
  /** Weekly wage for the labor tier the building hires, in cents, and how many people of that tier are free. */
  wage: number;
  free: number;
  /** Estimated after-tax return a year on the build cost of one building there. */
  roic: number;
}
export interface BuildBrief {
  /** True when the product sells only in the city it is made in. */
  local: boolean;
  tier: number;
  cities: CityBrief[];
  /** Realm totals a week, in milli-units: what households want, what companies use as an input, what all makers can make. */
  households: number;
  business: number;
  capacity: number;
  /** Share of what is wanted that today's makers cannot cover: positive is room for a newcomer, negative is oversupply. By city for local products. */
  room: number;
  roomByCity: number[];
}

export function buildBrief(s: GameState, id: ProductId): BuildBrief {
  const tier = tunedRecipes()[id].wageTier - 1;
  const local = sellsLocally(id);
  const cities: CityBrief[] = (s.cities ?? []).map((c) => {
    const e = s.econ?.[c.id];
    return {
      city: c.id,
      demand: e?.demand[id] ?? 0,
      capacity: s.realmSites?.[id]?.[c.id] ?? 0,
      price: priceIn(s, id, c.id),
      wage: e?.wage[tier] ?? 0,
      free: e?.unemployed[tier] ?? 0,
      roic: estimate(s, id, 1, 100, true, 0, c.id).roic,
    };
  });
  const households = cities.reduce((a, c) => a + c.demand, 0);
  const business = s.realmNeeds?.[id] ?? 0;
  const capacity = cities.reduce((a, c) => a + c.capacity, 0);
  const share = (want: number, made: number): number => (want > 0 ? (want - made) / want : made > 0 ? -1 : 0);
  // What businesses use is not known by city, so it is spread by where households are.
  const roomByCity = cities.map((c) => share(c.demand + (households > 0 ? (business * c.demand) / households : business / Math.max(1, cities.length)), c.capacity));
  return { local, tier, cities, households, business, capacity, room: share(households + business, capacity), roomByCity };
}
