/**
 * What anyone may look up about one company: its main figures and its statements, as of the last month that has closed.
 *
 * Everything here reads the game and changes nothing. Money is integer cents, share counts are in thousandths of a share, and
 * percentages are plain ratios. Only the share price, and what is worked out from it, is live. The books are read from the month
 * ends the engine keeps, never from the running month. A computer-run company keeps its last `K.rivalCloses` month ends, enough for its
 * last 12 months and the same 12 a month earlier. Where the books do not reach that far, `priorYear` is null instead of a guess.
 *
 * The figures and their names are those of the server's company views: EBITDA is operating profit (after rent and property tax)
 * with depreciation added back, debt includes the interest due on bonds, and dividends are what was declared.
 */
import { K } from '../data/constants.ts';
import { BBB, GRADE_NAMES, SHARE } from '../data/finance.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../data/recipes.ts';
import type { IndustryDomain, ProductId } from '../data/recipes.ts';
import { isStore } from '../data/retail.ts';
import { companyOf, sharesHeldBy } from './bonds.ts';
import { countOf } from './company.ts';
import { computerRun, keyOf, weeksOnBooks } from './credit.ts';
import { dateOf } from './ledger.ts';
import type { CalendarDate } from './ledger.ts';
import { INDUSTRY_NAMES } from './screens.ts';
import { equityValue, fairValue, listingOf, perShare } from './shares.ts';
import { companiesOf, nameOf, worldOf } from './realm.ts';
import type { GameState, MonthSales, Snapshot } from './state.ts';
import { statementsBetween } from './statements.ts';
import type { Statements } from './statements.ts';

const MONTH = K.ticksPerMonth, YEAR_MONTHS = K.ticksPerYear / MONTH;

// --- the closes ------------------------------------------------------------------------------------
/** Looked for from the end, as it is nearly always one of the last. */
export function closeAt(c: GameState, tick: number): Snapshot | undefined {
  for (let i = c.history.length - 1; i >= 0; i--) if (c.history[i].tick === tick) return c.history[i];
}
/** The last month end, and the start of the longest run of closed months up to a year before it. Null before the first month has closed. */
function lastYear(c: GameState): { to: Snapshot; from: Snapshot; months: number } | null {
  const end = Math.floor(c.tick / MONTH) * MONTH, to = closeAt(c, end);
  if (!to) return null;
  let from = to, months = 0;
  while (months < YEAR_MONTHS) { const h = closeAt(c, from.tick - MONTH); if (!h) break; from = h; months++; }
  return months ? { to, from, months } : null;
}

export interface Flows { revenue: number; ebitda: number; netIncome: number; dividends: number }
export interface Levels { debt: number; cash: number; totalAssets: number; equity: number }
const dividendsIn = (from: Snapshot, to: Snapshot): number => to.ledger.dividends - from.ledger.dividends;
export const ebitdaOf = (st: Statements): number => st.income.ebit + st.income.depreciation;
function flows(from: Snapshot, to: Snapshot): Flows {
  const st = statementsBetween(from, to);
  return { revenue: st.income.revenue, ebitda: ebitdaOf(st), netIncome: st.income.netIncome, dividends: dividendsIn(from, to) };
}
function levels(at: Snapshot): Levels {
  const b = statementsBetween(at, at).balance;
  return { debt: b.revolver + b.overdraft + b.taxLoan + b.bonds + b.bondInterest + b.acquisitionLoan + b.absenceLoan, cash: b.cash, totalAssets: b.totalAssets, equity: b.equity };
}
/** Whole cents a share, for a company with this many thousandths of a share. */
export const centsPerShare = (total: number, shares: number): number => Math.round(perShare(total, shares)) || 0;

// --- who it is ---------------------------------------------------------------------------------------
/** What most of its finished buildings have in common; null before the first is finished. */
function mostOf<T extends string | number>(c: GameState, of: (f: GameState['facilities'][number]) => T): T | null {
  const size = new Map<T, number>();
  for (const f of c.facilities) if (f.buildTicksLeft === 0) size.set(of(f), (size.get(of(f)) ?? 0) + countOf(f) * f.level);
  return [...size].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null;
}

// --- the summary ----------------------------------------------------------------------------------------
/** A figure now and as this page would have shown it four weeks ago; null where it has no value or is not known. */
export interface NowWas { now: number | null; was: number | null }
export interface CompanyBooks {
  /** The month end all of it is as of. */
  toTick: number;
  /** Closed months in `year`: 12, or fewer for a young company. `sinceFounding`: they go back to its first day. */
  monthsCovered: number; sinceFounding: boolean;
  year: Flows;
  /** The same 12 months a month earlier; null when the books do not hold all of them. */
  priorYear: Flows | null;
  month: Flows; priorMonth: Flows | null;
  balance: Levels; priorBalance: Levels | null;
  /** The year and the balance in whole cents a share, at today's count of shares. */
  perShare: Flows & Levels;
  /** Against a year's figures. With fewer than 12 months the flows count at the rate of a year. */
  debtToEbitda: NowWas; returnOnAssets: NowWas;
}
export interface CompanyMarket {
  /** Cents a share; `now` is live, and null when the company owes more than it is worth. */
  price: NowWas;
  /**
   * Dividends of the months covered, and the live price over a year's profit (null while it makes a loss). Where the books do not
   * hold the year a month earlier, `was` is today's figures at the price of four weeks ago: `onlyPrice` is set.
   */
  dividendYield: NowWas; priceToEarnings: NowWas; onlyPrice: boolean;
  rating: string; ratingWas: string | null;
}
export interface CompanySummary {
  key: string; name: string; runBy: 'computer' | 'you' | 'player';
  listed: boolean;
  industry: IndustryDomain | null; industryName: string | null;
  /** The city most of its buildings are in. */
  city: string | null;
  ageWeeks: number; founded: CalendarDate;
  /** How many products it sold in the last closed month; null until a month with its sales has closed. */
  products: number | null;
  /** The rest is null for a private company, which publishes nothing. */
  shares: number | null;
  market: CompanyMarket | null;
  /** Also null until its first month has closed. */
  books: CompanyBooks | null;
  /** The founder's own holding and what it is worth at the live price. `canTrade`: orders for these shares are taken at all. */
  holding: { shares: number; part: number; value: number; canTrade: boolean } | null;
}
const over = (a: number, b: number): number | null => (b > 0 ? a / b : null);

function booksOf(c: GameState, shares: number): CompanyBooks | null {
  const y = lastYear(c);
  if (!y) return null;
  const { to, from, months } = y, before = closeAt(c, to.tick - MONTH)!, earlier = closeAt(c, before.tick - MONTH), start = months === YEAR_MONTHS ? closeAt(c, from.tick - MONTH) : undefined;
  const year = flows(from, to), priorYear = start ? flows(start, before) : null, balance = levels(to), priorBalance = levels(before), scale = YEAR_MONTHS / months;
  const all = { ...year, ...balance }, share = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, centsPerShare(v, shares)])) as unknown as Flows & Levels;
  return {
    toTick: to.tick, monthsCovered: months, sinceFounding: from === c.history[0], year, priorYear, month: flows(before, to), priorMonth: earlier ? flows(earlier, before) : null, balance, priorBalance, perShare: share,
    debtToEbitda: { now: over(balance.debt, year.ebitda * scale), was: priorYear && over(priorBalance.debt, priorYear.ebitda) },
    returnOnAssets: { now: over(year.netIncome * scale, balance.totalAssets), was: priorYear && over(priorYear.netIncome, priorBalance.totalAssets) },
  };
}
/** The main figures of a company, as anyone may see them. Null when there is no such company. */
export function companySummary(s: GameState, companyId: string): CompanySummary | null {
  const c = companyOf(s, companyId), x = listingOf(s, companyId);
  if (!c) return null;
  const industry = mostOf(c, (f) => RECIPES[f.recipe].domain as IndustryDomain) ?? (c.ai?.domain as IndustryDomain | undefined) ?? null, city = mostOf(c, (f) => f.city ?? 0), listed = !!x?.public;
  const sold = salesAt(c, closedEnd(s));
  const who: CompanySummary = {
    key: companyId, name: nameOf(c), runBy: c === s ? 'you' : computerRun(c) ? 'computer' : 'player', listed,
    industry, industryName: industry && INDUSTRY_NAMES[industry], city: city === null ? null : s.cities?.[city]?.name ?? null,
    ageWeeks: weeksOnBooks(c), founded: dateOf((c.history[0]?.tick ?? c.tick) + 1), products: sold ? Object.values(sold).filter((x) => x.units > 0).length : null, shares: null, market: null, books: null, holding: null,
  };
  if (!x || !listed) return who;
  const books = booksOf(c, x.shares), worthless = equityValue(c, x) <= 0, mid = worthless ? 0 : perShare(fairValue(c, x), x.shares) * (1 + x.pressure), ago = x.history.find((h) => h.tick === s.tick - MONTH)?.mid || null;
  const worth = (price: number | null) => ((price ?? 0) * x.shares) / SHARE, scale = books ? YEAR_MONTHS / books.monthsCovered : 0, base = books && (books.priorYear ?? books.year);
  const yieldAt = (f: Flows | null, price: number | null) => f && over(f.dividends, worth(price)), earningsAt = (f: Flows | null, price: number | null) => (f && price ? over(worth(price), f.netIncome * scale) : null);
  const grades = c.credit?.history ?? [], was = grades.filter((h) => h.tick <= s.tick - MONTH).at(-1), mine = c === s ? x.held.founder : sharesHeldBy(s, x.key);
  return {
    ...who, shares: x.shares, books,
    market: {
      price: { now: worthless ? null : Math.round(mid), was: ago && Math.round(ago) },
      dividendYield: { now: books && yieldAt(books.year, mid), was: yieldAt(base, ago) }, priceToEarnings: { now: books && earningsAt(books.year, mid), was: earningsAt(base, ago) }, onlyPrice: !books?.priorYear,
      rating: GRADE_NAMES[c.credit?.grade ?? BBB], ratingWas: was ? GRADE_NAMES[was.grade] : null,
    },
    holding: { shares: mine, part: mine / x.shares, value: Math.round((mid * mine) / SHARE), canTrade: c !== s && !s.ai && !worthless },
  };
}

// --- market share ------------------------------------------------------------------------------------------
/** Units sold in the last closed month, in thousandths, the part that is of all units that changed hands (`MonthTraded`), and the part the month before: null when that is not known or none did. What the exchange itself supplied is nobody's, so the parts of all companies can add up to less than 1. */
export interface MonthShare { units: number; share: number; was: number | null }
export interface MarketShares {
  /** The month end the figures are as of. */
  toTick: number;
  /** Every company that sold some, the largest first. `avgPrice`: cents a unit over the month. */
  rows: (MonthShare & { key: string; name: string; avgPrice: number })[];
}
export interface CompanyShares { toTick: number; rows: (MonthShare & { product: ProductId })[] }
const closedEnd = (s: GameState): number => Math.floor(s.tick / MONTH) * MONTH;
const salesAt = (c: GameState, tick: number): MonthSales | undefined => closeAt(c, tick)?.sales;
/** What all companies of the realm sold of a product in the month that closed then. A company that has ended since is in neither month. */
const soldBy = (all: GameState[], product: ProductId, tick: number): number => all.reduce((a, c) => a + (salesAt(c, tick)?.[product]?.units ?? 0), 0);
/** All units of a product that changed hands in the month that closed then, by month end. Null when that month was not counted in full. */
const tradedIn = (s: GameState, product: ProductId, tick: number): number | null => { const x = worldOf(s).monthTraded?.closes.find((y) => y.tick === tick); return x ? x.units[product] ?? 0 : null; };
/** In a world from before months were counted, a share is of what companies sold until one has been. The two are not compared: the first counted month has no month before. */
function shareOf(c: GameState, all: GameState[], product: ProductId, end: number): MonthShare | null {
  const at = (tick: number) => salesAt(c, tick)?.[product]?.units ?? 0, units = at(end), before = end - MONTH;
  if (!(units > 0)) return null;
  // What stores sell stands under the store, which is in no count: only stores sell it.
  const now = isStore(product) ? null : tradedIn(c, product, end), then = tradedIn(c, product, before);
  return now === null ? { units, share: units / soldBy(all, product, end), was: over(at(before), soldBy(all, product, before)) } : { units, share: units / now, was: then === null ? null : over(at(before), then) };
}
/** Who sold a product in the last closed month, private companies too. Null until a month with its sales has closed. */
export function marketShares(s: GameState, product: ProductId): MarketShares | null {
  const all = companiesOf(worldOf(s)), toTick = closedEnd(s);
  if (!all.some((c) => salesAt(c, toTick))) return null;
  const rows = all.flatMap((c) => {
    const x = shareOf(c, all, product, toTick);
    return x ? [{ ...x, key: keyOf(c), name: nameOf(c), avgPrice: Math.round((salesAt(c, toTick)![product]!.revenue * 1000) / x.units) }] : [];
  });
  return { toTick, rows: rows.sort((a, b) => b.units - a.units) };
}
/** A company's share of every product it sold in the last closed month, the largest share first. Null when it has not closed that month. */
export function companyShares(s: GameState, companyId: string): CompanyShares | null {
  const c = companyOf(s, companyId), all = companiesOf(worldOf(s)), toTick = closedEnd(s);
  if (!c || !salesAt(c, toTick)) return null;
  const rows = ALL_PRODUCT_IDS.flatMap((product) => { const x = shareOf(c, all, product, toTick); return x ? [{ ...x, product }] : []; });
  return { toTick, rows: rows.sort((a, b) => b.share - a.share) };
}

/**
 * What a person's company bought of a product in the last closed month, as a part of all of it that changed hands then, whoever bought and
 * sold it (`MonthTraded`), and the same the month before. Null when it bought none or that month was not counted in full. Imports are in
 * neither. The parts of all buyers add up to 1. It is not the part of what was used: many makers use their own, and that is never sold.
 */
export function boughtShare(s: GameState, product: ProductId): { share: number; was: number | null } | null {
  const end = closedEnd(s);
  const at = (tick: number): number | null => { const n = closeAt(s, tick)?.bought, all = tradedIn(s, product, tick); return n && all !== null ? over(n[product] ?? 0, all) : null; };
  const share = at(end);
  return share ? { share, was: at(end - MONTH) } : null;
}

// --- the list of companies --------------------------------------------------------------------------------
/** One line of the list of other companies. A private company has only its name, who runs it and its industry; the rest is null. */
export interface RivalRow {
  key: string; name: string; runBy: CompanySummary['runBy']; industry: IndustryDomain | null; industryName: string | null; listed: boolean;
  rating: string | null;
  /** Live, cents a share; also null when the company owes more than it is worth. */
  price: number | null;
  /** Of the last 12 closed months, or as many as `monthsCovered`, up to the month end `toTick`; null until the first month has closed. */
  books: { toTick: number; monthsCovered: number; revenue: number; netIncome: number } | null;
}
/** Every company but the player's own, in realm order, with what `companySummary` lets anyone see. */
export function rivalRows(s: GameState): RivalRow[] {
  return companiesOf(worldOf(s)).filter((c) => c !== s).map((c) => {
    const { key, name, runBy, industry, industryName, listed, market, books } = companySummary(s, keyOf(c))!;
    return {
      key, name, runBy, industry, industryName, listed, rating: market && market.rating, price: market && market.price.now,
      books: books && { toTick: books.toTick, monthsCovered: books.monthsCovered, revenue: books.year.revenue, netIncome: books.year.netIncome },
    };
  });
}

// --- the statements ----------------------------------------------------------------------------------------
export interface CompanyStatements {
  toTick: number; monthsCovered: number; sinceFounding: boolean; shares: number;
  /** The closed month, the one before it when the books hold it, and the last 12 months or as many as there are. */
  month: Statements; priorMonth: Statements | null; year: Statements;
  /** The month end before. */
  priorBalance: Statements['balance'];
  /** Dividends declared in each: they are part of cash from financing, not of the profit. */
  dividends: { month: number; priorMonth: number | null; year: number };
}
/** The closed statements of a listed company. Null for a private one, and until the first month has closed. */
export function companyStatements(s: GameState, companyId: string): CompanyStatements | null {
  const c = companyOf(s, companyId), x = listingOf(s, companyId), y = c && x?.public ? lastYear(c) : null;
  if (!c || !x || !y) return null;
  const { to, from, months } = y, before = closeAt(c, to.tick - MONTH)!, earlier = closeAt(c, before.tick - MONTH);
  const priorMonth = earlier ? statementsBetween(earlier, before) : null;
  return {
    toTick: to.tick, monthsCovered: months, sinceFounding: from === c.history[0], shares: x.shares, month: statementsBetween(before, to), priorMonth, year: statementsBetween(from, to), priorBalance: statementsBetween(before, before).balance,
    dividends: { month: dividendsIn(before, to), priorMonth: earlier ? dividendsIn(earlier, before) : null, year: dividendsIn(from, to) },
  };
}
