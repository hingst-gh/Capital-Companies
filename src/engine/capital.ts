/**
 * The realm's capital book and its weekly step (docs/plans/capital-markets.md): every company's
 * credit file, the investor pool that household savings pay into, and the bonds and shares it holds.
 *
 * This module must not import `tick.ts` or `carriers.ts`: `state.ts` loads it, and the carriers
 * register themselves with `company.ts` as they load.
 */
import { K } from '../data/constants.ts';
import { CCC, D, F, SHARE } from '../data/finance.ts';
import type { Grade } from '../data/finance.ts';
import { absenceOff } from './absence.ts';
import { bondsHeldBy, midPrice, poolAssets, portfolioOf, rivalIssues, settleDues, sharesHeldBy } from './bonds.ts';
import { portfolioWorth } from './brokerage.ts';
import { creditAssets, creditAvailable, setPortfolioWorth } from './company.ts';
import { computerRun, keyOf, newCreditFile, rerate } from './credit.ts';
import { ACCOUNTS, assertBalanced } from './ledger.ts';
import { ownersOff, payOwners } from './owners.ts';
import { companiesOf, humansOf, worldOf } from './realm.ts';
import { windUpRival } from './insolvency.ts';
import { lendsTo, markBonds, settleOffers, withdrawComputerOffers } from './offers.ts';
import { ensureListings, fadePressure, governmentSells, repriceAll, rivalPayouts } from './shares.ts';
import { SAVE_SCHEMA } from './state.ts';
import type { GameState } from './state.ts';
import type { TakeoverRecord } from './takeover.ts';

export interface Bond {
  id: number; /** Companies are named by id throughout the capital book. */ issuer: string;
  /** Outstanding face value, cents. */
  face: number;
  couponBp: number; issued: number; matures: number; gradeAtIssue: Grade;
  /** Unpaid interest, cents, and the part of it that was due and not paid. */
  accrued: number; overdue: number;
  /** Face by holder; sums to `face`. */
  held: { pool: number; /** All founders together: each one's part is in their own portfolio. */ personal: number; /** Players' companies, by key. Absent when none hold it. */ companies?: Record<string, number>; /** The government, for founders who are away. Absent when it holds none. */ gov?: number };
  poolCost: number; pressure: number;
  /** What investors took off the yearly interest they asked for when it was sold, in basis points (`bondRelief`). It is priced with that from then on. */
  reliefBp?: number;
  /** The issuer's rating and the price per cent of face, before trading, as of the last week. */
  grade?: Grade; mark?: number;
}
/** A new issue that is for sale. It is offered to buyers every week until it is sold or withdrawn. */
export interface BondOffer {
  id: number; issuer: string;
  /** Face first offered, and what is still unsold, in cents. */
  size: number; face: number;
  couponBp: number; termTicks: number; mode: 'all' | 'partial';
  /** Week it was made: it first sells in the week after. */
  posted: number;
}
export interface Listing {
  key: string; public: boolean;
  /** In thousandths of a share, like every count here. */
  shares: number;
  /** Sums to `shares`. */
  held: { founder: number; pool: number; /** All other founders together: each one's part is in their own portfolio. */ personal: number; /** Held by people outside this realm. Absent while nobody does. */ others?: number; /** The government, for founders who are away. It has no say. Absent while it holds none. */ gov?: number };
  poolCost: number; pressure: number;
  /** Published equity value in cents, and price per whole share in cents. */
  fair: number; mid: number;
  lastIssue: number; lastBuyback: number; lastFounderSale: number;
  /** Shares each buyer has bought in the week `tick`: `F.buyPerTick` limits them together. */
  bought?: { tick: number; by: Record<string, number> };
  /** New shares a computer-run company sold on demand in the week `tick`. */
  issued?: { tick: number; n: number };
  /** Weeks its owners refinanced it. */
  rights: number[];
  history: { tick: number; mid: number; fair: number }[];
  /** Computer-run companies: each month's operating result after tax, and the operating assets behind it, over one business cycle. */
  results?: { earned: number; assets: number }[];
}
export interface CapitalBook {
  pool: { cash: number; contributed: number; distributed: number; income: number; fees: number; weekLeft: number };
  bonds: Bond[]; nextBondId: number;
  offers?: BondOffer[]; nextOfferId?: number;
  closed: { id: number; issuer: string; how: 'repaid' | 'called' | 'defaulted'; tick: number; lossFace: number }[];
  listings: Listing[];
  /** Cash paid to people outside this realm, which it does not hold. Absent while there are none. */
  others?: number;
  /** Every takeover so far. */
  takeovers?: TakeoverRecord[];
  /** Cash owed to founders inside a tick, and the bond payments it is made of; 0 and empty outside it. */
  personalDue: number;
  /** `to` is the company that is paid; without it or `gov`, the founders who hold the bond. */ dues: { bond: number; coupon: number; principal: number; closes: boolean; to?: string; /** The government is paid. */ gov?: boolean }[];
}
/** The founder's own securities. */
export interface Portfolio {
  /** `n` in thousandths of a share. */
  shares: Record<string, { n: number; cost: number }>;
  bonds: Record<number, { face: number; cost: number }>;
  bought: number; sold: number;
  coupons: number; dividends: number; gains: number;
  ownSales: number;
}

/** What the realm's households save in a week, in cents. */
const weekSaving = (s: GameState): number => (s.econ ?? []).reduce((a, e) => a + e.spending.saved, 0);

/** Gives every company in the realm whatever capital records it lacks. Safe to call at any time. */
export function ensureCapital(s: GameState): void {
  setPortfolioWorth(portfolioWorth);
  const companies = companiesOf(worldOf(s));
  for (const c of companies) {
    c.credit ??= newCreditFile(c.tick);
    if (ACCOUNTS.some((a) => c.ledger[a] === undefined))
      for (const l of [c.ledger, ...c.history.map((h) => h.ledger)]) for (const a of ACCOUNTS) l[a] ??= 0;
  }
  for (const c of humansOf(worldOf(s))) portfolioOf(c);
  // A save on its way through its upgrades (migrate.ts) gets a book and listings only after the last one: made now, they would be in
  // today's shape, and a later upgrade would convert them as if they were in the old one.
  const old = (s.schema ?? 0) < SAVE_SCHEMA;
  if (!old && !s.capital && s.econ?.length) {
    const cash = Math.floor(F.poolEndowmentWeeks * weekSaving(s));
    s.capital = {
      pool: { cash, contributed: cash, distributed: 0, income: 0, fees: 0, weekLeft: Math.floor(F.poolWeeklyShare * cash) },
      bonds: [], nextBondId: 1, closed: [], listings: [], personalDue: 0, dues: [],
    };
  }
  for (const r of companies) r.capital = s.capital;
  if (!old) ensureListings(s);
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

/** Warns a player while a bond that falls due within a quarter is not covered. */
function warnMaturities(s: GameState): void {
  for (const b of s.capital!.bonds) {
    const left = b.matures - s.tick;
    if (b.issuer === keyOf(s) && left > 0 && left <= 12 && b.face > s.ledger.cash + creditAvailable(s))
      s.exceptions.push({ level: left <= 4 ? 'bad' : 'warn', role: 'CFO', amount: b.face, text: `Bond repayment in ${left} wk is not covered`, note: 'Cash and the credit line would fall short. Raise cash or sell a new bond.' });
  }
}

/** One week of capital markets, after every company has closed its books. The order is fixed: see the plan, section 7. `windUpPlayer` resets a failed company of a player. */
export function capitalStep(s: GameState, tick: number, windUpPlayer?: (s: GameState) => void): void {
  const companies = companiesOf(s), book = s.capital;
  settleDues(s);
  const saving = weekSaving(s);
  if (book) {
    if (F.poolFromSavings) { const paid = Math.floor(F.poolSavingsShare * saving); book.pool.cash += paid; book.pool.contributed += paid; }
    for (const x of [...book.listings, ...book.bonds]) fadePressure(x);
  }
  if (tick % K.ticksPerMonth === 0) for (const c of companies) if (!c.frozen) rerate(c, tick);
  for (const c of companies) {
    if (c.frozen || !defaultCheck(c, tick)) continue; // the government has paid its debts and covers what it is short of
    if (c.ai) { if (book) windUpRival(s, c, tick); } else windUpPlayer?.(c);
  }
  if (book) {
    markBonds(s);
    settleOffers(s, tick);
    if (tick % 12 === 0) {
      withdrawComputerOffers(s);
      rivalIssues(s, tick);
      rivalPayouts(s, tick);
      const spare = book.pool.cash - Math.floor(F.poolTargetWeeks * saving);
      if (spare > 0) { book.pool.cash -= spare; book.pool.distributed += spare; payOwners(s, Math.floor(F.poolToOwners * spare)); }
    }
    governmentSells(s);
    repriceAll(s, tick);
    book.pool.weekLeft = Math.floor(F.poolWeeklyShare * book.pool.cash);
    for (const c of humansOf(s)) if (!c.frozen) warnMaturities(c);
  }
  const rank = { bad: 0, warn: 1, info: 2 };
  for (const c of humansOf(s)) c.exceptions.sort((a, b) => rank[a.level] - rank[b.level]);
  if (F.checks) assertCapitalConserved(s);
}

/** Throws unless every bond, the pool, every founder's portfolio and every ledger agree to the cent. */
export function assertCapitalConserved(s: GameState): void {
  const fail = (what: string): never => { throw new Error(`Capital book, week ${s.tick}: ${what}`); };
  const whole = (n: number) => Number.isSafeInteger(n) && n >= 0;
  const companies = companiesOf(s), founders = humansOf(s), book = s.capital;
  for (const c of companies) assertBalanced(c.ledger);
  if (ownersOff(s)) fail(`the purse of company owners in city ${ownersOff(s)} does not add up`);
  const off = absenceOff(s);
  if (off) fail(off);
  if (!book) return;
  const face = new Map<string, number>(), accrued = new Map<string, number>();
  let costs = 0;
  for (const b of book.bonds) {
    if (![b.face, b.accrued, b.overdue, b.held.pool, b.held.personal, b.poolCost].every(whole)) fail(`bond ${b.id} has a bad amount`);
    const lent = Object.entries(b.held.companies ?? {});
    for (const [key, n] of lent) {
      const c = companies.find((x) => keyOf(x) === key);
      if (!whole(n) || n === 0 || !c || c.bondsOwned?.[b.id]?.face !== n) fail(`the holding of bond ${b.id} by ${key} differs`);
      if (computerRun(c!)) fail(`${key} is computer-run and holds bond ${b.id}`);
      if (key === b.issuer || lendsTo(book, b.issuer, key)) fail(`${key} lends to itself through bond ${b.id}`);
    }
    if (b.held.pool + b.held.personal + (b.held.gov ?? 0) + lent.reduce((a, [, n]) => a + n, 0) !== b.face) fail(`bond ${b.id} is not fully held`);
    if (b.overdue > b.accrued) fail(`bond ${b.id} has more overdue than owed`);
    if (founders.reduce((a, c) => a + bondsHeldBy(c, b.id), 0) !== b.held.personal) fail(`founders' holding of bond ${b.id} differs`);
    face.set(b.issuer, (face.get(b.issuer) ?? 0) + b.face);
    accrued.set(b.issuer, (accrued.get(b.issuer) ?? 0) + b.accrued);
    costs += b.poolCost;
  }
  for (const c of companies) {
    const key = keyOf(c);
    if ((face.get(key) ?? 0) !== -c.ledger.bonds) fail(`${key} owes ${-c.ledger.bonds} on its books and ${face.get(key) ?? 0} in bonds`);
    if ((accrued.get(key) ?? 0) !== -c.ledger.bondInterest) fail(`${key} owes ${-c.ledger.bondInterest} interest on its books and ${accrued.get(key) ?? 0} in bonds`);
    face.delete(key);
    const owned = Object.entries(c.bondsOwned ?? {});
    if (owned.reduce((a, [, h]) => a + h.cost, 0) !== c.ledger.bondsHeld) fail(`${key} holds bonds that are not what its books say`);
    for (const [id, h] of owned) if (!whole(h.cost) || book.bonds.find((b) => b.id === Number(id))?.held.companies?.[key] !== h.face) fail(`${key} holds bond ${id}, which does not say so`);
    if (c.bondOrder && (computerRun(c) || !whole(c.bondOrder.spent) || c.bondOrder.spent > c.bondOrder.limit)) fail(`${key} has a bad standing order`);
  }
  if (face.size) fail(`bonds without a company: ${[...face.keys()].join(', ')}`);
  const names = new Set(companies.map(keyOf));
  for (const o of book.offers ?? []) {
    if (!names.has(o.issuer)) fail(`offer ${o.id} is made by ${o.issuer}, which does not exist`);
    if (![o.face, o.size].every(whole) || o.face === 0 || o.face > o.size || o.face % F.bondLot !== 0) fail(`offer ${o.id} has a bad amount`);
    if (o.mode === 'all' && o.face !== o.size) fail(`offer ${o.id} was sold in part`);
  }
  if (book.listings.length !== companies.length || new Set(book.listings.map((x) => x.key)).size !== companies.length) fail('there is not one listing for each company');
  for (const x of book.listings) {
    if (!names.has(x.key)) fail(`${x.key} is listed and does not exist`);
    const others = x.held.others ?? 0, gov = x.held.gov ?? 0;
    if (![x.shares, x.held.founder, x.held.pool, x.held.personal, others, x.poolCost].every(whole)) fail(`${x.key} has a bad share count`);
    if (x.held.founder + x.held.pool + x.held.personal + others + gov !== x.shares) fail(`the shares of ${x.key} are not fully held`);
    if (!x.public && x.held.pool + x.held.personal + others + gov > 0) fail(`${x.key} is private and has outside shareholders`);
    if (x.held.founder > 0 && computerRun(companies.find((c) => keyOf(c) === x.key)!)) fail(`${x.key} is held by the wrong founder`);
    if (founders.some((c) => sharesHeldBy(c, x.key) > F.controlShare * x.shares)) fail(`${x.key} has a majority holder who has not taken it over`);
    if (founders.reduce((a, c) => a + sharesHeldBy(c, x.key), 0) !== x.held.personal) fail(`founders' holding of ${x.key} differs`);
    costs += x.poolCost;
  }
  const { pool } = book;
  if (![pool.cash, pool.contributed, pool.distributed, pool.weekLeft].every(whole)) fail('the pool has a bad amount');
  if (pool.cash + costs !== pool.contributed - pool.distributed + pool.income) fail(`the pool is off by ${pool.cash + costs - (pool.contributed - pool.distributed + pool.income)}`);
  if (book.personalDue !== 0 || book.dues.length) fail('money owed to founders was not paid');
  for (const c of founders) {
    const p = c.personal.portfolio, who = c.founder?.id ?? keyOf(c);
    if (!p) continue;
    if (c.personal.cash < 0) fail(`founder ${who} has less than no cash`);
    if (sharesHeldBy(c, keyOf(c))) fail(`founder ${who} holds shares of their own company twice`);
    for (const h of Object.values(p.shares)) if (!whole(h.n) || h.n === 0 || !whole(h.cost)) fail(`founder ${who} has a bad share holding`);
    for (const h of Object.values(p.bonds)) if (!whole(h.face) || h.face === 0 || !whole(h.cost)) fail(`founder ${who} has a bad bond holding`);
    const held = [...Object.values(p.bonds), ...Object.values(p.shares)].reduce((a, x) => a + x.cost, 0);
    if (held !== p.bought - p.sold + p.gains) fail(`the portfolio of founder ${who} does not add up`);
    for (const id of Object.keys(p.bonds)) if (!book.bonds.some((b) => b.id === Number(id))) fail(`founder ${who} holds bond ${id}, which no longer exists`);
    for (const key of Object.keys(p.shares)) if (!names.has(key)) fail(`founder ${who} holds shares of ${key}, which no longer exists`);
  }
}

export interface PoolView { cash: number; bondsAtCost: number; bondsAtPrice: number; sharesAtCost: number; sharesAtPrice: number; assets: number; weekLeft: number; contributed: number; distributed: number; income: number; fees: number; weekSaving: number }
/** The investor pool as a screen would show it. `assets` is everything at cost. Changes nothing. */
export function poolView(s: GameState): PoolView | null {
  const book = s.capital;
  if (!book) return null;
  const { cash, weekLeft, contributed, distributed, income, fees } = book.pool, bondsAtCost = poolAssets(book) - cash;
  const sharesAtCost = book.listings.reduce((a, x) => a + x.poolCost, 0), assets = cash + bondsAtCost + sharesAtCost;
  return { cash, bondsAtCost, sharesAtCost, sharesAtPrice: book.listings.reduce((a, x) => a + Math.floor((x.held.pool / SHARE) * x.mid), 0), bondsAtPrice: book.bonds.reduce((a, b) => a + Math.floor(b.held.pool * midPrice(s, b)), 0), assets, weekLeft, contributed, distributed, income, fees, weekSaving: Math.floor(weekSaving(s)) };
}
