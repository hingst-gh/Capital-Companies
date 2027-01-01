/** The order of the help, without a page to look at: which steps are shown, what comes next, and which page follows. */
import type { HelpApp, HelpPage, HelpStep } from './types.ts';

/** The steps to walk through: those of this app that were found, or that have something to say when they are not. */
export const shownSteps = (page: HelpPage, app: HelpApp, found: (step: HelpStep) => boolean): HelpStep[] =>
  page.steps.filter((s) => (!s.only || s.only === app) && (found(s) || s.missing !== undefined));

/** The step after or before the chosen one. Null, the page's introduction, comes before the first. 'end' is past the last. */
export function stepFrom(shown: HelpStep[], chosen: string | null, by: 1 | -1): string | null | 'end' {
  const at = chosen === null ? -1 : shown.findIndex((s) => s.id === chosen), to = at + by;
  return to >= shown.length ? 'end' : to < 0 ? null : shown[to].id;
}

const TAB = /^(brief|ops|mkts|fin|me)(\/|$)/;
/** Whether the page can be reached with the tabs alone. The pages behind a row or a button are explained while they are open. */
export const byTabs = (key: string): boolean => TAB.test(key);
/** The pages after this one in the walk through the whole game. None after a page that the tabs do not lead to. */
export function pagesAfter(pages: HelpPage[], key: string, app: HelpApp): HelpPage[] {
  const chain = pages.filter((p) => byTabs(p.key) && (!p.only || p.only === app)), at = chain.findIndex((p) => p.key === key);
  return at < 0 ? [] : chain.slice(at + 1);
}

/** Whether a window with this title, and this small text beside it, is the one meant. */
export function windowFits(patterns: string[], title: string, cue: string): boolean {
  return patterns.some((p) => {
    const [text, want] = p.startsWith('cue:') ? [cue, p.slice(4)] : [title, p], has = text.trim().toLowerCase(), w = want.trimEnd().toLowerCase();
    return w.startsWith('…') ? has.endsWith(w.slice(1)) : has.startsWith(w);
  });
}

export interface Box { left: number; top: number; width: number; height: number }
/** The box a tap falls in. Of boxes inside each other, the smallest. */
export function boxAt<T extends Box>(boxes: T[], x: number, y: number): T | null {
  const hit = boxes.filter((b) => x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height);
  return hit.sort((a, b) => a.width * a.height - b.width * b.height)[0] ?? null;
}
