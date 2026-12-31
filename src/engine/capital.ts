/**
 * The realm's capital book and its weekly step (docs/plans/capital-markets.md): every company's
 * credit file, the investor pool that household savings pay into, and the bonds and shares it holds.
 *
 * This module must not import `tick.ts` or `carriers.ts`: `state.ts` loads it, and the carriers
 * register themselves with `company.ts` as they load.
 */
import { K } from '../data/constants.ts';
import { CCC, D, F } from '../data/finance.ts';
import type { Grade } from '../data/finance.ts';
import { midPrice, poolAssets, portfolioOf, rivalIssues, settleDues } from './bonds.ts';
import { portfolioWorth } from './brokerage.ts';
import { creditAssets, creditAvailable, setPortfolioWorth } from './company.ts';
import { keyOf, newCreditFile, rerate } from './credit.ts';
import { ACCOUNTS, assertBalanced } from './ledger.ts';
import { ownersOff, payOwners } from './owners.ts';
import { windUpRival } from './insolvency.ts';
import { ensureListings, fadePressure, repriceAll, rivalPayouts } from './shares.ts';
import type { GameState } from './state.ts';
import type { TakeoverRecord } from './takeover.ts';

export interface Bond {
  id: number; issuer: string;
  /** Outstanding face value, cents. */
  face: number;
  couponBp: number; issued: number; matures: number; gradeAtIssue: Grade;
  /** Unpaid interest, cents, and the part of it that was due and not paid. */
  accrued: number; overdue: number;
  /** Face by holder; sums to `face`. */
  held: { pool: number; personal: number };
  poolCost: number; pressure: number;
}
export interface Listing {
  key: string; public: boolean; shares: number;
  /** Sums to `shares`. */
  held: { founder: number; pool: number; personal: number };
  poolCost: number; pressure: number;
  /** Published equity value in cents, and price per share in cents. */
  fair: number; mid: number;
  lastIssue: number; lastBuyback: number; lastFounderSale: number;
  /** Shares each buyer has bought in the week `tick`: `F.buyPerTick` limits them together. */
  bought?: { tick: number; by: Record<string, number> };
  /** Weeks its owners refinanced it. */
  rights: number[];
  history: { tick: number; mid: number; fair: number }[];
  /** Computer-run companies: each month's operating result after tax, and the operating assets behind it, over one business cycle. */
  results?: { earned: number; assets: number }[];
}
export interface CapitalBook {
  pool: { cash: number; contributed: number; distributed: number; income: number; fees: number; weekLeft: number };
  bonds: Bond[]; nextBondId: number;
  closed: { id: number; issuer: string; how: 'repaid' | 'called' | 'defaulted'; tick: number; lossFace: number }[];
  listings: Listing[];
  /** Every takeover so far. */
  takeovers?: TakeoverRecord[];
  /** Cash owed to the founder inside a tick, and the bond payments it is made of; 0 and empty outside it. */
  personalDue: number;
  dues: { bond: number; coupon: number; principal: number; closes: boolean }[];
}
/** The founder's own securities. */
export interface Portfolio {
  shares: Record<string, { n: number; cost: number }>;
  bonds: Record<number, { face: number; cost: number }>;
  bought: number; sold: number;
  coupons: number; dividends: number; gains: number;
  ownSales: number;
}

/** What the realm's households save in a week, in cents. */
const weekSaving = (s: GameState): number => (s.econ ?? []).reduce((a, e) => a + e.spending.saved, 0);

/** Gives every company in the realm whatever capital records it lacks. Safe to call at any time, so old saves heal. */
export function ensureCapital(s: GameState): void {
  setPortfolioWorth(portfolioWorth);
  for (const c of [s, ...(s.rivals ?? [])]) {
    c.credit ??= newCreditFile(c.tick);
    if (ACCOUNTS.some((a) => c.ledger[a] === undefined))
      for (const l of [c.ledger, ...c.history.map((h) => h.ledger)]) for (const a of ACCOUNTS) l[a] ??= 0;
  }
  portfolioOf(s);
  if (!s.capital && s.econ?.length) {
    const cash = Math.floor(F.poolEndowmentWeeks * weekSaving(s));
    s.capital = {
      pool: { cash, contributed: cash, distributed: 0, income: 0, fees: 0, weekLeft: Math.floor(F.poolWeeklyShare * cash) },
      bonds: [], nextBondId: 1, closed: [], listings: [], personalDue: 0, dues: [],
    };
  }
  for (const r of s.rivals ?? []) r.capital = s.capital;
  ensureListings(s);
}

/**
 * The weekly test for default. A company that fails it is rated D at once; good standing for a while brings it back to CCC.
 * Returns true when it has not been put right in time and the company has to be wound up.
 */
export function defaultCheck(c: GameState, tick: number): boolean {
  const file = (c.credit ??= newCreditFile(tick)), owed = -c.ledger.overdraft;
  const over = owed > 0 && owed > F.defaultOverdraftShare * creditAssets(c);
  file.overdraftWeeks = over ? file.overdraftWeeks + 1 : 0;
  const failing = file.missed !== undefined || file.overdraftWeeks >= F.defaultWeeks;
  const set = (grade: Grade) => {
    file.grade = grade; file.since = tick; file.cureWeeks = 0;
    const last = file.history.at(-1);
    if (last?.tick === tick) last.grade = grade;
  };
  const ends = F.insolvency[c.ai ? 'rivals' : 'player'] === 'windUp';
  if (file.grade !== D) {
    delete file.defaultWeeks;
    if (failing) {
      set(D);
      file.defaultWeeks = 0;
      c.exceptions.push({ level: 'bad', role: 'CFO', text: 'The company is in default', note: `${file.missed ? 'A bond payment was missed.' : 'The overdraft was too large for too long.'} It gets no new credit and cannot pay its owners until this is put right for ${F.cureWeeks} weeks.${ends ? ` In ${F.windUpWeeks} weeks it is wound up.` : ''}` });
    } else if (over) {
      const left = F.defaultWeeks - file.overdraftWeeks;
      c.exceptions.push({ level: 'bad', role: 'CFO', amount: owed, text: `Default in ${left} wk unless the overdraft shrinks`, note: `It is over ${Math.round(F.defaultOverdraftShare * 100)}% of what the company owns. Raise cash or cut costs.` });
    }
    return false;
  }
  const bad = file.missed !== undefined || over;
  file.defaultWeeks = (file.defaultWeeks ?? 0) + (bad ? 1 : 0);
  if (ends && bad && file.defaultWeeks >= F.windUpWeeks) return true;
  const left = F.windUpWeeks - file.defaultWeeks;
  file.cureWeeks = bad ? 0 : file.cureWeeks + 1;
  if (file.cureWeeks >= F.cureWeeks) {
    set(CCC);
    c.exceptions.push({ level: 'info', role: 'CFO', text: 'The company is out of default', note: 'It is rated CCC and can earn back one grade a month.' });
  } else if (bad && ends) c.exceptions.push({ level: 'bad', role: 'CFO', amount: owed || undefined, text: `Wound up in ${left} wk unless ${file.missed ? 'the bond money is paid' : 'the overdraft shrinks'}`, note: 'Lenders are then paid first, you keep what is left, and a new company starts without a bonus.' });
  else if (file.missed) c.exceptions.push({ level: 'bad', role: 'CFO', text: 'Bond money is overdue', note: 'It costs extra interest and is paid as soon as there is cash for it.' });
  return false;
}

/** Warns the player while a bond that falls due within a quarter is not covered. */
function warnMaturities(s: GameState): void {
  for (const b of s.capital!.bonds) {
    const left = b.matures - s.tick;
    if (b.issuer === keyOf(s) && left > 0 && left <= 12 && b.face > s.ledger.cash + creditAvailable(s))
      s.exceptions.push({ level: left <= 4 ? 'bad' : 'warn', role: 'CFO', amount: b.face, text: `Bond repayment in ${left} wk is not covered`, note: 'Cash and the credit line would fall short. Raise cash or sell a new bond.' });
  }
}

/** One week of capital markets, after every company has closed its books. The order is fixed: see the plan, section 7. `windUpPlayer` resets a failed player company. */
export function capitalStep(s: GameState, tick: number, windUpPlayer?: (s: GameState) => void): void {
  const companies = [s, ...(s.rivals ?? [])], book = s.capital;
  settleDues(s);
  const saving = weekSaving(s);
  if (book) {
    if (F.poolFromSavings) { const paid = Math.floor(F.poolSavingsShare * saving); book.pool.cash += paid; book.pool.contributed += paid; }
    for (const x of [...book.listings, ...book.bonds]) fadePressure(x);
  }
  if (tick % K.ticksPerMonth === 0) for (const c of companies) rerate(c, tick);
  for (const c of companies) {
    if (!defaultCheck(c, tick)) continue;
    if (c.ai) { if (book) windUpRival(s, c, tick); } else windUpPlayer?.(s);
  }
  if (book) {
    if (tick % 12 === 0) {
      rivalIssues(s, tick);
      rivalPayouts(s, tick);
      const spare = book.pool.cash - Math.floor(F.poolTargetWeeks * saving);
      if (spare > 0) { book.pool.cash -= spare; book.pool.distributed += spare; payOwners(s, Math.floor(F.poolToOwners * spare)); }
    }
    repriceAll(s, tick);
    book.pool.weekLeft = Math.floor(F.poolWeeklyShare * book.pool.cash);
    warnMaturities(s);
  }
  const rank = { bad: 0, warn: 1, info: 2 };
  s.exceptions.sort((a, b) => rank[a.level] - rank[b.level]);
  if (F.checks) assertCapitalConserved(s);
}

/** Throws unless every bond, the pool, the founder's portfolio and every ledger agree to the cent. */
export function assertCapitalConserved(s: GameState): void {
  const fail = (what: string): never => { throw new Error(`Capital book, week ${s.tick}: ${what}`); };
  const whole = (n: number) => Number.isSafeInteger(n) && n >= 0;
  const companies = [s, ...(s.rivals ?? [])], book = s.capital;
  for (const c of companies) assertBalanced(c.ledger);
  if (ownersOff(s)) fail(`the purse of company owners in city ${ownersOff(s)} does not add up`);
  if (!book) return;
  const face = new Map<string, number>(), accrued = new Map<string, number>();
  let costs = 0;
  const p = s.personal.portfolio;
  for (const b of book.bonds) {
    if (![b.face, b.accrued, b.overdue, b.held.pool, b.held.personal, b.poolCost].every(whole)) fail(`bond ${b.id} has a bad amount`);
    if (b.held.pool + b.held.personal !== b.face) fail(`bond ${b.id} is not fully held`);
    if (b.overdue > b.accrued) fail(`bond ${b.id} has more overdue than owed`);
    if ((p?.bonds[b.id]?.face ?? 0) !== b.held.personal) fail(`the founder's holding of bond ${b.id} differs`);
    face.set(b.issuer, (face.get(b.issuer) ?? 0) + b.face);
    accrued.set(b.issuer, (accrued.get(b.issuer) ?? 0) + b.accrued);
    costs += b.poolCost;
  }
  for (const c of companies) {
    const key = keyOf(c);
    if ((face.get(key) ?? 0) !== -c.ledger.bonds) fail(`${key} owes ${-c.ledger.bonds} on its books and ${face.get(key) ?? 0} in bonds`);
    if ((accrued.get(key) ?? 0) !== -c.ledger.bondInterest) fail(`${key} owes ${-c.ledger.bondInterest} interest on its books and ${accrued.get(key) ?? 0} in bonds`);
    face.delete(key);
  }
  if (face.size) fail(`bonds without a company: ${[...face.keys()].join(', ')}`);
  const names = new Set(companies.map(keyOf));
  if (book.listings.length !== companies.length || new Set(book.listings.map((x) => x.key)).size !== companies.length) fail('there is not one listing for each company');
  for (const x of book.listings) {
    if (!names.has(x.key)) fail(`${x.key} is listed and does not exist`);
    if (![x.shares, x.held.founder, x.held.pool, x.held.personal, x.poolCost].every(whole)) fail(`${x.key} has a bad share count`);
    if (x.held.founder + x.held.pool + x.held.personal !== x.shares) fail(`the shares of ${x.key} are not fully held`);
    if (!x.public && x.held.pool + x.held.personal > 0) fail(`${x.key} is private and has outside shareholders`);
    if (x.key !== keyOf(s) && x.held.founder > 0) fail(`${x.key} is held by the wrong founder`);
    if (x.held.personal > F.controlShare * x.shares) fail(`${x.key} has a majority holder who has not taken it over`);
    if ((p?.shares[x.key]?.n ?? 0) !== x.held.personal) fail(`the founder's holding of ${x.key} differs`);
    costs += x.poolCost;
  }
  const { pool } = book;
  if (![pool.cash, pool.contributed, pool.distributed, pool.weekLeft].every(whole)) fail('the pool has a bad amount');
  if (pool.cash + costs !== pool.contributed - pool.distributed + pool.income) fail(`the pool is off by ${pool.cash + costs - (pool.contributed - pool.distributed + pool.income)}`);
  if (book.personalDue !== 0 || book.dues.length) fail('money owed to the founder was not paid');
  if (p) {
    const held = [...Object.values(p.bonds), ...Object.values(p.shares)].reduce((a, x) => a + x.cost, 0);
    if (held !== p.bought - p.sold + p.gains) fail('the founder\'s portfolio does not add up');
    for (const id of Object.keys(p.bonds)) if (!book.bonds.some((b) => b.id === Number(id))) fail(`the founder holds bond ${id}, which no longer exists`);
    for (const key of Object.keys(p.shares)) if (!names.has(key)) fail(`the founder holds shares of ${key}, which no longer exists`);
  }
}

export interface PoolView { cash: number; bondsAtCost: number; bondsAtPrice: number; sharesAtCost: number; sharesAtPrice: number; assets: number; weekLeft: number; contributed: number; distributed: number; income: number; fees: number; weekSaving: number }
/** The investor pool as a screen would show it. `assets` is everything at cost. Changes nothing. */
export function poolView(s: GameState): PoolView | null {
  const book = s.capital;
  if (!book) return null;
  const { cash, weekLeft, contributed, distributed, income, fees } = book.pool, bondsAtCost = poolAssets(book) - cash;
  const sharesAtCost = book.listings.reduce((a, x) => a + x.poolCost, 0), assets = cash + bondsAtCost + sharesAtCost;
  return { cash, bondsAtCost, sharesAtCost, sharesAtPrice: book.listings.reduce((a, x) => a + Math.floor(x.held.pool * x.mid), 0), bondsAtPrice: book.bonds.reduce((a, b) => a + Math.floor(b.held.pool * midPrice(s, b)), 0), assets, weekLeft, contributed, distributed, income, fees, weekSaving: Math.floor(weekSaving(s)) };
}
