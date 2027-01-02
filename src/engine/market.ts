/**
 * Slice-1 exchange: every product trades against a deterministic rest-of-world book anchored
 * on its reference price. The player's own buying and selling builds "pressure" that moves
 * the price and then decays, so flooding a market is self-limiting.
 */
import { RECIPES, ALL_PRODUCT_IDS } from '../data/recipes.ts';
import { qualitySlopeOf } from '../data/retail.ts';
import type { ProductId } from '../data/recipes.ts';
import { K, machineWorkLeft } from '../data/constants.ts';
import { tunedRecipes } from '../data/balance.ts';
import type { GameState } from './state.ts';
import { buyDepth, householdDemand, sellDepth } from './economy.ts';
import { GOVERNMENT_SUPPLIED } from '../data/government.ts';
import { isConsumerProduct } from '../data/households.ts';
import { companiesOf, computersOf, hasComputers, humansOf, worldOf } from './realm.ts';

export function macroWave(tick: number): number {
  return Math.sin((2 * Math.PI * tick) / K.macroPeriodTicks);
}
export function macroPhase(tick: number): string {
  const x = ((tick % K.macroPeriodTicks) + K.macroPeriodTicks) % K.macroPeriodTicks / K.macroPeriodTicks;
  return x < 0.25 ? 'Expansion' : x < 0.5 ? 'Late cycle' : x < 0.75 ? 'Contraction' : 'Recovery';
}

/** Price with no player pressure, in (fractional) cents. */
export function fundamental(id: ProductId, tick: number): number {
  const t = tunedRecipes()[id];
  return RECIPES[id].referenceUnitPriceCents * (1 + K.macroAmplitude * t.cyclicality * macroWave(tick));
}

/**
 * True when a computer-run company has a building that makes this, whether it has any on offer this week or not. The realm's list of makers
 * is drawn up as its first week closes. Until then their buildings are looked through, so week 0 says what week 1 will.
 */
export function madeByComputers(s: GameState, id: ProductId): boolean {
  return s.realmMakers ? !!s.realmMakers[id] : computersOf(worldOf(s)).some((c) => c.facilities.some((f) => f.recipe === id));
}
/** True for a business good that can be shipped in and that no computer-run company in a realm that has them makes. A service cannot be imported. */
export function soldAgainstImports(s: GameState, id: ProductId): boolean {
  // Computer-run companies do not ask the premium themselves.
  if (s.ai || isConsumerProduct(id) || !RECIPES[id].storable || !hasComputers(worldOf(s))) return false;
  return !madeByComputers(s, id);
}
/**
 * What a maker's ask is multiplied by: a good sold against imports fetches the import-parity premium over the going price.
 * Buyers of the good are not charged it, so nobody's costs move when a maker appears.
 */
export function makerPremium(s: GameState, id: ProductId): number {
  return soldAgainstImports(s, id) ? 1 + K.importParityPremium : 1;
}
export function computePrice(s: GameState, id: ProductId, tick: number): number {
  const f = fundamental(id, tick);
  const pr = s.market.pressure[id] ?? 0;
  const mult = Math.min(K.priceCeil, Math.max(K.priceFloor, Math.exp(-K.pressureEta * pr)));
  return Math.max(1, Math.round(f * mult));
}

/** Market price (quality 50) for the tick being resolved or previewed. */
export function priceOf(s: GameState, id: ProductId): number {
  return s.market.price[id] ?? computePrice(s, id, s.tick + 1);
}

/** Going price in one city: its own for what sells only where it is made, the realm's for everything else. */
export function priceIn(s: GameState, id: ProductId, city: number): number {
  return s.market.cityPrice?.[id]?.[city] ?? priceOf(s, id);
}

/** Products that are some building's machines. */
const EQUIPMENT = new Set<string>(ALL_PRODUCT_IDS.map((id) => RECIPES[id].maintenanceOemId));
export function isEquipment(id: ProductId): boolean { return EQUIPMENT.has(id); }
export function qualityMult(id: ProductId, quality: number): number {
  // Below standard a machine is worth the work left in it, which falls far faster than an ordinary good's price.
  if (quality < K.marketQuality && EQUIPMENT.has(id)) return Math.max(0.01, machineWorkLeft(quality));
  return 1 + ((quality - K.marketQuality) / 50) * qualitySlopeOf(id);
}
/** What a seller's quality is worth to a buyer who cares this much about it (`careOf`), against standard quality: what an asked price is divided by to compare sellers. */
export function worthOf(id: ProductId, quality: number, care: number): number {
  return RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : Math.pow(qualityMult(id, quality), care);
}

/** Decays pressure, folds in this tick's flows from every company and publishes next tick's prices. */
export function refreshPrices(s: GameState): void {
  const companies = companiesOf(s);
  for (const id of ALL_PRODUCT_IDS) {
    let sold = 0, bought = 0;
    // Until computer-run companies also make inputs, their input buying comes from a deep outside book and moves no price.
    for (const c of humansOf(s)) { const fl = c.flows[id]; if (fl) { sold += fl.sold - (fl.gov ?? 0); bought += fl.bought - (fl.used ?? 0); } }
    let pr = (s.market.pressure[id] ?? 0) * K.pressureDecay;
    const joint = companies.length > 1 && !!s.offered;
    if (joint && s.realmMakers?.[id]) {
      // Someone in the realm makes this: the price is what it really sold for, restated at standard quality.
      let qty = 0, norm = 0;
      // A good made for the government has no other customer in the realm, so a player's sales abroad would be the whole of its
      // price, and asking a little over it every week would walk it up without end. It follows the computer-run makers alone.
      const makers = GOVERNMENT_SUPPLIED.has(id) ? companies.filter((c) => c.ai) : companies;
      for (const c of makers) { const fl = c.flows[id]; if (fl) { qty += fl.sold - (fl.gov ?? 0); norm += fl.norm ?? 0; } }
      // What a maker used itself changed hands too, inside the company, at the price it asks. Without it a good that is mostly
      // used by its own makers would be priced by a handful of outside sales alone.
      for (const c of makers) {
        const a = c.policy[id]?.askPrice, fl = c.flows[id];
        const m = a !== undefined && fl ? c.facilities.find((x) => x.recipe === id) : undefined;
        if (a === undefined || !fl || !m) continue;
        const own = Math.max(0, fl.produced - fl.sold);
        qty += own;
        norm += (own * a) / 1000 / (RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, m.lastQuality ?? K.aiQualityCap));
      }
      const f = fundamental(id, s.tick + 1);
      const old = s.market.price[id] ?? f;
      if (qty > 0) {
        const next = old + K.realPriceBlend * ((norm * 1000) / qty - old);
        pr = -Math.log(Math.min(K.priceCeil, Math.max(K.priceFloor, next / f))) / K.pressureEta;
      } else {
        // Nothing changed hands (makers used it all themselves), so the price follows what makers ask for it.
        let asks = 0, n = 0;
        for (const c of makers) {
          if (c.frozen) continue;
          const a = c.policy[id]?.askPrice;
          const m = a !== undefined ? c.facilities.find((x) => x.recipe === id) : undefined;
          // Restated at standard quality, like a sale would be.
          if (a !== undefined && m) { asks += a / (RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY' ? 1 : qualityMult(id, m.lastQuality ?? K.aiQualityCap)); n++; }
        }
        const next = n > 0 ? old + K.realPriceBlend * (asks / n - old) : old;
        pr = -Math.log(Math.min(K.priceCeil, Math.max(K.priceFloor, next / f))) / K.pressureEta;
      }
    } else
    // A good only the outside book buys has no realm custom to run short of: what a maker sells there is all that is wanted.
    if (joint && !soldAgainstImports(s, id) && (isConsumerProduct(id) || ((s.wanted?.[id] ?? 0) > 0 && s.offered![id] !== undefined))) {
      // With other companies in the realm, a price follows what makers offered against what was wanted.
      const want = Math.max(1, s.wanted?.[id] ?? householdDemand(s, id));
      const ratio = Math.min(3, (s.offered![id] ?? 0) / want);
      pr += K.consumerPressure * (RECIPES[id].storable ? ratio - K.restingStockWeeks : ratio - 1);
    } else if (sold || bought) pr += sold / sellDepth(s, id) - bought / buyDepth(s, id);
    if (Math.abs(pr) < 1e-9) pr = 0;
    if (pr !== 0) s.market.pressure[id] = pr;
    else delete s.market.pressure[id];
    const p = computePrice(s, id, s.tick + 1);
    s.market.price[id] = p;
    const h = (s.market.history[id] ??= []);
    h.push(p);
    if (h.length > 48) h.shift();
  }
}
