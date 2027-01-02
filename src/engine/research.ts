/**
 * Research: for each product, how far a company's own knowledge of making it has come. It is stored as a share of the bar, and the bar is
 * always 1: the highest level among the companies that count (`countsForBar`). Once one of those holds any, research is a part of the
 * quality of the product for everybody; until then quality is exactly what it is without it. Nothing earns research yet.
 */
import { researchWeightOf } from '../data/balance.ts';
import { K } from '../data/constants.ts';
import { ALL_PRODUCT_IDS } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { companiesOf, worldOf } from './realm.ts';
import type { World } from './realm.ts';
import type { GameState } from './state.ts';

// --- the rules on who counts -----------------------------------------------------------------------
/** Whose research sets the bar: every company but those frozen while their player is away (`freeze.ts`). They keep theirs. Everything that looks across the realm asks here. */
const countsForBar = (c: GameState): boolean => !c.frozen;
/**
 * The level a company goes on with when it comes back, or that goes to who takes it over: what it kept, but no more than the bar stands at, so that nobody
 * else's quality drops in the week it returns.
 */
const levelOnReturn = (kept: number): number => Math.min(1, kept);

// --- what a company holds --------------------------------------------------------------------------
/** A company's level, 0 to 1. What a frozen one has stored may have passed 1; it counts as 1. */
export const researchLevel = (c: GameState, id: ProductId): number => Math.min(1, c.research?.[id] ?? 0);
/** The same as its player reads it, and as it counts in quality: whole points, 0 to 100. */
export const researchQuality = (c: GameState, id: ProductId): number => Math.round(researchLevel(c, id) * 100);
/** Whether any company that counts holds research for the product. Read for every building every week, so it is kept on the world (`settleResearch`). */
export const researchedAnywhere = (c: GameState, id: ProductId): boolean => worldOf(c).researched?.[id] === true;
/** The part of the product's quality that is research as things stand: nothing while nobody has researched it. */
export const researchShare = (c: GameState, id: ProductId): number => (researchedAnywhere(c, id) ? researchWeightOf(id) : 0);

/**
 * Adds research to a product's quality. `quality` is the sum of all other parts; upgrades that add points and the gap of computer-run companies come after.
 * With no research about, it goes back untouched, to the last bit.
 * For a computer-run company research is neutral for now: step 2 (labs) puts it a fixed distance below the bar here instead.
 */
export function withResearch(c: GameState, id: ProductId, quality: number): number {
  if (c.ai) return quality;
  const w = researchShare(c, id);
  return w > 0 ? (1 - w) * quality + w * researchQuality(c, id) : quality;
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
 * no such company, levels stay as they are. All additions come before the bar, so the order of companies cannot matter.
 */
export function settleResearch(w: World, id: ProductId, added: ReadonlyMap<GameState, number> = new Map()): void {
  const all = companiesOf(w).map((c) => ({ c, level: (c.research?.[id] ?? 0) + Math.max(0, added.get(c) ?? 0) })).filter((x) => x.level > 0);
  let bar = 0;
  for (const x of all) if (countsForBar(x.c)) bar = Math.max(bar, x.level);
  for (const x of all) setLevel(x.c, id, bar > 0 ? x.level / bar : x.level);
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
 * A company that ends gives up its research: at a reset, a wipe and a failure. For now it is simply gone. Step 4 values it here instead: at a
 * reset it counts in what the company sells for, like its other assets, and at a wipe of the account everything goes to the government.
 */
export function releaseResearch(c: GameState): void {
  if (!c.research) return;
  delete c.research;
  resettleResearch(worldOf(c));
}
/** A takeover: the buyer keeps the higher level of the two for each product, and nothing adds up. */
export function takeOverResearch(buyer: GameState, target: GameState): void {
  if (!target.research) return;
  for (const id of Object.keys(target.research) as ProductId[]) setLevel(buyer, id, Math.max(buyer.research?.[id] ?? 0, levelOnReturn(target.research[id]!)));
  delete target.research;
  resettleResearch(worldOf(buyer));
}
