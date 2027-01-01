/** The pieces the live screens are put together from. They draw the same as those in the sandbox's `src/app/kit.tsx`, which loads the engine. */
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { bare, pct } from './format.ts';
import type { Role, Statement } from './types.ts';

/** What this device remembers. */
export interface Prefs { /** Whole dollars instead of $396.6k. */ exact: boolean; notes: boolean; /** The test account used last, and whether it is signed in. */ devAccount: string; devIn: boolean }
export const PREFS_KEY = 'capital-companies-live-ui-v1';
const DEFAULTS: Prefs = { exact: false, notes: true, devAccount: '', devIn: false };
export function loadPrefs(): Prefs {
  try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>) }; } catch { return DEFAULTS; }
}
export function savePrefs(p: Prefs): void { try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* storage may be unavailable */ } }

// --- small pieces ---------------------------------------------------------------------------
const ROLE_COLOR: Record<Role, string> = { CFO: 'var(--cfo)', CPO: 'var(--cpo)', COO: 'var(--coo)', CMO: 'var(--cmo)' };
export function Badge({ role }: { role: Role }) {
  return (
    <span className="badge" style={{ color: ROLE_COLOR[role] ?? 'var(--coo)' }}>
      <svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 11a4 4 0 100-8 4 4 0 000 8z M4 21c0-4 4-6 8-6s8 2 8 6" /></svg>{role}
    </span>
  );
}
const Icon = ({ d, size = 14 }: { d: string; size?: number }) => <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}><path d={d} /></svg>;
export function GearIcon() {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 15.2a3.2 3.2 0 100-6.4 3.2 3.2 0 000 6.4z M19.4 15a1.6 1.6 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.6 1.6 0 00-2.7 1.1V21a2 2 0 11-4 0v-.1a1.6 1.6 0 00-2.8-1.1l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.6 1.6 0 00-1.1-2.7H3a2 2 0 110-4h.1a1.6 1.6 0 001.1-2.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.6 1.6 0 002.7-1.1V3a2 2 0 114 0v.1a1.6 1.6 0 002.8 1.1l.1-.1a2 2 0 112.8 2.8l-.1.1a1.6 1.6 0 001.1 2.7h.1a2 2 0 110 4h-.1a1.6 1.6 0 00-1.5 1.1z" /></svg>;
}
function CloseButton({ onClose }: { onClose: () => void }) { return <button className="icon-btn" aria-label="Close" onClick={onClose}><Icon d="M6 6l12 12M18 6L6 18" size={18} /></button>; }
/** An executive's read of a section: hidden until asked for, and placed under the numbers. */
export function ExecRead({ role, text }: { role: Role; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <button className={'read' + (open ? ' open' : '')} aria-expanded={open} onClick={() => setOpen(!open)}>
      <Badge role={role} /><span style={{ flex: 1 }}>{open ? text : `${role}'S READ · HIDDEN`}</span>{!open && <span className="amber">SHOW</span>}<Icon d={open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
    </button>
  );
}
/** One figure of a strip. A long value is set smaller so that it stays whole. */
export function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return <div className="kpi"><span className="lbl">{label}</span><b style={value.length > 9 ? { fontSize: value.length > 11 ? 10.5 : 12, lineHeight: '20px' } : undefined}>{value}</b><i className={tone}>{sub ?? '\u00a0'}</i></div>;
}
export function Sec({ title, right }: { title: string; right?: ReactNode }) { return <div className="sec"><h2>{title}</h2>{typeof right === 'string' ? <span>{right}</span> : right}</div>; }
export function Setting({ label, note, children }: { label: ReactNode; note?: ReactNode; children?: ReactNode }) { return <div className="set"><span><b>{label}</b>{note !== undefined && <small>{note}</small>}</span>{children}</div>; }
export function Choice<T extends string>({ label, value, set, options }: { label: string; value: T; set: (v: T) => void; options: [T, string][] }) {
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map(([v, text]) => <button key={v} role="radio" aria-checked={v === value} className={v === value ? 'on' : ''} onClick={() => set(v)}>{text}</button>)}</div>;
}

// --- statements -----------------------------------------------------------------------------
/** One line of a statement. Costs are given as negative numbers, and `costUp` marks a line that gets worse as it grows. */
export interface Line { label: string; get: (st: Statement) => number; bold?: boolean; costUp?: boolean; hideZero?: boolean }
/** A closed period next to the one before it, or the books to date while no period has closed. */
export interface Compared { cur: Statement; cmp: Statement | null; curLabel: string; cmpLabel: string; closed: boolean }
/** The change from `b` to `a`, or null when there is nothing to measure it by. */
export const change = (a: number, b: number): number | null => (b === 0 ? null : a / b - 1);
export function StatementTable({ lines, c }: { lines: Line[]; c: Compared }) {
  return (
    <div className="tw"><table className="t">
      <thead><tr><th scope="col" style={{ width: '40%' }}>Line</th><th scope="col">{c.closed ? 'Current' : 'To date'}</th>{c.cmp && <><th scope="col">{c.cmpLabel}</th><th scope="col">Δ</th></>}</tr></thead>
      <tbody>{lines.map(({ label, get, bold, costUp, hideZero }) => {
        const a = get(c.cur), b = c.cmp ? get(c.cmp) : 0, d = c.cmp ? change(a, b) : null;
        if (hideZero && a === 0 && b === 0) return null;
        const tone = d === null || Math.abs(d) < 0.0005 ? '' : (costUp ? Math.abs(a) > Math.abs(b) : a < b) ? 'bad' : 'good';
        return <tr key={label} className={bold ? 'b' : ''}><th scope="row">{label}</th><td>{bare(a)}</td>{c.cmp && <><td>{bare(b)}</td><td className={tone}>{d === null ? '' : pct(d, 1, true)}</td></>}</tr>;
      })}</tbody>
    </table></div>
  );
}

// --- panels and windows ---------------------------------------------------------------------
/** A detail docked above the navigation, under a screen that stays in use. */
export function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <aside className="panel dock" aria-label={title}><div className="dh"><h2>{title}</h2><CloseButton onClose={onClose} /></div>{children}</aside>;
}
/** The bottom window over the dimmed screen. With `confirm`, its two buttons are always in reach. */
export function Window({ title, cue, onClose, confirm, children }: { title: string; cue?: ReactNode; onClose: () => void; children: ReactNode; confirm?: { label: string; run: () => void; /** Shown, and the button is off. */ refusal: string | null; danger?: boolean } }) {
  const box = useRef<HTMLDivElement>(null), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    box.current?.focus(); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('keydown', esc); before?.focus?.(); };
  }, []);
  return (
    <div className="sheet" onClick={onClose}><div className="win" role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1} style={{ outline: 'none' }} onClick={(e) => e.stopPropagation()}>
      <div className="wh"><h2>{title}</h2>{cue !== undefined && <span>{cue}</span>}<CloseButton onClose={onClose} /></div>
      <div className="wb">{children}</div>
      {confirm && <div className="wf">
        {confirm.refusal && <p className="amber" role="alert">{confirm.refusal}</p>}
        <div><button className="btn" onClick={onClose}>CANCEL</button><button className={'btn ' + (confirm.danger ? 'stop' : 'go')} disabled={!!confirm.refusal} onClick={confirm.run}>{confirm.label}</button></div>
      </div>}
    </div></div>
  );
}

// --- added for the statements and the company page --------------------------------------------
/** More of what this device remembers: the sub-tab of FIN, the period of its statements and what they are compared with, and how figures are shown. */
export interface Prefs { fin?: string; report?: 'month' | 'quarter' | 'year'; versus?: 'prior' | 't12m' | 'yoy'; partsBy?: 'building' | 'product'; /** A company's figures in total or per share: the player's last choice. */ figures?: 'total' | 'share' }
