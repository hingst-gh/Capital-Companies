/**
 * How views copy from the engine: named fields only. Nothing here takes an object as it is, so a field that is new in the engine stays
 * out of every view until someone names it.
 */
import { ALL_PRODUCT_IDS } from '../../data/recipes.ts';
import type { ProductId } from '../../data/recipes.ts';

type Scalar = string | number | boolean | null | undefined;
/** The fields of T that hold a plain value or a list of them. */
type Flat<T> = { [K in keyof T]-?: T[K] extends Scalar | readonly Scalar[] ? K : never }[keyof T];

/** JSON has no infinity and no NaN: both become null. */
export const num = (n: number | null | undefined): number | null => (typeof n === 'number' && Number.isFinite(n) ? n + 0 : null);
/** A number with as many decimals as the screens print. The exact one would tell the tuning behind it. One too small for that keeps its first digit. */
export const shown = (n: number, digits: number): number => Number(n.toFixed(digits)) || Number(n.toPrecision(1)) || 0;
function plain(v: unknown): unknown {
  if (typeof v === 'number') return num(v);
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  throw new Error('A view copies plain values only'); // the compiler refuses this too, unless a type is wrong
}
/** The named fields, in the order they are named. Those without a value are left out. */
export function pick<T extends object, K extends Flat<T>>(from: T, ...keys: K[]): Pick<T, K> {
  const out: Partial<Record<K, unknown>> = {};
  for (const k of keys) {
    const v: unknown = from[k];
    if (v !== undefined) out[k] = Array.isArray(v) ? v.map(plain) : plain(v);
  }
  return out as Pick<T, K>;
}
/** One value for each product that has one, always in the catalog's order. */
export function byProduct<T, V>(from: Partial<Record<ProductId, T>> | undefined, of: (v: T, id: ProductId) => V): Partial<Record<ProductId, V>> {
  const out: Partial<Record<ProductId, V>> = {};
  for (const id of ALL_PRODUCT_IDS) { const v = from?.[id]; if (v !== undefined) out[id] = of(v, id); }
  return out;
}
export const numbers = (from: Partial<Record<ProductId, number>> | undefined): Partial<Record<ProductId, number | null>> => byProduct(from, num);
/** Numbers by city id, lowest first. */
export function byCity(from: Record<number, number | null> | undefined): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const city of Object.keys(from ?? {}).map(Number).filter(Number.isInteger).sort((a, b) => a - b)) out[city] = num(from![city]);
  return out;
}
