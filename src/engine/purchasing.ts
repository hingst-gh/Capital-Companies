/**
 * What the purchasing phase of a tick shares between all buyers: one ranked list of every company's stock for each product and
 * city of delivery, and the week's draw that puts people's companies in line.
 */
import type { ProductId } from '../data/recipes.ts';
import type { Grade, UsedMachines } from './state.ts';

/** What one company has to spare of a product in one city, in milli-units, at its price per unit in cents. `seller` is its place in the week's list of companies. */
export interface Lot extends Grade { seller: number; city: number; left: number; unit: number; /** The part of `unit` that is a speed premium, when buying between ticks. */ premium?: number; /** Used machines on offer. Only a player's building that buys machines looks at them. */ used?: UsedMachines }
/** A lot as it reaches one city: the freight per unit, and the delivered price for the quality it is ranked on. */
export interface Listed { lot: Lot; freight: number; score: number }

/**
 * The offers of every company, ranked best value first, then in company order, then by city. A list is built the first time
 * someone asks for a product in a city. After that a seller whose stock moved is put right in place, so a purchase no longer
 * costs a fresh look at every seller. Whoever moves a seller's stock has to call `refresh`.
 */
export class OfferIndex {
  private goods = new Map<ProductId, { lots: Lot[][]; lists: Map<number | undefined, Listed[]> }>();
  private sellers: number;
  private lotsOf: (seller: number, id: ProductId) => Lot[];
  private deliver: (lot: Lot, id: ProductId, to: number | undefined) => Listed;
  /** `lotsOf` gives a seller's lots as they stand now, none of them empty. `deliver` must give the same answer for the same lot all week. */
  constructor(sellers: number, lotsOf: (seller: number, id: ProductId) => Lot[], deliver: (lot: Lot, id: ProductId, to: number | undefined) => Listed) {
    this.sellers = sellers; this.lotsOf = lotsOf; this.deliver = deliver;
  }

  /** Every lot of a product, ranked for delivery to a city. Read it before the next `refresh`. */
  list(id: ProductId, to: number | undefined): readonly Listed[] {
    let g = this.goods.get(id);
    if (!g) {
      g = { lots: [], lists: new Map() };
      for (let k = 0; k < this.sellers; k++) g.lots.push(this.lotsOf(k, id));
      this.goods.set(id, g);
    }
    let list = g.lists.get(to);
    if (!list) g.lists.set(to, list = g.lots.flat().map((lot) => this.deliver(lot, id, to)).sort(byRank));
    return list;
  }

  /** Puts one seller's offers of a product right after its stock moved. A lot that only got smaller or larger keeps its place. */
  refresh(id: ProductId, seller: number): void {
    const g = this.goods.get(id);
    if (!g) return;
    const old = g.lots[seller], now = this.lotsOf(seller, id);
    if (!old.length && !now.length) return;
    g.lots[seller] = now.map((lot) => {
      const same = old.find((o) => o.city === lot.city && o.unit === lot.unit && o.quality === lot.quality && o.rp === lot.rp && o.used === lot.used);
      if (!same) return lot;
      same.left = lot.left;
      return same;
    });
    const gone = old.filter((o) => !g.lots[seller].includes(o)), come = g.lots[seller].filter((o) => !old.includes(o));
    if (gone.length || come.length) for (const [to, list] of g.lists) {
      for (const lot of gone) list.splice(placeIn(list, this.deliver(lot, id, to)), 1);
      for (const lot of come) { const x = this.deliver(lot, id, to); list.splice(placeIn(list, x), 0, x); }
    }
  }
  /** The same for everything a seller deals in, after its week of production. */
  refreshAll(seller: number): void {
    for (const id of this.goods.keys()) this.refresh(id, seller);
  }
}
function byRank(a: Listed, b: Listed): number {
  return a.score - b.score || a.lot.seller - b.lot.seller || a.lot.city - b.lot.city || (a.lot.used?.id ?? 0) - (b.lot.used?.id ?? 0);
}
/** Where a listing stands in a ranked list, or would stand. */
function placeIn(list: Listed[], x: Listed): number {
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (byRank(list[mid], x) < 0) lo = mid + 1; else hi = mid; }
  return lo;
}

/** A well-mixed 32-bit number for a text (FNV-1a with the murmur3 finish). */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
/**
 * Puts companies in an order that changes every week. It is worked out from the week, the `phase` (so that luck in one phase does
 * not carry over to the next) and each company's key, never from chance, and where a company stands in the list does not matter.
 * Companies that share a key are told apart by which of them comes first in the list.
 */
export function weeklyDraw<T>(companies: readonly T[], tick: number, phase: string, keyOf: (x: T) => string): T[] {
  if (companies.length < 2) return [...companies];
  const seen = new Map<string, number>();
  return companies.map((x) => {
    const name = keyOf(x), nth = seen.get(name) ?? 0;
    seen.set(name, nth + 1);
    const key = `${name}#${nth}`;
    return { x, key, draw: hash(`${tick}:${phase}:${key}`) };
  }).sort((a, b) => a.draw - b.draw || (a.key < b.key ? -1 : 1)).map((e) => e.x);
}
