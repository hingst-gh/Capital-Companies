/**
 * The world and the companies in it. Code asks here who is in the world instead of reading the state's shape, so that the shape can
 * change later. Today the world is still the player's own state, with the computer-run companies in its `rivals`.
 */
import { keyOf } from './credit.ts';
import { companyNameOf } from './state.ts';
import type { GameState } from './state.ts';

/** What every company in the world shares. The companies themselves are reached through the functions below. */
export type World = Pick<GameState,
  | 'schema' | 'tick' | 'cities' | 'econ' | 'gov' | 'market' | 'capital' | 'haul'
  | 'shelf' | 'adLift' | 'wanted' | 'offered' | 'realmNeeds' | 'realmMakers' | 'realmSites' | 'firstSale' | 'orphaned'
  | 'trades' | 'owners' | 'ground' | 'listed' | 'nextListedId' | 'usualIdle' | 'otherJobs' | 'basketGap' | 'popBase' | 'popExtra' | 'standIns'>;

/** Where a company keeps the way to its world. Not enumerable: saves and comparisons never see it, and every plain copy (`structuredClone`, a spread) loses it. */
const LINK = Symbol('world');
type Linked = GameState & { [LINK]?: GameState };

/** Ties a company to the world it lives in. */
export function linkCompany(c: GameState, world: World): void {
  Object.defineProperty(c, LINK, { value: hostOf(world as GameState), enumerable: false, writable: true, configurable: true });
}
/** Ties every company in a world to it. `linkRealm` and `cloneWorld` do it; anything else that copies or loads a world by hand has to. */
export function linkWorld(w: World): void { for (const c of (w as GameState).rivals ?? []) linkCompany(c, w); }

function hostOf(c: GameState): GameState {
  const host = (c as Linked)[LINK];
  // The player's own state needs no link: it is the world. That also makes a copy of it a world of its own.
  if (!host && c.ai) throw new Error(`${c.ai.name} is not linked to its world`);
  return host ?? c;
}
/** The world a company lives in, whichever company it is. */
export const worldOf = (c: GameState): World => hostOf(c);

/** The companies people run. */
export function humansOf(w: World): GameState[] {
  const host = w as GameState;
  return [host, ...(host.rivals ?? []).filter((c) => !c.ai)];
}
/** The companies the computer runs. */
export function computersOf(w: World): GameState[] { return ((w as GameState).rivals ?? []).filter((c) => c.ai); }
/** Whether the computer runs any company here, without making a list. */
export const hasComputers = (w: World): boolean => !!(w as GameState).rivals?.some((c) => c.ai);
/** Every company, always in the same order: those people run, then the computer-run ones, each in the order they joined. Pass the world (`worldOf`), not one of its companies. */
export function companiesOf(w: World): GameState[] { return [...humansOf(w), ...computersOf(w)]; }

/** Takes a computer-run company that no longer exists out of the world. */
export function removeCompany(w: World, c: GameState): void {
  const host = w as GameState;
  host.rivals = host.rivals!.filter((x) => x !== c);
}

/**
 * Gives a spread of a world's state its own copies of some of the companies in it: `copy` returns a new one, or the same one to go on
 * sharing it with the original. The copies live in `w`; the companies it shares keep the world they had.
 */
export function replaceCompanies(w: World, copy: (c: GameState) => GameState): void {
  const host = w as GameState;
  host.rivals = host.rivals?.map((c) => { const n = copy(c); if (n !== c) linkCompany(n, w); return n; });
}

/** The company with this key in the capital and freight books. */
export const companyByKey = (w: World, key: string): GameState | undefined => companiesOf(w).find((c) => keyOf(c) === key);
/** A company's name as a person reads it. */
export const nameOf = (c: GameState): string => c.ai?.name ?? companyNameOf(c);

/** A separate copy of the whole world, its companies linked to it. Gives back the copy of the company that was passed in. */
export function cloneWorld(c: GameState): GameState {
  const host = hostOf(c), copy = structuredClone(host);
  linkWorld(copy);
  return c === host ? copy : copy.rivals![host.rivals!.indexOf(c)];
}
