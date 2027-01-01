/**
 * Does taking over another player's company ever pay? Usage: node scripts/takeover-study.ts [switches]
 * `switches` prints the older, longer table of what each single rule costs the buyer.
 * A report only: it changes no rule. Some rules are switched off in this process, one at a time, to see what each costs the buyer.
 *
 * Two companies are grown for four years by the manager bot in two copies of one realm. The second is then moved into the
 * first one's realm to stand for another player's. From the same week the buyer does one of these:
 *  (a)  its founder buys just over half of the target on the market, which sets off the takeover, and pays the entry tax on it;
 *  (a0) the same with the entry tax handed back: the rule as it was before there was one;
 *  (a2) a rule that does not exist: the buyer's company buys the founder's shares of the target from them at what they paid, so no
 *       personal money goes in and no entry tax is due (`companyBuysStake`);
 *  (b)  new buildings of the target's kinds, for the company cash and new debt of (a) and as much of the stake's price as the
 *       founder can put in free of entry tax; the rest stays in their pocket;
 *  (bx) the same, but the founder puts the whole price of the stake in and pays the entry tax;
 *  (b2) new buildings for the company cash and new debt of (a2), with no personal money;
 *  (c)  nothing.
 * The founder holds the same personal cash at the start in all of them. What is compared is their net worth, before any exit tax.
 * After that nobody expands. Everyone sets staff and prices as the bot does, pays taxes, and after half a year pays debt off
 * with spare cash. The target is not in the realm in (b) and (c); companies this small hardly move its prices.
 */
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { K } from '../src/data/constants.ts';
import { F, GRADE_NAMES, SHARE } from '../src/data/finance.ts';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { isStore } from '../src/data/retail.ts';
import { buildingTypeOf } from '../src/data/shells.ts';
import { addFeature, build, divest, inject, nextBuildCost, payTaxes, repay } from '../src/engine/actions.ts';
import { runBot, strategies } from '../src/engine/bots.ts';
import { buyShares } from '../src/engine/brokerage.ts';
import { assertCapitalConserved, ensureCapital } from '../src/engine/capital.ts';
import { automationOf, complexity, creditAvailable, debtRoom, estimate, featureFits, featureSlots, founderNetWorth, netPpe, normalMachines } from '../src/engine/company.ts';
import { keyOf, rerate, yearEbit } from '../src/engine/credit.ts';
import { shelfStockCost } from '../src/engine/economy.ts';
import { entryFree, entryTax } from '../src/engine/founderTax.ts';
import { equity, netIncome, post } from '../src/engine/ledger.ts';
import { isCrop, isExtraction } from '../src/engine/physical.ts';
import { resetPreview } from '../src/engine/progression.ts';
import { cloneWorld, computersOf, nameOf } from '../src/engine/realm.ts';
import { averageMid, fairValue, listingOf, reprice } from '../src/engine/shares.ts';
import { SPANS, baseCap } from '../src/engine/skills.ts';
import { wholeLine } from '../src/engine/paying.ts';
import { blankCompany } from '../src/engine/state.ts';
import type { GameState } from '../src/engine/state.ts';
import { buyoutFunds, repayTakeoverLoan } from '../src/engine/takeover.ts';
import { advanceTick } from '../src/engine/tick.ts';

const YEAR = K.ticksPerYear, GROW = 4 * YEAR, AFTER = 10, NAME = 'Target Co';
const SEEDS = [1, 2, 3];
/** Who holds the target: its founder this part, investors the rest, of which the buyer's founder buys just over half of the company. */
const FOUNDER = 0.4;
/** Founder money added in every case, so that they can pay for half of the target and the entry tax on it. What is not used lies idle. */
const EXTRA = 1_000_000_00, RICH = 20_000_000_00;
type Arm = 'a' | 'a0' | 'a2' | 'b' | 'bx' | 'b2' | 'c';
/** `oldLoad`: Complexity counted as before PR 88, the founder's skills too. `oldSkills`: the skills that fitted the old count, under today's.
 * `used`: the founder has already put in all they may untaxed. Room comes from skill here, and a founder with that much skill has a large free amount, so otherwise a buyer with room pays no entry tax. */
type Off = 'used' | 'oldLoad' | 'oldSkills' | '' | 'premium' | 'stake' | 'goodwill' | 'interest' | 'overhead' | 'dilution' | 'return' | 'all' | 'trim';
/** `k` is the target's price as a part of its equity; 0 takes the price the engine gives it. `trim`: the buyer sells its poorest buildings after the deal until the load fits. */
interface Job { /** A founder with $20M and a target several times the buyer's size. */ rich?: boolean; seed: number; roomy: boolean; k: number; premium: number; arm: Arm; off: Off }
interface Facts { buyer: number; cap: number; book: number; fair: number; average: number; ret: number; buyerFair: number; before: number; after: number; kinds: string }
/** The deal as the arm made it. `bill`: what the buyer's company paid, `funds`: what a private company in its place could pay at most, `put`: personal money that went into the company. */
interface Paid { stake: number; put: number; tax: number; premium: number; debt: number; was: string; grade: string; bill: number; funds: number; /** What the rating leaves to borrow once the deal is done; below 0 the company owes more than its rating allows. */ over: number; assumed: number; load: number; free: number }
interface Out { paid: Paid; /** What the founder walks away with if they reset at the end, after the exit tax. */ exit: number; worth: number[]; money: number; spent: number; profit: number[]; load: number[]; loan: number; credit: number; goodwill: number; left: string; facts: Facts }

const grown = new Map<number, [GameState, GameState]>();
function pair(seed: number): [GameState, GameState] {
  if (!grown.has(seed)) grown.set(seed, [
    runBot('buyer', strategies.manager(false, (id) => !isStore(id)), GROW, { seed }).state,
    runBot('target', strategies.manager(false, (id) => id.startsWith('F')), GROW, { seed }).state,
  ]);
  return grown.get(seed)!;
}
const big = new Map<number, GameState>();
/** A target several times the buyer's size: a founder with far more skill who put $8M in. */
function bigTarget(seed: number): GameState {
  if (!big.has(seed)) big.set(seed, runBot('target', strategies.manager(false, (id) => !isStore(id)), GROW, { seed, personalCash: 8_060_000_00, injection: 8_000_000_00, spans: 60 }).state);
  return big.get(seed)!;
}
const LOAD = { cuPerExtraProduct: K.cuPerExtraProduct, cuPerExtraSpecialization: K.cuPerExtraSpecialization, cuPerExtraBuildingType: K.cuPerExtraBuildingType, cuFurtherStepRise: K.cuFurtherStepRise };
/**
 * Makes `complexity` count a company with these products as it did before PR 88: 8 for each production step after the first and 1.5 for each further
 * product inside a step. The old sum has no setting today, so the charge per building type is set to what gives the same total for this very list.
 */
function oldLoad(ids: string[]): void {
  const all = [...new Set(ids)] as ProductId[], steps = new Set(all.map((id) => RECIPES[id].tier)).size, types = new Set(all.map(buildingTypeOf)).size, lines = new Set(all.map((id) => buildingTypeOf(id) + '|' + RECIPES[id].tier)).size;
  const was = 8 * (steps - 1) + 1.5 * (all.length - steps), flat = lines > 1 ? 1.5 : all.length > types ? was / (all.length - types) : 0;
  Object.assign(K, { cuPerExtraProduct: flat, cuPerExtraSpecialization: flat, cuPerExtraBuildingType: lines > 1 ? (was - flat * (all.length - types)) / (lines - 1) : 0, cuFurtherStepRise: 0 });
}
/** What a company's buildings and stock earned in the last year after tax, on what they stand at in the books. */
const returnOf = (c: GameState): number => (yearEbit(c) * (1 - K.corpTaxRate)) / (netPpe(c) + c.ledger.inventory);

/** What the takeover rule makes of a company on its own books: the higher of its value today and its 12-week average. */
const ownListing = (c: GameState) => c.capital!.listings.find((x) => x.key === keyOf(c))!;
const averageOf = (c: GameState): number => Math.round(averageMid(ownListing(c)) * (ownListing(c).shares / SHARE));
const marketOf = (c: GameState): number => Math.max(ownListing(c).fair, averageOf(c));
/** Sells the building that is estimated to earn least on its cost, one after another, until the load fits. */
function trim(s: GameState): void {
  while (complexity(s).ratio > 1 && s.facilities.length > 1) {
    const earns = (f: GameState['facilities'][number]) => estimate(s, f.recipe, f.level, f.staffPct, false, automationOf(f), f.city, undefined, f.land ? { district: f.land.district, tenure: 'rent' } : {}).afterTax / Math.max(1, f.book - f.accumDep);
    const worst = s.facilities.filter((f) => f.buildTicksLeft === 0).sort((a, b) => earns(a) - earns(b))[0], wrong = worst ? divest(s, worst.id) : 'nothing to sell';
    if (wrong) throw new Error(wrong);
  }
}

/** Moves the target into the buyer's realm at a value of `k` times its equity. */
function moveIn(s: GameState, from: GameState, k: number): GameState {
  const t = cloneWorld(from), c = blankCompany(s, NAME, 'AGRICULTURE_FOOD');
  Object.assign(c, { ledger: t.ledger, cf: t.cf, facilities: t.facilities, nextFacilityId: t.nextFacilityId, inv: t.inv, invAt: t.invAt, policy: t.policy, flows: t.flows, tax: t.tax, taxLoan: t.taxLoan, history: t.history, credit: t.credit, brand: t.brand, wip: t.wip, lastLocal: t.lastLocal, stockBySales: t.stockBySales });
  if (t.ledger.land || t.haul?.lanes.some((d) => d.owner === keyOf(t))) throw new Error('the target must rent its land and own no lanes');
  c.kind = 'human';
  s.rivals!.push(c);
  ensureCapital(s);
  // Its price follows its earnings on record, so a record is written that gives the price wanted.
  const x = listingOf(s, keyOf(c))!, op = netPpe(c) + c.ledger.inventory, want = (k || marketOf(from) / equity(c.ledger)) * equity(c.ledger);
  let lo = -op, hi = op;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    x.results = Array.from({ length: F.valueMonths }, () => ({ earned: (mid * K.ticksPerMonth) / YEAR, assets: op }));
    if (fairValue(c, x) < want) lo = mid; else hi = mid;
  }
  if (Math.abs(fairValue(c, x) / want - 1) > 0.001) throw new Error(`no price of ${k} times equity`);
  x.held.founder = Math.floor(x.shares * FOUNDER); x.held.pool = x.shares - x.held.founder;
  x.history = [];
  return c;
}
/** Buys half of the target a tenth a week, with the price settling in between, then the share that sets off the takeover. No time passes. */
function buyStake(s: GameState): void {
  const target = computersOf(s).find((c) => nameOf(c) === NAME)!, x = listingOf(s, keyOf(target))!, half = Math.floor(x.shares / 2);
  listingOf(s)!.public = true; // the deal studied here is the one paid in shares, which only a public company may make (plan, section 18)
  while (x.held.personal <= half) {
    delete x.bought;
    const n = Math.min(Math.floor(F.buyPerTick * x.shares), half - x.held.personal) || 1, wrong = buyShares(s, keyOf(target), n, { confirmTakeover: true, ...wholeLine(s) });
    if (wrong) throw new Error(wrong);
    if (!computersOf(s).includes(target)) return;
    x.pressure *= 1 - F.pressureDecay;
  }
}
/** Hands the founder back the entry tax that the deal took, and takes the stake off what counts as put in. */
function refundTax(s: GameState, was: GameState): number {
  const run = s.founder!.run, old = was.founder!.run, tax = (run.entryTaxPaid ?? 0) - (old.entryTaxPaid ?? 0);
  s.personal.cash += tax; run.putIn = old.putIn; run.entryTaxPaid = old.entryTaxPaid;
  if (s.gov) s.gov.taxesReceived -= tax;
  return tax;
}
/**
 * Turns a closed deal into (a2): the buyer's company pays its founder what the stake cost them, and the founder gets no new shares for it.
 * `was` is the realm before the deal. The money comes from the company's cash, then its credit line, then the acquisition loan, as if
 * it had been on the bill of the deal. What the stake cost above the takeover price becomes goodwill. Investors keep the shares they got.
 */
function companyBuysStake(s: GameState, was: GameState, cost: number): { cash: number; credit: number; loan: number; bill: number } {
  const d = s.capital!.takeovers!.at(-1)!, y = listingOf(s)!, l = s.ledger, { founder: fresh, pool } = d.newShares;
  if (d.newShares.personal || d.newShares.others || d.newShares.gov) throw new Error('only the founder and investors may have got new shares');
  refundTax(s, was);
  s.personal.cash += cost; s.personal.invested -= cost;
  y.shares -= fresh; y.held.founder -= fresh;
  // What the founder's shares were booked at when they were exchanged, and the bill with their price on it.
  const exact = Math.round((d.exchanged * fresh) / (fresh + pool)), bill = d.toFounder + cost;
  const cash = Math.min(bill, Math.max(0, was.ledger.cash)), credit = Math.min(bill - cash, creditAvailable(was)), loan = bill - cash - credit, more = credit + loan - d.credit - d.loan;
  post(l, { paidIn: exact, goodwill: cost - exact, cash: -cost }, s.cf, 'investing');
  post(l, { cash: more, revolver: d.credit - credit, acquisitionLoan: d.loan - loan }, s.cf, 'financing');
  if (l.goodwill < 0) throw new Error('the stake cost less than the takeover price');
  if (loan) s.takeoverLoan = { ticksLeft: F.acquisitionTicks, rate: d.rate };
  s.goodwillWeekly = Math.ceil(l.goodwill / F.goodwillTicks);
  // The rating is worked out once, from where it stood before the deal, with all of the debt.
  s.merged!.at(-1)!.interest += more * d.rate;
  s.credit = { ...cloneWorld(was).credit!, scored: true };
  rerate(s, s.tick);
  reprice(s, y);
  assertCapitalConserved(s);
  return { cash, credit, loan, bill };
}
const scaleSkills = (s: GameState, by: number): void => { for (const k of SPANS) s.founder!.skills[k] *= by; s.founder!.run.startSkills = { ...s.founder!.skills }; s.founder!.run.restSkills = { ...s.founder!.skills }; };
/** Changes the founder's skills until the company's load is `want` of the cap. */
function setLoad(s: GameState, want: number, load: () => number = () => complexity(s).ratio): void {
  for (let i = 0; i < 40; i++) scaleSkills(s, load() / want);
}

/** The bot's staffing, pricing and upkeep with no expansion: it cannot see the company's cash, so it finds nothing it can afford. */
const hands = strategies.manager(false, () => false);
function week(s: GameState, settle: boolean): void {
  if (s.ledger.taxesDuePriorYear < 0 && s.tax.graceTicksLeft <= 2) payTaxes(s, wholeLine(s));
  const { cash } = s.ledger;
  s.ledger.cash = 0; hands(s); s.ledger.cash = cash;
  for (const f of s.facilities) if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, normalMachines(f.recipe, f.level));
  // As the bot's own runner does: ship to homes, hold the soil, find the next deposit in time.
  for (const f of s.facilities) {
    if (f.features && f.buildTicksLeft === 0 && featureFits(f.recipe, 'shipHome') && !f.features.some((x) => x.id === 'shipHome') && f.features.length < featureSlots(f.level)) addFeature(s, f.id, 'shipHome', undefined, wholeLine(s));
    if (isCrop(f.recipe)) f.soilFloor ??= f.site;
    if (isExtraction(f.recipe)) f.autoProspect ??= true;
  }
  const spare = () => s.ledger.cash - 75_000_00 + s.ledger.taxesPayable + s.ledger.taxesDuePriorYear;
  if (settle && spare() > 0 && s.ledger.revolver < 0) repay(s, spare());
  if (settle && spare() > 0 && s.ledger.acquisitionLoan < 0) repayTakeoverLoan(s, spare());
  advanceTick(s);
}

function run(job: Job): Out {
  const mine = pair(job.seed)[0], theirs = job.rich ? bigTarget(job.seed) : pair(job.seed)[1], s = cloneWorld(mine), off = (x: Off) => job.off === x || job.off === 'all';
  const ids = (c: GameState) => c.facilities.map((f) => f.recipe as string), both = [...ids(mine), ...ids(theirs)];
  /** Counts the load by the old rule, for a company with these products, where the job asks for it. */
  const count = (list: string[], skills = false): void => { if (job.off === 'oldLoad' || (skills && job.off === 'oldSkills')) oldLoad(list); else Object.assign(K, LOAD); };
  s.personal.cash += job.rich ? RICH - s.personal.cash : EXTRA;
  F.controlPremium = off('premium') ? 0 : job.premium;
  F.goodwillTicks = off('goodwill') ? Infinity : 480;
  F.shareHalfSpread = off('stake') ? 0 : 0.01; F.shareImpact = off('stake') ? 0 : 0.5;
  // The deal itself, on a copy: (b) spends the same money, and the skills of a buyer with room are set by the load after it.
  const taxed = (r: GameState) => r.founder!.run.entryTaxPaid ?? 0;
  const deal = (r: GameState) => {
    moveIn(r, theirs, job.k);
    const was = cloneWorld(r);
    buyStake(r);
    const tax = taxed(r) - taxed(was);
    return { d: r.capital!.takeovers!.at(-1)!, tax, stake: was.personal.cash - r.personal.cash - tax, was };
  };
  count(ids(mine), true);
  setLoad(s, 1);
  count(both, true);
  if (job.roomy || off('overhead')) { const t = cloneWorld(s); deal(t); setLoad(t, off('overhead') ? 0.3 : 0.95); scaleSkills(s, t.founder!.skills.workforce / s.founder!.skills.workforce); }
  if (job.off === 'used') s.founder!.run.putIn = Math.ceil(entryFree(s));
  count(ids(mine));
  const before = complexity(s).ratio;
  count(both);
  const try1 = cloneWorld(s), { d, stake, tax, was } = deal(try1), after = complexity(try1).ratio, grades = { was: GRADE_NAMES[d.gradeBefore], grade: GRADE_NAMES[d.gradeAfter] };
  F.shareHalfSpread = 0.01; F.shareImpact = 0.5;
  const ret = returnOf(theirs), facts: Facts = {
    buyer: equity(s.ledger), cap: baseCap(s.founder!.skills), book: equity(theirs.ledger), fair: ownListing(theirs).fair, average: averageOf(theirs), ret, buyerFair: fairValue(s) / equity(s.ledger), before, after,
    kinds: theirs.facilities.map((f) => f.recipe).join(' '),
  };
  const paid: Paid = { stake, put: stake, tax, premium: d.premium, debt: d.credit + d.loan, ...grades, bill: d.toFounder, funds: buyoutFunds(was), over: debtRoom(try1), assumed: d.assumed, load: after, free: entryFree(was) - (was.founder!.run.putIn ?? 0) };
  const interest = (r: GameState) => {
    if (!off('interest')) return;
    const l = r.ledger, n = Math.min(d.credit, -l.revolver);
    if (n) post(l, { revolver: n, acquisitionLoan: -n }, r.cf, 'financing');
    if (l.acquisitionLoan) r.takeoverLoan = { ticksLeft: F.acquisitionTicks, rate: 0 };
  };
  let r = s, spent = 0;
  if (job.arm[0] === 'a') { r = try1; if (job.off === 'trim') trim(r); }
  if (job.arm === 'a0') { refundTax(r, was); paid.tax = 0; }
  if (job.arm === 'a2' || job.arm === 'b2') {
    const m = companyBuysStake(try1, was, stake);
    Object.assign(paid, { put: 0, tax: 0, debt: m.credit + m.loan, bill: m.bill, grade: GRADE_NAMES[try1.credit!.grade], over: debtRoom(try1) });
    d.credit = m.credit; d.loan = m.loan; d.toFounder = m.bill;
  }
  if (job.arm[0] === 'b') {
    const put = job.arm === 'bx' ? stake : job.arm === 'b' ? Math.min(stake, Math.max(0, Math.floor(paid.free))) : 0, due = entryTax(s, put), wrong = put ? inject(s, put) : null;
    if (wrong) throw new Error(wrong);
    if (taxed(s) !== due) throw new Error('the entry tax differs');
    if (d.credit) post(s.ledger, { cash: d.credit, revolver: -d.credit }, s.cf, 'financing');
    if (d.loan) { s.takeoverLoan = { ticksLeft: F.acquisitionTicks, rate: d.rate }; post(s.ledger, { cash: d.loan, acquisitionLoan: -d.loan }, s.cf, 'financing'); }
    // The target's own cash comes with it, so (b) keeps that much back.
    let left = put - due + d.toFounder - d.cashGained;
    const kinds = [...theirs.facilities].sort((x, y) => y.book - x.book);
    for (let i = 0, misses = 0; misses < kinds.length; i++) {
      const { recipe, city } = kinds[i % kinds.length], id = recipe as ProductId;
      const cost = Math.round(nextBuildCost(s, id, city, { tenure: 'rent' }) / (1 - K.restoreCostShareOfCapex)) + (isStore(id) ? shelfStockCost(id) : 0);
      if (cost <= left && cost <= s.ledger.cash && build(s, id, city, { tenure: 'rent', ...wholeLine(s) }) === null) { left -= cost; spent += cost; misses = 0; } else misses++;
    }
    count(ids(s));
    rerate(s, s.tick);
    Object.assign(paid, { put, tax: due, load: complexity(s).ratio, grade: GRADE_NAMES[s.credit!.grade], over: debtRoom(s) });
  }
  if (job.arm !== 'c' && job.arm !== 'a2' && job.arm !== 'b2') interest(r);
  count(ids(r));
  const base = netIncome(r.ledger), startInterest = r.ledger.interest;
  const worth = [founderNetWorth(r)], load = [complexity(r).ratio], profit = [0];
  const top = job.arm[0] === 'a' && off('return') ? Math.max(0, Math.round(((0.1 - ret) * (netPpe(theirs) + theirs.ledger.inventory)) / YEAR)) : 0;
  for (let t = 1; t <= AFTER * YEAR && !r.founder!.resets.length; t++) {
    count(ids(r));
    week(r, t > YEAR / 2); // new buildings first need the money for their machines
    if (top) post(r.ledger, { cash: top, disposal: -top }, r.cf, 'operating');
    if (t % YEAR === 0) {
      const x = listingOf(r)!, all = founderNetWorth(r) - r.personal.cash;
      // Without dilution the founder's part is worth what the whole is.
      worth.push(off('dilution') && x.public ? r.personal.cash + Math.round((all * x.shares) / x.held.founder) : founderNetWorth(r));
      load.push(complexity(r).ratio);
      profit.push(netIncome(r.ledger) - base + Math.abs(r.ledger.interest - startInterest) * (1 - K.corpTaxRate));
    }
  }
  // A founder whose company failed is left with their own cash, counted before the exit tax like everyone's; the government's grant is not theirs.
  if (r.founder!.resets.length) for (const w = founderNetWorth(r) - (r.founder!.run.grant ?? 0) + r.founder!.resets[0].tax; worth.length <= AFTER;) { worth.push(w); profit.push(NaN); }
  const failed = r.founder!.resets.length > 0, exit = failed ? founderNetWorth(r) - (r.founder!.run.grant ?? 0) : r.personal.cash + resetPreview(r).payout;
  const money = stake + d.toFounder + Math.round((d.newShares.pool * d.buyerPrice) / SHARE);
  return { paid, exit, worth, money, spent, profit, load, loan: d.loan, credit: d.credit, goodwill: d.goodwill, left: r.founder!.resets.length ? 'FAILED' : r.facilities.map((f) => f.recipe).join(' '), facts };
}

async function runAll(jobs: Job[]): Promise<Out[]> {
  const out: Out[] = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, () => new Promise<void>((done, fail) => {
    const w = new Worker(fileURLToPath(import.meta.url)), give = () => { if (next < jobs.length) { w.postMessage({ i: next, job: jobs[next] }); next++; } else { void w.terminate(); done(); } };
    w.on('message', (m: { i: number; out?: Out; wrong?: string }) => { if (m.wrong) { fail(new Error(JSON.stringify(jobs[m.i]) + ' ' + m.wrong)); return; } out[m.i] = m.out!; give(); });
    w.on('error', fail);
    give();
  })));
  return out;
}

const k = (c: number) => (Math.round(c / 1000_00) + 'k').padStart(7), pct = (x: number) => (Number.isFinite(x) ? (x * 100).toFixed(1) + '%' : 'failed').padStart(7), mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const keyed = (j: Job) => JSON.stringify([j.rich ?? false, j.seed, j.roomy, j.k, j.premium, j.arm, j.off]);
async function main(): Promise<void> {
  if (process.argv[2] === 'switches') return switches();
  interface Row { label: string; rich?: boolean; roomy: boolean; k: number; off: Off; arms: Arm[] }
  const ALL: Arm[] = ['a', 'a0', 'a2', 'b', 'bx', 'b2'], rows: Row[] = [], price = (x: number) => (x ? `${Math.round(x * 100)}% of equity` : 'its market value');
  for (const roomy of [true, false]) {
    const who = roomy ? 'room' : 'cap ';
    for (const x of [0, 0.8, 1, 1.2]) rows.push({ label: `${who}, target at ${price(x)}`, roomy, k: x, off: '', arms: ALL });
    if (!roomy) rows.push({ label: `${who}, ${price(0)}, sells down to the cap`, roomy, k: 0, off: 'trim', arms: ['a', 'a0', 'a2'] });
    if (roomy) for (const x of [0, 0.8, 1]) rows.push({ label: `${who}, target at ${price(x)}, free amount used up before`, roomy, k: x, off: 'used', arms: ['a', 'a0', 'a2', 'b', 'bx'] });
    for (const off of ['oldLoad', 'oldSkills'] as Off[]) rows.push({ label: `${who}, ${price(0)}, ${off === 'oldLoad' ? 'old load rule' : 'skills for the old rule, load by the new'}`, roomy, k: 0, off, arms: ['a', 'a0', 'a2', 'b'] });
  }
  for (const roomy of [true, false]) for (const x of [0, 1]) rows.push({ label: `RICH ${roomy ? 'room' : 'cap '}, large target at ${price(x)}`, rich: true, roomy, k: x, off: '', arms: ALL });
  const job = (r: Row, seed: number, arm: Arm): Job => ({ rich: r.rich, seed, roomy: r.roomy, k: arm === 'c' ? 1 : r.k, premium: 0.15, arm, off: (r.off === 'trim' || r.off === 'used') && arm === 'c' ? '' : r.off });
  const jobs = new Map<string, Job>(), started = Date.now();
  for (const r of rows) for (const seed of SEEDS) for (const arm of [...r.arms, 'c'] as Arm[]) { const j = job(r, seed, arm); jobs.set(keyed(j), j); }
  const list = [...jobs.values()], outs = await runAll(list), got = new Map(list.map((j, i) => [keyed(j), outs[i]])), get = (r: Row, seed: number, arm: Arm) => got.get(keyed(job(r, seed, arm)))!;
  console.log('Amounts in thousands of dollars, averages of the seeds; the last column has the year-10 gain for each seed, F where the company failed.');
  console.log('pays most: the cash and borrowing that the engine would allow a private company for a takeover. "no" says in how many seeds the bill is above it. left: what the rating leaves to borrow after the deal.');
  console.log('Both are only reported: a public buyer has no limit today, so those deals are made in the study all the same. gain: net worth before exit tax against (c).');
  for (const r of rows) {
    const c = SEEDS.map((x) => get(r, x, 'c')), f = SEEDS.map((x) => get(r, x, 'a').facts), m = (g: (x: Facts) => number) => mean(f.map(g));
    console.log(`\n== ${r.label} == buyer equity ${k(m((x) => x.buyer)).trim()}, target equity ${k(m((x) => x.book)).trim()} (its market value ${k(m((x) => Math.max(x.fair, x.average))).trim()}, return ${pct(m((x) => x.ret)).trim()}), buyer's load before ${pct(m((x) => x.before)).trim()}, cap ${m((x) => x.cap).toFixed(1)}; (c) year 10 ${k(mean(c.map((o) => o.worth[AFTER]))).trim()}${c.some((o) => o.left === 'FAILED') ? ' (c) FAILED' : ''}`);
    console.log('arm   stake   put in  entry tax premium new debt   bill  pays most     left  rating                 load | gain yr5  yr10  after exit tax | builds  gain at yr10 by seed');
    for (const arm of r.arms) {
      const o = SEEDS.map((x) => get(r, x, arm)), a = (g: (x: Paid) => number) => k(mean(o.map((x) => g(x.paid)))), no = o.filter((x) => x.paid.bill > x.paid.funds).length, gain = (y: number) => k(mean(o.map((x, i) => x.worth[y] - c[i].worth[y])));
      const buys = arm[0] === 'a';
      console.log(`${arm.padEnd(3)}${a((x) => (buys ? x.stake : 0))} ${a((x) => x.put)}  ${a((x) => x.tax)} ${a((x) => (buys ? x.premium : 0))}  ${a((x) => x.debt)}${a((x) => x.bill)} ${a((x) => x.funds)}${no ? ` no:${no}` : '     '}${a((x) => x.over)}  ${o.map((x) => `${x.paid.was}>${x.paid.grade}`).join(' ').padEnd(20)} ${pct(mean(o.map((x) => x.paid.load)))} | ${gain(5)} ${gain(AFTER)}  ${k(mean(o.map((x, i) => x.exit - c[i].exit)))} | ${k(mean(o.map((x) => x.spent)))}  ${o.map((x, i) => k(x.worth[AFTER] - c[i].worth[AFTER]) + (x.left === 'FAILED' ? 'F' : ' ')).join('')}`);
    }
  }
  console.log(`\n${list.length} runs in ${Math.round((Date.now() - started) / 1000)} s`);
}

async function switches(): Promise<void> {
  const keys: string[] = [], jobs: Job[] = [], name = (j: Job) => JSON.stringify(j);
  const want = (j: Omit<Job, 'seed'>) => { for (const seed of SEEDS) { const x = { ...j, seed }; if (!keys.includes(name(x))) { keys.push(name(x)); jobs.push(x); } } };
  const wide = (o: Off): Off => (o === 'overhead' || o === 'all' ? 'overhead' : '');
  // What (c) does depends on the founder's skills alone; (b) is run again only where a switch changes its money or its skills by much.
  const jobsOf = (roomy: boolean, price: number, premium: number, off: Off) => ({
    a: { roomy, k: price, premium, arm: 'a' as const, off }, b: { roomy, k: price, premium, arm: 'b' as const, off: wide(off) }, c: { roomy, k: 1, premium: 0.15, arm: 'c' as const, off: wide(off) },
  });
  const prices = [0, 0.8, 1, 1.2], premiums = [0, 0.15, 0.25], offs: Off[] = ['', 'premium', 'stake', 'goodwill', 'interest', 'overhead', 'dilution', 'return', 'all'];
  const rows: { label: string; roomy: boolean; price: number; premium: number; off: Off }[] = [];
  for (const roomy of [true, false]) {
    for (const price of prices) for (const premium of premiums) rows.push({ label: `price ${price ? Math.round(price * 100) + '% of equity' : 'by its market'}, premium ${Math.round(premium * 100)}%`, roomy, price, premium, off: '' });
    if (!roomy) for (const price of prices) rows.push({ label: `sells down to the cap: ${price ? Math.round(price * 100) + '%' : 'market'}, 15%`, roomy, price, premium: 0.15, off: 'trim' });
    for (const off of offs) rows.push({ label: off ? (off === 'all' ? 'all of these off' : `without: ${off}`) : 'base: price 100%, premium 15%', roomy, price: 1, premium: 0.15, off });
  }
  for (const r of rows) for (const j of Object.values(jobsOf(r.roomy, r.price, r.premium, r.off))) want(j);
  const started = Date.now(), outs = await runAll(jobs), get = (seed: number, j: Omit<Job, 'seed'>) => outs[keys.indexOf(name({ ...j, seed }))];
  for (const seed of SEEDS) {
    for (const roomy of [true, false]) {
      const o = get(seed, { roomy, k: 1, premium: 0.15, arm: 'a', off: '' }), f = o.facts;
      if (roomy) console.log(`seed ${seed}: target (${f.kinds}) equity ${k(f.book)}, its own market value ${k(f.fair)} (12-week average ${k(f.average)}, so the higher-of-both rule adds ${k(Math.max(0, f.average - f.fair)).trim()}), last-year return ${pct(f.ret)}; buyer's value ${pct(f.buyerFair)} of its equity; deal: credit ${k(o.credit)}, loan ${k(o.loan)}, goodwill ${k(o.goodwill)}; (b) builds for ${k(get(seed, { roomy, k: 1, premium: 0.15, arm: 'b', off: '' }).spent)}`);
      console.log(`  ${roomy ? 'with room' : 'at cap   '}: load ${pct(f.before)} -> ${pct(f.after)}`);
    }
  }
  const row = (label: string, roomy: boolean, price: number, premium: number, off: Off) => {
    const at = SEEDS.map((seed) => {
      const plan = jobsOf(roomy, price, premium, off), a = get(seed, plan.a), b = get(seed, plan.b), c = get(seed, plan.c);
      const gain = (o: Out, y: number) => o.worth[y] - c.worth[y], ret = (o: Out) => (o.profit[AFTER] - c.profit[AFTER]) / AFTER / a.money;
      return { money: a.money, a5: gain(a, 5), b5: gain(b, 5), a10: gain(a, 10), b10: gain(b, 10), ra: ret(a), rb: ret(b), fail: [a, b, c].map((o) => (o.left === 'FAILED' ? 'F' : '-')).join('') };
    });
    const m = (f: (x: (typeof at)[number]) => number) => mean(at.map(f));
    console.log(`${label.padEnd(34)}${k(m((x) => x.money))}  ${k(m((x) => x.a5))}${k(m((x) => x.b5))}  ${k(m((x) => x.a10))}${k(m((x) => x.b10))}  ${pct(m((x) => x.ra))}${pct(m((x) => x.rb))}  ${at.map((x) => `${k(x.a10)}/${k(x.b10).trim()}`).join('')}  ${at.map((x) => x.fail).join(' ')}`);
  };
  console.log(`\nFounder's net worth against doing nothing (c), average of ${SEEDS.length} seeds. (a) takeover, (b) new buildings for the same company money and debt and what the founder can put in untaxed.`);
  console.log(`${''.padEnd(34)}  money    a yr5  b yr5   a yr10 b yr10   ret. a ret. b   yr10 a/b by seed  failed abc`);
  for (const roomy of [true, false]) {
    console.log(`-- buyer ${roomy ? 'with room for the whole target' : 'already at the cap'} --`);
    for (const r of rows) if (r.roomy === roomy) row(r.label, roomy, r.price, r.premium, r.off);
  }
  console.log(`\n${jobs.length} runs in ${Math.round((Date.now() - started) / 1000)} s`);
}

if (!isMainThread) parentPort!.on('message', ({ i, job }: { i: number; job: Job }) => { try { parentPort!.postMessage({ i, out: run(job) }); } catch (e) { parentPort!.postMessage({ i, wrong: String((e as Error).stack) }); } });
else await main();
