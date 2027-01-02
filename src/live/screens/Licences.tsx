/** The royalty we ask for licences on our research, on a lab's page and in the list under SITES. The rest of what is said of licences is in `src/research`. */
import { Step } from '../controls.tsx';
import { money, price, qty } from '../format.ts';
import { SETTINGS, stepOf } from '../setting.ts';
import type { PlayerView } from '../types.ts';
import { offeredNotes } from '../../research/parts.tsx';
import type { Writes } from '../../research/parts.tsx';

export const WRITE: Writes = { money: (c) => money(c), price: (c) => price(c), units: (n) => qty(n) };
/** Where the first tap on a royalty starts: one step. */
export const royaltyStart = (v: PlayerView, id: string): number | null => stepOf(v, SETTINGS.royalty(id), null) ?? null;

export function RoyaltyStep({ v, id, name = 'Royalty for a license', idle }: { v: PlayerView; id: string; name?: string; idle?: boolean }) {
  const x = v.me.licences.offered[id], quality = (v.me.research as Partial<PlayerView['me']['research']>)[id]?.quality ?? 0;
  return <div data-help="licence-royalty"><Step v={v} idle={idle || (!x.ready && x.royalty === null)} of={SETTINGS.royalty(id)} name={name} show={price} typed={100} max={x.most ?? undefined} start={royaltyStart(v, id)} clear="stop offering" notes={offeredNotes(x, quality, WRITE)} /></div>;
}
