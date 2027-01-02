/**
 * The controls of plain settings. Each takes a description from `SETTINGS` and shows the value in force, the one that waits and what the server says
 * of it; sending is the business of `setting.ts`. Without `Changing` around them they only show the value, as `Held` does.
 */
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { chosen, limitsOf, moved, stepOf, stepped } from './setting.ts';
import type { Look, Range, Setting, Settings, Value } from './setting.ts';
import type { PlayerView } from './types.ts';
import { Choice, Held } from './ui.tsx';
import { ProductPicker } from '../research/parts.tsx';
import type { OptionGroup } from '../research/parts.tsx';

/** What the screens under it change settings with. */
export const Changing = createContext<Settings | null>(null);
const never = (): (() => void) => () => {}, zero = (): number => 0;
function useSettings(): Settings | null { const s = useContext(Changing); useSyncExternalStore(s?.subscribe ?? never, s?.version ?? zero, s?.version ?? zero); return s; }

/** One line above a group of controls: why they are off, or that the week has closed already. Nothing while there is nothing to say. */
export function SettingsNote({ inset }: { inset?: boolean }) {
  const s = useSettings(), off = s?.blocked() ?? null, text = off ?? s?.lateNote() ?? null;
  return text && <p role="status" className={'set-note' + (off ? ' amber' : '')} style={inset ? { padding: '8px 0' } : undefined}>{text}</p>;
}

interface Base<T extends Value> { v: PlayerView; of: Setting<T>; name: ReactNode; /** The name in words, where `name` is not text or says too little by itself. */ label?: string; notes?: ReactNode[] }
/** What a control needs of its setting. `s` is null where nothing can be changed. */
function useSetting<T extends Value>(v: PlayerView, of: Setting<T>): { s: Settings | null; look: Look<T>; off: boolean } {
  const s = useSettings(), key = JSON.stringify([of.order, of.of, of.fields]), value = chosen(v, of);
  useEffect(() => (s ? () => s.leave(of) : undefined), [s, key]);
  return { s, off: !s || s.blocked() !== null, look: s ? s.look(of) : { now: value, value, state: 'still', from: '', before: null, capped: false, refusal: null, error: null, undo: false } };
}
/** The line under a setting: what is in force while something else waits, and what the server said. */
function Status<T extends Value>({ look: l, show, off, undo, label, clear }: { look: Look<T>; show: (x: T) => ReactNode; off: boolean; undo: () => void; label: string; /** Another link, beside "undo" so that a finger finds either. */ clear?: ReactNode }) {
  const back = l.undo && l.state === 'waiting' && <button className="lnk undo" aria-label={`Take back the change: ${label}`} disabled={off} onClick={undo}>undo</button>;
  if (l.state === 'still' && l.error === null && !clear) return null;
  return (
    <span className="status" role="status">
      {l.state !== 'still' && <span className="t2">now <b>{l.now === undefined ? 'n/a' : show(l.now)}</b>{l.before && <> · {show(l.before.value)} {l.before.from}</>} · {l.state === 'saving' ? 'saving…' : <span className="amber">{l.from}</span>}</span>}
      {(back || clear) && <span className="links">{back}{clear}</span>}
      {l.capped && <span className="t2">The game holds it to this value.</span>}
      {l.refusal !== null && <span className="t2 amber" role="alert">Would be refused as things stand: {l.refusal}</span>}
      {l.error !== null && <span className="t2 amber" role="alert">Not changed. {l.error}</span>}
    </span>
  );
}
const Words = ({ name, notes = [], children }: { name: ReactNode; notes?: ReactNode[]; children?: ReactNode }) => <span><span className="t1">{name}</span>{notes.map((t, n) => t !== null && t !== '' && t !== false && <span className="t2" key={n}>{t}</span>)}{children}</span>;
const nameOf = (name: ReactNode, label?: string): string => label ?? String(name);

interface StepProps<T extends Value> extends Base<T> {
  /** How a number reads, and the small line under it. */
  show: (x: number) => string; sub?: (x: number) => string;
  /** What one tap adds or takes away, where that grows with the number. Everywhere else the catalog says it. */
  step?: number;
  /** Which limits and step of the catalog hold, where the setting does not say. */
  range?: Range;
  /** What is said under the notes of the value that is chosen, also while it waits. */
  warn?: (x: number | null) => ReactNode;
  /** Limits that are not in the catalog's list of settings. */
  min?: number; max?: number;
  /** For a limit that may be off: what it reads then, where the first tap starts, and the words that take it off again. */
  none?: string; start?: number | null; clear?: string;
  /** At this number or below, the limit is off. */
  offAt?: number;
  /** The number can be typed: how many of the setting's units make one of what is typed. */
  typed?: number;
  /** When the number is part of a setting that holds more than one thing. */
  get?: (x: T) => number | null; put?: (n: number | null, x: T) => T;
  /** The setting has another control that says what waits. */
  quiet?: boolean;
  /** Shown, and out of use for now. */
  idle?: boolean;
  faint?: boolean;
}
/** A number with a button on either side. */
export function Step<T extends Value>(p: StepProps<T>) {
  const { v, of, name, notes, show, sub, none = 'none', start = null, clear, offAt, typed, quiet, idle } = p;
  const get = p.get ?? ((x: T) => x as number | null), put = p.put ?? ((n: number | null) => n as T);
  const range = p.range ?? of.range, limits = limitsOf(range), min = p.min ?? limits.least, max = p.max ?? limits.most;
  const { s, look, off } = useSetting(v, of), [text, setText] = useState<string | null>(null), label = nameOf(name, p.label);
  const value = look.value === undefined ? undefined : get(look.value), still = off || idle || look.value === undefined, reads = value === undefined ? 'n/a' : value === null ? none : show(value), faint = idle || p.faint ? { opacity: 0.5 } : undefined;
  const said = p.warn && value !== undefined ? p.warn(value) : null;
  if (!s) return <Held name={name} notes={said ? [...(notes ?? []), said] : notes} value={reads} sub={value == null ? undefined : sub?.(value)} faint={idle || p.faint} />;
  const step = p.step ?? stepOf(v, of, value, range), by = limits.stepShare === undefined ? stepped : moved;
  const choose = (n: number | null, typing = false) => { const to = put(n !== null && offAt !== undefined && n <= offAt ? null : n, look.value!); if (typing) s.type(of, to); else s.set(of, to); };
  const tap = (up: boolean) => choose(value == null ? start : by(value, up, step!, min, max));
  const edge = (up: boolean): boolean => still || (value == null ? start === null || (!up && offAt !== undefined) : step === undefined || (up ? max !== undefined && value >= max : min !== undefined && value <= min));
  const write = (raw: string) => {
    const clean = typed! > 1 ? /^\d{0,10}(\.\d{0,2})?/.exec(raw.replace(/[^0-9.]/g, ''))![0] : raw.replace(/[^0-9]/g, '').slice(0, 9);
    setText(clean);
    if (clean !== '' && clean !== '.') choose(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, Math.round(Number(clean) * typed!))), true);
  };
  const waits = look.state !== 'still' ? ' amber' : '';
  return (
    <div className="ctl">
      <Words name={name} notes={notes}>
        {said}
        <Status look={quiet ? { ...look, state: 'still', error: null, refusal: null, capped: false } : look} off={off} label={label} undo={() => s.undo(of)} show={(x) => { const n = get(x); return n === null ? none : show(n) + (sub ? ` (${sub(n)})` : ''); }}
          clear={clear && value != null && <button className="lnk undo" disabled={still} aria-label={`${clear}: ${label}`} onClick={() => choose(null)}>{clear}</button>} />
      </Words>
      <button className="step" aria-label={`Lower: ${label}`} disabled={edge(false)} onClick={() => tap(false)}>−</button>
      {typed ? <input className={'v' + waits} style={{ ...faint, fontSize: reads.length > 9 ? 11.5 : undefined }} inputMode={typed > 1 ? 'decimal' : 'numeric'} aria-label={label} disabled={still} value={text ?? reads} onFocus={(e) => e.target.select()} onChange={(e) => write(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} onBlur={() => { setText(null); s.settle(of); }} />
        : <span className={'v' + waits} style={faint}>{reads}{sub && value != null && <small>{sub(value)}</small>}</span>}
      <button className="step" aria-label={`Raise: ${label}`} disabled={edge(true)} onClick={() => tap(true)}>+</button>
    </div>
  );
}
interface PickProps<T extends Value> extends Base<T> { options: [string, string][]; /** Which option a value is. */ get?: (x: T) => string; /** The value an option stands for, or undefined when it cannot be chosen now. */ put?: (key: string, x: T) => T | undefined; /** How a value reads in the line about what waits. */ show?: (x: T) => string; /** Beside the words, for two short options. */ beside?: boolean; idle?: boolean; off?: string }
/** One of a few. */
export function Pick<T extends Value>({ v, of, name, label, notes, options, get = (x) => x as string, put = (x) => x as T, show, beside, idle }: PickProps<T>) {
  const { s, look, off } = useSetting(v, of), word = (x: T): string => show?.(x) ?? options.find(([key]) => key === get(x))?.[1].toLowerCase() ?? get(x);
  if (!s) return <Held name={name} notes={notes} value={look.value === undefined ? 'n/a' : word(look.value)} faint={idle} />;
  return (
    <div className={'ctl pick' + (beside ? ' beside' : '') + (look.state === 'still' ? '' : ' waits')}>
      <Words name={name} notes={notes}><Status look={look} show={word} off={off} undo={() => s.undo(of)} label={nameOf(name, label)} /></Words>
      <Choice label={nameOf(name, label)} value={look.value === undefined ? '' : get(look.value)} options={options} off={off || idle || look.value === undefined} set={(key) => { const to = put(key, look.value!); if (to !== undefined) s.set(of, to); }} />
    </div>
  );
}
/** The product a lab works on, out of all of them. */
export function ResearchPick({ v, of, notes, groups, product, idle }: Omit<Base<string | null>, 'name' | 'label'> & { groups: readonly OptionGroup[]; /** What a product is called. */ product: (id: string) => string; idle?: boolean }) {
  const { s, look, off } = useSetting(v, of), word = (id: string | null): string => (id === null ? 'none' : product(id));
  if (!s) return <Held name="Product to research" notes={notes} value={word(look.value ?? null)} faint={idle} />;
  return (
    <div className={'ctl rs-pick' + (look.state === 'still' ? '' : ' waits')}>
      <Words name="Product to research" notes={notes}><Status look={look} show={word} off={off} undo={() => s.undo(of)} label="Product to research" /></Words>
      <ProductPicker groups={groups} value={look.value ?? null} pick={(id) => s.set(of, id)} name={product} quality={(id) => (v.me.research as Partial<PlayerView['me']['research']>)[id]?.quality ?? 0} none="No product: the lab stands idle" off={off || idle || look.value === undefined} waits={look.state !== 'still'} />
    </div>
  );
}
/** On or off. */
export function Switch<T extends Value = boolean>({ get = (x) => x as boolean, put = (on) => on as T, words = ['OFF', 'ON'], ...p }: Base<T> & { get?: (x: T) => boolean; put?: (on: boolean, x: T) => T; show?: (x: T) => string; words?: [off: string, on: string]; idle?: boolean }) {
  return <Pick {...p} beside options={[['off', words[0]], ['on', words[1]]]} get={(x) => (get(x) ? 'on' : 'off')} put={(key, x) => put(key === 'on', x)} />;
}
