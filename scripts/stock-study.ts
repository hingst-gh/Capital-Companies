/**
 * What is automatic stocking worth? Usage: node scripts/stock-study.ts [--weeks 120] [--seeds 3,7,11] [--cases 0,1,2,3] [--write]
 * The same company (a well run one with two stores, a strained one with six, one with cafés) opens in the same realm with computer-run rivals under different ways to look after their stock
 * targets. A tick is six real hours, so four a day. On the way their own prices go up, then down, and another person opens stores beside them.
 * Each week is also played on a copy of the realm in which the company's stock has no end: what sells there and not here was missed for want of stock.
 * `--write` puts the tables into docs/stock-study.md, between its two marker comments. What is written by hand around them stays.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { K } from '../src/data/constants.ts';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { normalMachines } from '../src/engine/company.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { shelfUnitPrice, mainCity, sellUnitPrice } from '../src/engine/tick.ts';

const { values } = parseArgs({ options: { weeks: { type: 'string', default: '120' }, seeds: { type: 'string', default: '3,7,11' }, cases: { type: 'string', default: '0,1,2,3' }, write: { type: 'boolean', default: false } } });
const WEEKS = Number(values.weeks), SEEDS = values.seeds.split(',').map(Number), WARM_UP = 60, PRICES_UP = 40, GROWTH = 56, RIVAL = 64, PRICES_DOWN = 88;
/** Where the tables go. Read before the study runs, so that a document without its markers is found out at once. */
const DOC = new URL('../docs/stock-study.md', import.meta.url), START = '<!-- made by scripts/stock-study.ts: start -->', END = '<!-- made by scripts/stock-study.ts: end -->';
/** The document with `made` between its markers, and the rest untouched. */
function withTables(doc: string, made: string): string {
  const from = doc.indexOf(START), to = doc.indexOf(END);
  if (from < 0 || to < from) throw new Error('docs/stock-study.md has lost its marker comments');
  return `${doc.slice(0, from + START.length)}\n\n${made}\n\n${doc.slice(to)}`;
}
if (values.write) withTables(readFileSync(DOC, 'utf8'), '');
const ok = (r: string | null): void => { if (r) throw new Error(r); };

// --- the policies -----------------------------------------------------------------------------
interface Policy { name: string; /** Before each week, `n` weeks after the first building opened. */ act: (s: GameState, n: number) => void; legacy?: boolean }
const keysOf = (s: GameState): [ProductId, ProductId][] => E.stockView(s).rows.map((r) => [r.user, r.good]);
/** Targets changed by hand in the run that is on, and how many of those moved a number by more than a twentieth. */
let edits = 0, bigEdits = 0;
function setByHand(s: GameState, r: E.StockRow, t: E.StockTarget): void {
  if (t.min === r.target.min && t.max === r.target.max) return;
  const far = (a: number, b: number): boolean => Math.abs(a - b) > 0.05 * b;
  edits++; if (far(t.min, r.target.min) || far(t.max, r.target.max)) bigEdits++;
  ok(E.setStockTarget(s, r.user, r.good, t));
}
const copyShown = (s: GameState): void => { for (const r of E.stockView(s).rows) setByHand(s, r, r.suggestion); };
const every = (weeks: number) => (s: GameState, n: number): void => { if (n > 0 && n % weeks === 0) copyShown(s); };
/** Once a day, for the ticks until the next visit: all four weeks of the forecast and the margin; bought again once less than the best of them is left. */
function raise(s: GameState, n: number): void {
  if (n <= 0 || n % 4) return;
  for (const r of E.stockView(s).rows) {
    const max = Math.min(r.most, Math.max(r.suggestion.max, Math.ceil(r.forecast.reduce((a, x) => a + x, 0) * (1 + K.stockMargin))));
    setByHand(s, r, { min: Math.min(max, Math.max(r.suggestion.min, ...r.forecast)), max });
  }
}
const POLICIES: Policy[] = [
  { name: 'a. Automatic, every tick', act: (s, n) => { if (n === 0) ok(E.setStockAuto(s, true)); } },
  { name: 'b. Twice a day: copies the suggestion every 2 ticks', act: every(2) },
  { name: 'c. Once a day: copies it every 4 ticks', act: every(4) },
  { name: 'd. Once a day, raised for the night', act: raise },
  { name: 'e. Rare: copies it every 28 ticks', act: every(28) },
  { name: 'f. Never after the starting targets', act: () => {} },
  { name: 'g. The rule before: stores follow sales, cafés as if full', act: () => {}, legacy: true },
];
/** Ways to forecast, by the weights they come down to. The first is the one in the game. */
const METHODS: [string, Record<string, number>][] = [
  ['In the game: quick level, slight trend that soon fades', {}], ['Last week again', { stockLevelWeight: 1, stockTrendWeight: 0, stockOutLift: 1 }], ['Quick level, no trend', { stockTrendWeight: 0 }],
  ['Slower level, no trend', { stockLevelWeight: 0.4, stockTrendWeight: 0 }], ['Stronger trend', { stockTrendWeight: 0.3 }], ['Stronger trend that lasts', { stockTrendWeight: 0.3, stockTrendFade: 0.8 }], ['No lift for weeks that ran out', { stockOutLift: 1 }],
];
function withTuning<T>(set: Record<string, number>, f: () => T): T {
  const tuning = K as unknown as Record<string, number>, was = Object.fromEntries(Object.keys(set).map((k) => [k, tuning[k]]));
  Object.assign(tuning, set);
  try { return f(); } finally { Object.assign(tuning, was); }
}

// --- the cases --------------------------------------------------------------------------------
interface Case { name: string; what: string; cash: number; sites: [ProductId, number][]; /** How far its own prices go over and then under where they were. */ up: number; down: number; /** Stores it orders in week `GROWTH`. */ more?: [ProductId, number][] }
const CASES: Case[] = [
  { name: 'Stores, well run', what: 'a supermarket (C3) in each of two cities, at going prices for 40 weeks, then 4% dearer, then 3% under where it began', cash: 8_000_000_00, up: 0.04, down: -0.03, sites: [['C3', 0], ['C3', 1]] },
  { name: 'Stores, well run and growing', what: `the same two supermarkets, and a third in another city ordered in week ${GROWTH}. Nobody changes a target for it before their next visit`, cash: 8_000_000_00, up: 0.04, down: -0.03, sites: [['C3', 0], ['C3', 1]], more: [['C3', 2]] },
  { name: 'Stores, strained', what: 'four kinds of store over two cities (C3, C4 and C5 in the first, C3, C4 and C7 in the second), which ask 12% more from week 40 and 5% less than at first from week 88', cash: 30_000_000_00, up: 0.12, down: -0.05, sites: [['C3', 0], ['C4', 0], ['C5', 0], ['C3', 1], ['C4', 1], ['C7', 1]] },
  { name: 'Cafés', what: 'a café in each of two cities, with the same price changes as the strained stores', cash: 8_000_000_00, up: 0.12, down: -0.05, sites: [['F18', 0], ['F18', 1]] },
];
const isStores = (c: Case): boolean => c.sites.some(([t]) => t !== 'F18');
const worlds = new Map<number, string>();
function start(seed: number, c: Case, legacy: boolean): GameState {
  let text = worlds.get(seed);
  if (!text) { const w = E.newGame(seed, { personalCash: 200_000_000_00, injection: 1_000_000_00, spans: 1000 }); E.advance(w, WARM_UP); worlds.set(seed, text = JSON.stringify(E.packState(w))); }
  const s = E.upgradeSave(JSON.parse(text) as GameState);
  E.post(s.ledger, { cash: c.cash, paidIn: -c.cash }, s.cf, 'financing');
  if (legacy) s.stockBySales = true;
  for (const [type, city] of c.sites) ok(E.build(s, type, city));
  for (const f of s.facilities) { f.buildTicksLeft = Math.min(f.buildTicksLeft, 1); if (f.machines) ok(E.setMachineWant(s, f.id, normalMachines(f.recipe, f.level))); }
  return s;
}
/** What happens in the realm and at the till, whatever the policy. */
function events(s: GameState, n: number, c: Case): void {
  if (s.ledger.taxesDuePriorYear < 0) E.payTaxes(s);
  const price = n === PRICES_UP ? c.up : n === PRICES_DOWN ? c.down : null;
  if (price !== null) for (const user of new Set(c.sites.map(([t]) => t))) {
    if (user === 'F18') ok(E.setAskOffset(s, user, price));
    else for (const good of new Set(E.stockGoods(user))) if (E.isShelfGood(user, good)) ok(E.setShelf(s, good, { price: Math.round(shelfUnitPrice(s, good, user, mainCity(s, user)) * (n === PRICES_UP ? 1 + price : (1 + price) / (1 + c.up))) }));
  }
  if (n === GROWTH) for (const [type, city] of c.more ?? []) { ok(E.build(s, type, city)); const f = s.facilities.at(-1)!; if (f.machines) ok(E.setMachineWant(s, f.id, normalMachines(f.recipe, f.level))); }
  if (n === RIVAL) {
    const joined = E.joinWorld(s, { name: 'Next Door Trading' });
    if (typeof joined === 'string') throw new Error(joined);
    const other = E.companyById(s, joined.companyId)!;
    other.stockBySales = true;
    E.post(other.ledger, { cash: c.cash, paidIn: -c.cash }, other.cf, 'financing');
    for (const [type, city] of c.sites) ok(E.build(other, type, city));
    for (const f of other.facilities) if (f.machines) f.machineWant = normalMachines(f.recipe, f.level);
  }
}

// --- one run ----------------------------------------------------------------------------------
interface Result { profit: number; gross: number; edits: number; bigEdits: number; assets: number; weeksOut: number; goodWeeksOut: number; goodWeeks: number; missed: number; missedValue: number; stock: number; weeks: number; revenue: number; off: number[]; asked: number; pct: number; pctN: number }
const soldOf = (s: GameState, c: Case): Record<string, number> => Object.fromEntries(Object.entries(s.lastLocal ?? {}).filter(([k]) => c.sites.some(([t, city]) => k.startsWith(`m:${t}:`) || k === `${city}:${t}`)));
/** The same week with more on hand than anyone can buy, and the money to pay for it. */
function endless(s: GameState): GameState {
  const t = E.cloneWorld(s);
  delete t.stockBySales; delete t.stockAuto;
  E.post(t.ledger, { cash: 50_000_000_00, paidIn: -50_000_000_00 }, t.cf, 'financing');
  t.stockTargets = {};
  for (const user of new Set(t.facilities.map((f) => f.recipe))) for (const good of E.stockGoods(user)) { const n = Math.ceil(E.weeklyRoom(t, user, good) * 1.5); t.stockTargets[E.stockKey(user, good)] = { min: n, max: n }; }
  E.advanceTick(t);
  return t;
}
function play(seed: number, c: Case, p: Policy, compare: boolean): Result {
  const s = start(seed, c, !!p.legacy), r: Result = { profit: 0, gross: 0, edits: 0, bigEdits: 0, assets: 0, weeksOut: 0, goodWeeksOut: 0, goodWeeks: 0, missed: 0, missedValue: 0, stock: 0, weeks: 0, revenue: 0, off: METHODS.map(() => 0), asked: 0, pct: 0, pctN: 0 };
  const due: { at: number; key: string; by: number[] }[] = [], kinds = [...new Set(c.sites.map(([t]) => t))];
  E.advanceTick(s);
  const worth = E.equity(s.ledger), sold0 = s.ledger.revenue, cost0 = s.ledger.cogs;
  edits = bigEdits = 0;
  for (let n = 0; n < WEEKS; n++) {
    events(s, n, c); p.act(s, n);
    const full = endless(s);
    if (!p.legacy) for (const [user, good] of keysOf(s)) {
      const all = METHODS.slice(0, compare ? undefined : 1).map(([, set]) => withTuning(set, () => E.stockForecast(s, user, good)));
      if (E.isShelfGood(user, good) && s.stockLog?.[E.stockKey(user, good)]) for (const ahead of [0, 3]) due.push({ at: n + ahead, key: `m:${user}:${good}`, by: all.map((f) => f[ahead]) });
    }
    E.advanceTick(s); E.assertBalanced(s.ledger);
    const got = soldOf(s, c), could = soldOf(full, c);
    for (const [key, want] of Object.entries(could)) {
      const miss = Math.max(0, want - (got[key] ?? 0)), product = key.split(':').at(-1) as ProductId, store = key.startsWith('m:') ? key.split(':')[1] as ProductId : null;
      r.missed += miss;
      r.missedValue += (miss / 1000) * (store ? shelfUnitPrice(s, product, store, mainCity(s, store)) : sellUnitPrice(s, product, s.facilities[0].lastQuality ?? K.marketQuality));
    }
    // A forecast is held against what people would have bought, so a policy that runs out cannot make it look right.
    for (const { key, by } of due.filter((x) => x.at === n)) {
      const want = could[key] ?? 0;
      r.asked += want; by.forEach((f, m) => { r.off[m] += Math.abs(f - want); });
      if (want >= 1000) { r.pct += Math.abs(by[0] - want) / want; r.pctN++; }
    }
    let any = false;
    const par = E.parTargets(s, s.tick);
    for (const user of kinds) for (const good of E.stockGoods(user)) {
      const shelf = E.isShelfGood(user, good), out = shelf ? (s.inv[good]?.qty ?? 0) <= (par.get(good) ?? 0) : s.facilities.some((f) => f.recipe === user && f.lastNote === `Short of ${RECIPES[good].name}`);
      r.goodWeeks++; if (out) { r.goodWeeksOut++; any = true; }
    }
    if (any) r.weeksOut++;
    r.stock += s.ledger.inventory; r.weeks++;
    r.assets += E.equity(s.ledger) - s.ledger.cash - s.ledger.revolver - s.ledger.overdraft - s.ledger.taxLoan;
  }
  r.profit = E.equity(s.ledger) - worth; r.revenue = -(s.ledger.revenue - sold0); r.gross = r.revenue - (s.ledger.cogs - cost0); r.edits = edits; r.bigEdits = bigEdits;
  return r;
}

// --- the tables -------------------------------------------------------------------------------
const usd = (c: number): string => `${c < 0 ? '-' : ''}$${Math.abs(Math.round(c / 100)).toLocaleString('en-US')}`, pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
const table = (rows: string[][]): string => [rows[0], rows[0].map((_, i) => (i ? '---:' : '---')), ...rows.slice(1)].map((r) => `| ${r.join(' | ')} |`).join('\n');
const out: string[] = [], say = (x: string): void => { console.log(x); out.push(x); };

/** The mean over the seeds, then the least and the most of them. */
const spread = (xs: number[], show: (x: number) => string): string => `${show(xs.reduce((a, x) => a + x, 0) / xs.length)} (${show(Math.min(...xs))} to ${show(Math.max(...xs))})`;
const roc = (r: Result): number => (r.profit * 48) / WEEKS / (r.assets / r.weeks), whole = (x: number): string => Math.round(x).toLocaleString('en-US');

for (const c of CASES.filter((_, i) => values.cases.split(',').map(Number).includes(i))) {
  const stores = isStores(c), METHODS_IN = c.name === 'Stores, strained';
  const rows: string[][] = [['Policy', 'Sales', 'Gross margin on goods', 'Profit after tax', 'Return on capital a year', 'Weeks with something out', 'Goods out, of all good-weeks', 'Missed sales', 'Average stock', 'Targets changed by hand', 'Of them by over 5%', ...(stores ? ['Forecast off by (weighted)', 'MAPE'] : [])]];
  const gaps: string[][] = [['Automatic against', 'Profit it adds', 'As a share of sales', 'As a share of automatic\'s profit', 'Return on capital, points', 'Gross margin it adds', 'As a share of gross margin', 'Seeds in which it earns more']];
  const off = METHODS.map(() => 0); let asked = 0, auto: Result[] = [];
  for (const p of POLICIES) {
    const rs = SEEDS.map((seed) => play(seed, c, p, METHODS_IN && p === POLICIES[0])), mean = (f: (r: Result) => number): number => rs.reduce((a, r) => a + f(r), 0) / rs.length;
    const total = (f: (r: Result) => number): number => mean(f) * rs.length;
    if (p === POLICIES[0]) { auto = rs; rs.forEach((r) => r.off.forEach((x, i) => { off[i] += x; })); asked = total((r) => r.asked); }
    else {
      const by = (f: (a: Result, r: Result) => number): number[] => rs.map((r, i) => f(auto[i], r)), all = auto.reduce((a, r) => a + r.profit, 0), allGross = auto.reduce((a, r) => a + r.gross, 0);
      const gain = by((a, r) => a.profit - r.profit), sum = gain.reduce((a, x) => a + x, 0), gross = by((a, r) => a.gross - r.gross);
      gaps.push([p.name, spread(gain, usd), spread(by((a, r) => (a.profit - r.profit) / a.revenue), (x) => `${(x * 100).toFixed(2)}%`), all > 0 ? pct(sum / all) : 'no profit', spread(by((a, r) => roc(a) - roc(r)), (x) => (x * 100).toFixed(2)),
        spread(gross, usd), pct(gross.reduce((a, x) => a + x, 0) / allGross), `${gain.filter((x) => x > 0).length} of ${gain.length}`]);
      console.error(gaps.at(-1)!.join(' | '));
    }
    rows.push([p.name, usd(mean((r) => r.revenue)), `${usd(mean((r) => r.gross))} (${pct(mean((r) => r.gross) / mean((r) => r.revenue))})`, `${usd(mean((r) => r.profit))} (${pct(mean((r) => r.profit) / mean((r) => r.revenue))})`, spread(rs.map(roc), pct), `${Math.round(mean((r) => r.weeksOut))} of ${WEEKS}`, pct(total((r) => r.goodWeeksOut) / total((r) => r.goodWeeks)),
      `${usd(mean((r) => r.missedValue))} (${pct(mean((r) => r.missedValue) / mean((r) => r.revenue + r.missedValue))})`, usd(mean((r) => r.stock / r.weeks)), whole(mean((r) => r.edits)), whole(mean((r) => r.bigEdits)),
      ...(stores ? (p.legacy ? ['–', '–'] : [pct(total((r) => r.off[0]) / total((r) => r.asked)), pct(total((r) => r.pct) / total((r) => r.pctN))]) : [])]);
    console.error(rows.at(-1)!.join(' | '));
  }
  say(`\n## ${c.name}\n\n${c.what[0].toUpperCase()}${c.what.slice(1)}.\n\n${table(rows)}\n\n### What automatic adds\n\nThe mean of the seeds, then the least and the most of them. Each seed compares the two in the same realm.\n\n${table(gaps)}`);
  if (METHODS_IN) say(`\n### Ways to forecast\n\nThe first policy's weeks, forecast by each method: how far the first and the fourth week ahead were off, as a share of what people wanted.\n\n${table([['Method', 'Off by'], ...METHODS.map(([name], i) => [name, pct(off[i] / asked)])])}`);
}
if (values.write) {
  const intro = `Made by \`npm run study:stock -- --write\` (\`node scripts/stock-study.ts --write\`). Seeds ${SEEDS.join(', ')}, the mean of them; ${WEEKS} weeks (${WEEKS / 4} real days) from the opening. The company's own prices change in weeks ${PRICES_UP} and ${PRICES_DOWN}, by what each case says; another person opens the same buildings beside it from week ${RIVAL}.
Missed is what the same week sells on a copy of the realm where this company's stock has no end, as a share of both together. Gross margin is sales less what the goods cost. Twice and once a day are every 2 and 4 ticks of six hours. Return on capital is profit after tax a year over all it has but cash. Only the tables are written by the script; the last section is kept as it is.`;
  writeFileSync(DOC, withTables(readFileSync(DOC, 'utf8'), `${intro}\n${out.join('\n')}`));
}
