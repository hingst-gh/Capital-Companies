# CLAUDE.md — Architectural Guardrails for Operating Capital

These are the rules for anyone, person or AI, who changes this repository. They describe the game as it is built. What the game does is in [docs/PRD.md](docs/PRD.md), where the work stands is in [TASKS.md](TASKS.md), and the owner's first specification is kept unchanged in [docs/PRD-v1.3-original.md](docs/PRD-v1.3-original.md). Where that first specification and this file disagree, this file and the code are right.

## 1. Project Identity
Operating Capital is a deterministic, shared-world enterprise and corporate finance simulation MMO with a mobile-first financial terminal UI. All economic outcomes emerge deterministically from market supply and demand, operating leverage, machine and soil wear, resource depletion, debt maturities, and the economic cycle.

There are two apps over one engine: an offline **sandbox** for development and playtesting, and the **live** app, which talks to a server that runs one world for all players.

## 2. Non-Negotiable Simulation Invariants
1. **No Random Event Cards:** Do not introduce RNG pop-up dilemma or disaster cards. Chance is restricted to land survey rolls (how large and how rich a find is), drawn from the saved seed so that a week can be replayed. Tick clearing and accounting are strictly deterministic: the same world and the same orders always give the same result. The order in which human companies buy and sell within a week changes each week, but it is computed from the tick and the company, not rolled.
2. **Double-Entry Accounting Conservation:**
   - Every company and every personal ledger must satisfy `Assets === Liabilities + Equity` after every atomic operation and tick step.
   - Store all monetary balances and prices in integer minor units (whole cents, within the safe integer range) inside `/src/engine` to avoid IEEE-754 floating-point drift.
   - Market trades conserve cash strictly (`Buyer Cash Out === Seller Cash In + Explicit Freight/Tariff/Fee Sink`).
3. **Strict Corporate Veil:**
   - The founder's personal money and the company's books are separate from the first day. There is no unincorporated starting tier.
   - Cash moves between them only by money the founder puts in (which buys new shares when the company is public), pro-rata dividends, share sales and buybacks, and the settlement at a reset.
   - Personal taxes are `$0` during active play and apply exclusively at the `Company Exit / Reset` settlement, with one exception decided by Drenin on 2026-12-31: personal money put into a company above the restart allowance, counted over that company's life, pays the exit tax curve on its way in (`entryTax`). The payment of company debts from the owner's personal cash when an absent player's company freezes is not taxed and does not count toward that total (decided by Drenin on 2026-12-31).
   - Corporate taxes accrue each tick into `Taxes Payable` without auto-deducting cash. The bill locks at the year end (every 48 ticks), can be paid by hand during a 12-tick grace window, and what is still unpaid then becomes an amortizing government tax loan.
4. **Dual Cadence (6-Hour Ticks vs. Real-Time Personal Investing):**
   - Buying, production, sales, wages, interest and tax accrual resolve strictly on the tick (`1 Tick = 6 Hours = 1 Game Week`; `4 Ticks = 1 Month`; `12 Ticks = 1 Quarter/Season`; `48 Ticks = 1 Year`).
   - Published prices (asks, service prices, shelf prices, direct-sale settings) wait in a queue and become active when the next tick begins. Internal settings (crew size, pay, upkeep, soil care, buying limits, stock targets) apply when the next tick resolves.
   - In the live game every other company order (building, land, debt, dividends, bonds, shares, reset) waits and is carried out just before the next tick resolves. In the sandbox it is booked at once.
   - The founder's own trades in shares and bonds are manual-only and execute at once. `Source Now` and `Finish now` are deliberate exceptions that act between ticks; do not add others without the owner's decision.
5. **Single Active Operating Company Rule:**
   - A player controls at most ONE active operating company at a time, while holding any number of passive, non-controlling personal positions in other companies. A takeover merges the target's assets, debt and Complexity Units (`CU`) directly into the acquirer's sole company.
6. **Computer-run companies stabilise markets and nothing more.** They do not invest in other companies' shares and do not take over players. A player may hold only a small capped share of one.

## 3. Tech Stack & Repository Structure
TypeScript throughout, with Vite, React, Tailwind CSS and Vitest. The server uses Hono and PostgreSQL (PGlite in tests).

- `/src/engine`: Pure TypeScript deterministic simulation engine (zero React/DOM imports, no clock and no network). Must be executable headlessly via CLI and Vitest.
- `/src/data`: Declarative configuration (`constants.ts`, `finance.ts`, `recipes.ts`, `shells.ts`, `cities.ts`, `land.ts`, `labor.ts`, `households.ts`, `government.ts`, `retail.ts`, `transport.ts`, `features.ts`, `executives.ts`). Keep all tuning numbers and base prices centralized here.
- `/src/app`: The offline sandbox (React, mobile-first), with the playtest clock.
- `/src/live`: The live app. It must not bundle the engine or `/src/data`: it shows what the server sends, and estimates and previews are server calls.
- `/src/server`: HTTP API, order queue, tick job, per-player views and operator tools.
- `/src/db`: PostgreSQL schema, numbered migrations and transactional storage with a lock per world for the tick.
- `/src/shared`: Types the server and the live app both use.
- `/src/help`, `/src/stock`, `/src/switching`, `/src/research`, `/src/team`: Help pages and the guided tour, and screen parts that both apps draw.
- `/src/ops`: The weekly record and health report for running the live game.
- `/tests`: Vitest unit tests and multi-year (200+ tick) invariant simulation suites. `/scripts`: playtests, studies and generators.

## 4. Agent Workflow Rules
- **Engine Before UI:** Implement and unit-test `/src/engine` data structures and formulas for a piece of work BEFORE building its React components.
- **Mandatory Post-Edit Verification:** After completing any task or editing `/src/engine`, run `npm test` and `npm run typecheck`. Fix any accounting imbalance, `NaN`, or negative inventory bug before moving to the next task.
- **Saved games must keep loading:** a new saved field needs a new entry in `UPGRADES` (`src/engine/migrate.ts`) and a higher `SAVE_SCHEMA` (`src/engine/state.ts`). Refer to companies and founders by their stable ids, never by name.
- **Every player order is registered:** add it to `src/server/orders/registry.ts` and to `tests/orderCases.ts`, and check its inputs (`src/engine/validate.ts`). The server never passes on engine-only arguments.
- **What a player may see is a whitelist:** the server's views (`src/server/views`) send only what a player is allowed to know about other companies.
- **Keep the documents true:** a change to a rule updates `docs/PRD.md` and the help text for its screen in the same pull request. Maintain `TASKS.md` at the root, checking off sub-tasks only after tests pass.
- **The repository is public for now:** never commit secrets, keys or account details, and keep tuning numbers and best strategies out of the prose documents.
