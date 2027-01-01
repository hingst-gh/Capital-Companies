# CLAUDE.md — Architectural Guardrails for Operating Capital (v1.3)

## 1. Project Identity
Operating Capital (v1.3) is a deterministic, shared-world enterprise and corporate finance simulation MMO with a mobile-first financial terminal UI. All economic outcomes emerge deterministically from market supply/demand, operating leverage, equipment/soil wear, resource depletion, debt maturities, and macro cycles.

## 2. Non-Negotiable Simulation Invariants
1. **No Random Event Cards:** Do not introduce RNG pop-up dilemma or disaster cards. Stochasticity is restricted exclusively to explicit Geological/Land Prospecting rolls; tick clearing and accounting are strictly deterministic.
2. **Double-Entry Accounting Conservation:**
   - Every corporate entity and personal ledger must satisfy `Assets === Liabilities + Equity` after every atomic operation and tick step.
   - Store all monetary balances and prices in integer minor units (cents or micro-dollars via `bigint` / safe integer helpers) inside `/src/engine` to avoid IEEE-754 floating-point drift.
   - Market trades conserve cash strictly (`Buyer Cash Out === Seller Cash In + Explicit Freight/Tariff/Fee Sink`).
3. **Strict Corporate Veil:**
   - Once incorporated past Tier 1 (`Garage Sole Proprietorship`), `PersonalLedger` and `CorporateLedger` are legally separate entities.
   - Cash moves between them only via formula-bounded `ExecutiveSalary`, pro-rata `Dividends`, `ShareSales/Buybacks`, or `EquityInjections`.
   - Personal taxes are `$0` during active play and apply exclusively at the `Company Exit / Reset` settlement screen, with one exception decided by Drenin on 2026-12-31: personal money put into a company above the restart allowance, counted over that company's life, pays the exit tax curve on its way in (`entryTax`). The payment of company debts from the owner's personal cash when an absent player's company freezes is not taxed and does not count toward that total (decided by Drenin on 2026-12-31).
   - Corporate taxes accrue each tick into `Taxes Payable (Taxes Owed to Date)` without auto-deducting cash, locking at Tick 48 for a 12-tick Q1 manual payment grace window before converting unpaid balances into an amortizing `Government Tax Loan`.
4. **Dual Cadence (6-Hour Corporate Ticks vs. Real-Time Personal Investing):**
   - Corporate procurement, production, B2C sales, and syndicated pool clearing resolve strictly on the 6-hour tick boundary (`1 Tick = 6 Hours = 1 Financial Week`; `4 Ticks = 1 Month`; `12 Ticks = 1 Quarter/Season`; `48 Ticks = 1 Year`).
   - Public price/bid edits queue with a 1-to-2 tick `Published for Next Cycle` catalog latency; internal operational edits (shifts, par ceilings, technician headcount, debt paydown) stage for the immediate upcoming tick.
   - Personal Ledger stock, ETF, IPO, and secondary bond trades are manual-only and execute immediately in real time against the order book / market-maker.
5. **Single Active Operating Company Rule:**
   - A player controls at most ONE active operating company at a time (while holding unlimited passive non-controlling personal brokerage positions). Any M&A acquisition merges assets, debt, blueprints, and Complexity Units (`CU`) directly into the acquirer's sole company.

## 3. Tech Stack & Repository Structure
- **Monorepo / Modular Layout:**
  - `/src/engine`: Pure TypeScript deterministic simulation engine (zero React/DOM imports). Must be executable headlessly via CLI/cron and Vitest.
  - `/src/data`: Declarative configuration (`constants.ts`, `recipes.ts`, `cities.ts`, `archetypes.ts`). Keep all tuning exponents and base prices centralized here.
  - `/src/db`: Relational schema & transactional repositories (PostgreSQL / Supabase or Prisma + SQLite/Postgres local dev) supporting atomic tick locks.
  - `/src/app` & `/src/components`: Mobile-first React + TypeScript + Tailwind CSS UI (5 primary navigation tabs + persistent Playtest Clock Controller in sandbox mode).
  - `/tests`: Vitest unit and multi-year (200+ tick) Monte-Carlo/invariant simulation suites.

## 4. Agent Workflow Rules
- **Engine Before UI:** Implement and unit-test `/src/engine` data structures and formulas for a milestone BEFORE building its React components.
- **Mandatory Post-Edit Verification:** After completing any task or editing `/src/engine`, run `npm test` and `npm run typecheck`. Fix any accounting imbalance, `NaN`, or negative inventory bug before moving to the next task.
- **Track Progress:** Maintain `TASKS.md` at the root, checking off sub-tasks only after tests pass.