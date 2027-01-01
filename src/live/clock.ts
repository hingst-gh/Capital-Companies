/** The week's clock: what the line under the header says, and when to ask the server again. All times here are the server's, in milliseconds. */
import type { Clock } from './types.ts';

const SECOND = 1000, MINUTE = 60 * SECOND;
/** How far the server's clock is ahead of this device's. The server read it about halfway between asking and hearing back. */
export const clockOffset = (serverTime: string, askedAt: number, heardAt: number): number => Date.parse(serverTime) - (askedAt + heardAt) / 2;

/** "2 h 14 m", "14 m", "4 m 10 s", "40 s". Never more than what is left, except for the last part of a second. */
export function timeText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / SECOND)), m = Math.floor(s / 60), h = Math.floor(m / 60);
  return h ? `${h} h ${m % 60} m` : m >= 10 ? `${m} m` : m ? `${m} m ${s % 60} s` : `${s} s`;
}
const until = (time: string | null, now: number): number | null => (time === null ? null : Date.parse(time) - now);

export type Stage = 'open' | 'closed' | 'resolving' | 'held';
/** Where the week is. The cutoff passes here on the second, without waiting to hear it from the server. */
export function stageOf(c: Clock, now: number): Stage {
  if (c.status === 'held') return 'held';
  const close = until(c.ordersCloseAt, now), end = until(c.resolvesAt, now);
  if (c.status === 'open' && (close === null || close > 0)) return 'open';
  return end !== null && end > 0 ? 'closed' : 'resolving';
}
export function clockText(c: Clock, now: number): string {
  switch (stageOf(c, now)) {
    case 'held': return 'The game is paused while a problem is fixed';
    case 'open': { const close = until(c.ordersCloseAt, now); return `Week ${c.week} · ${close === null ? 'taking orders' : `orders close in ${timeText(close)}`}`; }
    case 'closed': return `Orders closed · week resolves in ${timeText(until(c.resolvesAt, now)!)}`;
    case 'resolving': return 'Resolving the week…';
  }
}

/** How long to wait before asking for the clock again: about 20 seconds, less around the cutoff and while the week is resolved. */
export function pollDelay(c: Clock, now: number): number {
  const stage = stageOf(c, now), close = until(c.ordersCloseAt, now), end = until(c.resolvesAt, now);
  if (stage === 'open' && close !== null && close < 80 * SECOND) return Math.min(5 * SECOND, close + 300);
  if (stage === 'closed') return Math.min(5 * SECOND, end! + 300);
  // A week takes seconds. When it takes minutes, nothing is gained by asking all the time.
  if (stage === 'resolving' && (end === null || end > -5 * MINUTE)) return 2 * SECOND;
  return 20 * SECOND;
}
