/** Every order a player can give, with arguments that work, and the small world they work in. `hostile.test.ts` and `orders.test.ts` go through this list. */
import { expect } from 'vitest';
import { F } from '../src/data/finance.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import type { ProductId } from '../src/data/recipes.ts';
import type { Args, OrderType } from '../src/server/orders/registry.ts';

type Act = (s: GameState, ...args: unknown[]) => unknown;
export const engine = E as unknown as Record<string, Act>;

function checkBooks(s: GameState): void {
  for (const c of E.companiesOf(s)) {
    E.assertBalanced(c.ledger);
    if (c.ledger.cash !== c.cf.operating + c.cf.investing + c.cf.financing) throw new Error('Cash and cash flows differ');
  }
  E.assertCapitalConserved(s);
}
/** What is wrong with a state now and over the next weeks, or null. */
export function trouble(s: GameState, weeks: number): string | null {
  try {
    for (let w = 0; ; w++) {
      const bad = E.findBadNumbers(s);
      if (bad.length) return `week ${w}: ${bad.slice(0, 3).join('; ')}`;
      checkBooks(s);
      if (w === weeks) return null;
      E.advanceTick(s);
    }
  } catch (e) { return `throws: ${(e as Error).message}`; }
}
/** A good week: outside income on top of the week's own, and any tax bill paid. */
const goodWeeks = (s: GameState, n: number): void => {
  for (let i = 0; i < n; i++) {
    E.advanceTick(s);
    E.post(s.ledger, { cash: 1_500_000_00, revenue: -1_500_000_00 }, s.cf, 'operating');
    E.payTaxes(s);
  }
};

/** Puts a company's debt past what its rating allows, by a loss the credit line paid for. */
export const overLimit = (s: GameState): void => { const loss = E.debtRoom(s) + 1_00; E.post(s.ledger, { sga: loss, revolver: -loss }, s.cf, 'operating'); expect(E.debtRoom(s)).toBeLessThan(0); };

const rated = (s: GameState): void => { s.credit = { ...s.credit!, grade: 3, provisional: false }; };

export const KINDS: ProductId[] = ['F1', 'M1', 'E3', 'C5', 'M17', 'T11', 'F18', 'M28'];
/**
 * A founder with a building of every sort that has settings, two years of profit, land, a terminal, a lane, a loan and bonds, next to one
 * quiet company that is for sale. One small realm: a week takes about a millisecond.
 */
function makeWorld(): GameState {
  const s = E.newGame(1, { rivals: false, personalCash: 60_000_000_00, injection: 30_000_000_00, spans: 200 });
  const c = E.blankCompany(s, 'Quiet Co', 'MANUFACTURING_LOGISTICS');
  E.post(c.ledger, { cash: 20_000_000_00, paidIn: -20_000_000_00 }, c.cf, 'financing');
  c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
  s.rivals = [c];
  E.linkRealm(s);
  for (const id of KINDS) expect(E.build(s, id, 0)).toBeNull();
  for (const f of s.facilities) if (f.machines) expect(E.setMachineWant(s, f.id, Math.min(2, E.machineRoom(f)))).toBeNull();
  goodWeeks(s, 112);
  s.founder!.clearances = ['ipo'];
  rated(s);
  expect(E.issueBond(c, bond(c))).toBeNull();
  expect(E.issueBond(s, bond(s))).toBeNull();
  goodWeeks(s, 1); // an offer sells in the week after
  expect(s.capital!.bonds.map((b) => b.issuer)).toEqual([QUIET, 'c1']);
  // The company holds a part of the quiet company's bond, bought from the investors at par.
  const lent = s.capital!.bonds[0], part = 50_000_00;
  E.post(s.ledger, { bondsHeld: part, cash: -part }, s.cf, 'investing');
  lent.held.pool -= part; lent.poolCost -= part; lent.held.companies = { [E.keyOf(s)]: part }; s.capital!.pool.cash += part;
  s.bondsOwned = { [lent.id]: { face: part, cost: part } };
  expect(E.buyBond(s, s.capital!.bonds[0].id, 100_000_00)).toBeNull();
  expect(E.buyShares(s, QUIET, 100)).toBeNull();
  expect(E.surveyLand(s, 0, 'F1')).toBeNull();
  goodWeeks(s, 4);
  expect(E.buyPlot(s, 0, 'downtown', 5)).toBeNull();
  expect(E.openTerminal(s, 'airport', 0)).toBeNull();
  goodWeeks(s, 4);
  expect(E.openLane(s, 'air', 0, 1)).toBeNull();
  expect(E.addFeature(s, at(s, 'M17').id, 'shipHome')).toBeNull();
  expect(E.borrow(s, 100_000_00)).toBeNull();
  E.post(s.ledger, { cash: 200_000_00, acquisitionLoan: -200_000_00 }, s.cf, 'financing');
  s.takeoverLoan = { ticksLeft: 100, rate: 0.05 };
  E.lendToAbsent(s, 'debts', 50_000_00, s.tick, 0.08); // from an absence that is over
  rated(s);
  expect(trouble(E.cloneWorld(s), 6)).toBeNull();
  return s;
}
/** The same founder after going public, with the waiting time between share deals over. */
function makeListed(from: GameState): GameState {
  const s = E.cloneWorld(from), shares = E.ipoPreview(s, { newShares: 0, founderShares: 0 }).leastNew + 1000;
  expect(E.goPublic(s, { newShares: shares, founderShares: 0 })).toBeNull();
  goodWeeks(s, F.shareGapWeeks);
  rated(s);
  return s;
}
/** The id of the quiet company in `fresh`. */
export const QUIET = 'c2';
const bond = (c: GameState) => { const o = { face: 200_000_00, termTicks: F.bondTerms[0], couponBp: 0, mode: 'partial' as const }; return { ...o, couponBp: E.bondQuote(c, o).floorBp + 25 }; };
export const at = (s: GameState, id: ProductId) => s.facilities.find((f) => f.recipe === id)!;

export interface Order {
  /** Arguments that work, so that a bad one put in place of any of them gets as far as it can. */
  args: (s: GameState) => unknown[];
  listed?: boolean;
  /** What the world lacks for the order to work. */
  prepare?: (s: GameState) => void;
  /** Any text will do. */
  text?: boolean;
}
const on = (id: ProductId, ...rest: unknown[]): Order => ({ args: (s) => [at(s, id).id, ...rest] });
const welcome = (s: GameState): void => { s.founder!.welcomeUntil = s.tick + 5; };
const putUp = (s: GameState): void => { expect(E.listMachines(s, at(s, 'M17').id, 1)).toBeNull(); };
/** A lab, which the world of `makeWorld` has none of. */
export const LAB: ProductId = 'T14';
const lab = (s: GameState): void => { expect(E.build(s, LAB, 0)).toBeNull(); at(s, LAB).buildTicksLeft = 0; };
/** The same with a product it worked on last week, which its research can be licensed for. */
export const labAtWork = (s: GameState): void => { lab(s); const f = at(s, LAB); f.researching = 'M17'; f.lastUtil = 1; f.laborFill = 1; f.machines = [{ n: E.normalMachines(LAB, 1), q: 50 }]; E.poolMachines(f); };
/** Another player's company that sells its research on a product. */
const withResearch = (s: GameState): GameState => {
  const x = E.joinWorld(s, { name: 'Bright Minds' });
  if (typeof x === 'string') throw new Error(x);
  const c = E.companyById(s, x.companyId)!;
  c.research = { M17: 1 }; E.resettleResearch(E.worldOf(s));
  return c;
};
export const researchOnOffer = (s: GameState): void => { expect(E.offerResearch(withResearch(s), 'M17', 40_000_00)).toBeNull(); };
/** Research of a company that ended, up for auction. */
export const researchLot = (s: GameState): void => { E.auctionResearch(withResearch(s), true); };
const plain = (...args: unknown[]): Order => ({ args: () => args });
/**
 * Every order a player can give. Left out on purpose are arguments that are not the player's to send: `realm` of `callBond` and `sellHeldBond`, `owner` of
 * `buyback` and `forced` of `resetCompany`. A server must not pass those on.
 */
export const ORDERS: Record<string, Order | Order[]> = {
  build: [plain('F18', 0, { district: 'downtown', tenure: 'rent', credit: 1000_00 }), { args: (s) => ['F18', 0, { plotId: s.plots![0].id }] }],
  upgrade: on('F18', { credit: 1000_00 }), automate: on('M17', { credit: 1000_00 }), addFeature: [on('F18', 'computerization', undefined, { credit: 1000_00 }), on('M17', 'machineRoom', 'shipHome')], removeFeature: on('M17', 'shipHome'),
  setMachineWant: on('M17', 1), setMachineLimits: on('M17', { minQ: 20, maxPrice: 5_000_000_00 }), setReplaceBelow: on('M17', 30), replaceMachines: on('M17', 1), sellMachine: [on('M17'), on('M17', 1)], listMachines: on('M17', 1),
  unlistMachines: { args: (s) => [1, at(s, 'M17').id, { credit: 1000_00 }], prepare: putUp }, sellListedNow: { args: () => [1], prepare: putUp },
  switchProduct: [on('M17', 'M18', 'pay', { credit: 1000_00 }), on('M17', 'M18', 'close', { credit: 1000_00 })],
  divest: on('F18', 1), setSoilCare: on('F1', { floor: 0.5, cap: 1000_00, winterFallow: true }), prospect: [on('M1'), on('M1', true, { credit: 1000_00 })], setPeaker: on('E3', true, 5000),
  setResearch: [{ args: (s) => [at(s, LAB).id, 'M17'], prepare: lab }, { args: (s) => [at(s, LAB).id, null], prepare: (s) => { lab(s); expect(E.setResearch(s, at(s, LAB).id, 'M17')).toBeNull(); } }],
  setRoyalty: { args: () => ['M17', 500], prepare: labAtWork }, setLicenceLimits: [plain('M17', { maxRoyalty: 500, minQuality: 40 }), plain('C5', { maxRoyalty: 5 })],
  offerResearch: { args: () => ['M17', 500_000_00], prepare: (s) => { s.research = { M17: 1 }; } },
  buyResearch: { args: (s) => ['M17', E.keyOf(s.rivals!.find((c) => !c.ai)!), { price: 40_000_00, credit: 1000_00 }], prepare: researchOnOffer },
  bidResearch: { args: (s) => [s.researchLots![0].id, s.researchLots![0].least + 1], prepare: researchLot },
  configure: [...['F18', 'M17', 'F1', 'C5'].map((id) => on(id as ProductId, { staffPct: 90, stance: 'elite', paused: false, maintFloor: 0.8, useOptional: id === 'F1' })), { args: (s) => [at(s, 'M21').id, { useOptional: true }], prepare: (s) => { expect(E.build(s, 'M21', 0)).toBeNull(); } }],
  setSaas: on('T11', 20), setClearance: on('C5', 40), setCityAskOffset: plain('F18', 0, 0.05),
  setAskPrice: [plain('F18', 5000), plain('M17', 5000)], setAskOffset: [plain('F18', 0.02), plain('M17', 0.02)], setParWeeks: plain('M17', 3),
  setStockTarget: [plain('C5', 'M22', { min: 1000, max: 20_000 }), plain('F18', 'F8', { min: 0, max: 5000 })], setStockAuto: [plain(true), plain(false)],
  setBuyLimit: [plain('M17', 'M4', { maxPrice: 1000, minQ: 20 }), plain('C5', 'M17', { maxPrice: 1000, minQ: 20 })], setStockWeeks: plain('M17', 3),
  setShelf: [plain('M17', { markup: 0.3 }), plain('M17', { price: 9000 })], setMarketing: plain('M17', 500_00), setDirect: plain('M17', { on: true, markup: 0.3 }),
  setSell: plain('M17', true), setAllowImport: plain('M17', true),
  setAutoCredit: plain(1000_00), borrow: plain(1000_00), repay: plain(1000_00), inject: [plain(1000_00), { args: () => [100_000_00], listed: true }], payDividend: [plain(1000_00), { args: () => [1000_00], listed: true }],
  payTaxes: { args: () => [{ credit: 1000_00 }], prepare: (s) => { E.post(s.ledger, { incomeTax: 1000_00, taxesDuePriorYear: -1000_00 }); } },
  renameCompany: { args: () => ['Some Name'], text: true },
  buyPlot: [plain(0, 'downtown', 5, 'buy', { credit: 1000_00 }), plain(0, 'downtown', 5, 'rent')], sellPlot: { args: (s) => [s.plots![0].id] },
  // The world has a round that waits for its review, which has to be closed before the next.
  surveyLand: { args: () => [0, 'M1', 2, { credit: 1000_00 }], prepare: (s) => { E.reviewSurvey(s); } },
  reviewSurvey: (['buy', 'rent'] as const).map((tenure) => ({ args: (s) => [s.surveys!.map((x) => ({ id: x.id, tenure })), { credit: 1000_00 }] })),
  takeListed: (['buy', 'rent'] as const).map((tenure) => ({ args: (s) => [s.listed![0].id, tenure, { credit: 1000_00 }], prepare: (s) => { E.reviewSurvey(s); } })),
  askForPlot: { args: (s) => [s.plots![0].id, 50_000_00] },
  buyOffer: { args: (s) => [s.rivals![0].plots![0].offerId, { credit: 1000_00 }], prepare: (s) => { const c = s.rivals![0]; expect(E.buyPlot(c, 0, 'outskirts', 20)).toBeNull(); expect(E.askForPlot(c, c.plots![0].id, 40_000_00)).toBeNull(); } },
  openTerminal: [plain('airport', 1, { levels: 2, tenure: 'rent' }), plain('airport', 1, { levels: 2, tenure: 'buy', credit: 1000_00 })],
  expandTerminal: { args: (s) => [E.terminalsOf(s)[0].id, 2, 'rent', { credit: 1000_00 }] }, closeTerminal: { args: (s) => [E.terminalsOf(s)[0].id] },
  openLane: plain('air', 0, 2, { credit: 1000_00 }), closeLane: { args: (s) => [E.lanesOf(s)[0].id] },
  issueBond: { args: (s) => [bond(s)] }, callBond: { args: (s) => [s.capital!.bonds[1].id, { credit: 1000_00 }] },
  setBondOrder: { args: () => [{ minCouponBp: 100, worstGrade: 5, minFace: 0, maxFace: 1_000_000_00, maxTerm: F.bondTerms[1], limit: 500_000_00, perIssuer: 200_000_00 }] },
  withdrawOffer: { args: (s) => [s.capital!.offers![0].id], prepare: (s) => { expect(E.issueBond(s, bond(s))).toBeNull(); } },
  sellHeldBond: { args: (s) => [s.capital!.bonds[0].id, 1000_00] },
  buyBond: { args: (s) => [s.capital!.bonds[0].id, 1000_00] }, sellBond: { args: (s) => [s.capital!.bonds[0].id, 1000_00] },
  buyShares: plain(QUIET, 100, { confirmTakeover: true, credit: 1000_00 }), sellShares: plain(QUIET, 50),
  goPublic: { args: (s) => [{ newShares: E.ipoPreview(s, { newShares: 0, founderShares: 0 }).leastNew + 1000, founderShares: 10 }] },
  followOn: { args: () => [1000], listed: true }, sellFounderShares: { args: () => [1000], listed: true }, buyback: { args: () => [100, 0.2, { credit: 1000_00 }], listed: true },
  enroll: plain('MANUFACTURING_LOGISTICS', 1), setExecLevel: plain('COO', 1), repayTakeoverLoan: plain(1000_00), repayAbsenceLoan: plain(1000_00),
  finishNow: [{ args: (s) => [{ kind: 'feature', id: at(s, 'M17').id, feature: 'shipHome' }], prepare: welcome }, { args: (s) => [{ kind: 'building', id: at(s, 'F18').id }], prepare: (s) => { welcome(s); at(s, 'F18').buildTicksLeft = 3; } }, { args: (s) => [{ kind: 'survey', id: s.surveys![0].id }], prepare: (s) => { welcome(s); s.surveys![0].ticksLeft = 3; } }],
  sourceNow: [plain({ credit: 1000_00 }), { args: () => [], prepare: (s) => { welcome(s); at(s, 'M17').machineWant = 3; } }],
  wipeAccount: [plain({ confirmName: E.DEFAULT_COMPANY_NAME }), { args: () => [{ confirmName: E.DEFAULT_COMPANY_NAME }], listed: true }],
  resetCompany: plain({ give: 0.5, weights: { workforce: 1, footprint: 2, vertical: 3 }, injection: 100_000_00 }),
};
/** Orders that may not follow another one that still waits: sent after it they would hit the company it starts. `says` is what the player reads. */
export const NOT_AFTER = [
  { order: 'resetCompany', waits: 'resetCompany', says: 'A close is already waiting for this company' },
  { order: 'resetCompany', waits: 'wipeAccount', says: 'Starting over completely is already waiting for this company' },
  { order: 'wipeAccount', waits: 'wipeAccount', says: 'Starting over completely is already waiting for this company' },
];
/** What a hostile or an old page may send as the `life` of the company that `resetCompany` or `wipeAccount` is for (`mine`, as it was served); undefined leaves it out. `says` is what the player reads. */
export const BAD_LIVES = (mine: string, others: string): { life: unknown; code: string; says: string }[] => [
  ...[mine.replace(/\d+$/, (n) => String(Number(n) + 1)), `${mine} `.trim() + '0', mine.replace(/-.*/, ''), mine.toUpperCase(), others, 'constructor', '-'].map((life) => ({ life, code: 'order_refused', says: 'This order was for another company, not the one you have now' })),
  ...['', `${mine} `, `${mine}'--`, 'x'.repeat(41), 0, null, true, {}, [mine], -1].map((life) => ({ life, code: 'bad_arguments', says: '"life" cannot be read' })),
  { life: undefined, code: 'bad_arguments', says: 'Reload the page and try again: this order does not say which company it is for' },
];
/** What only the server orders, for players who stay away (`SYSTEM_ORDERS`). Called on the world, with a company nobody depends on. */
export const SYSTEM_CASES: Record<string, Order> = {
  freezeCompany: { args: (s) => [E.humansOf(s).at(-1)!.id], prepare: (s) => { E.joinWorld(s, { name: 'Gone Fishing' }); } },
  wakeCompany: { args: (s) => [E.humansOf(s).at(-1)!.id], prepare: (s) => { const c = E.joinWorld(s, { name: 'Gone Fishing' }); if (typeof c !== 'string') E.freezeCompany(s, c.companyId); } },
};
/** Exports with the shape of an order that only other engine code calls, or that only answer a question. */
export const NOT_ORDERS = ['absenceOff', 
  'companyNameRefusal', 'humanNameRefusal', 'landError', 'takeoverRefusal', 'dividendRefusal', 'bidRefusal', 'bondOrderRefusal', 'offerRefusal', 'askRefusal', 'surveyBlock',
  'buyFromCompany', // the sale itself, between two companies the engine has looked up; a player names the offer in `buyOffer`
  'injectForShares', 'payDividendProRata', // steps of `inject` and `payDividend`, which check the amount
  'pay', // the step of every purchase that moves the money; the orders check the credit allowed
  'sellToBidder', // off (`F.aiTakeovers`); tested by itself below
];

let world: GameState | null = null, listed: GameState | null = null;
/** A world of its own in which the order's arguments work. */
export const fresh = (o: Order): GameState => {
  world ??= makeWorld();
  if (o.listed) listed ??= makeListed(world);
  const s = E.cloneWorld(o.listed ? listed! : world);
  o.prepare?.(s);
  return s;
};
/** The arguments of a call as a client would name them. `life`: the company that an order which ends one is for, here the first of a fresh world. */
export function named(type: OrderType, list: unknown[], life = 'c1-0'): Args {
  const out: Args = type.life ? { life } : {};
  type.args.forEach((a, i) => { if (list[i] !== undefined) Object.assign(out, typeof a === 'string' ? { [a.replace('?', '')]: list[i] } : Array.isArray(a) ? list[i] : { [a.name.replace('?', '')]: list[i] }); });
  return out;
}
