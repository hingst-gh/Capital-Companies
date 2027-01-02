/**
 * Settings: orders that only set a value (`settingOf` in `registry.ts`). For each, where a company keeps the value under every argument that sets it.
 * So the server can say what a waiting order leads to (`me.waiting`) and when it held a value to a limit instead of refusing it (`held`).
 * Read after the order is carried out; null is a setting that is off or back to its default.
 */
import * as E from '../../engine/index.ts';
import type { Facility, GameState } from '../../engine/index.ts';
import type { ProductId } from '../../data/recipes.ts';
import { settingOf } from './registry.ts';
import type { Args, OrderType } from './registry.ts';

export type SettingValue = string | number | boolean | null | { [field: string]: number };
type Read = (c: GameState, args: Args) => Record<string, SettingValue | undefined>;
const site = (read: (f: Facility) => ReturnType<Read>): Read => (c, a) => { const f = c.facilities.find((x) => x.id === a.id); return f ? read(f) : {}; };
/** What is set for a product. Prices wait inside the company too, until they are published. */
const product = (read: (p: ReturnType<typeof E.policyOf>, a: Args) => ReturnType<Read>): Read => (c, a) => read(E.policyOf(c, (a.product ?? a.good) as ProductId), a);

export const SETTING_VALUES: Readonly<Record<string, Read>> = {
  configure: site((f) => ({ staffPct: f.staffPct, stance: f.stance, paused: f.paused, maintFloor: f.maintFloor, useOptional: f.useOptional })),
  setSoilCare: site((f) => ({ floor: f.soilFloor, cap: f.chemCap, winterFallow: f.winterFallow })),
  prospect: site((f) => ({ auto: f.autoProspect })),
  setResearch: site((f) => ({ product: f.researching })),
  setPeaker: site((f) => ({ on: f.peaker?.on, minPrice: f.peaker?.minPrice })),
  setSaas: site((f) => ({ pct: f.saasPct })),
  setClearance: site((f) => ({ minQuality: f.clearBelow })),
  setMachineWant: site((f) => ({ want: f.machineWant })),
  setMachineLimits: site((f) => ({ minQ: f.machineMinQ, maxPrice: f.machineMaxPrice })),
  setReplaceBelow: site((f) => ({ q: f.replaceBelowQ })),
  replaceMachines: site((f) => ({ count: f.replaceNow })),
  setCityAskOffset: product((p, a) => ({ offset: p.pendingCityOffset?.[a.city as number] })),
  setRoyalty: product((p) => ({ cents: p.pendingRoyalty })),
  setLicenceLimits: product((p) => ({ maxRoyalty: p.maxRoyalty, minQuality: p.minResearch })),
  offerResearch: (c, a) => ({ cents: c.researchOffers?.[a.product as ProductId] }),
  bidResearch: (c, a) => ({ cents: c.researchBids?.[a.lot as number]?.cash }),
  setAskPrice: product((p) => ({ price: p.pendingAskPrice })),
  setAskOffset: product((p) => ({ offset: p.pendingAskOffset })),
  setParWeeks: (c, a) => ({ weeks: c.parByType?.[a.recipe as ProductId] }),
  setBuyLimit: (c, a) => { const l = c.buyLimits?.[`${a.recipe as string}:${a.input as string}`]; return { maxPrice: l?.maxPrice, minQ: l?.minQ }; },
  setStockWeeks: product((p) => ({ weeks: p.stockWeeks })),
  setStockTarget: (c, a) => { const t = c.stockTargets?.[`${a.user as string}:${a.good as string}`]; return { min: t?.min, max: t?.max }; },
  setStockAuto: (c) => ({ on: !!c.stockAuto }),
  setShelf: product((p) => ({ markup: p.pendingRetail?.shelfMarkup, price: p.pendingRetail?.shelfPrice })),
  setMarketing: product((p) => ({ weeklyCents: p.adBudget })),
  setDirect: product((p) => ({ on: p.pendingRetail?.direct, markup: p.pendingRetail?.directMarkup })),
  setSell: product((p) => ({ sell: p.sell })),
  setAllowImport: product((p) => ({ allow: p.allowImport })),
  askForPlot: (c, a) => ({ price: c.plots?.find((p) => p.id === a.id)?.ask }),
  setAutoCredit: (c) => ({ cents: c.autoCredit }),
  setBondOrder: (c) => { const o = c.bondOrder; return { order: o && { minCouponBp: o.minCouponBp, worstGrade: o.worstGrade, minFace: o.minFace, maxFace: o.maxFace, maxTerm: o.maxTerm, limit: o.limit, perIssuer: o.perIssuer } }; },
  renameCompany: (c) => ({ name: c.name }),
};

/** What a setting is now, under the names of the arguments that the order gave. Null for an order that is no setting. */
export function settingNow(name: string, type: OrderType, c: GameState, args: Args): { of: Args; values: Record<string, SettingValue> } | null {
  const of = settingOf(name, type, args), read = Object.hasOwn(SETTING_VALUES, name) ? SETTING_VALUES[name] : undefined;
  if (!of || !read) return null;
  return { of: Object.fromEntries(of.map((k) => [k, args[k]])), values: Object.fromEntries(Object.entries(read(c, args)).filter(([k]) => args[k] !== undefined).map(([k, v]) => [k, v ?? null])) };
}

/** A value that came out as the nearest one allowed. `to`: null where a limit below zero took the limit off. */
export interface Held { field: string; to: number | null }
/** Arguments that are not rounded to whole numbers, so that any difference is a limit. */
const PARTS = new Set(['offset', 'markup', 'floor', 'maintFloor']);
/** Which of the numbers sent came out as another one, not counting rounding to whole units. */
export function heldTo(sent: Args, values: Record<string, SettingValue>): Held[] {
  return Object.entries(values).flatMap(([field, to]) => {
    const asked = sent[field];
    if (typeof asked !== 'number' || (to !== null && typeof to !== 'number')) return [];
    const got = to ?? 0;
    return got === asked || (!PARTS.has(field) && got === Math.round(asked)) ? [] : [{ field, to }];
  });
}
