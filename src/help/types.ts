/** What the help is written in. How to write a page: README.md in this folder. */

export type HelpApp = 'live' | 'sandbox';
/**
 * Where a step is on the page. Tried in order; the first that finds something visible wins.
 *  'help:id'    the element with data-help="id"
 *  'sec:Title'  the section whose heading begins with Title, from the heading down to the next heading. Upper and lower case count the same
 *  'text:LABEL' the button whose text is LABEL, or else the first that begins with it
 *  'tab:LABEL'  the sub-tab with that name
 *  'row:Text'   the first table row that begins with Text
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
  /**
   * What will be here, for when nothing is found. A page leaves such a step out; the first of them that has this text is told about in the page's
   * introduction. The tour leaves nothing out, and says it instead of `what`.
   */
  missing?: string;
  /** Only in one of the two apps. */
  only?: HelpApp;
}

/** When a player comes to a place: to get started, on every visit, or only now and then. */
export type When = 'setup' | 'visit' | 'sometimes';
/** A step of the tour. It brings its page along, and draws an example where the player has nothing of the kind yet. */
export interface TourStep extends HelpStep {
  /** The heading it is counted under. */
  chapter: string;
  when?: When;
  /** The page to show along with this step, as a page key. 'building' is the page of the player's first building. */
  go?: string;
  /** A second place to draw a box around, such as what a sub-tab leads to. */
  show?: Anchor[];
  /** Drawn over the page when `real` is not there: a name in `examples.tsx`. Places in it are found with 'help:ex-…'. */
  example?: string;
  /** What tells that the player has the real thing. `at` when left out. */
  real?: Anchor[];
  /** Where the example begins, so that the real page stays to be seen above it. It covers the whole page when left out. */
  from?: Anchor[];
}
export interface HelpPage {
  /** See "Page keys" in README.md. Unique. */
  key: string;
  /** The heading of the panel, as in "OPS · PRICES". */
  title: string;
  /** What this page is for and when one comes to it, in one to three sentences. Shown before any box is chosen. */
  intro: string;
  steps: HelpStep[];
  only?: HelpApp;
  /**
   * For windows: which window this page is about, by its title. 'Buying ·' begins with it, '… · selling' ends with it, and with 'cue:' in front it is
   * the small text to the right of the title. The first page that fits wins, in the order of PAGES.
   */
  window?: string[];
}
/** The tour is a page of its own, of which every step shows another one. */
export interface TourPage extends HelpPage { steps: TourStep[] }
