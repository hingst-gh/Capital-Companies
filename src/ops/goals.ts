/**
 * The owner's goals for the game, in the owner's own words, each with a way to measure it from the tick records.
 * A goal is never called met on too little data: below its minimum sample the answer is 'no-data' with what was seen
 * so far. A clear breach (books out of balance, a tick far too slow) is reported however short the records are.
 */
import type { CompanyRow, FounderRow, TickRecord } from './record.ts';
import type { WatchRules } from './rules.ts';
import { K as TUNING } from '../data/constants.ts';
import { eventsOf, founderSeries, humanness, lastOf, median, pct, percentile, plain, productName, skillSum } from './stats.ts';

export type GoalStatus = 'ok' | 'drift' | 'breach' | 'no-data';
interface Row { label: string; value: number }
export interface GoalResult {
  id: string; status: GoalStatus;
  value?: number; target?: number;
  /** One plain sentence. */
  detail: string;
  /** How many cases the answer rests on. */
  sample: number;
  /** The worst offenders, at most 8. */
  rows?: Row[];
}
export interface Goal {
  id: string; title: string;
  /** What the owner said, as the project's notes record it, and when. */
  words: string; said: string;
  target: number;
  /** Who chose the number. */
  whose: 'owner' | 'stand-in';
  unit: 'share' | 'weeks' | 'ms' | 'count';
  measure(records: TickRecord[], rules: WatchRules): GoalResult;
}

const MONTH = 120, YEAR = 48, MOST = 8;
const UNDATED = 'date not recorded';
type Out = Omit<GoalResult, 'id'>;
const goal = (g: Omit<Goal, 'measure'>, measure: (records: TickRecord[], rules: WatchRules) => Out): Goal =>
  ({ ...g, measure: (records, rules) => ({ id: g.id, ...measure(records, rules) }) });
const nothing = (detail: string): Out => ({ status: 'no-data', detail, sample: 0 });
/** The worst rows first, by the size given. */
const worst = (rows: Row[], size: (v: number) => number): { rows?: Row[] } =>
  rows.length ? { rows: [...rows].sort((a, b) => size(b.value) - size(a.value) || (a.label < b.label ? -1 : 1)).slice(0, MOST) } : {};
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const sentence = (s: string): string => `${s[0].toUpperCase()}${s.slice(1)}.`;

const return10 = goal(
  { id: 'return-10', title: 'Return of one building', words: '10% should be before overhead, but willing to change based on balance and tuning', said: '2027-01-01', target: 0.1, whose: 'owner', unit: 'share' },
  (records, K) => {
    const rec = lastOf(records, (r) => r.buildings.length > 0);
    if (!rec) return nothing('No building results in these records.');
    const target = 0.1, by = new Map<string, number[]>();
    let n = 0;
    // The target is a building's profit after tax plus the admin charge that grows with company size, over what it cost
    // (owner: "before overhead", 2027-01-01; this reading is the coordinator's and matches the balance calibration). It is
    // built up from the ledger: each company's net income and admin charge over the year are shared among its buildings in
    // proportion to their own results. Beside it, as information, the same buildings after everything.
    const then = records.find((r) => r.tick >= rec.tick - YEAR && r.tick < rec.tick), kept = new Map<string, [number, number]>(), net = new Map<string, number[]>();
    if (then) for (const c of rec.companies) {
      const was = then.companies.find((x) => x.key === c.key), made = rec.buildings.filter((b) => b.companyKey === c.key).reduce((a, b) => a + b.contributionYear, 0);
      if (!was || made <= 0 || c.netIncome === was.netIncome && c.revenue < was.revenue) continue;
      const year = YEAR / (rec.tick - then.tick), earned = (c.netIncome - was.netIncome) * year, charge = Math.max(0, (c.admin ?? 0) - (was.admin ?? 0)) * year;
      // The charge lowered the tax bill in a profitable year, so only what it cost after tax is added back.
      const admin = earned > 0 ? charge * (1 - TUNING.corpTaxRate) : charge;
      kept.set(c.key, [(earned + admin) / made, earned / made]);
    }
    for (const b of rec.buildings) {
      const k = kept.get(b.companyKey);
      if (b.ageTicks < K.minBuildingAge || b.book <= 0 || b.ticksCovered <= 0 || !k) continue;
      n++;
      const own = b.contributionYear / b.book, a = by.get(b.recipe), m = net.get(b.recipe);
      if (a) a.push(own * k[0]); else by.set(b.recipe, [own * k[0]]);
      if (m) m.push(own * k[1]); else net.set(b.recipe, [own * k[1]]);
    }
    if (!n) return nothing(`No building is ${K.minBuildingAge} weeks old with a year of company results behind it yet.`);
    const each = [...by].map(([id, rs]) => ({ label: productName(id), value: median(rs) }));
    const value = median(each.map((x) => x.value)), off = (v: number): number => Math.abs(v - target) - 1e-9;
    const inside = each.filter((x) => off(x.value) <= K.returnTolerance).length, far = each.filter((x) => off(x.value) > 2 * K.returnTolerance).length;
    const rest = { value, target, sample: n, ...worst(each.filter((x) => off(x.value) > K.returnTolerance), off) };
    const afterAll = net.size ? `; after the admin charge too, ${pct(median([...net.values()].map((rs) => median(rs))))}` : '';
    const seen = `${count(n, 'building')} of ${count(each.length, 'kind')} earned a middle ${pct(value)} a year after tax and before the admin charge that grows with company size${afterAll}`;
    if (n < K.minReturnBuildings || each.length < K.minReturnRecipes) return { status: 'no-data', ...rest, detail: `Too few to judge: ${seen}.` };
    const drift = off(value) > K.returnTolerance || far / each.length > K.returnOutlierShare;
    return { status: drift ? 'drift' : 'ok', ...rest, detail: `${seen}; ${inside} of ${each.length} kinds are within ${pct(K.returnTolerance, 0)} of target.` };
  },
);

const firstCapMonth = goal(
  { id: 'first-cap-month', title: 'First company reaches its limit', words: 'First company: reach the max and hold a week in about a month', said: '2026-12-30', target: MONTH - 28, whose: 'owner', unit: 'weeks' },
  (records, K) => {
    const taken: Row[] = [], limit = K.firstCapTarget * (1 + K.firstCapTolerance);
    let slow = 0, failed = 0;
    for (const [id, rows] of founderSeries(records)) {
      const first = rows.filter((x) => x.row.resets === 0);
      if (!first.length) continue;
      const hit = first.findIndex((x) => x.row.load >= K.capLoad), start = first[0].row.runStart, watched = first.at(-1)!.tick - start;
      if (hit > 0 || (hit === 0 && first[0].tick <= start + 1)) taken.push({ label: id, value: first[hit].tick - start });
      // Already there when the records begin: the crossing was not seen.
      else if (hit === 0) continue;
      else if (first.length < rows.length) failed++;
      // Still short after longer than the target allows: it counts as at least this long, so slow starts cannot hide.
      else if (watched > limit) { slow++; taken.push({ label: id, value: watched }); }
    }
    if (!taken.length) return nothing('No first company reached its limit within these records.');
    const value = median(taken.map((x) => x.value)), off = (v: number): number => Math.abs(v - K.firstCapTarget);
    const seen = `the middle first company took ${Math.round(value)} weeks (${(value / MONTH).toFixed(1)} real months) to reach its limit, from ${count(taken.length, 'founder')}${slow ? `, ${slow} of them still short of it` : ''}${failed ? `; ${failed} more ended before reaching it` : ''}`;
    const rest = { value, target: K.firstCapTarget, sample: taken.length };
    if (taken.length < K.minFirstCaps) return { status: 'no-data', ...rest, detail: `Too few to judge: ${seen}.` };
    const ok = off(value) <= K.firstCapTolerance * K.firstCapTarget;
    return { status: ok ? 'ok' : 'drift', ...rest, ...(ok ? {} : worst(taken, off)), detail: sentence(seen) };
  },
);

const noBuyToCap = goal(
  { id: 'no-buy-to-cap', title: 'No buying straight to the limit', words: "it shouldn't be so excessive they can buy straight to cap again without growing", said: '2026-12-31', target: 0.2, whose: 'stand-in', unit: 'share' },
  (records, K) => {
    const from = records[0]?.tick ?? 0, fast: Row[] = [];
    let n = 0;
    for (const [id, rows] of founderSeries(records)) {
      const runs = new Map<number, { tick: number; row: FounderRow }[]>();
      for (const x of rows) if (x.row.resets >= 1 && x.row.runStart >= from) { const a = runs.get(x.row.runStart); if (a) a.push(x); else runs.set(x.row.runStart, [x]); }
      const last = Math.max(...runs.keys());
      for (const [start, xs] of runs) {
        const hit = xs.find((x) => x.row.load >= K.capLoad), took = hit ? hit.tick - start : Infinity;
        // The run going on now, if still too young to have been slow, says nothing yet.
        if (!hit && start === last && xs.at(-1)!.tick - start < K.fastCapTicks) continue;
        n++;
        if (took < K.fastCapTicks) fast.push({ label: id, value: took });
      }
    }
    if (!n) return nothing('No company was started after a reset within these records.');
    const value = fast.length / n, rest = { value, target: K.fastCapShare, sample: n };
    const seen = `${fast.length} of ${count(n, 'company', 'companies')} started after a reset reached the limit in under ${K.fastCapTicks} weeks`;
    if (n < K.minRestarts) return { status: 'no-data', ...rest, detail: `Too few to judge: ${seen}.` };
    return { status: value > K.fastCapShare ? 'breach' : 'ok', ...rest, detail: `${seen}.` };
  },
);

const frequentResetsLose = goal(
  { id: 'frequent-resets-lose', title: 'Paced resets grow skills fastest', words: 'not resetting should yield less growth over the same 2 to 2.5 months', said: '2026-12-30', target: 0, whose: 'owner', unit: 'share' },
  (records, K) => {
    const frequent: number[] = [], paced: number[] = [], none: number[] = [];
    for (const rows of founderSeries(records).values()) {
      const a = rows[0], b = rows.at(-1)!, weeks = b.tick - a.tick, was = skillSum(a.row);
      if (weeks < K.minGrowthTicks || was <= 0) continue;
      const resets = b.row.resets - a.row.resets, gap = weeks / resets;
      // Resets further apart than the paced range fit no group.
      const g = resets <= 0 ? none : gap < K.frequentResetTicks ? frequent : gap <= K.pacedResetTicks ? paced : null;
      g?.push(((skillSum(b.row) / was - 1) * MONTH) / weeks);
    }
    const n = frequent.length + paced.length + none.length;
    if (!n) return nothing(`No founder has been watched for ${K.minGrowthTicks} weeks.`);
    const enough = (g: number[]): boolean => g.length >= K.minGrowthGroup;
    const say = (name: string, g: number[]): string => `${name} ${g.length ? `${pct(median(g))} (${count(g.length, 'founder')})` : 'none seen'}`;
    const seen = `skill growth in a real month: ${say('frequent resets', frequent)}, ${say('paced resets', paced)}, ${say('no reset', none)}`;
    const breach = enough(frequent) && enough(paced) && median(frequent) > median(paced), drift = enough(none) && enough(paced) && median(none) > median(paced);
    // The value is the paced group's lead over the better of the other two: above 0 is what the owner asked for.
    const others = [frequent, none].filter((g) => g.length).map(median), lead = paced.length && others.length ? { value: median(paced) - Math.max(...others), target: 0 } : {};
    const status: GoalStatus = breach ? 'breach' : drift ? 'drift' : [frequent, paced, none].every(enough) ? 'ok' : 'no-data';
    return { status, ...lead, sample: n, detail: status === 'no-data' ? `Too few to judge, as each group needs ${K.minGrowthGroup}: ${seen}.` : sentence(seen) };
  },
);

/** Profit a year over average equity, over the part of the records that belongs to the company being run now. */
function returnOnEquity(rows: { tick: number; row: CompanyRow }[], runStart: number, K: WatchRules): number | null {
  // At the tick a run starts the row may still be the old company's.
  const own = rows.filter((x) => x.tick > runStart);
  if (own.length < 2) return null;
  const a = own[0], b = own.at(-1)!, weeks = b.tick - a.tick, average = own.reduce((s, x) => s + x.row.equity, 0) / own.length;
  return weeks < K.minEarningTicks || average <= 0 ? null : (((b.row.netIncome - a.row.netIncome) / average) * YEAR) / weeks;
}
const wideOverTall = goal(
  { id: 'wide-over-tall', title: 'Running wide beats supplying yourself', words: 'to prevent everyone from self supplying and being completely vertical; To encourage playing wide', said: '2026-12-30', target: 0.5, whose: 'stand-in', unit: 'share' },
  (records, K) => {
    const last = records.at(-1), companies = (last?.companies ?? []).filter((c) => c.human && c.buildings >= 3);
    if (!last || !companies.length) return nothing('No player company has three buildings.');
    const starts = new Map(last.founders.map((f) => [f.companyKey, f.runStart])), series = new Map(companies.map((c) => [c.key, [] as { tick: number; row: CompanyRow }[]]));
    for (const r of records) for (const row of r.companies) series.get(row.key)?.push({ tick: r.tick, row });
    const tall = companies.filter((c) => c.tiers.length >= 3), wide = companies.filter((c) => c.tiers.length <= 1);
    const earned = (g: CompanyRow[]): number[] => g.map((c) => returnOnEquity(series.get(c.key)!, starts.get(c.key) ?? -1, K)).filter((x) => x !== null);
    const t = earned(tall), w = earned(wide), value = tall.length / companies.length;
    const say = (g: number[]): string => (g.length ? `${pct(median(g))} a year on equity` : 'no return to show');
    const seen = `${tall.length} of ${count(companies.length, 'player company', 'player companies')} make things at three or more stages (${say(t)}), ${wide.length} at one (${say(w)})`;
    const rest = { value, target: K.tallShare, sample: companies.length };
    if (companies.length < K.minWideCompanies) return { status: 'no-data', ...rest, detail: `Too few to judge: ${seen}.` };
    const comparable = t.length >= K.minWideGroup && w.length >= K.minWideGroup;
    if (value > K.tallShare || (comparable && median(t) > median(w) + K.tallEdge)) return { status: 'drift', ...rest, detail: `${seen}.` };
    // Hardly anyone running tall answers the question; several running tall with nobody to compare them to does not.
    return comparable || tall.length < K.minWideGroup ? { status: 'ok', ...rest, detail: `${seen}.` } : { status: 'no-data', ...rest, detail: `Too few returns to compare: ${seen}.` };
  },
);

const tickUnder5 = goal(
  { id: 'tick-under-5-min', title: 'Working out a week', words: 'tick computation must take no more than 5 minutes', said: '2026-12-31', target: 300_000, whose: 'owner', unit: 'ms' },
  (records, K) => {
    const timed = records.filter((r) => r.ms !== undefined).map((r) => ({ label: `week ${r.tick}`, value: r.ms! }));
    if (!timed.length) return nothing('No week was timed.');
    const value = timed.reduce((m, x) => Math.max(m, x.value), 0), p95 = percentile(timed.map((x) => x.value), 0.95), warn = K.tickWarnShare * K.tickLimitMs;
    const secs = (ms: number): string => `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 0)} seconds`;
    const status: GoalStatus = value > K.tickLimitMs ? 'breach' : value > warn ? 'drift' : timed.length < K.minTimedTicks ? 'no-data' : 'ok';
    return { status, value, target: K.tickLimitMs, sample: timed.length, ...worst(timed.filter((x) => x.value > warn), (v) => v), detail: `The slowest of ${count(timed.length, 'week')} took ${secs(value)}; 95% took ${secs(p95)} or less.` };
  },
);

const booksBalance = goal(
  { id: 'books-balance', title: 'Books balance', words: 'assets equal liabilities plus equity after every tick', said: 'project rule (CLAUDE.md)', target: 0, whose: 'owner', unit: 'count' },
  (records) => {
    const bad = new Map<string, number>();
    let n = 0;
    for (const r of records) for (const c of r.companies) { n++; if (!c.balanced) bad.set(c.key, (bad.get(c.key) ?? 0) + 1); }
    if (!n) return nothing('No company books in these records.');
    return {
      status: bad.size ? 'breach' : 'ok', value: bad.size, target: 0, sample: n, ...worst([...bad].map(([label, value]) => ({ label, value })), (v) => v),
      detail: bad.size ? `${count(bad.size, 'company', 'companies')} had books that did not balance.` : `All ${n.toLocaleString('en-US')} weekly closes balanced.`,
    };
  },
);

const shareLimits = goal(
  { id: 'share-limits', title: 'Limits on buying shares', words: 'limit to purchasing 10% of a single company per tick', said: '2026-12-31', target: 0.1, whose: 'owner', unit: 'share' },
  (records, K) => {
    const human = humanness(records), bought = new Map<string, Row>(), over = new Map<string, Row>();
    let n = 0;
    for (const e of eventsOf(records, 'shares')) {
      if (e.buyer === e.company) continue; // a company buying back its own shares
      n++;
      const label = `${plain(e.buyer)} in ${plain(e.company)}`, week = JSON.stringify([e.tick, e.buyer, e.company]), sofar = bought.get(week);
      // Several orders in one week count together.
      if (sofar) sofar.value += e.fractionBought; else bought.set(week, { label, value: e.fractionBought });
      // The 5% ceiling is for computer-run companies; one that is in no company row cannot be judged.
      if (human.get(e.company) === false && e.fractionHeldAfter > K.maxHoldShare + K.shareEpsilon) {
        const pair = JSON.stringify([e.buyer, e.company]), most = over.get(pair);
        if (!most || e.fractionHeldAfter > most.value) over.set(pair, { label, value: e.fractionHeldAfter });
      }
    }
    if (!n) return nothing('No share purchases were reported.');
    const value = [...bought.values()].reduce((m, x) => Math.max(m, x.value), 0), fast = [...bought.values()].filter((x) => x.value > K.maxBuyShare + K.shareEpsilon);
    const breach = fast.length + over.size > 0;
    return {
      status: breach ? 'breach' : 'ok', value, target: K.maxBuyShare, sample: n, ...worst([...fast, ...over.values()], (v) => v),
      detail: breach ? `${count(fast.length, 'purchase')} passed ${pct(K.maxBuyShare, 0)} of a company in a week and ${count(over.size, 'holding')} passed ${pct(K.maxHoldShare, 0)} of a computer-run company.`
        : `The largest purchase in a week was ${pct(value)} of a company, and no buyer passed ${pct(K.maxHoldShare, 0)} of a computer-run one.`,
    };
  },
);

export const GOALS: Goal[] = [return10, firstCapMonth, noBuyToCap, frequentResetsLose, wideOverTall, tickUnder5, booksBalance, shareLimits];
