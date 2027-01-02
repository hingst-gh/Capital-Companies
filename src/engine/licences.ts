/**
 * Licences: a maker uses another company's research on a product instead of its own, for a royalty on each unit it makes. A company whose labs work on a
 * product may offer one (`ProductPolicy.royalty`), and a maker says what it will pay and accept (`maxRoyalty`, `minResearch`). Each week the offers are fixed
 * before anybody produces, and the makers take from them as they make (`licensed` in tick.ts). Only companies people run offer and use them. A licence changes
 * nobody's level, nor the bar, nor what a lab earns.
 */
import { tunedRecipes } from '../data/balance.ts';
import { K } from '../data/constants.ts';
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { capacityOf } from './company.ts';
import { execEffect } from './executives.ts';
import { valueOf } from './ledger.ts';
import { humansOf, worldOf } from './realm.ts';
import { licencesUsed, researchQuality } from './research.ts';
import type { Facility, GameState, LicenceUse } from './state.ts';

/** What a lab did last week for a product, in level-1 labs at full work: nothing unless it is still open and set to it. */
const workOn = (f: Facility, id: ProductId, tick: number): number =>
  !isLab(f.recipe) || f.researching !== id || (f.workedOn !== undefined && f.workedOn !== id) ? 0 : (f.lastUtil * capacityOf(f, tick)) / tunedRecipes()[f.recipe].capacityMilli;
/** What a company's licences on a product can cover in the coming week: the licensees' output at reference prices, in cents. None without a lab that worked on it last week. */
export const coverageOf = (c: GameState, id: ProductId): number => Math.floor(c.facilities.reduce((a, f) => a + workOn(f, id, c.tick + 1), 0) * K.research.coverPerLab * (1 + execEffect(c, 'CTO', 'labCoverage')));

// --- a week ----------------------------------------------------------------------------------------
/** An offer for the length of a week, with what it still covers in cents. `labs`: each lab's part of the work behind it. */
export interface OpenLicence { c: GameState; id: ProductId; quality: number; royalty: number; left: number; labs: { f: Facility; part: number }[] }
/** Whether one offer goes before another: the better research, then the lower royalty, then the company's id. */
const byOffer = (a: { quality: number; royalty: number; id: string }, b: { quality: number; royalty: number; id: string }): number => b.quality - a.quality || a.royalty - b.royalty || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/**
 * The offers of a week, by product, the best first. Called once its prices are in force and before anybody produces: everything a licence
 * goes by is as it is then. An offer with no working lab behind it ends here, and its owner is told. Starts the week's record of every offer.
 */
export function openLicences(running: readonly GameState[], tick: number): Map<ProductId, OpenLicence[]> {
  const all = new Map<ProductId, OpenLicence[]>();
  for (const c of running) {
    delete c.licences;
    if (c.ai) continue;
    for (const r of Object.values(c.royalties ?? {})) delete r.week;
    for (const id of ALL_PRODUCT_IDS) {
      const p = c.policy[id];
      if (p?.royalty === undefined) continue;
      const cover = coverageOf(c, id);
      if (cover <= 0) {
        delete p.royalty;
        const lab = c.facilities.find((f) => f.researching === id) ?? c.facilities.find((f) => isLab(f.recipe));
        c.exceptions.push({ level: 'warn', role: 'CTO', product: id, ...(lab && { facilityId: lab.id }), text: `Our license on ${RECIPES[id].name} ended`, note: 'No lab of ours worked on it last week, so nothing stood behind the offer. Once a lab works on it again, set a royalty to offer it anew.' });
        continue;
      }
      ((c.royalties ??= {})[id] ??= { units: 0, income: 0 }).week = { tick, cover, used: 0, units: 0, income: 0 };
      const quality = researchQuality(c, id), labs = c.facilities.map((f) => ({ f, part: workOn(f, id, c.tick + 1) })).filter((x) => x.part > 0);
      if (quality > 0) all.set(id, [...(all.get(id) ?? []), { c, id, quality, royalty: p.royalty, left: cover, labs }]);
    }
  }
  for (const list of all.values()) list.sort((a, b) => byOffer({ ...a, id: a.c.id }, { ...b, id: b.c.id }));
  return all;
}
/** The offers a maker would use, the best first: better than its own research and within its limits. */
export function licencesFor(c: GameState, id: ProductId, open: readonly OpenLicence[]): OpenLicence[] {
  const p = c.policy[id], most = p?.maxRoyalty;
  if (c.ai || most === undefined) return [];
  const own = researchQuality(c, id), least = p?.minResearch ?? 0;
  return open.filter((o) => o.c !== c && o.quality > own && o.quality >= least && o.royalty <= most);
}
/** The most milli-units an offer still covers, and what it covers less once `units` are made under it, in cents. */
export const coveredUnits = (o: OpenLicence): number => Math.floor((o.left * 1000) / RECIPES[o.id].referenceUnitPriceCents);
export const coverTaken = (id: ProductId, units: number): number => valueOf(units, RECIPES[id].referenceUnitPriceCents);

/** Writes down what one building of a maker made under licences. `own` is what went into the rest. Gives back the average over all it made. */
export function noteLicences(c: GameState, id: ProductId, tick: number, made: number, own: number, used: readonly LicenceUse[]): number {
  let left = made, sum = 0;
  for (const u of used) { left -= u.units; sum += u.units * u.quality; }
  const quality = used.length ? (sum + left * own) / made : own, was = c.licences?.[id];
  const list = (was?.used ?? []).map((x) => ({ ...x }));
  for (const u of used) { const x = list.find((y) => y.from === u.from); if (x) { x.units += u.units; x.paid += u.paid; } else list.push({ ...u }); }
  if (used.length) noteLicenceTotal(c, id, tick, used);
  (c.licences ??= {})[id] = { tick, made: (was?.made ?? 0) + made, quality: was ? (was.quality * was.made + quality * made) / (was.made + made) : quality, used: list };
  return quality;
}
/** Adds licences used in a week to all a maker ever used on the product. */
export function noteLicenceTotal(c: GameState, id: ProductId, tick: number, used: readonly LicenceUse[]): void {
  const t = ((c.licensedIn ??= {})[id] ??= { units: 0, paid: 0, last: { tick, units: 0, paid: 0 } });
  if (t.last.tick !== tick) t.last = { tick, units: 0, paid: 0 };
  for (const u of used) { t.units += u.units; t.paid += u.paid; t.last.units += u.units; t.last.paid += u.paid; }
}

// --- between two weeks ------------------------------------------------------------------------------
/** An offer as everybody may see it: whose it is, how good the research is and what a unit costs. Never how much it still covers, nor who uses it. */
export interface LicenceOffer { company: string; quality: number; royalty: number }
/** Other companies' offers on a product as they stand, the best first. One of a company that stands still is withdrawn, and so is one without a working lab. */
export function licenceOffers(c: GameState, id: ProductId): LicenceOffer[] {
  return humansOf(worldOf(c)).filter((x) => x !== c && !x.frozen && x.policy[id]?.royalty !== undefined && researchQuality(x, id) > 0 && coverageOf(x, id) > 0)
    .map((x) => ({ company: x.id, quality: researchQuality(x, id), royalty: x.policy[id]!.royalty! })).sort((a, b) => byOffer({ ...a, id: a.company }, { ...b, id: b.company }));
}
/**
 * Why a maker used no licence on a product last week, as far as it can tell from its own settings and the open offers, or null when it used one. `ended`: it
 * used one before, and nobody offers any now. `ready`: an offer is within its limits, and is used from next week on as far as it reaches and there is money.
 */
export type NoLicence = 'noLimit' | 'noOffer' | 'ended' | 'noBetter' | 'tooDear' | 'tooLow' | 'notMade' | 'ready';
export function whyNoLicence(c: GameState, id: ProductId): NoLicence | null {
  if (licencesUsed(c, id)) return null;
  const p = c.policy[id], most = p?.maxRoyalty, least = p?.minResearch ?? 0, own = researchQuality(c, id), offers = licenceOffers(c, id);
  if (most === undefined) return 'noLimit';
  if (!offers.length) return c.licensedIn?.[id] ? 'ended' : 'noOffer';
  const better = offers.filter((o) => o.quality > own);
  if (!better.length) return 'noBetter';
  const good = better.filter((o) => o.quality >= least);
  if (!good.length) return 'tooLow';
  if (!good.some((o) => o.royalty <= most)) return 'tooDear';
  return c.facilities.some((f) => f.recipe === id && f.lastUtil > 0) ? 'ready' : 'notMade';
}
/** Why nobody used a company's own offer on a product last week, or null when somebody did. It says nothing of who could have. */
export type NoTaker = 'noWork' | 'noResearch' | 'notOffered' | 'notTaken';
export function whyNoTaker(c: GameState, id: ProductId): NoTaker | null {
  const w = c.royalties?.[id]?.week;
  if (w?.tick === c.tick && w.units > 0) return null;
  if (coverageOf(c, id) <= 0) return 'noWork';
  if (c.policy[id]?.royalty === undefined) return 'notOffered';
  return researchQuality(c, id) <= 0 ? 'noResearch' : 'notTaken';
}
