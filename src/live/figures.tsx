/**
 * What the figure screens share: number formats, the four-cell strip and tables whose rows open something. They draw the same as those in the
 * sandbox's `src/app/kit.tsx`, which loads the engine. A figure the server could not work out comes as null and reads "n/a".
 */
import { useEffect, useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { count, one, pct, price } from './format.ts';
import type { PlayerView } from './types.ts';

// --- numbers --------------------------------------------------------------------------------
/** Whole dollars, whatever the player chose for the rest: $396,600. */
export const usd = (c: number): string => { const r = Math.round(c / 100) || 0; return (r < 0 ? '−$' : '$') + Math.abs(r).toLocaleString('en-US'); };
/** The price of a unit, whole from $1,000 up. */
export const unitPrice = (c: number | null): string => (c !== null && Math.abs(c) >= 1000_00 ? usd(c) : price(c));
/** A part of a whole, however small. */
export const partText = (x: number | null): string => (x !== null && x > 0 && x < 0.0005 ? '<0.1%' : pct(x));
export const many = (n: number, word: string): string => `${count(n)} ${word}${n === 1 ? '' : 's'}`;
/** An amount of goods, which comes in thousandths: one decimal at most, none from 100 up. */
export const goods = (milli: number | null): string => (milli === null ? 'n/a' : Math.abs(milli) < 100_000 ? one(milli / 1000).replace(/\.0$/, '') : count(milli / 1000));
/** Shares for a base screen: one decimal at most, none from a million up, and short from ten million up. */
export const fewShares = (n: number): string => { const x = n / 1000; return x > 0 && x < 0.1 ? '<0.1' : x < 9_999_950 ? x.toLocaleString('en-US', { maximumFractionDigits: x < 999_950 ? 1 : 0 }) : x < 9.9995e8 ? one(x / 1e6) + 'M' : one(x / 1e9) + 'B'; };
export const sum = (list: readonly (number | null)[]): number => list.reduce<number>((a, x) => a + (x ?? 0), 0);

// --- the calendar ---------------------------------------------------------------------------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A month has four weeks and a year twelve months. */
export const MONTH = 4, YEAR_MONTHS = 12;
/** The month that a week is in. A close carries the number of the last week of its month. */
export function monthOf(tick: number): { month: number; year: number } { const m = Math.floor(Math.max(0, tick - 1) / MONTH); return { month: (m % YEAR_MONTHS) + 1, year: Math.floor(m / YEAR_MONTHS) + 1 }; }
/** Jan Y1. */
export const monthYear = (tick: number): string => { const d = monthOf(tick); return `${MONTHS[d.month - 1]} Y${d.year}`; };
/** The last month end that has closed; 0 before the first. The view's date is that of the coming week. */
export const lastClose = (v: PlayerView): number => v.tick - (v.date.week - 1);

// --- pieces ---------------------------------------------------------------------------------
export function Chev({ dir = 'r' }: { dir?: 'r' | 'l' }) {
  return <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}><path d={dir === 'r' ? 'M9 6l6 6-6 6' : 'M15 6l-6 6 6 6'} /></svg>;
}
export type Cell4 = [label: string, value: string, sub?: string, tone?: string, valueTone?: string];
/** Four figures side by side. A long value is set smaller so that it stays whole. */
export function Strip({ cells }: { cells: Cell4[] }) {
  return <div className="kpis strip">{cells.map(([label, value, sub, tone, valueTone]) => (
    <div className="kpi" key={label}><span className="lbl">{label}</span><b className={valueTone} style={value.length > 9 ? { fontSize: value.length > 11 ? 10.5 : value.length > 10 ? 11.5 : 12.5, lineHeight: '20px' } : undefined}>{value}</b><i className={tone}>{sub ?? '\u00a0'}</i></div>
  ))}</div>;
}
export function Title({ text, right }: { text: string; right?: ReactNode }) { return <div className="sec tight"><h2>{text}</h2>{right !== undefined && <span>{right}</span>}</div>; }
/** Column headings with their widths in percent. Without any heading there is no head row. */
export function Table({ cols, low, children }: { cols: [string, number][]; low?: boolean; children: ReactNode }) {
  return (
    <div className="tw fx"><table className={'t fx' + (low ? ' low' : '')}>
      <colgroup>{cols.map(([, w], n) => <col key={n} style={{ width: `${w}%` }} />)}</colgroup>
      {cols.some(([name]) => name) && <thead><tr>{cols.map(([name], n) => <th key={n} scope="col">{name}</th>)}</tr></thead>}
      <tbody>{children}</tbody>
    </table></div>
  );
}
export interface Cell { text: ReactNode; sub?: ReactNode; tone?: string; subTone?: string }
const cellOf = (c: Cell | string): Cell => (typeof c === 'string' ? { text: c } : c);
/** A row: its name in the first column, figures in the others. With `tap` it can be chosen; `sel` marks the chosen one. */
export function Row({ head, cells, tap, sel, bold }: { head: Cell | string; cells: (Cell | string)[]; tap?: () => void; sel?: boolean; bold?: boolean }) {
  const h = cellOf(head), sub = (c: Cell) => c.sub !== undefined && c.sub !== '' && <small className={c.subTone}>{c.sub}</small>;
  const keys = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tap!(); } };
  return (
    <tr className={[tap && 'tap', sel && 'sel', bold && 'b'].filter(Boolean).join(' ')} {...(tap ? { tabIndex: 0, onClick: tap, onKeyDown: keys, 'aria-selected': !!sel } : {})}>
      <th scope="row" className={h.tone}>{h.text}{sub(h)}</th>
      {cells.map((x, n) => { const c = cellOf(x); return <td key={n} className={c.tone}>{c.text}{sub(c)}</td>; })}
    </tr>
  );
}
/** A body that scrolls, and what is docked under it. The chosen row is kept in view above the panel. */
export function Screen({ children, dock, chosen }: { children: ReactNode; dock?: ReactNode; chosen?: string | number | null }) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { if (chosen !== null && chosen !== undefined) body.current?.querySelector('tr.sel')?.scrollIntoView({ block: 'nearest' }); }, [chosen]);
  return <><div className="body" ref={body}>{children}</div>{dock}</>;
}
export function SubNav<T extends string>({ label, tabs, value, set, off = [] }: { label: string; tabs: readonly T[]; value: T; set: (t: T) => void; /** Shown, and not to be opened yet. */ off?: readonly T[] }) {
  return <div className="subnav" role="tablist" aria-label={label}>{tabs.map((t) => <button key={t} role="tab" aria-selected={value === t} disabled={off.includes(t)} className={value === t ? 'on' : ''} onClick={() => set(t)}>{t}</button>)}</div>;
}
/** One line of a panel: what it is, and its figure. */
export function Kv({ label, tone, children }: { label: ReactNode; tone?: string; children: ReactNode }) { return <div className="kv"><span>{label}</span><span className={tone}>{children}</span></div>; }
