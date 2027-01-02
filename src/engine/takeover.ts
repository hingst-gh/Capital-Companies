/**
 * Takeovers (docs/plans/capital-markets.md, sections 16, 17.3 and 18). A holder who passes half of a company takes it over in the
 * same operation. What the others get depends on the holder's own company (`takeoverPath`):
 *  - It is public ('shares'): the founder of the bought company is paid cash, `F.controlPremium` above the takeover price, and everyone
 *    else, the holder too, gets new shares of the holder's company of the same value.
 *  - It is private ('cash'): every other shareholder is paid cash at that same price, premium included. It stays private and issues nothing. Only a
 *    company that can pay for this may go past half (`buyoutGap`). A takeover never lists a company.
 * The cash comes from the holder's company: from its cash, then its credit line, then a loan over `F.acquisitionTicks` weeks.
 * Everything the bought company holds and owes moves into the buyer's books once, at what it stood at there or, if less was paid,
 * at an equal part of that. Then the company stops existing. Its settings come along where the buyer has none of its own; what it
 * had on offer or on order (bonds, land) is withdrawn. Only companies run by players can be bought: see `F.aiOwnershipCap`.
 *
 * This module must not import `tick.ts`, `carriers.ts` or `progression.ts`: `state.ts` loads it through `capital.ts`.
 */
import { usesPremium } from './rivals.ts';
import { K } from '../data/constants.ts';
import { D, F, MAX_SHARES, SHARE } from '../data/finance.ts';
import type { Grade } from '../data/finance.ts';
import { LAND, homeDistrict, roundUnits } from '../data/land.ts';
import { TRANSPORT } from '../data/transport.ts';
import type { ProductId } from '../data/recipes.ts';
import { governmentExchanges, governmentSold, holdByGovernment, loanWeek } from './absence.ts';
import { bondsIssuedBy, companyOf, portfolioOf, shareholders, sharesHeldBy } from './bonds.ts';
import { complexity, countOf, creditAvailable, debtRoom, laborValueAt, levelScale, machineCount, usesMachines } from './company.ts';
import { computerRun, keyOf, mergedPart, rerate, weeklyCosts, yearEbit } from './credit.ts';
import { blockUnits, holdingsOf, landPrice, recountLand } from './districts.ts';
import { releaseLand, writeOffFee } from './land.ts';
import { ACCOUNTS, LIABILITY_ACCOUNTS, post } from './ledger.ts';
import type { Account } from './ledger.ts';
import { originsOf } from './economy.ts';
import { terminalLevels, terminalUnits } from './routes.ts';
import { clearHeldBonds, dropOffers, markBonds, mergeHeldBonds } from './offers.ts';
import { companiesOf, computersOf, nameOf, removeCompany, worldOf } from './realm.ts';
import { averageMid, fairValue, ipoGates, listingOf, perShare, reprice } from './shares.ts';
import { holdingOf, policyOf, takeBackBatches, zeroSitePnl } from './state.ts';
import type { Facility, GameState, LandHolding, ProductPolicy } from './state.ts';
import { working } from './statements.ts';
import { addLot } from './lots.ts';
import { takeOverResearch } from './research.ts';
import { forgetResearchTrade, joinBoughtResearch } from './researchSale.ts';
import { clearExecutives, controlPremiumFor, creditSpread, severanceOwed } from './executives.ts';
import { addStockPlan, stockPlanOf } from './stock.ts';
import { sellToDealer } from './usedMachines.ts';
import { badNumber } from './validate.ts';

/** What a bought company earned (as far as its new owner can still get the work done), cost and paid in interest in its last year, plus the interest on the money that bought it. Costs are per week. */
export interface MergedYear { tick: number; ebit: number; costs: number; interest: number }
/** One closed takeover. Money in cents. */
export interface TakeoverRecord {
  tick: number; buyer: string; target: string;
  /** Per whole share of the bought company and of the buyer's, in cents and fractions of one. */
  price: number; buyerPrice: number;
  /** Cash paid to the founder of the bought company. `premium` is the part of all the cash paid that is above the takeover price. */
  toFounder: number; premium: number;
  /** The premium for control as a part of the price, where the finance chiefs of the two moved it from `F.controlPremium`. */
  premiumRate?: number;
  /** What the bought company's executives were paid as they left, out of its own cash, and the part its cash did not cover, which the buyer takes over as its overdraft. */
  severance?: number; severanceOwed?: number;
  /** Cash paid to every other holder: where the buyer's company was private, and in deals from before shares were exchanged. Absent when shares were exchanged. */
  toOthers?: number;
  /** What everyone else's shares were worth, and the new shares of the buyer's company they got: the buyer's founder, the investors, other founders, and people outside the realm. */
  exchanged: number; newShares: { founder: number; pool: number; personal: number; others: number; /** The government, for founders who were away. */ gov?: number };
  /** The new shares made a private buyer a public company. Only in deals from before that was ruled out (plan, section 18). */
  listed: boolean;
  /** Where the money came from, and the loan's yearly rate and first weekly payment. */
  cash: number; credit: number; loan: number; rate: number; weekly: number;
  /** Debts and taxes taken over, cash that came with the company, and what was paid above the worth of its buildings and stock. */
  assumed: number; cashGained: number; goodwill: number;
  gradeBefore: Grade; gradeAfter: Grade;
}

/** Why this company cannot take over the other one now, or null. */
export function takeoverRefusal(s: GameState, buyer: GameState, target: GameState): string | null {
  return target.frozen ? 'The company stands still while its player is away, so it cannot be taken over now' : buyer.frozen ? 'Your own company stands still until the week after you rejoin the world' : computerRun(target) ? `Computer-run companies cannot be taken over: one player may own at most ${Math.round(F.aiOwnershipCap * 100)}% of one` : buyer.credit?.grade === D ? 'A company in default cannot take over another one' : termsOfDeal(s, buyer, target).error;
}
/**
 * What a share counts for in a takeover, on both sides: today's fair value, or the average price of the last
 * `F.buybackAverageWeeks` weeks if that is higher. What trading has done to today's price does not count, so selling first
 * never makes the deal cheaper.
 */
export function takeoverPrice(s: GameState, key: string): number {
  const c = companyOf(s, key), x = listingOf(s, key);
  return c && x ? Math.max(perShare(fairValue(c, x), x.shares), averageMid(x)) : 0;
}
/** How the other shareholders are paid: in shares of a public buyer, or all in cash by a private one. */
export type TakeoverPath = 'shares' | 'cash';
export const takeoverPath = (s: GameState, buyer: GameState): TakeoverPath => (listingOf(s, keyOf(buyer))!.public ? 'shares' : 'cash');
/** Cash for `n` shares with the premium for control, and the premium in it. Every holder's part is worked out by itself, so equal holdings get equal money. */
function withPremium(price: number, n: number, rate: number): { cash: number; premium: number } {
  const plain = Math.round((price * n) / SHARE), premium = Math.round(plain * rate);
  return { cash: plain + premium, premium };
}
/** What a takeover gives every holder. Changes nothing. */
interface Terms {
  path: TakeoverPath;
  /** The premium for control, as a part of the price. */
  rate: number;
  price: number; buyerPrice: number;
  /** The new shares of the buyer's company for each kind of holder. All 0 when they are paid cash. */
  fresh: TakeoverRecord['newShares'];
  /** The other founders with shares of the target, and the new shares and the cash each gets. */
  holders: { c: GameState; fresh: number; cash: number }[];
  /** Cash for each kind of holder, and the premium in all of it. Where shares are exchanged only the founder gets any. */
  cash: { founder: number; pool: number; personal: number; others: number; gov: number }; premium: number;
  error: string | null;
}
/** `bought`: shares the buyer's founder is about to buy from the investors. */
function termsOfDeal(s: GameState, buyer: GameState, target: GameState, bought = 0): Terms {
  const x = listingOf(s, keyOf(target))!, y = listingOf(s, keyOf(buyer))!, path = takeoverPath(s, buyer), { held } = x;
  // The buyer's founder's holding turns into founder's shares, every other founder's into shares of someone else's company.
  const own = buyer.ai ? 0 : sharesHeldBy(buyer, x.key) + bought, pool = held.pool - bought, others = held.others ?? 0, gov = held.gov ?? 0, price = takeoverPrice(s, x.key), buyerPrice = takeoverPrice(s, y.key);
  const theirs = shareholders(s, x.key).filter((h) => h.c !== buyer), rate = controlPremiumFor(buyer, target, F.controlPremium), pays = { premium: 0 }, pay = (n: number): number => { const p = withPremium(price, n, rate); pays.premium += p.premium; return p.cash; };
  if (path === 'cash') {
    const holders = theirs.map((h) => ({ c: h.c, fresh: 0, cash: pay(h.n) }));
    const cash = { founder: pay(held.founder), pool: pay(pool), personal: holders.reduce((a, h) => a + h.cash, 0), others: pay(others), gov: pay(gov) };
    return { path, rate, price, buyerPrice, fresh: { founder: 0, pool: 0, personal: 0, others: 0 }, holders, cash, premium: pays.premium, error: null };
  }
  // Rounded down to a thousandth of a share; the fraction is not issued. The tiny amount added keeps an exact result from landing just under itself.
  const give = (n: number) => (buyerPrice > 0 ? Math.floor((n * price) / buyerPrice + 1e-6) : 0);
  const holders = theirs.map((h) => ({ c: h.c, fresh: give(h.n), cash: 0 }));
  const fresh = { founder: give(own), pool: give(pool), personal: holders.reduce((a, h) => a + h.fresh, 0), others: give(others), ...(gov ? { gov: give(gov) } : {}) }, total = y.shares + fresh.founder + fresh.pool + fresh.personal + fresh.others + (fresh.gov ?? 0);
  const error = pool + others + gov + holders.length > 0 && fairValue(buyer, y) <= 0 ? 'The buying company is worth less than it owes, so its shares cannot be given for others'
    : total > MAX_SHARES ? 'The buying company is worth too little to give its shares for all of the others'
    : holders.some((h) => sharesHeldBy(h.c, y.key) + h.fresh > F.controlShare * total) ? 'It would leave another holder with more than half of the buying company'
    : null;
  return { path, rate, price, buyerPrice, fresh, holders, cash: { founder: pay(held.founder), pool: 0, personal: 0, others: 0, gov: 0 }, premium: pays.premium, error };
}

/**
 * The most a private company can pay for a takeover today: its cash, and what it may still borrow at its rating. That is the room under the
 * debt cap (`debtRoom`, as the funding screen shows it), which the credit line and the takeover loan share. What the bought company owns does not count.
 */
export const buyoutFunds = (buyer: GameState): number => Math.max(0, buyer.ledger.cash) + Math.max(0, creditAvailable(buyer), debtRoom(buyer));
/** What a takeover costs the buying company in cash after its founder buys `bought` more shares. */
export function takeoverBill(s: GameState, buyer: GameState, target: GameState, bought = 0): number {
  const { cash } = termsOfDeal(s, buyer, target, bought);
  return cash.founder + cash.pool + cash.personal + cash.others + cash.gov;
}
/** Why a private company may not go past half of another one: it would have to pay `cost` to every other shareholder together and can pay `funds`. */
export interface BuyoutGap {
  cost: number; funds: number; short: number;
  /** The first thing it still needs before it can go public and pay in shares instead; null when it has everything and only has to do it. */
  listing: string | null;
  why: string;
}
/** What keeps a private company from buying out everyone else after its founder buys `bought` more shares, or null when it can pay, or is public and pays in shares. */
export function buyoutGap(s: GameState, buyer: GameState, target: GameState, bought = 0): BuyoutGap | null {
  if (takeoverPath(s, buyer) === 'shares') return null;
  const cost = takeoverBill(s, buyer, target, bought), funds = buyoutFunds(buyer), short = cost - funds;
  if (short <= 0) return null;
  const usd = (cents: number): string => `$${Math.ceil(cents / 100).toLocaleString('en-US')}`, listing = ipoGates(buyer).find((g) => !g.ok)?.text ?? null;
  return { cost, funds, short, listing, why: `Your company is private, so it can hold at most half of this one unless it goes public first or buys out every other shareholder. To go public: ${listing === null ? 'it meets every condition, so you can do that now' : `still missing: ${listing}`}. To buy them out it needs ${usd(cost)}, which is ${usd(short)} more than its cash and what its rating lets it borrow` };
}

/** Two loans of one kind become one: the longer term and the average rate. */
function blend(a: { ticksLeft: number; rate: number } | undefined, owedA: number, b: { ticksLeft: number; rate: number } | undefined, owedB: number): { ticksLeft: number; rate: number } {
  if (!b || owedB <= 0) return a ?? { ticksLeft: 0, rate: 0 };
  if (!a || owedA <= 0) return { ...b };
  return { ticksLeft: Math.max(a.ticksLeft, b.ticksLeft), rate: (a.rate * owedA + b.rate * owedB) / (owedA + owedB) };
}
const leased = (s: GameState, city: number, district: LandHolding['district'], units: number): LandHolding =>
  ({ district, owned: 0, cost: 0, rented: roundUnits(units), rent: Math.round(landPrice(s, city, district) * LAND.rentYield) });

/** Whether a person has run this company: only then are its settings a person's, and not those a computer-run company works out for itself. */
const byPerson = (c: GameState): boolean => !c.ai || !!c.founder;
/** A policy nobody has touched: `policyOf` makes one for every product a company so much as looks at. */
const untouched = (p: ProductPolicy): boolean =>
  !p.sell && p.askOffset === 0 && p.pendingAskOffset === null && p.allowImport && Object.entries(p).every(([k, v]) => ['sell', 'askOffset', 'allowImport', 'royalty', 'pendingRoyalty'].includes(k) || v === null || v === undefined);
/**
 * Settings by product and by kind of building. The buyer's stand wherever it already ran that kind of building or had set
 * something; for the rest the bought company's carry on, so that its buildings work as they did. `had` is what the buyer ran.
 */
function mergeSettings(buyer: GameState, target: GameState, had: Set<ProductId>): void {
  if (!byPerson(target) || buyer.ai) {
    for (const f of target.facilities) if (!had.has(f.recipe)) policyOf(buyer, f.recipe).sell = true;
    return;
  }
  for (const [id, theirs] of Object.entries(target.policy) as [ProductId, ProductPolicy][]) {
    const mine = buyer.policy[id];
    if (had.has(id)) continue;
    // The licences it offered end with it. The buyer's own go on.
    const { royalty: _, pendingRoyalty: __, ...kept } = theirs;
    if (!mine || untouched(mine)) buyer.policy[id] = { ...kept, ...(mine?.royalty === undefined ? {} : { royalty: mine.royalty }), ...(mine?.pendingRoyalty === undefined ? {} : { pendingRoyalty: mine.pendingRoyalty }) }; else mine.sell ||= theirs.sell;
  }
  for (const [id, weeks] of Object.entries(target.parByType ?? {}) as [ProductId, number][]) if (!had.has(id)) (buyer.parByType ??= {})[id] ??= weeks;
  for (const [key, limit] of Object.entries(target.buyLimits ?? {})) if (!had.has(key.split(':')[0] as ProductId)) (buyer.buyLimits ??= {})[key] ??= limit;
  for (const [id, log] of Object.entries(target.salesLog ?? {}) as [ProductId, NonNullable<NonNullable<GameState['salesLog']>[ProductId]>][]) if (!had.has(id)) (buyer.salesLog ??= {})[id] ??= log;
}

/**
 * Makes a bought building one the buyer can run. A building a player put up stays as it is, with its land and machines. A
 * player gets a block as one entry with its lease and its machines; a computer-run company gets a plain block.
 */
function convert(s: GameState, buyer: GameState, f: Facility): void {
  f.id = buyer.nextFacilityId++;
  f.pnl = zeroSitePnl(); delete f.pnlPrev;
  if (buyer.ai) {
    const machines = f.machines ? machineCount(f) : 0;
    f.count = Math.max(1, Math.round(levelScale(f.level) * countOf(f)));
    Object.assign(f, { level: 1, staffPct: 100, stance: 'standard', paused: false, automation: 0, extraMachines: 0, maintFloor: K.defaultMaintFloor, useOptional: usesPremium(buyer, f.recipe) });
    if (f.prestige) f.prestige = { now: f.prestige.now };
    if (usesMachines(f.recipe) && f.machines) f.condition = machines > 0 ? Math.min(1, Math.max(0, (f.machineQ ?? 0) / K.marketQuality)) : 0;
    for (const k of ['machines', 'machineWant', 'machineQ', 'machineMinQ', 'machineMaxPrice', 'replaceBelowQ', 'replaceNow', 'traded', 'features', 'saasPct', 'saasLive', 'aiLive', 'compLive', 'soilFloor', 'chemCap', 'winterFallow', 'peaker', 'land', 'laborValue', 'retool', 'premium', 'clearBelow'] as const) delete f[k];
    if (f.crop) f.cropSites = f.count;
    if (f.reserve !== undefined) f.reserveSites = f.count;
    return;
  }
  if (f.land) return;
  f.land = leased(s, f.city ?? 0, homeDistrict(f.recipe), blockUnits(f));
  f.autoProspect = true;
  f.soilFloor ??= K.aiSoilFloor;
  // With machines on record one by one, `condition` is only their quality said another way: it must not be counted again.
  if (usesMachines(f.recipe) && !f.machines) {
    const n = machineCount(f);
    f.machines = [{ n, q: (f.machineQ ?? K.marketQuality) * f.condition, v: Math.round((f.book * K.restoreCostShareOfCapex) / Math.max(1, n)), d: 0 }];
    f.machineWant = n;
    f.extraMachines = 0;
  }
}

/**
 * Buys all of `target` for `buyer` and merges it. The caller has checked that it may. `s` is any company of the realm. A
 * bought company of a player is left empty, for the caller to reset.
 */
export function takeOver(any: GameState, buyer: GameState, target: GameState): TakeoverRecord {
  const s = worldOf(any) as GameState;
  if (computerRun(target)) throw new Error(`${keyOf(target)} is computer-run and cannot be taken over`);
  const gap = buyoutGap(s, buyer, target);
  if (gap) throw new Error(gap.why);
  takeBackBatches(target);
  const plan = stockPlanOf(target);
  // What the target sold since the last tick is not taxed or charged overhead yet: that passes to the buyer, and so do the customers.
  // The first days and the account belong to the founder and stay behind.
  if (target.early) {
    const e = target.early, mine = (buyer.early ??= { flows: {}, revenue: 0, pretax: 0, soldLocal: {}, trades: [], took: {} });
    mine.revenue += e.revenue; mine.pretax += e.pretax; mine.trades.push(...e.trades);
    for (const [k, n] of Object.entries(e.soldLocal)) mine.soldLocal[k] = (mine.soldLocal[k] ?? 0) + n;
    delete target.early;
  }
  const book = s.capital!, key = keyOf(buyer), old = keyOf(target), x = listingOf(s, old)!, y = listingOf(s, key)!;
  const terms = termsOfDeal(s, buyer, target), l = buyer.ledger, t = target.ledger, { price, fresh } = terms, inCash = terms.path === 'cash';
  if (terms.error) throw new Error(terms.error);
  // The bought company's executives leave with what they are owed: out of its cash, and what that does not cover comes along as its overdraft.
  const severance = severanceOwed(target), covered = Math.min(severance, Math.max(0, t.cash));
  if (severance) {
    post(t, { severance, cash: -covered, overdraft: covered - severance }, target.cf, 'operating');
    target.tax.ytdPretax -= severance;
  }
  const gradeBefore = buyer.credit!.grade, last = working(target, F.scoreWeeks), weeks = Math.max(1, last.toTick - last.fromTick);
  // Its executives are gone, so what they cost in that year is no part of what its new owner gets.
  const { execPay, hiring, severance: paidOff } = last.income, gone = ((execPay + hiring + paidOff) * F.scoreWeeks) / weeks;
  const year: MergedYear = { tick: s.tick, ebit: yearEbit(target, last) + gone, costs: weeklyCosts(target, last) - execPay / weeks, interest: (last.income.interest * F.scoreWeeks) / weeks + mergedPart(target, 'interest') };
  // 1. The bill, with a premium for control: for the founder's shares, and for a private buyer for everybody else's too. The buyer's founder's own come in at the
  // plain price, as do all but the founder's where new shares are given for them.
  const toFounder = terms.cash.founder, toOthers = terms.cash.pool + terms.cash.personal + terms.cash.others + terms.cash.gov, paid = toFounder + toOthers;
  const exchanged = Math.round((price * (inCash ? (buyer.ai ? 0 : sharesHeldBy(buyer, old)) : x.shares - x.held.founder)) / SHARE);
  // 2. The money: cash, the credit line, then a loan at what the credit line costs this company today.
  const cash = Math.min(paid, Math.max(0, l.cash)), credit = Math.min(paid - cash, creditAvailable(buyer)), loan = paid - cash - credit;
  const rate = K.baseRate + creditSpread(buyer, gradeBefore);
  if (credit) post(l, { cash: credit, revolver: -credit }, buyer.cf, 'financing');
  if (loan) {
    buyer.takeoverLoan = blend(buyer.takeoverLoan, -l.acquisitionLoan, { ticksLeft: F.acquisitionTicks, rate }, loan);
    buyer.takeoverLoan.ticksLeft = F.acquisitionTicks;
    post(l, { cash: loan, acquisitionLoan: -loan }, buyer.cf, 'financing');
  }
  year.interest += (credit + loan) * rate;
  // Computer-run companies offer no used machines: a dealer takes them.
  if (buyer.ai) for (const x of [...(target.usedMachines ?? [])]) sellToDealer(target, x);
  // 3. A computer-run buyer rents its land and orders no surveys: land goes back to the cities, and surveys and finds not built on end, with nothing paid for them.
  if (buyer.ai) {
    for (const x of target.surveys ?? []) writeOffFee(target, x);
    for (const p of target.plots ?? []) writeOffFee(target, p.find);
    target.surveys = [];
    if (computerRun(buyer)) clearHeldBonds(target); // the computer's companies hold no bonds: investors buy them
    for (const f of target.facilities) { releaseLand(target, f.city ?? 0, f.land); delete f.land; }
    for (const d of (s.haul?.terminals ?? []).filter((d) => d.owner === old)) { releaseLand(target, d.city, d.land); delete d.land; }
    for (const d of target.plots ?? []) releaseLand(target, d.city, d);
    target.plots = [];
  }
  const cashGained = t.cash;
  // 4. What was bought, at what was paid for it. Assets that cost less than they stood at are written down in step; anything paid beyond them is goodwill.
  // What a player built keeps its cost and write-off so far, both, so that it is written down on the same clock as before. A block starts anew at its net value.
  const hauls = [...(s.haul?.lanes ?? []), ...(s.haul?.terminals ?? [])].filter((d) => d.owner === old), things = [...target.facilities, ...hauls];
  const lots: { cost: number }[] = [...Object.values(target.inv), ...Object.values(target.wip ?? {}), ...target.facilities.flatMap((f) => f.crop ?? []), ...(target.usedMachines ?? [])];
  const assumed = -LIABILITY_ACCOUNTS.reduce((a, k) => a + t[k], 0), worth = paid + exchanged + assumed - t.cash - t.bondsHeld;
  const studied = joinBoughtResearch(buyer, target);
  const plots = holdingsOf(target).map((h) => h.land), finds: { fee?: number }[] = [...(target.surveys ?? []), ...(target.plots ?? []).flatMap((p) => p.find ?? [])];
  const stood = things.reduce((a, d) => a + d.book - d.accumDep, 0) + [...lots, ...plots].reduce((a, h) => a + h.cost, 0) + finds.reduce((a, x) => a + (x.fee ?? 0), 0) + studied.reduce((a, x) => a + x.book, 0);
  const scale = stood > 0 ? Math.min(1, Math.max(0, worth) / stood) : 0, cut = (n: number): number => (scale < 1 ? Math.floor(n * scale) : n);
  let plant = 0, off = 0, stock = 0, land = 0, fees = 0, research = 0;
  for (const d of things) {
    if (!buyer.ai && (!('recipe' in d) || d.land)) { d.book = cut(d.book); d.accumDep = cut(d.accumDep); } else { d.book = cut(d.book - d.accumDep); d.accumDep = 0; }
    plant += d.book; off += d.accumDep;
    if (!('recipe' in d) || scale === 1) continue;
    for (const k of ['depositCost', 'depletionDue'] as const) if (d[k] !== undefined) d[k] = cut(d[k]!);
    if (d.prospect?.cost) d.prospect.cost = cut(d.prospect.cost);
    for (const x of d.features ?? []) x.v = cut(x.v);
    for (const m of d.machines ?? []) { if (m.v !== undefined) m.v *= scale; if (m.d !== undefined) m.d = cut(m.d); }
  }
  for (const h of lots) { h.cost = cut(h.cost); stock += h.cost; }
  for (const x of target.usedMachines ?? []) x.dep = cut(x.dep);
  for (const h of plots) { h.cost = cut(h.cost); land += h.cost; }
  for (const x of finds) if (x.fee) { x.fee = cut(x.fee); fees += x.fee; }
  for (const { id, cost, book } of studied) { const x = { cost: cut(cost), book: cut(book) }; research += x.book; if (x.book) buyer.researchBook = { ...buyer.researchBook, [id]: x }; }
  let rest = worth - (plant - off) - stock - land - fees - research;
  if (rest > 0 && scale < 1 && things.length) { things[0].book += rest; plant += rest; rest = 0; } // the cents that rounding left
  const goodwill = Math.max(0, rest), gain = Math.max(0, -rest), debts: Partial<Record<Account, number>> = {};
  for (const k of LIABILITY_ACCOUNTS) if (t[k]) debts[k] = t[k];
  // Terms first: they are weighed by the balances from before.
  buyer.taxLoan = blend(buyer.taxLoan, -l.taxLoan, target.taxLoan, -t.taxLoan);
  buyer.takeoverLoan = blend(buyer.takeoverLoan, -l.acquisitionLoan, target.takeoverLoan, -t.acquisitionLoan);
  if (l.acquisitionLoan + t.acquisitionLoan === 0) delete buyer.takeoverLoan;
  if (l.absenceLoan + t.absenceLoan < 0) buyer.absenceLoan = { rate: (l.absenceLoan * (buyer.absenceLoan?.rate ?? 0) + t.absenceLoan * (target.absenceLoan?.rate ?? 0)) / (l.absenceLoan + t.absenceLoan), graceLeft: Math.max(buyer.absenceLoan?.graceLeft ?? 0, target.absenceLoan?.graceLeft ?? 0) };
  post(l, { ppe: plant, accumDep: -off, inventory: stock, land, surveys: fees, research, goodwill, bondsHeld: t.bondsHeld, cash: t.cash - paid, paidIn: -exchanged, disposal: -gain, ...debts }, buyer.cf, 'investing');
  buyer.goodwillWeekly = Math.ceil(l.goodwill / F.goodwillTicks);
  buyer.tax.ytdPretax += Math.max(0, target.tax.ytdPretax);
  buyer.tax.ytdAccrued += target.tax.ytdAccrued;
  buyer.tax.graceTicksLeft = Math.max(buyer.tax.graceTicksLeft, target.tax.graceTicksLeft);
  // 5. The holders.
  if (!target.ai) { target.personal.cash += toFounder; portfolioOf(target).ownSales += toFounder; }
  else if (toFounder + target.personal.cash) { book.others = (book.others ?? 0) + toFounder + target.personal.cash; target.personal.cash = 0; }
  if (inCash) {
    // Everyone is out, as in a sale. What founders gain on it joins their exit tax.
    book.pool.cash += terms.cash.pool; book.pool.income += terms.cash.pool - x.poolCost;
    if (terms.cash.others) book.others = (book.others ?? 0) + terms.cash.others;
    if (x.held.gov) governmentSold(s, old, x.held.gov, terms.cash.gov);
    for (const h of terms.holders) {
      const p = portfolioOf(h.c);
      h.c.personal.cash += h.cash; p.sold += h.cash; p.gains += h.cash - p.shares[old].cost;
      delete p.shares[old];
      h.c.exceptions.push({ level: 'info', role: 'CFO', amount: h.cash, text: `Your shares of ${nameOf(target)} were bought`, note: `${nameOf(buyer)} took the company over and paid every shareholder $${((price * (1 + terms.rate)) / 100).toFixed(2)} a share, ${Math.round(terms.rate * 100)}% above the market value. The money is in your own cash.` });
    }
  } else {
    y.held.founder += fresh.founder; y.held.pool += fresh.pool; y.held.personal += fresh.personal;
    if (fresh.others) y.held.others = (y.held.others ?? 0) + fresh.others;
    if (fresh.gov) holdByGovernment(y.held, fresh.gov);
    if (x.held.gov) governmentExchanges(s, old, key, fresh.gov ?? 0);
    y.shares += fresh.founder + fresh.pool + fresh.personal + fresh.others + (fresh.gov ?? 0);
    y.poolCost += x.poolCost;
    // What founders paid for their shares carries over; nothing is gained or lost until the new ones are sold.
    for (const h of terms.holders) {
      const p = portfolioOf(h.c), mine = p.shares[old];
      delete p.shares[old];
      if (h.fresh) { const to = (p.shares[key] ??= { n: 0, cost: 0 }); to.n += h.fresh; to.cost += mine.cost; }
      else p.gains -= mine.cost; // too few to make a thousandth of a new share
    }
  }
  const own = buyer.ai ? undefined : buyer.personal.portfolio?.shares[old];
  if (own) { portfolioOf(buyer).sold += own.cost; buyer.personal.invested += own.cost; delete buyer.personal.portfolio!.shares[old]; }
  // 6. The bonds stay out and are now the buyer's.
  for (const b of [...bondsIssuedBy(book, old), ...book.closed.filter((b) => b.issuer === old)]) b.issuer = key;
  if (target.credit?.missed) buyer.credit!.missed ??= target.credit.missed;
  dropOffers(book, target);
  mergeHeldBonds(book, buyer, target);
  markBonds(s);
  // 7. Buildings, land, surveys, freight, stock and customers.
  mergeSettings(buyer, target, new Set(buyer.facilities.map((f) => f.recipe)));
  const was = new Map(target.facilities.map((f) => [f.id, f]));
  for (const f of target.facilities) { convert(s, buyer, f); buyer.facilities.push(f); }
  // Machines on the market stay on it. One from a building the company no longer had keeps no building's number.
  for (const x of target.usedMachines ?? []) { const id = buyer.nextUsedId ?? 1; buyer.nextUsedId = id + 1; (buyer.usedMachines ??= []).push({ ...x, id, from: was.get(x.from)?.id ?? 0 }); }
  for (const x of target.plots ?? []) { buyer.nextPlotId ??= 1; delete x.ask; delete x.offerId; (buyer.plots ??= []).push({ ...x, id: buyer.nextPlotId++ }); }
  // Two rounds under way become one, reviewed when both are back.
  for (const x of target.surveys ?? []) { buyer.nextSurveyId ??= 1; (buyer.surveys ??= []).push({ ...x, id: buyer.nextSurveyId++ }); }
  // Land the bought company once sold: now the buyer is who may not have it back for less.
  for (const x of companiesOf(s).flatMap((c) => c.plots ?? [])) if (x.from === old) x.from = key;
  for (const x of buyer.plots ?? []) if (x.from === key) delete x.from;
  for (const d of hauls) {
    d.owner = key;
    if ('kind' in d && !buyer.ai) d.land ??= leased(s, d.city, TRANSPORT.terminals[d.kind].district, terminalUnits(d.kind, terminalLevels(d)));
  }
  const cities = Math.max(1, s.cities?.length ?? 1), placed = (c: GameState, id: ProductId): number[] => {
    const at = c.invAt?.[id];
    if (at) return at;
    const row = new Array<number>(cities).fill(0);
    row[originsOf(c, id)[0] ?? 0] = c.inv[id]?.qty ?? 0;
    return row;
  };
  for (const id of Object.keys(target.inv) as ProductId[]) {
    const mine = placed(buyer, id), theirs = placed(target, id);
    (buyer.invAt ??= {})[id] = mine.map((n, i) => n + (theirs[i] ?? 0));
    addLot(holdingOf(buyer, id), target.inv[id]!);
  }
  for (const id of Object.keys(target.wip ?? {}) as ProductId[]) addLot(((buyer.wip ??= {})[id] ??= { qty: 0, cost: 0, quality: target.wip![id]!.quality }), target.wip![id]!);
  for (const [k, n] of Object.entries(target.lastLocal ?? {})) (buyer.lastLocal ??= {})[k] = (buyer.lastLocal[k] ?? 0) + n;
  addStockPlan(buyer, plan);
  for (const [k, n] of Object.entries(target.brand ?? {}) as [ProductId, number][]) (buyer.brand ??= {})[k] = (buyer.brand[k] ?? 0) + n;
  if (target.laneFees) Object.assign((buyer.laneFees ??= {}), target.laneFees);
  // 8. The bought company is gone.
  for (const a of ACCOUNTS) t[a] = 0;
  target.facilities = []; target.inv = {}; target.invAt = {}; target.wip = {}; target.plots = []; target.surveys = []; delete target.usedMachines;
  target.policy = {}; target.parByType = {}; target.buyLimits = {}; target.salesLog = {}; target.brand = {}; target.lastLocal = {}; delete target.laneFees; delete target.stockTargets; delete target.stockLog;
  target.tax = { ytdPretax: 0, ytdAccrued: 0, graceTicksLeft: 0 }; target.taxLoan = { ticksLeft: 0, rate: 0 };
  delete target.takeoverLoan; delete target.absenceLoan; delete target.absence; delete target.rests; delete target.goodwillWeekly; delete target.merged;
  clearExecutives(target);
  forgetResearchTrade(target);
  takeOverResearch(buyer, target); // once the bought company has no goods left, as a bar that moves ages the stock of everybody once
  if (target.ai) {
    book.listings.splice(book.listings.indexOf(x), 1);
    for (const y of book.listings) delete y.bought?.by[old];
    removeCompany(s, target);
    // A product that no computer-run company makes any more is open to a new maker, after the usual wait.
    const made = new Set(computersOf(s).flatMap((c) => c.facilities.map((f) => f.recipe)));
    for (const id of new Set(buyer.facilities.map((f) => f.recipe))) if (s.realmMakers?.[id] && !made.has(id)) {
      delete s.realmMakers[id];
      (s.firstSale ??= {})[id] = s.tick;
      (s.orphaned ??= {})[id] = s.tick;
    }
  } else { x.pressure = 0; x.held = { founder: x.shares, pool: 0, personal: 0 }; x.poolCost = 0; x.public = false; }
  recountLand(s);
  // 9. The rating counts the new debt at once, against what both companies earned over the last year.
  // A company far over its Complexity cap gets little work out of the people it took on, so their old profit counts only as far as their work does.
  if (year.ebit > 0) year.ebit *= laborValueAt(complexity(buyer).ratio);
  buyer.merged = [...(buyer.merged ?? []).filter((m) => s.tick - m.tick < F.mergedWeeks), year];
  buyer.credit!.scored = true;
  rerate(buyer, s.tick);
  reprice(buyer, y);
  const deal: TakeoverRecord = {
    tick: s.tick, buyer: key, target: old, price, buyerPrice: terms.buyerPrice, toFounder, premium: terms.premium, ...(terms.rate === F.controlPremium ? {} : { premiumRate: terms.rate }), ...(severance ? { severance: covered, severanceOwed: severance - covered } : {}), ...(inCash ? { toOthers } : {}), exchanged, newShares: fresh, listed: false, cash, credit, loan, rate,
    weekly: Math.round(loan / F.acquisitionTicks) + Math.round((loan * rate) / K.ticksPerYear), assumed, cashGained, goodwill, gradeBefore, gradeAfter: buyer.credit!.grade,
  };
  (book.takeovers ??= []).push(deal);
  return deal;
}

/** What becomes of the founder of a bought company (`progression.ts`, which this module must not import). */
let playerSold: ((target: GameState, deal: TakeoverRecord) => void) | null = null;
export function onPlayerSold(fn: typeof playerSold): void { playerSold = fn; }
/** The takeover that an order for shares sets off: the buyer's company takes the target over, and a player whose company that was starts a new one. */
export function closeSale(buyer: GameState, target: GameState): void {
  if (!target.ai && !playerSold) throw new Error('progression.ts is not loaded');
  const deal = takeOver(buyer, buyer, target);
  if (!target.ai) playerSold!(target, deal);
}

/** One week of what a takeover left behind, inside the company's weekly close: interest and a part of the loan, and a part of the goodwill. */
export function acquisitionWeek(c: GameState): void {
  const l = c.ledger, loan = c.takeoverLoan;
  if (l.acquisitionLoan < 0 && loan) {
    const { interest, principal } = loanWeek(-l.acquisitionLoan, loan);
    if (interest) post(l, { interest, cash: -interest }, c.cf, 'operating');
    if (principal) post(l, { acquisitionLoan: principal, cash: -principal }, c.cf, 'financing');
    loan.ticksLeft--;
    if (l.acquisitionLoan === 0) delete c.takeoverLoan;
  }
  if (l.goodwill > 0) { const off = Math.min(l.goodwill, c.goodwillWeekly ?? l.goodwill); post(l, { depreciation: off, goodwill: -off }); }
}
/** Pays off part or all of the loan early, from cash. */
export function repayTakeoverLoan(c: GameState, amount: number): string | null {
  const bad = badNumber(amount);
  if (bad) return bad;
  const pay = Math.min(Math.round(amount), -c.ledger.acquisitionLoan);
  if (!(pay > 0)) return 'Nothing to repay';
  if (pay > c.ledger.cash) return 'Not enough corporate cash';
  post(c.ledger, { acquisitionLoan: pay, cash: -pay }, c.cf, 'financing');
  if (c.ledger.acquisitionLoan === 0) delete c.takeoverLoan;
  return null;
}
