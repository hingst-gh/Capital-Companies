/** What the landing page and the sign-in pages show and say. No React and no browser here, so that it can be tested. */
import { LiveError, sayError } from '../client.ts';
import { stageOf, timeText } from '../clock.ts';
import { MONTHS, MONTH_WEEKS, YEAR_WEEKS, count, rate } from '../format.ts';
import type { Account, Clock, SignInReturn } from '../types.ts';

export type Method = 'email' | 'google' | 'passkey';
const METHODS: readonly Method[] = ['email', 'google', 'passkey'];
/** What GET /info told, with null for everything it did not. */
export interface Info {
  clock: Clock | null;
  date: { month: number; year: number } | null;
  /** A share: 0.0425. */
  baseRate: number | null;
  companies: number | null;
  /** The ways to sign in, or null when the server does not list them. */
  methods: Method[] | null;
  /** The server keeps a session only as long as the browser is open, when asked to. */
  remember: boolean;
  /** After how many days without its player a company is frozen. */
  freezeAfterDays: number | null;
}
type Loose = Record<string, unknown>;
const object = (x: unknown): Loose => (typeof x === 'object' && x !== null ? (x as Loose) : {});
const whole = (x: unknown, min: number, max = Infinity): x is number => Number.isInteger(x) && (x as number) >= min && (x as number) <= max;
/** The answer may be from an older or a newer server, so each part counts only if it is what it should be. */
export function readInfo(raw: unknown): Info {
  const r = object(raw), c = object(r.clock), d = object(r.date), s = object(r.signIn);
  const clock = whole(c.week, 0) && typeof c.serverTime === 'string' && ['open', 'closed', 'resolving', 'held'].includes(c.status as string);
  return {
    clock: clock ? (r.clock as Clock) : null,
    date: whole(d.month, 1, 12) && whole(d.year, 1) ? { month: d.month, year: d.year } : null,
    baseRate: typeof r.baseRate === 'number' && Number.isFinite(r.baseRate) ? r.baseRate : null,
    companies: whole(r.companies, 0) ? r.companies : null,
    methods: Array.isArray(s.methods) ? METHODS.filter((m) => (s.methods as unknown[]).includes(m)) : null,
    remember: s.remember === true,
    freezeAfterDays: whole(r.freezeAfterDays, 1) ? r.freezeAfterDays : null,
  };
}

/** `dev` is the sign-in as a test account. */
export interface Ways { passkey: boolean; google: boolean; email: boolean; dev: boolean }
/**
 * Which ways in to show, or null while that is not known. `byEmail` is what asking the email route gave, for a server that lists nothing.
 * A fingerprint is offered only in a browser that has one registered here: anywhere else the button could only fail.
 */
export function waysIn(info: Info, byEmail: boolean | null, device: { supported: boolean; registered: boolean }, devAlways: boolean): Ways | null {
  const methods = info.methods ?? (byEmail === null ? null : byEmail ? ['email'] : []);
  if (!methods) return null;
  const on = (m: Method): boolean => methods.includes(m);
  return { passkey: on('passkey') && device.supported && device.registered, google: on('google'), email: on('email'), dev: devAlways || methods.length === 0 };
}

// --- Google ---------------------------------------------------------------------------------
const RETURNS: readonly string[] = ['ok', 'failed', 'mismatch', 'uninvited'] satisfies SignInReturn[];
/** What the address says after the way to Google and back, and the address without it. Null when it says nothing of the kind. */
export function googleReturn(href: string): { came: SignInReturn; address: string } | null {
  const u = new URL(href), came = u.searchParams.get('signin');
  if (came === null || !RETURNS.includes(came)) return null;
  u.searchParams.delete('signin');
  return { came: came as SignInReturn, address: u.pathname + u.search + u.hash };
}
export const GOOGLE_FAILED = 'Google sign-in did not finish. Try again.';
/** Why the player is at the door again. Email is named only once it is known that the server signs in by it. */
export const sayWhy = (said: string, ways: Ways | null): string => (said === GOOGLE_FAILED && ways?.email ? 'Google sign-in did not finish. Try again, or use your email.' : said);
/** The server has a list of who may sign in, and the address of the Google account is not on it. The same words as the server's for the other ways in. */
export const NOT_INVITED = 'This test is by invitation. Ask the owner to add your address.';
/** For a player who is still signed in, and wanted to link Google. */
export const LINK_FAILED = 'Google sign-in did not finish. Nothing was changed.';
/** The same, when they chose a Google account with another address than theirs, or one that another account of the game has. */
export const LINK_MISMATCH = 'That Google account is not the one for your account here, so it was not linked. Choose the one with your own email address.';
/**
 * The Google row of the settings, or null when the server does not say whether an account is linked. `on`: the server offers Google sign-in.
 * LINK is the same as signing in with Google, and the server goes by the email address: another Google account would lead to another account of the game.
 */
export function googleRow(account: Account | null, on: boolean): { note: string; act: 'LINK' | 'UNLINK' | null } | null {
  const { google } = object(account), email = account?.email;
  if (google === true) return { note: email ? `Linked, ${email}` : 'Linked', act: 'UNLINK' };
  if (google !== false) return null;
  return { note: on && email ? `Not linked. Use the Google account for ${email}.` : 'Not linked', act: on ? 'LINK' : null };
}

// --- the world now --------------------------------------------------------------------------
const MINUTE = 60_000, WEEK = 6 * 60 * MINUTE;
const title = (month: string): string => month[0] + month.slice(1).toLowerCase();
const toGo = (c: Clock, now: number): number | null => (c.status === 'held' || c.resolvesAt === null ? null : Date.parse(c.resolvesAt) - now);
export interface Cell { label: string; value: string; sub?: string }
/** The cells of the strip: one for each figure the server gave. `now` is the server's time. */
export function worldCells(info: Info, clock: Clock | null, now: number): Cell[] {
  const cells: Cell[] = [], left = clock && toGo(clock, now);
  if (info.date) cells.push({ label: 'Date', value: `${title(MONTHS[info.date.month - 1])} Y${info.date.year}`, sub: clock ? `week ${clock.week}` : undefined });
  else if (clock) cells.push({ label: 'Week', value: String(clock.week), sub: 'since the start' });
  if (left !== null) cells.push({ label: 'Resolves', value: left > 0 ? timeText(left) : 'now', sub: 'every 6 h' });
  if (info.baseRate !== null) cells.push({ label: 'Base rate', value: rate(info.baseRate), sub: 'a year' });
  if (info.companies !== null) cells.push({ label: 'Companies', value: count(info.companies), sub: 'one world' });
  return cells;
}
/** The week of the year that is open, from 1 to 48, or null when the server's date does not say the same as its week. */
export function yearWeek(info: Info, clock: Clock | null): number | null {
  if (!info.date || !clock) return null;
  const w = ((clock.week - 1) % YEAR_WEEKS) + 1;
  return Math.ceil(w / MONTH_WEEKS) === info.date.month && Math.floor((clock.week - 1) / YEAR_WEEKS) + 1 === info.date.year ? w : null;
}
/** How much of the week has passed, or null when that cannot be said. Without a `share` there is no bar. */
export function weekGone(c: Clock, now: number): { text: string; share: number | null } | null {
  const stage = stageOf(c, now), left = toGo(c, now);
  if (stage === 'held') return { text: 'paused while a problem is fixed', share: null };
  if (stage === 'resolving') return { text: 'resolving the week', share: 1 };
  if (left === null || left > WEEK) return null;
  const gone = WEEK - left, m = Math.floor(gone / MINUTE), h = Math.floor(m / 60);
  return { text: `${h ? `${h} h ` : ''}${m % 60} m of this week's 6 h gone`, share: gone / WEEK };
}

// --- the code -------------------------------------------------------------------------------
/** The server makes a code worthless after this many wrong tries, and says so with `code_used_up`. */
export const TRIES = 5;
/** How long between two codes to one address. The server allows five an hour. */
export const NEXT_CODE = 30_000;
const CODE_LASTS = 10 * MINUTE;
export const codeLeft = (sentAt: number, now: number): boolean => now - sentAt < CODE_LASTS;
/** After the `n`th wrong try. The server gives one answer for a wrong code and an old one, but this page knows when it was sent. */
export function wrongCode(n: number, old: boolean): string {
  if (old) return 'That code no longer works. Ask for a new one.';
  const left = TRIES - n;
  return left > 0 ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That was the last try for this code. Ask for a new one.';
}
export const newCodeWait = (ms: number): string => (ms > 0 ? `available in ${timeText(ms)}` : '');

/** What went wrong at the door, for the player. What the browser itself says is written for programmers, so it is never shown. */
/** `email` says whether an emailed code is a way in here; where it is not, the advice to use one is left out. */
export function sayDoor(e: unknown, email = true): string {
  if (e instanceof LiveError) {
    if (e.code === 'bad_email') return 'That is not a full email address. It looks like name@example.com.';
    if (e.code === 'too_many_requests') return `Too many tries. You can go on in ${timeText((e.retryAfter ?? 60) * 1000)}.`;
    if (e.code === 'origin_not_allowed') return 'You cannot sign in from this page. Open the game at its usual address.';
    if (e.code === 'passkey_refused') return `That fingerprint or face sign-in was not accepted.${email ? ' Use your email instead.' : ' Sign in another way.'}`;
    if (e.code === 'too_many_passkeys') return 'You have 10 already. Remove one first.';
    return sayError(e);
  }
  if (e instanceof DOMException) {
    if (e.name === 'NotAllowedError' || e.name === 'AbortError') return email ? 'Nothing was checked. Try again, or use your email address.' : 'Nothing was checked. Try again.';
    if (e.name === 'InvalidStateError') return 'This device already has fingerprint or face sign-in for your account.';
    return email ? 'This device could not do that. Use your email address.' : 'This device could not do that. Sign in another way.';
  }
  return sayError(e);
}

/** When adding a fingerprint went wrong. The player is signed in already then, so the advice to use an email address instead does not fit. */
export const sayAdd = (e: unknown): string =>
  (e instanceof DOMException && e.name !== 'InvalidStateError') || (e instanceof LiveError && e.code === 'passkey_refused') ? 'It was not added. You can try again.' : sayDoor(e);

/** The line under "Stay signed in". `honoured`: the server ends the session with the browser when the box is off. Until it does, the page must not say so. */
export const stayNote = (on: boolean, honoured: boolean): string =>
  on ? 'Ends after 30 days away. Not for shared devices.' : honoured ? 'Left off, you are signed out when the browser closes.' : 'For now, you stay signed in until you sign out.';

// --- devices --------------------------------------------------------------------------------
/** "today", "28 Dec" this year, "28 May 2025" before that or when `full`. */
export function dayText(time: string, now: number, full = false): string {
  const d = new Date(time), n = new Date(now);
  if (Number.isNaN(+d)) return '';
  if (d.toDateString() === n.toDateString()) return 'today';
  return `${d.getDate()} ${title(MONTHS[d.getMonth()])}${full || d.getFullYear() !== n.getFullYear() ? ` ${d.getFullYear()}` : ''}`;
}
export const keyNote = (k: { addedAt: string; usedAt: string | null }, now: number): string => `added ${dayText(k.addedAt, now, true)}, ${k.usedAt ? `used ${dayText(k.usedAt, now)}` : 'not used yet'}`;
