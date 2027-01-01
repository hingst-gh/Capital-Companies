/**
 * Tries a proposed change on a copy of the world: one copy runs on as it is, another with the change, and the
 * difference shows who gains and who loses. The world passed in is never touched and the tuning tables are put back
 * exactly, whatever happens in between. The same call twice gives the same answer.
 */
import { tunedRecipes } from '../data/balance.ts';
import { K, machineHoursAt, machineWorkLeft, touchTuning, wearRateAt } from '../data/constants.ts';
import { outboundFreight } from '../engine/freight.ts';
import type { GameState } from '../engine/state.ts';
import { advanceTick, linkRealm, packState } from '../engine/tick.ts';
import { recordTick } from './record.ts';
import type { FounderRow, TickRecord } from './record.ts';
import { buildReport } from './report.ts';
import type { Report } from './report.ts';
import { DEFAULT_RULES } from './rules.ts';
import type { WatchRules } from './rules.ts';
import { median, plain, skillSum, usd } from './stats.ts';

/** A tuning table other than K, with what to do to it. Build one with `tuning`, which checks the types. */
export interface TuningChange { target: object; change: (t: any) => void }
export const tuning = <T extends object>(target: T, change: (t: T) => void): TuningChange => ({ target, change });

export interface CompareOptions {
  ticks: number;
  change: (K: typeof import('../data/constants.ts').K) => void;
  /** Something done to the changed copy itself before its first week, once the tuning has changed. */
  start?: (w: GameState) => void;
  /** Something done to the changed copy before each week, counted from 1. */
  each?: (w: GameState, week: number) => void;
  /** Decisions to make before each tick, on each copy. Nobody plays by default: every company keeps its standing settings. */
  drive?: (s: GameState) => void;
  rules?: WatchRules;
  /** Changes to tables other than K, such as F in src/data/finance.ts. */
  also?: TuningChange[];
}
export interface CompareResult {
  base: Report; changed: Report;
  founders: { id: string; netWorthBase: number; netWorthChanged: number; delta: number; skillsDelta: number; failedBase: boolean; failedChanged: boolean }[];
  /** A company that is gone at the end of a run counts as 0 there. */
  companies: { key: string; human: boolean; equityBase: number; equityChanged: number; delta: number }[];
  /** Founders. */
  winners: number; losers: number;
  /** Both copies as they started (the changed one after `start`) and as they ended. */
  runs: Record<'base' | 'changed', { first: TickRecord; last: TickRecord; world: GameState }>;
  text: string;
}

/** A separate copy of the whole world. Reads `s` only. */
export function copyWorld(s: GameState): GameState {
  const c = structuredClone(packState(s));
  linkRealm(c);
  return c;
}

/** Remembers every object inside a table and what each held. The function returned restores those same objects, keys in order. */
function remember(root: object): () => void {
  const seen = new Map<object, [string, unknown][]>();
  const visit = (o: object): void => {
    if (seen.has(o)) return;
    const entries = Object.entries(o);
    seen.set(o, entries);
    for (const [, v] of entries) if (typeof v === 'object' && v !== null) visit(v);
  };
  visit(root);
  return () => {
    for (const [o, entries] of seen) {
      const t = o as Record<string, unknown>, keys = Object.keys(t);
      if (keys.length !== entries.length || keys.some((k, i) => k !== entries[i][0])) { if (Array.isArray(o)) o.length = 0; else for (const k of keys) delete t[k]; }
      for (const [k, v] of entries) if (!Object.is(t[k], v) || !Object.hasOwn(t, k)) t[k] = v;
    }
  };
}

/**
 * Two tables in the engine are worked out once and then kept for good: what a worn machine is worth, and which recipes
 * use a product. They are made to exist before a change, so that the changed run cannot leave its own version behind.
 */
function settleKeptTables(s: GameState): void { machineWorkLeft(K.marketQuality); outboundFreight(s, 'E1', 0); }
const machineCurve = (): string => JSON.stringify([K.marketQuality, ...[1, 10, 25, 40, 60, 90].map((q) => [machineHoursAt(q), wearRateAt(q / 50)])]);
const recipeInputs = (): string => JSON.stringify(Object.values(tunedRecipes()).map((t) => t.inputs));

function run(from: GameState, opts: CompareOptions, changed: boolean): { records: TickRecord[]; report: Report; world: GameState } {
  const w = copyWorld(from);
  if (changed) opts.start?.(w);
  const records = [recordTick(w)];
  for (let i = 0; i < opts.ticks; i++) {
    if (changed) opts.each?.(w, i + 1);
    opts.drive?.(w);
    advanceTick(w);
    records.push(recordTick(w, records.at(-1)));
  }
  return { records, report: buildReport(records, opts.rules ?? DEFAULT_RULES), world: w };
}

export function compareFix(s: GameState, opts: CompareOptions): CompareResult {
  if (!Number.isInteger(opts.ticks) || opts.ticks < 1) throw new Error('compareFix: ticks must be a whole number of 1 or more');
  const also = opts.also ?? [], putBack = [K, ...also.map((a) => a.target)].map(remember), missed: string[] = [];
  let a: ReturnType<typeof run>, b: ReturnType<typeof run>;
  try {
    settleKeptTables(copyWorld(s));
    a = run(s, opts, false);
    const curve = machineCurve(), inputs = recipeInputs();
    opts.change(K);
    for (const x of also) x.change(x.target);
    touchTuning();
    if (machineCurve() !== curve) missed.push('what worn machines are worth');
    if (recipeInputs() !== inputs) missed.push('the freight a maker expects to pay to reach the companies that use its product');
    b = run(s, opts, true);
  } finally {
    for (const back of putBack) back();
    touchTuning();
  }

  const endA = a.records.at(-1)!, endB = b.records.at(-1)!, before = new Map(a.records[0].founders.map((f) => [f.id, f.forcedResets]));
  const failed = (f: FounderRow | undefined): boolean => !!f && f.forcedResets > (before.get(f.id) ?? 0);
  const then = new Map(endB.founders.map((f) => [f.id, f]));
  const founders = endA.founders.map((f) => {
    const g = then.get(f.id), netWorthChanged = g?.netWorth ?? 0;
    return { id: f.id, netWorthBase: f.netWorth, netWorthChanged, delta: netWorthChanged - f.netWorth, skillsDelta: (g ? skillSum(g) : 0) - skillSum(f), failedBase: failed(f), failedChanged: failed(g) };
  });
  const rowsA = new Map(endA.companies.map((c) => [c.key, c])), rowsB = new Map(endB.companies.map((c) => [c.key, c]));
  const companies = [...new Set([...rowsA.keys(), ...rowsB.keys()])].map((key) => {
    const x = rowsA.get(key), y = rowsB.get(key), equityBase = x?.equity ?? 0, equityChanged = y?.equity ?? 0;
    return { key, human: (x ?? y)!.human, equityBase, equityChanged, delta: equityChanged - equityBase };
  });
  const out = { base: a.report, changed: b.report, founders, companies, winners: founders.filter((f) => f.delta > 0).length, losers: founders.filter((f) => f.delta < 0).length,
    runs: { base: { first: a.records[0], last: endA, world: a.world }, changed: { first: b.records[0], last: endB, world: b.world } } };
  return { ...out, text: compareText(out, opts, missed) };
}

const MOST = 5;
function compareText(r: Omit<CompareResult, 'text'>, opts: CompareOptions, missed: string[]): string {
  const { founders: fs, companies } = r, signed = (c: number): string => `${c > 0 ? '+' : ''}${usd(c)}`;
  const out = [
    `**Over ${opts.ticks} weeks the change leaves ${r.winners} founder${r.winners === 1 ? '' : 's'} richer, ${r.losers} poorer and ${fs.length - r.winners - r.losers} the same.**`, '',
    opts.drive ? 'Both copies of the world were played by the same script.' : 'Nobody makes any decisions in either copy: every company keeps its standing settings, so this shows the direct effect, not how players would adapt.',
  ];
  if (missed.length) out.push(`Not felt in this test, because the engine works it out once and keeps it: ${missed.join('; ')}. The real effect may differ.`);
  if (fs.length) {
    out.push('', `Middle change in founder net worth: ${signed(Math.round(median(fs.map((f) => f.delta))))}. Founders whose company failed: ${fs.filter((f) => f.failedBase).length} without the change, ${fs.filter((f) => f.failedChanged).length} with it.`);
    const moved = [...fs].sort((a, b) => a.delta - b.delta), line = (f: (typeof fs)[number]): string => `- ${plain(f.id)}: ${usd(f.netWorthBase)} without, ${usd(f.netWorthChanged)} with (${signed(f.delta)})`;
    const down = moved.filter((f) => f.delta < 0).slice(0, MOST), up = moved.filter((f) => f.delta > 0).reverse().slice(0, MOST);
    if (down.length) out.push('', 'Lose most:', ...down.map(line));
    if (up.length) out.push('', 'Gain most:', ...up.map(line));
  }
  const ai = companies.filter((c) => !c.human);
  if (ai.length) out.push('', `Computer-run companies: ${ai.filter((c) => c.delta > 0).length} worth more, ${ai.filter((c) => c.delta < 0).length} worth less, ${signed(ai.reduce((a, c) => a + c.delta, 0))} in all.`);
  const moved = r.base.goals.flatMap((g, i) => (g.status === r.changed.goals[i].status ? [] : [`${g.id} goes from ${g.status} to ${r.changed.goals[i].status}`]));
  out.push('', moved.length ? `Goals: ${moved.join('; ')}.` : 'No goal changes its status.', `Flags: ${r.base.flags.length} without the change, ${r.changed.flags.length} with it.`);
  return out.join('\n');
}
