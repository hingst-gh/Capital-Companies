/**
 * Freezing the company of a player who stays away, and waking it when they are back. The server decides when; only it may call these.
 *
 * A frozen company stands still. It makes, buys, sells and hires nothing, so it pays no wages, and nothing that running it would cost comes
 * due: no overhead, upkeep, wear, depreciation, property tax or rent. Building works, courses and the year an empty plot may stand idle wait
 * too. The calendar goes on: months are closed with the same figures, and a year's tax becomes a bill whose weeks of grace wait for the
 * player. Interest on bonds it holds still comes in, and is taxed. Survey finds go on the public list (`surveyStep`).
 */
import { lanesOf } from './carriers.ts';
import { debtOf, keyOf } from './credit.ts';
import { pretaxIncome } from './ledger.ts';
import { accrueIncomeTax, closeMonth, closeTaxYear } from './periods.ts';
import { companyById } from './realm.ts';
import type { World } from './realm.ts';
import { terminalsOf } from './routes.ts';
import { isPublic } from './shares.ts';
import type { GameState } from './state.ts';
import { surveyStep } from './survey.ts';

type Result = string | null;

/** Why a company has to go on without its player, or null. Others depend on it: those who own a part of it, lent to it, or ship over its lanes. */
export const freezeRefusal = (c: GameState): string | null => c.ai ? 'Only a player\'s company can be frozen'
  : c.frozen ? 'The company is frozen already'
  : isPublic(c) ? 'It has outside shareholders'
  : debtOf(c) !== 0 ? 'It has debts'
  : lanesOf(c).length || terminalsOf(c).length ? 'Others use its freight lanes and terminals'
  : c.early || c.ahead ? 'It has traded since the last week, which has to be counted first'
  : null;

/** Freezes a company from the coming week on. */
export function freezeCompany(w: World, companyId: string): Result {
  const c = companyById(w, companyId);
  if (!c) return 'No such company';
  const refused = freezeRefusal(c);
  if (refused) return refused;
  // Nobody has bought a bond that is still on offer, and nobody may now: it would be a debt.
  const book = (w as GameState).capital;
  if (book?.offers?.length) book.offers = book.offers.filter((o) => o.issuer !== keyOf(c));
  c.frozen = true;
  return null;
}
/** Lets a frozen company go on from the coming week, where it stopped. */
export function wakeCompany(w: World, companyId: string): Result {
  const c = companyById(w, companyId);
  if (!c) return 'No such company';
  if (!c.frozen) return 'The company is not frozen';
  delete c.frozen;
  return null;
}

/** A week of a frozen company, in place of everything the tick does with the others. */
export function frozenWeek(c: GameState, tick: number): void {
  const before = pretaxIncome(c.ledger);
  c.flows = {};
  c.exceptions = [{ level: 'info', role: 'COO', text: 'The company is frozen', note: 'You were away for a long time, so it stands still. It goes on with the week after you come back.' }];
  surveyStep(c);
  for (const p of c.plots ?? []) p.since++;
  accrueIncomeTax(c, before);
  c.tick = tick;
  closeTaxYear(c, tick);
  closeMonth(c, tick);
}
