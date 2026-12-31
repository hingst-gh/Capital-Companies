/**
 * Paying for something the company buys at once, between two ticks. It pays in cash. The credit line is used only as far as the player
 * says for that purchase, so that nobody gets into debt without being asked: a purchase that cash does not cover is refused with the
 * amount it is short, and goes through when the order comes again with that much credit allowed.
 *
 * A bond cannot help here: it is sold in the week's market, with its own terms. `canIssueBond` only tells a screen whether to offer it.
 */
import { F } from '../data/finance.ts';
import { bondQuote, callBond as callFromFunds, callQuote, floorBpOf } from './bonds.ts';
import { creditAvailable, creditLimit, debtRoom } from './company.ts';
import { post } from './ledger.ts';
import type { GameState } from './state.ts';
import { badCredit, badFields } from './validate.ts';

/** `credit`: the most to draw from the credit line for this purchase, in whole cents. Without it only cash is spent. */
export interface Paying { credit?: number }
/** What is wrong with the credit an order allows, or null. */
export const badPaying = (o: unknown): string | null => badFields(o, { credit: badCredit });

/** What a purchase needs beyond cash and what there is to cover it. */
export interface Funds {
  /** Cents that cash does not cover, and cents left on the credit line. */
  cashShort: number; creditAvailable: number;
  /** Whether investors would buy a bond of this company today. It would bring the money in, but only as a separate step. */
  canIssueBond: boolean;
}
export interface PayCheck extends Funds {
  ok: boolean;
  /** Cents that would be drawn: what is short, never more than was allowed or than there is. 0 when the purchase is refused. */
  creditUsed: number;
  /** Why it cannot be paid for, or null. */
  refusal: string | null;
}

const dollars = (cents: number): string => `$${Math.ceil(cents / 100).toLocaleString('en-US')}`;
export function shortOf(cost: number): string { return `Not enough cash or credit: needs ${dollars(cost)}`; }
/** The sentence for a purchase that more credit would pay for. */
export const askForCredit = (short: number, credit: number, more = ''): string => `Short ${dollars(short)} of cash. Use ${dollars(credit)} from the credit line${more}, or raise money first.`;

/** Whether the smallest bond at the lowest coupon investors take could be sold now. */
export function canIssueBond(s: GameState): boolean {
  const termTicks = F.bondTerms[0];
  return !s.ai && bondQuote(s, { face: F.bondMin, termTicks, couponBp: floorBpOf(s, termTicks), mode: 'partial' }).error === null;
}
function check(s: GameState, cost: number, credit: number, line: number): Omit<PayCheck, 'canIssueBond'> {
  const cashShort = Math.max(0, cost - s.ledger.cash);
  const refusal = cashShort === 0 ? null : cashShort > line ? shortOf(cost) : cashShort > credit ? askForCredit(cashShort, cashShort) : null;
  return { ok: refusal === null, cashShort, creditAvailable: line, creditUsed: refusal === null ? cashShort : 0, refusal };
}
/** Whether the company can pay this many cents now, with this much credit allowed. Changes nothing. */
export function payCheck(s: GameState, cost: number, credit = 0): PayCheck {
  return { ...check(s, cost, credit, creditAvailable(s)), canIssueBond: canIssueBond(s) };
}
/** Makes sure an amount is in cash, drawing what is missing and no more on the credit line as far as `credit` allows. Returns why it cannot, with nothing drawn, or null. */
export function pay(s: GameState, cost: number, credit = 0): string | null {
  if (cost <= s.ledger.cash) return null;
  const { refusal, creditUsed } = check(s, cost, credit, creditAvailable(s));
  if (creditUsed > 0) post(s.ledger, { cash: creditUsed, revolver: -creditUsed }, s.cf, 'financing');
  return refusal;
}
/** Leave to use all that is left on the credit line, for scripted players and tests. */
export const wholeLine = (s: GameState): { credit: number } => ({ credit: creditAvailable(s) });

/** What repaying one of our bonds early would need. Paying the face back frees its own room under the debt limit. Null when there is no such bond. */
export function callCheck(s: GameState, id: number, credit = 0): PayCheck | null {
  const q = callQuote(s, id);
  if (!q) return null;
  const line = Math.max(0, Math.min(creditLimit(s) + s.ledger.revolver, debtRoom(s) + q.principal));
  return { ...check(s, q.total, credit, line), canIssueBond: canIssueBond(s) };
}
/** Repays a whole issue early (see bonds.ts), from cash and as much of the credit line as the player allows. `realm` is the state that holds every company, when that is not the issuer. */
export function callBond(s: GameState, id: number, opts: Paying = {}, realm = s): string | null {
  const refusal = badPaying(opts) ?? callCheck(s, id, opts.credit)?.refusal;
  return refusal ?? callFromFunds(s, id, realm);
}
