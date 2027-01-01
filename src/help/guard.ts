/** While help is on, a tap explains and does nothing else. Scrolling stays as it is, and so do the tabs: those only show another page. */
import { OURS, WAYS, isOurPress } from './find.ts';

const TAPS = ['click', 'dblclick', 'auxclick', 'contextmenu', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'submit', 'beforeinput'] as const;
/** What still works: the help itself, its button, and the tabs. */
export const passes = (target: EventTarget | null): boolean => isOurPress(target) || !!(target as Element | null)?.closest?.(`${OURS}, ${WAYS}`);

export interface Guarded { tapped: (x: number, y: number) => void; /** A tab was pressed, which goes through. */ passed: (x: number, y: number) => void; close: () => void; /** Tab: to the next control that works, or the one before. */ move: (by: 1 | -1) => void }
/** Handles one event. Nothing that is stopped here reaches the game, whose own handlers all stand further in. */
export function guard(e: Event, to: Guarded): void {
  const stop = (): void => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (e.type === 'keydown' || e.type === 'keyup') {
    const { key, shiftKey } = e as KeyboardEvent;
    // A window of the game closes on Escape too, and the live one keeps Tab to itself. Neither may hear of it.
    if (key === 'Escape') { stop(); if (e.type === 'keydown') to.close(); return; }
    if (key === 'Tab') { stop(); if (e.type === 'keydown') to.move(shiftKey ? -1 : 1); return; }
    if (passes(e.target)) return;
    const el = e.target as Element | null;
    if (key === 'Enter' || key === ' ' || el?.closest?.('input, textarea, select, [contenteditable]')) stop();
    return;
  }
  const { clientX: x, clientY: y } = e as MouseEvent;
  // A press by the keyboard, or by the help itself on its way to another page, has no place on the screen.
  if (passes(e.target)) { if (e.type === 'click' && (e as MouseEvent).detail > 0) to.passed(x, y); return; }
  // A touch is not prevented, only kept from the page: preventing it would stop the scrolling.
  if (e.type.startsWith('touch') || e.type.startsWith('pointer')) { e.stopImmediatePropagation(); return; }
  stop();
  if (e.type === 'click') to.tapped(x, y);
}
/** Listens ahead of everything on the page, until the returned function is called. */
export function watchTaps(on: Pick<Window, 'addEventListener' | 'removeEventListener'>, to: Guarded): () => void {
  const hear = (e: Event): void => guard(e, to), types = [...TAPS, 'keydown', 'keyup'], how = { capture: true, passive: false };
  for (const t of types) on.addEventListener(t, hear, how);
  return () => { for (const t of types) on.removeEventListener(t, hear, how); };
}
