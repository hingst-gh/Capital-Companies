/**
 * Stock targets as both apps draw them: the table of everything held to a target, and what stands under the two numbers of one of them. Like
 * `src/help` this folder may import React and nothing else: the sandbox hands in what the engine says, the live app what the server sends.
 * Quantities are thousandths of a unit, money is cents.
 */
import { Fragment } from 'react';
import type { ReactNode } from 'react';

export interface Target { min: number; max: number }
export interface Week { week: number; stock: number; forecast: number; missed: number; missedValue: number; tied: number; cover: number | null }
export interface Row { user: string; good: string; kind: 'shelf' | 'supply'; most: number; onHand: number; target: Target; suggestion: Target; history: { units: number; ranOut: boolean }[]; forecast: (number | null)[]; risk: Week[] }

// --- numbers and words ----------------------------------------------------------------------
/** A quantity for a table: 0.27, 5.2, 1,250. Less than that is as good as nothing. */
export const units = (n: number): string => (n / 1000).toLocaleString('en-US', { maximumFractionDigits: n < 1000 ? 2 : n < 100_000 ? 1 : 0 });
/** All three decimals, for a number the player types or confirms. */
export const exactly = (n: number): string => (n / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 });
/** One number when the stock is topped up every week, else the one to buy at and the one to buy up to. */
export const targetText = (t: Target, show = units): string => (t.min === t.max || show(t.min) === show(t.max) ? show(t.max) : `${show(t.min)}–${show(t.max)}`);
/** `risk` of the coming week is 1. */
export const weekName = (n: number): string => (n === 1 ? 'next week' : `in ${n} weeks`);
const capital = (x: string): string => x[0].toUpperCase() + x.slice(1);
/** What one tap adds: a round number, about a tenth of the suggestion or less. */
export const stepFor = (r: Row): number => 10 ** Math.max(1, Math.floor(Math.log10(Math.max(10, r.suggestion.max, r.forecast[0] ?? 0) * 1.0001)) - 1);

export type State = 'out' | 'low' | 'high' | 'fine';
/** How a good stands beside the forecast. Far above: the target, or what is on hand, is more than the forecast of all the weeks shown, and than the suggestion. */
export function stateOf(r: Row, t: Target = r.target): State {
  const ahead = r.forecast.map((n) => n ?? 0);
  return r.history.at(-1)?.ranOut ? 'out' : t.max < ahead[0] ? 'low' : Math.max(t.max, r.onHand) > Math.max(r.suggestion.max, ahead.reduce((a, n) => a + n, 0)) ? 'high' : 'fine';
}
const STATES: Record<State, [text: string, tone: string]> = { out: ['ran out last week', 'bad'], low: ['below forecast', 'amber'], high: ['far above forecast', 'amber'], fine: ['fine', 'muted'] };

// --- the table ------------------------------------------------------------------------------
export interface Names { user: (id: string) => string; good: (id: string) => string }
interface TableProps { rows: readonly Row[]; names: Names; /** The target as it will be. Another one than in `target` still waits for the week. */ to?: (r: Row) => Target; /** What else has to be said of a good on the shelves, such as that it is on clearance. */ mark?: (r: Row) => string | null; /** The week begins by setting every target to its suggestion. */ auto: boolean; open: (r: Row) => void; /** The rows are all of one building type, which the page names already. */ alone?: boolean }
/** Every good and supply held to a target, by building type: what is on the shelves first, then what the building uses up. */
export function TargetTable({ rows, names, to = (r) => r.target, mark, auto, open, alone }: TableProps) {
  const groups = new Map<string, Row[]>();
  for (const r of rows) { const key = `${r.user} ${r.kind}`; groups.set(key, [...(groups.get(key) ?? []), r]); }
  return (
    <div className="tw"><table className="t targets">
      <thead><tr><th scope="col">Good</th><th scope="col">On hand</th><th scope="col">{auto ? 'Auto target' : 'Target'}</th><th scope="col">Next wk</th></tr></thead>
      <tbody>{[...groups].map(([key, here]) => (
        <Fragment key={key}>
          <tr className="grp-row"><th scope="rowgroup" colSpan={4}>{!alone && `${names.user(here[0].user)} · `}{here[0].kind === 'shelf' ? 'on the shelves' : 'supplies'}</th></tr>
          {here.map((r) => {
            const then = auto ? r.suggestion : to(r), waits = !auto && (then.min !== r.target.min || then.max !== r.target.max), [text, tone] = STATES[stateOf(r, then)], go = () => open(r);
            return (
              <tr key={r.good} className="tap" tabIndex={0} aria-label={`Stock target for ${names.good(r.good)}`} onClick={go} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }}>
                <th scope="row">{names.good(r.good)}<span className={`tag ${tone}`}>{text}</span>{r.kind === 'shelf' && mark?.(r) && <span className="tag amber">{mark(r)}</span>}</th>
                <td>{units(r.onHand)}</td><td className={auto ? 'muted' : waits ? 'amber' : ''}>{targetText(then)}{waits && <small>now {targetText(r.target)}</small>}</td><td>{units(r.forecast[0] ?? 0)}</td>
              </tr>
            );
          })}
        </Fragment>
      ))}</tbody>
    </table></div>
  );
}

// --- one of them ----------------------------------------------------------------------------
/** The weeks that were and the forecast of those to come, as bars. A week that ran out is red and has a cross under it. */
export function SalesBars({ row: r }: { row: Row }) {
  const ahead = r.forecast.map((n) => n ?? 0), top = Math.max(1, ...r.history.map((h) => h.units), ...ahead), height = (n: number): { height: string } => ({ height: `${Math.max(2, (n / top) * 100)}%` }), out = r.history.filter((h) => h.ranOut).length, verb = r.kind === 'shelf' ? 'sold' : 'used';
  const said = r.history.length ? `${capital(verb)} in the last ${r.history.length} weeks, oldest first: ${r.history.map((h) => units(h.units) + (h.ranOut ? ' (ran out)' : '')).join(', ')}.` : 'No weeks of sales yet.';
  return (
    <div className="bars-box">
      <div className="bars" role="img" aria-label={`${said} Forecast: ${ahead.map(units).join(', ')}.`}>
        {r.history.map((h, n) => <span key={n} className={h.ranOut ? 'out' : ''}><i style={height(h.units)} /></span>)}
        {ahead.map((n, k) => <span key={`f${k}`} className="ahead"><i style={height(n)} /></span>)}
      </div>
      <p><span>{r.history.length ? `last ${r.history.length} wk · ${units(r.history.at(-1)!.units)} ${verb} last week` : 'nothing sold yet'}{out > 0 && <span className="bad"> · × ran out</span>}</span><span>next {ahead.length}</span></p>
    </div>
  );
}
/** Both risks of a target in plain words. */
export function riskWords(risk: readonly Week[], money: (cents: number) => string, verb: 'sales' | 'use' = 'sales'): { missed: string; missing: boolean; tied: string } {
  const all = risk.reduce((a, w) => a + w.missedValue, 0), worst = risk.reduce<Week | null>((a, w) => (w.missedValue > (a?.missedValue ?? 0) ? w : a), null), most = risk.reduce<Week | null>((a, w) => (w.tied > (a?.tied ?? 0) ? w : a), null);
  const short = risk.filter((w) => w.missedValue > 0).length;
  return {
    missing: worst !== null,
    missed: worst === null ? 'If the forecast comes true, no sales are missed.' : `May miss about ${money(worst.missedValue)} of sales ${weekName(worst.week)}${short > 1 ? `, and ${money(all)} over the ${risk.length} weeks` : ''}.`,
    tied: most === null ? 'No money sits in stock.' : `About ${money(most.tied)} sitting in stock ${weekName(most.week)}${most.cover === null ? `, with no ${verb} expected` : `: enough for ${weeksText(most.cover)} of ${verb}`}.`,
  };
}
const weeksText = (n: number): string => { const x = n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 1 : 0 }); return `${x} week${x === '1' ? '' : 's'}`; };
/** What a target leads to, week by week, if nobody changes it again and the forecast comes true. `dim`: it still answers the numbers before. */
export function RiskTable({ risk, money, verb, dim }: { risk: readonly Week[]; money: (cents: number) => string; /** What the goods do: sell, or get used. */ verb: 'sales' | 'use'; dim?: boolean }) {
  const say = riskWords(risk, money, verb);
  return (
    <div className={'risk' + (dim ? ' dim' : '')} aria-busy={dim || undefined}>
      <p className={say.missing ? 'amber' : 'sub'}>{say.missed}</p><p className="sub">{say.tied}</p>
      <div className="tw"><table className="t">
        <thead><tr><th scope="col">Week</th><th scope="col">Stock</th><th scope="col">{verb === 'use' ? 'Use' : 'Sales'}</th><th scope="col">Missed</th><th scope="col">Tied up</th><th scope="col">Cover</th></tr></thead>
        <tbody>{risk.map((w) => (
          <tr key={w.week}><th scope="row">{capital(weekName(w.week))}</th><td>{units(w.stock)}</td><td>{units(w.forecast)}</td><td className={w.missed > 0 ? 'amber' : 'muted'}>{w.missed > 0 ? <>{units(w.missed)}<small>{money(w.missedValue)}</small></> : '0'}</td><td>{money(w.tied)}</td><td>{w.cover === null ? '–' : `${w.cover.toLocaleString('en-US', { maximumFractionDigits: w.cover < 10 ? 1 : 0 })} wk`}</td></tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}
/** What the forecast leads to, and the button that fills it in. Nothing is ordered by it. */
export function Suggested({ row: r, value, use }: { row: Row; value: Target; use: (t: Target) => void }) {
  const same = value.min === r.suggestion.min && value.max === r.suggestion.max;
  return (
    <div className="suggested"><span>Suggestion <b>{targetText(r.suggestion, exactly)}</b><small>{same ? 'filled in above' : 'made from the forecast'}</small></span>
      <button type="button" className="btn" disabled={same} onClick={() => use({ ...r.suggestion })}>USE SUGGESTION</button></div>
  );
}
export const WORDS = {
  auto: 'Automatic stocking', does: 'your CPO sets every target to its suggestion each week · you can do the same by hand', closed: 'not open to this company · set the targets by hand',
  on: 'Targets are set automatically each week, so they cannot be changed by hand while this is on.',
  hint: 'When stock falls below the first number, it is bought up to the second. A target never follows sales by itself. Tap a line to change it and to see what it risks.',
  by: 'Set automatically. To choose the numbers yourself, switch automatic stocking off.',
  min: 'Buy when below', max: 'Buy up to', none: 'The first targets are set when the building opens.',
} as const;
export const mostText = (r: Row): string => `at most ${exactly(r.most)}`;
