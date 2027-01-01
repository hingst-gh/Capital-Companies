/** What the help is written in. How to write a page: README.md in this folder. */

export type HelpApp = 'live' | 'sandbox';
/**
 * Where a step is on the page. Tried in order; the first that finds something visible wins.
 *  'help:id'    the element with data-help="id"
 *  'sec:Title'  the section whose heading begins with Title, from the heading down to the next heading. Upper and lower case count the same
 *  'text:LABEL' the button whose text is LABEL, or else the first that begins with it
 *  anything else is a CSS selector
 */
export type Anchor = string;

export interface HelpStep {
  /** Unique within the page. */
  id: string;
  title: string;
  /** What this is. One or two short plain sentences. */
  what: string;
  /** What tapping it does, and why you would. */
  why: string;
  at: Anchor[];
  /** Said instead of `what` when nothing is found, as on an empty page. Without it the step is skipped then. */
  missing?: string;
  /** Only in one of the two apps. */
  only?: HelpApp;
  /** For the tour: the page to show along with this step, as a page key. */
  go?: string;
}
export interface HelpPage {
  /** See "Page keys" in README.md. Unique. */
  key: string;
  /** The heading of the panel, as in "OPS · PRICES". */
  title: string;
  /** What this page is for, in one or two sentences. Shown before any box is chosen. */
  intro: string;
  steps: HelpStep[];
  only?: HelpApp;
  /**
   * For windows: which window this page is about, by its title. 'Buying ·' begins with it, '… · selling' ends with it, and with 'cue:' in front it is
   * the small text to the right of the title. The first page that fits wins, in the order of PAGES.
   */
  window?: string[];
}
