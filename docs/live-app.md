# The live web app

The repository has two browser apps. The sandbox (`src/app`, `npm run dev`) runs the whole game in the page. The live app (`src/live`) is the one
that players will use. It holds no game at all: it shows what the server sends and sends the player's orders back. They share one stylesheet,
`src/app/app.css`. The live app starts from `live.html` and is built with `vite.live.config.ts`. This document describes the code as it is, unless a
part is marked as not done.

**State.** The live app runs only against a server on your own machine. Nothing is deployed, and no player can reach it yet.

- **Built:** the landing page; sign-in by emailed code, with Google and by passkey (fingerprint or face); naming a company and waiting for its first week;
  the notice for a frozen company; the five tabs BRIEF, OPS, MKTS, FIN and ME with their windows; settings, including a complete new start; a list of
  orders that can be taken back; a layout for wide screens; the help and the tour (`src/help/README.md`); and a preview with sample data.
- **Not done in the code:** Google's mark on the sign-in button is an empty square, and some figures that the server sends are not shown on any screen yet
  (listed under "Where the figures of each screen are").
- **Not done outside the code:** the accounts, domains and settings for Google sign-in and for sending email (see "What the owner sets up for sign-in").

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
another world than the `newWorld` that the tick job gives it, then `openFirstTick` as `src/server/tick/main.ts` does, and run weeks with `npm run tick -- --watch 1`. Two that do:
`runBot('Manager', strategies.manager(true), 104, { seed: 2 }).state` has a few buildings of its own among computer-run companies, and `fresh({ args: () => [] })` of
`tests/orderCases.ts` has eight kinds of building, land, a find, bonds both ways, a share holding and a takeover loan. That file uses Vitest's `expect`,
so make the world in a throwaway test, or let `node scripts/help-check.mjs --make-world` do it (its options are at the top of that file). What does not last (a course, a survey, automatic bond buying) is quickest sent to `POST /orders`.

**Signing in by email.** Leave `DEV_SIGN_IN` empty, set `AUTH_SECRET`, and start the server and the page as above. Both are at `localhost`, and have to
be: to a browser `127.0.0.1` is another site, and the sign-in cookie is not sent there. The code is in the server's log. A new account has no
company, and the page asks for a name and founds one (`POST /join`, see "Joining the world"). To hand it the test company instead:

```sql
-- the founder's old test account first, as a founder has one account
update game.accounts set world_id = null, founder_id = null where founder_id = 'f1';
update game.accounts set world_id = 1, founder_id = 'f1' where id = (select id from auth."user" where email = 'you@example.com');
```

## The preview with sample data

`npm run build:sample` writes `dist-sample/sample.html`: the live app in one file, on a recording in place of the server (`sample.html`,
`src/live/sample/`). It needs no network, no storage and no sign-in, so it also works inside a page that allows none of these. Every screen shows the
recorded company, and the week always has hours left. Nothing is sent: an order, a setting and a cancellation are refused with "This is a preview with
sample data. Nothing is sent." Windows have figures for what was recorded, which is how they open and a few steps of their buttons, and say so for
anything else. Signing out leads to the landing page, and SIGN IN there straight back in. The live build holds none of this (`tests/liveBundle.test.ts`).

To record again, for another company or after the server's answers have changed, run a development server with a company in it and
`npm run record:sample -- http://localhost:8787 <account id>`. It asks by the player's own routes, as that account (the earlier periods of FIN too, kept as `past` in `world.json`), so the files in
`src/live/sample/data/` hold what a player is sent and nothing else. The account's email is replaced. The leaderboards (`ranks.json`) are recorded like the rest; nothing in that folder is written or changed by hand. It takes a while, as a server lets one
account ask 120 times a minute. When a window asks for something new, add the question to `scripts/record-sample.ts`.

## Joining the world

`POST /join` with `{"name": "..."}` works at any time, for an account without a company.

- **While the week is open** the company is there at once: `{ companyId, name, week }`, where `week` is the first week it takes part in.
- **From the cutoff until the week is published, and while a week is held**, the request is taken and kept: `{ waiting: true, name, opensAt }`. `opensAt`
  is the time announced for the new week, the same as `resolvesAt` of `GET /clock`; it is null while a week is held, and can have passed when the tick
  job is late. The tick job founds the company in the transaction that publishes the week, in the order people asked. The first days count from then.
- Sent again while waiting, the answer is the same and **the first name stays**, also when another was sent. (A name that is no name is still `bad_name`.)
- The name is kept from that moment: other joins, and orders to rename a company, get `name_taken`. So does a join that asks for the name a waiting
  rename is about to take. If a name is gone after all when the company opens, a number is added to it (`Ann & Co 2`).
- The refusals are `bad_name`, `name_taken`, `already_playing` and, when the engine fails, `order_failed`.

`GET /me` of a waiting account has status 200 and only `{ joining: { name, opensAt } }`, without `view`. An account with neither a company nor a request still
gets 409 `no_company`. Once the company is open it is the page every player gets.

`GET /info` has `start: { ownCash, forCourses }` in cents, what a founder begins with and the part of it that stays out of the company for courses, and
`freezeAfterDays`, the days without its player after which a company is frozen. Both are there without a world too.

## Landing and sign-in

A visitor who is not signed in gets `SignIn.tsx`: the landing page, the sign-in page and the page for the code. Its parts are in `src/live/door/`:
`rules.ts` decides what shows and what it says (tested in `tests/liveDoor.test.ts`), `auth.ts` has every route and browser call but the emailed code,
`device.ts` is what this browser remembers, `door.css` the look. The page "Sign-in" of the settings is `door/SignInSettings.tsx`.

The pages show only what the server offers. `GET /info`, asked without signing in, may answer with any of

```
{ clock, date: { month, year }, baseRate: 0.0425, companies: 41, signIn: { methods: ["email", "google", "passkey"], remember: true } }
```

where `clock` is what `GET /clock` gives. What is missing is left out of the page. The server gives all of it, and `start`, `freezeAfterDays` and `version` as
well. Before there is a world, `clock`, `date`, `baseRate` and `version` are null and `companies` is 0.
`companies` counts the computer-run companies and those an account plays, without the frozen ones. The company a new world is made with is not counted, listed or ranked
until somebody plays it. `methods` has `google` when its two
settings are there, and `passkey` unless the game's address is a bare number; on a development server it is `["dev"]`, and `remember` is false.

- **Staying signed in.** `remember` true: a cookie for 30 days from the last visit. False: a cookie that goes with the browser, and a session that ends
  on the server after 24 hours without a visit. The choice counts from the next sign-in, as no route changes a running session.
- **Google.** `GET /sign-in/google/start` and back to `/?signin=ok`, `/?signin=failed` or `/?signin=mismatch` at the game's address (`SignInReturn` in `src/shared/api.ts`). A Google account with the address of an
  existing account signs in to that one; there is one account for each address. `DELETE /account/google` removes the link.
  Begun by somebody who is signed in, it takes only a Google account with the address of their account. Any other, or one linked to another account, gives
  `mismatch`: no account is opened, made or linked, and they stay signed in as they were.
- **Passkeys.** The routes and bodies are at the top of `door/auth.ts`. Ten at most for one account. After a sign-in in another way the app offers to add one,
  once for each account in each browser (`door/AddFingerprint.tsx`). The sign-in page shows the fingerprint button only in a browser where one was added.
  `door/device.ts` remembers both, under `capital-companies-live-door-v1`.
- **Signing out.** `POST /sign-out` ends this session, and `POST /sign-out/everywhere` every session of the account.
- `GET /account` is `{ email, joinedAt, google: true | false, passkeys: 2 }`.

**What the page does with them.** `App.tsx` reads `?signin=` once when it opens and takes it out of the address bar (`backFromGoogle`). After `ok` it asks
who is signed in; after `failed` the sign-in page says so, or a short message does for a player who was signed in and wanted to link. After `mismatch` the message is that the Google account is not
the one for their account, and was not linked. The Google row of
the settings shows the account's own address, as only a Google account with that address gets linked by LINK. LINK is the sign-in with Google and
nothing else. The server refuses a Google account with another address (`mismatch`), which is why the row names the one to use. UNLINK asks first.

**Trying Google without Google.** `signInFrom` takes a stand-in provider (`standInProvider` in `tests/standIns.ts`). A throwaway script that starts the
server with it, and sends the browser back to `/sign-in/google/callback` with what its `visit` gives, runs the whole way on your own machine. For
fingerprints, Chromium has a virtual device (`WebAuthn.addVirtualAuthenticator` over CDP).

**Still to do:** Google's mark is an empty square; Google's branding rules for the button apply before launch.

## Joining, and coming back from a freeze

**Naming the company** (`door/Join.tsx`, its rules and words in `door/join.ts`). An account without a company gets this page. The back button signs out.
It checks only the length of the name; the server judges the rest. Signed in as a test account it also has a button for `POST /dev/claim`.
The start money is `start: { ownCash, forCourses }` of `GET /info`, in cents. If that does not come, the page shows dashes.

**The wait** (`door/SettingUp.tsx`). While a week is resolved, `POST /join` answers `{ waiting: true, name, opensAt }`, and `GET /me` then
`{ joining: { name, opensAt } }` without a view. The store is then in the phase `joining` and asks every 3 seconds, after a minute every 10. The
four steps are for show: the last stays until the company is there. If `/me` says `no_company` again, the form returns with the name and a sentence.
The page does not show `opensAt`, on purpose: the owner wants the setup messages and nothing else. To see the wait, stop the server, set a week
to held (`update game.ticks set status = 'held' where number = ...`) and start it again; afterwards run `npm run tick -- --now` the same way.

**A frozen company** (`Frozen.tsx`, its rows and words in `frozen.ts`). `freezeMode` in `frozen.ts` says how things stand, and every screen asks it:

- `none`: the company runs.
- `old`: `company.frozen` is set, but without any of the details below. That is a server from before `/rejoin`, which resumes the company with the next week
  once its player was seen. There is no notice and no button, only a line on the Brief: "Your company is frozen. It resumes when this week resolves."
- `frozen`: at least one detail is there, as today's server always sends them. They bring up the button.
- `rejoining`: the player has pressed it. Orders that wait for the week are taken. Share and bond trades, Finish now and Source now are refused with the
  code `frozen` until the company resumes, so their buttons stay off and say so. `freezeBlock(company, atOnce, times)` decides both, and `frozenRefusal`
  has the words for such a refusal.

In `frozen` the notice stands in place of the Brief.
Only its button ends the freeze (`POST /rejoin`, answer `{ rejoining: true, resumesAt }`); looking around does not. "Look around first" closes it for the
session, and a line on the Brief opens it again. After the press the view has `company.rejoining: { resumesAt }`. The details stand beside
`company.frozen`: `frozenSinceWeek`, `findsReleased`, `debtsReplaced`, `earlierLoan`, `govLoan`, `paidWhileAway`, `holdingsSold` (`AbsenceView` in `src/shared/api.ts`). A row
without data is left out. How long one is away before a freeze is `freezeAfterDays` of `GET /info`; without it that sentence is left out.

- An item of `debtsReplaced` of the kind `bondInterest` is a coupon that was not paid and shows no rate.
- `paidWhileAway` is what the government lent for lanes, ports and airfields, and for taxes, beyond the cash the company could spend. It is part of `govLoan.balance`.
  `paidWhileAway.fromCash` (`total`, `lanes`, `terminals`, `tax`) is what the company's own cash paid for the same before that: only from what it held beyond its reserve. Lanes and terminals count with what a
  week cost beyond the fees it brought; a week that brought more adds to the cash and is in neither.
- `earlierLoan`: what was still owed of the loan for an earlier absence, 0 without one. `debtsReplaced.total + earlierLoan` is `paidFromCompany + paidFromPersonal` and what the government lent at the
  freeze, which is `govLoan.balance - paidWhileAway.total` while the company stands still (`govLoan` is null when nothing is owed).
  Above zero it has a row right after the debts, and the loan is "for the rest" when the two come to more than the company and its owner paid.
- `fromCash` above zero has a row of its own with the kinds it paid for, and the line of the company's cash names them too. What the government lent after it is then "the rest of these costs".
  Without `fromCash` or `earlierLoan` (an older server) the notice leaves these out and does not guess; "for the rest" then goes by the balance of the loan.
- In `holdingsSold`, `units` are thousandths of a share or cents of a bond's face, and `price` is for one share or for $100 of face.
- `govLoan.weeklyPayment` is the first payment: a week's interest, with that of the four weeks before it in the loan, and a quarter of the average weekly profit of the last closed
  month, if there was one. It moves with the profit: "about". The loan has no last week, so nothing in the
  app names an end or a number of payments. `graceWeeks` and `profitShare` are 4 and 0.25. Should one be null, the notice leaves it out or says "part".
- The same loan is the row of the kind `absenceLoan` in `funding.borrowed[]`, which stays as long as it is owed, with `graceWeeks` and `profitShare` as well. Its `next` is the payment of the notice: week
  `tick + next.weeks` is `govLoan.firstPaymentWeek`, and `next.amount` is `govLoan.weeklyPayment`. Only a repayment that waits for the week shows in the row at once, and not in the notice.
- FUNDING's table says "interest + profit share" and, under Left, "no end date". The opened row gives the terms in full (`loanTerms` in `frozen.ts`), from the row alone. REPAY EARLY there is `AbsenceLoanWindow`: the preview
  `debt` with the kind `repayAbsenceLoan`, and the order of that name, which waits for the week.
- `paidFromCompany` and `paidFromPersonal`, in cents beside `debtsReplaced`: what the company's cash paid of the debts, and then the owner's own, before the government
  lent the rest. Twelve weeks of running costs stay in the company. Above zero each adds a row, and the loan is then "for the rest". `entryTaxPaid` would be there if that money were taxed, which it is not (`K.freezeInjectionPaysEntryTax`);
  the row would then say so.

**Coming back after the cutoff.** The company then resumes with the week after the one that is being resolved. Until that week is published `resumesAt` is null, but
`resumesInWeek` and `govLoan.firstPaymentWeek` are right, also while a week is held. `resumesWith` in `frozen.ts` works out from the clock whether it is this week or the
next, and the notice, the line on the Brief and the note in the windows follow it. While a week is held, null can mean either week, so those name none.

`tests/liveJoin.test.ts` covers all of it, once with what the server really sends. `tests/join.test.ts` runs the store against the server through a wait.

**To see a freeze**, put the world of `pair()` in `tests/freezeWorld.ts` into a database from a throwaway test, as above, with an account for each founder (`insert
into game.accounts (id, world_id, founder_id, last_seen_tick)`). A company freezes with the next week when `last_seen_tick` is more than 40 weeks back; set it with the
server stopped and run `npm run tick -- --now`. Let more weeks pass to see the rows for its airfields and for taxes.

## What the owner sets up for sign-in

Nothing of this is done yet. On your own machine the emailed code works without it, as the server writes the code to its log. `<app address>` is where players open the game, `<api address>` where the server
answers, each `https://` and a host without a path. On the server they are `ALLOWED_ORIGIN` and `API_ADDRESS`.

**Google.** In the Google Cloud console, in a project for the game:

1. The consent screen (Google Auth Platform: Branding, Audience, Data access):
   - App name: Operating Capital. User support email and developer contact: an address the owner reads.
   - Application home page: `<app address>`. Privacy policy and terms of service: pages on the same domain, needed before it is published.
   - Authorised domain: the domain `<app address>` is on, and that of `<api address>` if it is another.
   - Audience: External. Publish it before launch. Being in testing keeps nobody out: with only the two scopes below, Google does not limit sign-in to the test users listed there
     (Google's page [Manage App Audience](https://support.google.com/cloud/answer/15549945), read on 2027-01-02). To limit who can sign in, give the server a list, `ALLOWED_EMAILS`.
   - Scopes: `openid` and `.../auth/userinfo.email`, and no others. These need no security review by Google; a logo may need a check of the brand.
2. An OAuth client (Clients, Create client):
   - Type: Web application.
   - Authorised JavaScript origin: `<app address>`.
   - Authorised redirect URI: `<api address>/sign-in/google/callback`, letter for letter. To try it on one's own machine, a second client with
     `http://localhost:5173` and `http://localhost:8787/sign-in/google/callback`.
3. Of what Google then shows, the client ID goes into `GOOGLE_CLIENT_ID` and the client secret into `GOOGLE_CLIENT_SECRET`, in the server's settings
   and nowhere else. With both there, and `API_ADDRESS`, "Continue with Google" appears.

**Domains.**

- A passkey works on one domain only and cannot be moved. So players open the game at one address. A second domain redirects there and never serves the
  game itself: passkeys made on one would not work on the other.
- Passkeys belong to the host of `<app address>`. If the game may move to another host of the same domain, set `PASSKEY_RP_ID` to that domain before
  the first player adds one. Changed later, it makes every passkey useless, and people go back to the emailed code.
- Browsers open `.app` domains over https only. So the host that forwards needs a certificate as well, or the redirect is never reached.
- The redirect URI and the JavaScript origin at Google use the main domain, never the one that forwards.
- `<app address>` and `<api address>` have to be on the same domain, such as two hosts of it. Otherwise browsers do not send the sign-in cookie.
  For a test they can be one and the same: with `SERVE_GAME=1` the server gives out the page itself (`docs/cloud-setup.md`, "Testing at the server's own address").

**Emails.** They come from the address in `EMAIL_FROM`, which has to be on a domain the email provider has confirmed. `docs/deploy.md` says how to set that up.

## Settings of the build

| Variable | Meaning |
|---|---|
| `VITE_API` | Address of the server. Without it `http://localhost:8787`. `/` for a page that the server itself gives out |
| `VITE_DEV_ACCOUNT` | Test account to sign in as at once |
| `VITE_DEV_SIGN_IN` | `1` shows the test sign-in even when the server signs in by email. Otherwise it shows only when `GET /info` lists no other way to sign in, as on a development server, or when the server has no sign-in routes |

They end up in the page, where anybody can read them: never put a secret in one.

## The rule about the bundle

Nothing from `src/engine`, `src/data`, `src/server`, `src/db` or `src/ops` may be in the live app. Players would read the tuning out of it, and it would show
numbers the server did not send. `vite.live.config.ts` stops the build, and the page in development, when such a file is loaded, also by way of
another file (`src/app/kit.tsx` loads the engine, so its pieces are copied to `src/live/ui.tsx` and `format.ts`). 
`tests/liveBundle.test.ts` checks three things: that a build which loads a file of `src/engine` is stopped; that the finished live build holds none of a
list of names and sentences out of the tuning and the engine, and nothing of the sample data; and that the sample build is one file without those names,
but for what the recording itself contains. The list is a sample of telltale words, not a proof about every number. The stop in the build is what
covers all files.

Types come from `src/shared/api.ts`, which has no code in it (`tests/iface.test.ts` checks that). `src/live/types.ts` and `src/live/frozen.ts` import from it.
`tests/db.test.ts` checks that it is only imported with `import type` or `export type`, and that `src/live` imports nothing from the server's folders, types included.

Players do get the public rules of the game, numbers included, but from the server and while they are signed in: that is the catalog below.

`src/stock/parts.tsx` holds what both apps draw of the stock targets. Like `src/help` it may import React and nothing else of the game: each app hands it
the rows, the names and the way to write money.

`src/switching/parts.tsx` does the same for changing what a building makes: the product list, the two ways side by side, what is lost, the banner of a closed
building, and the grouping of the build list by building type. The live window asks `switchOptions` for the list, `switchPreview` for the product that was picked, and
the order itself for the money, once a way is chosen. `productTree` gives the headings of the build list.

`src/research/parts.tsx` does it for labs: the list of products a lab can work on, the company's research with the weeks behind it, and the list of all it has researched. The server sends
the player's own figures only (`me.research`, and `lab` on a building). The product chosen in the build sheet goes to the server as an order of its own, once the building is there (`equip.ts`).

`src/stores/parts.tsx` does it for the standard and prestige of a store, its clearance, and the list of stores in a city. The server sends the player's own in full (`prestige` on a building) and of all
stores the standard and prestige only (`stores` on a city).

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
  for a company that is private or gone. A private company's page has no such tabs. A line of either statement opens its note from `glossary.ts`.
- A part of a statement line under FIN leads somewhere (`Jump` in `screens/Fin.tsx`): a building's page, a product's panel under MKTS, PRICES, a sub-tab of
  OPS or FIN, or ME. `App.tsx` opens the other tab there, and a tap on the navigation forgets it.
- **MKTS, RANKS** (`screens/Ranks.tsx`, with the layout in `ranks.ts`) asks for `GET /ranks` when it opens and when the week changes, and sends the ETag it has. Before the first week has finished there are no boards, and the
  screen says that rankings are published after it; it says the same to a server without the route or with a world that has not started. A board with an unknown id is drawn with its id as the name. The distance to the company before ours is
  worked out from the figures as they were sent. WEALTH and RESEARCH are "as of last week"; the others name the month in `closed`, or none while it is null. The line under a board of companies says that private ones of other players are not ranked
  there, as long as no such row was sent; if the server sends one without its `value`, the row says "private" and the line that it shows its place only. The sample's boards are recorded (`sample/data/ranks.json`).
- A line of the Brief leads to the place where it can be put right: the building, FUNDING, TAX, or PRICES, STOCK or LAND under OPS (`placeOf` in `notice.ts`, with the sandbox's rules).
- `Prefs.notes` is the one switch for the officers' notes. It is in the settings, on BRIEF and on the income statement, and every `ExecRead` goes by it.

**Errors in the console that are expected.** The browser writes a line for every refused request. Before sign-in this is 401 for
`/clock`, and on a development server 401 for `/dev/claim` once the sign-in page opens, which is how the page finds out whether a test company can be had.

## The desktop layout
From 1024 pixels up the page is laid out for a desktop: a bar with the tabs, the clock and the orders on top, the sub-tabs under it, the screen in the centre and one column at the right. Below that width the page is the
phone's, unchanged.

- `src/live/desktop.css` holds every rule of it. Each is for `.app.live`, so the sandbox, which shares `app.css`, stays as it is. Wrappers with the class `contents` have no box on a phone and are columns on a desktop.
- The right column shows the desk (`Desk.tsx`: the week, waiting orders, what needs the player, cash) until something is docked. A panel (`.dock`) takes its place, and a window (`.sheet`) opens as a drawer over it.
- `desktop.ts` has `useDesktop()` and `useRoomy()` (1280 pixels) for the few places that show more columns, and the keys: Escape closes the panel or window, and 1 to 5 open the tabs. While help is on they do nothing, because help has its own.
- **MKTS, PRICES** adds the week, the volume, our price, our share and "City low–high" (`market.products[].cityRange`, a dash where there is one price everywhere). The last three need 1280 pixels: on a narrower
  page they would cut the names. From 1440 pixels "We bought" stands between the last two (`me.products[id].boughtShare`), and is left out when there is no such figure for any product. Where we took all of it ("only buyer", from 99.95%) it says so in place of 100.0%, in the panel too. The product's panel has the range and what
  we bought, with the change on the month, as lines from 1024 pixels. The phone has none of these; its panel lists the price of each city.
- **FIN** shows the current period, up to six before it, the last 12 months and each line's part of sales. How many fit depends on the width and the longest figure (`pastFit` in `screens/Fin.tsx`, `roomOf` in `desktop.ts`),
  so there are fewer on a narrower page and with exact numbers. The period that VERSUS asks for always stays. A line's panel has bars for up to twelve periods, the current one included.
  `past.ts` asks for the earlier periods (`GET /me/statements`) when a statement is opened on a wide page, once per report until the next week. Until they come, and if they do not, the page shows what `GET /me` has,
  without a word about it. A phone never asks.
- On the Brief, `BriefTables.tsx` stands beside the P&L. Where a text says "Tap", `useTap()` says "Click" on a desktop, and the help does the same with its own texts.
- A building's page has two columns (`.fac`). A lab has research, licenses and research sales at the left, its settings, land and value at the right, and the upgrades over the full width below. Without a product (`.fac-none`) the upgrades stand at the left.
- The help panel stands at the foot of the right column (`src/help/help.css`), and the steps for the desk are in `src/help/pages/desk.ts`.

## Changing settings

A plain setting is one value on something the company owns, changed without a window to confirm it: staffing, pay, upkeep, prices, stock and buying limits.
`setting.ts` has the rules and `controls.tsx` the controls (`Step`, `Pick`, `Switch`, `SettingsNote`). Screens use these and never call the server themselves.

- **`SETTINGS`** lists every setting: the order it sends, whose it is, and where the view has its value. One order carries one field, so that the server's
  replace key puts a later change in the place of the earlier one. Three are sent whole: the peaker reserve with its price, the shelf price with its markup, and the two numbers of a stock target.
- **Taps** within 600 ms of each other become one order. It goes out at once when the control leaves the page, the page is hidden or the player signs out.
  A typed number goes out on Enter or when the field is left.
- **Back to the value in force** cancels the waiting order, as does "undo".
- **Both values show:** the waiting one in amber with "from next week" ("from the week after" once orders have closed), and "now" with the one in force.
- **What is in force.** The view has the value in force and `me.waiting` the one that waits, with its order's id, which is the one that gets cancelled (see "Settings on the server").
  `setting.ts` reads both, and nothing is kept on the device. Nothing else says what waits: a screen asks `chosen` or `waitingValue`.
- **Refusals.** `wouldRefuse` shows at the control and in the tray, and the order keeps waiting. If sending fails, the old value returns with the reason.
- **Limits and steps** come from `rules.settings` of the catalog (`limitsOf` and `stepOf` in `setting.ts`; a line of `SETTINGS` names its entry in `range`, and in `reference` the product that a
  `stepShare` is a part of). Without a catalog the − and + are off. The page has numbers of its own only where the catalog has none: where an amount starts (ten steps for the soil cap, at most fifty for the
  automations' credit, 5% over the going price for the reserve), how the step for that credit grows, and the least and most of the machines, which are the building's own. The windows that place an
  order have steps of their own, as in the sandbox.
- **Held to a limit.** When the answer to an order has `held`, the control shows what the value became and says so.
- **Coming back:** a frozen company goes on only after `POST /rejoin` (no body; `{rejoining, resumesAt}`). Until then the server refuses orders with
  `frozen`. `company` in `/me` has `frozen`, `rejoining` and, until the end of the first week back, what happened meanwhile.
- **When settings are off:** while the week resolves, while the game is held and while the company is frozen, with one line that says why. During the first two
  the server would take orders; off is the page's choice there. For a frozen company the reason is "Your
  company is frozen. Rejoin the world to place orders.", also when the server refuses an order with the code `frozen`; in the `old` mode it is the line of the Brief.
  Once the player has rejoined, everything is on again with a line that says when the company resumes (`freezeBlock` in `frozen.ts`, `resumeNote` in `setting.ts`). Between the cutoff and the end of the week they stay on, with a line that changes count from the week after.
- `store.ts` has `fresh`: the view and the orders are from the same moment. It is false from when something is sent until the next answer.

To add one: a line in `SETTINGS`, its control on the screen, and a case in `CASES` of `tests/liveSettings.test.ts`, which every setting runs through.

To see the time after the cutoff on your own machine, stop the server and set `cutoff_at` of the open week in `game.ticks` to a time that has passed. Never run
the tick job or open the folder while the server runs: two programs on one `pglite:` folder can damage it.

## Actions with a window

What has several consequences opens a window from the bottom: it lists them all, and CANCEL and a button that names the action stay in place below. All of
FIN > FUNDING and ME works this way, and so do PAY TAXES in FIN > TAX, BUY and SELL on the company page, and everything physical: building, land, surveys,
freight and the quick start.

- **`window.tsx`** has `Window` (the frame, with the focus kept inside, Escape and a tap outside to close) and `ActionWindow`, which adds the preview's state,
  the note on timing and the confirm button. `useAsk` asks for a preview, `useFunded` one that may need the credit line (shown by `PayChoice`). `Stepper`,
  `ShareStepper` and `Items` are the pieces inside.
- **`preview.ts`** asks `POST /preview`. The first change asks at once, later ones after 350 ms; an answer to an older question is dropped, and until the new one
  is there the figures are dimmed and the button is off. `gateOf` says whether anything can be ordered now, and when it counts.
- **`consequences.ts`** turns an answer into lines. It computes no consequence: what the preview leaves out shows as "–".
- **The windows** are in `screens/moneyWindows.tsx` (money and the company's own shares) and `screens/tradeWindows.tsx` (trades). The course window and
  the last check before a reset are in `screens/Me.tsx`. The physical ones are in `screens/Build.tsx` (the build list and the build window), `siteWindows.tsx`
  (expand, automate, upgrades, machines, search, selling a building), `landWindows.tsx`, `freightWindows.tsx` and `Quickstart.tsx`, with their lines in
  `physical.ts`. `Wipe.tsx` starts an account over and asks for the company's name first.
- **Starting again.** The last checks before a reset and a wipe list the government grant, what stays in the player's grant reserve and when that is full again, in real time (`realTime` in `format.ts`: four weeks of the game
  are a day). A grant that takes all there is before the reserve has filled up is explained. The amount is `grant` of the preview `reset` or `wipe`. While a close or a wipe waits, the preview `reset` has the refusal the order would get; the erase window says itself that a wipe waits and shows no figures, as the preview then speaks of the next one. Once the order waits, ME > RESET and the order lists say the same (`startText`).
  The view then already belongs to the next company, so the grant is `wealth.grantOwed` and what is left is `closing.reserve.now`. One that would be refused says so there instead, with the reason (`startRefused`).
- **A wipe that is not possible yet.** `waitReserve` and `waitBetween` of the preview are the two waits, each 0 when it is not in the way, and `wait` is the larger. `wipeLines` names the one that is in the way, or both with a time each and which takes longer. The start, the grant and what is left of the reserve are always
  those of `possibleTick`, so they stand under "On that day, not today"; only `reserve.now` and `fullIn` are of today. Times are real days, as in the sandbox. `refusalKind` says which refusal it is (`reserve`, `between`, `waiting` or `life`), also in the preview `reset`. For the first two the window puts a sentence of its own in place of
  `refusal`, which counts in weeks (`wipeRefusal`); any other is shown as the server wrote it. The order list has no kind, so for a waiting wipe that would be refused the window takes the waits of the preview (`wipeWait`), when the order is for the company there is now. ORDERS and ME > RESET show the server's sentence.
- **Which company an order ends.** `resetCompany` and `wipeAccount` always carry `life`, and the server refuses them without it: the one of the preview the window shows, or else `me.company.life` (`lifeFor`). When it changes under an open window the button goes off for good (`movedText` in `window.tsx`), and
  a refusal by the server stays readable while the page fetches the company there is now (`tests/liveLife.test.ts`).
- **Tax owed** stays in cash when owners are paid: the dividend and buyback windows list it (`taxOwed`) under the cash left.
- **Taking out an upgrade** pays nothing. The window says $0 and shows cash, debt and what is left of the credit line, which shrinks as the upgrade is written off.
- **Cash or credit.** What costs money goes through `usePriced` or `useMoney` in `window.tsx`. When cash is short the button stays off until the player agrees to
  borrow the amount shown. Nothing goes over to credit by itself.
- **A new building's machines** are an order of their own that names the building, and the building has an id only once the server has shown it. `equip.ts` keeps the number under the build order's id in
  `sessionStorage` (`capital-companies-live-equip-v1`), finds the new id in `me.facilities`, and `App.tsx` sends `setMachineWant`. A reload in the same tab carries on. The machines are not ordered when the tab is
  closed in between, when the build order is cancelled or refused, or after a reload where the browser keeps no session storage. Then they have to be set on the building's page.
- **Past the complexity limit.** `complexity` of the previews `build`, `expand` and `automate` gives the lines on load and admin drag (`loadRows` in `physical.ts`). With `over` a warning says what the drag becomes; the button stays on.
- **Things a waiting order makes** are in the view at once, with an id from 1e12 up that holds only until the week runs. `orders.ts` calls them "a new building" and "new land".
- **Refusals** are the server's sentence, and turn the button off. If sending fails, the window stays open with the reason. Pressing again sends the same
  `clientId`, so that an order that did arrive is not carried out twice.
- **At once or next week.** Share and bond trades (and `finishNow`, `sourceNow`, see `AT_ONCE`) are carried out at once and say so. They are off between the cutoff
  and the new week, when the market is closed. Everything else waits for the week: "Counts from next week", or after the cutoff "from the week after".
- **Finish now for surveys.** `quickStart.finishNow.items` lists a survey only in the company's first round and while the boost lasts. Only those rows in OPS > LAND get a
  timer and FINISH NOW. The order is `finishNow` with `{ kind: 'survey', id }`. The finds can be reviewed once the whole round is back.
- **A new service fills up.** When the `build` preview has `estimate.opening.weeks`, the build window says over how many weeks the building gains its customers. Without it there is no line.
- **Cash to run it.** `firstWeeks` of the `build` preview has the cash left after the build, its machines and its first weeks of inputs and wages, and what is short. The build window warns only when `short` is above nothing (`RunningCash` in `screens/Build.tsx`, drawn by `src/stock/CashShort.tsx` in both apps). It is null while the build would be refused, and without it nothing is shown.
- **A trade has no price limit.** It is carried out at the price of the moment it arrives, which can differ from the previewed one.

To add one: its lines in `consequences.ts` with a test in `tests/liveWindows.test.ts`, a component that returns an `ActionWindow` with `answer={useAsk(preview(name, args))}` and
the order, and the order's words in `orders.ts`. An order without a named preview uses `effect(name, args)`, which gives cash and debt before and after.
`orEffect(ask, effect)` asks for that one when the server does not know the named preview yet (`unknown_preview`).

**What the previews lack.** These show as "–" or as today's value:

- a takeover: the buildings and cash gained, the debts and taxes taken on, and all debt, the complexity load and the rating afterwards. `warning` of `shareOrder` has a forecast of debt and rating instead, when the company may not be able to carry the deal. It is worked out from the other company's last published books (`publishedWarning` in `takeoverWarning.ts`), never from its running ones, and its `load.after` is null;
- paying something without enough cash: why no bond can be issued for it;
- Source now: amount and cost for each seller, as that could tell another company's stock (`offerStock` in `rules.ts`). Where even the sum would tell it, `upTo` is true, on the whole, a line or a batch, and the figures are limits:
  `cost`, `total`, `fullCost`, `cashShort`, `creditUsed` and `debtAfter` are the most it can be and `cashAfter` the least (each unit at the dearest offer used), `got` is null unless the line is filled, and a batch has no `quality`, `cost` and
  `unitCost`. The preview of the order `sourceNow` has `after: null` then. This goes for every seller, listed or not (`boundedSource` in `previews.ts`);
- selling some of a block of like buildings that came with a takeover: the price, which shows only in the cash afterwards;
- a bond held: interest that is overdue.

## Settings on the server

- **In force and waiting.** In `GET /me` every setting has the value in force. `me.waiting` lists what waits, in the order it is carried out: `order` (the id for
  `DELETE /orders/:id`), `week`, `name` and `of` (what it is a setting of), `key` (orders with the same key replace each other) and `values` by the name of the
  argument, as the server will have them. Where two entries name the same value, the later one counts. An order that would be refused is in `refused` instead.
  Orders that do something (build, buy, borrow) still show as carried out. Figures that follow from a setting are those of the value in force;
  `POST /preview` with the order tells what it changes.
- **Limits** are in the catalog, `rules.settings`, from the same numbers that check the orders. Those with `refused` are refused above `most`, the others held to it.
  Below `least` a value is held, or the limit is taken off; only `autoCredit` is refused there. `step` is one press of the sandbox's buttons. `stepShare` is that as a part of the product's
  `market.products[].reference`, or of the price itself for a fixed shelf price. For `soilSpend` and `autoCredit` the sandbox's step grows with the amount, and `step` is the least. `staff` (percent of the normal crew),
  `softwareSeats` (percent), `upkeep`, `soilFloor`, `machinesWanted` (its most is `facilities[].machines.room`), `autoCredit` (null is the whole line) and `askPrice` (our fixed price) are there too.
- **Held values.** The answer to `POST /orders` has `held: [{ field, to }]` for each number of a setting that the server held to a limit. Rounding is not in it.
- **Machines for a building just ordered.** Send `build`, read `GET /me`: the ordered building is in `me.facilities[]` with an `id` that stays while it waits and is still taken after the
  week. Then send `setMachineWant` with `{ id, want }`. These are two requests: if the page closes between them, only the building is ordered.
- **Words.** What the engine says goes through `src/server/words.ts`: no ticks, no codes in the names of buildings. Finish now and Source now are refused during the
  week's resolution with `market_paused` and "This week is being resolved. Try again in a moment."
- **Orders that wait for a week are always taken** while the week resolves and while the game is held (both for the next week). From a frozen company none are, with the code
  `frozen`, until its player has pressed rejoin. Previews work all the time.

## Where the figures of each screen are

All of this is served. These are not shown on any screen of the live app yet:

- `funding.savingsLeft`, `funding.borrowed[].overdue` and `funding.lineOn`;
- of a building: `hoursPerUnit`, `space`, `staffHint`, `seatCost`, `climate`, `seasonDemand`, `nextSlotAt`, `results[period].spent`, the machines' `ratedHours`, `wear` and `wearUndone`, and the ground's `soilCare` and `unitCost`;
- `companies[].summary.opening` and `soFar`; `land.holdings[].empty` and the `idleTax` of finds and offers; `products[id].ask`, `shelf`, `goingShelf` and `lastWeek.margin`; `founder.wealth.companyValue`; `founder.closed`; and the terminals' `levelRoom` of the catalog.

The screens use the rest. `own` is a part of `me`, which only the company's own player gets; the rest is the same for everybody.
Each equals what the sandbox shows for the same world (`tests/viewFields.test.ts`).

- **FIN** (own): `facilities[].results[period].spent`, what went into a building. Null where an old save did not keep it.
- **FIN, earlier periods** (own): `GET /me/statements?report=month|quarter|year&back=n` answers `{ report, past }` (`PastStatements`). `past` has statements like those in `me.money.statements`, newest first, so
  `past[0]` is that report's `prior`. `back` is how many: at most, and when left out, 12 months, 8 quarters or 4 years. There are fewer while the company is young; its books keep every month end since they began, and begin
  again with a new company. They are not in `GET /me`, to keep that answer small. Only the asker's own; other companies' earlier periods are not served.
- **FUNDING** (own): `funding.savingsLeft` (what household savings still have for new bonds and shares this week), `funding.borrowed[].overdue`,
  `funding.lineOn` (the worth of assets and the stock that the line is drawn on). Previews: `bondCall` for paying a bond back early, `heldBondSale` for one held,
  `payTaxes` (due, cash after, what is short); `newShares`, `ownShareSale` and `tender` have `sharesAfter`, all shares there are afterwards.
- **Building** (previews): `build`, `expand` and `automate` have `weeks` and `complexity`: the load `before`, `underWay` (a building under way has no crew) and `after` (open, with
  its machines and the whole crew at the staffing set), the `limit`, `over`, `dragBefore`/`dragAfter` (the admin rate) and `adminBefore`/`adminAfter` (that rate on the payroll, in cents
  a week, as the sandbox shows it for a takeover). Null where the building cannot go up whatever it costs. `expand` and `automate` also have `refusal`, `cost` and what is short.
  `build` has `estimate.opening.weeks`, how long a new service takes to gain its customers, where the engine gives one.
- **Terminals, lanes, surveys** (previews): `terminal.weeks`; the week its new levels should have is in `terminal.use` (a part of 1), `fee`, `wages`, `otherCosts` and `profit` (after tax) in cents, and `roic` a year,
  null where none can be built. With `plotId` (an empty plot of ours in the right district, for a new terminal only, and to be sent with `openTerminal` too) `cost` and `land` are what is still to be paid and `rent` is that of all its land;
  the expected week stays that of the quote, with all land at today's price, as for a building. Without `plotId` new land is taken, and priced; `lane.traffic` is the fees a week that the lane's traffic would pay; `survey.next` is what one more plot costs, null at the most.
- **MKTS**: `market.products[].reference`; `market.products[].cityRange`, `{ low, high }` of the prices in `cityPrices`, null where there is one price everywhere; in the catalog `rules.freight.terminals[].levelRoom` and `products[].graded` (false for power). Preview `terminal` has the cost of a level.
- **Company page**: `companies[].summary.opening`, the balance a company began with, while only one month has closed; `soFar` in `GET /companies/:id/statements`, one
  statement over the months closed so far, up to twelve. `soFar.changes` says which changes there is something to compare with; null before the first month.
- **Facility page** (own): `facilities[]` has `hoursPerUnit`, `space` (floor, largest crew and its hours), `staffHint`, `seatCost`, `climate`, `seasonDemand`, `nextSlotAt`;
  `machines` has `ratedHours` (also per group and offer), `wear`, `wearUndone`; `ground` has `soilCare` and `unitCost`. `ground` is null for a building that is only ordered.
- **Land** (own): `land.holdings[].empty` (cost, what the city pays now, refund later, survey fee, deposit), `idleTax` on `found[]` and `listed[]`, and
  `land.offers[]`, which says by `id` which of the public `land.offers` are ours and what tax the others would bring.
- **What we buy** (own): `products[id].boughtShare`, `{ share, was, rough, roughBefore }`: our purchases in the last closed month over all units of the product that changed hands then, whoever bought and sold them, the exchange's own supply among them; imports are in
  neither. The parts of all buyers add up to 1. What a maker uses itself is never sold, so it does not count: the only buyer of a raw material whose makers use their own has 1, however much is made (`volume` is the depth of the market, not
  what was sold). `was` is the month before, null if it is not known. Null when we bought none and until a month has been counted in full.
- **Who sold it**: `share` and `was` in `market.products[].lastMonth.rows` and in `companies[].unitShare` are parts of the same total as `boughtShare`, all that changed hands. Where the exchange supplied some itself they add up to less than 1, and
  `lastMonth.units` is what companies sold, not that total. `companies[].marketShare` is of the money companies took, as the exchange's own sales are not kept in money. Only listed companies have these, and a
  row of their own; all private ones are the last row, with `company: null`. While one or two private companies sold a product, its shares are in tenths for everybody, `units` and the private row's `avgPrice` are null and `rough` is true (`shares.ts`). `roughBefore` says the same of the month before: of `was` in the rows and in `companies[].unitShare`, and of `companies[].marketShareBefore`.
  Our own parts, listed or not, are in `me.about` (`mainCity`, `marketShare`, `marketShareBefore`, `unitShare`, and `rough` and `roughBefore`, the products in tenths in the last month and in the one before): those and `boughtShare` are in tenths while exactly one other private company sold the product. In a world from before months were counted the shares are of what companies
  sold, until the first month counted in full; that month has `was` null.
- **What can be made, and room at ports** (`views/room.ts`): `cities[].capacity` of a product is null, and `cities[].terminals` of a kind have `companyRoom` and `companyUsed` null, `cityUsed` in quarters of `cityRoom` and `rough` true, where one or two
  companies are in the sum and one of them is private. Previews go by who asks: where the only other company in the sum is private, its part is in quarters and `rough` is true. That is `capacity` and `room` in `build.market`, `build.cities[]` and `buildList[]` (quarters of what
  is wanted, at most all of it), and `companyRoom` in `terminal` (quarters of the city's own room, one at least), whose `use`, `fee`, `otherCosts`, `profit` and `roic` follow from that. The screens put "~" before these, or "little", "enough made" and "some", and say once on each screen or window why (`ROUGH_MADE` in `physical.ts`, `ROUGH_PORTS` in `screens/Mkts.tsx`). No screen shows `cities[].capacity`.
- **What companies use** (`views/room.ts`): `market.products[].businessNeed` goes by the same rule and is null where it would tell one private company's need. In the previews our own need is exact; where the only other user is private, its need is in
  quarters of what the exchange deals in a week (`depthMilli`), `build.market.business` is the sum and `build.market.roughNeed` is true. Every `room` in `build` and `buildList` goes by that sum, and is null where nothing is left to measure by; `buildList[].rough` is true
  where either figure is rounded. Computer-run companies count as companies, private or listed; homes, the government and the exchange are not in this sum. The screen writes "companies use ~X" or "little", and "not known" for a `room` that is null.
- **What was paid for freight** (`views/room.ts`): `freight.lastWeek.rough` lists which of its figures are in quarters of `paid`. `carriers`, `lanes` and `terminals` are where one or two companies were paid and one of them is private; `public` is whenever one of those is,
  and `cityTerminals` with `terminals`, or the rest could be taken from `paid`. The screen puts "~" before them, or "little".
- **The quote for a port** is rough whenever the city's `terminals` entry is for the sake of somebody else: also with two other companies there, one of them private. Levels are few and all alike, so the sum of two levels is one each.
  The steps for ports are quarters of the city's own room, or three levels of a company's where that is more, as in a small city (`portStep`); that goes for `cityUsed` too.
- **How the screens say it.** `partOf` and `movedPart` in `screens/Company.tsx` write every part of a market: "~60%" in tenths, "under 5%" for none of them, and a dash for the change when either month is in tenths, with a line under the table that says why (`ROUGH`, `ROUGH_BEFORE`).
  Both months have their own flag (`isRough`, `wasRough`). The company page reads our own company from `me.about` (`aboutOf`). In Source Now
  `upTo` puts "up to" before each limit (`upTo` in `physical.ts`) and "at least" before what is left. A lane without an `owner` reads "privately owned" and opens nothing.
- **Ranks**: `GET /ranks` answers `Ranks` (`views/ranks.ts`), one answer for each asker. `boards` are `wealth`, `largest`, `profit`, `growth` and `research`, always in that order, as the help finds them by it. Each has `unit`, `total`, the first hundred in `top`,
  `mine` (null without a place) and, for who is further down, `around`: two rows on either side, which can be in `top` as well. `asOf` is the date of the last finished week and `closed` the last closed month, null before there is one. Equal figures share a rank. `rules.ts` (`RANKS`) says what is seen of others:
  private companies are taken out before the rows are numbered and counted, and the wealth of others is rounded, with `rough` true. Computer-run and frozen companies are never on it. Without a sign-in it is refused with `not_signed_in` (401); an account without a company gets the boards with `mine` null;
  a world that has not started answers `world_not_ready` (503), and before the first week has finished `boards` is empty. With the ETag in `if-none-match` an answer that still holds is 304.
- **Our prices** (own): `products[id].ask`, `goingShelf`, `shelf` (what a markup is taken on), `lastWeek.margin` of a store.
- **ME** (own): `founder.wealth.companyValue`, `founder.closed`. Previews: `course` with a `level` for what it does next, `reset` for any plan, `wipe` with `weeksBetweenWipes`, the weeks there have to be between two wipes; `wait`, `waitReserve`, `waitBetween`, `possibleTick` and `short` say when a wipe is possible, which needs the full start, and `refusalKind` why it is not. `life` in `company` and in the previews `reset` and `wipe` says which company it is, for the orders `resetCompany` and `wipeAccount` to send back.
- **Bonds**: an offer of a company that owes more than its rating allows is refused (`order_refused`), and the preview `bondIssue` says the same. A larger offer than there is room for is taken, and sells up to the room.
  `bondIssue` has the limit that applies in `limit` (`demand`, `debtCap`, `poolWeek` or `poolShare`), what it leaves room for in cents in `limitRoom`, and the sentence on it in `why`. The window shows `why` and then "So it sells up to" `limitRoom`.
- **Money in a preview** is in whole cents, also where the engine reckons in parts of one.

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
3. A plain setting goes through `SETTINGS` (see above). Anything with consequences gets a window (see above). Both send a name from `src/server/orders/registry.ts`. The view that follows has the order carried
   out already, a setting in `me.waiting`, and `refused` says if it would fail. Give it its words in `orders.ts`; a test fails when an order has none.
4. Run `npm run typecheck`, `npm run build:live` and `npx vitest run tests/live`, which runs every test file whose name begins with `live`.
