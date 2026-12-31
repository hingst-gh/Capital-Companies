/**
 * What the figure screens share: number formats, the four-cell strip, tables whose rows open a docked panel, and the bottom
 * window that lists every consequence of an order. Money on these screens goes through `money`, which follows the player's
 * choice of compact or exact numbers.
 */
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { SHARE } from '../data/finance.ts';
import { sharesText } from '../engine/index.ts';
import type { ExecRole } from '../engine/index.ts';

export type Act = (r: string | null) => void;
/** The settings these screens read and write. */
export interface KitPrefs { notes: boolean; fin: string; ops: string; me?: string; /** Whole dollars instead of $396.6k. */ exact?: boolean; /** Game date of the last saved copy. */ copySaved?: string; /** A company's figures in total or per share: the player's last choice. */ figures?: 'total' | 'share' }
export type SetUi = (p: Partial<KitPrefs>) => void;

// --- numbers ------------------------------------------------------------------------------------------------
let exact = false;
/** Called by the app as it draws, before any screen does. */
export function setExact(on: boolean): void { exact = on; }
const sign = (c: number, plus: boolean): string => (c < 0 ? '−' : plus && c > 0 ? '+' : '');
const fixed = (x: number, d: number): string => x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
/** Whole dollars: $396,600. */
export const usd = (c: number, plus = false): string => { const r = Math.round(c / 100) || 0; return sign(r, plus) + '$' + Math.abs(r).toLocaleString('en-US'); };
/** Base-screen money: $310, $396.6k, $2,836.8k, $12.3M, or whole dollars when the player asked for exact numbers and they fit. */
export function money(c: number, plus = false): string {
  const d = Math.abs(c) / 100;
  if (d < 999.5 || (exact && d < 1e8)) return usd(c, plus);
  return sign(c, plus) + '$' + (d < 9_999_950 ? fixed(d / 1e3, 1) + 'k' : d < 9.9995e8 ? fixed(d / 1e6, 1) + 'M' : fixed(d / 1e9, 1) + 'B');
}
/** The same without decimals, for the small line of a strip cell. */
export const short = (c: number): string => { const d = Math.abs(c) / 100; return d < 99_950 ? money(c) : sign(c, false) + '$' + (d < 9_999_500 ? fixed(d / 1e3, 0) + 'k' : d < 9.9995e8 ? fixed(d / 1e6, 1) + 'M' : fixed(d / 1e9, 1) + 'B'); };
/** A price: $24.60. */
export const price = (c: number): string => (c < 0 ? '−$' : '$') + fixed(Math.abs(c) / 100, 2);
export function pct(x: number | null, d = 1, plus = false): string {
  if (x === null || !Number.isFinite(x)) return 'n/a';
  const r = Number((x * 100).toFixed(d)) || 0;
  return sign(r, plus) + fixed(Math.abs(r), d) + '%';
}
/** A part of a company, however small. */
export const partText = (x: number): string => (x > 0 && x < 0.0005 ? '<0.1%' : pct(x));
/** A yearly rate as it is written in a contract: 6.3% or 6.27%. */
export const rate = (x: number): string => (Math.round(x * 1e4) % 10 === 0 ? pct(x) : pct(x, 2));
export const count = (n: number): string => Math.round(n).toLocaleString('en-US');
export const one = (n: number): string => fixed(n, 1);
export const many = (n: number, word: string): string => `${count(n)} ${word}${n === 1 ? '' : 's'}`;
/** Share counts come from the engine in thousandths: whole shares, with up to three decimals. */
export const shares = sharesText;
/** The same for a table on a base screen: one decimal at most, none from a million up, and short from ten million up. */
export const fewShares = (n: number): string => { const x = n / SHARE; return x > 0 && x < 0.1 ? '<0.1' : x < 9_999_950 ? x.toLocaleString('en-US', { maximumFractionDigits: x < 999_950 ? 1 : 0 }) : x < 9.9995e8 ? fixed(x / 1e6, 1) + 'M' : fixed(x / 1e9, 1) + 'B'; };
export const manyShares = (n: number): string => `${shares(n)} share${n === SHARE ? '' : 's'}`;
export const timeLeft = (weeks: number): string => (weeks >= 48 ? `${one(weeks / 48)} yr` : `${weeks} wk`);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthYear = (d: { month: number; year: number }): string => `${MONTHS[d.month - 1]} Y${d.year}`;
export const gradeTone = (name: string): string => (['AAA', 'AA', 'A'].includes(name) ? 'good' : name === 'BBB' ? '' : name === 'BB' ? 'amber' : 'bad');
/** A company's name without what it says about its legal form, for use inside a sentence. */
export const briefName = (name: string): string => name.replace(/[ ,]+(LLC|Inc|Ltd|Corp|PLC)\.?$/i, '') || name;
/** The step a stepper takes when it can go up to `most`: 1,000 for 40,000. */
export const niceStep = (most: number): number => Math.max(1, 10 ** (Math.floor(Math.log10(Math.max(1, most))) - 1));
/** The engine's refusal as a sentence. */
const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : text + '.');

// --- small pieces ----------------------------------------------------------------------------------------------
const ROLE_COLOR: Record<ExecRole, string> = { CFO: 'var(--cfo)', CPO: 'var(--cpo)', COO: 'var(--coo)', CMO: 'var(--cmo)' };
export function Badge({ role }: { role: ExecRole }) {
  return (
    <span className="badge" style={{ color: ROLE_COLOR[role] ?? 'var(--coo)' }}>
      <svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 11a4 4 0 100-8 4 4 0 000 8z M4 21c0-4 4-6 8-6s8 2 8 6" /></svg>{role}
    </span>
  );
}
const Icon = ({ d, size = 14 }: { d: string; size?: number }) => <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}><path d={d} /></svg>;
export function Chev({ dir = 'r' }: { dir?: 'r' | 'd' | 'u' | 'l' }) {
  return <Icon d={{ r: 'M9 6l6 6-6 6', d: 'M6 9l6 6 6-6', u: 'M6 15l6-6 6 6', l: 'M15 6l-6 6 6 6' }[dir]} />;
}
/** An executive's read of a section: hidden until asked for, and placed under the numbers. */
export function ExecRead({ role, text, ask }: { role: ExecRole; text: string; /** A question shown while hidden, in place of "CFO'S READ · HIDDEN". */ ask?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <button className={'read' + (ask ? ' bare' : '') + (open ? ' open' : '')} aria-expanded={open} onClick={() => setOpen(!open)}>
      <Badge role={role} />
      <span style={{ flex: 1 }}>{open ? text : ask ?? `${role}'S READ · HIDDEN`}</span>
      {!open && !ask && <span className="amber">SHOW</span>}<Chev dir={open ? 'u' : 'd'} />
    </button>
  );
}
function CloseButton({ onClose }: { onClose: () => void }) { return <button className="icon-btn" aria-label="Close" onClick={onClose}><Icon d="M6 6l12 12M18 6L6 18" size={18} /></button>; }

export type Cell4 = [label: string, value: string, sub?: string, tone?: string, valueTone?: string];
/** Four figures side by side. A long value is set smaller so that it stays whole. */
export function Strip({ cells }: { cells: Cell4[] }) {
  return <div className="kpis strip">{cells.map(([label, value, sub, tone, valueTone]) => (
    <div className="kpi" key={label}><span className="lbl">{label}</span><b className={valueTone} style={value.length > 9 ? { fontSize: value.length > 11 ? 10.5 : value.length > 10 ? 11.5 : 12.5, lineHeight: '20px' } : undefined}>{value}</b><i className={tone}>{sub ?? '\u00a0'}</i></div>
  ))}</div>;
}
export function Sec({ title, right }: { title: string; right?: ReactNode }) { return <div className="sec tight"><h2>{title}</h2>{right !== undefined && <span>{right}</span>}</div>; }

export function Choice<T extends string | number>({ label, value, set, options }: { label: string; value: T; set: (v: T) => void; options: [T, string, boolean?][] }) {
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map(([v, text, off]) => <button key={v} role="radio" aria-checked={v === value} className={v === value ? 'on' : ''} disabled={off} onClick={() => set(v)}>{text}</button>)}</div>;
}

// --- tables ------------------------------------------------------------------------------------------------------------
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

/** A figure strip, a body that scrolls, and what is docked under it. The chosen row is kept in view above the panel. */
export function Screen({ strip, children, dock, chosen }: { strip: ReactNode; children: ReactNode; dock?: ReactNode; chosen?: string | null }) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { if (chosen) body.current?.querySelector('tr.sel')?.scrollIntoView({ block: 'nearest' }); }, [chosen]);
  return <>{strip}<div className="body" ref={body}>{children}</div>{dock}</>;
}
/** The detail of the chosen row, docked above the sub-tabs. */
export function Panel({ title, cue, onClose, foot, children }: { title: string; cue?: ReactNode; onClose: () => void; foot?: ReactNode; children?: ReactNode }) {
  return (
    <aside className="panel dock" aria-label={title}>
      <div className="dh"><h2>{title}</h2>{cue !== undefined && <span>{cue}</span>}<CloseButton onClose={onClose} /></div>
      {children}
      {foot && <div className="df">{foot}</div>}
    </aside>
  );
}

// --- inside panels and windows --------------------------------------------------------------------------------------------
/** One consequence: what it is, and its figure. */
export function Ln({ label, kind, tone, children }: { label: ReactNode; /** `b` a total, `s` part of the line above. */ kind?: 'b' | 's'; tone?: string; children: ReactNode }) {
  return <div className={'ln' + (kind ? ' ' + kind : '')}><span>{label}</span><span className={tone}>{children}</span></div>;
}
/** Before and after, the new figure coloured. */
export function To({ from, to, tone }: { from: string; to: string; tone?: string }) { return from === to ? <>{to}</> : <>{from} → <span className={tone}>{to}</span></>; }
export function Note({ bad, head, children }: { bad?: boolean; head: string; children: ReactNode }) { return <div role="alert" className={'note' + (bad ? ' bad' : '')}><b>{head}</b> {children}</div>; }
export function Setting({ label, note, children }: { label: ReactNode; note?: ReactNode; children: ReactNode }) { return <div className="set"><span><b>{label}</b>{note !== undefined && <small>{note}</small>}</span>{children}</div>; }
interface StepperProps { label: string; note?: ReactNode; value: number; set: (n: number) => void; step: number; min?: number; max?: number; /** How the value reads. */ show?: (n: number) => string; /** Off for values that only move in steps. */ typed?: boolean; width?: number; /** Adds a button that jumps to the largest value. */ most?: number; /** What one of the typed number is in `value`: `SHARE` for shares, which may then be typed with three decimals. */ unit?: number }
/** A number with a button on either side. The number itself can be typed over. */
export function Stepper({ label, note, value, set, step, min = 0, max = Number.MAX_SAFE_INTEGER, show = count, typed = true, width = 84, most, unit = 1 }: StepperProps) {
  const [draft, setDraft] = useState<string | null>(null), clamp = (n: number) => Math.max(min, Math.min(Math.max(min, max), n));
  const size: CSSProperties = { width }, text = show(value);
  return (
    <Setting label={label} note={note}>
      {most !== undefined && <button className="btn most" disabled={most <= 0 || value === most} aria-label={`${label}: the most possible`} onClick={() => set(most)}>MOST</button>}
      <button className="step" aria-label={`Lower: ${label}`} disabled={value <= min} onClick={() => set(clamp((Math.ceil(value / step) - 1) * step))}>−</button>
      {typed ? <input className="val" style={{ ...size, fontSize: text.length > 9 ? 12 : undefined }} inputMode={unit > 1 ? 'decimal' : 'numeric'} aria-label={label} value={draft ?? text} onFocus={(e) => e.target.select()} onBlur={() => setDraft(null)}
        onChange={(e) => { const raw = unit > 1 ? /^\d{0,12}(\.\d{0,3})?/.exec(e.target.value.replace(/[^0-9.]/g, ''))![0] : e.target.value.replace(/[^0-9]/g, '').slice(0, 13); setDraft(raw); set(Math.round((Number(raw) || 0) * unit)); }} />
        : <span className="val" style={{ ...size, lineHeight: '44px' }}>{text}</span>}
      <button className="step" aria-label={`Raise: ${label}`} disabled={value >= max} onClick={() => set(clamp((Math.floor(value / step + 1e-9) + 1) * step))}>+</button>
    </Setting>
  );
}

/** A stepper for a number of shares, counted in thousandths. */
export const ShareStepper = (p: Omit<StepperProps, 'unit' | 'show' | 'typed'>) => <Stepper {...p} unit={SHARE} show={shares} />;

/** The bottom window over the dimmed screen: every consequence of an order, with its two buttons always in reach. */
export function Window({ title, cue, strip, onClose, confirm, children }: {
  title: string; cue?: ReactNode; strip?: ReactNode; onClose: () => void; children: ReactNode;
  confirm?: { label: string; run: () => void; /** The engine's refusal: shown, and the button is off. */ refusal: string | null; danger?: boolean };
}) {
  const box = useRef<HTMLDivElement>(null), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    box.current?.focus(); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('keydown', esc); before?.focus?.(); };
  }, []);
  return (
    <div className="sheet" onClick={onClose}><div className="win" role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1} style={{ outline: 'none' }} onClick={(e) => e.stopPropagation()}>
      <div className="wh"><h2>{title}</h2>{cue !== undefined && <span>{cue}</span>}<CloseButton onClose={onClose} /></div>
      {strip}
      <div className="wb">{children}</div>
      {confirm && <div className="wf">
        {confirm.refusal && <p className="amber" role="alert">{sentence(confirm.refusal)}</p>}
        <div><button className="btn" onClick={onClose}>CANCEL</button><button className={'btn ' + (confirm.danger ? 'stop' : 'go')} disabled={!!confirm.refusal} onClick={confirm.run}>{confirm.label}</button></div>
      </div>}
    </div></div>
  );
}
