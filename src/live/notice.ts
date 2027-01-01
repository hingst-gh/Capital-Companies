/** Where a line of the brief leads: the place where it can be put right. The same rules as in the sandbox (`src/app/App.tsx`, openException). No React here. */
import type { Jump } from './screens/Fin.tsx';
import type { PlayerView } from './types.ts';

export type Notice = PlayerView['me']['notices'][number];
/** `row` is the row of FUNDING that is open first. */
export type Place = Exclude<Jump, { fin: unknown }> | { fin: 'FUNDING' | 'TAX'; row?: string } | { ops: 'STOCK'; chosen: string };

/** Lines whose fix is the limit on what automations may borrow. */
export const aboutAutoCredit = (e: Notice): boolean => e.role === 'CFO' && /^(Buying cut|Automations have used)/.test(e.text);
/** Lines about the targets that stores and services hold stock to. */
const aboutStock = (e: Notice): boolean => /^(Starting stock targets set|Ran out, and the target|More stock than sells)/.test(e.text);
/** Surveys, offers and empty land are looked after on the land screen. */
const aboutLand = (e: Notice): boolean => /^(Survey (found|of|finds)|Idle |The city took back)/.test(e.text);

export function placeOf(v: PlayerView, e: Notice): Place {
  if (e.listing !== undefined) return { ops: 'STOCK', chosen: `used:${e.listing}` };
  if (e.facilityId !== undefined && v.me.facilities.some((f) => f.id === e.facilityId)) return { site: e.facilityId };
  if (aboutAutoCredit(e)) return { fin: 'FUNDING', row: 'auto' };
  if (aboutStock(e)) return { ops: 'STOCK' };
  if (e.role === 'CFO') return { fin: e.text.includes('tax') ? 'TAX' : 'FUNDING' };
  return { ops: aboutLand(e) ? 'LAND' : 'PRICES' };
}
