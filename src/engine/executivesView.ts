/** What a player is shown about the executives: one row for each seat, and what raising or lowering one would change. */
import { EXEC, EXEC_ROLES } from '../data/executives.ts';
import type { ExecEffect, ExecRole } from '../data/executives.ts';
import { complexity, weeklyWages } from './company.ts';
import { effectAt, execLevel, execPayAt, execPayroll, hiringFee, liftAt, nextRaise, setExecLevel, severanceFor, wageBill } from './executives.ts';
import { tryOn } from './realm.ts';
import type { GameState } from './state.ts';

/** A figure this week, from the next week on with the level the seat has now, with one level more, and with one less (0 for a clerk). */
export interface ExecFigure { now: number; soon: number; next: number; less: number }
export interface ExecRow {
  role: ExecRole; title: string; level: number;
  /** What it is paid a week, and would be with one level more, at today's wages. */
  pay: number; nextPay: number; lessPay: number;
  /** The fee for the next level, and what is owed for giving one up. */
  fee: number; severance: number;
  /** Weeks until it can be raised again: 0 when it can be now. */
  wait: number;
  /** The span that it lifts, and how much of it. Counts at once. Null for the three that lift none. */
  lift: { span: 'workforce' | 'footprint' | 'vertical'; now: number; next: number; less: number } | null;
  effects: ({ id: ExecEffect } & ExecFigure)[];
}
export interface ExecView { seats: ExecRow[]; /** A week, for all of them. */ pay: number }

/** An effect as a player reads it: a part of what it changes. For the premium in a takeover that is the part it takes off one for a company that has no finance chief. */
function figure(role: ExecRole, effect: ExecEffect, level: number): number {
  const e = effectAt(role, effect, level);
  return effect === 'buyoutPremium' ? Math.min(1 - EXEC.premiumLeast, EXEC.premiumPull * e) : e;
}
export function execView(s: GameState): ExecView {
  const wages = wageBill(s);
  return {
    pay: execPayroll(s, wages),
    seats: EXEC_ROLES.map((role) => {
      const level = execLevel(s, role), inForce = s.execs?.[role]?.inForce ?? 0, span = EXEC.lifts[role];
      return {
        role, title: EXEC.titles[role], level, pay: execPayAt(level, wages), nextPay: execPayAt(level + 1, wages), lessPay: execPayAt(Math.max(0, level - 1), wages), fee: hiringFee(level + 1), severance: level > 0 ? severanceFor(s, role, level - 1) : 0,
        wait: Math.max(0, nextRaise(s, role) - s.tick), lift: span ? { span, now: liftAt(role, level), next: liftAt(role, level + 1), less: liftAt(role, Math.max(0, level - 1)) } : null,
        effects: (Object.keys(EXEC.effects[role]) as ExecEffect[]).map((id) => ({ id, now: figure(role, id, inForce), soon: figure(role, id, level), next: figure(role, id, level + 1), less: figure(role, id, Math.max(0, level - 1)) })),
      };
    }),
  };
}

/** What a new level would change. `admin`: what overhead costs a week on the wages of the buildings. The load is the same before and after. */
export interface ExecPreview { refusal: string | null; /** The fee, or the severance. */ cost: number; cash: number; cashAfter: number; payBefore: number; payAfter: number; load: number; capBefore: number; capAfter: number; adminBefore: number; adminAfter: number }
export function execPreview(s: GameState, role: ExecRole, level: number): ExecPreview {
  const was = execLevel(s, role), at = (c: GameState) => { const x = complexity(c); return { load: x.total, cap: x.cap, admin: Math.round(x.adminRate * c.facilities.reduce((a, f) => a + weeklyWages(f), 0)), pay: execPayroll(c) }; };
  const before = at(s), refusal = tryOn(s, (c) => setExecLevel(c, role, level)), steps = EXEC_ROLES.includes(role) && Math.abs(level - was) === 1 && level >= 0, cost = !steps ? 0 : level > was ? hiringFee(level) : severanceFor(s, role, level);
  // Also shown while the money is not there yet: the level is put in by hand.
  const after = steps && !s.ai ? tryOn(s, (c) => { (c.execs ??= {})[role] = { level, raisedAt: c.tick, inForce: 0 }; return at(c); }) : before;
  return { refusal, cost, cash: s.ledger.cash, cashAfter: s.ledger.cash - cost, payBefore: before.pay, payAfter: after.pay, load: before.load, capBefore: before.cap, capAfter: after.cap, adminBefore: before.admin, adminAfter: after.admin };
}
