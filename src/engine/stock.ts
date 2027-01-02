/**
 * How much stock a company holds. A store, and a building that sells to households only, holds each good and supply to a target its player sets:
 * once less than `min` is left, it buys up to `max`. The targets never follow sales by themselves. Everyone sees the forecast made here from the company's own
 * sales; the automatic switch sets the targets to the suggestion that stands beside it, once a week, and does nothing else. All other
 * buildings hold weeks of what they use at full capacity (`parWeeksOf`), and so do computer-run companies and the bots everywhere (`stocksBySales`).
 * Quantities are milli-units.
 */
import { K } from '../data/constants.ts';
import { tunedRecipes } from '../data/balance.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { isStore, merchOf } from '../data/retail.ts';
import { capacityOf, countOf, customPace, inputsOf, levelScale, usesInput } from './company.ts';
import { sellsLocally, shelfRef, storeThroughput } from './economy.ts';
import { companiesOf, worldOf } from './realm.ts';
import type { GameState, StockTarget } from './state.ts';
import { STOCK_TARGET } from './validate.ts';

/** Whether a company keeps the rule from before there were targets: stores follow last week's sales, all else weeks at full capacity. Computer-run companies and bots do; nobody can order it. */
export const stocksBySales = (s: GameState): boolean => !!s.ai || !!s.stockBySales;
/** THE one gate to automatic stocking. Open to everyone today; a check of what the player's account has goes here. */
export const autoStockAllowed = (_s: GameState): boolean => true;
export const autoStockOn = (s: GameState): boolean => !!s.stockAuto && autoStockAllowed(s) && !stocksBySales(s);

/** What some recipe takes in. A power plant sells to homes too, but it supplies companies, so it works like a factory. */
let used: Set<ProductId> | undefined;
const targeted = new Map<ProductId, boolean>();
/** Buildings that sell to households in their city and to nobody else: stores, cafés, restaurants, filling stations. These hold stock to targets. */
export function holdsByTarget(user: ProductId): boolean {
  let yes = targeted.get(user);
  if (yes === undefined) {
    used ??= new Set(ALL_PRODUCT_IDS.flatMap((id) => RECIPES[id].inputs.map((i) => i.productId)));
    targeted.set(user, yes = sellsLocally(user) && !used.has(user));
  }
  return yes;
}
export const stockKey = (user: ProductId, good: ProductId): string => `${user}:${good}`;
/** A good on the shelves of a store, as against a supply that a building uses up. */
export const isShelfGood = (user: ProductId, good: ProductId): boolean => isStore(user) && merchOf(user).includes(good);
/** Everything a building type holds to a target: what it sells, if it is a store, then the supplies it stores. */
export function stockGoods(user: ProductId): ProductId[] {
  if (!holdsByTarget(user)) return [];
  return [...(isStore(user) ? merchOf(user) : []), ...tunedRecipes()[user].inputs.filter((i) => !i.optional && RECIPES[i.productId].storable).map((i) => i.productId)];
}

// --- the rule of weeks ------------------------------------------------------------------------
/** Shelf value a company's open stores can sell in the week, by format, in cents at reference prices. */
function shelfSpace(s: GameState, tick: number): Map<ProductId, number> {
  const caps = new Map<ProductId, number>();
  for (const f of s.facilities) if (isStore(f.recipe)) { const cap = capacityOf(f, tick); if (cap > 0) caps.set(f.recipe, (caps.get(f.recipe) ?? 0) + (cap / 1000) * storeThroughput(f.recipe)); }
  return caps;
}
/** What a format holds of one of its goods under the rule that follows sales. */
function bySales(cap: number, store: ProductId, good: ProductId, last: number): number {
  // Each good is stocked for what it sold, with room to grow, and never below a share of an even split of the shelf.
  const room = (cap * 1000) / shelfRef(good), even = room / merchOf(store).length;
  return Math.floor(Math.min(room, Math.max(last * K.customGrowth, even * K.merchFloor)) * K.merchWeeks);
}
/** Units of each good a company's stores hold, by store format, when they follow sales: a couple of weeks of what they expect to sell. */
export function merchTargets(s: GameState, tick: number): Map<ProductId, Map<ProductId, number>> {
  const out = new Map<ProductId, Map<ProductId, number>>();
  for (const [store, cap] of shelfSpace(s, tick)) for (const g of merchOf(store)) {
    let by = out.get(g);
    if (!by) out.set(g, by = new Map());
    by.set(store, bySales(cap, store, g, s.lastLocal?.[`m:${store}:${g}`] ?? 0));
  }
  return out;
}
/** Weeks of inputs a building type keeps on hand: its own setting, else the company default. */
export function parWeeksOf(s: GameState, recipe: ProductId): number {
  return s.parByType?.[recipe] ?? s.parTicks;
}
/** Input stock to hold, by product, over all building types. It is kept from sale and off the shelves too. */
export function parTargets(s: GameState, tick: number): Map<ProductId, number> {
  const par = new Map<ProductId, number>();
  for (const [id, by] of parParts(s, tick)) { let n = 0; for (const q of by.values()) n += q; par.set(id, n); }
  return par;
}
/** What of a good a company's stores can sell: what it holds over `par`, the input stock it keeps for its buildings. The week itself goes by this, and so does all that says what is for sale. */
export const forShelf = (s: GameState, good: ProductId, par: ReadonlyMap<ProductId, number>): number => Math.max(0, (s.inv[good]?.qty ?? 0) - (par.get(good) ?? 0));
/** The same input stock targets, split by the building type that wants them: each one's weekly need times its weeks, or the most the player lets it hold. */
export function parParts(s: GameState, tick: number): Map<ProductId, Map<ProductId, number>> {
  return partsOf(s, tick, stocksBySales(s));
}
function partsOf(s: GameState, tick: number, weeksOnly: boolean): Map<ProductId, Map<ProductId, number>> {
  const parts = new Map<ProductId, Map<ProductId, number>>();
  for (const f of s.facilities) {
    const cap = capacityOf(f, tick);
    if (cap <= 0) continue;
    const weeks = parWeeksOf(s, f.recipe), target = !weeksOnly && holdsByTarget(f.recipe);
    for (const i of inputsOf(f)) {
      if (!usesInput(f, i)) continue;
      let by = parts.get(i.productId);
      if (!by) parts.set(i.productId, by = new Map());
      if (target && RECIPES[i.productId].storable) { if (!by.has(f.recipe)) by.set(f.recipe, stockTargetOf(s, f.recipe, i.productId, tick).max); }
      else by.set(f.recipe, (by.get(f.recipe) ?? 0) + Math.ceil(cap * i.qty) * weeks);
    }
  }
  return parts;
}

// --- targets ----------------------------------------------------------------------------------
/** The most the buildings of a type could sell of a good, or use of a supply, in a week at their present staffing. */
export function weeklyRoom(s: GameState, user: ProductId, good: ProductId, tick = s.tick + 1): number {
  if (isShelfGood(user, good)) return Math.floor(((shelfSpace(s, tick).get(user) ?? 0) * 1000) / shelfRef(good));
  let n = 0;
  for (const f of s.facilities) if (f.recipe === user) { const cap = capacityOf(f, tick); if (cap > 0) for (const i of inputsOf(f)) if (i.productId === good && !i.optional) n += Math.ceil(cap * i.qty); }
  return n;
}
/**
 * The part of its shelf a store format gives each of its goods, by what shoppers took off the shelves of all such stores in the realm last week. A good
 * that hardly sells keeps a little of an even split, so that it can be found out. An even split where no such store has sold anything yet.
 */
function shelfShare(s: GameState, store: ProductId, good: ProductId): number {
  const goods = merchOf(store), all = companiesOf(worldOf(s)), least = K.stockLeast / goods.length;
  const space = goods.map((g) => all.reduce((a, c) => a + (c.lastLocal?.[`m:${store}:${g}`] ?? 0), 0) * shelfRef(g)), total = space.reduce((a, n) => a + n, 0);
  if (total <= 0) return 1 / goods.length;
  const parts = space.map((n) => Math.max(least, n / total));
  return parts[goods.indexOf(good)] / parts.reduce((a, n) => a + n, 0);
}
/**
 * What a new building is expected to sell of a good, or use of a supply, before it has weeks of its own to go by: `week` 1 is its first. A store sells from
 * the first day: a part of what its shelf could, split over its goods as shoppers split it in the stores there are. The customers of a café build up.
 */
function openingForecast(s: GameState, user: ProductId, good: ProductId, week: number, tick = s.tick + 1): number {
  const room = weeklyRoom(s, user, good, tick);
  if (isShelfGood(user, good)) return room * shelfShare(s, user, good) * K.merchFloor;
  const { growth, start } = customPace(s);
  let share = 0;
  for (let i = 0; i < week; i++) share = Math.min(1, share * growth + start);
  return room * share;
}
/** What a building type without any sales yet stocks up to: what it is expected to sell in its first `K.stockStartWeeks` weeks together. */
export function startingStock(s: GameState, user: ProductId, good: ProductId, tick = s.tick + 1): number {
  let n = 0;
  for (let week = 1; week <= K.stockStartWeeks; week++) n += openingForecast(s, user, good, week, tick);
  return Math.floor(n);
}
/** The targets a building type opens with. It buys again at the same point, for its size, as the suggestion does. */
export function startingTarget(s: GameState, user: ProductId, good: ProductId, tick = s.tick + 1): StockTarget {
  const max = startingStock(s, user, good, tick);
  return { min: Math.floor((max * K.stockReorderWeeks) / (K.stockCoverWeeks * (1 + K.stockMargin))), max };
}
/** The target in force, or the one a building type gets when it opens. */
export function stockTargetOf(s: GameState, user: ProductId, good: ProductId, tick = s.tick + 1): StockTarget {
  return s.stockTargets?.[stockKey(user, good)] ?? startingTarget(s, user, good, tick);
}
/** The highest target a player may set: weeks of full sales of the buildings there are, also those that are shut or going up, or of one building where there is none. */
export function mostStock(s: GameState, user: ProductId, good: ProductId): number {
  const T = tunedRecipes()[user], all = s.facilities.filter((f) => f.recipe === user);
  const cap = Math.max(T.capacityMilli, all.reduce((a, f) => a + Math.max(T.capacityMilli * countOf(f) * levelScale(f.level), capacityOf(f, s.tick + 1)), 0));
  const week = isShelfGood(user, good) ? (cap * storeThroughput(user)) / shelfRef(good) : cap * Math.max(0, ...[T.inputs, ...all.map(inputsOf)].flatMap((ins) => ins.filter((i) => i.productId === good).map((i) => i.qty)));
  return Math.floor(week * STOCK_TARGET.mostWeeks);
}
/** The building types with targets that are open now, in the order they were built. */
const openUsers = (s: GameState, tick: number): ProductId[] => [...new Set(s.facilities.filter((f) => holdsByTarget(f.recipe) && capacityOf(f, tick) > 0).map((f) => f.recipe))];

/**
 * Who of those that share a stock of a good buys how much of it this week. `by`: the most each may hold. While there is enough for
 * everyone's minimum nobody buys. Where all are short, `inTurn` says whether the stock counts for the first ones first or for all alike.
 */
export function restock(s: GameState, good: ProductId, by: [ProductId, number][], have: number, inTurn: boolean): [ProductId, number][] {
  const total = by.reduce((a, [, n]) => a + n, 0);
  if (total <= 0 || have >= total) return [];
  const due = by.filter(([user, max]) => have <= 0 || have * max < total * (stocksBySales(s) || !holdsByTarget(user) ? max : Math.min(max, s.stockTargets?.[stockKey(user, good)]?.min ?? max)));
  if (due.length < by.length) return due.map(([user, max]) => [user, max - Math.floor((have * max) / total)]);
  if (!inTurn) return splitOrder(total - have, by);
  let left = have;
  return by.map(([user, max]): [ProductId, number] => { const want = max - Math.max(0, left); left -= max; return [user, want]; }).filter(([, want]) => want > 0);
}
/** Splits an order for an input over the building types that use it, by their share of the stock target. The last one takes what rounding leaves. */
export function splitOrder(want: number, by: [ProductId, number][]): [ProductId, number][] {
  const total = by.reduce((a, [, n]) => a + n, 0);
  let left = want;
  return by.map(([recipe, share], k) => {
    const w = k === by.length - 1 ? left : Math.floor((want * share) / Math.max(1, total));
    left -= w;
    return [recipe, w];
  });
}
/** The most each store format may hold of each good it carries. */
export function shelfTargets(s: GameState, tick: number): Map<ProductId, Map<ProductId, number>> {
  if (stocksBySales(s)) return merchTargets(s, tick);
  const out = new Map<ProductId, Map<ProductId, number>>();
  for (const store of shelfSpace(s, tick).keys()) for (const g of merchOf(store)) {
    let by = out.get(g);
    if (!by) out.set(g, by = new Map());
    by.set(store, stockTargetOf(s, store, g, tick).max);
  }
  return out;
}
/** What is in stock for one building type: its part of what the company has, by what each that shares it may hold. */
export function stockFor(s: GameState, user: ProductId, good: ProductId, tick = s.tick + 1): number {
  const held = s.inv[good]?.qty ?? 0, parts = parParts(s, tick).get(good), shelf = isShelfGood(user, good);
  const by = (shelf ? shelfTargets(s, tick).get(good) : parts) ?? new Map<ProductId, number>();
  let have = held, total = 0;
  if (shelf) for (const n of parts?.values() ?? []) have -= n;
  for (const n of by.values()) total += n;
  if (have <= 0 || !by.has(user)) return 0;
  return Math.floor(total > 0 ? (have * by.get(user)!) / total : have / by.size);
}

// --- what was sold ----------------------------------------------------------------------------
/** What a building type sold of each good and used of each supply in the week, once households have shopped. Keeps `K.stockLogWeeks` of them. */
export function noteStock(s: GameState, sold: Record<string, number>, tick: number): void {
  if (stocksBySales(s)) return;
  const log = (s.stockLog ??= {}), here = new Set(s.facilities.map((f) => f.recipe)), par = parTargets(s, tick);
  for (const key of Object.keys(log)) if (!here.has(key.slice(0, key.indexOf(':')) as ProductId)) delete log[key];
  for (const user of openUsers(s, tick)) for (const good of stockGoods(user)) {
    const shelf = isShelfGood(user, good), key = stockKey(user, good), open = s.facilities.filter((f) => f.recipe === user && capacityOf(f, tick) > 0);
    const n = shelf ? sold[`m:${key}`] ?? 0 : usedOf(s, user, good, tick);
    // Nothing left on the shelves, or work that stopped for want of a supply: more might have been sold. A good the player does not stock cannot run out.
    const out = stockTargetOf(s, user, good, tick).max > 0 && (shelf ? (s.inv[good]?.qty ?? 0) <= (par.get(good) ?? 0) : open.some((f) => f.lastNote === `Short of ${RECIPES[good].name}`));
    // The weeks on record begin once the building has worked. Most open with full shelves and no packaging yet, and that they sold nothing then says nothing.
    if (!log[key] && open.every((f) => !f.lastUtil && f.lastNote.startsWith('Short of'))) continue;
    const row = (log[key] ??= { sold: [], out: [] });
    row.sold.push(n); row.out.push(out ? 1 : 0);
    if (row.sold.length > K.stockLogWeeks) { row.sold.splice(0, row.sold.length - K.stockLogWeeks); row.out.splice(0, row.out.length - K.stockLogWeeks); }
  }
}
/** Milli-units of a supply that went into what a building type made in the last week. */
function usedOf(s: GameState, user: ProductId, good: ProductId, tick: number): number {
  let made = 0, took = 0, qty = 0;
  for (const f of s.facilities) if (f.recipe === user) { const i = inputsOf(f).find((x) => x.productId === good), w = Math.max(0, capacityOf(f, tick)) * f.lastUtil; if (i) { qty ||= i.qty; made += w; took += w * i.qty; } }
  return Math.round((s.flows[user]?.produced ?? 0) * (made > 0 ? took / made : qty));
}

// --- the forecast -----------------------------------------------------------------------------
/** The first week on record that tells anything, or -1. A building opens with nothing in: weeks before its first sale that had no stock say nothing of its customers. */
const firstKnown = (log: NonNullable<GameState['stockLog']>[string] | undefined): number => log?.sold.findIndex((n, i) => n > 0 || !log.out[i]) ?? -1;
/**
 * What a building type will sell of a good, or use of a supply, in each of the next `K.stockForecastWeeks` weeks. It knows nothing but the company's own
 * past weeks and what its buildings can sell at most: a smoothed level and a trend that fades out. In a week that ran out
 * people wanted at least what was sold, so it counts for more. In the first `K.stockOpeningWeeks` weeks, while customers
 * are still finding it, it expects no less than any new building does.
 */
export function stockForecast(s: GameState, user: ProductId, good: ProductId): number[] {
  const weeks = Array.from({ length: K.stockForecastWeeks }, (_, i) => i), room = weeklyRoom(s, user, good), log = s.stockLog?.[stockKey(user, good)];
  const first = firstKnown(log), known = log && first >= 0 ? log.sold.length - first : 0;
  let level = 0, trend = 0;
  for (let i = 0; i < known; i++) {
    const n = log!.sold[first + i], ahead = level + trend * K.stockTrendFade, seen = log!.out[first + i] ? Math.max(n * K.stockOutLift, ahead) : n;
    if (i === 0) { level = seen; continue; }
    const was = level;
    level = Math.max(0, ahead + K.stockLevelWeight * (seen - ahead));
    trend = K.stockTrendWeight * (level - was) + (1 - K.stockTrendWeight) * trend * K.stockTrendFade;
  }
  let at = level, step = trend;
  return weeks.map((i) => {
    step *= K.stockTrendFade; at += step;
    const least = known < K.stockOpeningWeeks ? openingForecast(s, user, good, known + i + 1) : 0;
    return Math.round(Math.min(room, Math.max(least, at)));
  });
}
/** The target the forecast leads to: up to the next weeks' sales and a margin, bought once less than a week's is left. A little is kept of what does not sell, or nobody could ever buy it again. Before there are weeks to go by it is what a new building starts with. */
export function stockSuggestion(s: GameState, user: ProductId, good: ProductId): StockTarget {
  if (firstKnown(s.stockLog?.[stockKey(user, good)]) < 0) return startingTarget(s, user, good);
  const ahead = stockForecast(s, user, good), least = Math.floor(openingForecast(s, user, good, K.stockOpeningWeeks) * K.stockLeast), most = mostStock(s, user, good);
  // The last week may count in part: 1.5 is next week and half of the one after.
  const cover = (weeks: number): number => Math.ceil(ahead.reduce((a, x, i) => a + x * Math.min(1, Math.max(0, weeks - i)), 0));
  const max = Math.min(most, Math.max(least, Math.ceil(cover(K.stockCoverWeeks) * (1 + K.stockMargin))));
  return { min: Math.min(max, Math.max(least, cover(K.stockReorderWeeks))), max };
}
/** Automatic stocking, all of it: every target becomes what the forecast suggests, as the player could set it from the same numbers. */
export function setBySuggestion(s: GameState): void {
  if (!autoStockOn(s)) return;
  const next = openUsers(s, s.tick + 1).flatMap((user) => stockGoods(user).map((good) => [stockKey(user, good), stockSuggestion(s, user, good)] as const));
  for (const [key, t] of next) (s.stockTargets ??= {})[key] = t;
}

// --- where targets come from ------------------------------------------------------------------
/** Gives a building type that has just opened its starting targets, once, and says so. From then on they are the player's. */
export function setStartingStock(s: GameState, tick: number): void {
  if (stocksBySales(s)) return;
  const fresh = new Set<ProductId>();
  for (const user of openUsers(s, tick)) for (const good of stockGoods(user)) {
    const key = stockKey(user, good);
    if (s.stockTargets?.[key]) continue;
    const t = stockTargetOf(s, user, good, tick);
    (s.stockTargets ??= {})[key] = t;
    fresh.add(user);
  }
  if (fresh.size && !autoStockOn(s)) s.exceptions.push({ level: 'info', role: 'CPO', product: [...fresh][0], text: `Starting stock targets set · ${listed([...fresh].map((id) => RECIPES[id].facilityName))}`,
    note: 'They do not follow sales. Compare them with the sales forecast and change them as sales change.' });
}
/** "A, B and 2 more" */
export const listed = (names: string[], most = 3): string => (names.length <= 1 ? names[0] ?? '' : names.length <= most ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : `${names.slice(0, most - 1).join(', ')} and ${names.length - most + 1} more`);

/** Targets and sales history as another rule or another company leaves them. */
export interface StockPlan { targets: NonNullable<GameState['stockTargets']>; log: NonNullable<GameState['stockLog']> }
/** What a company holds of everything that has a target, under the rule it follows, and what it sold last. */
export function stockPlanOf(s: GameState): StockPlan {
  const tick = s.tick + 1, plan: StockPlan = { targets: {}, log: {} };
  if (!stocksBySales(s) && s.stockTargets) return { targets: structuredClone(s.stockTargets), log: structuredClone(s.stockLog ?? {}) };
  const shelves = merchTargets(s, tick), parts = partsOf(s, tick, true);
  for (const user of openUsers(s, tick)) for (const good of stockGoods(user)) {
    const shelf = isShelfGood(user, good), key = stockKey(user, good), n = (shelf ? shelves : parts).get(good)?.get(user) ?? 0;
    const last = shelf ? s.lastLocal?.[`m:${key}`] : s.flows[user] && usedOf(s, user, good, tick);
    plan.targets[key] = { min: n, max: n };
    if (last !== undefined) plan.log[key] = { sold: [last], out: [0] };
  }
  return plan;
}
/** Gives a person's company from before targets those that hold what it held until now. Automatic stocking starts off. */
export function adoptTargets(s: GameState): void {
  if (stocksBySales(s) || s.stockTargets) return;
  const { targets, log } = stockPlanOf(s);
  s.stockTargets = targets; s.stockLog = log;
}
/** Adds the plan of a company that was bought: its buildings go on with the stock they had. */
export function addStockPlan(s: GameState, plan: StockPlan): void {
  if (stocksBySales(s)) return;
  for (const [key, t] of Object.entries(plan.targets)) { const own = s.stockTargets?.[key]; (s.stockTargets ??= {})[key] = { min: (own?.min ?? 0) + t.min, max: (own?.max ?? 0) + t.max }; }
  for (const [key, b] of Object.entries(plan.log)) {
    const a = s.stockLog?.[key], weeks = Math.max(a?.sold.length ?? 0, b.sold.length);
    // Weeks only one of them has on record count the other as it was in its first one.
    const at = (row: number[] | undefined, i: number): number => (row?.length ? row[Math.max(0, i - (weeks - row.length))] : 0);
    (s.stockLog ??= {})[key] = { sold: Array.from({ length: weeks }, (_, i) => at(a?.sold, i) + at(b.sold, i)), out: Array.from({ length: weeks }, (_, i) => Math.max(at(a?.out, i), at(b.out, i))) };
  }
}
