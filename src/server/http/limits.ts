/** How often one account may ask, or with `signedOut` one network address that is not signed in (codes have tighter limits of their own, in `signIn.ts`). Counted in this process, so two servers let through twice as much. */
export type Kind = 'read' | 'order' | 'trade' | 'join' | 'signedOut';
export type Limits = Readonly<Record<Kind, number>>;
/** Requests a minute. */
export const LIMITS: Limits = { read: 120, order: 60, trade: 30, join: 10, signedOut: 60 };

const MINUTE = 60_000;
/** Counts a request. Gives 0 when it may go on, or the seconds until the next one may. */
export function rateLimiter(limits: Limits): (who: string, kind: Kind, now: number) => number {
  let minute = -1, used = new Map<string, number>();
  return (who, kind, now) => {
    const at = Math.floor(now / MINUTE), key = `${kind}:${who}`;
    if (at !== minute) { minute = at; used = new Map(); } // so it never holds more than a minute's worth
    const n = (used.get(key) ?? 0) + 1;
    if (n > limits[kind]) return Math.ceil(((at + 1) * MINUTE - now) / 1000);
    used.set(key, n);
    return 0;
  };
}
