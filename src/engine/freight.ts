/**
 * What distance costs a maker. Inputs are carried in from where the realm makes them and the product is carried
 * out to the households and buildings that use it. Both use the flat test fee per m3 per km.
 */
import { ALL_PRODUCT_IDS, RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { merchOf } from '../data/retail.ts';
import { tunedRecipes } from '../data/balance.ts';
import { freightForKm, freightPerUnit } from './economy.ts';
import type { GameState } from './state.ts';

/** Recipes that use each product as a required input, with the quantity per unit. */
let USERS: Partial<Record<ProductId, [ProductId, number][]>> | null = null;
function usersOf(id: ProductId): [ProductId, number][] {
  if (!USERS) {
    USERS = {};
    const T = tunedRecipes();
    for (const r of ALL_PRODUCT_IDS) for (const i of T[r].inputs) if (!i.optional) (USERS[i.productId] ??= []).push([r, i.qty]);
  }
  return USERS[id] ?? [];
}
/** Average freight per unit of `p` between `city` and the cities weighted here. With nobody at the other end it crosses the realm's edge. */
function carry(c: GameState, p: ProductId, weights: number[] | undefined, city: number, inbound: boolean): number {
  if (!RECIPES[p].storable) return 0;
  const total = weights?.reduce((a, b) => a + b, 0) ?? 0;
  if (!weights || total <= 0) return freightForKm(p, K.exchangeFreightKm, c);
  let sum = 0;
  weights.forEach((w, other) => { if (w > 0) sum += w * (inbound ? freightPerUnit(c, p, other, city) : freightPerUnit(c, p, city, other)); });
  return sum / total;
}
/** Freight to bring in the inputs for one unit of `id` made in `city`, in cents. */
export function inboundFreight(c: GameState, id: ProductId, city: number): number {
  let sum = 0;
  for (const i of tunedRecipes()[id].inputs) if (!i.optional) sum += i.qty * carry(c, i.productId, c.realmSites?.[i.productId], city, true);
  return sum;
}
/** Freight on the goods a store puts on its shelves, as a share of what they cost at the wholesale price. */
export function goodsFreightShare(c: GameState, store: ProductId, city: number): number {
  const goods = merchOf(store);
  let sum = 0;
  for (const g of goods) sum += carry(c, g, c.realmSites?.[g], city, true) / RECIPES[g].referenceUnitPriceCents;
  return goods.length ? sum / goods.length : 0;
}
/** Where a product's customers are, by city: buildings that use it (by size) and, if asked, households (by what they want). */
function customers(c: GameState, id: ProductId, households: boolean): number[] {
  const econ = c.econ ?? [];
  const where = new Array(Math.max(1, econ.length)).fill(0);
  if (households) econ.forEach((e, k) => { where[k] += ((e.budget[id] ?? 0) / RECIPES[id].referenceUnitPriceCents) * 1000; });
  for (const [user, qty] of usersOf(id)) (c.realmSites?.[user] ?? []).forEach((cap, k) => { where[k] += cap * qty; });
  return where;
}
/** Freight to carry one unit of `id` from `city` to its customers, in cents. */
export function outboundFreight(c: GameState, id: ProductId, city: number, households = true): number {
  const where = customers(c, id, households);
  return where.some((w) => w > 0) ? carry(c, id, where, city, false) : 0;
}
/**
 * Buyers pay the freight, so a maker far from its customers has to ask less to match one that sits near them.
 * This is that discount per unit: its freight to the buildings that use the product, over what today's makers average.
 */
export function distanceDiscount(c: GameState, id: ProductId, city: number): number {
  const sites = c.realmSites?.[id];
  const total = sites?.reduce((a, b) => a + b, 0) ?? 0;
  if (!RECIPES[id].storable || !sites || total <= 0 || !usersOf(id).length) return 0;
  let avg = 0;
  sites.forEach((cap, k) => { if (cap > 0) avg += (cap / total) * outboundFreight(c, id, k, false); });
  return Math.max(0, outboundFreight(c, id, city, false) - avg);
}
