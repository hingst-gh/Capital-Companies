/**
 * The bottom window, and what an action needs on top of it: the figures of a preview, the choice of how to pay, steppers, and a confirm button that is
 * on only while the server has answered exactly what the button would send. A new action is an `ActionWindow` with its controls and a list from
 * `consequences.ts`. What to ask and when an order counts is in `preview.ts`.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { LiveError, sayError, sentence } from './client.ts';
import type { Item } from './consequences.ts';
import { count, pct, shares, usd } from './format.ts';
import { frozenRefusal } from './frozen.ts';
import { NOTHING, createAsker, effect, gateOf, isEffect, orEffect, payOf, preview, sentText } from './preview.ts';
import type { Answer, Ask, Funds, Gate, Pay, Wanted } from './preview.ts';
import { onReturn } from './setting.ts';
import type { LiveState } from './store.ts';
import type { Args, OrderArgs, OrderEffect, OrderName, Sent } from './types.ts';
import { Chev, CloseButton, Ln, Note, Setting, To } from './ui.tsx';

// --- the window itself ----------------------------------------------------------------------
const REACHABLE = 'button:not(:disabled), input:not(:disabled), a[href], [tabindex="0"]';
export interface Confirm { label: string; run: () => void; /** Shown, and the button is off. */ refusal: string | null; danger?: boolean; /** Off without a sentence of its own. */ off?: boolean; /** Above the buttons. */ more?: ReactNode }
/** The bottom window over the dimmed screen. With `confirm`, its two buttons are always in reach. `strip` stays in place while the rest scrolls. */
export function Window({ title, cue, strip, onClose, confirm, children }: { title: string; cue?: ReactNode; strip?: ReactNode; onClose: () => void; children: ReactNode; confirm?: Confirm }) {
  const box = useRef<HTMLDivElement>(null), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return close.current();
      if (e.key !== 'Tab' || !box.current) return;
      // The keyboard stays inside: after the last control comes the first. A control that was just switched off has lost the focus to the page.
      const all = [...box.current.querySelectorAll<HTMLElement>(REACHABLE)], at = all.indexOf(document.activeElement as HTMLElement), to = at < 0 ? (e.shiftKey ? all.length - 1 : 0) : e.shiftKey && at === 0 ? all.length - 1 : !e.shiftKey && at === all.length - 1 ? 0 : -1;
      if (to >= 0) { e.preventDefault(); all[to]?.focus(); }
    };
    box.current?.focus(); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); before?.focus?.(); };
  }, []);
  return (
    <div className="sheet" onClick={onClose}><div className="win" role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1} style={{ outline: 'none' }} onClick={(e) => e.stopPropagation()}>
      <div className="wh"><h2>{title}</h2>{cue !== undefined && <span>{cue}</span>}<CloseButton onClose={onClose} /></div>
      {strip}
      <div className="wb">{children}</div>
      {confirm && <div className="wf">
        {confirm.refusal && <p className="amber" role="alert">{confirm.refusal}</p>}{confirm.more}
        <div className="two"><button className="btn" onClick={onClose}>CANCEL</button><button className={'btn ' + (confirm.danger ? 'stop' : 'go')} disabled={!!confirm.refusal || !!confirm.off} onClick={confirm.run}>{confirm.label}</button></div>
      </div>}
    </div></div>
  );
}

// --- what windows act with ------------------------------------------------------------------
/** A window of FUNDING that another screen can ask for. */
export type FundingWindow = 'bond' | 'deposit';
export interface Acts {
  s: LiveState;
  ask: (body: Ask<unknown>['body']) => Promise<{ result: unknown }>;
  /** See `createSender`. */
  send: (name: string, args: Args, week: number) => Promise<Sent>;
  /** One line that shows for a moment, also once the window is gone. */
  tell: (text: string) => void;
  /** Goes to FUNDING, and opens one of its windows there, or the limit on what automations may borrow. */
  toFunding: (open: FundingWindow | 'auto' | null) => void;
  /** Orders machines for a building that has just been ordered, as soon as it is in the view. */
  equip?: (job: { /** The order that builds. */ order: number; recipe: string; city: number; want: number; research?: string }) => void;
}
/** The client knows no company, so what it says of a refusal as `frozen` is put right here, where it is known how things stand with the freeze. */
export const refusedIn = (s: LiveState, e: unknown): unknown => (e instanceof LiveError && e.code === 'frozen' ? new LiveError('frozen', frozenRefusal(s.view?.me.company, { now: Date.now(), offset: s.offset })) : e);
/** Without it windows show no figures and send nothing. */
export const Acting = createContext<Acts | null>(null);
const never = (): (() => void) => () => {}, zero = (): number => 0;
/** This device's time, once a second. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
}
export type Asked<R> = Answer<R> & { retry: () => void };
/** The server's answer to a question, asked again whenever the question or the game has changed. `once`: see `Asker.want`. */
export function useAsk<R>(ask: Wanted<R>, once = false): Asked<R> {
  const acts = useContext(Acting), now = useRef(acts), off = acts === null, moment = acts?.s.view ?? null;
  now.current = acts;
  const asker = useMemo(() => (off ? null : createAsker((body) => { const { s, ask } = now.current!; return ask(body).catch((e: unknown) => { throw refusedIn(s, e); }); })), [off]);
  useSyncExternalStore(asker?.subscribe ?? never, asker?.version ?? zero, zero);
  const key = ask === null || ask === 'soon' ? String(ask) : JSON.stringify(ask.body);
  useEffect(() => { asker?.want(ask, moment, once); }, [asker, key, moment]);
  useEffect(() => () => asker?.stop(), [asker]);
  return { ...(asker?.answer(ask, moment) ?? NOTHING), retry: () => asker?.retry() };
}
export interface Funded<R> extends Asked<R> { pay: Pay; agree: (to: boolean) => void }
/** The same for what the company pays for. When cash is short it asks a second time, with the credit it would take, so that the figures are those of what the player can agree to. */
export function useFunded<R>(make: (credit: number | undefined) => Wanted<R>, needs: (figures: R) => { funds: Funds | null; loan?: number }, once = false): Funded<R> {
  const [agreed, setAgreed] = useState<number | null>(null), base = useAsk(make(undefined), once), f = base.figures === null ? null : needs(base.figures), pay = payOf(f?.funds ?? null, agreed, f?.loan);
  const more = useAsk(pay.need > 0 ? (base.current ? make(pay.need) : 'soon') : null, true), agree = (to: boolean) => setAgreed(to ? pay.short : null);
  if (pay.need <= 0) return { ...base, pay, agree };
  return { figures: more.figures ?? base.figures, refusal: more.refusal, current: base.current && more.current, error: base.error ?? more.error, retry: base.error ? base.retry : more.retry, pay, agree };
}
/** The answer to a question that could only be asked once `first` was answered. */
export const following = <R,>(first: Asked<unknown>, then: Asked<R>): Asked<R> => ({ ...then, current: first.current && then.current, error: first.error ?? then.error, retry: first.error ? first.retry : then.retry });
/** The credit an order may draw, as an argument of it: nothing unless the player has agreed to some. */
export const creditOf = (pay: Pay): { credit?: number } => (pay.credit > 0 ? { credit: pay.credit } : {});
/**
 * For an order without a preview of its own, whose price the server gives elsewhere: what it does to the money. What cash does not cover is that price
 * beyond the cash the server says is there. `cost` is null until it is known.
 */
export function usePriced<N extends OrderName>(name: N, args: OrderArgs[N], cost: number | null): Funded<OrderEffect> {
  const p = useFunded((credit) => (cost === null ? 'soon' : effect(name, { ...args, ...(credit ? { credit } : {}) } as OrderArgs[N])), (x) => ({ funds: shortOf(x, cost ?? 0) }));
  return leftAfter(p, p);
}
/** What cash does not cover of a price, from what an order does to the money. */
export const shortOf = ({ before: b }: OrderEffect, cost: number): Funds => ({ cashShort: Math.max(0, cost - (b.companyCash ?? 0)), creditAvailable: b.creditLeft ?? 0, canIssueBond: false });
/** Work on a building: its own preview, and what the order does to the money. `x` is null on a server without that preview, which gives the money alone. */
export function useWorks(name: 'expand' | 'automate', id: number, cost: number | null) {
  const order = name === 'expand' ? 'upgrade' : 'automate', p = useFunded((credit) => { const args = { id, ...(credit ? { credit } : {}) }; return orEffect(preview(name, args), effect(order, args)); }, (x) => ({ funds: isEffect(x) ? shortOf(x, cost ?? 0) : x }));
  const m = useMoney(order, { id }, p);
  return { p: leftAfter(p, m), m: m.figures, x: p.figures && !isEffect(p.figures) ? p.figures : null };
}
/** What a purchase adds to the company raises its credit line, so what is left on it afterwards is the server's figure once that is there. */
export const leftAfter = <R,>(p: Funded<R>, m: Asked<OrderEffect>): Funded<R> => { const left = m.current ? m.figures?.after?.creditLeft ?? null : null; return p.pay.left === null || left === null ? p : { ...p, pay: { ...p.pay, left } }; };
/** The money before and after, for an order whose own preview does not tell it. It is asked once that one is answered, with the same credit. */
export function useMoney<N extends OrderName>(name: N, args: OrderArgs[N], p: Funded<unknown>): Asked<OrderEffect> {
  return useAsk(p.figures !== null && p.current ? effect(name, { ...args, ...(p.pay.need > 0 ? { credit: p.pay.need } : {}) } as OrderArgs[N]) : 'soon', true);
}
/** Whether an order can be given now, kept up to date as the clock runs. */
function useGate(atOnce: boolean): Gate { const acts = useContext(Acting), now = useNow(); return gateOf(acts?.s ?? null, now, atOnce); }

/** Said once the player has another company than when the window opened. The figures in it have changed with that, so nothing can be confirmed any more. */
const MOVED = 'Your company is not the one it was when you opened this window. Press CANCEL and look at the one you have now.';
/** Why an order that names its company cannot go any more, or null. `opened` and `life`: the company when the window opened, and now. `failed`: what the server said when it was sent, which stays readable when the page has caught up. */
export const movedText = (opened: unknown, life: unknown, failed: string | null): string | null => (opened === undefined || life === opened ? null : failed === null ? MOVED : `${failed} Press CANCEL to look at it.`);
/** For an order with a single consequence, which the button itself names: sends it without a window. */
export function useGive(atOnce = false): { off: boolean; give: (order: Order) => void } {
  const acts = useContext(Acting), gate = useGate(atOnce), [busy, setBusy] = useState(false), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const give = async (order: Order) => {
    const week = acts!.s.clock!.week;
    setBusy(true);
    try { acts!.tell(sentText(await acts!.send(order.name, order.args as Args, week), week, onReturn(acts!.s, Date.now()))); } catch (e) { acts!.tell(`Not sent. ${sayError(refusedIn(acts!.s, e))}`); }
    if (here.current) setBusy(false);
  };
  return { off: !acts || busy || gate.block !== null, give: (order) => void give(order) };
}

// --- a window that does something -----------------------------------------------------------
export type Order = { [N in OrderName]: { name: N; args: OrderArgs[N] } }[OrderName];
interface ActionProps {
  title: string; cue?: ReactNode; strip?: ReactNode; children: ReactNode;
  /** The preview that the button waits for. Left out where no figures depend on the server. */
  answer?: Asked<unknown>;
  /** Why it cannot go, known without asking: no amount is entered, or there is none to enter. */
  missing?: string | null;
  /** For what the company pays for: how to cover what cash does not. */
  pay?: PayProps;
  /** What the button does, in capitals, and what it sends. */
  label: string; order: Order; danger?: boolean;
  /** The server carries it out at once. */
  atOnce?: boolean;
  onClose: () => void; /** After it has been sent, with the server's answer. */ done?: (sent: Sent) => void;
}
export function ActionWindow({ title, cue, strip, children, answer, missing = null, pay, label, order, danger, atOnce = false, onClose, done }: ActionProps) {
  const acts = useContext(Acting), gate = useGate(atOnce), [busy, setBusy] = useState(false), [failed, setFailed] = useState<string | null>(null), here = useRef(true), { life, ...rest } = order.args as Args, opened = useRef(life), key = JSON.stringify([order.name, rest]);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  useEffect(() => setFailed(null), [key]);
  useEffect(() => { opened.current ??= life; }, [life]);
  const refusal = answer?.refusal ?? null, moved = movedText(opened.current, life, failed), says = gate.block ?? moved ?? missing ?? (refusal === null ? null : sentence(refusal)), ready = !answer || answer.current, settled = !pay || pay.pay.ready || !!pay.part?.on;
  const run = async () => {
    const week = acts!.s.clock!.week;
    setBusy(true); setFailed(null);
    try { const r = await acts!.send(order.name, order.args as Args, week); acts!.tell(sentText(r, week, onReturn(acts!.s, Date.now()))); if (here.current) { onClose(); done?.(r); } } catch (e) {
      const text = `Not sent. ${sayError(refusedIn(acts!.s, e))}`;
      if (here.current) { setBusy(false); setFailed(text); } else acts?.tell(text);
    }
  };
  return (
    <Window title={title} cue={cue} strip={strip} onClose={onClose} confirm={{
      label: busy ? 'SENDING…' : label, danger, run: () => void run(), refusal: null, off: !acts || busy || says !== null || !ready || !settled,
      more: <>
        {pay && gate.block === null && <PayChoice {...pay} />}
        {says !== null ? <p className="amber" role="alert">{says}</p>
          : failed !== null ? <p className="amber" role="alert">{failed}</p>
          : answer?.error ? <p className="amber retry" role="alert"><span>{answer.error}</span><button className="btn" onClick={answer.retry}>TRY AGAIN</button></p>
          : <p className="muted" role="status">{ready ? gate.note : 'Working it out…'}</p>}
      </>,
    }}>{children}</Window>
  );
}
/** `part`: for what can also be bought in part, with the cash there is. `limit`: the price is the most it can be, and so is what is borrowed for it. */
interface PayProps { limit?: boolean; pay: Pay; agree: (to: boolean) => void; rate: number | null; part?: { on: boolean; set: (on: boolean) => void; note: string } }
/** What cash does not cover, and how to cover it. Nothing while cash does. */
export function PayChoice({ pay: p, agree, rate, part, limit = false }: PayProps) {
  const acts = useContext(Acting);
  if (p.short <= 0) return null;
  const covers = p.left !== null, on = p.ready && !part?.on, line = p.want > 0 ? `${limit ? 'up to ' : ''}${usd(p.want)} from the credit line` : '', loan = p.loan > 0 ? `a ${usd(p.loan)} takeover loan` : '';
  return (
    <div className="pay">
      <p role="alert"><b>Short {limit ? 'up to ' : ''}{usd(p.short)} of cash.</b> {part ? (covers ? 'Borrow it, or buy a part.' : 'The credit line does not cover it, so only a part can be bought.') : covers ? 'Agree to borrow it to go on.' : 'The credit line does not cover it.'}</p>
      <button type="button" className={'opt' + (on ? ' on' : '')} role="checkbox" aria-checked={on} disabled={!covers} onClick={() => { part?.set(false); agree(!on); }}><i aria-hidden="true" /><span>Use {[line, loan].filter(Boolean).join(' and ')}<small>{covers ? `${limit ? 'at least ' : ''}${usd(p.left)} left on the line after${rate === null ? '' : ` · ${pct(rate)} a year`}` : 'not enough is left on the line'}</small></span></button>
      {part && <button type="button" className={'opt' + (part.on ? ' on' : '')} role="checkbox" aria-checked={part.on} onClick={() => { agree(false); part.set(!part.on); }}><i aria-hidden="true" /><span>Buy only what cash covers<small>{part.note}</small></span></button>}
      <button type="button" className="opt" onClick={() => acts?.toFunding('bond')}><span>Issue new debt instead<small>A bond sells when the next week starts, so it cannot pay for this now.</small></span><Chev /></button>
    </div>
  );
}
/** The lines of `consequences.ts`. `dim`: they still answer the question before. */
export function Items({ items, dim }: { items: Item[]; dim?: boolean }) {
  return <div className={dim ? 'dim' : undefined} aria-busy={dim || undefined}>{items.map((x, n) => 'head' in x ? <div className="grp" key={n}>{x.head}</div>
    : 'say' in x ? <p key={n} className={x.tone ?? 'sub'} style={{ margin: '6px 0', fontSize: 12.5 }}>{x.say}</p>
    : 'note' in x ? <Note key={n} bad={x.bad} head={x.note}>{x.text}</Note>
    : <Ln key={n} label={x.label} kind={x.kind} tone={x.from === undefined ? x.tone : undefined}>{x.from === undefined ? x.value : <To from={x.from} to={x.value} tone={x.tone} />}</Ln>)}</div>;
}

// --- amounts --------------------------------------------------------------------------------
interface StepperProps { label: string; note?: ReactNode; value: number; set: (n: number) => void; step: number; min?: number; max?: number; /** How the value reads. */ show?: (n: number) => string; /** Off for values that only move in steps. */ typed?: boolean; width?: number; /** Adds a button that jumps to the largest value. */ most?: number | null; /** What one of the typed number is in `value`: 1000 for shares, which may then be typed with three decimals. */ unit?: number; /** Nothing can be chosen yet. */ off?: boolean }
/** A number with a button on either side, for a window. The number itself can be typed over. */
export function Stepper({ label, note, value, set, step, min = 0, max = Number.MAX_SAFE_INTEGER, show = count, typed = true, width = 84, most, unit = 1, off = false }: StepperProps) {
  const [draft, setDraft] = useState<string | null>(null), clamp = (n: number) => Math.max(min, Math.min(Math.max(min, max), n)), text = show(value), tap = (n: number) => { setDraft(null); set(n); };
  return (
    <Setting label={label} note={note}>
      {most !== undefined && <button className="btn most" disabled={off || !most || most <= 0 || value === most} aria-label={`${label}: the most possible`} onClick={() => tap(most!)}>MOST</button>}
      <button className="step" aria-label={`Lower: ${label}`} disabled={off || value <= min} onClick={() => tap(clamp((Math.ceil(value / step) - 1) * step))}>−</button>
      {typed ? <input className="val" style={{ width, fontSize: text.length > 9 ? 12 : undefined }} inputMode={unit > 1 ? 'decimal' : 'numeric'} aria-label={label} disabled={off} value={draft ?? text} onFocus={(e) => e.target.select()} onBlur={() => setDraft(null)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        onChange={(e) => { const raw = unit > 1 ? /^\d{0,12}(\.\d{0,3})?/.exec(e.target.value.replace(/[^0-9.]/g, ''))![0] : e.target.value.replace(/[^0-9]/g, '').slice(0, 13); setDraft(raw); set(Math.round((Number(raw) || 0) * unit)); }} />
        : <span className="val" style={{ width, lineHeight: '44px' }}>{text}</span>}
      <button className="step" aria-label={`Raise: ${label}`} disabled={off || value >= max} onClick={() => tap(clamp((Math.floor(value / step + 1e-9) + 1) * step))}>+</button>
    </Setting>
  );
}
export const ShareStepper = (p: Omit<StepperProps, 'unit' | 'show' | 'typed'>) => <Stepper {...p} unit={1000} show={shares} />;
export const dollarText = (n: number): string => '$' + count(n);
