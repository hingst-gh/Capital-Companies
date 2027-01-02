/**
 * Lots: goods in stock, on a shelf, in the ground or in work, all at one average cost and quality. Whatever joins two lots does it here, so that
 * what a lot carries per unit, its quality and the research in it, is averaged in one place. Taking units out of a lot changes neither.
 */
import type { ProductId } from '../data/recipes.ts';
import { companiesOf } from './realm.ts';
import type { World } from './realm.ts';
import type { GameState, Grade, Holding } from './state.ts';

type Counted = Grade & { qty: number };

/** Gives a lot a quality and the research in it, or none: a lot without any has no such field. */
export function setGrade(lot: Grade, quality: number, rp: number | undefined): void {
  lot.quality = quality;
  if (rp) lot.rp = rp; else delete lot.rp;
}
/** The quality and the research of several lots together, by their units. There must be some. */
export function blendOf(lots: readonly Counted[]): Grade {
  let qty = 0, quality = 0, rp = 0;
  for (const x of lots) { qty += x.qty; quality += x.quality * x.qty; if (x.rp) rp += x.rp * x.qty; }
  return rp > 0 ? { quality: quality / qty, rp: rp / qty } : { quality: quality / qty };
}
/** Puts a lot into another one. */
export function addLot(h: Holding, lot: Holding): void {
  if (lot.qty > 0) { const both = blendOf([h, lot]); setGrade(h, both.quality, both.rp); }
  h.qty += lot.qty; h.cost += lot.cost;
}
/** Puts back what came out of a lot. As long as nothing else has joined it in the meantime, its quality is the same to the last bit. */
export function returnLot(h: Holding, lot: Holding): void {
  if (h.quality === lot.quality && h.rp === lot.rp) { h.qty += lot.qty; h.cost += lot.cost; } else addLot(h, lot);
}
/** A part of a lot: as good as the whole. */
export const partOf = (h: Grade, qty: number, cost: number): Holding => ({ qty, cost, quality: h.quality, ...(h.rp ? { rp: h.rp } : {}) });
/** What is left of a lot's quality and research when `part`, which was blended into it, leaves it with `rest` units. */
export function unblend(h: Holding, part: Counted, rest: number): Grade {
  const left = (all: number, its: number): number => Math.min(100, Math.max(0, (all * h.qty - its * part.qty) / rest)), rp = h.rp || part.rp ? left(h.rp ?? 0, part.rp ?? 0) : 0;
  return { quality: left(h.quality, part.quality), ...(rp > 1e-9 ? { rp } : {}) };
}

/** A lot after the bar of its product has moved by `factor`, or the same one when that changes nothing. `w` is the part of the quality that is research. */
export function agedLot<T extends Grade>(lot: T, w: number, factor: number): T {
  const rp = lot.rp ? Math.min(100, lot.rp / factor) : 0;
  return rp === (lot.rp ?? 0) ? lot : { ...lot, rp, quality: Math.min(100, Math.max(0, lot.quality + w * (rp - lot.rp!))) };
}
/** The same for a list of lots. */
function agedAll<T extends Grade>(lots: T[], w: number, factor: number): T[] {
  const now = lots.map((x) => agedLot(x, w, factor));
  return now.some((x, i) => x !== lots[i]) ? now : lots;
}
/**
 * Every lot of a product in the world, when its bar has moved by `factor`. Goods made by players keep the share of the bar they were made at; those made by the
 * computer have no such part. What they stand at in the books stays. Nothing is written into: whatever changes is replaced, as in a light copy of a world
 * (`tryOn`) the other companies' parts are shared.
 */
export function ageStock(w: World, id: ProductId, weight: number, factor: number): void {
  if (factor === 1 || weight <= 0) return;
  for (const c of companiesOf(w)) ageCompany(c, id, weight, factor);
}
function ageCompany(c: GameState, id: ProductId, w: number, factor: number): void {
  for (const k of ['inv', 'wip'] as const) {
    const h = c[k]?.[id], now = h && agedLot(h, w, factor);
    if (now !== h) c[k] = { ...c[k], [id]: now };
  }
  if (c.facilities.some((f) => f.recipe === id && f.crop?.some((l) => l.rp)))
    c.facilities = c.facilities.map((f) => (f.recipe === id && f.crop ? { ...f, crop: agedAll(f.crop, w, factor) } : f));
  // What was made ahead of the week goes back into what it was made of, so that has to age along with the stock.
  if (c.ahead) c.ahead = c.ahead.map((b) => ({
    ...b, ...(b.product === id ? { goods: agedLot(b.goods, w, factor), was: b.was && agedLot(b.was, w, factor) } : {}),
    used: b.used.map((u) => (u.id === id ? { ...u, lot: agedLot(u.lot, w, factor) } : u)),
  }));
}
