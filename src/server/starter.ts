/**
 * The company a world is made with, which no account plays. As the engine makes it, it has the name every wiped company gets (`DEFAULT_COMPANY_NAME`), and
 * no two people's companies may share one. So the server gives it a name that leaves that one to the players.
 */
import { renameCompany } from '../engine/actions.ts';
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
/** Gives it an ordinary name when somebody comes to play it. One with another name keeps that. */
export function nameClaimed(c: GameState): void {
  if (nameOf(c) === STARTER_NAME) rename(c, freeName(worldOf(c), DEFAULT_COMPANY_NAME, c));
}
