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
  /** What the view says: the value in force. */
  readonly view: (v: PlayerView) => T | undefined;
  /** What the server means by null, where that is no value of its own here: off, or back to what it is for everybody. */
  readonly off?: () => T | undefined;
  /** Which limits and which step of the catalog hold for it. */
  readonly range?: Range;
  /** For a price whose step is a part of a product's reference price: that price. Without it the step is a part of the price itself. */
  readonly reference?: (v: PlayerView) => number | null | undefined;
}
export type Range = keyof Rules['settings'];
interface Limits { least?: number; most?: number; /** What one tap adds or takes away. */ step?: number; /** The same, as a part of a price. */ stepShare?: number }
/** The limits and the step of a setting, as the catalog has them. None until it is here. */
export const limitsOf = (range: Range | undefined): Limits => (range && rules()?.settings[range]) ?? {};
/** What one tap on a setting adds or takes away at a value, or undefined where nobody here knows. */
export function stepOf(v: PlayerView, x: Setting<any>, value: number | null | undefined, range: Range | undefined = x.range): number | undefined {
  const { step, stepShare } = limitsOf(range), base = x.reference ? x.reference(v) : value;
  return step ?? (stepShare === undefined || base == null ? undefined : Math.max(1, Math.round(base * stepShare)));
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
/** What the price of a product is compared with. */
const referenceOf = (v: PlayerView, id: string | undefined): number | undefined => (v.market.products as Partial<Record<string, { reference: number }>>)[id ?? '']?.reference;
const shelf = (markup: number | null | undefined, price: number | null | undefined): Shelf => (price != null ? { markup: null, price } : { markup: markup ?? null, price: null });

export const SETTINGS = {
  // A building
  paused: (id: number) => site(id)('configure', 'paused', (f) => f.paused),
  staff: (id: number) => site(id)('configure', 'staffPct', (f) => known(f.staffPct), { range: 'staff' }),
  stance: (id: number) => site(id)<Stance>('configure', 'stance', (f) => f.stance),
  upkeep: (id: number) => site(id)('configure', 'maintFloor', (f) => f.maintFloor, { range: 'upkeep' }),
  optional: (id: number) => site(id)('configure', 'useOptional', (f) => f.useOptional),
  software: (id: number) => site(id)('setSaas', 'pct', (f) => f.saasPct ?? 0, { range: 'softwareSeats', off: () => 0 }),
  soil: (id: number) => site(id)('setSoilCare', 'floor', (f) => f.soilFloor ?? 0, { range: 'soilFloor', off: () => 0 }),
  soilSpend: (id: number) => site(id)<number | null>('setSoilCare', 'cap', (f) => f.chemCap ?? null, { range: 'soilSpend' }),
  winterRest: (id: number) => site(id)('setSoilCare', 'winterFallow', (f) => f.winterFallow ?? false, { off: () => false }),
  searchByItself: (id: number) => site(id)('prospect', 'auto', (f) => f.autoProspect ?? false, { off: () => false }),
  /** The product a lab works on, null for none. Undefined for any other building. */
  research: (id: number) => site(id)<string | null>('setResearch', 'product', (f) => f.lab?.product ?? (f.lab ? null : undefined)),
  /** The quality under which a store sells a good off, null for none. Undefined for any other building. */
  clearance: (id: number) => site(id)<number | null>('setClearance', 'minQuality', (f) => (f.prestige?.clearance ? f.prestige.clearance.below ?? null : undefined), { from: (a) => limit(a.minQuality), range: 'quality' }),
  // Licences on research: what we ask for ours, and what we pay and accept as a maker
  royalty: (product: string) => plain<number | null>('setRoyalty', { product }, 'cents', (v) => { const o = v.me.licences.offered[product]; return o && (o.royalty ?? null); }, { range: 'royalty', reference: (v) => referenceOf(v, product) }),
  maxRoyalty: (product: string) => plain<number | null>('setLicenceLimits', { product }, 'maxRoyalty', (v) => { const t = v.me.licences.taken[product]; return t && (t.maxRoyalty ?? null); }, { range: 'royalty', reference: (v) => referenceOf(v, product) }),
  minResearch: (product: string) => plain<number | null>('setLicenceLimits', { product }, 'minQuality', (v) => { const t = v.me.licences.taken[product]; return t && (t.minQuality ?? null); }, { from: (a) => limit(a.minQuality), range: 'researchQuality' }),
  // Both at once, as an order for the price has to say that the reserve is on.
  peaker: (id: number): Setting<Peaker> => ({
    ...site(id)<Peaker>('setPeaker', 'on', (f) => ({ on: f.peaker?.on ?? false, minPrice: f.peaker?.minPrice ?? null })), fields: ['on', 'minPrice'], range: 'unitPrice', reference: (v) => referenceOf(v, 'E3'),
    to: ({ on, minPrice }) => ({ on, ...(minPrice === null ? {} : { minPrice }) }), from: (a) => ({ on: a.on === true, minPrice: limit(a.minPrice) ?? null }),
  }),
  // Its machines
  machines: (id: number) => site(id)('setMachineWant', 'want', (f) => f.machineWant ?? (f.machines?.count == null ? undefined : Math.round(f.machines.count)), { range: 'machinesWanted' }),
  machineQuality: (id: number) => site(id)<number | null>('setMachineLimits', 'minQ', (f) => f.machineMinQ ?? null, { from: (a) => limit(a.minQ), range: 'quality' }),
  machinePrice: (id: number) => site(id)<number | null>('setMachineLimits', 'maxPrice', (f) => f.machineMaxPrice ?? null, { from: (a) => limit(a.maxPrice), range: 'machinePrice', reference: (v) => referenceOf(v, v.me.facilities.find((f) => f.id === id)?.machines?.product) }),
  replaceBelow: (id: number) => site(id)('setReplaceBelow', 'q', (f) => known(f.machines?.replaceBelow), { from: (a) => known(a.q as number | null), range: 'replaceBelow', off: () => rules()?.settings.replaceBelow.start }),
  // What we buy
  parWeeks: (recipe: string) => plain<number>('setParWeeks', { recipe }, 'weeks', (v) => v.me.buying.find((b) => b.building === recipe)?.parWeeks, { range: 'inputWeeks' }),
  maxPrice: (recipe: string, input: string) => plain<number | null>('setBuyLimit', { recipe, input }, 'maxPrice', (v) => { const i = inputOf(v, recipe, input); return i && (i.maxPrice ?? null); }, { range: 'unitPrice', reference: (v) => referenceOf(v, input) }),
  minQuality: (recipe: string, input: string) => plain<number | null>('setBuyLimit', { recipe, input }, 'minQ', (v) => { const i = inputOf(v, recipe, input); return i && (i.minQ ?? null); }, { from: (a) => limit(a.minQ), range: 'quality' }),
  // What stores and services hold. Both numbers of a target are one order.
  stockTarget: (user: string, good: string): Setting<StockTarget> => ({
    order: 'setStockTarget', of: { user, good }, fields: ['min', 'max'], to: (x) => ({ ...x }), from: (a) => (typeof a.min === 'number' && typeof a.max === 'number' ? { min: a.min, max: a.max } : undefined),
    view: (v) => { const t = v.me.stock.rows.find((r) => r.user === user && r.good === good)?.target; return t && { min: t.min, max: t.max }; },
  }),
  stockAuto: () => plain<boolean>('setStockAuto', {}, 'on', (v) => v.me.stock.auto),
  // What we sell
  ask: (product: string) => plain<number>('setAskOffset', { product }, 'offset', (v) => policy(v, product)?.askOffset, { range: 'askOffset' }),
  askFixed: (product: string) => plain<number | null>('setAskPrice', { product }, 'price', (v) => { const p = policy(v, product); return p && (p.askPrice ?? null); }, { range: 'askPrice', reference: (v) => referenceOf(v, product) }),
  askInCity: (product: string, city: number) => plain<number | null>('setCityAskOffset', { product, city }, 'offset', (v) => { const p = policy(v, product); return p && (p.cityOffset[city] ?? null); }, { range: 'askOffset' }),
  stockWeeks: (product: string) => plain<number>('setStockWeeks', { product }, 'weeks', (v) => { const p = policy(v, product); return p && (p.stockWeeks ?? rules()?.selling.stockWeeks); }, { range: 'stockWeeks', off: () => rules()?.selling.stockWeeks }),
  // Both at once: a fixed price hides a markup, and following the market means neither.
  shelf: (good: string): Setting<Shelf> => ({
    order: 'setShelf', of: { good }, fields: ['markup', 'price'], to: (x) => ({ ...x }), from: (a) => shelf(a.markup as number | null | undefined, a.price as number | null | undefined),
    view: (v) => { const p = policy(v, good); return p && shelf(p.shelfMarkup, p.shelfPrice); },
  }),
  direct: (good: string) => plain<boolean>('setDirect', { good }, 'on', (v) => { const p = policy(v, good); return p && (p.direct ?? true); }, { off: () => true }),
  directMarkup: (good: string) => plain<number>('setDirect', { good }, 'markup', (v) => { const p = policy(v, good); return p && (p.directMarkup ?? rules()?.selling.directMarkup); }, { range: 'directMarkup', off: () => rules()?.selling.directMarkup }),
  marketing: (good: string) => plain<number>('setMarketing', { good }, 'weeklyCents', (v) => { const p = policy(v, good); return p && (p.adBudget ?? 0); }, { range: 'marketing', off: () => 0 }),
  // Whether others can buy what we make, and whether we buy from the import desk
  sell: (product: string) => plain<boolean>('setSell', { product }, 'sell', (v) => policy(v, product)?.sell),
  allowImport: (product: string) => plain<boolean>('setAllowImport', { product }, 'allow', (v) => policy(v, product)?.allowImport),
  // The company's money
  autoCredit: () => plain<number | null>('setAutoCredit', {}, 'cents', (v) => v.me.funding.autoCredit.allowed, { range: 'autoCredit' }),
};

// --- values ---------------------------------------------------------------------------------
/** A number without the dust that sums of parts leave behind. */
export const tidy = <T,>(x: T): T => (typeof x === 'number' ? Math.round(x * 1e6) / 1e6 as T : x);
export const same = (a: Value | undefined, b: Value | undefined): boolean => a === b || (a !== undefined && b !== undefined && JSON.stringify(a, (_, x) => tidy(x)) === JSON.stringify(b, (_, x) => tidy(x)));
/** The next whole number of steps above or below a value, kept between the limits that are known. */
export function stepped(value: number, up: boolean, size: number, min = -Infinity, max = Infinity): number {
  const n = value / size, to = up ? Math.floor(n + 1e-6) + 1 : Math.ceil(n - 1e-6) - 1;
  return tidy(Math.max(min, Math.min(Math.max(min, max), to * size)));
}

/** A price one step up or down, between the limits that are known. The step is a part of a price, so there are no round numbers to keep to. */
export const moved = (value: number, up: boolean, size: number, min = -Infinity, max = Infinity): number => Math.max(min, Math.min(Math.max(min, max), value + (up ? size : -size)));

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
/** The settings that wait. */
const served = (v: PlayerView): readonly Served[] => v.me.waiting;
const about = (w: Served, x: Kind): boolean => w.name === x.order && Object.entries(x.of).every(([k, value]) => w.of[k] === value) && x.fields.some((f) => w.values[f] !== undefined);
/** A served value as the control has it. Undefined where the server says "back to the default" and nobody here knows what that is. */
function readAs<T extends Value>(x: Setting<T>, values: Args): T | undefined { const a = x.from(values); return a === null && x.off ? x.off() : a; }
/** The value a setting will have once the waiting orders are carried out. What a screen shows and hides goes by this. */
export function chosen<T extends Value>(v: PlayerView, x: Setting<T>): T | undefined {
  const w = served(v).filter((o) => about(o, x)).at(-1);
  const to = w && readAs(x, w.values as Args);
  return to === undefined ? x.view(v) : to;
}
/** The same for the settings that are changed in a window or by a button of their own: the value that waits under `field`, or undefined when none does. */
export const waitingValue = (v: PlayerView, order: string, of: Args, field: string): Served['values'][string] | undefined => served(v).filter((o) => about(o, { order, of, fields: [field] })).at(-1)?.values[field];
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
  /** The value in force. Undefined when the view does not tell it. */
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

interface Surroundings { now(): number; later(work: () => void, ms: number): () => void; storage: Pick<Storage, 'removeItem'> | null }
/** A page inside another one may be kept from it, and then even asking for it throws. */
const browserStorage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
const BROWSER: Surroundings = { now: () => Date.now(), later: (work, ms) => { const t = setTimeout(work, ms); return () => clearTimeout(t); }, storage: browserStorage() };
/** Where older pages kept the values in force. The server tells them now. */
export const OLD_KEY = 'capital-companies-live-in-force-v1';
/** A change that the server does not have yet. */
interface Draft { x: Setting; value: Value; /** Being typed. */ typing: boolean; /** Not a value of its own: whatever can be taken back is. */ back: boolean; busy: Promise<void> | null; callOff: () => void }

export function createSettings(store: Store, { now, later, storage }: Surroundings = BROWSER): Settings {
  const drafts = new Map<string, Draft>(), errors = new Map<string, string>(), refusals = new Map<number, string>(), held = new Map<number, Sent['held']>(), listeners = new Set<() => void>();
  let version = 0;
  try { storage?.removeItem(OLD_KEY); } catch { /* storage may be unavailable */ }
  const tell = (): void => { version++; for (const told of listeners) told(); };

  const refusalOf = (s: LiveState, id: number): string | null => s.refused.find((r) => r.id === id)?.reason ?? (s.fresh ? null : refusals.get(id) ?? null);
  /** The orders that wait for a setting, the one that counts last. What the server says of them goes before what was asked; those it would refuse, or has only just taken, are in the list of orders alone. */
  function waits<T extends Value>(s: LiveState, x: Setting<T>): Wait<T>[] {
    if (!s.view || !s.clock) return [];
    const all = served(s.view), sent = (o: Order): Wait<T> => {
      const asked = x.from(o.args), to = held.get(o.id)?.filter((h) => x.fields.includes(h.field));
      return { id: o.id, week: o.week, asked, value: to?.length ? readAs(x, { ...o.args, ...Object.fromEntries(to.map((h) => [h.field, h.to])) }) ?? asked : asked, only: only(o, x) };
    };
    if (!s.fresh) return waitingFor(s.orders, x).map(sent);
    const there = all.filter((w) => about(w, x)).map((w): Wait<T> => {
      const o = s.orders.find((y) => y.id === w.order), asked = o && x.from(o.args), value = readAs(x, w.values as Args);
      return { id: w.order, week: w.week, asked: asked ?? value, value: value === undefined ? asked : value, only: Object.keys(w.values).every((k) => x.fields.includes(k)) };
    });
    return [...there, ...waitingFor(s.orders, x).filter((o) => s.refused.some((r) => r.id === o.id) && !there.some((w) => w.id === o.id)).map(sent)].sort((a, b) => a.week - b.week || a.id - b.id);
  }
  const inForce = <T extends Value>(s: LiveState, x: Setting<T>): T | undefined => (s.view && s.clock ? x.view(s.view) : undefined);
  function look<T extends Value>(x: Setting<T>): Look<T> {
    const s = store.get(), key = keyOf(x), waiting = waits(s, x), last = waiting.at(-1), draft = drafts.get(key);
    const force = inForce(s, x), refusal = last ? refusalOf(s, last.id) : null;
    const value = last ? last.value : force, capped = !!last && refusal === null && !same(value, last.asked);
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
    const force = inForce(s, x), without = closed ? closed.value : force;
    if (value !== undefined && same(value, last ? last.asked : force)) return;
    if (value === undefined || (same(value, without) && open.every((o) => o.only))) { for (const o of open) await store.cancel(o.id); return; }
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
    tell();
  });

  return {
    look,
    set: (x, value) => choose(x as unknown as Setting, value),
    type: (x, value) => choose(x as unknown as Setting, value, { typing: true }),
    settle: (x) => { if (drafts.get(keyOf(x))?.typing) sendNow(x); },
    undo(x) {
      const s = store.get(), waiting = waits(s, x), closed = waiting.filter((o) => o.week < openWeek(s)).at(-1), all = x as unknown as Setting;
      if (s.view) choose(all, (closed ? closed.value : inForce(s, x)) ?? look(x).value ?? null, { back: true });
    },
    leave(x) { sendNow(x); errors.delete(keyOf(x)); },
    async flush() { await Promise.all([...drafts].map(([key, d]) => push(key, d))); },
    blocked: () => blocked(store.get(), now()),
    lateNote: () => lateNote(store.get(), now()),
    subscribe: (told) => { listeners.add(told); return () => { listeners.delete(told); }; },
    version: () => version,
  };
}
