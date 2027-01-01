/** What only the live app's layout for wide screens has: the desk, and two tables of BRIEF. The steps are found only where that is drawn, so elsewhere they are skipped. */
import type { HelpStep } from '../types.ts';

const WEEK: HelpStep = { id: 'desk-week', title: 'The week', at: ['.desk .week'], only: 'live',
  what: 'How long orders for this week are still taken, and when the week is worked out. The bar fills as the week goes by.',
  why: 'There is nothing to tap. An order sent after the close is not lost: it counts for the week that follows.' };
const WAITS: HelpStep = { id: 'desk-waiting', title: 'Waiting orders', at: ['.desk .waits'], only: 'live',
  what: 'What you have ordered or changed and is not carried out yet. A line in amber says why an order would be refused as things stand.',
  why: 'Tap CANCEL to take an order back before the week closes. Nothing is paid for an order that is taken back.' };
const NEEDS: HelpStep = { id: 'desk-needs', title: 'Needs you', at: ['.desk .needs'], only: 'live',
  what: 'The exceptions of BRIEF in short, worst first, each with the officer who reports it.',
  why: 'Tap a line to go straight to the place where it can be put right, from any page. BRIEF has the explanation of each.' };
const PAST: HelpStep = { id: 'desk-done', title: 'Done with', at: ['.desk .past'], only: 'live',
  what: 'Your latest orders that are settled, and what came of each.',
  why: 'There is nothing to tap. A line in amber was refused, and says why, so that it can be ordered again in another way.' };
const CASH: HelpStep = { id: 'desk-cash', title: 'Cash', at: ['.desk .cash'], only: 'live',
  what: 'The cash the company has now and how it changed since last week. While tax is due, it also shows what is left once that is paid.',
  why: 'There is nothing to tap. It stays in sight on every page, as most of what you order is paid out of it.' };

const BUILDINGS: HelpStep = { id: 'wide-buildings', title: 'Our buildings', at: ['sec:Our buildings'], only: 'live',
  what: 'Each building with how fully it is used, the condition of its machines or soil, and what it added to profit in the last closed month.',
  why: 'Tap a line to open the page of that building, where its staff, machines and supplies are set.' };
const GOODS: HelpStep = { id: 'wide-goods', title: 'Our goods', at: ['sec:Our goods'], only: 'live',
  what: 'What the company makes and what it buys: the market price, how that moved in a week, and our own price beside it.',
  why: 'The lines are there to read. Asking far more than the market sells less, and a low limit on a purchase can leave a building short.' };

/** Beside BRIEF, which lists the exceptions itself, the desk shows what is done with instead. */
export const WIDE_BRIEF: HelpStep[] = [BUILDINGS, GOODS, WEEK, WAITS, PAST, CASH];
export const DESK: HelpStep[] = [WEEK, WAITS, NEEDS, CASH];
