/**
 * Takeovers (docs/plans/capital-markets.md, section 16). A holder who passes half of a company has to buy out everyone
 * else in the same operation. The holder's own company pays: from its cash, then its credit line, then a loan over
 * `F.acquisitionTicks` weeks. The bought company's buildings, stock, lanes, debts and taxes move into the buyer's books at
 * what was paid for them, and it stops existing.
 *
 * This module must not import `tick.ts`, `carriers.ts` or `progression.ts`: `state.ts` loads it through `capital.ts`.
 */
import { K } from '../data/constants.ts';
import { D, F, revolverSpread } from '../data/finance.ts';
import type { Grade } from '../data/finance.ts';
import { LAND, homeDistrict, roundUnits } from '../data/land.ts';
import { TRANSPORT } from '../data/transport.ts';
import type { ProductId } from '../data/recipes.ts';
import { bondsIssuedBy, companyOf, portfolioOf } from './bonds.ts';
import { complexity, countOf, creditAvailable, laborValueAt, levelScale, machineCount, usesMachines } from './company.ts';
import { keyOf, rerate, weeklyCosts, yearEbit } from './credit.ts';
import { blockUnits, landPrice, recountLand } from './districts.ts';
import { releaseLand } from './land.ts';
import { ACCOUNTS, LIABILITY_ACCOUNTS, post } from './ledger.ts';
import type { Account } from './ledger.ts';
import { originsOf } from './economy.ts';
import { terminalLevels, terminalUnits } from './routes.ts';
import { averageMid, fairValue, listingOf, reprice, sharesFor } from './shares.ts';
import { holdingOf, policyOf, takeBackBatches, zeroSitePnl } from './state.ts';
import type { Facility, GameState, Holding, LandHolding } from './state.ts';
import { trailing } from './statements.ts';
import { badNumber } from './validate.ts';

/** What a bought company earned (as far as its new owner can still get the work done), cost and paid in interest in its last year, plus the interest on the money that bought it. Costs are per week. */
export interface MergedYear { tick: number; ebit: number; costs: number; interest: number }
/** One closed takeover. Money in cents. */
export interface TakeoverRecord {
  tick: number; buyer: string; target: string;
  /** Per share, in fractions of a cent. */
  price: number;
  /** Paid to the investors, to the founder of the bought company and to any other holder. */
  toPool: number; toFounder: number; toOther: number;
  /** The buyer's own shares at the same price, put into their company, and the new shares they got for it if it is public. */
  contributed: number; newShares: number;
  /** Where the money came from, and the loan's yearly rate and first weekly payment. */
  cash: number; credit: number; loan: number; rate: number; weekly: number;
  /** Debts and taxes taken over, cash that came with the company, and what was paid above the worth of its buildings and stock. */
  assumed: number; cashGained: number; goodwill: number;
  gradeBefore: Grade; gradeAfter: Grade;
}

/** Why this company cannot take over another now, or null. */
export function takeoverRefusal(buyer: GameState): string | null {
  return buyer.credit?.grade === D ? 'A company in default cannot take over another one' : null;
}
/**
 * What every other holder gets per share: today's fair value plus the usual gap to the buying price, or the average price of
 * the last `F.buybackAverageWeeks` weeks if that is higher. What trading has done to today's price does not count, so selling
 * first never makes the deal cheaper.
 */
export function takeoverPrice(s: GameState, key: string): number {
  const c = companyOf(s, key), x = listingOf(s, key);
  return c && x ? Math.max((fairValue(c, x) / x.shares) * (1 + F.shareHalfSpread), averageMid(x)) : 0;
}

const add = (h: Holding, lot: Holding): void => {
  if (lot.qty > 0) h.quality = (h.quality * h.qty + lot.quality * lot.qty) / (h.qty + lot.qty);
  h.qty += lot.qty; h.cost += lot.cost;
};
/** Two loans of one kind become one: the longer term and the average rate. */
function blend(a: { ticksLeft: number; rate: number } | undefined, owedA: number, b: { ticksLeft: number; rate: number } | undefined, owedB: number): { ticksLeft: number; rate: number } {
  if (!b || owedB <= 0) return a ?? { ticksLeft: 0, rate: 0 };
  if (!a || owedA <= 0) return { ...b };
  return { ticksLeft: Math.max(a.ticksLeft, b.ticksLeft), rate: (a.rate * owedA + b.rate * owedB) / (owedA + owedB) };
}
const leased = (s: GameState, city: number, district: LandHolding['district'], units: number): LandHolding =>
  ({ district, owned: 0, cost: 0, rented: roundUnits(units), rent: Math.round(landPrice(s, city, district) * LAND.rentYield) });

/** Makes a bought building one the buyer can run. A player gets the block as one entry with its lease and its machines; a computer-run company gets a plain block. */
function convert(s: GameState, buyer: GameState, f: Facility): void {
  f.id = buyer.nextFacilityId++;
  f.pnl = zeroSitePnl(); delete f.pnlPrev;
  if (buyer.ai) {
    const machines = f.machines ? machineCount(f) : 0;
    f.count = Math.max(1, Math.round(levelScale(f.level) * countOf(f)));
    Object.assign(f, { level: 1, staffPct: 100, stance: 'standard', paused: false, automation: 0, extraMachines: 0, maintFloor: K.defaultMaintFloor, useOptional: false });
    if (usesMachines(f.recipe) && f.machines) f.condition = machines > 0 ? Math.min(1, Math.max(0, (f.machineQ ?? 0) / K.marketQuality)) : 0;
    for (const k of ['machines', 'machineWant', 'machineQ', 'machineMinQ', 'machineMaxPrice', 'replaceBelowQ', 'replaceNow', 'traded', 'features', 'saasPct', 'saasLive', 'aiLive', 'compLive', 'soilFloor', 'chemCap', 'winterFallow', 'peaker', 'land', 'laborValue'] as const) delete f[k];
    if (f.crop) f.cropSites = f.count;
    if (f.reserve !== undefined) f.reserveSites = f.count;
    return;
  }
  f.land = leased(s, f.city ?? 0, homeDistrict(f.recipe), blockUnits(f));
  f.autoProspect = true;
  f.soilFloor ??= K.aiSoilFloor;
  if (usesMachines(f.recipe)) {
    const n = machineCount(f);
    f.machines = [{ n, q: (f.machineQ ?? K.marketQuality) * f.condition, v: Math.round((f.book * K.restoreCostShareOfCapex) / Math.max(1, n)), d: 0 }];
    f.machineWant = n;
    f.extraMachines = 0;
  }
}

/**
 * Buys all of `target` for `buyer` and merges it. The caller has checked that it may. `s` is the realm: one of the two may be
 * the player's own company. A bought player company is left empty, for the caller to reset.
 */
export function takeOver(s: GameState, buyer: GameState, target: GameState): TakeoverRecord {
  takeBackBatches(target);
  // What the target sold since the last tick is not taxed or charged overhead yet: that passes to the buyer.
  if (target.early) {
    const e = target.early, mine = (buyer.early ??= { flows: {}, revenue: 0, pretax: 0, soldLocal: {}, trades: [], took: {} });
    mine.revenue += e.revenue; mine.pretax += e.pretax; mine.trades.push(...e.trades);
    delete target.early;
  }
  const book = s.capital!, key = keyOf(buyer), old = keyOf(target), x = listingOf(s, old)!, y = listingOf(s, key)!;
  const l = buyer.ledger, t = target.ledger, p = portfolioOf(s), price = takeoverPrice(s, old), buyerFair = fairValue(buyer, y);
  const gradeBefore = buyer.credit!.grade, last = trailing(target, F.scoreWeeks), weeks = Math.max(1, last.toTick - last.fromTick);
  const year: MergedYear = { tick: s.tick, ebit: yearEbit(target, last), costs: weeklyCosts(target, last), interest: (last.income.interest * F.scoreWeeks) / weeks };
  // 1. The bill: everyone but the buyer is paid the same per share, and the buyer's own shares go into the company at that price.
  const own = buyer === s ? x.held.personal : 0, others = x.held.personal - own;
  const toPool = Math.ceil(price * x.held.pool), toFounder = Math.ceil(price * x.held.founder), toOther = Math.ceil(price * others);
  const paid = toPool + toFounder + toOther, contributed = Math.floor(price * own);
  // 2. The money: cash, the credit line, then a loan at what the credit line costs this company today.
  const cash = Math.min(paid, Math.max(0, l.cash)), credit = Math.min(paid - cash, creditAvailable(buyer)), loan = paid - cash - credit;
  const rate = K.baseRate + revolverSpread(gradeBefore);
  if (credit) post(l, { cash: credit, revolver: -credit }, buyer.cf, 'financing');
  if (loan) {
    buyer.takeoverLoan = blend(buyer.takeoverLoan, -l.acquisitionLoan, { ticksLeft: F.acquisitionTicks, rate }, loan);
    buyer.takeoverLoan.ticksLeft = F.acquisitionTicks;
    post(l, { cash: loan, acquisitionLoan: -loan }, buyer.cf, 'financing');
  }
  year.interest += (credit + loan) * rate;
  // 3. Land a player's company held goes back to the cities: computer-run companies rent theirs.
  if (buyer.ai) {
    for (const f of target.facilities) { releaseLand(target, f.city ?? 0, f.land); delete f.land; }
    for (const d of (s.haul?.terminals ?? []).filter((d) => d.owner === old)) { releaseLand(target, d.city, d.land); delete d.land; }
    for (const d of target.plots ?? []) releaseLand(target, d.city, d);
    target.plots = [];
  }
  const cashGained = t.cash;
  // 4. What was bought, at what was paid for it. Assets that cost less than they stood at are written down in step; anything paid beyond them is goodwill.
  const hauls = [...(s.haul?.lanes ?? []), ...(s.haul?.terminals ?? [])].filter((d) => d.owner === old), things = [...target.facilities, ...hauls];
  const lots: { cost: number }[] = [...Object.values(target.inv), ...Object.values(target.wip ?? {}), ...target.facilities.flatMap((f) => f.crop ?? [])];
  const assumed = -LIABILITY_ACCOUNTS.reduce((a, k) => a + t[k], 0), worth = paid + contributed + assumed - t.cash;
  const stood = things.reduce((a, d) => a + d.book - d.accumDep, 0) + lots.reduce((a, h) => a + h.cost, 0);
  const scale = stood > 0 ? Math.min(1, Math.max(0, worth) / stood) : 0;
  let plant = 0, stock = 0;
  for (const d of things) {
    d.book = Math.floor((d.book - d.accumDep) * scale); d.accumDep = 0; plant += d.book;
    if ('recipe' in d) for (const k of ['depositCost', 'depletionDue'] as const) if (d[k] !== undefined) d[k] = Math.floor(d[k]! * scale);
  }
  for (const h of lots) { h.cost = Math.floor(h.cost * scale); stock += h.cost; }
  let rest = worth - plant - stock;
  if (rest > 0 && scale < 1 && things.length) { things[0].book += rest; plant += rest; rest = 0; } // the cents that rounding left
  const goodwill = Math.max(0, rest), gain = Math.max(0, -rest), debts: Partial<Record<Account, number>> = {};
  for (const k of LIABILITY_ACCOUNTS) if (t[k]) debts[k] = t[k];
  // Terms first: they are weighed by the balances from before.
  buyer.taxLoan = blend(buyer.taxLoan, -l.taxLoan, target.taxLoan, -t.taxLoan);
  buyer.takeoverLoan = blend(buyer.takeoverLoan, -l.acquisitionLoan, target.takeoverLoan, -t.acquisitionLoan);
  post(l, { ppe: plant, inventory: stock, goodwill, cash: t.cash - paid, paidIn: -contributed, disposal: -gain, ...debts }, buyer.cf, 'investing');
  buyer.goodwillWeekly = Math.ceil(l.goodwill / F.goodwillTicks);
  buyer.tax.ytdPretax += Math.max(0, target.tax.ytdPretax);
  buyer.tax.ytdAccrued += target.tax.ytdAccrued;
  buyer.tax.graceTicksLeft = Math.max(buyer.tax.graceTicksLeft, target.tax.graceTicksLeft);
  // 5. The holders.
  book.pool.cash += toPool; book.pool.income += toPool - x.poolCost;
  if (toFounder) { s.personal.cash += toFounder; p.ownSales += toFounder; }
  let newShares = 0;
  if (p.shares[old]) {
    const got = own ? contributed : toOther;
    if (own) s.personal.invested += contributed; else s.personal.cash += toOther;
    p.sold += got; p.gains += got - p.shares[old].cost;
    delete p.shares[old];
  }
  if (contributed && y.public) { newShares = sharesFor(y, buyerFair, contributed); y.held.founder += newShares; y.shares += newShares; }
  // 6. The bonds stay out and are now the buyer's.
  for (const b of bondsIssuedBy(book, old)) b.issuer = key;
  if (target.credit?.missed) buyer.credit!.missed ??= target.credit.missed;
  // 7. Buildings, freight, stock and customers.
  for (const f of target.facilities) { convert(s, buyer, f); buyer.facilities.push(f); policyOf(buyer, f.recipe).sell = true; }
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
    add(holdingOf(buyer, id), target.inv[id]!);
  }
  for (const id of Object.keys(target.wip ?? {}) as ProductId[]) add(((buyer.wip ??= {})[id] ??= { qty: 0, cost: 0, quality: target.wip![id]!.quality }), target.wip![id]!);
  for (const [k, n] of Object.entries(target.lastLocal ?? {})) (buyer.lastLocal ??= {})[k] = (buyer.lastLocal[k] ?? 0) + n;
  for (const [k, n] of Object.entries(target.brand ?? {}) as [ProductId, number][]) (buyer.brand ??= {})[k] = (buyer.brand[k] ?? 0) + n;
  if (target.laneFees) Object.assign((buyer.laneFees ??= {}), target.laneFees);
  // 8. The bought company is gone.
  for (const a of ACCOUNTS) t[a] = 0;
  target.facilities = []; target.inv = {}; target.invAt = {}; target.wip = {};
  target.tax = { ytdPretax: 0, ytdAccrued: 0, graceTicksLeft: 0 }; target.taxLoan = { ticksLeft: 0, rate: 0 };
  delete target.takeoverLoan; delete target.goodwillWeekly; delete target.merged;
  if (target.ai) {
    book.listings.splice(book.listings.indexOf(x), 1);
    s.rivals = s.rivals!.filter((c) => c !== target);
    // A product that no computer-run company makes any more is open to a new maker, after the usual wait.
    const made = new Set(s.rivals.flatMap((c) => c.facilities.map((f) => f.recipe)));
    for (const id of new Set(buyer.facilities.map((f) => f.recipe))) if (s.realmMakers?.[id] && !made.has(id)) {
      delete s.realmMakers[id];
      (s.firstSale ??= {})[id] = s.tick;
      (s.orphaned ??= {})[id] = s.tick;
    }
  } else { x.held = { founder: x.shares, pool: 0, personal: 0 }; x.poolCost = 0; x.public = false; }
  recountLand(s);
  // 9. The rating counts the new debt at once, against what both companies earned over the last year.
  // A company far over its Complexity cap gets little work out of the people it took on, so their old profit counts only as far as their work does.
  if (year.ebit > 0) year.ebit *= laborValueAt(complexity(buyer).ratio);
  buyer.merged = [...(buyer.merged ?? []).filter((m) => s.tick - m.tick < F.mergedWeeks), year];
  buyer.credit!.scored = true;
  rerate(buyer, s.tick);
  reprice(buyer, y);
  const deal: TakeoverRecord = {
    tick: s.tick, buyer: key, target: old, price, toPool, toFounder, toOther, contributed, newShares, cash, credit, loan, rate,
    weekly: Math.round(loan / F.acquisitionTicks) + Math.round((loan * rate) / K.ticksPerYear), assumed, cashGained, goodwill, gradeBefore, gradeAfter: buyer.credit!.grade,
  };
  (book.takeovers ??= []).push(deal);
  return deal;
}

/** One week of what a takeover left behind, inside the company's weekly close: interest and a part of the loan, and a part of the goodwill. */
export function acquisitionWeek(c: GameState): void {
  const l = c.ledger, loan = c.takeoverLoan;
  if (l.acquisitionLoan < 0 && loan) {
    const owed = -l.acquisitionLoan, interest = Math.round((owed * loan.rate) / K.ticksPerYear), principal = loan.ticksLeft <= 1 ? owed : Math.round(owed / loan.ticksLeft);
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
