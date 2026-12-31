/**
 * Per-building results for a period, under the accepted rule: each building's output and materials
 * are valued at market price, its own wages, upkeep, depreciation, property tax and rent are charged to
 * it, and admin overhead, interest and income tax stay at company level.
 */
import { sitePnlOf, zeroSitePnl } from './state.ts';
import type { Facility, GameState, SitePnl } from './state.ts';

export interface SiteResult extends SitePnl {
  rent: number;
  /** Wages, upkeep, depreciation, property tax and rent plus materials. */
  directCost: number;
  /** Output value less direct cost: what the building adds before company-level costs. */
  contribution: number;
  /** Contribution over output value; NaN when nothing was made. */
  margin: number;
  /** Contribution scaled to a year over gross book value, bought land included; NaN for an empty period. */
  returnOnBook: number;
  ticks: number;
}

function cumulativeAt(s: GameState, f: Facility, tick: number): SitePnl {
  if (tick >= s.tick) return sitePnlOf(f);
  let best: SitePnl = zeroSitePnl();
  for (const h of s.history) if (h.tick <= tick && h.sites?.[f.id]) best = h.sites[f.id];
  return best;
}

/** A building's results between two ticks (month-end snapshots, or the live state at `toTick >= s.tick`). */
export function siteResult(s: GameState, f: Facility, fromTick: number, toTick: number): SiteResult {
  const a = cumulativeAt(s, f, fromTick), b = cumulativeAt(s, f, toTick);
  const d = {
    output: b.output - a.output, materials: b.materials - a.materials, wages: b.wages - a.wages,
    maintenance: b.maintenance - a.maintenance, depreciation: b.depreciation - a.depreciation, propertyTax: b.propertyTax - a.propertyTax, rent: (b.rent ?? 0) - (a.rent ?? 0),
  };
  const directCost = d.materials + d.wages + d.maintenance + d.depreciation + d.propertyTax + d.rent;
  const contribution = d.output - directCost;
  const book = f.book + (f.land?.cost ?? 0);
  const ticks = Math.max(0, Math.min(toTick, s.tick) - fromTick);
  return {
    ...d, directCost, contribution, ticks,
    margin: d.output > 0 ? contribution / d.output : NaN,
    returnOnBook: ticks > 0 && book > 0 ? (contribution * 48) / ticks / book : NaN,
  };
}
