/** Whether a new building can be kept running once it opens: the cash a build leaves, against what the building's first weeks cost. It warns and refuses nothing. */
import { K } from '../data/constants.ts';
import type { Estimate } from './company.ts';
import { customPace } from './company.ts';
import { autoCreditView } from './screens.ts';
import type { GameState } from './state.ts';

/** All in whole cents but `weeks`. */
export interface OpeningCash {
  /** How many of its first weeks are counted (`K.stockOpeningWeeks`). */
  weeks: number;
  /** Company cash right after the build. */
  cashLeft: number;
  /** What automations may still draw on the credit line then, under the player's own limit. */
  credit: number;
  /** Its machines, bought once it is open. */
  machines: number;
  /** Inputs at today's offers and wages for those weeks, and for a store the goods it opens with. */
  cost: number;
  /** What cash and that credit do not cover of the machines and the first weeks. 0 when they do. */
  short: number;
}
/** `after`: the company with the build already booked. `e`: the estimate of that building. Sales of those weeks are not counted, as nobody can promise them. */
export function openingCash(after: GameState, e: Estimate): OpeningCash {
  const weeks = K.stockOpeningWeeks, { growth, start } = customPace(after);
  // A service whose customers build up uses inputs for the work it finds. Its crew is paid in full from the first week.
  let work = 0;
  for (let week = 0, share = 0; week < weeks; week++) { share = e.opening ? Math.min(1, share * growth + start) : 1; work += share; }
  const cashLeft = after.ledger.cash, credit = autoCreditView(after).left, machines = Math.round(e.machines), cost = Math.round(e.materials * work + e.wages * weeks + (e.stock ?? 0));
  return { weeks, cashLeft, credit, machines, cost, short: Math.max(0, machines + cost - Math.max(0, cashLeft) - credit) };
}
