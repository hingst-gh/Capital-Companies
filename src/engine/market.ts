/**
 * Slice-1 exchange: every product trades against a deterministic rest-of-world book anchored
 * on its reference price. The player's own buying and selling builds "pressure" that moves
 * the price and then decays, so flooding a market is self-limiting.
 */
import { RECIPES, ALL_PRODUCT_IDS } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { tunedRecipes } from '../data/balance.ts';
import type { GameState } from './state.ts';
import { sellDepth } from './economy.ts';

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

export function qualityMult(id: ProductId, quality: number): number {
  const ps = RECIPES[id].prestigeSensitivity;
  return 1 + ((quality - K.marketQuality) / 50) * (K.qualityPremiumBase + K.qualityPremiumPrestige * ps);
}

/** Decays pressure, folds in this tick's player flows and publishes next tick's prices. */
export function refreshPrices(s: GameState): void {
  const T = tunedRecipes();
  for (const id of ALL_PRODUCT_IDS) {
    const fl = s.flows[id];
    let pr = (s.market.pressure[id] ?? 0) * K.pressureDecay;
    if (fl) pr += fl.sold / sellDepth(s, id) - fl.bought / T[id].depthMilli;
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
