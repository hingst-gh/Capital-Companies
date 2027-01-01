/** The desktop layout: when it is on, and what its keys do. Below `DESKTOP` pixels the page is the phone's, and nothing here acts. The styles are in `desktop.css`. */
import { useEffect, useSyncExternalStore } from 'react';

/** As in `desktop.css`: where the layout starts, and where the centre has room for more columns. */
export const DESKTOP = 1024, ROOMY = 1280, LARGE = 1440;
const query = (from: number): MediaQueryList | null => (typeof matchMedia === 'function' ? matchMedia(`(min-width: ${from}px)`) : null);
const watch = (from: number) => (told: () => void): (() => void) => { const q = query(from); q?.addEventListener('change', told); return () => q?.removeEventListener('change', told); };
const desktop = watch(DESKTOP), roomy = watch(ROOMY), large = watch(LARGE);
/** Whether the window is wide enough for the desktop layout. */
export const useDesktop = (): boolean => useSyncExternalStore(desktop, () => query(DESKTOP)?.matches ?? false, () => false);
export const useRoomy = (): boolean => useSyncExternalStore(roomy, () => query(ROOMY)?.matches ?? false, () => false);
/** The least width of a table in the centre, in pixels: the page without the right column and the margins. */
export const roomOf = (width: number): number => (width >= LARGE ? 972 : width >= ROOMY ? 812 : 632);
export function useRoom(): number { const more = useSyncExternalStore(large, () => query(LARGE)?.matches ?? false, () => false), some = useRoomy(); return roomOf(more ? LARGE : some ? ROOMY : DESKTOP); }
/** What the player does to a row, in words. */
export const useTap = (): 'Click' | 'Tap' => (useDesktop() ? 'Click' : 'Tap');

export interface Pressed { key: string; /** With Ctrl, Alt or the command key. */ held: boolean; /** The focus is where text is typed. */ typing: boolean; /** A window lies over the page. It closes itself on Escape. */ window: boolean; /** A panel is docked, or the sign-in settings are open. */ panel: boolean }
/** What a key does on a desktop: the number of a main tab from 0, closing the panel, or nothing. */
export function keyAct({ key, held, typing, window, panel }: Pressed): number | 'close' | null {
  if (held || window) return null;
  if (key === 'Escape') return panel ? 'close' : null;
  return !typing && /^[1-5]$/.test(key) ? Number(key) - 1 : null;
}

const TYPED = 'textarea, select, [contenteditable], input:not([type=checkbox], [type=radio], [type=button])';
/** Presses the buttons that a mouse would, so that a key can do nothing a click cannot. */
function press(e: KeyboardEvent): void {
  const app = document.querySelector('.app.live'), at = e.target instanceof Element ? e.target : null;
  // While help is on, its own keys count and no other.
  if (app?.hasAttribute('data-help-on')) return;
  // A panel under an open company page is not shown, and has no place on the page.
  const shut = app && [...app.querySelectorAll<HTMLElement>('.dock .dh button[aria-label="Close"], .door-set .bar-top button')].filter((b) => b.offsetParent !== null).pop();
  const act = e.defaultPrevented || e.repeat ? null : keyAct({ key: e.key, held: e.ctrlKey || e.altKey || e.metaKey, typing: !!at?.closest(TYPED), window: !!app?.querySelector('.sheet'), panel: !!shut });
  if (act === null) return;
  // Here it ends: a window that the click opens would take the same key for its own.
  e.preventDefault(); e.stopPropagation();
  if (act === 'close') shut!.click(); else app!.querySelectorAll<HTMLElement>('.top .nav button')[act]?.click();
}
/** Escape closes the docked panel, and 1 to 5 open the main tabs. It listens before the windows do, so that it still sees the window that the same key closes. */
export function useKeys(on: boolean): void {
  useEffect(() => { if (!on) return; window.addEventListener('keydown', press, true); return () => window.removeEventListener('keydown', press, true); }, [on]);
}
