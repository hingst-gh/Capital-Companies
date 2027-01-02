/** Resolves one week with the orders given for it, leaving out the orders that would stop it. */
import type { Order } from '../../db/orders.ts';
import { FROZEN, GONE, Lives, THREW } from '../../db/orders.ts';
import type { SavedWorld } from '../../db/worldRows.ts';
import { tryAdvanceTick } from '../../engine/guard.ts';
import { companyById } from '../../engine/realm.ts';
import type { GameState } from '../../engine/state.ts';
import { startingSettings } from '../../engine/world.ts';
import { giveWelcome } from '../join.ts';
import { noting, resolveHandles } from '../orders/handles.ts';
import type { Made } from '../orders/handles.ts';
import { applyOrder, orderType, SYSTEM_ORDERS } from '../orders/registry.ts';
import type { Registry } from '../orders/registry.ts';

/** How many orders are looked for one by one when the engine refuses a week. With more, all players' orders are left out: each search resolves the week about ten times. */
export const MAX_CULPRITS = 20;
export const BROKE_WEEK = 'The week could not be resolved with this order, so it was left out';
export const ALL_LEFT_OUT = 'The week could not be resolved with the orders it had, so they were all left out';

interface Loaded { state: GameState; saved: SavedWorld }
export type Resolved =
  | { ok: true; state: GameState; saved: SavedWorld; applied: number[]; rejected: { seq: number; reason: string }[]; /** What each order made. */ created: Map<number, Made>; /** For the owner: what went wrong on the way. */ notes: string[] }
  | { ok: false; error: string };
type Attempt = { ok: true; state: GameState; saved: SavedWorld; refused: Map<number, string>; created: Map<number, Made> } | { ok: false; error: string; /** The order that threw. Without it, the engine refused the week. */ threw?: number };

/** The orders as they are carried out: those of the system in the order of the realm, then each company's own in turn. Another company starts each week, so that being first brings nobody an edge. */
export function inTurn(orders: Order[], companies: string[], tick: number): Order[] {
  const at = new Map(companies.map((id, i) => [id, (i - (tick % companies.length) + companies.length) % companies.length]));
  const turn = (o: Order): number => (o.source === 'system' ? -1 : at.get(o.companyId) ?? companies.length);
  const place = (o: Order): number => (o.source === 'system' ? companies.indexOf(o.companyId) : 0);
  return [...orders].sort((a, b) => turn(a) - turn(b) || place(a) - place(b) || a.seq - b.seq);
}

/**
 * Carries out the orders, which come in their turn, and resolves the week. `load` gives the world fresh from its rows each time: an order that throws may have left the state half changed, and a week always starts
 * from rows, so that it can be run again and give the same. `madeBefore` says what an order of an earlier week made, for those that refer to it.
 */
export async function resolveWeek(load: () => Promise<Loaded>, orders: Order[], registry: Registry, madeBefore: (companyId: string, seq: number) => Made | undefined = () => undefined): Promise<Resolved> {
  const types = (o: Order): Registry => (o.source === 'system' ? { ...registry, ...SYSTEM_ORDERS } : registry);
  const attempt = async (list: Order[]): Promise<Attempt> => {
    const { state, saved } = await load(), refused = new Map<number, string>(), created = new Map<number, Made>(), owner = new Map(list.map((o) => [o.seq, o.companyId])), lives = new Lives();
    for (const o of list) { const c = companyById(state, o.companyId); if (c) lives.has(o, c); } // as they are before the first order
    for (const o of list) {
      try {
        const args = resolveHandles(orderType(o.type, types(o)), o.args, (seq) => (owner.get(seq) === o.companyId ? created.get(seq) : madeBefore(o.companyId, seq)));
        const c = companyById(state, o.companyId), made: Made = {}, apply = (): string | null => (typeof args === 'string' ? args : applyOrder(c, { type: o.type, args }, types(o)));
        if (c && !lives.has(o, c)) { refused.set(o.seq, GONE); continue; }
        // Given for a week in which the company stands still: only the player's rejoining lets it act.
        if (o.source === 'player' && c?.frozen) { refused.set(o.seq, FROZEN); continue; }
        const error = c ? noting(c, made, apply) : apply();
        if (error === null && c && o.type === 'wipeAccount') giveWelcome(startingSettings(c), state.tick); // they start as whoever joins does
        if (error !== null) refused.set(o.seq, error); else { created.set(o.seq, made); if (c) lives.done(o, c); }
      } catch (e) { return { ok: false, threw: o.seq, error: e instanceof Error ? e.message : String(e) }; }
    }
    const r = tryAdvanceTick(state);
    return r.ok ? { ok: true, state: r.state, saved, refused, created } : r;
  };

  const out = new Map<number, string>(), notes: string[] = [];
  let live = [...orders], culprits = 0;
  const leaveOut = (o: Order, reason: string, why: string): void => {
    out.set(o.seq, reason);
    notes.push(`Order ${o.seq} (${o.type}) left out: ${why}`);
    live = live.filter((x) => x !== o);
  };
  for (;;) {
    const all = await attempt(live);
    if (all.ok) {
      const rejected = new Map([...out, ...all.refused]);
      return { ok: true, state: all.state, saved: all.saved, created: all.created, notes, applied: live.filter((o) => !rejected.has(o.seq)).map((o) => o.seq), rejected: [...rejected].map(([seq, reason]) => ({ seq, reason })) };
    }
    if (all.threw !== undefined) { leaveOut(live.find((o) => o.seq === all.threw)!, THREW, all.error); continue; }
    // The engine refused the week. The system's orders stay in; if it fails with those alone, no player is to blame.
    const first = live.filter((o) => o.source === 'system').length;
    if (first === live.length) return { ok: false, error: all.error };
    if (culprits === 0) { const bare = await attempt(live.slice(0, first)); if (!bare.ok) return { ok: false, error: bare.error }; }
    if (culprits === MAX_CULPRITS) {
      notes.push(`Still failing without ${MAX_CULPRITS} orders, so all are left out: ${all.error}`);
      for (const o of live.splice(first)) out.set(o.seq, ALL_LEFT_OUT);
      continue;
    }
    // The first `good` orders give a week, the first `bad` do not. Closing in on each other they meet at an order that breaks it.
    let good = first, bad = live.length, why = all.error;
    while (bad - good > 1) {
      const mid = (good + bad) >> 1, half = await attempt(live.slice(0, mid));
      if (half.ok) good = mid; else { bad = mid; why = half.error; }
    }
    leaveOut(live[bad - 1], BROKE_WEEK, why);
    culprits++;
  }
}
