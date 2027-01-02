# Operating Capital

Operating Capital is a business and corporate finance simulation for the browser, designed for phones first. You found a company, buy or
rent land, put up farms, mines, factories, shops or offices, hire people, buy machines and materials, and sell what you make to households,
to other companies and to the government. Every company keeps full books: an income statement, a balance sheet and a cash flow statement.

It is meant to be one shared world for many players, beside companies run by the computer. There are no random event cards. Prices, wages,
freight and demand come out of what everybody in the world makes, buys and sells. The only dice are in the search for land and mineral
deposits.

Time moves in weeks. In the shared world one game week takes six real hours. Four weeks are a month, twelve a quarter and 48 a year. Players
give their orders while a week is open, and the whole world is worked out at once when it ends. The code calls this moment a "tick".

## Where the project stands

**The game runs on your own machine. Nothing is online yet.** The sandbox, the live app, the server, the database and the operator's commands are
built. None of it has been deployed to the cloud, so there is no public game to sign in to.

### What is built

**The simulation engine** (`src/engine`, with its numbers in `src/data`). It is plain TypeScript, needs no browser, and can be run from a command
line. It simulates:

- **Products.** 96 goods and services in seven industries: the designer's catalog of 91 less one that was merged, synthetic rubber split from tires, and five made for the government (M30 to M32, T15 and
  T16). Each has a recipe, and most need something another building makes.
- **Cities and people.** Cities with their own districts, land prices, climate, wages and limited number of workers. People move to where the
  jobs are. Households spend by class: three kinds of workers, the jobless, and owners who live off company profits. The government buys goods too.
- **Running buildings.** Output follows the number of Employees, with a best staffing level and less gained beyond it. There are no shifts. Machines are products of their own,
  with a quality, and they wear out with use. Buildings can be expanded, automated and given upgrades.
  A building can also change to another product of its building type, for a tooling charge or by closing for some weeks. Machines it no longer needs can be put up for sale to other companies.
- **Land and nature.** Buying or renting land, surveys for better ground, crops that take time to grow, soil that wears out, and mines that run empty.
- **Trade and freight.** Companies buy from each other, and imports fill gaps. Goods travel by truck, sea and air and the buyer pays for the distance. Companies can run depots, lanes,
  ports and airfields.
- **Stores and stock.** Shops and cafes hold goods to targets the player sets, with a forecast beside them and optional automatic stocking.
- **Borrowing and owning.** Credit ratings, a credit line, bonds, going public, shares, dividends, buybacks, takeovers between players'
  companies, default and winding up. Computer-run companies can be invested in up to a limit, but not taken over.
- **Taxes.** Income tax adds up during the year and becomes a bill at year end. If it is not paid within the weeks of grace, it turns into a
  government loan.
- **Executives.** Six seats that can be hired and raised level by level, for a fee and weekly pay. Three of them lift what the company can manage, and all make their part of it work better.
- **The founder.** Management skills, experience and courses by industry, a limit on how complex a company the founder can run well, and a
  reset that closes the company and starts another with what was learned.
- **New and absent players.** A quick start for the first days, a complete wipe of an account, and a freeze for the company of a player who stays away.

**The sandbox** (`src/app`). The whole game in one browser page for one player, with computer-run companies around them. It has a clock bar to move time on
by hand and a drawer to try other settings. The game is saved in the browser.

**The live app** (`src/live`). The page for the shared world. It contains no engine and no tuning numbers: it shows what the server sends and
sends orders back, and its build fails if engine code would end up in it. It has a landing page, sign-in, naming a company, the same five tabs as the sandbox (BRIEF,
OPS, MKTS, FIN and ME), a preview before orders that matter, and a wider layout for desktops. A separate build shows it with recorded sample data and no server.

**The server** (`src/server`, with the database in `src/db`). It keeps one world for many players in PostgreSQL. It takes orders, works out each week in a separate job,
and shows every player only what they may see. Players can sign in with a code by email, with Google, or with a passkey such as a fingerprint.

**Operator tools** (`src/server/operator`). Commands for whoever runs a playtest: save and restore copies of a world, send all players back to the start, start the economy or
the world again, bring a running world in line with new settings, and see who would gain or lose by a change. They work from a command line only.

**The health report** (`src/ops`). It measures a game against the owner's goals, such as whether the books balance, and flags patterns
that may be exploits, such as goods, land or shares that pass between players far from their market price. The tick job keeps a record of each week for it,
and `npm run operator -- report` prints it. Some goals wait for records that the game does not keep yet.

**Help and tour** (`src/help`). A "?" that explains each page, and a guided tour for new players. Both apps use it.

### What is not built, or not live

- **Hosting.** There is an image (`Dockerfile`), and scripts, a deployment from GitHub and a guide for Google Cloud (`docs/cloud-setup.md`), but no cloud service, database, schedule, backup or alert has been set up.
- **Real sign-in.** The code for email and Google is there. There is no account with an email service yet and no Google client, so neither has
  been used for real. Google's button still needs its official look.
- **Phone apps.** There is only the web version.
- **Leaderboards and payments.** No code for either.
- **Parts of the original design.** Jobs for players as specialists, player-run
  banks, real estate trusts and funds with rules of their own (they run as ordinary service companies), bank securitization, antitrust rules,
  and a central bank that moves interest rates.

`TASKS.md` has the full record, and `docs/deploy.md` says what is missing before launch.

## Running it

You need Node.js. The project is run with version 22.24, which is also the one in the `Dockerfile`. Then:

```
npm install
```

### The sandbox

```
npm run dev
```

Open the address it prints, normally http://localhost:5173. `npm run build` puts the same game into one file, `dist/index.html`.

### The tests

```
npm test
npm run typecheck
```

`npm test` runs all test files in `tests/`. They cover the books, the rules of the game, old saves, the server and both apps. They need no separate
database, as they use a small PostgreSQL that runs inside the test.

### The live app with a local server

```
cp .env.example .env          # settings for your own machine; nothing in it is secret as it stands
npm run tick -- --new --now   # makes a database and a world, and runs its first week
npm run server                # leave this running
npm run dev:live              # in a second terminal
```

Open http://localhost:5173, press SIGN IN, and choose START A TEST COMPANY under "Developer sign-in". The address has to be `localhost`, and the
sandbox cannot run at the same time because it uses the same port.

To run the next week, stop the server, run `npm run tick -- --now`, and start the server again. The local database lets in one program at a time. With
a PostgreSQL server in `DATABASE_URL` nothing has to be stopped. `docs/live-app.md` has the details, signing in by email among them.

## All commands

Options go after `--`, as in `npm run tick -- --now`.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the sandbox for development |
| `npm run build` | Builds the sandbox as one file, `dist/index.html` |
| `npm run dev:live` | Starts the live app for development; it needs the server |
| `npm run build:live` | Builds the live app as one file, `dist-live/live.html` |
| `npm run preview:live` | Serves the built live app on your own machine |
| `npm run build:sample` | Builds the live app with sample data and no server, `dist-sample/sample.html` |
| `npm run record:sample` | Records that sample data again from a running development server, and overwrites the old |
| `npm test` | Runs the tests once |
| `npm run typecheck` | Checks the types of all TypeScript code without building anything |
| `npm run server` | Starts the HTTP server of the shared world |
| `npm run tick` | Works out the week that is due. `--now` does the open week at once, `--new` makes a world first (`--grow 60` plays it 60 weeks forward before anybody joins), `--watch 60` runs a week every 60 seconds |
| `npm run db:migrate` | Brings the tables of the database in `DATABASE_URL` up to date |
| `npm run operator` | Runs an operator's command, such as `-- copy list`; see `docs/operator-tools.md` |
| `npm run load:test` | Plays many people at once against the real server and tick job; needs a local PostgreSQL |
| `npm run playtest` | Balance report: every product run alone, then whole growth strategies, all played by test bots. Takes some minutes |
| `npm run playtest:reset` | Plays one founder over months, with or without resets, and reports how their skills and money grow |
| `npm run watch:report` | Plays a game, or continues a saved one, and prints the health report |
| `npm run study:stock` | Compares ways of stocking stores; with `-- --write` it updates `docs/stock-study.md` |
| `npm run gen:returns` | Measures what each product earns and adjusts computer-run companies' pricing. Overwrites `src/data/rivalReturns.ts` |
| `npm run gen:labor` | Works out first labor numbers for every recipe. Overwrites `src/data/labor.ts`, edits by hand included |

## What is in each folder

| Folder or file | What it holds |
| --- | --- |
| `src/engine` | The simulation: the week, the books, markets, land, people, freight, credit, shares, skills, test bots, and the upgrade of old saves |
| `src/data` | The catalog (`recipes.ts`), the main tuning values (`constants.ts`), and tables for finance, land, labor, households, government, stores, freight and building upgrades |
| `src/app` | The sandbox app, and the base stylesheet both apps use |
| `src/live` | The live app: `screens` for the tabs and windows, `door` for landing, sign-in and joining, `sample` for the preview with sample data |
| `src/server` | The server: `http` for routes and sign-in, `tick` for the weekly job, `orders` for what a player may order, `views` for what a player may see, `operator` for the operator's commands |
| `src/db` | Storing and reading worlds, orders, accounts and weeks. `migrations` has the SQL files that make the tables |
| `src/ops` | The health report, the exploit detectors, and the comparison of a change before and after |
| `src/help` | The help and the tour. Their texts are in `pages` |
| `src/shared` | The types the server and the live app agree on |
| `src/stock` | The parts of the stock target screens that both apps draw |
| `src/team` | The parts of the executives' screen that both apps draw |
| `src/switching` | The parts of the "Change product" window that both apps draw |
| `src/stores` | The parts about store prestige and clearance that both apps draw |
| `src/research` | The parts about labs and research that both apps draw |
| `tests` | The tests and their helpers. `fixtures/saves` has old saved games, to prove that they still open |
| `scripts` | The programs behind several commands above, and studies that are run by hand, such as `bench-tick.ts` and `takeover-study.ts` |
| `docs` | The documents listed below |
| `index.html`, `live.html`, `sample.html` | The pages of the sandbox, the live app and the preview with sample data |
| `Dockerfile`, `.env.example` | The server's image, and every setting of the server explained |

Some rules hold throughout:

- Money in the engine is whole cents. Each ledger is double-entry, and it is checked after every week that the books balance.
- `src/engine` uses nothing from the browser. The same code runs in the sandbox, on the server and in the tests.
- The designer's catalog in `recipes.ts` is kept as it was written. `src/data/balance.ts` works out from it, and from the tuning values, the recipes that the game runs on.

## Other documents

| Document | What it is |
| --- | --- |
| `docs/PRD.md` | The game as it is built, feature by feature |
| `docs/PRD-v1.3-original.md` | The designer's original specification, version 1.3, unchanged. Much of it was later decided differently, and some of it is not built |
| `TASKS.md` | What has been done and what is open, piece by piece |
| `CLAUDE.md` | Working rules for the AI assistant that writes the code |
| `docs/live-app.md` | How the live app works, how to run it, and how it talks to the server |
| `docs/deploy.md` | How to put the server on Google Cloud, what is missing for that, and the load test results |
| `docs/cloud-setup.md` | The owner's steps for the cloud project: what to click and run, what it costs, why a fork cannot deploy and how to undo it |
| `docs/operator-tools.md` | The operator's commands for playtests |
| `docs/plans/capital-markets.md` | The plan behind ratings, bonds, shares and takeovers |
| `docs/plans/households-government.md` | The plan behind household classes and government buying |
| `docs/land-districts-plan.md` | The plan behind land, districts, surveys, ports and airfields |
| `docs/stock-study.md` | A study of what automatic stocking is worth; the tables are made by `npm run study:stock` |
| `src/help/README.md` | How to write the help texts and the tour |
| `docs/LICENSING.md` | How the game is protected, and what to settle with a lawyer |
| `LICENSE`, `THIRD-PARTY-NOTICES.md` | The license of the game, and those of the software it uses |

## Naming

- The title is **Operating Capital**, in short **OpCap**, or `OPCAP` where the look is that of a terminal.
- The full storefront title is "Operating Capital: Enterprise & Market MMO".
- **The OpsX** (Operations & Exchange Clearinghouse) is the exchange inside the game, where goods, bonds and shares are traded.
- The chosen address of the game is **operatingcapital.app**. Nothing runs there yet.
- A basic trademark search found no live mark that conflicts. A lawyer's clearance search is still to be done before launch.
- "Capital Companies" was the working title. It stays on purpose in the name of the repository and the package, in the keys the browser saves under, and in the id of save files.

## License

Proprietary. Copyright (c) 2026 Drenin Hingst. All rights reserved. The repository can be read by anyone at the moment, but that gives no right to
use, copy or distribute anything in it without written permission. See `LICENSE`, `THIRD-PARTY-NOTICES.md` and `docs/LICENSING.md`.
