/** What a player is shown about the stock they hold: the risks of a target, one row for everything with a target, and the week's notes (see stock.ts). */
import { K } from '../data/constants.ts';
import { RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { tunedRecipes } from '../data/balance.ts';
import { isStore } from '../data/retail.ts';
import { valueOf } from './ledger.ts';
import { priceOf } from './market.ts';
import type { GameState, StockTarget } from './state.ts';
import { autoStockAllowed, autoStockOn, holdsByTarget, isShelfGood, listed, mostStock, stockFor, stockForecast, stockGoods, stockKey, stockSuggestion, stockTargetOf, stocksBySales, weeklyRoom } from './stock.ts';
import { buyUnitPrice, mainCity, sellUnitPrice, shelfUnitPrice } from './tick.ts';

/** One coming week under a target that nobody touches again. Quantities are milli-units, money is cents. */
export interface StockWeek {
  /** 1 is the coming week. */
  week: number;
  /** In stock once the week's order is in, what the forecast expects to go, and what of that is not there. */
  stock: number; forecast: number; missed: number;
  /** What those units would have sold for. */
  missedValue: number;
  /** What the stock cost, and how many weeks of that week's sales it is. Null when none are expected. */
  tied: number; cover: number | null;
}
export interface StockRow {
  user: ProductId; good: ProductId;
  /** On a store's shelves, or a supply that the building uses up. */
  kind: 'shelf' | 'supply';
  target: StockTarget;
  /** The highest target that is taken. */
  most: number;
  onHand: number;
  history: { units: number; ranOut: boolean }[];
  forecast: number[];
  suggestion: StockTarget;
  risk: StockWeek[];
}
export interface StockView { /** Automatic stocking is on, and whether it may be. */ auto: boolean; autoAllowed: boolean; rows: StockRow[] }

/** Cents one unit costs us: what the stock did, or else today's bid. */
function unitCost(s: GameState, good: ProductId): number {
  const h = s.inv[good];
  return h && h.qty > 0 ? (h.cost * 1000) / h.qty : buyUnitPrice(s, good);
}
/** Cents of sales that hang on one unit: its shelf price, or for a supply what the building sells with it. */
function unitSales(s: GameState, user: ProductId, good: ProductId): number {
  if (isShelfGood(user, good)) return shelfUnitPrice(s, good, user, mainCity(s, user));
  const qty = tunedRecipes()[user].inputs.find((i) => i.productId === good)?.qty ?? 0;
  const price = isStore(user) ? priceOf(s, user) : sellUnitPrice(s, user, s.facilities.find((f) => f.recipe === user && f.lastQuality)?.lastQuality ?? K.marketQuality);
  return qty > 0 ? price / qty : 0;
}
/** How the coming weeks go if the target stays as it is and the forecast comes true: what may be missed and what the stock ties up. It counts on every order being filled. */
export function stockRisk(s: GameState, user: ProductId, good: ProductId, min: number, max: number): StockWeek[] {
  const cost = unitCost(s, good), sale = unitSales(s, user, good);
  let left = stockFor(s, user, good);
  return stockForecast(s, user, good).map((forecast, i) => {
    const stock = left <= 0 || left < min ? Math.max(left, max) : left, sold = Math.min(stock, forecast), missed = forecast - sold;
    left = stock - sold;
    return { week: i + 1, stock, forecast, missed, missedValue: valueOf(missed, sale), tied: valueOf(stock, cost), cover: forecast > 0 ? stock / forecast : null };
  });
}
function rowOf(s: GameState, user: ProductId, good: ProductId): StockRow {
  const target = stockTargetOf(s, user, good), log = s.stockLog?.[stockKey(user, good)];
  return {
    user, good, kind: isShelfGood(user, good) ? 'shelf' : 'supply', target: { ...target }, most: mostStock(s, user, good), onHand: stockFor(s, user, good),
    history: (log?.sold ?? []).map((units, i) => ({ units, ranOut: !!log!.out[i] })), forecast: stockForecast(s, user, good), suggestion: stockSuggestion(s, user, good), risk: stockRisk(s, user, good, target.min, target.max),
  };
}
/** Everything the company holds to a target. A building type that has never been open has no rows yet: its starting targets come when it opens. */
export function stockView(s: GameState): StockView {
  const users = stocksBySales(s) ? [] : [...new Set(s.facilities.map((f) => f.recipe))].filter(holdsByTarget);
  const rows = users.flatMap((user) => stockGoods(user).filter((good) => s.stockTargets?.[stockKey(user, good)] || weeklyRoom(s, user, good) > 0).map((good) => rowOf(s, user, good)));
  return { auto: !!s.stockAuto, autoAllowed: autoStockAllowed(s), rows };
}

const many = (milli: number, good: ProductId): string => `${Math.round(milli / 1000).toLocaleString('en-US')} ${RECIPES[good].unitLabel}`;
const usd = (cents: number): string => `$${Math.round(cents / 100).toLocaleString('en-US')}`;
interface Line { user: ProductId; good: ProductId; at: number; text: string }
/** The week's notes on targets, each about the worst few: what ran out and will again, what will run out within a real day, and what is far more than sells. */
export function stockNotes(s: GameState, tick: number): void {
  if (stocksBySales(s) || autoStockOn(s)) return;
  const low: Line[] = [], soon: Line[] = [], high: Line[] = [];
  for (const user of new Set(s.facilities.map((f) => f.recipe))) for (const good of stockGoods(user)) {
    const log = s.stockLog?.[stockKey(user, good)], t = s.stockTargets?.[stockKey(user, good)];
    if (!log?.sold.length || !t || weeklyRoom(s, user, good, tick) <= 0) continue;
    const ahead = stockForecast(s, user, good), name = RECIPES[good].name;
    if (log.out.at(-1) && t.max < ahead[0]) low.push({ user, good, at: valueOf(ahead[0] - t.max, unitSales(s, user, good)), text: `${name}: the target is ${many(t.max, good)}, and about ${many(ahead[0], good)} are expected to go next week` });
    else {
      const short = stockRisk(s, user, good, t.min, t.max).slice(0, K.warnAheadWeeks).find((w) => w.missed > K.stockWarnMiss * w.forecast);
      if (short) soon.push({ user, good, at: short.missedValue, text: `${name}: ${many(short.stock, good)} in stock ${short.week === 1 ? 'next week' : `in ${short.week} weeks`}, and about ${many(short.forecast, good)} are expected to go` });
    }
    // What we make ourselves is in stock to be sold to others too.
    const have = stockFor(s, user, good, tick), tied = valueOf(have, unitCost(s, good)), week = ahead.reduce((a, n) => a + n, 0) / ahead.length;
    if (log.sold.length >= K.stockOverAfterWeeks && have > K.stockOverWeeks * week && tied >= K.stockOverCents && !s.facilities.some((f) => f.recipe === good))
      high.push({ user, good, at: tied, text: `${name}: ${usd(tied)} in ${many(have, good)}, and about ${many(week, good)} go in a week` });
  }
  const worst = (xs: Line[]): Line[] => xs.sort((a, b) => b.at - a.at || (a.user + a.good < b.user + b.good ? -1 : 1));
  const names = (xs: Line[]): string => listed([...new Set(xs.map((x) => RECIPES[x.good].name))]), total = (xs: Line[]): number => xs.reduce((a, x) => a + x.at, 0);
  const lines = (xs: Line[]): string => `${xs.slice(0, 3).map((x) => x.text).join('. ')}.`;
  if (low.length) s.exceptions.push({ level: 'warn', role: 'CPO', product: worst(low)[0].good, amount: total(low), perWeek: true, text: `Ran out, and the target is below the forecast · ${names(low)}`, note: `${lines(low)} Raise the targets to sell more.` });
  if (soon.length) s.exceptions.push({ level: 'warn', role: 'CPO', product: worst(soon)[0].good, amount: total(soon), perWeek: true, text: `Will run out within ${K.warnAheadWeeks} weeks · ${names(soon)}`, note: `${lines(soon)} Raise the targets before then.` });
  if (high.length) s.exceptions.push({ level: 'warn', role: 'CFO', product: worst(high)[0].good, amount: total(high), text: `More stock than sells · ${names(high)}`, note: `${lines(high)} Lower the targets to get the money back as it sells.` });
}
