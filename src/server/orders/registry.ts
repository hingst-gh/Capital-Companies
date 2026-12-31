/**
 * What a player may order. An order arrives as a name and a plain object of named arguments; the list the engine's function takes is
 * put together here, from the arguments described below and nothing else. So the arguments that are the engine's own cannot be sent:
 * `forced` of `resetCompany`, `budget` of `issueBond` and `owner` of `buyback`. The values are the engine's to check.
 */
import * as E from '../../engine/index.ts';
import type { GameState } from '../../engine/index.ts';

/** A named value. A question mark after the name says that it can be left out. */
type Name = string;
/** An object of named values inside a settings object. */
interface Group { name: Name; fields: Name[] }
/** One argument of the engine's function: a value by itself, or a settings object that takes its fields from the order's arguments. */
export type Arg = Name | (Name | Group)[];
export type Args = Record<string, unknown>;

export interface OrderType {
  /** `queued` orders wait for the week to be resolved; `immediate` ones are the founder's own trades, which happen at once. */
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
  build: queued(E.build, 'recipe', 'city?', ['district?', 'tenure?', 'plotId?']),
  upgrade: queued(E.upgrade, 'id'),
  automate: queued(E.automate, 'id'),
  addFeature: queued(E.addFeature, 'id', 'feature', 'replace?'),
  removeFeature: queued(E.removeFeature, 'id', 'feature'),
  divest: queued(E.divest, 'id', 'count?'),
  configure: queued(E.configure, 'id', ['staffPct?', 'stance?', 'paused?', 'maintFloor?', 'useOptional?']),
  setSoilCare: queued(E.setSoilCare, 'id', ['floor?', 'cap?', 'winterFallow?']),
  prospect: queued(E.prospect, 'id', 'auto?'),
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
  buyPlot: queued(E.buyPlot, 'city', 'district', 'units', 'tenure?'),
  sellPlot: queued(E.sellPlot, 'id'),
  surveyLand: queued(E.surveyLand, 'city', 'id'),
  claimSurvey: queued(E.claimSurvey, 'surveyId', 'tenure?'),
  dropSurvey: queued(E.dropSurvey, 'surveyId'),
  openTerminal: queued(E.openTerminal, 'kind', 'city', ['levels?', 'tenure?', 'plotId?']),
  expandTerminal: queued(E.expandTerminal, 'id', 'levels?', 'tenure?'),
  closeTerminal: queued(E.closeTerminal, 'id'),
  openLane: queued(E.openLane, 'mode', 'a', 'b'),
  closeLane: queued(E.closeLane, 'id'),
  // The company's money
  borrow: queued(E.borrow, 'amount'),
  repay: queued(E.repay, 'amount'),
  payTaxes: queued(E.payTaxes),
  inject: queued(E.inject, 'amount'),
  payDividend: queued(E.payDividend, 'amount'),
  issueBond: queued(E.issueBond, ['face', 'termTicks', 'couponBp', 'mode']),
  callBond: queued(E.callBond, 'id'),
  goPublic: queued(E.goPublic, ['newShares', 'founderShares']),
  followOn: queued(E.followOn, 'n'),
  sellFounderShares: queued(E.sellFounderShares, 'n'),
  buyback: queued(E.buyback, 'n', 'premium?'),
  repayTakeoverLoan: queued(E.repayTakeoverLoan, 'amount'),
  // The founder and the company as a whole
  renameCompany: queued(E.renameCompany, 'name'),
  enroll: queued(E.enroll, 'domain', 'level?'),
  resetCompany: queued(E.resetCompany, ['give?', 'injection?', { name: 'weights?', fields: ['workforce?', 'footprint?', 'vertical?'] }]),
  // The founder's own trades
  buyBond: immediate(E.buyBond, 'id', 'face'),
  sellBond: immediate(E.sellBond, 'id', 'face'),
  buyShares: immediate(E.buyShares, 'key', 'n', ['confirmTakeover?']),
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
  const all = type.args.flat(), values = take(sent, all.filter((a) => typeof a === 'string'));
  if (typeof values === 'string') return values;
  for (const g of all) {
    if (typeof g === 'string') continue;
    const v = read(sent, g.name);
    if (v === undefined && g.name.endsWith('?')) continue;
    const inner = isObject(v) ? take(v, g.fields) : `"${plain(g.name)}" cannot be read`;
    if (typeof inner === 'string') return inner;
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
  return type.args.map((a) => (typeof a === 'string' ? read(args, a) : pick(args, a)));
}

/** Carries out a queued order on its company: null, or a sentence on why it was refused. If it throws, the company's world may be half changed and must be thrown away. */
export function applyOrder(c: GameState | undefined, order: { type: string; args: Args }, registry: Registry = ORDER_TYPES): string | null {
  const type = orderType(order.type, registry);
  if (type?.when !== 'queued') return 'There is no such order';
  if (!c) return 'The company is no longer there';
  return (type.act as (c: GameState, ...args: unknown[]) => string | null)(c, ...argList(type, order.args));
}
