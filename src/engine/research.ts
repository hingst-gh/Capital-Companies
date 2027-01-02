/**
 * Research: for each product, how far a company's own knowledge of making it has come. It is stored as a share of the bar, and the bar is
 * always 1: the highest level among the companies that count (`countsForBar`). Once one of those holds any, research is a part of the
 * quality of the product for everybody; until then quality is exactly what it is without it. Labs earn it (`isLab`), each for one product.
 */
import { researchWeightOf, tunedRecipes } from '../data/balance.ts';
import { execEffect } from './executives.ts';
import { K } from '../data/constants.ts';
import { ALL_PRODUCT_IDS } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { ageStock } from './lots.ts';
import { companiesOf, worldOf } from './realm.ts';
import type { World } from './realm.ts';
import type { GameState, LicenceWeek, ResearchWeek } from './state.ts';

// --- the rules on who counts -----------------------------------------------------------------------
/** Whose research sets the bar: every company but those frozen while their player is away (`freeze.ts`). They keep theirs. Everything that looks across the realm asks here. */
const countsForBar = (c: GameState): boolean => !c.frozen;
/**
 * The level a company goes on with when it comes back, or that goes to who takes it over: what it kept, but no more than the bar stands at, so that nobody
 * else's quality drops in the week it returns.
 */
export const levelOnReturn = (kept: number): number => Math.min(1, kept);

// --- what a company holds --------------------------------------------------------------------------
/** A company's level, 0 to 1. What a frozen one has stored may have passed 1; it counts as 1. */
export const researchLevel = (c: GameState, id: ProductId): number => Math.min(1, c.research?.[id] ?? 0);
/** The same as its player reads it, and as it counts in quality: whole points, 0 to 100. */
export const researchQuality = (c: GameState, id: ProductId): number => Math.round(researchLevel(c, id) * 100);
/** Whether any company that counts holds research for the product. Read for every building every week, so it is kept on the world (`settleResearch`). */
export const researchedAnywhere = (c: GameState, id: ProductId): boolean => worldOf(c).researched?.[id] === true;
/** The part of the product's quality that is research as things stand: nothing while nobody has researched it. */
export const researchShare = (c: GameState, id: ProductId): number => (researchedAnywhere(c, id) ? researchWeightOf(id) : 0);

const points = (level: number): number => Math.round(level * 100);
const mixed = (quality: number, w: number, research: number): number => (1 - w) * quality + w * research;
/**
 * Adds research to a product's quality. `quality` is the sum of all other parts; upgrades that add points and the gap of computer-run companies come after.
 * With no research about, it goes back untouched, to the last bit. A computer-run company counts as being at a fixed level. Anybody else has what they hold, which
 * may be nothing: no level is given to all. `research`: the points that go in instead of its own, where a licence gave some (`licences.ts`).
 */
export function withResearch(c: GameState, id: ProductId, quality: number, research = researchQuality(c, id)): number {
  const w = researchShare(c, id);
  return w > 0 ? mixed(quality, w, c.ai ? points(K.research.computerLevel) : research) : quality;
}
/** The research points `withResearch` puts into what a company makes, which the goods carry with them to age by (`ageStock`): none where the level is fixed. */
export const agingResearch = (c: GameState, id: ProductId, research = researchQuality(c, id)): number => (!c.ai && researchShare(c, id) > 0 ? research : 0);
/** The same for what a computer-run company makes, whoever asks. */
export function withComputerResearch(c: GameState, id: ProductId, quality: number): number {
  const w = researchShare(c, id);
  return w > 0 ? mixed(quality, w, points(K.research.computerLevel)) : quality;
}

// --- licences -------------------------------------------------------------------------------------
/** What a maker's licences on a product did in the week that just ended (`licences.ts`), or null when it used none. */
export const licencesUsed = (c: GameState, id: ProductId): LicenceWeek | null => { const w = c.licences?.[id]; return w && w.tick === c.tick && w.used.length ? w : null; };
/** The research quality that went into what we made of a product in the last finished week: licensed, in part or in full, or what we held as that week began. */
export const researchUsed = (c: GameState, id: ProductId): number => licencesUsed(c, id)?.quality ?? c.researchLog?.[id]?.find((w) => w.tick === c.tick - 1)?.own ?? researchQuality(c, id);
/**
 * What goes into a product by the last finished week, for everything that looks ahead: the research quality it was made with, licensed or our own, and the
 * royalty that cost for each unit made, in cents. Our own once it is as good or we pay for no licence any more.
 */
export function researchLately(c: GameState, id: ProductId): { research: number; royalty: number } {
  const own = researchQuality(c, id), w = c.policy[id]?.maxRoyalty === undefined ? null : licencesUsed(c, id);
  return w && w.quality > own ? { research: w.quality, royalty: (w.used.reduce((a, x) => a + x.paid, 0) * 1000) / w.made } : { research: own, royalty: 0 };
}

// --- labs -----------------------------------------------------------------------------------------
/** What a lab can work on: whatever has a part of its quality that is research. */
export const canResearch = (id: ProductId): boolean => researchWeightOf(id) > 0;
/** How many times as fast research goes at a level, 0 to 1, as at the bar. */
export const researchSpeed = (level: number): number => K.research.speedFromZero + (1 - K.research.speedFromZero) * Math.min(1, Math.max(0, level));
/** What `units` of a lab's work (milli-units of its recipe) add to a company's research on a product at the level it has now, as a share of the bar. */
export const researchOf = (c: GameState, lab: ProductId, units: number, id: ProductId): number => (units / tunedRecipes()[lab].capacityMilli) * K.research.weekShare * researchSpeed(researchLevel(c, id)) * (1 + execEffect(c, 'CTO', 'labResearch'));
/**
 * The week's research, once every company in the world has run its week: `done` is what the labs of each one worked, in milli-units by product and recipe of
 * the lab. All of it is counted at the levels the week began with, before any bar moves, so the order of companies cannot matter.
 */
export function researchWeek(w: World, tick: number, done: ReadonlyMap<GameState, LabWork>): void {
  const shares = new Map<GameState, Map<ProductId, number>>();
  for (const id of new Set([...done.values()].flatMap((work) => [...work.keys()]))) {
    const added = new Map<GameState, number>();
    for (const [c, work] of done) { const x = work.get(id); if (x) added.set(c, [...x].reduce((a, [lab, units]) => a + researchOf(c, lab, units, id), 0)); }
    // Summed by size, so that the last bit of the sum does not depend on the order either.
    const all = [...added.values()].sort((a, b) => a - b).reduce((a, x) => a + x, 0);
    settleResearch(w, id, added);
    for (const [c, x] of added) if (all > 0) shares.set(c, (shares.get(c) ?? new Map()).set(id, Math.round((100 * x) / all)));
  }
  for (const c of companiesOf(w)) if (!c.ai && !c.frozen) keepHistory(c, tick, shares.get(c) ?? new Map());
}
/** The work of a company's labs in a week: for each product researched, milli-units by recipe of the lab. */
export type LabWork = Map<ProductId, Map<ProductId, number>>;
/** Writes down the week for every product it holds research on or worked on, and forgets what is too long ago. */
function keepHistory(c: GameState, tick: number, shares: ReadonlyMap<ProductId, number>): void {
  if (!c.research && !c.researchLog && !shares.size) return;
  const log: Partial<Record<ProductId, ResearchWeek[]>> = {}, now = new Set([...Object.keys(c.research ?? {}), ...shares.keys()]);
  for (const id of ALL_PRODUCT_IDS) {
    const weeks = (c.researchLog?.[id] ?? []).filter((x) => x.tick > tick - K.research.historyWeeks);
    if (now.has(id)) weeks.push({ tick, own: researchQuality(c, id), share: shares.get(id) ?? 0 });
    if (weeks.length) log[id] = weeks;
  }
  if (Object.keys(log).length) c.researchLog = log; else delete c.researchLog;
}

// --- the bar --------------------------------------------------------------------------------------
/** Stores a level, or none. The list is a new one each time: in a light copy of a world (`tryOn`) the other companies' parts are shared and must not be written to. */
function setLevel(c: GameState, id: ProductId, level: number): void {
  const kept = level >= K.research.least ? level : 0;
  if (kept === (c.research?.[id] ?? 0)) return;
  const all = { ...c.research };
  if (kept) all[id] = kept; else delete all[id];
  if (Object.keys(all).length) c.research = all; else delete c.research;
}
/**
 * Sets the bar of one product. Every company first adds what it did this week (`added`, as a share of the bar), which may take it past 1. The
 * highest company that counts is then the bar, and every level is divided by it, those of frozen companies too, which may stay above 1. With
 * no such company, levels stay as they are. All additions come before the bar, so the order of companies cannot matter. Goods made before keep
 * their place on the scale too, whoever made or holds them: as the bar moves on they fall behind, and as it falls back they gain.
 */
export function settleResearch(w: World, id: ProductId, added: ReadonlyMap<GameState, number> = new Map()): void {
  const all = companiesOf(w).map((c) => ({ c, level: (c.research?.[id] ?? 0) + Math.max(0, added.get(c) ?? 0) })).filter((x) => x.level > 0);
  let bar = 0;
  for (const x of all) if (countsForBar(x.c)) bar = Math.max(bar, x.level);
  for (const x of all) setLevel(x.c, id, bar > 0 ? x.level / bar : x.level);
  // What waits for a buyer keeps its place on the scale as well, like the research of a frozen company.
  if (bar > 0 && bar !== 1 && w.researchLots?.some((x) => x.product === id)) w.researchLots = w.researchLots.map((x) => (x.product === id ? { ...x, level: x.level / bar } : x));
  if (bar > 0) ageStock(w, id, researchWeightOf(id), bar);
  if (bar > 0 === (w.researched?.[id] === true)) return;
  const known = { ...w.researched };
  if (bar > 0) known[id] = true; else delete known[id];
  if (Object.keys(known).length) w.researched = known; else delete w.researched;
}
/** Sets every bar anew, at once, when who counts has changed: a company froze, came back or is gone. */
export function resettleResearch(w: World): void {
  const held = new Set<string>(Object.keys(w.researched ?? {}));
  for (const c of companiesOf(w)) for (const id in c.research) held.add(id);
  if (held.size) for (const id of ALL_PRODUCT_IDS) if (held.has(id)) settleResearch(w, id);
}

// --- when companies change ------------------------------------------------------------------------
/** A company that was frozen goes on: it counts again, with what `levelOnReturn` leaves it. Call it once the company is no longer marked as frozen. */
export function returnResearch(c: GameState): void {
  for (const id of Object.keys(c.research ?? {}) as ProductId[]) setLevel(c, id, levelOnReturn(c.research![id]!));
  resettleResearch(worldOf(c));
}
/**
 * One company gets research of a level on a product, from another that then has none or from the government. It keeps the higher of that and its own; nothing adds
 * up. As after an absence it counts for no more than the bar stands at, so that nobody else's quality drops. The bar is set once.
 */
export function passResearch(w: World, id: ProductId, to: GameState, level: number, from?: GameState): void {
  if (from) setLevel(from, id, 0);
  setLevel(to, id, Math.max(to.research?.[id] ?? 0, levelOnReturn(level)));
  settleResearch(w, id);
}
/** A company that ends has no research any more, and the bars are set without it. What becomes of it is in researchSale.ts (`auctionResearch`). */
export function releaseResearch(c: GameState): void {
  delete c.researchLog; delete c.licences; delete c.licensedIn; delete c.royalties;
  if (!c.research) return;
  delete c.research;
  resettleResearch(worldOf(c));
}
/** A takeover: the buyer keeps the higher level of the two for each product, and nothing adds up. */
export function takeOverResearch(buyer: GameState, target: GameState): void {
  delete target.licences; delete target.licensedIn; delete target.royalties; // its offers ended with its settings, and the buyer's go on
  if (!target.research) return;
  for (const id of Object.keys(target.research) as ProductId[]) setLevel(buyer, id, Math.max(buyer.research?.[id] ?? 0, levelOnReturn(target.research[id]!)));
  delete target.research;
  resettleResearch(worldOf(buyer));
}
