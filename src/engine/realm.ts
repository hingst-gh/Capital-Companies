/**
 * The world and the companies in it. Code asks here who is in the world instead of reading the state's shape, so that the shape can
 * change later. Today the world is still the player's own state, with all other companies in its `rivals`: a person's has no `ai`.
 */
import { companyNameOf, companyNameRefusal } from './state.ts';
import type { GameState } from './state.ts';

/** What every company in the world shares. The companies themselves are reached through the functions below. */
export type World = Pick<GameState,
  | 'schema' | 'nextCompanyId' | 'nextFounderId' | 'nextLandOfferId' | 'gone' | 'tick' | 'cities' | 'econ' | 'gov' | 'market' | 'capital' | 'haul'
  | 'shelf' | 'adLift' | 'wanted' | 'offered' | 'realmNeeds' | 'realmMakers' | 'realmSites' | 'researched' | 'researchLots' | 'nextResearchLotId' | 'firstSale' | 'orphaned'
  | 'trades' | 'deals' | 'owners' | 'ground' | 'listed' | 'nextListedId' | 'usualIdle' | 'otherJobs' | 'basketGap' | 'popBase' | 'popExtra' | 'standIns' | 'monthTraded'>;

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
  if (!host && c.ai) throw new Error(`${c.name} is not linked to its world`);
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

/** Every company that runs this week: all but those frozen while their player is away (`freeze.ts`). */
export const runningOf = (w: World): GameState[] => companiesOf(w).filter((c) => !c.frozen);

/** Puts a new company in the world, after all that are there. */
export function addCompany(w: World, c: GameState): void {
  ((w as GameState).rivals ??= []).push(c);
  linkCompany(c, w);
}
/** Takes a computer-run company that no longer exists out of the world. */
export function removeCompany(w: World, c: GameState): void {
  rememberGone(w, c);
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

/**
 * Ids: `c1`, `c2`, ... for companies, `f1`, `f2`, ... for founders and `o1`, `o2`, ... for offers of land, handed out by the world and never
 * used twice. Nothing may read anything into them. The letter in front also keeps records filed by id in the order they were made:
 * JavaScript would sort plain numbers.
 */
function takeId(w: World, counter: 'nextCompanyId' | 'nextFounderId' | 'nextLandOfferId', letter: string): string {
  const n = w[counter];
  if (n === undefined) throw new Error('This world has no ids to give yet');
  w[counter] = n + 1;
  return letter + n;
}
export const takeCompanyId = (w: World): string => takeId(w, 'nextCompanyId', 'c');
export const takeFounderId = (w: World): string => takeId(w, 'nextFounderId', 'f');
export const takeLandOfferId = (w: World): string => takeId(w, 'nextLandOfferId', 'o');
/** Throws unless every company, founder and offer of land has an id this world gave out, and nobody else's. */
export function assertIds(w: World): void {
  const check = (ids: unknown[], letter: string, next: number | undefined): void => {
    for (const id of ids) if (typeof id !== 'string' || !new RegExp(`^${letter}[1-9]\\d*$`).test(id) || !(Number(id.slice(1)) < next!)) throw new Error(`${id} is not an id of this world`);
    if (new Set(ids).size !== ids.length) throw new Error('Two have the same id');
  };
  check([...companiesOf(w).map((c) => c.id), ...Object.keys(w.gone ?? {})], 'c', w.nextCompanyId);
  check(humansOf(w).map((c) => c.founder?.id), 'f', w.nextFounderId);
  check(companiesOf(w).flatMap((c) => (c.plots ?? []).filter((p) => p.ask !== undefined).map((p) => p.offerId)), 'o', w.nextLandOfferId);
}

/** The company with this id. */
export const companyById = (w: World, id: string): GameState | undefined => companiesOf(w).find((c) => c.id === id);
/** A company's name as a person reads it. Two companies may have the same one. */
export const nameOf = (c: GameState): string => companyNameOf(c);
/** A name as the database compares it (`lower(name)`), or stricter: capitals make no difference, in any script. */
const sameName = (name: string): string => name.normalize('NFC').toLowerCase().toUpperCase().toLowerCase().replaceAll('\u0307', '');
/**
 * Why a person's company in this world cannot be called this, or null. `c` is the company that asks, if it is already there. No two
 * people's companies may have one name; those of computer-run companies are free to take, as theirs may come later. Whatever lets a person
 * into a world or names their company has to ask here first.
 */
export function humanNameRefusal(w: World, name: string, c?: GameState): string | null {
  return companyNameRefusal(name) ?? (humansOf(w).some((x) => x !== c && sameName(nameOf(x)) === sameName(name)) ? 'Another company already has this name' : null);
}
/** The name, or if another person's company has it the name with the first number that makes it free. */
export function freeName(w: World, name: string, c?: GameState): string {
  for (let n = 1; ; n++) { const next = n === 1 ? name : `${name} ${n}`; if (humanNameRefusal(w, next, c) === null) return next; }
}
/** The name that goes with an id, also of a company that no longer exists. */
export const nameOfId = (w: World, id: string): string => { const c = companyById(w, id); return c ? nameOf(c) : w.gone?.[id] ?? 'A former company'; };
/** Keeps the name of a company that ends: old bonds, takeovers and resets still name it by its id. */
export function rememberGone(w: World, c: GameState): void { (w.gone ??= {})[c.id] = nameOf(c); }
/** Makes a company a new one in the books: after a failure of a computer-run one, or a wipe of an account. The old id stays with what ended. */
export function renewId(w: World, c: GameState): void {
  rememberGone(w, c);
  c.id = takeCompanyId(w);
}

/** A separate copy of the whole world, its companies linked to it. Gives back the copy of the company that was passed in. */
export function cloneWorld(c: GameState): GameState {
  const host = hostOf(c), copy = structuredClone(host);
  linkWorld(copy);
  return c === host ? copy : copy.rivals![host.rivals!.indexOf(c)];
}
/** A copy of plain data, several times faster than `structuredClone` for small pieces. For parts of a state that no other part of it points to. */
export function copyOf<T>(x: T): T {
  if (typeof x !== 'object' || x === null) return x;
  if (Array.isArray(x)) return x.map(copyOf) as T;
  const copy: Record<string, unknown> = {};
  for (const k in x) copy[k] = copyOf(x[k]);
  return copy as T;
}
/** A copy of the book of shares and bonds. The prices of past weeks are most of it and never change, so they are shared; each copy has a list of its own. */
export function copyCapital(b: GameState['capital']): GameState['capital'] {
  if (!b) return b;
  const copy = copyOf({ ...b, listings: b.listings.map((x) => ({ ...x, history: [] as typeof x.history })) });
  copy.listings.forEach((x, i) => { x.history = [...b.listings[i].history]; });
  return copy;
}
/**
 * The same, in less than half the time, for trying something out or reading: the server does it several times for a request. The figures in the
 * books of closed months are most of an old world, and the game never changes them, so the copy has a list and entries of its own and shares
 * the figures. Whoever writes to them by hand needs `cloneWorld`.
 */
export function trialWorld(c: GameState): GameState { return trying && mine.get(hostOf(c)) === c ? lightWorld(c) : fullTrial(c); }
function fullTrial(c: GameState): GameState {
  const host = hostOf(c), all = [host, ...(host.rivals ?? [])], capital = copyCapital(host.capital);
  const shares = (x: GameState): boolean => !!capital && x.capital === host.capital, bare = (x: GameState): GameState => ({ ...x, history: [], ...(shares(x) ? { capital: undefined } : {}) });
  const copy = structuredClone(host.rivals ? { ...bare(host), rivals: host.rivals.map(bare) } : bare(host));
  [copy, ...(copy.rivals ?? [])].forEach((x, i) => { x.history = all[i].history.map((h) => ({ ...h })); if (shares(all[i])) x.capital = capital; });
  linkWorld(copy);
  return c === host ? copy : copy.rivals![host.rivals!.indexOf(c)];
}

// A table rather than a list, so the compiler complains when a field joins or leaves `World`.
const SHARED: Record<keyof World, true> = {
  schema: true, nextCompanyId: true, nextFounderId: true, nextLandOfferId: true, gone: true, tick: true, cities: true, econ: true, gov: true, market: true, capital: true, haul: true, shelf: true, adLift: true,
  wanted: true, offered: true, realmNeeds: true, realmMakers: true, realmSites: true, researched: true, researchLots: true, nextResearchLotId: true, firstSale: true, orphaned: true, otherJobs: true,
  basketGap: true, popBase: true, popExtra: true, standIns: true, owners: true, ground: true, listed: true, nextListedId: true, usualIdle: true, monthTraded: true,
  trades: true, deals: true, // for the compiler: `packState` leaves the week's trades and deals out
};
/** Whether a field of the state is the world's and not the company's. */
export const isShared = (k: string): boolean => Object.hasOwn(SHARED, k);

/** Freezes a value and all it holds. What is frozen already is taken to be so all the way down. */
export function freezeAll<T>(x: T): T {
  if (typeof x === 'object' && x !== null && !Object.isFrozen(x)) { Object.freeze(x); for (const v of Object.values(x)) freezeAll(v); }
  return x;
}
const sealed = new WeakSet<World>();
/** For a light copy, the company that is its own. A light copy of that is as safe as the first, while there is somebody to catch the throw. */
const mine = new WeakMap<World, GameState>();
let trying = false;
/** From here on any write to this world throws. Only then may copies share parts of it (`tryOn`). */
export function sealWorld(c: GameState): void {
  const host = hostOf(c);
  for (const x of [...(host.rivals ?? []), host]) freezeAll(x);
  sealed.add(host);
}
/** A new object over the parts of a company in a sealed world or a light copy of it. What a light copy has put in place of a frozen part is not frozen, so it is copied. */
export function overParts(c: GameState): GameState {
  const n = { ...c } as unknown as Record<string, unknown>;
  for (const k in n) if (!Object.isFrozen(n[k]) && !isShared(k) && k !== 'rivals') n[k] = copyOf(n[k]);
  return n as unknown as GameState;
}
/** Whether nothing can change this company's world any more. */
export const isSealed = (c: GameState): boolean => sealed.has(hostOf(c));
/**
 * A copy of a sealed world with one company of its own. All other companies are new objects over the same frozen parts, so setting a whole field
 * of one works, and a write any deeper throws.
 */
function lightWorld(c: GameState): GameState {
  const host = hostOf(c), world: Record<string, unknown> = {}, from = host as unknown as Record<string, unknown>;
  // Plain values need no copy.
  const parts = Object.keys(from).filter((k) => isShared(k) && typeof from[k] === 'object' && from[k] !== null);
  for (const k of parts) world[k] = k === 'capital' ? copyCapital(host.capital) : copyOf(from[k]);
  const copy = (x: GameState): GameState => {
    const n = (x === c || !sealed.has(host) ? overParts(x) : { ...x }) as unknown as Record<string, unknown>;
    if (x === c) for (const k in n) if (k !== 'rivals' && !isShared(k)) n[k] = k === 'history' ? x.history.map((h) => ({ ...h })) : copyOf(n[k]);
    // Every company has the world's parts as its own fields too, and they are the same objects.
    for (const k of parts) if (n[k] === from[k]) n[k] = world[k];
    return n as unknown as GameState;
  };
  const all = copy(host);
  if (host.rivals) all.rivals = host.rivals.map(copy);
  linkWorld(all);
  const own = c === host ? all : all.rivals![host.rivals!.indexOf(c)];
  mine.set(all, own);
  return own;
}
/** How often `tryOn` needed a full copy, for tests and measuring. */
export const tried = { light: 0, full: 0 };
/**
 * Does something on a copy of the world and gives back what comes of it. `work` may do as it likes with the copy and must change nothing else, as it can be done
 * twice: first on a `light` copy that has only this company to itself, where a write to another one throws because the world is sealed, and then on a full one. It
 * must let everything thrown on a light copy pass.
 */
export function tryOn<T>(c: GameState, work: (copy: GameState, light: boolean) => T): T {
  const was = trying;
  try {
    if (sealed.has(hostOf(c)) || (was && mine.get(hostOf(c)) === c)) {
      trying = true;
      try { const done = work(lightWorld(c), true); tried.light++; return done; } catch { tried.full++; }
    }
    trying = false;
    return work(fullTrial(c), false);
  } finally { trying = was; }
}
