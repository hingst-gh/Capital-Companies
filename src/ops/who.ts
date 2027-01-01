/**
 * Who gains and who loses by a change to a world: every player's company and founder with and without it, and what becomes of prices, wages
 * and people. It runs two copies side by side (`compareFix`); the world passed in is not touched.
 */
import { RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { nameOfId } from '../engine/realm.ts';
import type { GameState } from '../engine/state.ts';
import { compareFix } from './compare.ts';
import type { CompareOptions, CompareResult } from './compare.ts';
import type { TickRecord } from './record.ts';
import { median, plain } from './stats.ts';

export interface Side { companyCash: number; personalCash: number; netWorth: number; /** Of the company, over the weeks that were run. */ profit: number; grade: string }
export interface PlayerRow { companyId: string; founderId: string; name: string; /** Net worth before anything, and what the change itself does to it, before a week has passed. */ netWorth: number; atOnce: number; base: Side; changed: Side; /** What the change makes of the founder's net worth after the weeks. */ delta: number }
export interface RealmSide { people: number; jobless: number; /** By city and tier. */ wages: number[][]; companies: number; capacityBook: number }
export interface WhoReport { weeks: number; players: PlayerRow[]; prices: { id: string; base: number; changed: number }[]; realm: Record<'base' | 'changed', RealmSide>; result: CompareResult; text: string }

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const money = (cents: number): string => {
  const d = Math.abs(cents) / 100, size = d >= 1e9 ? `${(d / 1e9).toFixed(2)}B` : d >= 1e6 ? `${(d / 1e6).toFixed(2)}M` : d >= 1e4 ? `${(d / 1e3).toFixed(1)}K` : d.toFixed(0);
  return `${cents < 0 && size !== '0' ? '-' : ''}$${size}`;
};
const signed = (cents: number): string => (cents >= 50 ? '+' : '') + money(cents);
const percent = (a: number, b: number): string => (a > 0 ? `${b >= a ? '+' : ''}${((b / a - 1) * 100).toFixed(1)}%` : 'new');

function realmSide(w: GameState, r: TickRecord): RealmSide {
  const people = sum(w.cities!.flatMap((c) => c.people)), ai = r.companies.filter((c) => !c.human);
  return { people, jobless: people ? sum(w.econ!.flatMap((e) => e.unemployed)) / people : 0, wages: w.econ!.map((e) => [...e.wage]), companies: ai.length, capacityBook: sum(ai.map((c) => c.assets)) };
}
/** A founder's side of a run. A company that was wound up on the way counts its successor's profit. */
function sideOf(id: string, run: CompareResult['runs']['base']): Side | null {
  const f = run.last.founders.find((x) => x.id === id);
  if (!f) return null;
  const c = run.last.companies.find((x) => x.key === f.companyKey)!, was = run.first.companies.find((x) => x.key === f.companyKey), again = run.first.founders.find((x) => x.id === id)?.resets !== f.resets;
  return { companyCash: c.cash, personalCash: f.personalCash, netWorth: f.netWorth, profit: c.netIncome - (again ? 0 : was?.netIncome ?? 0), grade: c.grade ?? 'none' };
}
const GONE: Side = { companyCash: 0, personalCash: 0, netWorth: 0, profit: 0, grade: 'gone' };

export function whoGains(s: GameState, opts: CompareOptions, all = false): WhoReport {
  const result = compareFix(s, opts), { base, changed } = result.runs, after = new Map(changed.first.founders.map((f) => [f.id, f]));
  const players = base.first.founders.map((f): PlayerRow => {
    const a = sideOf(f.id, base) ?? GONE, b = sideOf(f.id, changed) ?? GONE;
    return { companyId: f.companyKey, founderId: f.id, name: nameOfId(base.world, f.companyKey), netWorth: f.netWorth, atOnce: (after.get(f.id)?.netWorth ?? 0) - f.netWorth, base: a, changed: b, delta: b.netWorth - a.netWorth };
  }).sort((x, y) => x.delta - y.delta || (x.companyId < y.companyId ? -1 : 1));
  const then = new Map(changed.last.products.map((p) => [p.id, p.price]));
  const prices = base.last.products.filter((p) => then.has(p.id)).map((p) => ({ id: p.id, base: p.price, changed: then.get(p.id)! })).sort((x, y) => Math.abs(Math.log(y.changed / y.base)) - Math.abs(Math.log(x.changed / x.base)));
  const realm = { base: realmSide(base.world, base.last), changed: realmSide(changed.world, changed.last) };
  const out: Omit<WhoReport, 'text'> = { weeks: opts.ticks, players, prices, realm, result };
  return { ...out, text: textOf(out, s, all) };
}

const SOME = 10;
function textOf({ weeks, players, prices, realm: { base, changed }, result }: Omit<WhoReport, 'text'>, s: GameState, all: boolean): string {
  const out = [`Who gains and who loses, ${weeks} ${weeks === 1 ? 'week' : 'weeks'} on, "without the change > with it". Nobody decides anything in either run: every company keeps its standing settings.`];
  const up = players.filter((p) => p.delta >= 100).length, down = players.filter((p) => p.delta <= -100).length; // a dollar or more
  out.push(`${players.length} ${players.length === 1 ? 'player' : 'players'}: ${up} richer, ${down} poorer, ${players.length - up - down} the same. Net worth of all: ${money(sum(players.map((p) => p.netWorth)))} now, ${signed(sum(players.map((p) => p.atOnce)))} at once, ${signed(sum(players.map((p) => p.delta)))} after ${weeks} weeks.`);
  const bySize = [...players].sort((a, b) => a.netWorth - b.netWorth), third = Math.ceil(bySize.length / 3);
  if (bySize.length >= 6) out.push(...(['Poorest', 'Middle', 'Richest'] as const).map((name, i) => {
    const part = bySize.slice(i * third, (i + 1) * third), had = sum(part.map((p) => p.base.netWorth));
    return `  ${name} third: ${signed(sum(part.map((p) => p.delta)) / Math.max(1, part.length))} each (${percent(had, had + sum(part.map((p) => p.delta)))}), middle ${signed(median(part.map((p) => p.delta)))}`;
  }));
  const shown = all || players.length <= 2 * SOME ? players : [...players.slice(0, SOME), ...players.slice(-SOME)];
  for (const p of shown) {
    const pair = (a: number, b: number): string => `${money(a)} > ${money(b)}`;
    out.push(`  ${plain(p.name)} (${p.companyId}, founder ${p.founderId}): net worth ${pair(p.base.netWorth, p.changed.netWorth)} (${signed(p.delta)}, at once ${signed(p.atOnce)}); company cash ${pair(p.base.companyCash, p.changed.companyCash)}; personal cash ${pair(p.base.personalCash, p.changed.personalCash)}; profit ${pair(p.base.profit, p.changed.profit)}; rating ${p.base.grade} > ${p.changed.grade}`);
  }
  if (shown.length < players.length) out.push(`  (${players.length - shown.length} players between them: --all shows everybody)`);
  const moved = prices.filter((p) => Math.abs(p.changed / p.base - 1) >= 0.01), list = all ? prices : moved.slice(0, SOME);
  out.push(`Prices: middle ${percent(1, 1 + median(prices.map((p) => p.changed / p.base - 1)))}, ${moved.length} of ${prices.length} products move by 1% or more.`);
  for (const p of list) out.push(`  ${RECIPES[p.id as ProductId].name}: $${(p.base / 100).toFixed(2)} > $${(p.changed / 100).toFixed(2)} (${percent(p.base, p.changed)})`);
  out.push('Weekly wages, general / skilled / degreed:');
  base.wages.forEach((w, i) => out.push(`  ${s.cities![i].name}: ${w.map((n, k) => `$${(n / 100).toFixed(0)} > $${(changed.wages[i][k] / 100).toFixed(0)} (${percent(n, changed.wages[i][k])})`).join(' / ')}`));
  out.push(`People: ${base.people.toLocaleString('en-US')} > ${changed.people.toLocaleString('en-US')} (${percent(base.people, changed.people)}). Out of work: ${(100 * base.jobless).toFixed(1)}% > ${(100 * changed.jobless).toFixed(1)}%.`);
  out.push(`Computer-run companies: ${base.companies} > ${changed.companies}, assets ${money(base.capacityBook)} > ${money(changed.capacityBook)} (${percent(base.capacityBook, changed.capacityBook)}).`);
  const missed = result.text.split('\n').find((l) => l.startsWith('Not felt in this test'));
  if (missed) out.push(missed);
  return out.join('\n');
}
