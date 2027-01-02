/** Nobody gets into debt without being asked: what a player buys at once needs leave to use the credit line, and what the tick buys by itself keeps to a limit. */
import { readdirSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { F, SHARE } from '../src/data/finance.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { Exception, GameState, Paying } from '../src/engine/index.ts';
import { ORDER_TYPES } from '../src/server/orders/registry.ts';
import { engine, fresh, NOT_ORDERS, ORDERS as CASES, researchOnOffer } from './orderCases.ts';

const copy = (s: GameState): GameState => E.cloneWorld(s);
function sound(s: GameState): void {
  for (const c of E.companiesOf(s)) { E.assertBalanced(c.ledger); expect(c.ledger.cash).toBe(c.cf.operating + c.cf.investing + c.cf.financing); }
  E.assertCapitalConserved(s);
  expect(E.findBadNumbers(s)).toEqual([]);
}
/** Sets the company's cash, the difference going to or coming from its owner. */
const setCash = (s: GameState, cash: number): void => { const d = cash - s.ledger.cash; E.post(s.ledger, { cash: d, paidIn: -d }, s.cf, 'financing'); };
const at = (s: GameState, id: ProductId): number => s.facilities.find((f) => f.recipe === id)!.id;
const said = (cents: number): string => `$${Math.ceil(cents / 100).toLocaleString('en-US')}`;

/** The id of the other company. */
const QUIET = 'c2';
/** A founder with buildings, a terminal, a find, a bond and half of another player's company, in a realm of two. */
function makeWorld(): GameState {
  const s = E.newGame(1, { rivals: false, personalCash: 60_000_000_00, injection: 30_000_000_00, spans: 200 }), c = E.blankCompany(s, 'Quiet Co', 'MANUFACTURING_LOGISTICS');
  E.post(c.ledger, { cash: 1_000_000_00, paidIn: -1_000_000_00 }, c.cf, 'financing');
  c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
  s.rivals = [c];
  E.linkRealm(s);
  const good = (n: number): void => { for (let i = 0; i < n; i++) { E.advanceTick(s); E.post(s.ledger, { cash: 1_500_000_00, revenue: -1_500_000_00 }, s.cf, 'operating'); E.payTaxes(s); } };
  for (const id of ['F18', 'M1', 'M17', 'M28'] as const) expect(E.build(s, id, 0, { tenure: 'buy' })).toBeNull();
  for (const f of s.facilities) if (f.machines) E.setMachineWant(s, f.id, Math.min(2, E.machineRoom(f)));
  // Another player's: a computer-run company cannot be taken over. Its founder holds a part, which a takeover pays for in cash.
  c.kind = 'human';
  const x = E.listingOf(s, QUIET)!, theirs = Math.floor(x.shares * 0.3);
  x.held.pool -= theirs; x.held.founder += theirs;
  while (s.tick < 112 || x.held.personal < Math.floor(x.shares / 2)) {
    const n = Math.min(E.roomThisWeek(s, x), Math.floor(x.shares / 2) - x.held.personal);
    if (n > 0) expect(E.buyShares(s, QUIET, n)).toBeNull();
    good(1);
  }
  s.credit = { ...s.credit!, grade: 3, provisional: false };
  const order = { face: 200_000_00, termTicks: F.bondTerms[0], couponBp: E.floorBpOf(s, F.bondTerms[0]) + 25, mode: 'partial' as const };
  expect(E.issueBond(s, order)).toBeNull(); // sold in the next week
  expect(E.openTerminal(s, 'airport', 0)).toBeNull();
  good(5);
  expect(E.surveyLand(s, 0, 'F1')).toBeNull();
  good(4);
  s.credit = { ...s.credit!, grade: 3, provisional: false };
  return s;
}
let world: GameState;
beforeAll(() => { world = makeWorld(); sound(world); });

/** Every order that spends the company's money at once, with the last argument free for the credit allowed. */
const ORDERS: Record<string, (s: GameState, o?: Paying) => string | null> = {
  build: (s, o) => E.build(s, 'M4', 0, { tenure: 'buy', ...o }),
  upgrade: (s, o) => E.upgrade(s, at(s, 'M17'), o),
  addFeature: (s, o) => E.addFeature(s, at(s, 'M17'), 'shipHome', undefined, o),
  automate: (s, o) => E.automate(s, at(s, 'M17'), o),
  switchProduct: (s, o) => E.switchProduct(s, at(s, 'M17'), 'M18', 'pay', o),
  prospect: (s, o) => E.prospect(s, at(s, 'M1'), undefined, o),
  buyPlot: (s, o) => E.buyPlot(s, 0, 'downtown', 5, 'buy', o),
  buyOffer: (s, o) => E.buyOffer(s, s.rivals![0].plots![0].offerId!, o),
  buyResearch: (s, o) => E.buyResearch(s, 'M17', E.keyOf(s.rivals!.find((c) => !c.ai)!), { price: 40_000_00, ...o }),
  surveyLand: (s, o) => E.surveyLand(s, 0, 'M1', 2, o),
  reviewSurvey: (s, o) => E.reviewSurvey(s, E.surveyFinds(s).map((x) => ({ id: x.id, tenure: 'buy' })), o),
  takeListed: (s, o) => E.takeListed(s, s.listed![0].id, 'buy', o),
  openTerminal: (s, o) => E.openTerminal(s, 'airport', 1, { tenure: 'buy', ...o }),
  expandTerminal: (s, o) => E.expandTerminal(s, E.terminalsOf(s)[0].id, 1, 'buy', o),
  openLane: (s, o) => E.openLane(s, 'air', 0, 1, o),
  payTaxes: (s, o) => { if (!s.ledger.taxesDuePriorYear) throw new Error('no tax to pay'); return E.payTaxes(s, o); },
  callBond: (s, o) => E.callBond(s, E.bondsOf(s)[0].id, o),
  buyback: (s, o) => E.buyback(s, 1000 * SHARE, 0.2, o),
  unlistMachines: (s, o) => E.unlistMachines(s, s.usedMachines![0].id, s.facilities.at(-1)!.id, o),
  buyShares: (s, o) => E.buyShares(s, QUIET, 2, { confirmTakeover: true, ...o }),
};
const start = (name: string): GameState => {
  const s = copy(world);
  if (name === 'payTaxes') E.post(s.ledger, { incomeTax: 50_000_00, taxesDuePriorYear: -50_000_00 });
  if (name === 'surveyLand' || name === 'takeListed') expect(E.reviewSurvey(s)).toBeNull(); // passes the finds on, which costs nothing
  if (name === 'unlistMachines') { // only the freight to another city costs anything
    expect(E.build(s, 'M17', 1, { tenure: 'rent' })).toBeNull(); s.facilities.at(-1)!.buildTicksLeft = 0;
    expect(E.listMachines(s, at(s, 'M17'), 1)).toBeNull();
  }
  if (name === 'buyResearch') researchOnOffer(s);
  if (name === 'buyOffer') {
    const c = s.rivals![0];
    expect(E.buyPlot(c, 0, 'outskirts', 20)).toBeNull();
    expect(E.askForPlot(c, c.plots![0].id, 40_000_00)).toBeNull();
  }
  if (name === 'buyback') {
    s.founder!.clearances = ['ipo'];
    expect(E.goPublic(s, { newShares: E.ipoPreview(s, { newShares: 0, founderShares: 0 }).leastNew + 1000 * SHARE, founderShares: 0 })).toBeNull();
    // No tax is owed, which would have to stay in cash.
    E.post(s.ledger, { incomeTax: s.ledger.taxesPayable, taxesPayable: -s.ledger.taxesPayable });
    s.tax.ytdPretax = s.tax.ytdAccrued = 0;
    // The wait after selling shares is over, and the price is the average of the last weeks, whatever cash the company has today.
    const x = E.listingOf(s)!;
    x.lastIssue = x.lastFounderSale = -1000;
    x.history = [{ tick: s.tick, mid: 1_000_00, fair: 0 }];
  }
  return s;
};
/** What an order takes out of a company with money to spare. */
function costOf(name: string): number {
  const s = start(name);
  setCash(s, 1e12);
  expect(ORDERS[name](s), name).toBeNull();
  const deal = name === 'buyShares' ? s.capital!.takeovers!.at(-1)! : null;
  return deal ? deal.cash : 1e12 - s.ledger.cash;
}

describe('what a player buys at once', () => {
  it('is all on the list, and nothing else in the engine draws credit', () => {
    const dir = new URL('../src/engine/', import.meta.url), found: string[] = [], draws: string[] = [];
    for (const file of readdirSync(dir)) {
      const text = readFileSync(new URL(file, dir), 'utf8');
      for (const m of text.matchAll(/^export function (\w+)\(.*(?:Paying|SourceOptions)(?: = \{\}| & \{ price: number \})(?:, \w+[^()]*)?\): (?:Result|string \| null) \{/gm)) found.push(m[1]);
      for (const _ of text.matchAll(/revolver: -(?!l\b)\w/g)) draws.push(file);
    }
    expect(found.filter((x) => !NOT_ORDERS.includes(x)).sort()).toEqual([...Object.keys(ORDERS), 'sourceNow'].sort());
    // borrow; a bond's money at the week's close (and `callBond` behind its check); this helper; a takeover's terms; the tick, which draws the credit allowed to Source Now and settles the week.
    expect(draws.sort()).toEqual(['actions.ts', 'bonds.ts', 'paying.ts', 'takeover.ts', 'tick.ts', 'tick.ts'].sort());
  });

  it('is every order of the server that costs the company money', () => {
    const asks = Object.keys(ORDER_TYPES).filter((n) => ORDER_TYPES[n].args.flat().includes('credit?'));
    expect(asks.sort()).toEqual([...Object.keys(ORDERS), 'sourceNow'].sort());
    // These pay out money there is, and never more: to a lender, to the owners, or to recruit an executive, which is never done on credit.
    const paysOut = ['repay', 'repayTakeoverLoan', 'repayAbsenceLoan', 'payDividend', 'resetCompany', 'wipeAccount', 'setExecLevel'], lost: string[] = [];
    for (const name of Object.keys(ORDER_TYPES)) if (!asks.includes(name)) for (const o of [CASES[name]].flat()) {
      const s = fresh(o), args = o.args(s), cash = s.ledger.cash;
      expect(engine[name](s, ...args), name).toBeNull();
      if (s.ledger.cash < cash) lost.push(name);
      const poor = fresh(o);
      setCash(poor, 0);
      const owed = poor.ledger.revolver, refused = engine[name](poor, ...args);
      if (name !== 'borrow' && refused === null) expect(poor.ledger.revolver, name).toBeGreaterThanOrEqual(owed);
    }
    expect(lost.filter((n) => !paysOut.includes(n))).toEqual([]);
  });

  it.each(Object.keys(ORDERS))('%s asks before it uses credit, and uses only what it needs', (name) => {
    const cost = costOf(name), gap = Math.min(1234_56, Math.floor(cost / 2));
    expect(gap).toBeGreaterThan(0);
    const poor = start(name);
    setCash(poor, cost - gap);
    expect(E.creditAvailable(poor)).toBeGreaterThan(gap + 5000_00);
    for (const o of [undefined, {}, { credit: 0 }, { credit: gap - 1 }]) {
      const s = copy(poor);
      expect(ORDERS[name](s, o)).toBe(`Short ${said(gap)} of cash. Use ${said(gap)} from the credit line, or raise money first.`);
      expect(s).toEqual(poor);
    }
    for (const credit of [-1, 0.5, NaN, Infinity, '5', null]) {
      const s = copy(poor);
      expect(ORDERS[name](s, { credit } as Paying)).toEqual(expect.any(String));
      expect(s).toEqual(poor);
    }
    for (const credit of [gap, gap + 5000_00, 1e13]) {
      const s = copy(poor);
      expect(ORDERS[name](s, { credit })).toBeNull();
      expect(poor.ledger.revolver - s.ledger.revolver).toBe(gap);
      sound(s);
    }
    for (const o of [undefined, { credit: 5000_00 }]) {
      const s = start(name);
      setCash(s, cost);
      const owed = s.ledger.revolver;
      expect(ORDERS[name](s, o)).toBeNull();
      expect(s.ledger.revolver).toBe(owed);
      sound(s);
    }
  });

  it('says so when the credit line cannot cover it either', () => {
    const s = copy(world), line = E.creditAvailable(s);
    setCash(s, 100_00);
    const cost = 100_00 + line + 1_000_000_00, before = copy(s);
    expect(E.payCheck(s, cost, 1e13)).toMatchObject({ ok: false, creditUsed: 0, refusal: `Not enough cash or credit: needs ${said(cost)}` });
    expect(E.pay(s, cost, 1e13)).toMatch(/Not enough/);
    expect(s).toEqual(before);
  });

  it('shows what is short before the press', () => {
    const s = copy(world);
    s.credit!.grade = 3;
    setCash(s, 10_00);
    const line = E.creditAvailable(s), survey = E.surveyCost('M1');
    expect(E.payCheck(s, 110_00)).toEqual({ ok: false, cashShort: 100_00, creditAvailable: line, creditUsed: 0, canIssueBond: true, refusal: 'Short $100 of cash. Use $100 from the credit line, or raise money first.' });
    expect(E.payCheck(s, 110_00, 1000_00)).toMatchObject({ ok: true, creditUsed: 100_00, refusal: null });
    const round = copy(s);
    expect(E.reviewSurvey(s)).toBeNull();
    expect(E.surveyPreview(s, 0, 'M1')).toMatchObject({ cashShort: survey - 10_00, creditAvailable: line, refusal: expect.stringMatching(/^Short/) });
    expect(E.surveyPreview(s, 0, 'M1', 1, { credit: survey })).toMatchObject({ refusal: null, companyCashAfter: 0 });
    const takes = E.surveyFinds(round).map((x) => ({ id: x.id, tenure: 'buy' as const })), land = E.reviewCost(round, takes);
    expect(E.reviewPreview(round, takes)).toMatchObject({ cashShort: land - 10_00, creditAvailable: line, refusal: expect.stringMatching(/^Short/), cost: 0 });
    expect(E.reviewPreview(round, takes, { credit: land })).toMatchObject({ refusal: null, cost: land, companyCashAfter: 0 });
    const find = s.listed![0].id;
    expect(E.listedRefusal(s, find, 'buy')).toMatch(/^Short/);
    expect(E.listedRefusal(s, find, 'buy', { credit: land })).toBeNull();
    const shop = start('buyOffer'), offer = shop.rivals![0].plots![0].offerId!;
    setCash(shop, 10_00);
    expect(E.offerRefusal(shop, offer)).toMatch(/^Short/);
    expect(E.offerRefusal(shop, offer, { credit: 40_000_00 })).toBeNull();
    const own = start('buyback');
    setCash(own, 10_00);
    const tender = E.tenderPreview(own, 10 * SHARE, 0.2);
    expect(tender).toMatchObject({ cashShort: tender.cash - 10_00, refusal: expect.stringMatching(/^Short/) });
    expect(E.tenderPreview(own, 10 * SHARE, 0.2, { credit: tender.cashShort })).toMatchObject({ refusal: null, companyCashAfter: 0 });
    const id = E.bondsOf(s)[0].id, call = E.bondCallPreview(s, id)!;
    expect([call.cashShort, call.fromCredit]).toEqual([call.total - 10_00, 0]);
    expect(call.refusal).toMatch(/^Short/);
    expect(E.bondCallPreview(s, id, { credit: call.cashShort })).toMatchObject({ refusal: null, fromCredit: call.cashShort });
    const t = E.shareOrderPreview(s, QUIET, 2, 'buy').takeover!;
    expect(t.cashShort).toBe(t.fromCredit + t.loan);
    expect(E.buyShares(copy(s), QUIET, 2, { confirmTakeover: true })).toMatch(/^Short/);
    expect(E.buyShares(s, QUIET, 2, { confirmTakeover: true, credit: t.fromCredit })).toBeNull();
    // Nobody lends to a company in default.
    s.credit!.grade = 7;
    expect(E.canIssueBond(s)).toBe(false);
  });
});

/** A steel mill three weeks in, with its machines, nothing in stock, no upkeep to buy, and this much cash. */
function mill(cash: number, autoCredit?: number): GameState {
  const s = E.newGame(1, { autoCredit });
  E.advance(s, 3);
  expect(E.build(s, 'M4', 0)).toBeNull();
  const f = s.facilities[0];
  f.buildTicksLeft = 0; f.machines = [{ n: 3, q: 50, v: 0, d: 0 }]; f.machineWant = 3; f.maintFloor = 0;
  setCash(s, cash);
  return s;
}
const OURS = [/^Buying cut/, /^Automations have used/, /^Wages and other fixed costs/];
const warnings = (s: GameState): (Exception | undefined)[] => OURS.map((re) => s.exceptions.find((x) => re.test(x.text)));
const bought = (s: GameState): number => { const l = s.ledger; return l.inventory + l.cogs; };

describe('what the tick buys by itself', () => {
  it('spends cash only at an allowance of nothing, while wages still come from the line', () => {
    const cash = 1000_00, s = mill(cash, 0), free = mill(cash), wages = s.ledger.wages;
    const line = E.creditAvailable(s);
    E.advanceTick(s); E.advanceTick(free);
    sound(s);
    // The stock bought is what the cash paid for, to the cent or nearly; without a limit the order is filled on credit.
    const w = s.creditWeek!, spent = (s.flows.M1!.bought + s.flows.M1!.imported) > 0 || (s.flows.E4?.imported ?? 0) > 0;
    expect(spent).toBe(true);
    expect(s.inv.M1?.qty ?? 0).toBeLessThan(free.inv.M1!.qty);
    expect(w.auto).toBe(0);
    expect(w.short).toBeGreaterThan(0);
    expect(s.ledger.wages - wages).toBe(E.weeklyWages(s.facilities[0]));
    expect(w.fixed).toBe(-s.ledger.revolver);
    expect(w.fixed).toBeGreaterThan(0);
    expect(w.fixed).toBeLessThan(line);
    expect(s.ledger.overdraft + 0).toBe(0);
    const [cut, used, fixed] = warnings(s);
    expect(cut).toMatchObject({ level: 'bad', role: 'CFO', amount: w.short, text: `Buying cut · ${said(w.short)} short of cash · Steel Mill & Foundry stood idle` });
    expect(cut!.note).toContain('Credit for automations is set to $0');
    // Land is priced again after the companies close, so the line moves a little once the note is written.
    const free0 = Number(/About \$([\d,]+) of the credit line is free/.exec(cut!.note!)![1].replaceAll(',', '')) * 100;
    expect(Math.abs(free0 / E.creditAvailable(s) - 1)).toBeLessThan(0.01);
    expect(used).toBeUndefined();
    expect(fixed).toMatchObject({ level: 'warn', role: 'CFO', amount: w.fixed, text: `Wages and other fixed costs drew ${said(w.fixed)} from the credit line` });
    expect(E.autoCreditView(s)).toEqual({ allowed: 0, drawn: 0, used: null, left: 0, owed: w.fixed, lineFree: E.creditAvailable(s), lastWeek: { short: w.short, auto: 0, fixed: w.fixed } });
    // A company without a limit is told nothing: it plays as it always did.
    expect(warnings(free)).toEqual([undefined, undefined, undefined]);
    expect(free.creditWeek).toBeUndefined();
  });
  it('says by how much buying was cut', () => {
    // Source Now asks for the same stock as the tick, so its price for the whole order, less the cash there was, is what went unbought. The two round a mixed order's price differently, by cents.
    const run = (autoCredit?: number): GameState => { const s = mill(1000_00, autoCredit); E.advanceTick(s); return s; };
    const s = run(0), free = run();
    const order = (['M1', 'E4'] as const).reduce((a, id) => a + E.sourceNowPreview(mill(1e9)).lines.filter((l) => l.product === id).reduce((b, l) => b + l.cost, 0), 0);
    expect(Math.abs(s.creditWeek!.short - (order - 1000_00))).toBeLessThan(1_00);
    expect(bought(free)).toBeGreaterThan(bought(s));
  });
  it('stops at the allowance, and warns on the way', () => {
    const allowed = 3000_00, s = mill(1000_00, allowed);
    E.advanceTick(s);
    sound(s);
    const w = s.creditWeek!;
    expect(w.auto).toBeGreaterThan(0);
    expect(w.auto).toBeLessThanOrEqual(allowed);
    expect(w.auto + w.fixed).toBe(-s.ledger.revolver);
    expect(w.owed).toBe(w.auto);
    expect(w.owed).toBeGreaterThan(K.autoCreditWarn * allowed);
    expect(warnings(s)[1]).toMatchObject({ level: 'warn', role: 'CFO', amount: w.owed, text: `Automations have used ${Math.round((w.owed / allowed) * 100)}% of the credit you allow them` });
    let full = 0;
    for (let i = 0; i < 20; i++) {
      if (s.ledger.cash > 500_00) setCash(s, 500_00);
      // Nothing is paid back here, so what they drew stays theirs. Less than a dollar left buys next to nothing.
      const over = s.creditWeek!.owed >= allowed - 1_00;
      E.advanceTick(s);
      sound(s);
      if (over) { full++; expect(s.creditWeek!.auto).toBeLessThanOrEqual(1_00); }
      expect(s.creditWeek!.owed).toBeLessThanOrEqual(allowed);
    }
    expect(full).toBeGreaterThan(10);
    // Paid down, the line is open to them again.
    setCash(s, 1_000_000_00);
    E.repay(s, 1e12);
    expect(E.autoCreditView(s)).toMatchObject({ allowed, drawn: 0, owed: 0, left: allowed });
  });
  it('counts only what the automations drew: the player\'s own borrowing leaves the allowance alone', () => {
    const allowed = 3000_00, own = 20_000_00, s = mill(1000_00, allowed), free = mill(1000_00, allowed);
    expect(E.borrow(s, own)).toBeNull();
    setCash(s, 1000_00);
    expect(E.creditAvailable(s)).toBeGreaterThan(allowed);
    expect(E.autoCreditView(s)).toMatchObject({ allowed, drawn: 0, used: 0, left: allowed, owed: own });
    E.advanceTick(s); E.advanceTick(free);
    sound(s);
    // The same is bought on credit as in a company that owes nothing.
    expect(s.creditWeek!.auto).toBeGreaterThan(0);
    expect(s.creditWeek!.auto).toBe(free.creditWeek!.auto);
    expect(E.autoCreditView(s)).toMatchObject({ drawn: s.creditWeek!.owed, left: allowed - s.creditWeek!.owed });
    // Wages on the line do not use it up either.
    expect(s.creditWeek!.fixed).toBeGreaterThan(0);
    expect(E.autoCreditView(s).owed).toBe(own + s.creditWeek!.auto + s.creditWeek!.fixed);
  });
  it('opens again as the line is paid down, the player\'s own part first', () => {
    const allowed = 3000_00, own = 20_000_00, s = mill(1000_00, allowed);
    E.borrow(s, own);
    setCash(s, 1000_00);
    E.advanceTick(s);
    const theirs = s.creditWeek!.owed, owed = -s.ledger.revolver;
    setCash(s, owed);
    expect(E.repay(s, owed - theirs)).toBeNull();
    expect(E.autoCreditView(s)).toMatchObject({ drawn: theirs, left: allowed - theirs, owed: theirs });
    expect(E.repay(s, 500_00)).toBeNull();
    expect(E.autoCreditView(s)).toMatchObject({ drawn: theirs - 500_00, left: allowed - theirs + 500_00 });
    // What is paid back stays paid back, also when the player borrows again.
    expect(E.borrow(s, 500_00)).toBeNull();
    expect(E.autoCreditView(s)).toMatchObject({ drawn: theirs - 500_00, owed: theirs });
  });
  it('is not free of charge: a line that works without cash still pays for its power', () => {
    const s = mill(0, 0);
    s.inv.M1 = { qty: 200_000, cost: 0, quality: 50 }; s.inv.E4 = { qty: 200_000, cost: 0, quality: 50 };
    E.advanceTick(s);
    expect(s.flows.M4!.produced).toBeGreaterThan(0);
    expect(s.flows.E3!.bought + s.flows.E3!.imported).toBeGreaterThan(0);
    expect(s.creditWeek!.auto).toBe(0);
    sound(s);
  });
  it('plays the same with an allowance past the whole line as with none set', () => {
    const play = (autoCredit?: number): unknown => {
      const { state: s } = E.runBot('Manager', E.strategies.manager(true), 50, { seed: 1, autoCredit });
      expect(s.ledger.revolver).toBeLessThan(0);
      if (autoCredit !== undefined) expect(s.creditWeek!.short).toBe(0);
      delete s.autoCredit; delete s.creditWeek;
      s.exceptions = s.exceptions.filter((x) => !OURS.some((re) => re.test(x.text)));
      return JSON.parse(JSON.stringify(E.packState(s)));
    };
    expect(play(1e13)).toEqual(play());
  }, 120_000);
});

describe('the setting', () => {
  it('takes whole cents, or null for the whole line', () => {
    const s = E.newGame(1, { rivals: false }), before = copy(s);
    expect(s.autoCredit).toBeUndefined();
    for (const x of [-1, 0.5, NaN, Infinity, '5', undefined]) expect(E.setAutoCredit(s, x as number)).toEqual(expect.any(String));
    expect(s).toEqual(before);
    expect(E.setAutoCredit(s, 5000_00)).toBeNull();
    expect(s.autoCredit).toBe(5000_00);
    expect(E.setAutoCredit(s, null)).toBeNull();
    expect(s).toEqual(before);
  });
  it('is nothing for a new founder after a wipe, is kept through a reset, and is unset in older saves', () => {
    const s = E.newGame(1, { rivals: false });
    expect(E.wipeAccount(s, { confirmName: E.DEFAULT_COMPANY_NAME })).toBeNull();
    expect(s.autoCredit).toBe(K.autoCreditStart);
    expect(E.newGame(1, { rivals: false, autoCredit: K.autoCreditStart }).autoCredit).toBe(0);
    E.setAutoCredit(s, 700_00);
    E.advanceTick(s);
    expect(E.resetCompany(s)).toBeNull();
    expect([s.autoCredit, s.creditWeek]).toEqual([700_00, undefined]);
    const old = E.newGame(1);
    old.schema = 7;
    expect(E.upgradeSave(old).schema).toBe(E.SAVE_SCHEMA);
    expect(old.autoCredit).toBeUndefined();
  });
});
