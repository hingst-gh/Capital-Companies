/** Whether help is on, and the offer of the tour. One of each on a page, so they stand in the module and not in either app. */
import { useSyncExternalStore } from 'react';

/** `page` explains the page that is open, `tour` walks through the whole game. */
export type HelpMode = 'off' | 'page' | 'tour';
let mode: HelpMode = 'off';
const listeners = new Set<() => void>();
const set = (next: HelpMode): void => { if (next !== mode) { mode = next; for (const f of listeners) f(); } };
const subscribe = (f: () => void): (() => void) => { listeners.add(f); return () => void listeners.delete(f); };

export const helpMode = (): HelpMode => mode;
/** Explains the page or the window that is open. */
export const openHelp = (): void => set('page');
export const closeHelp = (): void => set('off');
export const startTour = (): void => { rememberOffer('taken'); set('tour'); };
export const useHelpMode = (): HelpMode => useSyncExternalStore(subscribe, helpMode, helpMode);

// --- the offer of the tour, made once --------------------------------------------------------
// Keeps the game's working title on purpose, as the other keys do.
export const HELP_KEY = 'capital-companies-help-v1';
type Offer = 'taken' | 'declined';
/** Where nothing can be remembered, the answer still holds until the page is closed. */
let answered: Offer | null = null;
export function offerAnswered(): boolean {
  if (answered) return true;
  try { return !!(JSON.parse(localStorage.getItem(HELP_KEY) ?? '{}') as { offer?: Offer } | null)?.offer; } catch { return false; }
}
export function rememberOffer(offer: Offer): void {
  answered = offer;
  try { localStorage.setItem(HELP_KEY, JSON.stringify({ offer })); } catch { /* storage may be unavailable */ }
  for (const f of listeners) f();
}
export const useOfferAnswered = (): boolean => useSyncExternalStore(subscribe, offerAnswered, offerAnswered);
