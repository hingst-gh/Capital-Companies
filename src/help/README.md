# Help over the game

Two things, which share a panel and the boxes:

- **The "?" in the header** explains the page that is open. Boxes are drawn around the parts that are there, a tap on one explains it, and NEXT walks
  through them and on to the next page. It shows only what exists: what is absent is left out.
- **The tour** (`pages/welcome.ts`) is the tutorial. It follows the round a player makes on each visit, explains every sub-tab, and draws an example
  where the player has nothing yet.

Both only explain: while help is on, no tap reaches the game but those on the tabs, which only show another page.

Both apps use this folder: the sandbox (`src/app`) and the live app (`src/live`). It may import React and itself, nothing else. The code is in `HelpLayer.tsx` (what is drawn), `find.ts` (which page is open,
where a step is, and the way to another page), `guard.ts` (stops the taps), `walk.ts` (the order), `examples.tsx` (what the tour draws), `types.ts` (the shape of a page and a step)
and `state.ts` (on or off, and the offer of the tour). Where the panel stands is
decided in `help.css` alone. Writing texts needs `pages/` only.

## Writing a page

Each page is a `HelpPage` in `pages/`, and `brief.ts` is the pattern. The texts are in `brief.ts`, `ops.ts`, `mkts.ts`, `fin.ts`, `me.ts`, `other.ts` (pages and windows
over a tab), `money.ts` (the steps of the windows about money), `desk.ts` (what only the live app's wide layout has) and `welcome.ts` (the tour). `index.ts` puts them together.
All pages are written. A page without `steps` has an introduction only, as some small windows do.

```ts
{ id: 'notes', title: 'EXEC NOTES', at: ['text:EXEC NOTES'],
  what: 'A switch for the short explanation under each exception.',                     // what it is
  why: 'Tap it to hide the explanations once you know them, or to bring them back.' }   // what a tap does, and why you would
```

- The order of the steps is the order of NEXT: from the top of the page to the bottom.
- `at` is a list of places, tried in order. The first that finds something visible wins.
  - `'sec:Warehouse'`: the section whose heading begins with that (`.sec`, `.co-sec`, or `.grp` in a window), down to the next heading. Case does not count,
    so leave out what changes, such as a number: `'sec:Exceptions'` finds "Exceptions · 3 · by severity".
  - `'text:+ BUILD'`: the button with that text, or else the first that begins with it.
  - `'tab:PRICES'`: the sub-tab with that name. `'row:Bond'`: the first table row that begins with that.
  - `'.kpis .kpi:nth-child(5)'`: any CSS selector. The first visible match counts. `'[aria-label="Period"]'` is a good one for rows of choices.
  - `'help:id'`: an element with `data-help="id"`. Add that attribute only where nothing else holds still.
- A step whose place is not found is left out. `missing` says what will be there, and when. The introduction of the page tells it for the first step that
  has one and was left out, so put it on what the page is about, such as the list of buildings.
- `only: 'live'` or `only: 'sandbox'` for what one app has, or does differently. Two steps with the same place and different ids are fine.
- Boxes may lie within each other. A tap takes the smallest. About four to ten steps are enough for a page.
- Statement lines explain themselves when tapped, from the glossary. Give the statement a step, not its lines.
- A panel that opens when a row is tapped (`.panel.dock`) belongs to the page. It is there only if it was open before help came on.

## The rules for the texts

- Short plain sentences for somebody new to finance. Say what it is, then what a tap does and why one would. If there is nothing to tap, say what it tells.
- Inform, never direct: no "you should", no advice on what to buy.
- No digits at all, and no rates, limits, prices or numbers of weeks in words either. The live app may not give away how the game is tuned.
- No em-dashes. Names as the screens print them: BRIEF, OPS, MKTS, FIN, ME, The OpsX, EXEC NOTES.
- Do not say where on the screen something is ("at the bottom", "the row below"). The live app has another layout on wide screens, and the box shows it anyway.
- Write "tap". On a wide screen the live app shows it as "click".
- Look the facts up in the code before writing them. The two apps differ in places: a list may open something in one and only be read in the other.

`tests/help.test.ts` checks digits, dashes, empty texts and doubled keys and ids. It also checks that every sub-tab has a page and a step in the tour, that the examples hold what
the tour points at, that the folder imports only React and itself, and that no tap gets through to the game. `tests/helpDom.ts` is the small stand-in for a browser page that it uses.
No test checks whether a text is true of the game.

## The order of the walk

`WALK` in `walk.ts` is the order of NEXT PAGE and of the tour: that of a player's work, not that of the buttons on the screen, which stay as they are.

- OPS: LAND, BUILD, SITES, a building, PRICES, STOCK, TEAM, COMPARE. First what is set up, in its order, then what is looked at on every visit.
- FIN: IS, BS, CF, TAX, FUNDING. Tax is a check on each visit, and funding is for when money is needed.
- MKTS and ME: as on the screen.

`building` has no tab. The help opens the first building of the list under SITES, by pressing its line, and closes it again when it is closed itself.
Without a building the page is passed over, and the tour draws one.

## The tour

A step of the tour is a `TourStep`. Beside what every step has:

- `chapter`: the heading it is counted under ("TOUR · OPS, 3 of 13"). The step of each tab begins one; "Start" stands before them and
  "Your routine" after them. `when` puts a small word beside the title: to set up,
  each visit, or now and then.
- `go`: the page to show. `show`: a second box. The step of a sub-tab has its box on the button, and the second on what it leads to.
- `example`: a name in `examples.tsx`. It is drawn when `real` (or else `at`) is not found on the page, from the top of the page or from `from`.
- Nothing is left out in the tour. A step whose place may be absent and that has no example needs `missing`, which is then said instead of `what`.
- The texts speak of a round: what there is to see here on a visit, and what one might change. They say "each week of the game" and never how long that is.
  The live clock shows it, and in the sandbox the player moves the week.

**Adding an example.** Write a small component in `examples.tsx` with the class names of `src/app/app.css` (not those of `live.css`, which the sandbox does
not have), put it in `EXAMPLES`, mark the places with `data-help="ex-…"`, and name it in a step: `at: ['help:ex-held', 'sec:Land held']`, the example first and
the real place after it. Names are plain ("Example Bakery") and figures made up: take none from the game. Buttons get `tabIndex={-1}`. Digits are fine there
and only there.

## Checking a page

```
npm run dev -- --port 5174
node scripts/help-check.mjs http://localhost:5174/ /tmp/shots --page ops/PRICES --shots          # a new game
node scripts/help-check.mjs http://localhost:5174/ /tmp/shots --page ops/PRICES --shots --full   # a company after two years
node scripts/help-check.mjs http://localhost:5174/ /tmp/shots --at ops/BUILD --click '.grp-row button' --click '.body tr.tap' --shots   # a page or window behind a tap
```

`--page welcome` is the tour and `--page walk` goes from BRIEF to the last page with nothing but NEXT. Try both in a new game and with `--full`. Without `--page`
everything is checked.

It lists which steps found their place, which were skipped, and in the tour which drew an example or say their `missing` text, taps everything to see that nothing happens, and saves a
picture of each step. Look at the pictures. The same works at http://localhost:5173/ with the live app running (`docs/live-app.md`); give `--account <id>`
once a company has been claimed. `--make-world pglite:<folder>` makes a live world whose company has buildings. The script needs Playwright, which is not among the project's packages.
The other options are listed at the top of the script.

## Page keys

Found in this order:

1. An open window (`.sheet`): the `data-help-page` inside it, else the first page whose `window` fits its title, else `window`.
2. A page over a tab: a visible `data-help-page`, else the marks in `find.ts`. If it has tabs of its own, `key/TAB` is used when there is such a page.
3. The tabs: `brief`, `ops/SITES`. They are known by the classes `.nav` and `.subnav`. The sandbox draws the parts of MKTS out of ordinary buttons, and
   that row carries `data-help-nav`.

`window` patterns: `'Buying ·'` begins with it, `'… · selling'` ends with it, `'cue:for good'` is the small text beside the title. The first that fits
wins, so a narrow pattern stands before a wide one. NEXT PAGE goes by `WALK`.

| Keys | Live | Sandbox |
| --- | --- | --- |
| `welcome` (the tour) | yes | yes |
| `brief` | yes | yes |
| `ops/` SITES, COMPARE, BUILD, LAND, PRICES, STOCK | yes | yes |
| `mkts/` PRICES, CITIES, RIVALS, FREIGHT | yes | yes |
| `mkts/` RANKS | yes | |
| `fin/` IS, BS, CF, FUNDING, TAX | yes | yes |
| `me/` WEALTH, INVEST, SKILLS, RESET | yes | yes |
| `building`, `company`, `company/INCOME`, `company/BALANCE`, `company/CASH FLOW`, `settings` | yes | yes |
| `sign-in`, `frozen` | yes | |
| `window/` build, source, buying, stock-target, selling, machines, change-product, survey, finds, ask-land, sell-research, buy-research, bid-research, issue-bond, auto-bonds, sell-shares, go-public, buy-back, dividend, trade-shares, trade-bond, close, erase, sell-machine, take-out, divest, return-land, close-lane, close-terminal, and `window` for any other | yes | yes |
| `window/` google, sign-out, orders, away, finish, expand, automate, deposit, listed, offered, take-land, lane, terminal, credit-line, takeover-loan, pay-tax, repay-bond, withdraw-bond, held-bond, put-in, course | yes | |
| `window/` tuning, pay, auto-credit, city, product | | yes |
