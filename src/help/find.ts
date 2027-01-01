/** Finds things on the screen: which page or window is open, and where a step is. Both apps draw the same class names, so neither has to help. */
import type { Anchor, HelpPage } from './types.ts';
import { windowFits } from './walk.ts';
import type { Box } from './walk.ts';

/** What the help itself draws. It is never explained, and never blocked. */
export const OURS = '[data-help-layer]';
/** An example of the tour lies over the page. It is explained like a page, and is never taken for one. */
export const EXAMPLE = '[data-help-example]';
/** The tabs of a tab. The sandbox draws those of MKTS at the top, out of ordinary buttons, and marks them. */
const SUB_ROW = '.subnav, [data-help-nav]';
export const WAYS = '.nav button, .subnav button, [data-help-nav] button, .help-btn';
/** Pages that lie over the tab they were opened from, by something only they have. */
export const MARKS: [selector: string, key: string][] = [['.door-set', 'sign-in'], ['.frozen', 'frozen'], ['.co-head', 'company'], ['[aria-label="Back to sites"]', 'building']];

export const isVisible = (el: Element): boolean => el.getClientRects().length > 0;
const all = (root: ParentNode, selector: string): Element[] => {
  const within = (root as Partial<Element>).closest?.(EXAMPLE) ?? null;
  return [...root.querySelectorAll(selector)].filter((el) => isVisible(el) && !el.closest(OURS) && el.closest(EXAMPLE) === within);
};
const last = <T,>(xs: T[]): T | null => xs[xs.length - 1] ?? null;
const textOf = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

// --- which page ------------------------------------------------------------------------------
/** The chosen tab and sub-tab: 'ops/PRICES', or 'brief' where there are no sub-tabs. The number beside a tab's name is not part of it. */
export function tabKey(app: ParentNode): string {
  const tab = /^[a-z]+/i.exec(textOf(all(app, '.nav button.on')[0]))?.[0].toLowerCase() ?? '', sub = subTab(app);
  return sub ? `${tab}/${sub}` : tab;
}
const subTabs = (app: ParentNode): Element[] => all(app, SUB_ROW.split(', ').map((r) => r + ' button').join(', '));
const subTab = (app: ParentNode): string => textOf(last(all(app, SUB_ROW).flatMap((row) => all(row, 'button.on'))));

export interface Place { key: string; /** Where its steps are looked for. */ root: ParentNode; /** A window lies over everything else. */ window: boolean }
/** What the player is looking at. An open window comes first, then a page that says what it is, then the tabs. */
export function placeOf(app: ParentNode, pages: HelpPage[]): Place {
  const sheet = last(all(app, '.sheet'));
  if (sheet) {
    const said = last(all(sheet, '[data-help-page]'))?.getAttribute('data-help-page');
    const head = sheet.querySelector('.wh'), title = textOf(head ? head.querySelector('h2') : sheet.querySelector('.lbl')), cue = textOf(head?.querySelector('span'));
    return { key: said ?? pages.find((p) => p.window && windowFits(p.window, title, cue))?.key ?? 'window', root: sheet, window: true };
  }
  const open = last(all(app, '[data-help-page]').filter((el) => !el.closest('.sheet'))), mark = MARKS.find(([selector]) => all(app, selector).length > 0);
  const key = open?.getAttribute('data-help-page') ?? mark?.[1];
  if (!key) return { key: tabKey(app), root: app, window: false };
  // A page with tabs of its own may have a text for each of them.
  const own = `${key}/${subTab(app)}`;
  return { key: pages.some((p) => p.key === own) ? own : key, root: app, window: false };
}

// --- where a step is -------------------------------------------------------------------------
const HEAD = '.sec, .co-sec, .grp, .dh, .wh';
/** From a heading down to the next one, or to the end of what holds both. */
function section(root: ParentNode, title: string): Element[] | null {
  const want = title.trim().toLowerCase(), heads = all(root, 'h2, .grp').map((el) => ({ el, text: textOf(el).toLowerCase() }));
  const head = (heads.find((h) => h.text === want) ?? heads.find((h) => h.text.startsWith(want)))?.el;
  if (!head) return null;
  const first = head.closest(HEAD) ?? head, out = [first];
  for (let el = first.nextElementSibling; el; el = el.nextElementSibling) {
    if (el.matches(`.sheet, ${OURS}`)) continue;
    if (el.matches(HEAD + ', h2') || el.querySelector(HEAD + ', h2')) break;
    if (isVisible(el)) out.push(el);
  }
  return out;
}
/** What the first anchor that finds anything has found, in the order of the page. */
export function findAnchor(root: ParentNode, at: Anchor[]): Element[] | null {
  for (const a of at) {
    const [, kind, rest] = /^(help|sec|text|tab|row):([^]*)$/.exec(a) ?? [], want = rest?.trim().toLowerCase() ?? '';
    if (kind === 'sec') { const found = section(root, rest); if (found) return found; continue; }
    if (kind === 'tab' || kind === 'row') {
      const hit = kind === 'tab' ? subTabs(root).find((el) => textOf(el).toLowerCase() === want) : all(root, 'tbody tr').find((el) => textOf(el).toLowerCase().startsWith(want));
      if (hit) return [hit];
      continue;
    }
    if (kind === 'text') {
      const buttons = all(root, 'button').map((el) => ({ el, text: textOf(el).toLowerCase() })), hit = buttons.find((b) => b.text === want) ?? buttons.find((b) => b.text.startsWith(want));
      if (hit) return [hit.el];
      continue;
    }
    const el = all(root, kind === 'help' ? `[data-help="${rest.trim()}"]` : a)[0];
    if (el) return [el];
  }
  return null;
}

// --- measuring, in a browser only --------------------------------------------------------------
const scrolls = (el: Element): boolean => /auto|scroll|hidden/.test(getComputedStyle(el).overflowY + getComputedStyle(el).overflowX);
/** The boxes that hold an element and hide what sticks out of them, from the inside out. Nothing outside a window hides a part of it. */
function holders(el: Element): Element[] {
  const out: Element[] = [];
  if (el.matches('.sheet, .door-set')) return out;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { if (scrolls(p)) out.push(p); if (p.matches('.sheet, .door-set, .app')) break; }
  return out;
}
const around = (rects: DOMRect[]): { l: number; t: number; r: number; b: number } => ({ l: Math.min(...rects.map((r) => r.left)), t: Math.min(...rects.map((r) => r.top)), r: Math.max(...rects.map((r) => r.right)), b: Math.max(...rects.map((r) => r.bottom)) });
const boxOf = (els: Element[]) => around(els.map((e) => e.getBoundingClientRect()));
/** The part that can be seen now, or null when it is scrolled away but for a sliver. */
export function seen(els: Element[]): Box | null {
  let { l, t, r, b } = boxOf(els);
  for (const h of holders(els[0])) { const c = h.getBoundingClientRect(); l = Math.max(l, c.left); t = Math.max(t, c.top); r = Math.min(r, c.right); b = Math.min(b, c.bottom); }
  return r - l < 14 || b - t < 14 ? null : { left: Math.round(l), top: Math.round(t), width: Math.round(r - l), height: Math.round(b - t) };
}
/** Scrolls it into the middle of what holds it, or its top to the top when it is taller. `scrollIntoView` would also move the frame of the app. */
export function bring(els: Element[]): void {
  for (const h of holders(els[0])) {
    if (!/auto|scroll/.test(getComputedStyle(h).overflowY + getComputedStyle(h).overflowX)) continue;
    const c = h.getBoundingClientRect(), { l, t, r, b } = boxOf(els), tall = b - t > c.height - 8;
    h.scrollTop += tall ? t - c.top - 2 : (t + b) / 2 - (c.top + c.bottom) / 2;
    h.scrollLeft += r - l > c.width ? l - c.left : l < c.left ? l - c.left - 8 : r > c.right ? r - c.right + 8 : 0;
  }
}

// --- going somewhere ---------------------------------------------------------------------------
const frame = (): Promise<void> => new Promise((done) => setTimeout(done, 30));
let pressing: Element | null = null;
/** Whether a press is the help's own, on its way to another page. Such a press reaches the game. */
export const isOurPress = (target: EventTarget | null): boolean => target !== null && target === pressing;
function pressOn(el: Element): void { pressing = el; try { (el as HTMLElement).click(); } finally { pressing = null; } }

/** The page of one building. It has no tab: it is opened from the list under OPS, SITES. */
export const BUILDING = 'building';
const atBuilding = (app: ParentNode): boolean => placeOf(app, []).key === BUILDING;
/** The first building in the list, when SITES is open. */
export const firstBuilding = (app: ParentNode): Element | null => all(app, '.body > .tw tr.tap')[0] ?? null;
/** Goes back from a building to where it was opened. */
export function leaveBuilding(app: ParentNode): void { const back = atBuilding(app) && all(app, '[aria-label="Back to sites"]')[0]; if (back) pressOn(back); }

/** Goes to a page by pressing its tab and sub-tab, as the player would. False when there is no such tab, or no building. Stops as soon as `still` is not so. */
export async function goTo(app: ParentNode, key: string, still: () => boolean = () => true): Promise<boolean> {
  const [tab, sub] = key.split('/'), press = (selector: string, fits: (text: string) => boolean): boolean => {
    const b = all(app, selector).find((el) => fits(textOf(el))) as HTMLButtonElement | undefined;
    if (!b || b.disabled) return false;
    pressOn(b);
    return true;
  };
  if (key === BUILDING) {
    if (atBuilding(app)) return true;
    if (!(await goTo(app, 'ops/SITES', still)) || !still()) return false;
    const row = firstBuilding(app);
    if (!row) return false;
    pressOn(row);
    for (let n = 0; n < 20 && !atBuilding(app); n++) await frame();
    return atBuilding(app);
  }
  if (atBuilding(app)) { leaveBuilding(app); await frame(); if (!still()) return false; }
  if (tabKey(app) === key && placeOf(app, []).key === key) return true;
  if (!press('.nav button', (t) => t.toLowerCase().replace(/[^a-z].*$/, '') === tab)) return false;
  if (!sub) return true;
  for (let n = 0; n < 20; n++) {
    await frame();
    if (!still()) return false;
    if (press(SUB_ROW.split(', ').map((r) => r + ' button').join(', '), (t) => t === sub)) { await frame(); return tabKey(app) === key; }
  }
  return false;
}
