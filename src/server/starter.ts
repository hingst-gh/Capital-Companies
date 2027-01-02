/**
 * The company a world is made with, which no account plays. As the engine makes it, it has the name every wiped company gets (`DEFAULT_COMPANY_NAME`), and
 * no two people's companies may share one. So the server gives it a name that leaves that one to the players.
 */
import { renameCompany } from '../engine/actions.ts';
import { tryAdvanceTick } from '../engine/guard.ts';
import { freeName, nameOf, worldOf } from '../engine/realm.ts';
import { DEFAULT_COMPANY_NAME } from '../engine/state.ts';
import type { GameState } from '../engine/state.ts';
import { newWorld } from '../engine/world.ts';

/** It keeps the rules for a company's name, as the engine stores no other, but is nothing a player would think of. */
export const STARTER_NAME = 'Unplayed Starter Company No. 0';
function rename(c: GameState, name: string): void {
  const refused = renameCompany(c, name);
  if (refused !== null) throw new Error(`The world's first company cannot be called ${name}: ${refused}`);
}
/** Names the one person's company of a world without players. */
export function nameStarter(c: GameState): void { rename(c, STARTER_NAME); }
/** A new world as the server opens it. */
export function openingWorld(seed: number): GameState {
  const w = newWorld(seed);
  nameStarter(w);
  return w;
}
/** What `WORLD_SEED` may be. The engine keeps 32 bits and takes 0 for 1, so nothing else would name a world of its own. The value is never part of a message. */
export const BAD_SEED = 'WORLD_SEED is a whole number from 1 to 4294967295, or not set. Its value is not shown here.';
/** The seed in `WORLD_SEED`: null when it is not set (also the word `unset`, which the secret holds at first), NaN when it is no seed. */
export function secretSeed(text: string | undefined): number | null {
  const s = text?.trim() ?? '';
  if (s === '' || s === 'unset') return null;
  const n = /^[1-9]\d{0,9}$/.test(s) ? Number(s) : NaN;
  return n <= 0xffffffff ? n : NaN;
}
/** The most weeks a world can be played forward before it opens. */
export const MAX_GROW = 200;
/** Why a world cannot be played this many weeks forward, or null. */
export const growRefusal = (weeks: number): string | null => (Number.isInteger(weeks) && weeks >= 0 && weeks <= MAX_GROW ? null : `--grow takes a whole number of weeks from 0 to ${MAX_GROW}.`);
/**
 * A new world in which the computer-run companies have been alone for so many weeks. Each goes through the same step as a week of the tick job, so it is the
 * world that job would have published without players (`tests/grow.test.ts`). It is done in memory: those weeks leave no rows, no copies and no records for the report.
 */
export function grownWorld(seed: number, weeks: number): GameState {
  const refused = growRefusal(weeks);
  if (refused !== null) throw new Error(refused);
  let w = openingWorld(seed);
  for (let n = 1; n <= weeks; n++) {
    const r = tryAdvanceTick(w);
    if (!r.ok) throw new Error(`The new world could not be played past week ${n - 1}: ${r.error}`);
    w = r.state;
  }
  return w;
}
/** Gives it an ordinary name when somebody comes to play it. One with another name keeps that. */
export function nameClaimed(c: GameState): void {
  if (nameOf(c) === STARTER_NAME) rename(c, freeName(worldOf(c), DEFAULT_COMPANY_NAME, c));
}
