/**
 * Hired executives. Six seats, each a clerk at level 0 and raised one level at a time for a fee. A seat can be raised once in
 * `EXEC.raiseEvery` weeks. There is no top level: fee and pay grow with every level while what it adds shrinks.
 *
 * Three of them lift one span of the founder each, and with it the Complexity cap, from the moment they are raised. Everything else an
 * executive improves goes by `inForce`, the level the seat had when the week began. Executives belong to the company and leave with it.
 */
import { K } from '../data/constants.ts';
import { EXEC, EXEC_ROLES } from '../data/executives.ts';
import type { ExecEffect, ExecRole } from '../data/executives.ts';
import { revolverSpread, termsOf } from '../data/finance.ts';
import type { Grade } from '../data/finance.ts';
import { weeklyWages } from './company.ts';
import { post } from './ledger.ts';
import type { Account } from './ledger.ts';
import { terminalWages, terminalsOf } from './routes.ts';
import type { Spans } from './skills.ts';
import type { GameState } from './state.ts';
import { badChoice } from './validate.ts';

/** One seat. `raisedAt`: the week it was last raised. `inForce`: the level its effects go by, all but the lift. */
export interface ExecSeat { level: number; raisedAt: number; inForce: number }
export type Executives = Partial<Record<ExecRole, ExecSeat>>;

/** The level of a seat now. Computer-run companies have only clerks. */
export const execLevel = (s: GameState, role: ExecRole): number => (s.ai ? 0 : s.execs?.[role]?.level ?? 0);
/** How much of its most a level brings: nothing at 0, and less more with each. */
const reached = (level: number, keep: number): number => (level > 0 ? 1 - Math.pow(keep, level) : 0);

/** What a level adds to the span its seat lifts, as a part of the span. */
export const liftAt = (role: ExecRole, level: number): number => (EXEC.lifts[role] ? EXEC.liftMax * reached(level, EXEC.liftKeep) : 0);
/** What each span is multiplied by, or null while no seat lifts any. */
export function spanLifts(s: GameState): Spans | null {
  if (s.ai || !s.execs) return null;
  const out: Spans = { workforce: 1, footprint: 1, vertical: 1 };
  let any = false;
  for (const role of EXEC_ROLES) {
    const by = liftAt(role, execLevel(s, role));
    if (by > 0) { out[EXEC.lifts[role]!] += by; any = true; }
  }
  return any ? out : null;
}

/** What a seat's effect comes to at a level. */
export const effectAt = (role: ExecRole, effect: ExecEffect, level: number): number => (EXEC.effects[role][effect] ?? 0) * reached(level, EXEC.effectKeep);
/** What a seat's effect comes to this week. 0 for a clerk. */
export const execEffect = (s: GameState, role: ExecRole, effect: ExecEffect): number => (s.ai ? 0 : effectAt(role, effect, s.execs?.[role]?.inForce ?? 0));

/** What is left of a cost that a seat's effect makes smaller: exactly 1 for a clerk. */
const less = (s: GameState, role: ExecRole, effect: ExecEffect): number => 1 - execEffect(s, role, effect);
/** Of the ordinary wear of its machines and of its soil in a week, the part this company's see. */
export const machineWearOf = (s: GameState): number => less(s, 'COO', 'machineWear');
export const soilWearOf = (s: GameState): number => less(s, 'COO', 'soilWear');
/** Of the ordinary cost of a search for a deposit, the part this company pays. */
export const searchCostOf = (s: GameState): number => less(s, 'COO', 'searchCost');
/** Of the ordinary freight on what it buys and on its own goods, the part this company pays. The carriers are asked for that much less work. */
export const freightPartOf = (s: GameState): number => less(s, 'CPO', 'freight');
/** How much faster than others a new service site of this company finds customers: 0 for a clerk. */
export const fasterCustom = (s: GameState): number => execEffect(s, 'CMO', 'customerGrowth');
/** How much faster than others the places of this company that sell to households gain prestige: 0 for a clerk. It never lifts the most they can reach, nor softens the drop to a lower standard. */
export const fasterPrestige = (s: GameState): number => execEffect(s, 'CMO', 'storePrestige');
/** The credit line's interest above the base rate for this company at a grade, its own unless another is asked about. */
export const creditSpread = (s: GameState, grade: Grade | undefined = s.credit?.grade): number => revolverSpread(grade) * less(s, 'CFO', 'borrowSpread');
/** What investors take off the yearly interest they ask for a new bond of this company, in basis points, because of who keeps its books. */
export const bondRelief = (s: GameState, grade: Grade): number => termsOf(grade).bondBp * execEffect(s, 'CFO', 'borrowSpread');

/** The fee for raising a seat to this level, in cents. */
export const hiringFee = (level: number): number => Math.round(EXEC.feeBase * Math.pow(EXEC.feeGrowth, level - 1));
/** The weekly pay of a seat at this level in a company that pays these wages a week, in cents. */
export const execPayAt = (level: number, wages: number): number => (level > 0 ? Math.round(Math.max(EXEC.salaryFloor, EXEC.salaryShare * wages) * Math.pow(EXEC.salaryGrowth, level - 1)) : 0);

/** The company's weekly wages as its buildings and terminals stand. */
export const wageBill = (s: GameState): number => s.facilities.reduce((a, f) => a + weeklyWages(f), 0) + terminalsOf(s).reduce((a, t) => a + terminalWages(t), 0);
/** What all seats are paid a week at these wages. */
export const execPayroll = (s: GameState, wages = wageBill(s)): number => EXEC_ROLES.reduce((a, r) => a + execPayAt(execLevel(s, r), wages), 0);
/** The wages severance goes by: today's, or last week's if those were higher, so that sending people home first makes nobody cheaper to let go. */
const severanceWages = (s: GameState): number => Math.max(wageBill(s), s.execWeek?.wages ?? 0);
/** What is owed when a seat goes from its level down to `to`. */
export function severanceFor(s: GameState, role: ExecRole, to = 0): number {
  const wages = severanceWages(s), level = execLevel(s, role);
  return EXEC.severanceWeeks * (execPayAt(level, wages) - execPayAt(Math.min(level, to), wages));
}
/** What is owed when every seat goes. */
export const severanceOwed = (s: GameState): number => (s.ai || !s.execs ? 0 : EXEC_ROLES.reduce((a, r) => a + severanceFor(s, r), 0));

/** The first week after which a seat can be raised again. It can be now when this is not after `s.tick`. */
export const nextRaise = (s: GameState, role: ExecRole): number => (s.execs?.[role] ? s.execs[role]!.raisedAt + EXEC.raiseEvery : 0);

const dollars = (cents: number): string => `$${Math.ceil(cents / 100).toLocaleString('en-US')}`;
/** Books a cost between two weeks. What the cash does not cover becomes an overdraft. It counts for the year's tax at once, as the coming week starts from the books as they are then. */
function spend(s: GameState, account: Account, cents: number): void {
  if (!cents) return;
  const cash = Math.min(cents, Math.max(0, s.ledger.cash));
  post(s.ledger, { [account]: cents, cash: -cash, overdraft: cash - cents }, s.cf, 'operating');
  s.tax.ytdPretax -= cents;
}
/** Raises or lowers a seat by one level. The fee has to be there in cash. Severance has not: a company in trouble may always cut what it pays, and what its cash does not cover becomes an overdraft. */
export function setExecLevel(s: GameState, role: ExecRole, level: number): string | null {
  const bad = badChoice(EXEC_ROLES)(role);
  if (bad) return 'No such executive';
  if (s.ai) return 'Only a player hires executives';
  if (s.frozen) return 'The company stands still while its player is away';
  const was = execLevel(s, role);
  if (!Number.isSafeInteger(level) || level < 0 || Math.abs(level - was) !== 1) return `An executive goes up or down one level at a time. This one is at level ${was}`;
  if (level > was) {
    const wait = nextRaise(s, role) - s.tick;
    if (wait > 0) return `Each executive can be raised once a day. This one can be again in ${wait} week${wait === 1 ? '' : 's'}`;
    const fee = hiringFee(level);
    if (fee > s.ledger.cash) return `The recruiting fee is ${dollars(fee)}, and is paid in cash. The company is ${dollars(fee - Math.max(0, s.ledger.cash))} short`;
    spend(s, 'hiring', fee);
    (s.execs ??= {})[role] = { level, raisedAt: s.tick, inForce: s.execs[role]?.inForce ?? 0 };
  } else {
    spend(s, 'severance', severanceFor(s, role, level));
    const seat = s.execs![role]!;
    seat.level = level; seat.inForce = Math.min(seat.inForce, level);
  }
  return null;
}

/** At the start of a week: what was raised since the last one now has all of its effect. */
export function startExecWeek(s: GameState): void {
  for (const role of EXEC_ROLES) { const seat = s.execs?.[role]; if (seat) seat.inForce = seat.level; }
}
/** In the weekly close: pays the executives, from the wages the company has just paid. */
export function payExecutives(s: GameState, wages: number): void {
  if (s.ai || !s.execs) return;
  const pay = execPayroll(s, wages);
  s.execWeek = { wages, pay };
  if (pay) post(s.ledger, { execPay: pay, cash: -pay }, s.cf, 'operating');
}
/** The city the executives live in and spend their pay: where the company started. */
export const execCity = (s: GameState): number => s.facilities[0]?.city ?? 0;
/** Ends every seat, when the company does. What they are owed is for the caller to pay. */
export function clearExecutives(s: GameState): void { delete s.execs; delete s.execWeek; }

/**
 * The premium for control that `buyer` pays for `target`, as a part of the price: the better finance chief moves it their own way, within bounds.
 * With equals on both sides it is the ordinary one.
 */
export function controlPremiumFor(buyer: GameState, target: GameState, ordinary: number): number {
  const pull = execEffect(target, 'CFO', 'buyoutPremium') - execEffect(buyer, 'CFO', 'buyoutPremium');
  return pull === 0 ? ordinary : ordinary * Math.min(EXEC.premiumMost, Math.max(EXEC.premiumLeast, 1 + EXEC.premiumPull * pull));
}
