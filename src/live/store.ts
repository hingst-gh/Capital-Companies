/**
 * What the app knows of the game, kept up to date. It asks for the clock every so often; the view and the orders follow when a new week is
 * published or the player has sent something. No React here: the screens read `get()` and are told of changes through `subscribe`.
 */
import { LiveError } from './client.ts';
import type { Client } from './client.ts';
import { clockOffset, pollDelay } from './clock.ts';
import { joiningOf, joinPoll, waitingIn } from './door/join.ts';
import type { Joining } from './door/join.ts';
import { rejoinAnswer } from './frozen.ts';
import type { Rejoining } from './frozen.ts';
import type { Account, Args, Catalog, Clock, Me, Order, Refused, Sent } from './types.ts';

/** `starting`: nothing heard yet. `notReady`: the world has no first week yet. `joining`: the company is founded once the week is published. */
export type Phase = 'starting' | 'signedOut' | 'noCompany' | 'joining' | 'notReady' | 'playing';
export interface LiveState {
  phase: Phase;
  /** The company that is waited for, while `joining`. */
  joining: Joining | null;
  clock: Clock | null;
  /** The server's clock less this device's. */
  offset: number;
  view: Me['view'] | null;
  refused: Refused[];
  orders: Order[];
  /** The view and the orders are of the same moment. False from when something was sent until the view that knows of it has come. */
  fresh: boolean;
  /** The names and public rules. Null until they come: the screens then show ids. */
  catalog: Catalog | null;
  account: Account | null;
  /** Something that will be tried again by itself at `retryAt`, by this device's clock. With `wait` it must not be tried earlier. */
  trouble: { text: string; retryAt: number; wait: boolean } | null;
  /** Shown on the sign-in screen. */
  said: string;
}
const EMPTY: LiveState = { phase: 'starting', joining: null, clock: null, offset: 0, view: null, refused: [], orders: [], fresh: false, catalog: null, account: null, trouble: null, said: '' };

export interface Surroundings { now(): number; /** Calls back later, and gives a function that calls it off. */ later(work: () => void, ms: number): () => void; /** Nobody is looking at the page. */ hidden(): boolean }
const BROWSER: Surroundings = { now: () => Date.now(), later: (work, ms) => { const t = setTimeout(work, ms); return () => clearTimeout(t); }, hidden: () => document.hidden };

export interface Store {
  get(): LiveState;
  subscribe(told: () => void): () => void;
  /** Starts over as whoever the client now is. `unknown` is what to say on the sign-in screen if the server does not know them. */
  start(unknown?: string): void;
  /** Asks the server now, unless it said to wait. Also for when the page is looked at again. */
  poke(): void;
  /** `id`: see `Client.send`. */
  send(name: string, args?: Args, id?: string): Promise<Sent>;
  cancel(id: number): Promise<void>;
  /** Founds a company. Afterwards, also after a refusal, the server is asked how things stand. */
  join(name: string): Promise<void>;
  /** Ends a freeze: the company goes on once the week is published. Gives when that is, as far as the server can say. */
  rejoin(): Promise<Rejoining>;
  loadAccount(): Promise<void>;
  signOut(everywhere?: boolean): Promise<void>;
  /** Stops for good. */
  stop(): void;
}

export function createStore(client: Client, { now, later, hidden }: Surroundings = BROWSER): Store {
  let state = EMPTY, busy = false, again = false, stale = true, failures = 0, notBefore = 0, joinSince = 0, stranger = '', callOff = (): void => {};
  /** Goes up whenever somebody else may be signed in: answers to earlier questions are then thrown away. */
  let run = 0;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<LiveState>): void => { state = { ...state, ...patch }; for (const told of listeners) told(); };
  const schedule = (ms: number): void => { callOff(); callOff = later(() => { if (!hidden()) poke(); }, ms); };
  const end = (said: string): void => { run++; callOff(); busy = again = false; stale = true; failures = 0; notBefore = 0; set({ ...EMPTY, phase: 'signedOut', said }); };

  /** Deals with what went wrong in a round. */
  function failed(e: unknown): void {
    if (!(e instanceof LiveError)) throw e;
    if (e.code === 'not_signed_in') return end(state.view || state.phase === 'noCompany' || state.phase === 'joining' ? 'You have been signed out. Sign in again.' : stranger);
    if (e.code === 'no_company') { failures = 0; return set({ phase: 'noCompany', joining: null, view: null, orders: [], refused: [], trouble: null }); }
    const wait = e.code === 'too_many_requests', ms = wait ? e.retryAfter! * 1000 : e.code === 'world_not_ready' ? 20_000 : Math.min(60_000, 1000 * 2 ** ++failures), retryAt = now() + ms;
    if (wait) notBefore = retryAt;
    if (e.code === 'world_not_ready' && !state.view) set({ phase: 'notReady', trouble: null });
    else set({ trouble: { text: e.message, retryAt, wait } });
    schedule(ms);
  }
  const waitFor = (joining: Joining): void => { if (state.phase !== 'joining') joinSince = now(); set({ phase: 'joining', joining, trouble: null }); };
  /** While a company is waited for, `/orders` refuses, which says no more than `/me` does. */
  const orders = (): Promise<Order[]> => client.orders().catch((e: unknown) => { if (e instanceof LiveError && e.code === 'no_company') return []; throw e; });
  /** Asked for once. The game goes on without it, and the next round asks again. */
  const catalog = async (): Promise<Catalog | null> => state.catalog ?? client.catalog().catch(() => null);
  async function round(): Promise<void> {
    const mine = run;
    busy = true;
    try {
      const askedAt = now(), clock = await client.clock(), heardAt = now();
      if (mine !== run) return;
      if (clock.week !== state.clock?.week) stale = true;
      set({ clock, offset: clockOffset(clock.serverTime, askedAt, heardAt) });
      if (stale || !state.view) {
        stale = false;
        try {
          const [me, sent, names] = await Promise.all([client.me(state.view !== null), orders(), catalog()]), joining = me === 'unchanged' ? null : joiningOf(me);
          if (mine !== run) return;
          if (joining) { failures = 0; stale = true; waitFor(joining); return schedule(joinPoll(now() - joinSince)); }
          // Something was sent while this was on its way, so it may be from before that. The next round, already asked for, brings it all.
          if (stale && state.view) set({ catalog: names, ...(me === 'unchanged' ? {} : { view: me.view, refused: me.refused }) });
          else set({ phase: 'playing', joining: null, orders: sent, fresh: !stale, catalog: names, ...(me === 'unchanged' ? {} : me) });
        } catch (e) { stale = true; throw e; }
      } else if (!state.catalog) {
        const names = await catalog();
        if (mine !== run) return;
        set({ catalog: names });
      }
      failures = 0;
      if (state.trouble) set({ trouble: null });
      schedule(pollDelay(clock, now() + state.offset));
    } catch (e) { if (mine === run) failed(e); } finally {
      if (mine === run) { busy = false; if (again) { again = false; poke(); } }
    }
  }
  function poke(): void {
    if (state.phase === 'signedOut') return;
    if (busy) { again = true; return; }
    callOff();
    if (now() < notBefore) return schedule(notBefore - now());
    void round();
  }
  /** After something was sent, whatever came of it: the answer may have got lost on its way. */
  const changed = async <T>(work: Promise<T>, orderOf: (answer: T) => Order): Promise<T> => {
    const mine = run;
    try {
      const answer = await work, order = orderOf(answer);
      if (mine === run) set({ orders: [...state.orders.filter((o) => o.id !== order.id), order].sort((a, b) => a.id - b.id), fresh: false });
      return answer;
    } catch (e) {
      if (mine === run && e instanceof LiveError && e.code === 'not_signed_in') end('You have been signed out. Sign in again.');
      throw e;
    } finally { if (mine === run) { stale = true; poke(); } }
  };

  const post = async (path: string, body?: unknown): Promise<unknown> => { const mine = run; try { return await client.request('POST', path, body); } finally { if (mine === run) { stale = true; poke(); } } };

  return {
    get: () => state,
    subscribe: (told) => { listeners.add(told); return () => { listeners.delete(told); }; },
    start(unknown = '') { stranger = unknown; run++; callOff(); busy = again = false; stale = true; failures = 0; notBefore = 0; set({ ...EMPTY }); poke(); },
    poke,
    send: (name, args, id) => changed(client.send(name, args, id), (sent) => sent.order),
    cancel: async (id) => { await changed(client.cancel(id), (order) => order); },
    async join(name) { const mine = run, joining = waitingIn(await post('/join', { name })); if (joining && mine === run && state.phase === 'noCompany') waitFor(joining); },
    async rejoin() { return rejoinAnswer(await post('/rejoin')); },
    async loadAccount() { const mine = run, account = await client.account(); if (mine === run) set({ account }); },
    async signOut(everywhere) { await client.signOut(everywhere); end(''); },
    stop() { run++; callOff(); listeners.clear(); },
  };
}
