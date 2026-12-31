/**
 * Brings a save made by an older version up to date. Every step runs only when what it adds is missing, so calling it on a
 * current save changes nothing.
 */
import type { GameState } from './state.ts';
import type { Ledger } from './ledger.ts';
import { economyOf } from './economy.ts';
import { seedRivals } from './rivals.ts';
import { linkRealm } from './tick.ts';

export function upgradeSave(s: GameState): GameState {
  for (const f of s.facilities) f.city ??= 0;
  // Accounts added since the save was made start at nothing, for every company and in every past close.
  const open = (l: Ledger): void => { l.freight ??= 0; l.land ??= 0; l.rent ??= 0; };
  for (const c of [s, ...(s.rivals ?? [])]) { open(c.ledger); for (const h of c.history) open(h.ledger); }
  // Saves from before the city map: redraw the cities.
  if (s.cities && s.cities.some((c) => c.x === undefined)) { s.cities = undefined; s.econ = undefined; }
  economyOf(s);
  // Saves from before computer-run companies get them now.
  if (!s.rivals) seedRivals(s);
  linkRealm(s);
  return s;
}
