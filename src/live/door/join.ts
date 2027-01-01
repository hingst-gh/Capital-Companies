/** Founding a company and waiting for it: what the two pages show and say. No React and no browser here, so that it can be tested. */
import { LiveError, sayError } from '../client.ts';
import { stageOf } from '../clock.ts';
import { monthYear, usd } from '../format.ts';
import type { Clock } from '../types.ts';

/** A company that the server has taken down and founds as soon as the week is published. `opensAt` is null when it cannot say when that is. */
export interface Joining { name: string; opensAt: string | null }
type Loose = Record<string, unknown>;
const object = (x: unknown): Loose => (typeof x === 'object' && x !== null ? (x as Loose) : {});
const joiningIn = (x: unknown): Joining | null => { const { name, opensAt } = object(x); return typeof name === 'string' ? { name, opensAt: typeof opensAt === 'string' ? opensAt : null } : null; };
/** From `POST /join`: the company that has to wait, or null when it was founded at once. */
export const waitingIn = (answer: unknown): Joining | null => (object(answer).waiting === true ? joiningIn(answer) : null);
/** From `GET /me`: the company that is waited for, or null when there is a view to show. */
export const joiningOf = (me: unknown): Joining | null => (object(me).view ? null : joiningIn(object(me).joining));

export const NAME_HINT = 'Use 3 to 32 characters.';
/** What is wrong with a name before it is sent, or null. Only the length, counted as the server does: which characters it takes, it says itself. */
export function nameProblem(name: string): string | null { const n = [...name.normalize('NFC').trim()].length; return n < 3 || n > 32 ? NAME_HINT : null; }

/** What a refusal says, and whether the name is at fault. Null when the account has a company already, so that the game only has to be loaded. */
export function joinRefusal(e: unknown): { text: string; name: boolean } | null {
  if (!(e instanceof LiveError)) return { text: sayError(e), name: false };
  if (e.code === 'already_playing') return null;
  if (e.code === 'name_taken') return { text: 'Another company has that name.', name: true };
  // `sayError` would speak of trading when the server names a time.
  return { text: e.reopensAt ? e.message : sayError(e), name: e.code === 'bad_name' };
}

const DASH = '–', cents = (x: unknown): string => (typeof x === 'number' && Number.isFinite(x) ? usd(x) : DASH);
/** The facts under the name. The money is `start: { ownCash, forCourses }` of `GET /info`, in cents; what the server does not tell is a dash. */
export function startFacts(info: unknown, clock: Clock | null, now: number): { ownCash: string; forCourses: string; week: string } {
  const s = object(object(info).start);
  // Once orders have closed, the open week is settled without the newcomer.
  const week = clock && (stageOf(clock, now) === 'open' ? clock.week : clock.week + 1);
  return { ownCash: cents(s.ownCash), forCourses: cents(s.forCourses), week: week === null ? DASH : `week ${week}, ${monthYear(week)}` };
}

export const STEPS = ['Hiring your executives', 'Laying out the interface', 'Connecting to The OpsX', 'Opening the books'] as const;
export const STEP_MS = 2500;
/** Which step is under way after `ms`. The last one stays until the company is there. */
export const stepAt = (ms: number): number => Math.min(STEPS.length - 1, Math.max(0, Math.floor(ms / STEP_MS)));

/** How long until `/me` is asked again, after `waited` ms: every 3 seconds, and after a minute every 10. */
export const joinPoll = (waited: number): number => (waited < 60_000 ? 3000 : 10_000);
