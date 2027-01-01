# The live web app

The repository has two browser apps. The sandbox (`src/app`, `npm run dev`) runs the whole game in the page. The live app (`src/live`) holds no
game at all: it shows what the server sends and sends the player's orders back. They share one stylesheet, `src/app/app.css`.

## Running it on your own machine

```
cp .env.example .env          # DEV_SIGN_IN=1 and ALLOWED_ORIGIN=http://localhost:5173 are what the live app needs
npm run tick -- --new --now   # makes the database and a world, and runs its first week
npm run server
npm run dev:live              # http://localhost:5173
```

Open http://localhost:5173 (the server allows that address and no other, so `127.0.0.1:5173` does not work) and press SIGN IN. Under
"Developer sign-in", START A TEST COMPANY makes an account, gives it the world's company and signs in (`POST /dev/claim`). When somebody has the
company already, paste their account id there instead: the server prints it as "x-dev-account: <id>" when it starts. The page remembers the account. `npm run build:live` writes `dist-live/live.html`, one file, and `npm run preview:live` serves it at the same address. The
sandbox uses port 5173 too, so only one of them can run.

**Running a week.** A `pglite:` folder opens in one process at a time. Stop the server, run `npm run tick -- --now`, and start the server again; the
page finds the new week by itself. With a Postgres in `DATABASE_URL`, `npm run tick -- --watch 60` beside the server runs a week a minute.

**A world with something in it.** The test company of a new world owns nothing. To look at full screens, give `createWorld` (`src/db/worldRows.ts`)
another world than `newGame`, then `openFirstTick` as `src/server/tick/main.ts` does, and run weeks with `npm run tick -- --watch 1`. Two that do:
`runBot('Manager', strategies.manager(true), 104, { seed: 2 }).state` has five buildings among computer-run companies, and `fresh({ args: () => [] })` of
`tests/orderCases.ts` has eight kinds of building, land, a find, bonds both ways, a share holding and a takeover loan. That file uses Vitest's `expect`,
so make the world in a throwaway test. What does not last (a course, a survey, automatic bond buying) is quickest sent to `POST /orders`.

**Signing in by email.** Leave `DEV_SIGN_IN` empty, set `AUTH_SECRET`, and start the server and the page as above. Both are at `localhost`, and have to
be: to a browser `127.0.0.1` is another site, and the sign-in cookie is not sent there. The code is in the server's log. A new account has no
company. `POST /join` with `{"name": "..."}` founds one; the page has no button for it yet. To hand it the test company instead:

```sql
-- the founder's old test account first, as a founder has one account
update game.accounts set world_id = null, founder_id = null where founder_id = 'f1';
update game.accounts set world_id = 1, founder_id = 'f1' where id = (select id from auth."user" where email = 'you@example.com');
```

## Landing and sign-in

A visitor who is not signed in gets `SignIn.tsx`: the landing page, the sign-in page and the page for the code. Its parts are in `src/live/door/`:
`rules.ts` decides what shows and what it says (tested in `tests/liveDoor.test.ts`), `auth.ts` has every route and browser call but the emailed code,
`device.ts` is what this browser remembers, `door.css` the look. The page "Sign-in" of the settings is `door/SignInSettings.tsx`.

The pages show only what the server offers. `GET /info`, asked without signing in, may answer with any of

```
{ clock, date: { month, year }, baseRate: 0.0425, companies: 41, signIn: { methods: ["email", "google", "passkey"], remember: true } }
```

where `clock` is what `GET /clock` gives. What is missing is left out of the page. The server gives all of it, with `methods` `["email"]` or, on a
development server, `["dev"]`, and `remember` false. **Waiting on the server:**

- `remember` in the body of `POST /sign-in` is sent already and ignored: every session lasts 30 days. Until `signIn.remember` is true, the line under
  "Stay signed in" says that one stays signed in either way. The choice counts from the next sign-in, as no route changes a running session.
- Fingerprint or face sign-in and Google. They stay hidden until `methods` lists them. The routes and bodies are at the top of `door/auth.ts`.
- `google` in `GET /account` (an address, or null for not linked) shows the Google row in the settings. There is no route to unlink yet, so no button.
- Google's mark is an empty square. Google's branding rules for the button apply before launch.

## Settings of the build

| Variable | Meaning |
|---|---|
| `VITE_API` | Address of the server. Without it `http://localhost:8787` |
| `VITE_DEV_ACCOUNT` | Test account to sign in as at once |
| `VITE_DEV_SIGN_IN` | `1` shows the test sign-in even when the server signs in by email. Otherwise it shows only when the server has no sign-in routes |

They end up in the page, where anybody can read them: never put a secret in one.

## The rule about the bundle

Nothing from `src/engine`, `src/data`, `src/server` or `src/db` may be in the live app. Players would read the tuning out of it, and it would show
numbers the server did not send. `vite.live.config.ts` stops the build, and the page in development, when such a file is loaded, also by way of
another file (`src/app/kit.tsx` loads the engine, so its pieces are copied to `src/live/ui.tsx` and `format.ts`). `tests/liveBundle.test.ts` builds
the app and looks for names out of the tuning. `import type` is free, and only `src/live/types.ts` uses it on the server's files.

Types come from `src/shared/api.ts`, which has no code in it. `tests/db.test.ts` checks that it is only imported with `import type`, and that `src/live`
imports nothing from the server's folders, types included.

Names, units, grades, climates, recipes and the public rules come from `GET /catalog`. `src/live/catalog.ts` holds the one that was fetched and is the only
place that looks things up in it. What it does not have shows as its id, and a sentence that needs a missing rule leaves the number out.

## How it works

- `client.ts` is the one way to the server. It answers with plain data or throws a `LiveError` with a sentence for the player.
- `store.ts` keeps the clock, the view and the orders up to date. It asks for the clock about every 20 seconds, more often near the cutoff, and not
  while the page is hidden. It asks for the view when the week changes or the player has sent something.
  It asks for the catalog once after sign-in. If that fails, it tries again in the next round and the game shows ids meanwhile. Between visits
  the browser's own cache keeps the catalog, by the headers and the ETag the server sends.
- `clock.ts` turns the clock into words by the server's time, not the phone's. `orders.ts` does the same for orders.

- `screens/` has one file for each tab, and others for the larger parts of a tab: the company page, FUNDING, a building, land and goods. FIN, MKTS and the
  company page take their tables and number formats from `figures.tsx`, OPS, ME and FUNDING theirs from `ui.tsx` and `format.ts`, and `glossary.ts` the
  notes on statement lines. The company page asks for `GET /companies/:id/statements` when one of its statement tabs is opened, and `sayStatements` has the sentences
  for a company that is private or gone. A private company's page has no such tabs.

**Errors in the console that are expected.** The browser writes a line for every refused request. Before sign-in these are 401 for `/clock`, 404 for
`/info`, and on a development server 404 for `/sign-in/code` and 401 for `/dev/claim`. The last two are how the page finds out what the server offers.

## Changing settings

A plain setting is one value on something the company owns, changed without a window to confirm it: staffing, pay, upkeep, prices, stock and buying limits.
`setting.ts` has the rules and `controls.tsx` the controls (`Step`, `Pick`, `Switch`, `SettingsNote`). Screens use these and never call the server themselves.

- **`SETTINGS`** lists every setting: the order it sends, whose it is, and where the view has its value. One order carries one field, so that the server's
  replace key puts a later change in the place of the earlier one. Two are sent whole: the peaker reserve with its price, and the shelf price with its markup.
- **Taps** within 600 ms of each other become one order. It goes out at once when the control leaves the page, the page is hidden or the player signs out.
  A typed number goes out on Enter or when the field is left.
- **Back to the value in force** cancels the waiting order, as does "undo".
- **Both values show:** the waiting one in amber with "from next week" ("from the week after" once orders have closed), and "now" with the one in force.
- **What is in force.** The server now gives every setting as it is in force, and what waits in `me.waiting` (see "Settings on the server"). `setting.ts` still
  expects the older view, with the waiting orders carried out, and has to move over: read `view` as the value in force and the waiting one from `me.waiting`.
  Until then only asks, shelf prices and direct selling show right while an order waits. It was built so that for the others the browser remembers the value when the first order is sent (`localStorage`, `capital-companies-live-in-force-v1`), or takes it from the last order
  that was applied. On another device it may say "value in force not known on this device".
- **Refusals.** `wouldRefuse` shows at the control and in the tray, and the order keeps waiting. If sending fails, the old value returns with the reason.
- **Limits** come from the view or the catalog. Where neither has one, the server decides. When it holds a value to its own limit without refusing, the
  control shows what it became and says so.
- **When settings are off:** while the week resolves, while the game is held and while the company is frozen, with one line that says why. The server would
  take orders then too; this is the page's choice. Between the cutoff and the end of the week they stay on, with a line that changes count from the week after.
- `store.ts` has `fresh`: the view and the orders are from the same moment. It is false from when something is sent until the next answer.

To add one: a line in `SETTINGS`, its control on the screen, and a case in `CASES` of `tests/liveSettings.test.ts`, which every setting runs through.

To see the time after the cutoff on your own machine, stop the server and set `cutoff_at` of the open week in `game.ticks` to a time that has passed. Never run
the tick job or open the folder while the server runs: two programs on one `pglite:` folder can damage it.

## Settings on the server

- **In force and waiting.** In `GET /me` every setting has the value in force. `me.waiting` lists what waits, in the order it is carried out: `order` (the id for
  `DELETE /orders/:id`), `week`, `name` and `of` (what it is a setting of), `key` (orders with the same key replace each other) and `values` by the name of the
  argument, as the server will have them. Where two entries name the same value, the later one counts. An order that would be refused is in `refused` instead.
  Orders that do something (build, buy, borrow) still show as carried out. Figures that follow from a setting are those of the value in force;
  `POST /preview` with the order tells what it changes. The older fields with both values (`pendingAskOffset`, `pendingAskPrice`, `pendingCityOffset`,
  `pendingRetail`, `ask.next`, `shelf.next`) stay.
- **Limits** are in the catalog, `rules.settings`, from the same numbers that check the orders. Those with `refused` are refused beyond the limit, the others held to it.
- **Held values.** The answer to `POST /orders` has `held: [{ field, to }]` for each number of a setting that the server held to a limit. Rounding is not in it.
- **Orders that wait for a week are always taken:** while the week resolves, while the game is held (both for the next week) and from a frozen company, which an order wakes.

## Where the figures of each screen are

Served for these screens, and not used by them yet. `own` is a part of `me`, which only the company's own player gets; the rest is the same for everybody.
Each equals what the sandbox shows for the same world (`tests/viewFields.test.ts`).

- **FIN** (own): `facilities[].results[period].spent`, what went into a building. Null where an old save did not keep it.
- **FUNDING** (own): `funding.savingsLeft` (what household savings still have for new bonds and shares this week), `funding.borrowed[].overdue`,
  `funding.lineOn` (the worth of assets and the stock that the line is drawn on). Previews: `bondCall` for paying a bond back early, `heldBondSale` for one held,
  `payTaxes` (due, cash after, what is short); `newShares`, `ownShareSale` and `tender` have `sharesAfter`, all shares there are afterwards.
- **MKTS**: `market.products[].reference`; in the catalog `rules.freight.terminals[].levelRoom` and `products[].graded` (false for power). Preview `terminal` has the cost of a level.
- **Company page**: `companies[].summary.opening`, the balance a company began with, while only one month has closed; `soFar` in `GET /companies/:id/statements`, one
  statement over the months closed so far, up to twelve. `soFar.changes` says which changes there is something to compare with; null before the first month.
- **Facility page** (own): `facilities[]` has `hoursPerUnit`, `space` (floor, largest crew and its hours), `staffHint`, `seatCost`, `climate`, `seasonDemand`, `nextSlotAt`;
  `machines` has `ratedHours` (also per group and offer), `wear`, `wearUndone`; `ground` has `soilCare` and `unitCost`. `ground` is null for a building that is only ordered.
- **Land** (own): `land.holdings[].empty` (cost, what the city pays now, refund later, survey fee, deposit), `idleTax` on `found[]` and `listed[]`, and
  `land.offers[]`, which says by `id` which of the public `land.offers` are ours and what tax the others would bring.
- **Our prices** (own): `products[id].ask` (`next` is the price a waiting setting leads to), `goingShelf`, `shelf` (what a markup is taken on), `lastWeek.margin` of a store.
- **ME** (own): `founder.wealth.companyValue`, `founder.closed`. Previews: `course` with a `level` for what it does next, `reset` for any plan.

## What is not served, and why

- **When a computer-run company enters a product.** A plan is on no financial statement. `computerMakers.made` says whether one makes it now.
- **Weeks left in a bond's first sale.** There is no such time limit: an offer stands until it is withdrawn. The sandbox shows what savings have left instead.
- **Homes and city services as two parts of a district.** The sandbox shows one share for both, which the catalog has (`rules.land.cityUse`).
- **The percentages of the credit line and what a rating does to them, the years a soil lasts, what resting wins back and the pay of a resting crew, how soil bears on quality, how crew size bears on
  output, the shelf price at which nobody buys, power demand in the other seasons, the usual shelf markup of a good not in stock.** These are tuning numbers or curves.
- **The value of another company that is not listed.** `rules.ts` does not allow it.

## Moving a screen over

1. Take its layout from `src/app`, its figures from `PlayerView` (`src/server/views`) and its rules from the catalog (`src/server/catalog.ts`). What the view lacks is added there first, by the rules in
   `src/server/views/rules.ts`. It is not worked out in the page.
2. Write it as a component of `{ v }` in `screens/`, as `Fin.tsx` is, and mount it in `App.tsx`.
3. A plain setting goes through `SETTINGS` (see above). Any other change the player makes is `store.send(name, args)` with a name from `src/server/orders/registry.ts`. The view that follows has the order carried
   out already, and `refused` says if it would fail. Give it its words in `orders.ts`; a test fails when an order has none.
4. Run `npm run typecheck`, `npm run build:live` and `npx vitest run tests/live.test.ts tests/liveDoor.test.ts tests/liveBundle.test.ts tests/liveSettings.test.ts`.
