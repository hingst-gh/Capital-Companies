/**
 * What a player may order. An order arrives as a name and a plain object of named arguments; the list the engine's function takes is
 * put together here, from the arguments described below and nothing else. So the arguments that are the engine's own cannot be sent:
 * `forced` of `resetCompany`, `realm` of `callBond` and `sellHeldBond`, and `owner` of `buyback`. The values are the engine's to check.
 * `credit` is the most a purchase may draw on the credit line, in cents. Without it the order is paid in cash or refused.
 */
import * as E from '../../engine/index.ts';
import type { GameState } from '../../engine/index.ts';

/** A named value. A question mark after the name says that it can be left out. */
type Name = string;
/** An object of named values inside a settings object. */
interface Group { name: Name; fields: Name[] }
/** An argument sent under a name of its own: a list of objects with these fields, or one such object or null, which clears the setting. */
interface Whole extends Group { is: 'list' | 'orNull' }
/** One argument of the engine's function: a value by itself, a settings object that takes its fields from the order's arguments, or a `Whole`. */
export type Arg = Name | (Name | Group)[] | Whole;
export type Args = Record<string, unknown>;

export interface OrderType {
  /** `queued` orders wait for the week to be resolved; `immediate` ones happen at once: the founder's own trades, and what a company does between two weeks. */
  when: 'queued' | 'immediate';
  /** The arguments after the company, in the engine's order. */
  args: Arg[];
  act: (c: GameState, ...args: never[]) => string | null;
}
export type Registry = Readonly<Record<string, OrderType>>;

const queued = (act: OrderType['act'], ...args: Arg[]): OrderType => ({ when: 'queued', args, act });
const immediate = (act: OrderType['act'], ...args: Arg[]): OrderType => ({ when: 'immediate', args, act });

export const ORDER_TYPES: Registry = {
  // Buildings
  build: queued(E.build, 'recipe', 'city?', ['district?', 'tenure?', 'plotId?', 'credit?']),
  upgrade: queued(E.upgrade, 'id', ['credit?']),
  automate: queued(E.automate, 'id', ['credit?']),
  addFeature: queued(E.addFeature, 'id', 'feature', 'replace?', ['credit?']),
  removeFeature: queued(E.removeFeature, 'id', 'feature'),
  divest: queued(E.divest, 'id', 'count?'),
  configure: queued(E.configure, 'id', ['staffPct?', 'stance?', 'paused?', 'maintFloor?', 'useOptional?']),
  setSoilCare: queued(E.setSoilCare, 'id', ['floor?', 'cap?', 'winterFallow?']),
  prospect: queued(E.prospect, 'id', 'auto?', ['credit?']),
  setPeaker: queued(E.setPeaker, 'id', 'on', 'minPrice?'),
  setSaas: queued(E.setSaas, 'id', 'pct'),
  // Machines
  setMachineWant: queued(E.setMachineWant, 'id', 'want'),
  setMachineLimits: queued(E.setMachineLimits, 'id', ['minQ?', 'maxPrice?']),
  setReplaceBelow: queued(E.setReplaceBelow, 'id', 'q'),
  replaceMachines: queued(E.replaceMachines, 'id', 'count'),
  sellMachine: queued(E.sellMachine, 'id'),
  // Buying and selling goods
  setCityAskOffset: queued(E.setCityAskOffset, 'product', 'city', 'offset'),
  setAskPrice: queued(E.setAskPrice, 'product', 'price'),
  setAskOffset: queued(E.setAskOffset, 'product', 'offset'),
  setParWeeks: queued(E.setParWeeks, 'recipe', 'weeks'),
  setBuyLimit: queued(E.setBuyLimit, 'recipe', 'input', ['maxPrice?', 'minQ?']),
  setStockWeeks: queued(E.setStockWeeks, 'product', 'weeks'),
  setShelf: queued(E.setShelf, 'good', ['markup?', 'price?']),
  setMarketing: queued(E.setMarketing, 'good', 'weeklyCents'),
  setDirect: queued(E.setDirect, 'good', ['on?', 'markup?']),
  setSell: queued(E.setSell, 'product', 'sell'),
  setAllowImport: queued(E.setAllowImport, 'product', 'allow'),
  // Land and freight
  buyPlot: queued(E.buyPlot, 'city', 'district', 'units', 'tenure?', ['credit?']),
  sellPlot: queued(E.sellPlot, 'id'),
  askForPlot: queued(E.askForPlot, 'id', 'price'),
  buyOffer: queued(E.buyOffer, 'seller', 'id', ['credit?']),
  surveyLand: queued(E.surveyLand, 'city', 'id', 'plots?', ['credit?']),
  reviewSurvey: queued(E.reviewSurvey, { is: 'list', name: 'takes?', fields: ['id', 'tenure'] }, ['credit?']),
  takeListed: queued(E.takeListed, 'id', 'tenure?', ['credit?']),
  openTerminal: queued(E.openTerminal, 'kind', 'city', ['levels?', 'tenure?', 'plotId?', 'credit?']),
  expandTerminal: queued(E.expandTerminal, 'id', 'levels?', 'tenure?', ['credit?']),
  closeTerminal: queued(E.closeTerminal, 'id'),
  openLane: queued(E.openLane, 'mode', 'a', 'b', ['credit?']),
  closeLane: queued(E.closeLane, 'id'),
  // The company's money
  borrow: queued(E.borrow, 'amount'),
  repay: queued(E.repay, 'amount'),
  setAutoCredit: queued(E.setAutoCredit, 'cents'),
  payTaxes: queued(E.payTaxes, ['credit?']),
  inject: queued(E.inject, 'amount'),
  payDividend: queued(E.payDividend, 'amount'),
  issueBond: queued(E.issueBond, ['face', 'termTicks', 'couponBp', 'mode']),
  withdrawOffer: queued(E.withdrawOffer, 'id'),
  callBond: queued(E.callBond, 'id', ['credit?']),
  setBondOrder: queued(E.setBondOrder, { is: 'orNull', name: 'order', fields: ['minCouponBp', 'worstGrade', 'minFace', 'maxFace', 'maxTerm', 'limit', 'perIssuer'] }),
  sellHeldBond: queued(E.sellHeldBond, 'id', 'face'),
  goPublic: queued(E.goPublic, ['newShares', 'founderShares']),
  followOn: queued(E.followOn, 'n'),
  sellFounderShares: queued(E.sellFounderShares, 'n'),
  buyback: queued(E.buyback, 'n', 'premium?', ['credit?']),
  repayTakeoverLoan: queued(E.repayTakeoverLoan, 'amount'),
  // The founder and the company as a whole
  renameCompany: queued(E.renameCompany, 'name'),
  enroll: queued(E.enroll, 'domain', 'level?'),
  resetCompany: queued(E.resetCompany, ['give?', 'injection?', { name: 'weights?', fields: ['workforce?', 'footprint?', 'vertical?'] }]),
  // Winds the company up and lets a new founder join, so it waits for the week like a reset
  wipeAccount: queued(E.wipeAccount, ['confirmName']),
  // Between two weeks
  finishNow: immediate(E.finishNow, ['kind', 'id', 'feature?']),
  sourceNow: immediate(E.sourceNow, ['credit?']),
  // The founder's own trades
  buyBond: immediate(E.buyBond, 'id', 'face'),
  sellBond: immediate(E.sellBond, 'id', 'face'),
  buyShares: immediate(E.buyShares, 'key', 'n', ['confirmTakeover?', 'credit?']),
  sellShares: immediate(E.sellShares, 'key', 'n'),
};

export const orderType = (name: string, registry: Registry = ORDER_TYPES): OrderType | undefined => (Object.hasOwn(registry, name) ? registry[name] : undefined);

const plain = (name: Name): string => name.replace(/\?$/, '');
const isObject = (x: unknown): x is Args => typeof x === 'object' && x !== null && !Array.isArray(x);
const read = (from: Args, name: Name): unknown => (Object.hasOwn(from, plain(name)) ? from[plain(name)] : undefined);

/**
 * The described arguments of an order and no others, ready to be stored. Gives a sentence instead when one is missing or is something no
 * order takes. A number too large for JSON is refused here: stored, it would turn into null, which clears a setting.
 */
export function readArgs(type: OrderType, sent: unknown): Args | string {
  if (!isObject(sent)) return 'The arguments of an order come as an object';
  const take = (from: Args, names: Name[]): Args | string => {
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
  return values;
}

/** The arguments as the engine's function takes them. Reads only what is described, whatever else `args` holds. */
export function argList(type: OrderType, args: Args): unknown[] {
  const pick = (from: Args, fields: (Name | Group)[]): Args => {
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

/** Does what an order of this type says. The company's world may be half changed when it throws. */
export const carryOut = (type: OrderType, c: GameState, args: Args): string | null => (type.act as (c: GameState, ...args: unknown[]) => string | null)(c, ...argList(type, args));

/** Carries out a queued order on its company: null, or a sentence on why it was refused. If it throws, the company's world may be half changed and must be thrown away. */
export function applyOrder(c: GameState | undefined, order: { type: string; args: Args }, registry: Registry = ORDER_TYPES): string | null {
  const type = orderType(order.type, registry);
  if (type?.when !== 'queued') return 'There is no such order';
  if (!c) return 'The company is no longer there';
  return carryOut(type, c, order.args);
}
