/**
 * Stable ids for what waiting orders will make. The engine numbers buildings, land, terminals, lanes and bonds on offer as they come, so the
 * number of a building that is only ordered changes when an order before it is cancelled or refused. In the staged world such a thing has a
 * handle instead: a number made from its order's, which no cancelling changes and no engine id ever reaches. Later orders use it like any
 * id. When orders are carried out for real, things get their ordinary ids, and a handle is looked up in what its order has made.
 */
import type { GameState } from '../../engine/index.ts';
import { worldOf } from '../../engine/realm.ts';
import type { Args, OrderType } from './registry.ts';

export type Kind = 'building' | 'plot' | 'terminal' | 'lane' | 'offer' | 'listing';
/** The ids an order gave out, by kind, in the order it did. */
export type Made = Partial<Record<Kind, number[]>>;

const FIRST = 1e12, EACH = 1000;
export const handleOf = (seq: number, nth = 0): number => FIRST + seq * EACH + nth;
const isHandle = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id >= FIRST;
const makerOf = (handle: number): number => Math.floor((handle - FIRST) / EACH);

export const MAKER_FAILED = 'The order that this one builds on was not carried out';

/** Where the engine keeps the next id of each kind. What is numbered by the world is so in the company's own copy of it. */
const COUNTERS: Record<Kind, (c: GameState) => [object | undefined, string]> = {
  building: (c) => [c, 'nextFacilityId'], listing: (c) => [c, 'nextUsedId'], plot: (c) => [c, 'nextPlotId'],
  terminal: (c) => [worldOf(c).haul, 'nextTerminalId'], lane: (c) => [worldOf(c).haul, 'nextLaneId'], offer: (c) => [worldOf(c).capital, 'nextOfferId'],
};
const KINDS = Object.keys(COUNTERS) as Kind[];
const counters = (c: GameState) => KINDS.flatMap((kind) => { const [at, key] = COUNTERS[kind](c); return at ? [{ kind, at: at as Record<string, number | undefined>, key }] : []; });

/** Carries out an order for real. `made` is filled with the ids it gave out. */
export function noting(c: GameState, made: Made, act: () => string | null): string | null {
  const was = counters(c).map((x) => ({ ...x, from: x.at[x.key] ?? 1 })), error = act();
  for (const { kind, at, key, from } of was) if ((at[key] ?? 1) > from) made[kind] = Array.from({ length: at[key]! - from }, (_, i) => from + i);
  return error;
}
/** Carries out an order on a staged copy, where what it makes gets handles. */
export function withHandles(c: GameState, seq: number, act: () => string | null): string | null {
  const was = counters(c).map((x) => ({ ...x, from: x.at[x.key] }));
  for (const { at, key } of was) at[key] = handleOf(seq);
  const error = act();
  for (const { at, key, from } of was) if (from === undefined) delete at[key]; else at[key] = from;
  return error;
}

/** The orders that a given order's handles come from. */
export const makersOf = (type: Pick<OrderType, 'refers'> | undefined, args: Args): number[] => Object.keys(type?.refers ?? {}).flatMap((name) => { const id = args[name]; return isHandle(id) ? [makerOf(id)] : []; });
/**
 * The arguments with every handle turned into the id it stands for, or a sentence when there is none. `madeBy` says what an order of the same
 * company has made; `null` means that in this world the thing goes by its handle.
 */
export function resolveHandles(type: Pick<OrderType, 'refers'> | undefined, args: Args, madeBy: (seq: number) => Made | null | undefined): Args | string {
  let out = args;
  for (const [name, refers] of Object.entries(type?.refers ?? {})) {
    const id = args[name];
    if (!isHandle(id)) continue;
    const made = madeBy(makerOf(id));
    if (made === null) continue;
    const kind = typeof refers === 'function' ? refers(args) : refers, real = kind === null ? undefined : made?.[kind]?.[(id - FIRST) % EACH];
    if (real === undefined) return MAKER_FAILED;
    out = { ...out, [name]: real };
  }
  return out;
}
