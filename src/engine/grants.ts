/**
 * What the government keeps ready to help one player start again. Each account has a reserve of its own, so nobody can use up another's. A
 * grant comes out of it, money paid back goes into it, and it fills up again over the weeks: the slower the more the player drew lately.
 * Full or never touched is no record at all. Time is the tick number.
 *
 * This module must not import `progression.ts` or `tick.ts`.
 */
import { K } from '../data/constants.ts';
import { F } from '../data/finance.ts';
import type { GameState } from './state.ts';

export interface GrantRecord {
  /** Cents the reserve lacked at `tick`, and the cents drawn lately, which are forgotten evenly over `K.grantForgetTicks` for each full reserve. */
  missing: number; recent: number; tick: number;
}
export interface GrantReserveView {
  /** What the reserve holds now, in cents, and the ticks until it is full if nothing more is drawn. */
  now: number; fullIn: number;
  /** The same right after the restart looked at. */
  after: number; fullInAfter: number;
}
type Account = GameState['account'];

/** Ticks an empty reserve takes to fill up: the basic time for what one full grant leaves, twice that after two, four times after three. */
const fillTicks = (recent: number): number => K.grantRefillTicks * Math.pow(2, Math.max(0, recent / F.restartWealth - 1));
/** The record as it is at this tick. */
function recordAt(account: Account, tick: number): GrantRecord {
  const r = account?.grants;
  if (!r) return { missing: 0, recent: 0, tick };
  const weeks = Math.max(0, tick - r.tick);
  return { missing: Math.max(0, r.missing - Math.floor((F.restartWealth * weeks) / fillTicks(r.recent))), recent: Math.max(0, r.recent - Math.floor((F.restartWealth * weeks) / K.grantForgetTicks)), tick };
}
const left = (r: GrantRecord): number => F.restartWealth - r.missing;
/** Ticks from `tick` until what this record lacks has come back. */
const fullIn = (r: GrantRecord, tick: number): number => Math.max(0, Math.ceil((r.missing * fillTicks(r.recent)) / F.restartWealth) - (tick - r.tick));
const paidBack = (r: GrantRecord, n: number): GrantRecord => ({ ...r, missing: Math.max(0, r.missing - n), recent: Math.max(0, r.recent - n) });
const drawn = (r: GrantRecord, n: number): GrantRecord => ({ ...r, missing: r.missing + n, recent: r.recent + n });
function keep(s: GameState, r: GrantRecord): void {
  const account = (s.account ??= { wipes: 0 });
  if (r.missing || r.recent) account.grants = r; else delete account.grants;
}

/** The same reserve in a world whose clock stands at `to` and not at `from`: it holds what it held, and fills up from there. Null when nothing is left to remember. */
export function reserveMoved(r: GrantRecord, from: number, to: number): GrantRecord | null {
  const now = recordAt({ wipes: 0, grants: r }, from);
  return now.missing || now.recent ? { ...now, tick: to } : null;
}
/** What the reserve holds for this player now. */
export const grantReserve = (s: GameState): number => left(recordAt(s.account, s.tick));
/** What a restart would bring that pays `back` into the reserve and then asks for `need`. Changes nothing. */
export function grantOffer(s: GameState, back: number, need: number): { grant: number; reserve: GrantReserveView } {
  const was = recordAt(s.account, s.tick), then = paidBack(was, back), grant = Math.min(Math.max(0, need), left(then)), end = drawn(then, grant);
  return { grant, reserve: { now: left(was), fullIn: fullIn(s.account?.grants ?? was, s.tick), after: left(end), fullInAfter: back || grant ? fullIn(end, s.tick) : fullIn(s.account?.grants ?? was, s.tick) } };
}
/** Ticks until the reserve can give all of `need` to a restart that first pays `back` into it, if nothing else is drawn or paid back. 0 when it can now. `need` is at most a full grant. */
export function grantWait(s: GameState, back: number, need: number): number {
  const r = s.account?.grants, has = (n: number): number => left(paidBack(recordAt(s.account, s.tick + n), back));
  if (!r || has(0) >= need) return 0;
  // What still has to come back, counted from the record as it was written. The loop settles the last tick exactly.
  let n = Math.max(1, Math.ceil(((r.missing - back - (F.restartWealth - need)) * fillTicks(r.recent)) / F.restartWealth) - (s.tick - r.tick) - 1);
  while (has(n) < need) n++;
  return n;
}
/** Takes up to `need` out of the reserve and returns what there was. */
export function drawGrant(s: GameState, need: number): number {
  const r = recordAt(s.account, s.tick), grant = Math.min(Math.max(0, need), left(r));
  if (grant) keep(s, drawn(r, grant));
  return grant;
}
/** Money the government got back refills the reserve, never past full. */
export function repayGrant(s: GameState, n: number): void { if (n > 0 && s.account?.grants) keep(s, paidBack(recordAt(s.account, s.tick), n)); }
