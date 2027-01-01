/** The tick as a server runs it: either the whole week happens, or none of it does. */
import { assertCapitalConserved } from './capital.ts';
import { assertBalanced } from './ledger.ts';
import { cloneWorld, companiesOf } from './realm.ts';
import type { GameState } from './state.ts';
import { advanceTick } from './tick.ts';
import { findBadNumbers } from './validate.ts';

/** Throws when a world holds a number that is none, or when its books do not balance. In a light copy (`tryOn`) the numbers of what is shared with the sealed world are not read again: they cannot have changed. */
export function assertSound(w: GameState): void {
  const bad = findBadNumbers(w, Object.isFrozen);
  if (bad.length) throw new Error(`Week ${w.tick}: ${bad.slice(0, 5).join('; ')}${bad.length > 5 ? ` and ${bad.length - 5} more` : ''}`);
  for (const c of companiesOf(w)) assertBalanced(c.ledger);
  assertCapitalConserved(w);
}

export type TickResult = { ok: true; state: GameState } | { ok: false; error: string };

/**
 * Runs one week on a copy and checks its books and numbers. The state passed in is never changed: on success the new week is in
 * `state`, on failure the caller still has the old one and a sentence on what went wrong.
 *
 * The copy takes a few milliseconds and the check about as long at today's realm sizes. A world of thousands of companies will need
 * a cheaper way back, such as reloading the last saved week when a tick fails.
 */
export function tryAdvanceTick(s: GameState): TickResult {
  try {
    const state = cloneWorld(s);
    advanceTick(state);
    assertSound(state);
    return { ok: true, state };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
}
