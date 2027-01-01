# Product Requirements Document (PRD): Operating Capital (v1.3)

## 1. Product Overview & Core Loop
**Operating Capital** (working title: Capital Companies) is a persistent, mobile-first economic and financial simulation MMO inspired by *Capitalism Lab*, *Virtonomics*, and *Sim Companies*. Players progress from a Phase 0 starter role (Specialist employee or Garage Sole Proprietor) to scaling multi-region supply chains, issuing stocks and rated corporate bonds, operating Chartered Banks or Public REITs, and eventually exiting via a voluntary 6-to-12-month company liquidation/reset loop.

### Core UX Principles
- **Day-1 Financial Transparency:** Full 3-Statement Accounting (Income Statement, Balance Sheet, Cash Flow Statement) and FP&A diagnostics (ROIC, WACC, FFO, unit contribution margins, itemized SG&A, Taxes Payable float, and Macro Telemetry) are unlocked from Tick 1. Clicking any line item opens a non-blocking **"Real-World Finance Parallel"** drawer explaining the metric and its gameplay impact.
- **Management by Exception (Mobile-First):** Daily operations run autonomously on pull-based inventory par targets and tolerance bands. Players intervene primarily via a 5-tab mobile-first interface:
  1. **Executive Brief (Home):** Prioritized Exception Inbox from C-Suite roles (broken supply tolerances, margin compression, CFO tax-encroachment warnings, 8-tick Direct Loan cards), P&L snapshot, and Complexity Unit (`CU_total / CU_cap`) gauge.
  2. **Operations & Nodes:** `City -> District -> Neighborhood` map, stochastic land/deposit prospecting, facility build/divest-and-lease controls, shift/technician sliders, maintenance caps, and Input/Output Tolerance Bands.
  3. **Markets & Discovery:** Live Commodity & Utility Exchange, searchable EDGAR-style Corporate Cap-Table Registry, Macro & Seasonal Telemetry, Antitrust Bulletins, and the `$N-1 / N+1$` Process Study & Degree tree.
  4. **Corporate Finance (Treasury & FP&A):** 3-Statements, Accrued Tax Float & Q1 manual payment button, Dual-Channel Credit (Syndicated Pool + Direct Bilateral Loans), Conduit Warehouse Tap Board, Bond/IPO Issuance, Bank/REIT Policy Sliders + Opt-In Deal Desk, and C-Suite Headhunting.
  5. **Personal Ledger (Owner / Brokerage):** Strictly separated personal cash, real-time stock/ETF/bond trading, salary/dividend/equity-injection transfers, Specialist job contracts, formal degree tuition, and the 4-Tick Company Exit & Concave Reset screen.
- **Sandbox Playtest Bar:** Include a dev/sandbox header displaying `[Year Y, Month M, Week W | Season | Macro Phase | Base Rate i_t]` with `+1 Tick (1 Wk)`, `+4 Ticks (1 Mo)`, `+12 Ticks (1 Qtr)`, `+48 Ticks (1 Yr)`, Auto-Play speed controls, and a live `Dev Tuning Drawer` bound to `constants.ts`.

---

## 2. World Clock, Cadence & Hibernation Lifecycle

### 2.1 The 4-Tick Daily Calendar
- **1 Tick (6 Real Hours) = 1 Financial Week:** Procurement, utility clearing, production, B2C/B2B sales, pull-based par replenishment, and 1/4th monthly fixed-cost accruals.
- **4 Ticks (1 Real Day) = 1 Financial Month:** Full 3-statement monthly close, lease/debt billing, CPI print, demographic migration, credit re-rating, and daily Boundary-Strain XP rollup.
- **12 Ticks (3 Real Days) = 1 Quarter / 1 Season:** Rotates `Spring -> Summer -> Autumn -> Winter`; Central Bank Taylor-rule rate meeting; civic budget & quarterly property-tax reassessment; Q1 Corporate Tax Due deadline; Sovereign Conduit ABS/CLO pooling.
- **48 Ticks (12 Real Days) = 1 Financial Year:** Complete 4-season cycle; locks annual `Taxes Due` for the upcoming 12-tick Q1 payment window.
- **480 Ticks (120 Real Days / ~4 Real Months) = 10 Financial Years:** Minimum Endgame & Reset Floor (`T_min`) required to earn Endowment Legacy Points (`LP`).
- **720–1,440 Ticks (~6–12 Real Months) = 15–30 Financial Years:** Expected mature company lifespan across macro cycles and 5Y–10Y bond maturities.

### 2.2 Catalog Latency vs. Internal Controls
- **Public Quotes (1-to-2 Tick Configurable Lag, default 1 Tick):** Edits to output Ask Prices or Max Landed Input Bids enter `"Published for Next Cycle"` and activate only *after* the upcoming tick resolves.
- **Internal Controls (Immediate Upcoming Tick):** Shift toggles, par ceilings, technician staffing, repair caps, and revolving debt paydowns take effect on the immediate upcoming tick.

### 2.3 40-Tick (10-Day) Hibernation & Day-30 Winding-Up
Track `idleTicksSinceLogin` per player:
- **Private, Debt-Free Firm at Tick 40 (Day 10):** Public listings delist, active B2B contracts release to spot market, fixed and variable burn pauses, and facilities drop out of active `U_node` congestion. Wakes up intact upon login, re-indexed to current realm R&D.
- **Public Corp or Bond Issuer at Tick 40 (Day 10):** Enters `AI Caretaker Autopilot` through Day 30 (Tick 120) so external shareholders/bondholders continue receiving scheduled payouts. At Day 30 (Tick 120), enters the 4-Tick M&A Liquidation Pipeline at audited reserve floors; debt settles at par and net founder proceeds sweep to Personal Cash.
- **Sleeping Outside Investor:** Activates `Passive Auto-Proxy` at Tick 40 (auto-abstains on votes; auto-tenders into valid buyouts/bond calls/maturities).
- **Turnaround Financing:** Returning private founders (absent >= 120 ticks) whose `Q_max` fell behind the global R&D frontier qualify for an optional capex/retooling-restricted `Modernization Credit Facility`.

---

## 3. Legal Entities, Corporate Veil & Tax Architecture

### 3.1 Four Streamlined Corporate Tiers
| Tier | Entity Type | Legal Veil & Limits | Capital Markets Access | Corporate Tax Rule |
| :--- | :--- | :--- | :--- | :--- |
| **1** | **Garage Sole Proprietorship** | Tied to founder; max 1 starter operation; 0 employees/warehouses | Personal seed cash & Phase 0 incubator vouchers only | Exempt micro-tier |
| **2** | **Private LLC** | Separate corporate balance sheet | Syndicated Clearing Pool, Sovereign Conduit, 8-Tick Direct Loans | Standard corporate accrual & Q1 settlement |
| **3** | **Public Corporation** | Listed ticker (Single-Class Voting or Dual-Class Non-Voting) | Public IPO equity float, ETF inclusion, rated Corporate Bonds | Standard corporate accrual & Q1 settlement |
| **4** | **Chartered Bank / Public REIT** | Earned institutional conversion on qualifying Public Corp | **Bank:** Household/corp deposits; **REIT:** Node property pool & mortgages | **Bank:** Standard rate; **REIT:** Corporate profit tax waived if `Dividend Payout >= 90%` of taxable income |

### 3.2 Accrued Corporate Tax Float & CFO Guardrail
- UI previews (build quotes, shift sliders, lease cards) display **Estimated After-Tax Net Profit** automatically.
- Each tick, municipal property tax + corporate income tax accrue into `Liabilities.taxesPayable` (`Taxes Owed to Date`) without deducting cash.
- At Year-End (Tick % 48 === 0), `taxesPayable` locks into `taxesDuePriorYear` with a **12-tick Q1 grace window** for manual payment.
- At Tick 12 of the new year, any unpaid `taxesDuePriorYear` converts into an amortizing `Government Tax Loan` (`rate = baseRate + 0.035`, `originationFee = 0.02`, 48-tick amortization).
- **CFO Cash Guardrail:** If a salaried CFO is employed and a discretionary action dips `CorporateCash < (taxesPayable + taxesDuePriorYear)`, trigger an interactive confirmation modal showing exact dollar encroachment, ticks until Q1 deadline, and projected cash recovery.

---

## 4. Onboarding, Specialist Careers & Two-Axis Discovery

### 4.1 Phase 0 Municipal Incubator & Founder Archetypes
New players select a **Founder Archetype** (`Industry Technician`, `Corporate Analyst`, or `Hustler / Operator`) and receive 4–6 instant Incubator Contract Vouchers so Day-1 onboarding provides an immediate 20–30 minute active session before syncing to the 6-hour clock.

### 4.2 Salaried Specialist Contracts & Moonlighting
- Early players can sign 12-tick minimum salaried **Specialist Contracts** with AI or human corporations (skill-indexed salary bands, optional **Employer Tuition Sponsorship Rider** extending retention lock with pro-rata early buyout).
- **Trade-Secret Masking:** Working at Step `N` reveals adjacent recipes (`N-1` and `N+1`), equipment specs, and benchmark cost ratios while masking employer counterparty names, treasury cash, and R&D spend.
- **Moonlighting Cap:** Employed Specialists can trade stocks/bonds, study courses, and run a Tier-1 Garage or reduced-`CU_cap` starter LLC; full multi-node scaling requires resigning.

### 4.3 Staged `N-1 / N+1` Chain Study vs. Flat-Cost Bachelor's Degrees
- **Visibility:** Operating or working at Step `N` reveals upstream inputs (`N-1`) and downstream uses (`N+1`).
- **Process Study (Unlocks Single Recipe `r`):**
  - `Duration (Ticks)` scales strictly by structural recipe complexity: Tier-1/Simple Retail = `4–8 ticks`; 2–3 Input Mid-Chain = `12–24 ticks`; 4+ Input Heavy/High-Tech = `36–48 ticks`.
  - `Cash Cost` scales with live trailing **Realm Sector Profit Percentile Rank** (`P_rank in [0.0, 1.0]` across active player & AI firms):
    `StudyCost(r) = C_base * (1 + mu * (P_rank(r) ^ alpha))` (baseline `mu = 6.0, alpha = 1.5`).
- **Bachelor's Degree Arbitrage:** Fixed Personal Cash tuition and fixed 48–96 tick enrollment regardless of major; reveals an entire sector's recipe tree, boosts Universal Domains, and satisfies Legal/Governance gates for IPOs, Banks, and REITs.

---

## 5. Production Web, Tolerance Matching & The 6-Step Tick Engine

### 5.1 Six Interlocking Base-Game Domains (~82-Item Architecture, Starter Slice >= 30 Items)
Structure `/src/data/recipes.ts` declaratively across Tiers A–E (`Utilities/Logistics`, `Raw Extraction/Ag`, `Intermediates`, `Finished/OEM Capital`, `Services/Retail`) across 6 domains:
1. **Energy & Utilities:** Crude Oil (`E1`), Natural Gas (`E2`), **Grid Power (`E3`)**, Industrial Water (`E4`), Refined Fuel (`E5`).
2. **Food, Beverage & Hospitality:** Seasonal Crops (Grain, Cotton, Coffee, Produce), Livestock, Bulk Flour/Oils, Packaged Foods/Beverages, Supermarkets/Cafes.
3. **Manufacturing & Logistics:** Iron/Copper/Precious Ores (`M1–M3`), Steel (`M4`), Wire (`M5`), Plastics (`M6`), Tires (`M7`), Solvents (`M8`), **Ag Chemicals & Fertilizers (`M9`)**, Packaging (`M10`), Glass (`M11`), Textiles/Leather (`M12–M13`), Motors (`M15`), Chassis (`M16`), Apparel/Luxury/Furniture/Appliances/Cars/EVs (`M18–M24`), **Trucks (`M25`)**, **Factory Machinery (`M26`)**, **Heavy Extraction Gear (`M27`)**, **Freight Capacity (`M28`)**, Fleet Maintenance (`M29`).
4. **Tech & Software:** Silica (`T1`), Lithium/Rare Earths (`T2`), Wafers (`T3`), Microchips (`T4`), Displays (`T5`), Battery Cells (`T6`), PCs/Smartphones, Cloud Compute & B2B SaaS, Pure-Play R&D Labs (Royalty Leases vs. Outright Patent Sales with research reset cooldown).
5. **Real Estate & Construction:** Limestone/Aggregates (`R1`), Raw Timber (`R2`), Cement (`R3`), Cut Lumber (`R4`), Commercial/Residential Construction & Pooled Node Real Estate.
6. **Media, Creative & Retail:** Ad Campaigns, Brand Services, Physical Flagship vs. Chain Storefronts, E-Commerce.

### 5.2 Special Physical Rules
1. **Pure-Capacity Grid Power (`E3`) & Peaker Shifts:**
   - No quality attribute (`Q` omitted) and no inventory/battery storage. Clears each tick strictly as use-it-or-lose-it generation capacity (`MWh`) on a single `$/MWh` price tolerance axis.
   - Power plants support an automated **Peaker Shift** reserve toggle (higher fuel/variable cost, activates only when regional grid spot price exceeds player threshold during Summer/Winter surges) plus optional CFO/CPO fixed capacity contracts.
2. **Regional Multi-Week Agriculture & Soil Fertility:**
   - Each crop specifies `>= 2` suitable climate regions, multi-tick growth duration, and seasonal yield modifiers (`Spring/Summer/Autumn/Winter`).
   - Prospected farm parcels track `F_base in [0.30, 1.00]` and live `F_t`. Active harvests deplete `F_t` slowly (`~0.01–0.02` per full harvest cycle; Winter fallow recovers a small fraction).
   - Farms expose `Target Fertility Floor` and `Max Chemical Spend Cap` sliders, consuming **Ag Chemicals (`M9`) + Farm Labor** to restore `F_t` and boost `F_eff`.
   - **Non-Blocking Zero-Chemical Fallback:** Running `0` chemicals still produces full harvest volume so food chains avoid deadlocks, zeroing only the `w_c * I_chem` quality term (`Q_crop = Q_max * (w_f * F_eff + w_c * I_chem + w_m * M_qual + w_l * L_skill) * eta_ops`).
3. **R&D Frontier (`0–100`) & Fractional OEM Maintenance:**
   - Global research leader(s) in each SKU anchor `Q_max = 100`; breakthroughs proportionally re-index trailing blueprints (`Q_max_i = 100 * RawTech_i / LeaderRawTech`).
   - Standard Output Quality: `Q_out = Q_max * (sum(w_k * Attr_k)) * eta_ops`, where recipe quality weights (`I_qual`, `M_qual`, `L_skill`, or `D_qual` for mines) sum to `1.00`.
   - Active shifts degrade `M_qual`. Facilities configure `Target Condition Floor` and `Max Monthly Maintenance Spend Cap`. Repairs consume **fractional units of `M26 Factory Machinery`** (or `M27 Heavy Gear` for mines / `M25 Trucks` for freight carriers) from internal warehouse spares or the spot market, with wear slowed and repair efficiency boosted by facility **Skilled Technicians** and corporate **COO** skill.

### 5.3 Deterministic 6-Step Weekly Tick Resolution Order
Execute every tick in strict deterministic order:
1. **Quote Activation & Timers:** Promote queued `Published for Next Cycle` prices/bids; advance construction, prospecting, crop growth, degree/study timers, and 8-tick Direct Loan / Antitrust clocks.
2. **Grid Power & Utility Capacity Clear:** Match regional `E3` power and `E4` water bids against active baseload + triggered Peaker capacity via surplus-split clearing.
3. **3-Step CPO Sourcing Waterfall & Landed-Cost Clearing:**
   - Determine pull-based input need from prior-tick depletion against `Static Par Ceiling` (or optional `Adaptive Forecast Days-of-Supply` mode driven by trailing velocity, seasonality, and CMO/COO forecast accuracy).
   - *Step 3a (Forced Internal):* If `forceInternal === true`, pull owned warehouse stock + inter-node `M28` freight.
   - *Step 3b (Priority B2B Contracts):* Execute active executive-brokered / mutual CPO Contract Cards in priority order.
   - *Step 3c (Spot Exchange + AI Corps + Stepped Import Desk):* Filter offers where `Q_offer >= Q_min` and `AskPrice + FreightCost <= MaxLandedBid`. Rank by delivered quality-adjusted value and clear at landed-cost surplus-split midpoint (`ClearPrice_FOB = 0.5 * (SellerAsk + (BuyerMaxLandedBid - FreightCost))`). Include 6+ balance-sheet **Chartered AI Corporations** and a low-quality (`Q15–Q25`), upward-sloping **Stepped Foreign Import Desk** so early bottlenecks cannot soft-lock a fresh realm.
4. **Production, Extraction, Farming & OEM Maintenance:** Execute batch transformations, deplete finite mine reserves (`D_qual` / remaining tons), update `F_t`, apply machine wear, and run fractional `M26/M27/M25` repairs up to `MaxSpendCap`.
5. **B2C Retail & Municipal Tender Demand Clear:** Allocate household spending across Neighborhood Nodes using Macro Confidence Wave, seasonal multipliers, local disposable income (`Wages - Rent - Necessities`), price elasticity, `Q_out`, and **Flagship Prestige vs. Chain Ubiquity** (`PrestigeSensitivity` per SKU). During deep macro troughs, fill counter-cyclical **Municipal Infrastructure Tenders**.
6. **Weekly Financial Accruals & Periodic Closes:**
   - Deduct 1/4th monthly payroll (with upward-only cascading wage brackets and empire-wide `CU` SG&A overhead), pooled node NNN leases, and loan/bond interest; accrue `taxesPayable`.
   - If `tick % 4 === 0` (Monthly): Close 3-Statements, compute Basket CPI (Headline & Core), migrate labor tiers across cities, re-rate corporate credit (`AAA` to `CCC`), and award Boundary-Strain XP.
   - If `tick % 12 === 0` (Quarterly): Rotate Season, run Central Bank Taylor-rule Base Rate update (`max +/- 50 bps` step + 1Q forward guidance), update profit-reactive City Mill Rates & civic infrastructure/education decay/growth, enforce Q1 Tax Loan conversion (at Tick 12 of year), and pool Sovereign Conduit ABS/CLO tranches.
   - If `tick % 48 === 0` (Annual): Lock `taxesPayable` into `taxesDuePriorYear`.

---

## 6. Geography, Labor, Cities & Organizational Complexity (`CU`)

### 6.1 Nodes, Stochastic Prospecting & Hybrid Capex
- Hierarchy: `City -> District -> Neighborhood Node` (tracking `U_node`, foot traffic, consumer wealth, logistics access, pollution tolerance, residential housing supply, and 3 labor tiers).
- **Stochastic Parcel Prospecting:** Players spend cash and ticks to prospect regional mineral/oil/timber deposits or farm parcels (generating `D_qual`/reserves or `F_base`), supporting direct claim or auction/whitelist bidding.
- **Three-Factor Hybrid Build Capex:**
  `Capex(b) = B_0 * (1 + alpha * U_node) * (1 + beta * (k - 1)) * (L_b ^ gamma)`
  *(Illustrative baselines: `alpha = 0.40`, `beta = 0.25` for player's `k`-th local site, `gamma = 1.70` for single-building level `L_b`.)*
- **Pooled Node Lease Books & One-Step Divestiture:** Tenants can lease standard square footage from the node pool instead of building. Building owners can execute **"Divest to Node Pool & Lease"**, selling the property shell at audited Cap-Rate valuation for immediate cash and transitioning seamlessly onto the node's pooled NNN lease on the next tick.

### 6.2 Cascading Labor & Organic Urban Contraction
- **Upward-Only Cascading Labor Pools:** Facilities hire Tier-1 (General), Tier-2 (Skilled/Tech), or Tier-3 (Advanced/Degreed) workers via HR Auto-Indexing stances (`Budget 95%`, `Standard 100%`, `Elite 110%`). When a lower tier runs tight, employers can cascade upward into higher wage brackets; laid-off Specialists persist temporarily in the local labor pool.
- **Two-Way City Evolution:** Apportioned corporate payroll/property taxes fund super-linear civic maintenance for City Education & Infrastructure. Cities contract organically via 5 deterministic drivers: Resource Reserve Depletion, Housing Affordability Hollowing, Anchor-Employer Exit/Reset, Quarterly Fiscal Mill-Rate Lag, and Industrial Pollution triggering Tier-3 Talent Flight. Neglected low-profit cities automatically activate **Municipal Tax Abatements**.

### 6.3 Complexity Units (`CU`), Free Clerks vs. Salaried C-Suite & SG&A Drag
- **Total Complexity:** `CU_total = M_sector * (CU_labor + CU_sites + CU_vertical + CU_mach)` where `CU_mach` is minimal (automation cuts labor `CU`) and `M_sector >= 1.0` penalizes unrelated conglomerate sprawl.
- **Asymptotic `CU_cap`:** Driven logarithmically toward a human ceiling by Founder **Universal Domains** (`Leadership & People`, `Operations & Supply Chain`, `Finance & Accounting`, `Sales, Marketing & Pricing`, `Strategy & Risk Management`, `Legal, Tax & Governance`) plus up to 5 C-Suite seats (`COO, CHRO, CMO, CPO, CFO`).
- **Free Clerks vs. Salaried Executives:** Every department defaults to a `$0` **Baseline Department Clerk** so basic automation never breaks for small firms. Hiring high-skill C-Suite executives uses **Instanced Headhunting** (3 candidate cards per search with escalating intra-tick reroll fees, pay-accelerated nest-egg retirement timelines, and 1-year-capped early buyouts).
- **Empire-Wide Bureaucracy Multiplier:**
  `AdminOverheadRate = r_base * ((CU_total / CU_cap) ^ theta)` (with `theta > 1`, e.g., `1.65`), multiplying total corporate wages and base SG&A across *all* facilities so raw volume hits a natural marginal-profit plateau.

---

## 7. Capital Markets, Banking/REITs & Antitrust Regulation

### 7.1 Dual-Channel Credit, Partial Funding & Securitization
Borrowing is capped by an audited **Borrowing-Base / Enterprise Value Ceiling** (e.g., max LTV / Debt-to-Audited-Assets by credit rating `AAA`–`CCC`):
1. **Channel 1 — Syndicated Clearing Pool:** Instant upcoming-tick matching against Chartered Bank / AI liquidity sliders at or above statutory tier floors (`BaseRate + TierSpread`).
2. **Channel 2 — 8-Tick Direct Bilateral Loan Card:** Any operating corporation, Private Credit LLC, or Bank can propose custom loans (enabling B2B vendor financing) at or above the statutory tier floor; requires explicit manual signature within 8 ticks.
3. **Partial Funding Modes:** Borrowers choose `Rolling Partial Draw` (draws funded portion immediately; remainder rests up to 8 ticks) or `8-Tick Threshold Escrow` (holds commitments in escrow until capex threshold is met or returns cleanly at Tick 8).
4. **3-Stage Sovereign Credit Conduit (Agency Backstop):**
   - *Stage 1 (Immediate Gap Fill):* Player banks fill first; the Sovereign Conduit funds any conforming gap at a stepped **Backstop Convenience Markup** (`+75 to +200 bps`). Defaulting on a `CCC` government-backed slice triggers an owner **Conduit Cooldown Period** before the state backstops new debt for that owner.
   - *Stage 2 (Ticks 1–12 Conduit Warehouse Shelf):* Unsold whole-loan slices list at par on a public Tap Board for banks or cash-rich corporations to buy.
   - *Stage 3 (Quarterly Close Securitization):* Remaining Conduit loans bundle into **Reserve-Buffered Agency Senior Bonds** + high-yield **Credit-Risk Transfer (CRT) Subordinated Notes** on the Bond Exchange.
5. **Private-Label Bank ABS / CLO Packaging:** Qualifying Chartered Banks can securitize diversified loan books (`>= 5` borrowers) into Senior (`~75%`), Mezzanine (`~15–20%`), and a **Mandatory 5–10% First-Loss Equity Retention** locked on the originating bank's balance sheet.

### 7.2 Public Equity, Rated Corporate Bonds & 3-Layer Banks/REITs
- **Searchable Ownership Registry & Takeover Guardrails:** Public EDGAR-style cap-table search across all tickers. Founders remain immune to hostile takeovers via Dual-Class Non-Voting shares (carrying a market governance discount) or holding `> 50%` Voting shares. Any action risking `< 50.1%` voting control triggers a **Control-Risk Warning Modal**.
- **Formula-Rated Corporate Bonds:** Automated credit rating sets minimum coupon floor; issuers may offer higher coupons; secondary market prices reflect duration/base-rate shifts.
- **3-Layer Bank & REIT Gameplay ("Autopilot Baseline, Manual Alpha"):**
  - *Layer 1:* Earned conversion from Public Corp once equity, diversification, and `Legal/Governance` gates are met.
  - *Layer 2 (0-Effort Default):* 3–4 policy sliders (`Deposit Rate, Reserve Ratio, Auto-Approval Credit Tier` for Banks; `Target LTV, Rent Aggressiveness, Sector Mix` for REITs reporting FFO and `>= 90%` dividend compliance).
  - *Layer 3 (Opt-In Deal Desk):* Inbox of 2–4 large AI/distressed credit or property deals where manual balance-sheet inspection captures extra spread; ignored cards auto-resolve via Layer-2 sliders.

### 7.3 4-Stage Public Antitrust Escalation Ladder
Triggered by high sector HHI concentration + sustained unmet demand + extreme gross margins (with an **R&D Innovation Safe Harbor** exempting high-`Q` premiums when mid-tier `Q` supply remains liquid):
1. **Market Watch Bulletin** (Global ticker warning after ~6 ticks).
2. **Formal Antitrust Notice** (6–9 ticks; option to sign voluntary **Consent Decree** on price/output).
3. **Strategic Supply Initiative** (Offers non-affiliated rival players concessional Government Capex Loans carrying **Fixed Cost-Plus Margin Ceilings** and **Minimum Open-Market Utilization Covenants**).
4. **Forced Structural Spin-Off** (Spins excess facilities into an independent Chartered AI Corp / public auction).

---

## 8. Boundary-Strain XP, Single-Company M&A & Concave Reset Ecology

### 8.1 Daily Boundary-Strain Skill XP
Every 4 ticks (Monthly Close), active operational XP awards based on organizational utilization (`U_i = Load / Cap`), peaking when operating near capacity boundaries (`U_i in [0.90, 1.15]`) and dropping near zero when coasting idle/under-utilized, alongside formal Degrees and Certificates.

### 8.2 Single-Company M&A Consolidation
Acquiring an AI or player target merges all facilities, workforce (`CU_total`), debt/bonds, B2B contracts, and R&D blueprints (`Q_max`) into the buyer's single active corporation with a 12–24 tick `Integration Friction` decay (mitigated by `Strategy` skill and COO/CHRO), rewarding asset carve-outs and debt refinancing at lower WACC.

### 8.3 Voluntary Exit & Concave Endowment Reset Loop
1. **Non-Destructive Exit:** Exiting via M&A Sale, Public Spin-Out (handing operations to an autonomous Public AI Board), or Standing Institutional PE Buyout (`85–90%` audited DCF/Book floor) keeps the productive facilities alive in the shared realm, pays off corporate debt/bonds at par, and sweeps net proceeds to Personal Cash.
2. **Run Potential (`LP_max`):** Requires active tenure `T >= T_min` (`480 ticks` / 10 Financial Years; early exit yields `$0` `LP`):
   `LP_max = max(0, ln(EV_net / EV_min) * ((T - T_min) / ((T - T_min) + T_span)))`
3. **Endowment vs. Cash Split:** Player chooses fraction `s in [0, 1]` of net exit payout to commit irrevocably to the **Civic / Business Endowment** (tax-free, earning `LP_earned = LP_max * (s ^ kappa)`), while the retained `(1 - s)` slice incurs the **Personal Exit / Reset Tax** to normalize restart cash.
4. **Concave Architectural Specialization:** Founder retains all Degrees, Recipe Unlocks, and Skill Credentials, and allocates `LP_earned` across three industry-agnostic concave (`w ^ 0.85`) `CU_cap` Span-of-Control sliders:
   - **Workforce & Shift Span** (trims headcount & multi-shift `CU` weight).
   - **Footprint & Regional Span** (trims multi-site & cross-city `CU` weight).
   - **Vertical Integration Span** (trims multi-step chain `CU` weight).

---

## 9. Phased Implementation Roadmap (Test-Gated Milestones)
Build and verify sequentially; do not advance milestones until Vitest suites pass:
- **Milestone 1 — Core Ledger, Calendar & Tax Float Engine:** Fixed-point currency helpers, double-entry `PersonalLedger` & `CorporateLedger`, 4-tick/48-tick calendar, 1-tick catalog latency queue, accrued `Taxes Payable` + Q1 `Government Tax Loan` conversion, and accounting conservation tests.
- **Milestone 2 — Geography, Recipes, Power, Ag & Tick Pipeline:** City/District/Node state, 30+ core recipes across all 6 domains (extensible to 82), pure-capacity `E3` power + Peaker clearing, regional multi-week farming + `M9` soil fertility, fractional `M26/M27/M25` OEM maintenance, 3-step CPO waterfall, Chartered AI Corps + Stepped Import Desk, and 100-tick headless stability tests.
- **Milestone 3 — Macro Wave, Cities, Labor, `CU` & Executives:** 144-tick Macro Confidence Wave, endogenous CPI, Taylor-rule Central Bank, cascading labor tiers, two-way city tax/infrastructure evolution, `CU_total / CU_cap` SG&A drag, `$0` Clerks vs. salaried C-Suite headhunting.
- **Milestone 4 — Onboarding, Specialist Careers & Discovery:** Archetypes, Phase 0 vouchers, Specialist employment + trade-secret masking + moonlighting cap, `N-1 / N+1` profit-ranked `P_rank` Process Study, Bachelor's Degrees, and Boundary-Strain XP.
- **Milestone 5 — Dual-Channel Credit, Sovereign Conduit & Capital Markets:** Credit ratings, Syndicated Clearing Pool, 8-Tick Direct Loan Cards, Partial Funding modes, 3-Stage Sovereign Conduit (Warehouse Shelf + Agency Senior/CRT Bonds), Public IPOs, EDGAR Registry + Control-Risk Modal, Corporate Bonds, and 3-Layer Bank/REIT charters.
- **Milestone 6 — Antitrust, M&A, Hibernation & Concave Reset:** 4-stage Antitrust ladder + subsidized covenant loans, Single-Company M&A consolidation, 40-tick Hibernation / Day-30 Caretaker auction, and `T_min = 480` Endowment Reset