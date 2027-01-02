/**
 * What a player may order. An order arrives as a name and a plain object of named arguments; the list the engine's function takes is
 * put together here, from the arguments described below and nothing else. So the arguments that are the engine's own cannot be sent:
 * `forced` of `resetCompany`, and `realm` of `sellHeldBond`. The values are the engine's to check.
 * `credit` is the most a purchase may draw on the credit line, in cents. Without it the order is paid in cash or refused.
 */
import * as E from '../../engine/index.ts';
import type { GameState } from '../../engine/index.ts';
import { plainWords } from '../words.ts';
import type { ArgsOf } from './args.ts';
import type { Kind } from './handles.ts';

/** A named value. A question mark after the name says that it can be left out. */
type Name = string;
/** An object of named values inside a settings object. */
export interface Group { readonly name: Name; readonly fields: readonly Name[] }
/** An argument sent under a name of its own: a list of objects with these fields, or one such object or null, which clears the setting. */
interface Whole extends Group { is: 'list' | 'orNull' }
/** One argument of the engine's function: a value by itself, a settings object that takes its fields from the order's arguments, or a `Whole`. */
export type Arg = Name | (Name | Group)[] | Whole;
export type Args = Record<string, unknown>;

export interface OrderType {
  /** `queued` orders wait for the week to be resolved; `immediate` ones happen at once: the founder's own trades, and what a company does between two weeks. */
  when: 'queued' | 'immediate';
  /** The arguments after the company, in the engine's order. */
  args: readonly Arg[];
  act: (c: GameState, ...args: never[]) => string | null;
  /**
   * On an order that only sets something: the names of the arguments that say what is set. A new one takes the place of the one that waits for
   * the same thing. Orders that do something (build, buy, sell, pay) never have it: two of them are two.
   */
  sets?: readonly string[];
  /**
   * On an order that would do harm after another one of the same company in the same week: the orders that may not be waiting, each with what the
   * player reads if one is. A second close would close the company that the first one starts.
   */
  notAfter?: Readonly<Record<string, string>>;
  /**
   * On an order that ends the company: it has to say which one it is for with `life`, as the page that gives it was served it (`lifeMark` in `src/db/orders.ts`), and is refused when the player has
   * another one by now. The engine never gets it.
   */
  life?: 'needed';
  /** The arguments that are the id of something an earlier order may have made, and what kind of thing that is; null for a kind that has no handles. */
  refers?: Readonly<Record<string, Kind | ((args: Args) => Kind | null)>>;
}
export type Registry = Readonly<Record<string, OrderType>>;

type Act = OrderType['act'];
/** An order that remembers the type of its arguments, for `OrderArgs`. Nothing stands in `sent`. */
type Typed<S> = OrderType & { sent?: S };
const queued = <F extends Act, const A extends readonly Arg[]>(act: F, ...args: A): Typed<ArgsOf<F, A>> => ({ when: 'queued', args, act });
const immediate = <F extends Act, const A extends readonly Arg[]>(act: F, ...args: A): Typed<ArgsOf<F, A>> => ({ when: 'immediate', args, act });
/** A setting, and the arguments that say of what. */
const setting = <T extends OrderType>(of: string[], type: T): T => ({ ...type, sets: of });
const about = <T extends OrderType>(kind: Kind, type: T): T => ({ ...type, refers: { id: kind } });
const ofBuilding = <T extends OrderType>(type: T): T => about('building', type);
const onPlot = <T extends OrderType>(type: T): T => ({ ...type, refers: { plotId: 'plot' } });

const endsCompany = <T extends OrderType & { sent?: unknown }>(type: T) => ({ ...type, life: 'needed' }) as Omit<T, 'sent' | 'life'> & { life: 'needed'; sent?: NonNullable<T['sent']> & { life: string } };
/** What the player reads when a close or a wipe comes without its `life`: their page is older than the rule. */
export const NO_LIFE = 'Reload the page and try again: this order does not say which company it is for';
const OVER_WAITS = 'Starting over completely is already waiting for this company';

const ORDERS = {
  // Buildings
  build: onPlot(queued(E.build, 'recipe', 'city?', ['district?', 'tenure?', 'plotId?', 'credit?'])),
  upgrade: ofBuilding(queued(E.upgrade, 'id', ['credit?'])),
  automate: ofBuilding(queued(E.automate, 'id', ['credit?'])),
  addFeature: ofBuilding(queued(E.addFeature, 'id', 'feature', 'replace?', ['credit?'])),
  removeFeature: ofBuilding(queued(E.removeFeature, 'id', 'feature')),
  switchProduct: ofBuilding(queued(E.switchProduct, 'id', 'product', 'route?', ['credit?'])),
  divest: ofBuilding(queued(E.divest, 'id', 'count?')),
  configure: setting(['id'], ofBuilding(queued(E.configure, 'id', ['staffPct?', 'stance?', 'paused?', 'maintFloor?', 'useOptional?']))),
  setSoilCare: setting(['id'], ofBuilding(queued(E.setSoilCare, 'id', ['floor?', 'cap?', 'winterFallow?']))),
  prospect: ofBuilding(queued(E.prospect, 'id', 'auto?', ['credit?'])),
  setResearch: setting(['id'], ofBuilding(queued(E.setResearch, 'id', 'product'))),
  setPeaker: setting(['id'], ofBuilding(queued(E.setPeaker, 'id', 'on', 'minPrice?'))),
  setSaas: setting(['id'], ofBuilding(queued(E.setSaas, 'id', 'pct'))),
  setClearance: setting(['id'], ofBuilding(queued(E.setClearance, 'id', 'minQuality'))),
  // Machines
  setMachineWant: setting(['id'], ofBuilding(queued(E.setMachineWant, 'id', 'want'))),
  setMachineLimits: setting(['id'], ofBuilding(queued(E.setMachineLimits, 'id', ['minQ?', 'maxPrice?']))),
  setReplaceBelow: setting(['id'], ofBuilding(queued(E.setReplaceBelow, 'id', 'q'))),
  replaceMachines: setting(['id'], ofBuilding(queued(E.replaceMachines, 'id', 'count'))),
  sellMachine: ofBuilding(queued(E.sellMachine, 'id', 'count?')),
  listMachines: ofBuilding(queued(E.listMachines, 'id', 'count')),
  unlistMachines: { ...queued(E.unlistMachines, 'listing', 'id', ['credit?']), refers: { listing: 'listing', id: 'building' } },
  sellListedNow: { ...queued(E.sellListedNow, 'listing'), refers: { listing: 'listing' } },
  // Buying and selling goods
  setCityAskOffset: setting(['product', 'city'], queued(E.setCityAskOffset, 'product', 'city', 'offset')),
  setRoyalty: setting(['product'], queued(E.setRoyalty, 'product', 'cents')),
  setLicenceLimits: setting(['product'], queued(E.setLicenceLimits, 'product', ['maxRoyalty?', 'minQuality?'])),
  offerResearch: setting(['product'], queued(E.offerResearch, 'product', 'cents')),
  buyResearch: queued(E.buyResearch, 'product', 'seller', ['price', 'credit?']),
  bidResearch: setting(['lot'], queued(E.bidResearch, 'lot', 'cents')),
  setAskPrice: setting(['product'], queued(E.setAskPrice, 'product', 'price')),
  setAskOffset: setting(['product'], queued(E.setAskOffset, 'product', 'offset')),
  setParWeeks: setting(['recipe'], queued(E.setParWeeks, 'recipe', 'weeks')),
  setBuyLimit: setting(['recipe', 'input'], queued(E.setBuyLimit, 'recipe', 'input', ['maxPrice?', 'minQ?'])),
  setStockWeeks: setting(['product'], queued(E.setStockWeeks, 'product', 'weeks')),
  setStockTarget: setting(['user', 'good'], queued(E.setStockTarget, 'user', 'good', ['min', 'max'])),
  setStockAuto: setting([], queued(E.setStockAuto, 'on')),
  setShelf: setting(['good'], queued(E.setShelf, 'good', ['markup?', 'price?'])),
  setMarketing: setting(['good'], queued(E.setMarketing, 'good', 'weeklyCents')),
  setDirect: setting(['good'], queued(E.setDirect, 'good', ['on?', 'markup?'])),
  setSell: setting(['product'], queued(E.setSell, 'product', 'sell')),
  setAllowImport: setting(['product'], queued(E.setAllowImport, 'product', 'allow')),
  // Land and freight
  buyPlot: queued(E.buyPlot, 'city', 'district', 'units', 'tenure?', ['credit?']),
  sellPlot: about('plot', queued(E.sellPlot, 'id')),
  askForPlot: setting(['id'], about('plot', queued(E.askForPlot, 'id', 'price'))),
  buyOffer: queued(E.buyOffer, 'id', ['credit?']),
  surveyLand: queued(E.surveyLand, 'city', 'id', 'plots?', ['credit?']),
  reviewSurvey: queued(E.reviewSurvey, { is: 'list', name: 'takes?', fields: ['id', 'tenure'] }, ['credit?']),
  takeListed: queued(E.takeListed, 'id', 'tenure?', ['credit?']),
  openTerminal: onPlot(queued(E.openTerminal, 'kind', 'city', ['levels?', 'tenure?', 'plotId?', 'credit?'])),
  expandTerminal: about('terminal', queued(E.expandTerminal, 'id', 'levels?', 'tenure?', ['credit?'])),
  closeTerminal: about('terminal', queued(E.closeTerminal, 'id')),
  openLane: queued(E.openLane, 'mode', 'a', 'b', ['credit?']),
  closeLane: about('lane', queued(E.closeLane, 'id')),
  // The company's money
  borrow: queued(E.borrow, 'amount'),
  repay: queued(E.repay, 'amount'),
  setAutoCredit: setting([], queued(E.setAutoCredit, 'cents')),
  payTaxes: queued(E.payTaxes, ['credit?']),
  inject: queued(E.inject, 'amount'),
  payDividend: queued(E.payDividend, 'amount'),
  issueBond: queued(E.issueBond, ['face', 'termTicks', 'couponBp', 'mode']),
  withdrawOffer: about('offer', queued(E.withdrawOffer, 'id')),
  callBond: queued(E.callBond, 'id', ['credit?']),
  setBondOrder: setting([], queued(E.setBondOrder, { is: 'orNull', name: 'order', fields: ['minCouponBp', 'worstGrade', 'minFace', 'maxFace', 'maxTerm', 'limit', 'perIssuer'] })),
  sellHeldBond: queued(E.sellHeldBond, 'id', 'face'),
  goPublic: queued(E.goPublic, ['newShares', 'founderShares']),
  followOn: queued(E.followOn, 'n'),
  sellFounderShares: queued(E.sellFounderShares, 'n'),
  buyback: queued(E.buyback, 'n', 'premium?', ['credit?']),
  repayTakeoverLoan: queued(E.repayTakeoverLoan, 'amount'),
  repayAbsenceLoan: queued(E.repayAbsenceLoan, 'amount'),
  // The founder and the company as a whole
  renameCompany: setting([], queued(E.renameCompany, 'name')),
  enroll: queued(E.enroll, 'domain', 'level?'),
  // Carried out in the order given, like all others: the cap refuses no building. Were it ever to, raises would have to go ahead of builds.
  setExecLevel: queued(E.setExecLevel, 'role', 'level'),
  resetCompany: endsCompany({
    ...queued(E.resetCompany, ['give?', 'injection?', { name: 'weights?', fields: ['workforce?', 'footprint?', 'vertical?'] }]),
    notAfter: { resetCompany: 'A close is already waiting for this company', wipeAccount: OVER_WAITS },
  }),
  // Winds the company up and lets a new founder join, so it waits for the week like a reset
  wipeAccount: endsCompany({ ...queued(E.wipeAccount, ['confirmName']), notAfter: { wipeAccount: OVER_WAITS } }),
  // Between two weeks
  finishNow: { ...immediate(E.finishNow, ['kind', 'id', 'feature?']), refers: { id: (args: Args) => (args.kind === 'terminal' ? 'terminal' : args.kind === 'survey' ? null : 'building') } },
  sourceNow: immediate(E.sourceNow, ['credit?']),
  // The founder's own trades
  buyBond: immediate(E.buyBond, 'id', 'face'),
  sellBond: immediate(E.sellBond, 'id', 'face'),
  buyShares: immediate(E.buyShares, 'key', 'n', ['confirmTakeover?', 'credit?']),
  sellShares: immediate(E.sellShares, 'key', 'n'),
} satisfies Registry;
export const ORDER_TYPES: Registry = ORDERS;
/** What only the tick job orders, for players who stay away (`tick/absence.ts`). No route looks here, so nobody can send one. */
export const SYSTEM_ORDERS: Registry = {
  freezeCompany: queued((c: GameState) => E.freezeCompany(E.worldOf(c), E.keyOf(c))),
  wakeCompany: queued((c: GameState) => E.wakeCompany(E.worldOf(c), E.keyOf(c))),
};
/** What each order takes, by its name. Derived from the list above and the engine's own types. */
export type OrderArgs = { [N in keyof typeof ORDERS]: (typeof ORDERS)[N] extends { sent?: infer S } ? NonNullable<S> : never };

export const orderType = (name: string, registry: Registry = ORDER_TYPES): OrderType | undefined => (Object.hasOwn(registry, name) ? registry[name] : undefined);

const plain = (name: Name): string => name.replace(/\?$/, '');
const isObject = (x: unknown): x is Args => typeof x === 'object' && x !== null && !Array.isArray(x);
const read = (from: Args, name: Name): unknown => (Object.hasOwn(from, plain(name)) ? from[plain(name)] : undefined);

/**
 * The described arguments of an order and no others, ready to be stored. Gives a sentence instead when one is missing or is something no
 * order takes. A number too large for JSON is refused here: stored, it would turn into null, which clears a setting.
 */
export function readArgs(type: { args: OrderType['args']; /** As on an order; on a preview, which gives a `life`, one may come along. */ life?: 'needed' | true }, sent: unknown): Args | string {
  if (!isObject(sent)) return 'The arguments of an order come as an object';
  const take = (from: Args, names: readonly Name[]): Args | string => {
    const out: Args = {};
    for (const name of names) {
      const v = read(from, name);
      if (v === undefined) { if (name.endsWith('?')) continue; return `The order does not say "${name}"`; }
      if (typeof v === 'number' ? !Number.isFinite(v) : v !== null && typeof v !== 'string' && typeof v !== 'boolean') return `"${plain(name)}" cannot be read`;
      out[plain(name)] = v;
    }
    return out;
  };
  const all = type.args.flat() as (Name | Group | Whole)[], values = take(sent, all.filter((a) => typeof a === 'string'));
  if (typeof values === 'string') return values;
  for (const g of all) {
    if (typeof g === 'string') continue;
    const v = read(sent, g.name);
    if (v === undefined && g.name.endsWith('?')) continue;
    const one = (x: unknown): Args | string => (isObject(x) ? take(x, g.fields) : `"${plain(g.name)}" cannot be read`), is = 'is' in g ? g.is : null;
    if (is === 'orNull' && v === null) { values[plain(g.name)] = null; continue; }
    const inner = is === 'list' && Array.isArray(v) ? v.map(one) : is === 'list' ? one(null) : one(v);
    const wrong = typeof inner === 'string' ? inner : Array.isArray(inner) ? inner.find((x) => typeof x === 'string') : undefined;
    if (wrong !== undefined) return wrong;
    values[plain(g.name)] = inner;
  }
  const life = type.life ? read(sent, 'life') : undefined;
  if (life === undefined && type.life === 'needed') return NO_LIFE;
  if (life !== undefined) { if (typeof life !== 'string' || !/^[\w-]{1,40}$/.test(life)) return '"life" cannot be read'; values.life = life; }
  return values;
}

/** The arguments as the engine's function takes them. Reads only what is described, whatever else `args` holds. */
export function argList(type: Pick<OrderType, 'args'>, args: Args): unknown[] {
  const pick = (from: Args, fields: readonly (Name | Group)[]): Args => {
    const out: Args = {};
    for (const f of fields) {
      const name = typeof f === 'string' ? f : f.name, v = read(from, name);
      if (v !== undefined) out[plain(name)] = typeof f === 'string' || !isObject(v) ? v : pick(v, f.fields);
    }
    return out;
  };
  return type.args.map((a) => {
    if (typeof a === 'string') return read(args, a);
    if (Array.isArray(a)) return pick(args, a);
    const v = read(args, a.name), one = (x: unknown): unknown => (isObject(x) ? pick(x, a.fields) : x);
    return Array.isArray(v) ? v.map(one) : one(v);
  });
}

/** The arguments that say what a setting is of, or null for an order that does something. `prospect` with `auto` is a switch; without it, it orders a search. */
export const settingOf = (name: string, type: OrderType, args: Args): readonly string[] | null => type.sets ?? (name === 'prospect' && args.auto !== undefined ? ['id'] : null);
/**
 * The setting an order is for, as text, or null for an order that does something. What can be left out of a setting
 * then stays as it is, so the fields that are given are part of it: an order for the staff does not replace one for the pay.
 * The credit a purchase may use is no setting, so it is never part of it.
 */
export function replaceKey(name: string, type: OrderType, args: Args): string | null {
  const of = settingOf(name, type, args);
  if (!of) return null;
  const fields = type.args.flatMap((a) => (Array.isArray(a) ? a.map((f) => plain(typeof f === 'string' ? f : f.name)) : typeof a === 'string' && a.endsWith('?') ? [plain(a)] : [])).filter((f) => f !== 'credit' && args[f] !== undefined);
  return JSON.stringify([name, ...of.map((a) => args[a]), ...fields]);
}

/** Does what an order of this type says. The company's world may be half changed when it throws. */
export function carryOut(type: OrderType, c: GameState, args: Args): string | null {
  const refusal = (type.act as (c: GameState, ...args: unknown[]) => string | null)(c, ...argList(type, args));
  return refusal === null ? null : plainWords(refusal);
}

/** Carries out a queued order on its company: null, or a sentence on why it was refused. If it throws, the company's world may be half changed and must be thrown away. */
export function applyOrder(c: GameState | undefined, order: { type: string; args: Args }, registry: Registry = ORDER_TYPES): string | null {
  const type = orderType(order.type, registry);
  if (type?.when !== 'queued') return 'There is no such order';
  if (!c) return 'The company is no longer there';
  return carryOut(type, c, order.args);
}
