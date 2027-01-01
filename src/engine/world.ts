/**
 * Opening a world, and letting people into it. Both put every founder behind the same start: an empty company, the starting money in
 * their own pocket and the founding deposit out of it.
 */
import { K } from '../data/constants.ts';
import { cityHash } from './districts.ts';
import { addCompany, companiesOf, humanNameRefusal } from './realm.ts';
import type { World } from './realm.ts';
import { blankCompany, newGame, startFounder } from './state.ts';
import type { GameState } from './state.ts';
import { linkRealm } from './tick.ts';

/**
 * STARTING SETTINGS: the one place for what a real player's company starts with beyond the engine's own defaults. Every company of a
 * person in a shared world goes through here, the first one (`newWorld`), every joiner (`joinWorld`), and on the server whoever begins again after a complete wipe.
 * When the credit rule is in, this is where `c.autoCredit = K.autoCreditStart` belongs.
 */
export function startingSettings(c: GameState): GameState { return c; }

/** A new shared world with its first player in it. */
export function newWorld(seed: number): GameState { return startingSettings(newGame(seed)); }

export interface Joined { companyId: string; founderId: string }
/**
 * Lets a person into a running world, between two weeks: a new company under this name and a new founder behind it. Returns their ids,
 * or a sentence on why the name cannot be had. The world's people do not change now: they follow the company's size (`populationStep`).
 * Ids, and with them the company's own dice, go by the order in which people join.
 */
export function joinWorld(w: World, { name }: { name: string }): Joined | string {
  if (typeof name !== 'string') return 'Enter a name';
  const called = name.normalize('NFC').trim(), refused = humanNameRefusal(w, called);
  if (refused) return refused;
  const host = companiesOf(w)[0], c = blankCompany(host, called);
  // Nobody else's dice, and nothing to be read off a public id: the state of the first company's is known to no player.
  c.rng = Math.floor(cityHash(host.cities![0], `${host.rng}:${c.id}`) * 2 ** 32) >>> 0 || 1;
  c.personal.cash = K.startingPersonalCash;
  startFounder(c, { founder: c.founder });
  addCompany(w, startingSettings(c));
  linkRealm(host);
  return { companyId: c.id, founderId: c.founder!.id };
}
