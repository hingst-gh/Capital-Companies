/**
 * Plain settings: a single value on something the company owns, changed without a confirmation window. Each is described once in `SETTINGS`, and
 * `createSettings` does the rest for all of them: it knows the value in force and the one that waits, puts quick taps together into one order,
 * lets a new order take the place of the one that waits, takes that one back when the player returns to the value in force, and keeps what the
 * server said. No React here.
 */
import { rules } from './catalog.ts';
import { sayError, sentence } from './client.ts';
import { stageOf } from './clock.ts';
import { freezeBlock, freezeMode, inTime, resumeTime } from './frozen.ts';
import type { Rules } from './catalog.ts';
import type { LiveState, Store } from './store.ts';
import type { Args, Order, PlayerView, Sent } from './types.ts';

export type Value = string | number | boolean | null | { readonly [k: string]: string | number | boolean | null };
/** What tells one setting from another. */
export interface Kind {
  readonly order: string;
  /** What it is a setting of, as the order says it. */
  readonly of: Args;
  /** The arguments that say what is set. The server lets an order replace the one that waits with the same `of` and the same of these. */
  readonly fields: readonly string[];
}
/** One setting: the order that sets it, and where its value is found. `undefined` is a value that nobody here knows, null one that is set to "none". */
export interface Setting<T extends Value = Value> extends Kind {
  readonly to: (value: T) => Args;
  /** What an order that was sent sets. */
  readonly from: (args: Args) => T | undefined;
  /** What the view says: the value in force. A server from before `me.waiting` gives the view with the waiting orders carried out, and then this is the waiting value when one waits. */
  readonly view: (v: PlayerView) => T | undefined;
  /** What is in force, for the few settings where `view` is the price that waits to be published. */
  readonly now?: (v: PlayerView) => T | undefined;
  /** What the server means by null, where that is no value of its own here: off, or back to what it is for everybody. */
  readonly off?: () => T | undefined;
  /** Which limits of the catalog hold for it. */
  readonly range?: Range;
}
type Limits = Rules['settings'];
export type Range = keyof Limits;
/** The limits of a setting. A server from before they were in the catalog gives none: then nothing goes below nothing, and the server holds the rest. */
export function limitsOf(range: Range | undefined): { least?: number; most?: number } {
  const all = (rules() as { settings?: Limits } | null)?.settings;
  if (!range) return {};
  return all?.[range] ?? { least: range === 'askOffset' || range === 'shelfMarkup' || range === 'directMarkup' ? undefined : range === 'inputWeeks' || range === 'unitPrice' || range === 'machinePrice' ? 1 : 0 };
}

// --- every plain setting --------------------------------------------------------------------
type Site = PlayerView['me']['facilities'][number];
type Policy = PlayerView['me']['products'][string]['settings'];
export type Stance = Site['stance'];
export type StockTarget = { min: number; max: number };
export type Peaker = { on: boolean; minPrice: number | null };
/** The shelf price follows other stores when both are null. */
export type Shelf = { markup: number | null; price: number | null };

const known = <T>(x: T | null | undefined): T | undefined => x ?? undefined;
/** A limit that is taken off with null. The server takes zero for that too. */
const limit = (x: unknown): number | null | undefined => (x === undefined ? undefined : typeof x === 'number' && x > 0 ? x : null);
/** A setting whose order has one argument that says what is set. */
const plain = <T extends Value>(order: string, of: Args, field: string, view: Setting<T>['view'], more: Partial<Setting<T>> = {}): Setting<T> =>
  ({ order, of, fields: [field], to: (value) => ({ [field]: value }), from: (args) => args[field] as T | undefined, view, ...more });
const site = (id: number) => <T extends Value>(order: string, field: string, of: (f: Site) => T | undefined, more?: Partial<Setting<T>>): Setting<T> =>
  plain(order, { id }, field, (v) => { const f = v.me.facilities.find((x) => x.id === id); return f && of(f); }, more);
const policy = (v: PlayerView, id: string): Policy | undefined => v.me.products[id]?.settings;
const inputOf = (v: PlayerView, recipe: string, input: string) => v.me.buying.find((b) => b.building === recipe)?.inputs.find((i) => i.product === input);
const shelf = (markup: number | null | undefined, price: number | null | undefined): Shelf => (price != null ? { markup: null, price } : { markup: markup ?? null, price: null });
/** The prices that wait to be published, as the settings themselves had them before `me.waiting`. */
interface Pending { pendingAskOffset?: number | null; pendingAskPrice?: number | null; pendingCityOffset?: Record<number, number | null>; pendingRetail?: { shelfMarkup?: number | null; shelfPrice?: number | null; direct?: boolean; directMarkup?: number | null } | null }
/** Those of a server without `me.waiting`. From any other they are not read: what waits stands in `me.waiting`, so the fields may go. */
const pending = (v: PlayerView, id: string): Pending => (served(v) ? {} : (policy(v, id) as Pending | undefined) ?? {});
/** The value that waits to be published, or else the one that is. */
const next = <T>(waits: T | undefined, set: T): T => (waits !== undefined ? waits : set);

export const SETTINGS = {
  // A building
  paused: (id: number) => site(id)('configure', 'paused', (f) => f.paused),
  staff: (id: number) => site(id)('configure', 'staffPct', (f) => known(f.staffPct)),
  stance: (id: number) => site(id)<Stance>('configure', 'stance', (f) => f.stance),
  upkeep: (id: number) => site(id)('configure', 'maintFloor', (f) => f.maintFloor),
  optional: (id: number) => site(id)('configure', 'useOptional', (f) => f.useOptional),
  software: (id: number) => site(id)('setSaas', 'pct', (f) => f.saasPct ?? 0, { off: () => 0 }),
  soil: (id: number) => site(id)('setSoilCare', 'floor', (f) => f.soilFloor ?? 0, { off: () => 0 }),
  soilSpend: (id: number) => site(id)<number | null>('setSoilCare', 'cap', (f) => f.chemCap ?? null, { range: 'soilSpend' }),
  winterRest: (id: number) => site(id)('setSoilCare', 'winterFallow', (f) => f.winterFallow ?? false, { off: () => false }),
  searchByItself: (id: number) => site(id)('prospect', 'auto', (f) => f.autoProspect ?? false, { off: () => false }),
  // Both at once, as an order for the price has to say that the reserve is on.
  peaker: (id: number): Setting<Peaker> => ({
    ...site(id)<Peaker>('setPeaker', 'on', (f) => ({ on: f.peaker?.on ?? false, minPrice: f.peaker?.minPrice ?? null })), fields: ['on', 'minPrice'], range: 'unitPrice',
    to: ({ on, minPrice }) => ({ on, ...(minPrice === null ? {} : { minPrice }) }), from: (a) => ({ on: a.on === true, minPrice: limit(a.minPrice) ?? null }),
  }),
  // Its machines
  machines: (id: number) => site(id)('setMachineWant', 'want', (f) => f.machineWant ?? (f.machines?.count == null ? undefined : Math.round(f.machines.count))),
  machineQuality: (id: number) => site(id)<number | null>('setMachineLimits', 'minQ', (f) => f.machineMinQ ?? null, { from: (a) => limit(a.minQ), range: 'quality' }),
  machinePrice: (id: number) => site(id)<number | null>('setMachineLimits', 'maxPrice', (f) => f.machineMaxPrice ?? null, { from: (a) => limit(a.maxPrice), range: 'machinePrice' }),
  replaceBelow: (id: number) => site(id)('setReplaceBelow', 'q', (f) => known(f.machines?.replaceBelow), { from: (a) => known(a.q as number | null), range: 'replaceBelow', off: () => rules()?.settings?.replaceBelow.start }),
  // What we buy
  parWeeks: (recipe: string) => plain<number>('setParWeeks', { recipe }, 'weeks', (v) => v.me.buying.find((b) => b.building === recipe)?.parWeeks, { range: 'inputWeeks' }),
  maxPrice: (recipe: string, input: string) => plain<number | null>('setBuyLimit', { recipe, input }, 'maxPrice', (v) => { const i = inputOf(v, recipe, input); return i && (i.maxPrice ?? null); }, { range: 'unitPrice' }),
  minQuality: (recipe: string, input: string) => plain<number | null>('setBuyLimit', { recipe, input }, 'minQ', (v) => { const i = inputOf(v, recipe, input); return i && (i.minQ ?? null); }, { from: (a) => limit(a.minQ), range: 'quality' }),
  // What stores and services hold. Both numbers of a target are one order.
  stockTarget: (user: string, good: string): Setting<StockTarget> => ({
    order: 'setStockTarget', of: { user, good }, fields: ['min', 'max'], to: (x) => ({ ...x }), from: (a) => (typeof a.min === 'number' && typeof a.max === 'number' ? { min: a.min, max: a.max } : undefined),
    view: (v) => { const t = v.me.stock.rows.find((r) => r.user === user && r.good === good)?.target; return t && { min: t.min, max: t.max }; },
  }),
  stockAuto: () => plain<boolean>('setStockAuto', {}, 'on', (v) => v.me.stock.auto),
  // What we sell
  ask: (product: string) => plain<number>('setAskOffset', { product }, 'offset', (v) => { const p = policy(v, product); return p && (pending(v, product).pendingAskOffset ?? p.askOffset); }, { now: (v) => policy(v, product)?.askOffset, range: 'askOffset' }),
  askFixed: (product: string) => plain<number | null>('setAskPrice', { product }, 'price', (v) => { const p = policy(v, product); return p && (next(pending(v, product).pendingAskPrice, p.askPrice) ?? null); }, { now: (v) => { const p = policy(v, product); return p && (p.askPrice ?? null); }, range: 'unitPrice' }),
  askInCity: (product: string, city: number) => plain<number | null>('setCityAskOffset', { product, city }, 'offset', (v) => { const p = policy(v, product); return p && (next(pending(v, product).pendingCityOffset?.[city], p.cityOffset[city]) ?? null); }, { now: (v) => { const p = policy(v, product); return p && (p.cityOffset[city] ?? null); }, range: 'askOffset' }),
  stockWeeks: (product: string) => plain<number>('setStockWeeks', { product }, 'weeks', (v) => { const p = policy(v, product); return p && (p.stockWeeks ?? rules()?.selling.stockWeeks); }, { range: 'stockWeeks', off: () => rules()?.selling.stockWeeks }),
  // Both at once: a fixed price hides a markup, and following the market means neither.
  shelf: (good: string): Setting<Shelf> => ({
    order: 'setShelf', of: { good }, fields: ['markup', 'price'], to: (x) => ({ ...x }), from: (a) => shelf(a.markup as number | null | undefined, a.price as number | null | undefined),
    view: (v) => { const p = policy(v, good), w = pending(v, good).pendingRetail; return p && shelf(next(w?.shelfMarkup, p.shelfMarkup), next(w?.shelfPrice, p.shelfPrice)); },
    now: (v) => { const p = policy(v, good); return p && shelf(p.shelfMarkup, p.shelfPrice); },
  }),
  direct: (good: string) => plain<boolean>('setDirect', { good }, 'on', (v) => { const p = policy(v, good); return p && (pending(v, good).pendingRetail?.direct ?? p.direct ?? true); }, { now: (v) => { const p = policy(v, good); return p && (p.direct ?? true); }, off: () => true }),
  directMarkup: (good: string) => plain<number>('setDirect', { good }, 'markup', (v) => { const p = policy(v, good); return p && (pending(v, good).pendingRetail?.directMarkup ?? p.directMarkup ?? rules()?.selling.directMarkup); }, { now: (v) => { const p = policy(v, good); return p && (p.directMarkup ?? rules()?.selling.directMarkup); }, range: 'directMarkup', off: () => rules()?.selling.directMarkup }),
  marketing: (good: string) => plain<number>('setMarketing', { good }, 'weeklyCents', (v) => { const p = policy(v, good); return p && (p.adBudget ?? 0); }, { range: 'marketing', off: () => 0 }),
  // Whether others can buy what we make, and whether we buy from the import desk
  sell: (product: string) => plain<boolean>('setSell', { product }, 'sell', (v) => policy(v, product)?.sell),
  allowImport: (product: string) => plain<boolean>('setAllowImport', { product }, 'allow', (v) => policy(v, product)?.allowImport),
  // The company's money
  autoCredit: () => plain<number | null>('setAutoCredit', {}, 'cents', (v) => v.me.funding.autoCredit.allowed),
};

// --- values ---------------------------------------------------------------------------------
const tidy = (x: unknown): unknown => (typeof x === 'number' ? Math.round(x * 1e6) / 1e6 : x);
export const same = (a: Value | undefined, b: Value | undefined): boolean => a === b || (a !== undefined && b !== undefined && JSON.stringify(a, (_, x) => tidy(x)) === JSON.stringify(b, (_, x) => tidy(x)));
/** The next whole number of steps above or below a value, kept between the limits that are known. */
export function stepped(value: number, up: boolean, size: number, min = -Infinity, max = Infinity): number {
  const n = value / size, to = up ? Math.floor(n + 1e-6) + 1 : Math.ceil(n - 1e-6) - 1;
  return tidy(Math.max(min, Math.min(Math.max(min, max), to * size))) as number;
}

// --- orders ---------------------------------------------------------------------------------
const keyOf = (x: Kind): string => JSON.stringify([x.order, x.of, x.fields]);
const named = (o: Order, x: Kind): boolean => o.name === x.order && Object.entries(x.of).every(([k, v]) => o.args[k] === v) && x.fields.some((f) => o.args[f] !== undefined);
/** An order that sets this and nothing else, so that taking it back takes back nothing more. */
const only = (o: Order, x: Kind): boolean => Object.keys(o.args).every((k) => k in x.of || x.fields.includes(k));
/** The orders that wait to change a setting, the one that counts last. Until the next answer the list may still hold one that was just replaced. */
export function waitingFor(orders: readonly Order[], x: Kind): Order[] {
  const byKind = new Map<string, Order>();
  for (const o of orders) if (o.status === 'queued' && named(o, x)) byKind.set(JSON.stringify([o.week, Object.keys(o.args).sort()]), o);
  return [...byKind.values()].sort((a, b) => a.week - b.week || a.id - b.id);
}

// --- what waits, as the server says it ------------------------------------------------------
type Served = PlayerView['me']['waiting'][number];
/** The settings that wait, or null from a server that puts them in the settings themselves. */
export const served = (v: PlayerView | null): readonly Served[] | null => (v?.me as { waiting?: readonly Served[] } | undefined)?.waiting ?? null;
const about = (w: Served, x: Kind): boolean => w.name === x.order && Object.entries(x.of).every(([k, value]) => w.of[k] === value) && x.fields.some((f) => w.values[f] !== undefined);
/** A served value as the control has it. Undefined where the server says "back to the default" and nobody here knows what that is. */
function readAs<T extends Value>(x: Setting<T>, values: Args): T | undefined { const a = x.from(values); return a === null && x.off ? x.off() : a; }
/** The value a setting will have once the waiting orders are carried out. What a screen shows and hides goes by this. */
export function chosen<T extends Value>(v: PlayerView, x: Setting<T>): T | undefined {
  const w = served(v)?.filter((o) => about(o, x)).at(-1);
  const to = w && readAs(x, w.values as Args);
  return to === undefined ? x.view(v) : to;
}
/** The same for the settings that are changed in a window or by a button of their own: the value that waits under `field`, or undefined when none does. */
export const waitingValue = (v: PlayerView, order: string, of: Args, field: string): Served['values'][string] | undefined => served(v)?.filter((o) => about(o, { order, of, fields: [field] })).at(-1)?.values[field];
/** One order that waits to change a setting. */
interface Wait<T> { id: number; week: number; /** What was asked for, and what the server makes of it. */ asked: T | undefined; value: T | undefined; /** It sets nothing else. */ only: boolean }

/** When an order counts, next to the week that is open now. */
export const fromWeek = (order: number, open: number): string => (order <= open ? 'from next week' : order === open + 1 ? 'from the week after' : `from week ${order}`);

/** Whether what is ordered now is carried out as a frozen company resumes. `now` is this device's time. */
export const onReturn = (s: LiveState, now: number): boolean => s.clock !== null && inTime(s.view?.me.company, stageOf(s.clock, now + s.offset));
/** What to know before ordering something for a company on its way back, or null. */
export function resumeNote(s: LiveState, now: number): string | null {
  const company = s.view?.me.company;
  return freezeMode(company) !== 'rejoining' ? null : !onReturn(s, now) ? 'Orders for the week your company resumes with have closed. What you order now applies a week later.' : `Your company is on its way back. What you order applies when it resumes${resumeTime(company, { now, offset: s.offset })}.`;
}
/** Why settings cannot be changed right now, or null. */
export function blocked(s: LiveState, now: number): string | null {
  if (!s.clock || !s.view) return 'Waiting for the game.';
  const stage = stageOf(s.clock, now + s.offset);
  if (stage === 'held') return 'The game is paused while a problem is fixed. Settings can be changed again when the week is out.';
  if (stage === 'resolving') return 'The week is being resolved. Settings can be changed again in a moment.';
  return freezeBlock(s.view.me.company, false, { now, offset: s.offset });
}
/** What to know before changing something, when nothing keeps the player from it. */
export const lateNote = (s: LiveState, now: number): string | null => resumeNote(s, now) ?? (s.clock && stageOf(s.clock, now + s.offset) === 'closed' ? `Orders for week ${s.clock.week} have closed. What you change now counts from the week after.` : null);

// --- the settings as they are and as they will be -------------------------------------------
/** What a control shows. */
export interface Look<T extends Value = Value> {
  /** The value in force. Undefined when this device cannot know it. */
  now: T | undefined;
  /** The value the player chose last, or the one in force. */
  value: T | undefined;
  /** `saving`: on its way to the server, or about to be. `waiting`: the server has it, and it counts from the week in `from`. */
  state: 'still' | 'saving' | 'waiting';
  from: string;
  /** An earlier change whose week has closed already, when a later one waits behind it. */
  before: { value: T; from: string } | null;
  /** The server holds the value to a limit of its own, so it is not quite what was asked for. */
  capped: boolean;
  /** Why the waiting order would be refused as things stand. */
  refusal: string | null;
  /** What went wrong with the last change, which was taken back. */
  error: string | null;
  /** There is something that can be taken back. */
  undo: boolean;
}
export interface Settings {
  look<T extends Value>(x: Setting<T>): Look<T>;
  /** Chooses a value. It is sent once the player has stopped for a moment. */
  set<T extends Value>(x: Setting<T>, value: T): void;
  /** The same for a value that is being typed: it is sent when `settle` says that it is complete. */
  type<T extends Value>(x: Setting<T>, value: T): void;
  settle(x: Kind): void;
  /** Back to what would be without the change. */
  undo<T extends Value>(x: Setting<T>): void;
  /** The control goes away: what it has not sent goes out now, and an old error is forgotten. */
  leave(x: Kind): void;
  /** Sends at once whatever has not been sent. */
  flush(): Promise<void>;
  blocked(): string | null;
  lateNote(): string | null;
  subscribe(told: () => void): () => void;
  /** Goes up whenever something here may look different. */
  version(): number;
}
/** How long to wait for the next tap. */
export const PAUSE_MS = 600;
export const IN_FORCE_KEY = 'capital-companies-live-in-force-v1';

interface Surroundings { now(): number; later(work: () => void, ms: number): () => void; storage: Pick<Storage, 'getItem' | 'setItem'> | null }
/** A page inside another one may be kept from it, and then even asking for it throws. */
const browserStorage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
const BROWSER: Surroundings = { now: () => Date.now(), later: (work, ms) => { const t = setTimeout(work, ms); return () => clearTimeout(t); }, storage: browserStorage() };
/** A change that the server does not have yet. */
interface Draft { x: Setting; value: Value; /** Being typed. */ typing: boolean; /** Not a value of its own: whatever can be taken back is. */ back: boolean; busy: Promise<void> | null; callOff: () => void }
/** The value in force when a setting was first changed in a week, for a server without `me.waiting`: its view has only the waiting one from then on. */
type InForce = Record<string, { week: number; value: Value }>;

export function createSettings(store: Store, { now, later, storage }: Surroundings = BROWSER): Settings {
  const drafts = new Map<string, Draft>(), errors = new Map<string, string>(), refusals = new Map<number, string>(), held = new Map<number, Sent['held']>(), listeners = new Set<() => void>();
  let version = 0, kept: InForce = {};
  try { kept = JSON.parse(storage?.getItem(IN_FORCE_KEY) ?? '{}') as InForce; } catch { /* storage may be unavailable */ }
  const keep = (next: InForce): void => { kept = next; try { storage?.setItem(IN_FORCE_KEY, JSON.stringify(kept)); } catch { /* the same */ } };
  const tell = (): void => { version++; for (const told of listeners) told(); };
  /** Two accounts on one device have companies of their own. */
  const keptKey = (x: Kind): string => `${store.get().view?.me.company.id} ${keyOf(x)}`;

  const refusalOf = (s: LiveState, id: number): string | null => s.refused.find((r) => r.id === id)?.reason ?? (s.fresh ? null : refusals.get(id) ?? null);
  /** The orders that wait for a setting, the one that counts last. What the server says of them goes before what was asked; those it would refuse, or has only just taken, are in the list of orders alone. */
  function waits<T extends Value>(s: LiveState, x: Setting<T>): Wait<T>[] {
    if (!s.view || !s.clock) return [];
    const all = served(s.view), sent = (o: Order): Wait<T> => {
      const asked = x.from(o.args), to = held.get(o.id)?.filter((h) => x.fields.includes(h.field));
      return { id: o.id, week: o.week, asked, value: to?.length ? readAs(x, { ...o.args, ...Object.fromEntries(to.map((h) => [h.field, h.to])) }) ?? asked : asked, only: only(o, x) };
    };
    if (!all || !s.fresh) return waitingFor(s.orders, x).map(sent);
    const there = all.filter((w) => about(w, x)).map((w): Wait<T> => {
      const o = s.orders.find((y) => y.id === w.order), asked = o && x.from(o.args), value = readAs(x, w.values as Args);
      return { id: w.order, week: w.week, asked: asked ?? value, value: value === undefined ? asked : value, only: Object.keys(w.values).every((k) => x.fields.includes(k)) };
    });
    return [...there, ...waitingFor(s.orders, x).filter((o) => s.refused.some((r) => r.id === o.id) && !there.some((w) => w.id === o.id)).map(sent)].sort((a, b) => a.week - b.week || a.id - b.id);
  }
  function inForce<T extends Value>(s: LiveState, x: Setting<T>, waiting: Wait<T>[]): T | undefined {
    if (x.now) return x.now(s.view!);
    if (served(s.view)) return x.view(s.view!);
    const had = kept[keptKey(x)], own = had && had.week <= s.clock!.week ? had : undefined;
    // The view has nothing of an order that would be refused, so it still has the value in force.
    if (s.fresh ? waiting.every((o) => s.refused.some((r) => r.id === o.id)) : !waiting.length && !own) return x.view(s.view!);
    const done = s.orders.filter((o) => o.status === 'applied' && named(o, x)).at(-1);
    return done && (!own || done.week >= own.week) ? x.from(done.args) : (own?.value as T | undefined);
  }
  function look<T extends Value>(x: Setting<T>): Look<T> {
    const s = store.get(), key = keyOf(x), waiting = waits(s, x), last = waiting.at(-1), draft = drafts.get(key);
    const force = s.view && s.clock ? inForce(s, x, waiting) : undefined, refusal = last ? refusalOf(s, last.id) : null;
    let value = force, capped = false;
    if (last) {
      const inView = !served(s.view) && s.fresh && refusal === null ? x.view(s.view!) : undefined;
      value = inView ?? last.value; capped = refusal === null && !same(value, last.asked);
    }
    const earlier = waiting.at(-2), from = last ? fromWeek(last.week, s.clock!.week) : '', was = earlier && earlier.week < last!.week ? earlier.value : undefined;
    return {
      now: force, value: draft ? (draft.value as T) : value, state: draft ? 'saving' : last ? 'waiting' : 'still', from, before: was === undefined ? null : { value: was, from: fromWeek(earlier!.week, s.clock!.week) },
      capped: !draft && capped, refusal: draft || refusal === null ? null : sentence(refusal), error: errors.get(key) ?? null, undo: !!draft || (!!last && last.week >= openWeek(s)),
    };
  }
  /** The week that an order sent now is for. */
  const openWeek = (s: LiveState): number => s.clock!.week + (stageOf(s.clock!, now() + s.offset) === 'open' ? 0 : 1);

  /** Makes the value the one that waits, with as little as possible: nothing, taking orders back, or one order. Undefined takes back whatever can be. */
  async function bring(x: Setting, value: Value | undefined): Promise<void> {
    const s = store.get();
    if (!s.view || !s.clock) return;
    const waiting = waits(s, x), open = waiting.filter((o) => o.week >= openWeek(s)), closed = waiting.filter((o) => o.week < openWeek(s)).at(-1), last = waiting.at(-1);
    const force = inForce(s, x, waiting), without = closed ? closed.value : force;
    if (value !== undefined && same(value, last ? last.asked : force)) return;
    if (value === undefined || (same(value, without) && open.every((o) => o.only))) { for (const o of open) await store.cancel(o.id); return; }
    if (!served(s.view) && !x.now && force !== undefined && !waiting.length) keep({ ...kept, [keptKey(x)]: { week: s.clock.week, value: force } });
    const sent = await store.send(x.order, { ...x.of, ...x.to(value as never) });
    if (sent.wouldRefuse) refusals.set(sent.order.id, sent.wouldRefuse.text);
    if (sent.held?.length) held.set(sent.order.id, sent.held);
  }
  /** Sends a draft. If the player goes on meanwhile, what they chose then is sent after that. */
  function push(key: string, d: Draft): Promise<void> {
    d.callOff(); d.callOff = () => {};
    if (d.busy) return d.busy.then(() => { const left = drafts.get(key); return left ? push(key, left) : undefined; });
    const { value, back } = d;
    d.typing = false;
    return d.busy = (async () => {
      try { await bring(d.x, back ? undefined : value); } catch (e) { if (drafts.get(key) === d) { drafts.delete(key); errors.set(key, sayError(e)); tell(); } return; }
      d.busy = null;
      if (drafts.get(key) !== d) return;
      if (d.back === back && same(d.value, value)) drafts.delete(key); else if (!d.typing) wait(key, d);
      tell();
    })();
  }
  const wait = (key: string, d: Draft): void => { d.callOff(); d.callOff = later(() => void push(key, d), PAUSE_MS); };
  function choose(x: Setting, value: Value, { typing = false, back = false } = {}): void {
    if (blocked(store.get(), now())) return;
    const key = keyOf(x), d: Draft = Object.assign(drafts.get(key) ?? { x, busy: null, callOff: () => {} }, { value, typing, back });
    drafts.set(key, d); errors.delete(key);
    d.callOff(); d.callOff = () => {};
    if (d.busy || typing) { /* goes out when what is on its way has arrived, or when it is complete */ } else if (back) void push(key, d); else wait(key, d);
    tell();
  }
  const sendNow = (x: Kind): void => { const key = keyOf(x), d = drafts.get(key); if (d) void push(key, d); };

  store.subscribe(() => {
    const s = store.get();
    if (s.phase === 'signedOut' || s.phase === 'noCompany') { for (const d of drafts.values()) d.callOff(); drafts.clear(); errors.clear(); refusals.clear(); held.clear(); }
    if (served(s.view)) { if (Object.keys(kept).length) keep({}); } // the server says both, so nothing has to be remembered
    else if (s.fresh && s.view) {
      // What nothing waits for any more is in the view again, unless its order is on its way right now.
      const mine = `${s.view.me.company.id} `, gone = Object.keys(kept).filter((k) => {
        if (!k.startsWith(mine) || drafts.has(k.slice(mine.length))) return false;
        const [order, of, fields] = JSON.parse(k.slice(mine.length)) as [string, Args, string[]];
        return !waitingFor(s.orders, { order, of, fields }).length;
      });
      if (gone.length) keep(Object.fromEntries(Object.entries(kept).filter(([k]) => !gone.includes(k))));
    }
    tell();
  });

  return {
    look,
    set: (x, value) => choose(x as unknown as Setting, value),
    type: (x, value) => choose(x as unknown as Setting, value, { typing: true }),
    settle: (x) => { if (drafts.get(keyOf(x))?.typing) sendNow(x); },
    undo(x) {
      const s = store.get(), waiting = waits(s, x), closed = waiting.filter((o) => o.week < openWeek(s)).at(-1), all = x as unknown as Setting;
      if (s.view) choose(all, (closed ? closed.value : inForce(s, x, waiting)) ?? look(x).value ?? null, { back: true });
    },
    leave(x) { sendNow(x); errors.delete(keyOf(x)); },
    async flush() { await Promise.all([...drafts].map(([key, d]) => push(key, d))); },
    blocked: () => blocked(store.get(), now()),
    lateNote: () => lateNote(store.get(), now()),
    subscribe: (told) => { listeners.add(told); return () => { listeners.delete(told); }; },
    version: () => version,
  };
}
