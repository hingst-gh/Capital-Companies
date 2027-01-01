/**
 * What an action would do, asked of the server before it is ordered, and the sending of the order itself. A window says what it wants to know
 * (`preview` or `effect`), `createAsker` asks after the last tap, throws away answers to earlier questions and keeps the ones it has, and `gateOf`
 * says whether and from when an order counts. Nothing here or in the windows works out a consequence: what the server leaves out is not shown. No React here.
 */
import { LiveError, passing, sayError, sentence } from './client.ts';
import { stageOf } from './clock.ts';
import { timeOfDay } from './format.ts';
import { freezeBlock } from './frozen.ts';
import { fromWeek, resumeNote } from './setting.ts';
import type { LiveState } from './store.ts';
import type { Args, OrderArgs, OrderEffect, OrderName, PreviewArgs, PreviewName, PreviewResults, Sent } from './types.ts';

// --- questions ------------------------------------------------------------------------------
/** The body of a question. `gives` is never there: it carries the type of the answer. */
export interface Ask<R> { body: { preview: string; args: Args } | { order: string; args: Args }; /** What to ask instead of a server that does not have this preview. */ or?: Ask<unknown>['body']; gives?: R }
/** An answer with its figures. Where something cannot be looked up at all, the server sends a refusal alone. */
type Full<R> = R extends unknown ? (Exclude<keyof R, 'refusal'> extends never ? never : R) : never;
export type Figures<N extends PreviewName> = Full<PreviewResults[N]>;
export const preview = <N extends PreviewName>(name: N, args: PreviewArgs[N]): Ask<Figures<N>> => ({ body: { preview: name, args: args as Args } });
/** What any order would do to the money, for those without a preview of their own. */
export const effect = <N extends OrderName>(name: N, args: OrderArgs[N]): Ask<OrderEffect> => ({ body: { order: name, args: args as Args } });
/** A preview that older servers lack. They are asked for what the order does to the money instead, and `isEffect` tells the two answers apart. */
export const orEffect = <R>(ask: Ask<R>, old: Ask<OrderEffect>): Ask<R | OrderEffect> => ({ body: ask.body, or: old.body });
export const isEffect = (x: object): x is OrderEffect => 'before' in x;
/** `null`: nothing to ask. `'soon'`: something, once another answer is there. */
export type Wanted<R> = Ask<R> | null | 'soon';

export interface Answer<R> {
  /** The last figures. While `current` is false they are those of an earlier question, to be shown dimmed. */
  figures: R | null;
  /** The server's sentence on why this would be refused. */
  refusal: string | null;
  /** It answers exactly what is asked now, as the game stands now. */
  current: boolean;
  /** Why no answer came. */
  error: string | null;
}
export const NOTHING: Answer<never> = { figures: null, refusal: null, current: false, error: null };

/** How long to wait for the next tap or digit. */
export const PAUSE_MS = 350;
interface Surroundings { later(work: () => void, ms: number): () => void }
const BROWSER: Surroundings = { later: (work, ms) => { const t = setTimeout(work, ms); return () => clearTimeout(t); } };
export interface Asker {
  /** What the window wants to know now. `moment` changes whenever the game may give another answer. `once`: do not wait for more input, as this follows from an answer. */
  want(ask: Wanted<unknown>, moment: unknown, once?: boolean): void;
  /** The answer as far as it is there. Asked for with the same arguments, so that a screen never shows an old answer as the one to its new question. */
  answer<R>(ask: Wanted<R>, moment: unknown): Answer<R>;
  retry(): void;
  stop(): void;
  subscribe(told: () => void): () => void;
  version(): number;
}
const keyOf = (ask: Ask<unknown>): string => JSON.stringify(ask.body);
/** Questions that differ in amounts only. The figures of one may stand, dimmed, until those of the next are there; a sale's may not stand for a purchase. */
const kindOf = (ask: Ask<unknown>): string => JSON.stringify(ask.body, (_, x: unknown) => (typeof x === 'number' ? 0 : x));
/** Refusals that come as an error. Asking again would not help. */
const FINAL = ['bad_arguments', 'preview_failed'];

export function createAsker(send: (body: Ask<unknown>['body']) => Promise<{ result: unknown }>, { later }: Surroundings = BROWSER): Asker {
  interface Done { key: string; kind: string; moment: unknown; figures: unknown; refusal: string | null }
  const listeners = new Set<() => void>(), known = new Map<string, Done>();
  let wanted: Ask<unknown> | null = null, moment: unknown, done: Done | null = null, failed: { key: string; text: string } | null = null, question = 0, version = 0, callOff = (): void => {}, rest = (): void => {}, resting = false;
  const tell = (): void => { version++; for (const told of listeners) told(); };
  const settle = (d: Done): void => { done = d; known.set(d.key, d); failed = null; tell(); };
  function go(): void {
    const ask = wanted!, key = keyOf(ask), at = moment, mine = ++question;
    const answered = (figures: unknown, refusal: string | null): void => { if (mine === question) settle({ key, kind: kindOf(ask), moment: at, figures, refusal }); };
    send(ask.body).catch((e: unknown) => { if (ask.or && e instanceof LiveError && e.code === 'unknown_preview') return send(ask.or); throw e; }).then(({ result }) => {
      const r = result as { refusal?: string | null }, alone = typeof r === 'object' && r !== null && Object.keys(r).every((k) => k === 'refusal');
      answered(alone ? null : r, r?.refusal ?? null);
    }, (e: unknown) => {
      if (e instanceof LiveError && FINAL.includes(e.code)) return answered(null, e.message);
      if (mine !== question) return;
      failed = { key, text: sayError(e) };
      if (e instanceof LiveError && e.retryAfter) callOff = later(go, e.retryAfter * 1000);
      tell();
    });
  }
  return {
    want(ask, at, once = false) {
      const now = ask === null || ask === 'soon' ? null : ask, key = now && keyOf(now);
      if (now && wanted && key === keyOf(wanted) && at === moment) return;
      if (at !== moment) known.clear();
      wanted = now; moment = at; question++; callOff(); callOff = () => {}; failed = null;
      if (!now) { if (ask === null) done = null; return tell(); }
      const had = known.get(key!);
      if (had) return settle(had);
      if (done && done.kind !== kindOf(now)) done = null;
      // The first tap is answered at once, the ones right after it together.
      if (once || !resting) go(); else callOff = later(go, PAUSE_MS);
      if (!once) { resting = true; rest(); rest = later(() => { resting = false; }, PAUSE_MS); }
      tell();
    },
    answer<R>(ask: Wanted<R>, at: unknown): Answer<R> {
      if (ask === null) return NOTHING;
      const key = ask === 'soon' ? null : keyOf(ask), d = done && (ask === 'soon' || done.kind === kindOf(ask)) ? done : null, current = d !== null && d.key === key && d.moment === at;
      return { figures: (d?.figures ?? null) as R | null, refusal: current ? d.refusal : null, current, error: failed && failed.key === key ? failed.text : null };
    },
    retry() { if (wanted) { callOff(); failed = null; go(); tell(); } },
    stop() { question++; wanted = null; callOff(); rest(); resting = false; },
    subscribe: (told) => { listeners.add(told); return () => { listeners.delete(told); }; },
    version: () => version,
  };
}

// --- when an order counts -------------------------------------------------------------------
/** The orders that the server carries out at once. All others wait for the week. */
export const AT_ONCE: readonly string[] = ['buyShares', 'sellShares', 'buyBond', 'sellBond', 'finishNow', 'sourceNow'];
/** `block`: why nothing can be sent now. `note`: when what is sent counts. */
export interface Gate { block: string | null; note: string }
/** `now` is this device's time. */
export function gateOf(s: LiveState | null, now: number, atOnce: boolean): Gate {
  if (!s?.clock || !s.view) return { block: 'Waiting for the game.', note: '' };
  const { week, resolvesAt } = s.clock, stage = stageOf(s.clock, now + s.offset), shut = (block: string): Gate => ({ block, note: '' });
  const frozen = freezeBlock(s.view.me.company, atOnce, { now, offset: s.offset }), back = resumeNote(s, now);
  if (frozen) return shut(frozen);
  if (atOnce) {
    if (stage === 'held') return shut('Trading is paused while a problem with the game is fixed.');
    if (stage === 'closed') return shut(`Trading is paused while the week is resolved. It goes on shortly after ${timeOfDay(Date.parse(resolvesAt!) - s.offset, now)}.`);
    if (stage === 'resolving') return shut('Trading is paused while the week is resolved. It goes on in a moment.');
    return { block: null, note: `Happens at once${s.orders.some((o) => o.status === 'queued') ? ', before your orders that wait for the week' : ''}.` };
  }
  if (stage === 'held') return shut('The game is paused while a problem is fixed. Orders can be given again when the week is out.');
  if (stage === 'resolving') return shut('The week is being resolved. Orders can be given again in a moment.');
  return { block: null, note: back ?? (stage === 'closed' ? `Orders for week ${week} have closed. This counts ${fromWeek(week + 1, week)}.` : `Counts ${fromWeek(week, week)}. Figures as things stand today.`) };
}
/** What to tell once the server has an order. `week` is the one that is open. `back`: the company is on its way back from a freeze, and this is carried out as it resumes. */
export function sentText(r: Sent, week: number, back = false): string {
  if (r.order.status !== 'queued') return 'Done.';
  return r.wouldRefuse ? `Sent, but it would be refused as things stand: ${sentence(r.wouldRefuse.text)}` : back ? 'Sent. It applies when your company resumes.' : `Sent. It counts ${fromWeek(r.order.week, week)}.`;
}

/**
 * Sends orders so that trying again after a lost answer does not order twice: the same order in the same week keeps its id until the server has
 * answered it, and the server takes two with one id as one.
 */
export function createSender(send: (name: string, args: Args, id: string) => Promise<Sent>, newId: () => string = () => crypto.randomUUID()) {
  const open = new Map<string, string>();
  return async (name: string, args: Args, week: number): Promise<Sent> => {
    const key = JSON.stringify([week, name, args]), id = open.get(key) ?? newId();
    open.set(key, id);
    try { const r = await send(name, args, id); open.delete(key); return r; } catch (e) { if (!passing(e)) open.delete(key); throw e; }
  };
}

// --- paying for what the company buys -------------------------------------------------------
export interface Funds { cashShort: number; creditAvailable: number; canIssueBond: boolean }
export interface Pay {
  /** Cents that cash does not cover, the part of it for the credit line, and the part a loan of its own pays. */
  short: number; want: number; loan: number;
  /** What would be left on the line, or null when it does not cover it. */
  left: number | null;
  /** The credit to preview with, and the credit the player has agreed to, for the order. */
  need: number; credit: number;
  /** Nothing is missing, or the player has agreed how to cover it. */
  ready: boolean;
}
/** `agreed` is the amount that was short when the player agreed to borrow it. Another amount asks again. */
export function payOf(f: Funds | null, agreed: number | null, loan = 0): Pay {
  const short = Math.max(0, f?.cashShort ?? 0), want = Math.max(0, short - loan), covers = want <= (f?.creditAvailable ?? 0), yes = short > 0 && covers && agreed === short;
  return { short, want, loan: short > 0 ? loan : 0, left: covers ? (f?.creditAvailable ?? 0) - want : null, need: covers ? want : 0, credit: yes ? want : 0, ready: short === 0 || yes };
}

// --- amounts --------------------------------------------------------------------------------
/** The step of a stepper that can go up to `most`: 1,000 for 40,000. */
export const niceStep = (most: number): number => Math.max(1, 10 ** (Math.floor(Math.log10(Math.max(1, most))) - 1));
export type Side = 'buy' | 'sell';
/** What the server says of a side before an amount is chosen: the largest order, in thousandths of a share, and the cents it moves. */
export interface Room { most: number; mostCash: number }
/** The largest whole-dollar amount: no more than can be spent, and enough to sell everything. */
export const mostDollars = (r: Room, side: Side): number => (side === 'buy' ? Math.floor(r.mostCash / 100) : Math.ceil(r.mostCash / 100));
/**
 * How many shares an order is for, in thousandths, or null while that is not known. By amount, `forMoney` is the server's answer for that amount;
 * all there is to sell needs none, as a whole number of dollars would leave a crumb of a share behind.
 */
export function sharesOf(by: 'shares' | 'money', side: Side, room: Room | null, typed: number | null, dollars: number, forMoney: number | null): number | null {
  if (!room) return null;
  if (by === 'shares') return typed ?? Math.min(room.most, niceStep(Math.max(room.most, 1)) * 10);
  return side === 'sell' && dollars > 0 && dollars === mostDollars(room, side) ? room.most : dollars <= 0 ? 0 : forMoney;
}
/** Why an order for nothing cannot go: an amount is missing, or none would be possible and the server has said why. */
export const emptyRefusal = (n: number, most: number, enter: string, why: string | null): string | null => (n > 0 ? null : most > 0 ? enter : why ?? enter);
