/**
 * Does taking over another player's company ever pay? Usage: node scripts/takeover-study.ts
 * A report only: it changes no rule. Some rules are switched off in this process, one at a time, to see what each costs the buyer.
 *
 * Two companies are grown for four years by the manager bot in two copies of one realm. The second is then moved into the
 * first one's realm to stand for another player's. From the same week the buyer does one of three things:
 *  (a) its founder buys just over half of the target on the market, which sets off the takeover;
 *  (b) the same personal money, company cash and new debt put up new buildings of the target's kinds;
 *  (c) nothing.
 * After that nobody expands. Everyone sets staff and prices as the bot does, pays taxes, and after half a year pays debt off
 * with spare cash. The target is not in the realm in (b) and (c); companies this small hardly move its prices.
 */
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { K } from '../src/data/constants.ts';
import { F, SHARE } from '../src/data/finance.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { isStore } from '../src/data/retail.ts';
import { addFeature, build, divest, inject, nextBuildCost, payTaxes, repay } from '../src/engine/actions.ts';
import { runBot, strategies } from '../src/engine/bots.ts';
import { buyShares } from '../src/engine/brokerage.ts';
import { ensureCapital } from '../src/engine/capital.ts';
import { automationOf, complexity, estimate, featureFits, featureSlots, founderNetWorth, netPpe, normalMachines } from '../src/engine/company.ts';
import { keyOf, yearEbit } from '../src/engine/credit.ts';
import { shelfStockCost } from '../src/engine/economy.ts';
import { equity, netIncome, post } from '../src/engine/ledger.ts';
import { isCrop, isExtraction } from '../src/engine/physical.ts';
import { cloneWorld, computersOf, nameOf } from '../src/engine/realm.ts';
import { averageMid, fairValue, listingOf } from '../src/engine/shares.ts';
import { SPANS } from '../src/engine/skills.ts';
import { wholeLine } from '../src/engine/paying.ts';
import { blankCompany } from '../src/engine/state.ts';
import type { GameState } from '../src/engine/state.ts';
import { repayTakeoverLoan } from '../src/engine/takeover.ts';
import { advanceTick } from '../src/engine/tick.ts';

const YEAR = K.ticksPerYear, GROW = 4 * YEAR, AFTER = 10, NAME = 'Target Co';
const SEEDS = [1, 2];
/** Who holds the target: its founder this part, investors the rest, of which the buyer's founder buys just over half of the company. */
const FOUNDER = 0.4;
/** Founder money added in every case, so that they can pay for half of the target. In (c) it lies idle. Small enough to stay under what a failed founder keeps untaxed. */
const EXTRA = 600_000_00;
type Arm = 'a' | 'b' | 'c';
type Off = '' | 'premium' | 'stake' | 'goodwill' | 'interest' | 'overhead' | 'dilution' | 'return' | 'all' | 'trim';
/** `k` is the target's price as a part of its equity; 0 takes the price the engine gives it. `trim`: the buyer sells its poorest buildings after the deal until the load fits. */
interface Job { seed: number; roomy: boolean; k: number; premium: number; arm: Arm; off: Off }
interface Facts { book: number; fair: number; average: number; ret: number; buyerFair: number; before: number; after: number; kinds: string }
interface Out { worth: number[]; money: number; spent: number; profit: number[]; load: number[]; loan: number; credit: number; goodwill: number; left: string; facts: Facts }

const grown = new Map<number, [GameState, GameState]>();
function pair(seed: number): [GameState, GameState] {
  if (!grown.has(seed)) grown.set(seed, [
    runBot('buyer', strategies.manager(false, (id) => !isStore(id)), GROW, { seed }).state,
    runBot('target', strategies.manager(false, (id) => id.startsWith('F')), GROW, { seed }).state,
  ]);
  return grown.get(seed)!;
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
  const [mine, theirs] = pair(job.seed), s = cloneWorld(mine), off = (x: Off) => job.off === x || job.off === 'all';
  s.personal.cash += EXTRA;
  F.controlPremium = off('premium') ? 0 : job.premium;
  F.goodwillTicks = off('goodwill') ? Infinity : 480;
  F.shareHalfSpread = off('stake') ? 0 : 0.01; F.shareImpact = off('stake') ? 0 : 0.5;
  // The deal itself, on a copy: (b) spends the same money, and the skills of a buyer with room are set by the load after it.
  const deal = (r: GameState) => {
    moveIn(r, theirs, job.k);
    const before = r.personal.cash;
    buyStake(r);
    return { d: r.capital!.takeovers!.at(-1)!, stake: before - r.personal.cash };
  };
  setLoad(s, 1);
  if (job.roomy || off('overhead')) { const t = cloneWorld(s); deal(t); setLoad(t, off('overhead') ? 0.3 : 0.95); scaleSkills(s, t.founder!.skills.workforce / s.founder!.skills.workforce); }
  const try1 = cloneWorld(s), { d, stake } = deal(try1), after = complexity(try1).ratio;
  F.shareHalfSpread = 0.01; F.shareImpact = 0.5;
  const ret = returnOf(theirs), facts: Facts = {
    book: equity(theirs.ledger), fair: ownListing(theirs).fair, average: averageOf(theirs), ret, buyerFair: fairValue(s) / equity(s.ledger), before: complexity(s).ratio, after,
    kinds: theirs.facilities.map((f) => f.recipe).join(' '),
  };
  const interest = (r: GameState) => {
    if (!off('interest')) return;
    const l = r.ledger, n = Math.min(d.credit, -l.revolver);
    if (n) post(l, { revolver: n, acquisitionLoan: -n }, r.cf, 'financing');
    if (l.acquisitionLoan) r.takeoverLoan = { ticksLeft: F.acquisitionTicks, rate: 0 };
  };
  let r = s, spent = 0;
  if (job.arm === 'a') { r = try1; if (job.off === 'trim') trim(r); }
  if (job.arm === 'b') {
    const wrong = inject(s, stake);
    if (wrong) throw new Error(wrong);
    if (d.credit) post(s.ledger, { cash: d.credit, revolver: -d.credit }, s.cf, 'financing');
    if (d.loan) { s.takeoverLoan = { ticksLeft: F.acquisitionTicks, rate: d.rate }; post(s.ledger, { cash: d.loan, acquisitionLoan: -d.loan }, s.cf, 'financing'); }
    // The target's own cash comes with it, so (b) keeps that much back.
    let left = stake + d.toFounder - d.cashGained;
    const kinds = [...theirs.facilities].sort((x, y) => y.book - x.book);
    for (let i = 0, misses = 0; misses < kinds.length; i++) {
      const { recipe, city } = kinds[i % kinds.length], id = recipe as ProductId;
      const cost = Math.round(nextBuildCost(s, id, city, { tenure: 'rent' }) / (1 - K.restoreCostShareOfCapex)) + (isStore(id) ? shelfStockCost(id) : 0);
      if (cost <= left && cost <= s.ledger.cash && build(s, id, city, { tenure: 'rent', ...wholeLine(s) }) === null) { left -= cost; spent += cost; misses = 0; } else misses++;
    }
  }
  if (job.arm !== 'c') interest(r);
  const base = netIncome(r.ledger), startInterest = r.ledger.interest;
  const worth = [founderNetWorth(r)], load = [complexity(r).ratio], profit = [0];
  const top = job.arm === 'a' && off('return') ? Math.max(0, Math.round(((0.1 - ret) * (netPpe(theirs) + theirs.ledger.inventory)) / YEAR)) : 0;
  for (let t = 1; t <= AFTER * YEAR && !r.founder!.resets.length; t++) {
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
  // A founder whose company failed is left with their own cash; the government's grant is not theirs.
  if (r.founder!.resets.length) for (const w = founderNetWorth(r) - (r.founder!.run.grant ?? 0); worth.length <= AFTER;) { worth.push(w); profit.push(NaN); }
  const money = stake + d.toFounder + Math.round((d.newShares.pool * d.buyerPrice) / SHARE);
  return { worth, money, spent, profit, load, loan: d.loan, credit: d.credit, goodwill: d.goodwill, left: r.founder!.resets.length ? 'FAILED' : r.facilities.map((f) => f.recipe).join(' '), facts };
}

if (!isMainThread) parentPort!.on('message', ({ i, job }: { i: number; job: Job }) => { try { parentPort!.postMessage({ i, out: run(job) }); } catch (e) { parentPort!.postMessage({ i, wrong: String((e as Error).stack) }); } });
else await main();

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

async function main(): Promise<void> {
  const k = (c: number) => (Math.round(c / 1000_00) + 'k').padStart(7), pct = (x: number) => (Number.isFinite(x) ? (x * 100).toFixed(1) + '%' : 'failed').padStart(7), mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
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
  console.log(`\nFounder's net worth against doing nothing (c), average of ${SEEDS.length} seeds. (a) takeover, (b) new buildings for the same money and debt.`);
  console.log(`${''.padEnd(34)}  money    a yr5  b yr5   a yr10 b yr10   ret. a ret. b   yr10 a/b by seed  failed abc`);
  for (const roomy of [true, false]) {
    console.log(`-- buyer ${roomy ? 'with room for the whole target' : 'already at the cap'} --`);
    for (const r of rows) if (r.roomy === roomy) row(r.label, roomy, r.price, r.premium, r.off);
  }
  console.log(`\n${jobs.length} runs in ${Math.round((Date.now() - started) / 1000)} s`);
}
