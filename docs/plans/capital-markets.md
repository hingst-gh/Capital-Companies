# Capital markets core: implementation plan

## Status

This is the plan for credit ratings, bonds, the investor pool, shares, going public, failure, takeovers and bond offers. It was written in steps while the work went on, so later sections change earlier ones: section 16 wins over sections 1 to 15, section 17 wins over section 16, and section 18 wins over section 17. Everything it calls a stage has been built, with the differences listed here and noted in brackets in the text. Passages that start with "Measured" are results from the time of the work and were not measured again. The numbers in force are in `src/data/finance.ts`. All tests named here are in `tests/capital.test.ts` unless another file is given.

| Part | State today | Where |
|---|---|---|
| Stage A, section 3: ratings, and borrowing by rating | BUILT. Companies that stand still while their player is away are not rated. | `src/engine/credit.ts`; tests A1 to A6 |
| Stage B, sections 2.1 and 4: investor pool, bonds | BUILT. Bonds are now offered one week and sold the next (17.4). | `src/engine/capital.ts`, `src/engine/bonds.ts`, `src/engine/brokerage.ts`; tests B1 to B12 |
| What the pool gives back | BUILT DIFFERENTLY. It goes to households that own companies, who spend it, and no longer leaves the game. | `src/engine/owners.ts`; `tests/households.test.ts` |
| Stage C, section 5: value, listing, later issues, buybacks, dividends | BUILT DIFFERENTLY in places. The company value needed to go public is lower than any figure below, and the prices of shares were tuned again. | `src/engine/shares.ts`; tests C1 to C11, C17, C18 |
| Section 8: failure and wind-up | BUILT, with four weeks' notice. | `src/engine/insolvency.ts`, `src/engine/progression.ts`; tests C9, C12 |
| Section 8 and 16.6: restart grant | BUILT DIFFERENTLY. It is paid after any reset, not only after a failure. | `restartGrant` in `src/engine/progression.ts`; tests C12, T6b, T9 |
| Section 9: split of a reset | BUILT DIFFERENTLY. Lenders, tax, bondholders and shareholders are paid as written. The exit tax now falls on all the cash the founder would hold, and money put into a company can be taxed on its way in. | `src/engine/progression.ts`; test C10, `tests/progression.test.ts` |
| Section 16: takeovers, tender offers, the 5% limit | BUILT, between companies of players only. | `src/engine/takeover.ts`; tests T1 to T10, C4b |
| 17.1 and 17.2: shares on demand, parts of a share | BUILT. | `src/engine/shares.ts`; tests I1 to I7, M1 to M4 |
| 17.3: takeovers that exchange shares | BUILT. | `src/engine/takeover.ts`; tests V1 to V5 |
| 17.4 to 17.6: bond offers, standing orders, bonds held by companies | BUILT. | `src/engine/offers.ts`; tests O1 to O10 |
| 17.9: merging a company a player built, and several players in one world | BUILT, the three points it left open included. | `src/engine/takeover.ts`; tests P1 to P6, `tests/manyHumans.test.ts` |
| Section 18: a private buyer buys out every shareholder for cash | BUILT. | `src/engine/takeover.ts`, `src/engine/brokerage.ts`; `tests/takeoverPaths.test.ts`, V3, V3b |
| 18.8 and 18.9: entry tax at a takeover, privacy of private companies | BUILT. | `src/engine/brokerage.ts`, `src/engine/screens.ts`; `tests/takeoverPaths.test.ts`, T1a, T1c, `tests/privateBooks.test.ts` |
| Screens | BUILT, though this plan left them out. | `src/app/Funding.tsx`, `src/app/MeScreens.tsx` |
| Computer-run companies taking over players | NOT BUILT. `sellToBidder` exists, `F.aiTakeovers` is off and nothing triggers it. | |
| Tender offers by computer-run companies, playable banks and credit funds, voting and dual-class shares, Sovereign Conduit, ABS/CLO, antitrust | NOT BUILT. | |

The owner has not yet decided one point: the overhead that ruins an ordinary founder after a very large takeover (16.9).


Scope: credit rating and rating-driven borrowing (stage A), bonds and the investor pool (stage B), shares, IPO, dividends, brokerage and reset settlement (stage C). Engine only. [As built: the screens were added later.]
Added after the owner's review: takeovers, tender offers and the revised share rules (section 16, which wins wherever an earlier section differs).
Out of scope: Sovereign Conduit, ABS/CLO, antitrust, playable banks/REITs/ETF sponsor, bilateral loan cards, voting and dual-class shares.
Owner decisions of 2026-12-31 are worked in: a failed player company is reset without a bonus, going public needs a paid course, and household savings fund the pool. Points marked **our proposal** were not confirmed by the owner when this was written.
All money is integer cents. Rates are integer basis points (bp). All tuning lives in `src/data/finance.ts`; every number below is a starting value for playtests.

## 0. Facts the numbers rest on

Measured headless on this branch (seed 1, three cities, no player activity unless stated).

| Fact | Value |
|---|---|
| Household saving (`econ[].spending.saved`, all cities) | $33.2M a week, today goes nowhere |
| 12 rivals, total assets at start | about $10B, the smallest (Vantage Property) $65M |
| Rival cash, total | $1.1B at week 4, $7.2B at week 480 (Meridian Energy alone $2.7B, 178 weeks of its costs) |
| Rival debt | almost none; no owner refinance fired in 480 weeks |
| Cash-starved but growing rivals in year 1 | Bluewater, Summit, Crestline (under 2 weeks of costs in cash) |
| Best bot (`manager(true)`) founder net worth | $0.51M at start, $1.50M at year 10, company assets about $2.2M |
| Tick cost | about 23 ms |

Consequences: the player is about 1/10,000 the size of the rivals, when this was measured, so size limits on player issues bind through the issuer's own assets, not through pool cash. The hoard comes mostly from depreciation that is not reinvested, so a dividend capped at a share of net income would not stop it (see Deviations 2).

## 1. Files and hooks

New: `src/data/finance.ts` (tuning `F`, rating tables, pure lookups), `src/engine/capital.ts` (book, pool, weekly step, invariant), `credit.ts`, `bonds.ts`, `shares.ts`, `brokerage.ts` (all in `src/engine`), `tests/capital.test.ts`. Export the engine files from `src/engine/index.ts`.

Import rule: `company.ts` may import only `src/data/finance.ts`, never the new engine files. `carriers.ts` runs `setLaneWorth(...)` at import time, so a cycle that reaches it through `company.ts` would break on load. New modules must have no top-level side effects. `state.ts` loads `capital.ts`, so the new modules must not import `tick.ts` or `carriers.ts` either (go through `s.rivals`, not `companiesOf`). Company key: `keyOf(c)` in `credit.ts`. [As built: it is the company's own id, so each player's company has one of its own. The plan used the name, or 'you' for the player.]

Mark every hook with a `capital-markets:` comment. The complete list:

| # | Stage | File, place | Change |
|---|---|---|---|
| 1 | A | `state.ts` `GameState` | `credit?: CreditFile; capital?: CapitalBook;` and `personal.portfolio?: Portfolio` |
| 2 | A | `company.ts` `creditLimit` | extract the `sites` expression into `siteWorth(s)` and the unrated limit into `borrowingBase(s)`; result becomes `Math.round(ltvMult(s.credit?.grade) * borrowingBase(s))` |
| 3 | A | `tick.ts` `close`, interest line | `K.revolverSpread` becomes `revolverSpread(s.credit?.grade)` |
| 4 | A | `tick.ts` `advanceTick`, after `for (const run of runs) close(run, tick)`, before `refreshPrices` | `capitalStep(s, tick)` |
| 5 | A | `rivals.ts` `rivalStep`, tax line | `graceTicksLeft <= 2` becomes `<= F.rivalTaxPayWeeks` (9), see 3.3 |
| 6 | A | `tick.ts` `linkRealm` / `packState` | `ensureCapital(s)` first, then `r.capital = s.capital` per rival / `capital: undefined` per rival |
| 7 | A | `state.ts` `newGame`, last line | `ensureCapital(s)` |
| 7b | A | `progression.ts` `resetCompany`, after the tax loan is cleared | `s.credit = undefined`: BBB terms at once, and a fresh file at the next tick |
| 8 | B | `ledger.ts` | accounts `bonds`, `bondInterest` added to `ACCOUNTS` and `LIABILITY_ACCOUNTS` |
| 9 | B | `company.ts` `creditAvailable` | if `l.bonds < 0`, also cap by `debtRoom(s)` (4.2); otherwise unchanged |
| 10 | B | `tick.ts` `close`, after the tax-loan block, before "Income tax accrues" | `bondWeek(s, tick)` |
| 11 | B | `statements.ts` `Statements.balance` | add `bonds`, `bondInterest` |
| 12 | C | `actions.ts` `payDividend`, `inject` | first line: if `isPublic(s)` return `payDividendProRata` / `injectForShares` |
| 13 | C | `rivals.ts` `rivalStep`, refinance block | wrap with `if (l.overdraft < 0 && ownersWillFund(c))`, and after the cash posting call `bookRights(c, amount)` |
| 14 | C | `company.ts` `founderNetWorth` | founder's share of company equity plus `portfolioWorth` (injected with a setter, like `setLaneWorth`); subtract the two bond accounts |
| 15 | C | `progression.ts` `resetPreview`, `resetCompany`; `skills.ts` `newRun` | section 9 |

`ensureCapital(s)` creates whatever is missing and is idempotent. It also sets new ledger accounts to 0 on every company's `ledger` and `history[].ledger`, so old saves heal through `linkRealm` (called by `migrate` in `App.tsx`) without an App edit. [As built: saves are upgraded by `upgradeSave` in `src/engine/migrate.ts`.] `s.capital` is saved once, on the player's state, because `packState` strips it from rivals. Stage A leaves `s.capital` unset (only its type exists), so that stage B can create the book, endowment included, wherever it is missing, saves from stage A among them.

## 2. Data shapes

[As built: the shapes grew. `Bond.held` can also name companies and the government, `Listing.held` the government, and `personal` is all other founders together. The current ones are in `src/engine/capital.ts`, `src/engine/credit.ts` and `src/engine/brokerage.ts`.]

```ts
export type Grade = 0|1|2|3|4|5|6|7;            // AAA AA A BBB BB B CCC D
export interface CreditFile {
  grade: Grade; provisional: boolean; since: number;      // tick of last change
  score: number;                                          // 0..100 before notches
  parts: { leverage: number; coverage: number; liquidity: number; profit: number };
  notches: { overdraft: number; taxDue: number; taxLoan: number };
  overdraftWeeks: number;                                 // consecutive weeks over the default line
  missed?: { bond: number; tick: number };                // unpaid bond money
  cureWeeks: number;
  history: { tick: number; grade: Grade; taxOwed: number }[];   // monthly, last 60
}
export interface Bond {
  id: number; issuer: string; face: number;               // outstanding face, cents
  couponBp: number; issued: number; matures: number; gradeAtIssue: Grade;
  accrued: number;                                        // unpaid interest, cents
  held: { pool: number; personal: number };               // face by holder, sums to face
  poolCost: number; pressure: number;
}
export interface Listing {
  key: string; public: boolean; shares: number;
  held: { founder: number; pool: number; personal: number }; // sums to shares
  poolCost: number; pressure: number;
  fair: number; mid: number;                              // published equity value / price per share in cents (float)
  lastIssue: number; lastBuyback: number; lastFounderSale: number;
  bought?: { tick: number; by: Record<string, number> };   // shares each buyer bought this week (section 16)
  rights: number[];                                       // ticks of owner refinancings
  history: { tick: number; mid: number; fair: number }[]; // weekly, last 96
}
export interface CapitalBook {
  pool: { cash: number; contributed: number; distributed: number; income: number; fees: number; weekLeft: number };
  bonds: Bond[]; nextBondId: number;
  closed: { id: number; issuer: string; how: 'repaid'|'called'|'defaulted'; tick: number; lossFace: number }[]; // last 100
  listings: Listing[];                                    // order of companiesOf(s)
  personalDue: number;                                    // cash owed to the founder inside a tick, 0 outside it
}
export interface Portfolio {
  shares: Record<string, { n: number; cost: number }>;
  bonds: Record<number, { face: number; cost: number }>;
  bought: number; sold: number;                           // cumulative cash
  coupons: number; dividends: number; gains: number;      // cumulative; gains may be negative
  ownSales: number;                                       // cash from selling founder shares
}
```

Personal counts are held both in `Portfolio` and in `held.personal`; the invariant checks they agree. `Portfolio.realized = coupons + dividends + gains + ownSales` is a helper, not stored.

### 2.1 The investor pool

A computer-run fund: buyer of every primary issue and market maker for every secondary trade. It is also, in concept, the lender behind the revolver, but the revolver is not re-plumbed.

- Seed: `ensureCapital` gives it (from stage C, when listings exist) every rival share at cost = the rival's `-ledger.paidIn` (`contributed` rises by the same), plus cash = `F.poolEndowmentWeeks` (6) x this week's household saving, about $200M.
- Weekly funding (`F.poolFromSavings`, default true): `floor(F.poolSavingsShare x sum(s.econ[i].spending.saved))`, share 0.10, about $3.3M a week. It is read in `capitalStep`, after `refreshEconomy` has set this week's `econ`, so `economy.ts` needs no edit. The saved money already leaves household spending today, so demand does not move. With the flag off the pool lives on its endowment and income.
- Free cash above `F.poolTargetWeeks` (12) weeks of saving, about $400M, is paid back to savers each quarter: `cash -= x; distributed += x`. It does not enter household demand in this slice. Without this, rival dividends would make the pool unlimited. [As built: it goes to the households that own companies (`F.poolToOwners`) and is spent from there.]
- Primary buying limit: `weekLeft`, reset at the end of each `capitalStep` to `F.poolWeeklyShare` (0.10) x cash. Player issues draw on it. Rivals together may use at most `F.poolRivalShare` (0.5) of cash in a quarter, and their issues happen before the reset, so they cannot use up the player's week. Buying back from the player in the secondary market is limited only by pool cash.
- Capital calls: owner refinancing and successor companies (section 8) are funded by `contributed += x`, not by free cash. [As built: the owner households of the company's cities pay first, as far as their purses reach.] A rival's trouble cannot drain the player's market.
- Fees: every fee goes to the pool (`cash`, `income`, `fees`). None goes to the government.

Pool identity: `cash + sum(poolCost) === contributed - distributed + income`. Selling a holding: `costOut = n === held ? cost : round(cost * n / held)`, `income += proceeds - costOut`.

### 2.2 `assertCapitalConserved(s)`

Called at the end of `capitalStep` when `F.checks` is on (default true), and in tests after each action. Throws unless:
1. For every listing, all counts are non-negative integers and `founder + pool + personal === shares`; there is one listing per company.
2. For every bond, `pool + personal === face`. For every company, the sum of its bond faces `=== -ledger.bonds` and the sum of `accrued === -ledger.bondInterest`.
3. The pool identity holds and `pool.cash >= 0`.
4. Portfolio counts match `held.personal`, and `sum(cost) === bought - sold + gains` over all positions. (Maturities, calls and wind-up receipts count as `sold`; coupons and dividends do not.)
5. `personalDue === 0`, and every ledger passes `assertBalanced`.

Conservation of cash per trade is tested from outside (section 11) with `money(s) = sum of company cash + personal.cash + pool.cash + pool.distributed - pool.contributed`, which must not change through any capital action.

## 3. Stage A: credit rating

### 3.1 Table (`F.grades`)

| Grade | Score from | Revolver spread bp | `ltvMult` | Total debt cap | Bond spread bp | Return investors require bp | Pool appetite |
|---|---|---|---|---|---|---|---|
| AAA | 90 | 150 | 1.20 | 0.75 | 50 | 925 | 0.40 |
| AA | 80 | 190 | 1.12 | 0.70 | 75 | 950 | 0.36 |
| A | 68 | 240 | 1.06 | 0.65 | 115 | 975 | 0.32 |
| **BBB** | 50 | **300** | **1.00** | 0.60 | 175 | **1000** | 0.26 |
| BB | 38 | 425 | 0.85 | 0.50 | 325 | 1150 | 0.16 |
| B | 22 | 650 | 0.65 | 0.35 | 525 | 1400 | 0.08 |
| CCC | 0 | 1000 | 0.40 | 0.20 | 900 | 1800 | 0.02 |
| D | set by default only | 1400 | 0 | 0 | not issued | 2500 | 0 |

`revolverSpread(g) = K.revolverSpread + (table[g] - table[BBB]) / 10000`, so tuning `K.revolverSpread` still works. For BBB return `K.revolverSpread` itself and multiply the limit by exactly 1, so BBB results are bit-identical to today. `undefined` grade means BBB.

Required return at BBB is the 10% anchor; an average share is priced for about 10% and every bond grade down to B yields less than that company's shares.

### 3.2 Score

`creditAssets(s) = siteWorth(s) + ledger.inventory + max(0, cash)`. `siteWorth` is `marketValue` plus lanes for the player and net book for rivals, as `creditLimit` does today.
`debt = revolver + overdraft + taxLoan + bonds + bondInterest` (positive amounts). [As built: a takeover loan and the government's loan to an absent player's company count too.]
Income figures come from `trailing(s, 48)` scaled by `48 / weeks`. Rivals keep 14 snapshots, which is just enough for this window; do not shorten it.

| Part | Weight | Input | Piecewise-linear points |
|---|---|---|---|
| leverage | 0.35 | `debt / creditAssets` | 0:100, .20:85, .35:65, .50:45, .65:25, .80:0 |
| coverage | 0.25 | `ebit / interest`; no interest: 100 if `ebit > 0`, else 40 | 0:0, 1:25, 2:50, 4:75, 8:100 |
| liquidity | 0.15 | `(cash + baseLimit - revolver - taxes owed) / weekly cost`, `baseLimit` at BBB terms | 0:0, 4:40, 12:80, 26:100 |
| profit | 0.25 | `ebit / creditAssets` | -.05:0, 0:25, .05:50, .10:75, .15:100 |

`weekly cost = max(1, (cogs + wages + maintenance + sga + freight + interest) / weeks)`. [As built: rent is in it too.] Using BBB terms for `baseLimit` stops a rating cut from causing the next one.

Size ceiling: `creditAssets` under $1M rates at most BBB, under $3M at most A, under $10M at most AA (`F.sizeCaps`).

New company: BBB, `provisional: true`, until it has 96 weeks of history (`F.provisionalWeeks`). While provisional the score is not used, but the notches in 3.3 are. History is counted from `s.history[0].tick`, so a reset starts a new provisional period. The first draft had 24 weeks. Measured with the attentive bot, that scored a sound company on its start-up losses, cut its credit line below what it had drawn and left it no money for stock: net worth -$2.0M at year 10 against $1.5M. After 96 weeks the opening year has left the scored window, and the bot ends within 3% of the figure without ratings (seed 1).

Monthly (`tick % 4 === 0`), in `companiesOf(s)` order: `grade = min(CCC, max(ceiling, gradeFrom(score)) + notches)` on the numeric scale. A grade may improve by one step per month and may fall any distance. A change on the player's company pushes an exception (role CFO, `bad` for a fall, `info` for a rise) naming the largest cause; then re-sort `s.exceptions` as `close` does.

### 3.3 Notches

| Condition at the re-rate | Notches |
|---|---|
| Overdraft in use / over 5% of `creditAssets` | 1 / 2 |
| `taxesDuePriorYear` unpaid and over 2% of `creditAssets` (`taxDueFromShare`), at most 8 grace weeks left | 1 |
| same, at most 4 grace weeks left | 2 |
| Bill larger than cash plus undrawn credit (at BBB terms, as `baseLimit`), any grace week | at least 1 |
| Government Tax Loan live | 2, and never better than BB |
| Tax loan over 5% / over 15% of `creditAssets` | 3 / 4 |

The 2% floor was added in stage A: without it a $5,000 bill cost a start-up two grades and its working credit. A smaller bill still shows in tax owed, and becomes a two-notch tax loan if it is never paid.

The bill locks at week 48 for everyone, so the first re-rate after that is free if the bill is covered. Rivals pay today with 2 grace weeks left, so every rival would lose two notches once a year on a fixed date, and a player could buy their bonds in week 56 and sell in week 60. Hook 5 moves their payment to 9 weeks left, before the week-52 re-rate. Their cash falls up to seven weeks earlier; nothing else changes.

"Shows as a growing liability": `creditView(s)` returns `taxOwed = taxesPayable + taxesDuePriorYear + taxLoan` split in three, and `history[].taxOwed` gives the monthly line.

### 3.4 Stage A deliverable

`finance.ts`, `credit.ts` (`rerate`, `scoreOf`, `creditView`, `ratingOf`), `capital.ts` with `ensureCapital` (credit files only) and `capitalStep` calling `rerate`. Hooks 1 to 7b. Hook 6 links the book, which stays unset until stage B. Tests A1 to A6. `CreditFile.overdraftWeeks`, `cureWeeks` and `missed` exist but are not counted yet; stage B's default check does that. Mergeable alone.

## 4. Stage B: bonds

### 4.1 Rates and price

`requiredBp(grade, weeksLeft) = 10000 * K.baseRate + bondSpread[grade] + F.termBpPerYear (10) * weeksLeft / 48`.
Coupon floor = `ceil(requiredBp(grade, term))`. BBB: 6.25% for five years, 6.75% for ten.
Quarterly coupon in cents `C = round(face * couponBp / 40000)`.
Mid price per cent of face, with `y = requiredBp / 10000` and `w` = weeks to each payment on the 12-week grid:

`mid = [ sum(couponBp / 40000 * (1 + y/4)^(-w/12)) + (1 + y/4)^(-weeksLeft/12) ] * (1 + pressure)`

Coupon equal to the floor prices at par on issue. The price is "dirty": it includes interest already earned, so buying just before a coupon gains nothing. For an issuer rated D, `mid = recoveryShare(issuer)`: the bond line of the waterfall in section 8 run as a preview, divided by claims, at most 1.

### 4.2 Issue

[As built: an order posts an offer, which sells in the next week (17.4). A player's company that already owes more than its rating allows cannot post one.]

`issueBond(s, { face, termTicks: 240 | 480, couponBp, mode: 'all' | 'partial' }): Result`, and `bondQuote(s, same)` returning `{ floorBp, sold, limit reasons, fee, netCash, error }` without side effects.

Refuse if: grade is CCC or D; face is under $50,000 or not a multiple of $1,000; coupon is below the floor or above floor + 1000 bp; 10-year term with under 48 weeks of history; missed bond money outstanding.

```
A        = creditAssets(s)
prem     = (couponBp - floorBp) / 100                       // percentage points
appetite = table.appetite * min(2, 1 + 0.5 * prem)          // share of A the pool will hold of this issuer
if taxLoan live or prior-year tax unpaid: appetite *= 0.5   // F.taxAppetite
demand   = floor(appetite * A) - bonds already outstanding
debtRoom = floor(table.debtCap * A) - revolver - bonds      // also used by hook 9
sold     = min(face, demand, debtRoom, pool.weekLeft / (1 - fee), 10% of pool assets) rounded down to $1,000, never below 0
```
Demand therefore rises with the coupon, falls with rating and with size against assets, and halves when tax goes unpaid. `'all'` returns an error stating what would sell; `'partial'` issues `sold` if at least $50,000.

Issue fee `F.bondFee` 1.5% of the amount sold. The pool pays par, the issuer pays the fee back, so the pool's net outlay is `sold - fee`; `poolCost = sold`, `income += fee`.

`creditAvailable` becomes `max(0, min(creditLimit + revolver, debtRoom))` when bonds are outstanding. The debt caps sit at or above every grade's revolver limit, so a company without bonds never meets them.

### 4.3 Entries

| Event | Entry on the issuer | Cash flow |
|---|---|---|
| Issue | Dr cash `sold - fee`, Dr interest `fee`, Cr bonds `sold` | financing |
| Weekly accrual | Dr interest `a`, Cr bondInterest `a`, `a = floor(C*k/12) - floor(C*(k-1)/12)`, `k` = week of the quarter 1..12 | none |
| Coupon | Dr bondInterest, Cr cash | operating |
| Maturity | Dr bonds, Cr cash | financing |
| Early call | Dr bonds, Dr bondInterest, Dr interest `premium`, Cr cash | financing |

`post` sends one cash amount to one category: split coupon and principal into two postings. Fees and premiums posted between ticks fall outside `pretaxBefore`, so also do `s.tax.ytdPretax -= amount`, as the tax-loan fee does.

`bondWeek(c, tick)` (hook 10), for this issuer's bonds in id order: accrue; if `(tick - issued) % 12 === 0` the coupon is due; if `tick === matures` the principal is due too. Payment test: `due <= cash + creditAvailable(c)`; draw the revolver for exactly the shortfall (Dr cash, Cr revolver), then pay. Bond money never comes from the overdraft. If the test fails, pay nothing on that bond, set `credit.missed`, and retry each week. The hook sits before income tax so the accrual is deductible in the same week.
Holders: personal share = `floor(amount * personalFace / face)`, the rest to the pool. The founder's cash is on the player's state, which `close` of a rival cannot see, so it goes into `capital.personalDue` with the matching `portfolio` split recorded in a small list, and `capitalStep` pays it out first thing in the same tick. The player gets a CFO exception 12 weeks before a maturity that cash plus credit would not cover.

`callBond(s, id)`: whole issue only, at par + accrued + premium: 3% in the first third of the term, 2% in the second, 1% in the last, 0 in the final 12 weeks. Companies have no other way to retire their bonds, so nobody can depress their own rating and buy their debt back cheaply.

Covenant, for any company with bonds or a takeover loan: `payDividend` and buybacks are refused if afterwards `(revolver + bonds + acquisitionLoan) > debtCap * creditAssets`, or grade is below BB, or bond money is missed. Put the check in hook 12's function even for private companies; without bonds it never runs.

### 4.4 Secondary market

`buyBond(s, id, face)` / `sellBond(s, id, face)` in `brokerage.ts`: personal ledger only, immediate, at any time, multiples of $1,000. Half-spread `F.bondHalfSpread` 0.5%; impact as in 6.1 with `F.bondImpact` 0.10 and float = the issue's face. Purchases are limited to what the pool holds, sales to pool cash.
Own-company bonds are refused (`F.ownBonds = false`). A founder could otherwise lower the rating, buy the debt at a discount, then restore it, or draw tax-free coupons from the company and rank ahead of outside holders in a failure.

### 4.5 Rival issuers

Quarterly, in rival order, if `F.rivalBonds` is `'grow'`: `blocked = sum of growth-step cost over blocks with lastUtil > 0.97` where the step cost (the formula in `rivalStep`) is at least half of cash. If `blocked > 0`, grade is BBB or better and bonds are under `F.rivalBondCap` (0.10) of `creditAssets`: issue five-year paper at floor + 25 bp, `mode: 'partial'`, face = `min(2 * blocked, cap - bonds)`. Rivals below $50,000 of room skip.
Refinance: 12 weeks before a maturity, if cash is under principal + 4 weeks of costs and grade is BB or better, issue the same amount again.
The first rival bonds appear within year 1 from the cash-starved growers.

Built in stage B with `F.rivalBonds` as `'grow' | 'refinanceOnly' | 'off'`, so that risk 3's fallback is one setting. Measured with `'grow'`: the median five-year return of the 31 recipes in the balance test is 8.4% against 8.3% without rival bonds, so growth borrowing stays on.

### 4.6 A later playable bank

Primary buying goes through one function, `placeIssue(book, quote)`, that walks an ordered list of lenders; today the list is `[pool]`. A playable bank (K3) or credit fund (K2) later joins the list with its own rate, appetite and ledger, takes issues first, and the pool becomes the last lender. The revolver can move to the same list then. K1 to K5 recipes stay untouched; pool fees are not recorded as sales of those products. When the bank arrives, its fee income and the K3 service revenue must be reconciled so that one loan is not paid for twice. `K.financeCapitalFit` in `constants.ts` is marked as waiting for a real solvency figure; leave it, the rating can feed it later.

## 5. Stage C: shares

### 5.1 Fair value

The formula below is the first version. Deviation 10 (section 13) replaces its asset part and the profit it uses for computer-run companies, and the settings in `src/data/finance.ts` were tuned again after that.

One rule for every company, computed live (never cached across an action):

```
op       = siteWorth(s) + inventory
E        = (ebit - disposal over trailing 48 weeks, annualised) * (1 - K.corpTaxRate)
r        = required return of the grade
earnEV   = clamp(E / r, 0, 2.5 * op)                 // F.capMultipleMax
w        = 1 with under 12 weeks of history, else 1 - 0.5 * min(1, weeks / 48)
opEV     = w * op + (1 - w) * earnEV
equityEV = opEV + cash - revolver - overdraft - taxLoan - taxesPayable - taxesDuePriorYear - bonds - bondInterest
fair     = max(0, equityEV)
```
Cash and debt count one for one. A dividend therefore lowers the value by exactly what it pays, so dividends are not counted twice and buying just before one gains nothing; issuing a bond or paying down debt is neutral. The earnings leg uses profit before interest, because debt is deducted separately. The `op` leg limits how far a founder can move their own price by starving or flattering one year's earnings.

### 5.2 Listings

Player: 1,000,000 shares, all founder, `public: false`. Private companies follow today's code paths exactly.
Rivals: `shares = round(book equity / $25)`, `public: true`, all held by the pool.

### 5.3 IPO, follow-on, founder sale, buyback

`goPublic(s, { newShares, founderShares }): Result`, `ipoPreview(s, ...)` returns the numbers and every unmet gate.

Gate: grade BBB or better and not provisional; `fair` at least $1M (as built: at least `F.ipoMinValue`, the standard money put into a new company, $640,000); positive net income in each of the last 4 closed quarters; no missed bond money and no tax loan; and the securities course held (`F.ipoNeedsCourse`, default true: the owner wants the track record plus a paid course). The $1M figure fits the measured pace: the best bot reaches it in year 8.

Securities course: `hasClearance(s, 'ipo')` returns true when the flag is off, else whether the founder holds the course. The course was added in stage C, as `K.securitiesCourse`:
- Tuning in `constants.ts` beside `K.courses`, as its own entry `K.securitiesCourse = { name: 'Securities course', tuition: 25_000_00, ticks: 12, xp: 0, clears: 'ipo' }`. Price and length are **our proposal**. Do not append it to `K.courses`: `CONTINUING` is `K.courses.length + 1`, courses are saved by position, and continuing education opens on holding the last entry, so appending would change all three.
- `skills.ts`: `coursesOpen` offers it under `FINANCIAL_SERVICES`, with no degree needed first; `enroll` charges the founder's own cash as for any course; `studyStep` records it as `founder.clearances = ['ipo']`. One course at a time, as today. It belongs to the founder and is kept through a reset.
- `ipoPreview` names the course as an unmet gate, with its price.

At listing, restate the founder's holding so that the pre-money price is $10: `shares = max(1000, round(fair / 1000))`. `newShares` and `founderShares` refer to the restated count.
Price: `p = fair / shares * (1 - disc)`, `disc = 0.05 + 0.20 * float`, `float = sold / (shares + newShares)`. Float must be at least 10%. Gross must fit `pool.weekLeft`. Fee 4% of gross (`F.ipoFee`): the company pays it on new shares, the founder on their own.

The founder may go to half or below. Every path that does so carries `controlAtRisk` and a warning (16.2).

| Action | Company entry | Notes |
|---|---|---|
| New shares sold | Dr cash `gross - fee`, Cr paidIn `gross - fee` (financing) | fee is a cost of raising equity, not an expense |
| Founder shares sold | none | `personal.cash += gross - fee`, `portfolio.ownSales +=` the same |
| `followOn` | as new shares | grade BB or better, 12 weeks since the last issue, at most 25% of the shares there are, investors only, `disc` halved, fee 3% |
| `sellFounderShares` | none | at the bid with impact, no limit on the number, not within 12 weeks of a buyback |
| `buyback(s, n, premium)` | Dr paidIn `cost`, Cr cash `cost` (financing) | a tender offer, see 16.5; shares cancelled; not within 12 weeks of an issue, a founder sale or another offer; covenant applies; cost from cash, and from the credit line as far as the player allows it in the order |
| `injectForShares` | Dr cash, Cr paidIn | founder gets `floor(amount / (fair / shares))` new shares at fair value; `personal.invested += amount` |
| `payDividendProRata` | Dr dividends, Cr cash | outside holders get `floor(amount * n / shares)` each, the founder the rest; `personal.dividends` rises by the founder's part only |

When the last outside share is bought back, `public` returns to false. If `fair` is 0 there is no quote and all share actions are refused.

### 5.4 Owner refinance as a rights issue

`ownersWillFund(c)`: true unless the company is rated D, or has had `F.rescueMax` (2) refinancings in the last `F.rescueWindow` (96) weeks. The posting stays as it is, so the rival's cash is identical to today. `bookRights(c, amount)` computes fair value before the cash came in; new shares = `min(9 * shares, amount / price)`, or `9 * shares` when fair is 0. The pool takes them: `contributed += amount`, `poolCost += amount`. Other holders are diluted at fair value. Refusing the third call is what allows a rival to fail at all.

### 5.5 Rival dividends

Quarterly, in rival order, after 4.5, if `F.rivalDividends` (default true):

```
weekly  = weekly cost as in 3.2
reserve = F.rivalReserveWeeks (8) * weekly
        + taxesPayable + taxesDuePriorYear + taxLoan
        + 2 * sum(step cost of every block with lastUtil > 0.97)      // growth needs cash >= 2x the step
        + bond principal due within 48 weeks + the next 2 coupons
excess  = cash - reserve
first   : repay the revolver from excess (some rivals carry $30M drawn beside $400M of cash)
payout  = min(excess, F.payoutShare (0.90) * max(0, netIncome + depreciation + disposal over 48 weeks) / 4)
```
No payout with an overdraft, below BB, with missed bond money, after issuing bonds this quarter, or if the covenant fails. Entry: Dr dividends, Cr cash (financing); personal holders get the floor of their share, the pool the rest as `income`.

Growth is protected because `rivalStep`, `moveToCheaperLabor`, `entryStep` and `carrierStep` all test a cost against half of cash. The reserve covers twice the pending steps; `F.rivalReserveMin` = 2 x the dearest single step keeps the option to enter a new product. Only the richest rivals enter products and open lanes, and those hold months of costs after the reserve.

## 6. Personal brokerage

### 6.1 Quotes and impact

`mid = fair / shares * (1 + pressure)`. An order of `n` shares is a fraction `q = n / shares`. Price moves along a line, so the average over the order is used:

- buy: `cash = ceil(n * fair/shares * (1 + pressure + k*q/2) * (1 + h))`, then `pressure += k*q`
- sell: `cash = floor(n * fair/shares * (1 + pressure - k*q/2) * (1 - h))`, then `pressure -= k*q`

Shares: `h = 1%`, `k = 0.5`. Buying 20% of a company moves its price 10%. `pressure` decays by 10% a week. Refuse any order that would take `pressure` outside +/-0.30.

Why a round trip always loses: the path is the same line in both directions, so splitting an order changes nothing and an immediate sale returns the purchase less two half-spreads. After decay the sale starts lower. Pressure never feeds back into `fair`, the rating, issue prices or anyone's credit. Rounding is always against the trader.

### 6.2 Rules

`buyShares(s, key, n)`, `sellShares`, `buyBond`, `sellBond`: refuse if `s.ai`, if the target is the player's own company, if personal cash is short, if the pool lacks the stock or the cash, or if the founder would have bought more than `F.buyPerTick` = 10% of the shares this week. A purchase that takes the stake past half is a takeover and needs `confirmTakeover` (section 16). No short selling and no margin.

Trades touch `personal.cash`, `portfolio`, `pool` and `held` only, never a company ledger and never Complexity. Coupons and dividends reach `personal.cash` in the tick. `personal.dividends` and `personal.invested` keep their present meaning (money to and from the player's own company).

`founderNetWorth = personal.cash + founderShare * company equity + portfolio at bid`. `founderShare` is exactly 1 for a private company, and the multiplication is skipped then.

## 7. Tick order and determinism

[As built: the order is longer now. `capitalStep` in `src/engine/capital.ts` books money owed to holders, funds the pool, fades trading pressure, re-rates monthly, checks for default, sells the bond offers, does the quarter's issues, dividends and payout to owners, sells what the government holds for absent players, and then sets prices. Companies that stand still are neither rated nor checked for default. With several players, each one's company closes in turn.]

`close(run, tick)` for each company, player first, then rivals in array order: sales, wages, overhead, depreciation, property tax, revolver and overdraft interest (hook 3), tax loan, **bond accrual, coupon, maturity (hook 10)**, income tax accrual, `sweepCash`, tax conversion and year-end lock, monthly snapshot.

`capitalStep(s, tick)` after all closes:
1. Pay out `personalDue`.
2. Pool funding from this week's saving.
3. Decay of `pressure` on listings and bonds.
4. If `tick % 4 === 0`: re-rate every company.
5. Default check for every company (section 8). It is weekly, so it does not wait for a re-rate.
6. If `tick % 12 === 0`: rival bond issues and refinancing, then rival revolver repayment and dividends, then the pool's payout to savers.
7. Reprice listings (`fair`, `mid`) and append price history.
8. Reset `pool.weekLeft`; sort the player's exceptions; `assertCapitalConserved`.

Month-end snapshots are taken in `close`, so a quarter-end dividend appears in the next month's statements. Ledger and `cf` are captured together, so they agree.
Before the closes, `rivalStep` runs refinancing (5.4) at the start of the tick, as today.

Determinism: no call to `nextRandom`, no dates, no `Object.keys` order for payments. Companies go in `companiesOf` order, bonds by id. `Math.pow` appears only in prices, as elsewhere in the engine.

## 8. Failure

Default test, weekly: (a) `credit.missed` is set, or (b) the overdraft has been above `F.defaultOverdraftShare` (5%) of `creditAssets` for `F.defaultWeeks` (8) weeks in a row. The company is rated D at once.

`F.insolvency = { rivals: 'windUp', player: 'windUp' }`; each may be `'windUp' | 'rateOnly'`. Both are set to `windUp` today.

**`rateOnly` (built, off).** Grade D: no undrawn credit, no bonds, no dividends or buybacks. Missed money stays on the books, accrues 200 bp more and is retried weekly. Cure: everything missed paid and the overdraft under the line for 4 weeks; then CCC, rising a grade a month.

**`windUp` for the player (built, on: the owner chose a forced reset without a bonus).** Calls `resetCompany(s, { forced: true, give: 0 })`: no bonus points, buildings and lanes at `F.distressFactor` (0.75) of the voluntary value, same waterfall. The run's skills are kept. The player gets a CFO exception each week the default test is counting (missed money, or an overdraft over the line) with the weeks left, so the reset never comes unannounced.

**Restart grant (the owner's rule).** [As built: it is paid after any reset, chosen or forced, and money given up for a larger bonus counts as money the founder still has.] A founder with no personal cash could not start again after a forced reset. The government then pays a new-business grant that tops the founder up to the money everyone starts with.
- `wealth = personal.cash + portfolio at bid + all tuition ever paid`; `grant = max(0, F.restartWealth - wealth)`, with `F.restartWealth = K.startingPersonalCash` ($700,000). Forced resets only when this was written. See 16.6.
- Entry on the new ledger: Dr cash `grant`, Cr paidIn `grant` (financing). It is recorded as government spending in a new `gov.grantsPaid`, and `money(s)` in the tests allows for it.
- It does not count in `personal.invested`: the founder did not put it in, so it is taxed as a gain when it comes out at the next exit. [As built: it goes back to the government at the next exit, untaxed, see deviation 9.]
- It cannot be drawn out: `payDividend` is refused if it would leave book equity below `founder.run.grant`. Otherwise a founder could pay it to themselves, spend it on courses, fail and be paid again.

**`windUp` for a rival (built, on).** Its assets pass to a successor in the same slot of `s.rivals`, so the realm keeps the capacity.

Waterfall, in order; each class is paid in full before the next, and within a class pro rata:
1. revolver, then overdraft, then the takeover loan
2. tax loan, prior-year tax, tax payable (paid amounts added to `gov.taxesReceived`)
3. bonds: face plus accrued interest, pro rata over all issues by claim
4. shareholders, pro rata by shares

Entries on the old ledger (`P` = round(0.75 x `K.resetAssetFloor` x site worth), `I` = inventory at cost):

| Step | Entry |
|---|---|
| Buildings and lanes sold | Dr cash P, Dr accumDep, Dr disposal `net - P`, Cr ppe |
| Stock sold | Dr cash I, Cr inventory I |
| Class 1 to 3 paid | Dr the liability, Cr cash |
| Unpaid part | Dr the liability, Cr disposal |
| Shareholders | Dr dividends, Cr cash |

After each line the ledger sums to zero. At the end every asset and liability account is 0; assert it before dropping the ledger. Pro-rata rounding: floor per bond, leftover cents to the lowest id.

Holders: the pool records `income += received - poolCost`. The founder's portfolio records `gains += received - cost` (principal and shares; the interest part goes to `coupons`), and the position is deleted, so the loss shows as a realised loss. The bond moves to `closed`, the listing is replaced.

Successor: same `GameState` object, so facilities, flows and prices continue.
- New ledger, zero `cf`, `history = [now]`, `tax`, `taxLoan` and `credit` fresh, `ai.rescues = 0`.
- The pool contributes `P + I + 8 weeks of costs` by capital call: Dr cash, Cr paidIn. It buys the assets: Dr ppe P, Cr cash; Dr inventory I, Cr cash.
- Each facility and lane gets `book = floor(P * its worth / total)`, remainder to the first, `accumDep = 0`. `depositCost` and `depletionDue` scale with the book. The checks in `tests/engine.test.ts` (`ppe` equals the sum of books, `inventory` equals the sum of stock costs) then hold.
- Name: append or increment a numeral ("Arden Tech II"). Update `lanes[].owner` for its lanes, because lanes are keyed by name. [As built: lanes are keyed by the company's id, and the successor gets a new one.]
- New listing, all pool. Push an `info` exception to the player.

## 9. Reset settlement

[As built: the order of payment and the split with outside shareholders are as written here. The tax base and the tax cap below are not in use any more. The exit tax falls on the cash the founder would hold after the reset, above an allowance that grows with their management skills: what the company leaves them, and their own cash, whatever it came from. Cash that already passed an exit is not taxed again, money given up is not taxed, and shares and bonds not sold are not counted. Personal money put into a company above that allowance, counted over the company's life, pays the same curve on its way in. See `exitTax` and `entryTax` in `src/engine/progression.ts`. Income from the founder's own securities is still shown, as part of their cash and not taxed apart.]

`resetPreview` gains `bonds`, `bondsPaid`, `outside`, `founderPart`, `securities`. Changes:

- `assets` includes the player's lanes (see Risks 6). `debts` includes `bonds + bondInterest`.
- `proceeds` keeps its meaning: what is left after all debts. `outside` = sum of `floor(proceeds * held / shares)` over outside holders. `founderPart = proceeds - outside`.
- `given`, `tax` and `payout` are computed on `founderPart` in place of `proceeds`.
- Exit tax base: `founderPart - given + (dividends - startDividends) + (realized - startSecurities) - (invested - startInvested)`. `startSecurities` is added to `Founder.run` (missing = 0) and `newRun`. Unrealised gains are not taxed; they are taxed in the run in which they are sold.
- Tax cap: `founderPart - given + min(personal.cash, max(0, securities this run))`, so tax on trading gains cannot be avoided by resetting an empty company. With no portfolio this equals today's cap.

`resetCompany`: close lanes through `closeLane`; keep the two asset postings; add the bond class after the existing loop over `revolver … taxesPayable`, with write-offs booked to `disposal` and to holders as in section 8; then Dr dividends `left`, Cr cash, split between founder, pool and any personal holder. Then new ledger as today, a fresh private listing and a fresh provisional rating. The portfolio is untouched.
Bonds are repaid at par with accrued interest and no call premium. A voluntary reset with a bond shortfall is allowed; holders take the loss, as lenders do today.

For a private company with no bonds and no lanes every number and posting is the same as now.

## 10. Read-model functions for a later screen

`ratingOf(s, key)`, `creditView(s)` (grade, parts, notches with reasons, tax owed in three parts, limit, debt cap, room), `bondQuote(s, order)`, `bondsOf(s, key)` (with price, yield, weeks left), `bondBoard(s)`, `shareQuote(s, key, n)` (mid, bid, ask, average for `n`, effect on price, stake after), `shareBoard(s)`, `ipoPreview(s, plan)`, `buybackQuote(s, n)`, `holdersOf(s, key)`, `portfolioView(s)` (positions at cost and bid, income to date), `poolView(s)`.

Existing App spots that will be wrong until the UI slice: rate labels built from `K.baseRate + K.revolverSpread` (three), the "50% sites" label, `investedCapital`, the debt KPI, and the balance-sheet list, whose total will include bonds without showing a bonds row. [As built: all of this is done. The test panel `src/app/Capital.tsx` is gone. Funding of the company is in `src/app/Funding.tsx`, and the founder's own holdings and the reset are in `src/app/MeScreens.tsx`.]

## 11. Tests (`tests/capital.test.ts`)

[As built: the tests carry these numbers, with letters for cases added later. Some changed with the rules of sections 16 and 17. No test is numbered C13. That the same game comes out the same twice, also after a save, is checked in `tests/manyHumans.test.ts`. In the file C16 covers saves from before shares, and C17 to C19 cover returns, calendar strategies and who may hold securities.]

Helpers: `checkBooks(s)` = `assertBalanced` for every company, `cash === sum(cf)`, `assertCapitalConserved`. `money(s)` from 2.2. Rich founders use `newGame(seed, { personalCash, injection })`.

Stage A
- A1 No credit file, or BBB: `creditLimit` and weekly interest equal the old formulas to the cent.
- A2 Table order: from AAA to D, spreads and required returns rise; `ltvMult`, debt cap and appetite fall; each debt cap is at least `ltvMult * K.ltvPpe`.
- A3 New company is provisional BBB and stays so for 96 weeks if clean; a $900,000 debt-free company never exceeds BBB.
- A4 Tax: unpaid bill gives 1 notch at 8 grace weeks, 2 at 4, then BB or worse once it is a tax loan; paying restores one grade a month. `taxOwed` in the history rises month by month.
- A5 More debt, less EBIT, less cash each never raise the score. Overdraft lowers the grade.
- A6 No rival changes grade between weeks 52 and 60 because of its tax bill.

Stage B
- B1 A bond at the floor coupon prices at par on issue for each grade and both terms (1 bp tolerance).
- B2 Demand rises with coupon, falls with grade and size; with tax unpaid the floor is higher and `sold` lower for the same order; `'all'` refuses and changes nothing; `'partial'` sells `sold`.
- B3 `checkBooks` and constant `money(s)` through issue, 12 accruals, coupon, call and maturity. Twelve accruals equal one coupon exactly.
- B4 Holding from the week before a coupon to the week after earns no more than one week's yield less the spread.
- B5 A round trip in a bond loses money for sizes from $1,000 to the whole issue, at once and after 1, 4 and 12 weeks at unchanged rating (gain net of coupon income below the yield for the weeks held). Own bonds are refused.
- B6 A company with no bonds has the same `creditAvailable` as in stage A.
- B7 The covenant refuses a dividend that would leave debt above the cap, and a coupon that cash plus credit cannot cover sets `missed`, rates D and never touches the overdraft.
- B8 Within 96 weeks some rival has bonds outstanding, and the player can buy one.

Stage C
- C1 480 weeks: a player with bonds and public shares plus a portfolio trading every month; `checkBooks` after every action and tick, for all companies.
- C2 `money(s)` unchanged by each of: IPO, follow-on, founder sale, tender offer, injection, dividend, share and bond trades.
- C3 Round trips in shares lose money at 1 share, 1%, 10% and 20%, whole or split into 10 parts. Pump: buy the week's 10%, wait 0, 1, 4 or 12 weeks at frozen fundamentals, sell: loss each time.
- C4 One buyer gets at most 10% of a company a week, also through many small orders; the next week opens a new allowance; selling is not limited.
- C5 The founder can sell past half, and each path that does so warns first; at half plus one share there is no warning.
- C6 Dividend: price falls by exactly the dividend per share (rounding only); founder receives only their part.
- C7 IPO gates each refuse in turn, the missing securities course among them; the course can be found, paid for and finished, and survives a reset; with the flag off it is not asked for. `fair` after an IPO equals pre-money plus net cash raised.
- C8 Refinance: rival cash after `rivalStep` is the same as without the listing; other holders diluted; a third refinance within 96 weeks is refused.
- C9 Rival wind-up from a forced missed payment: waterfall order, all old accounts zero, holders' losses equal unpaid claims, successor passes the ledger and stock checks, realm capacity by product unchanged.
- C10 Reset with bonds and outsiders: order of payment, bonds at par, split by shares, founder-only tax, portfolio kept, ledgers balanced. One case with a bond shortfall, one with lanes.
- C11 Private company: `resetPreview`, `payDividend`, `inject` and `founderNetWorth` equal reference copies of today's formulas, through a 96-week bot run.
- C12 Player failure: by default a forced reset with zero points; a broke founder restarts with exactly `F.restartWealth`, recorded in `gov.grantsPaid`, a founder with money gets no grant, and the grant cannot be paid out as a dividend. With `rateOnly` the company keeps running and can cure.
- C13 Determinism: same seed and actions twice give equal `JSON.stringify`; saving with `packState`, reloading and `linkRealm` halfway gives the same end state.
- C14 480 weeks without a player: no rival wound up, none refinanced more than twice, overdrafts 0 at year ends, total rival cash under half of the $7.2B it reaches today, total rival `ppe` within 10% of a run with dividends and bonds off.

Existing suites must pass with no edits.

## 12. Build order

All three stages are done. This is how the work was planned.

Each stage ends with `npm test`, `npm run typecheck`, `npm run playtest` before and after, and a line in `TASKS.md`.

- **A (hooks 1 to 7b).** `finance.ts` table, `credit.ts`, `capital.ts` skeleton, tests A. No new ledger accounts.
- **B (hooks 8 to 11).** Pool, the default check, the waterfall as a pure function (section 8; D-rated bond prices need it), `assertCapitalConserved` points 2, 3 and 5, `bonds.ts`, bond half of `brokerage.ts` and of `Portfolio`. A company that misses a payment, the player's or a rival's, is only rated D in this stage. Bonds are settled in `resetCompany` already here (class 3, holders' losses), or a reset would leave orphan bonds.
- **C (hooks 12 to 15).** `shares.ts`, share half of `brokerage.ts`, rival dividends, rights issue, wind-up and successor, forced player reset with the restart grant, the securities course, reset split, exit tax. Order inside the stage: listings and fair value; brokerage; rival dividends and refinancing, then C14 alone; IPO and founder actions; wind-up; reset.

## 13. Deviations from the brief

1. **`src/engine/capital.ts` added.** The pool, weekly step and invariant serve all four modules, and one home keeps `tick.ts` at a single call.
2. **Rival dividend cap is 90% of net income plus depreciation and disposal losses**, not a share of earnings. Meridian adds about $420M of cash a year on about $300M of profit or less, so an earnings cap would leave the hoard growing.
3. **Fair value blends operating assets with capitalised operating profit and then adds net cash**, rather than blending whole equity with earnings. In the whole-equity blend a dividend lowers the price by half of what it pays, which is a free profit for anyone buying before it.
4. **Covered tax bills are not marked down in the first month**, and rivals pay earlier (3.3). Every company has a bill in week 48, so an immediate notch would hit all of them on a known date.
5. **Owners may refuse a third refinance in 96 weeks.** With today's unlimited refinance a rival cannot meet the failure rule.
6. **A failed rival's plants go to a successor at 75% of value.** Removing them would take up to 60% of a domain's supply out of the realm, and `K.resetAssetFloor` is 1, at which creditors would rarely lose anything.
7. **Weekly accrual of bond interest** needs a second account, `bondInterest`. Without it profit and price would jump every quarter.

8. **Built in stage B, differing in detail from sections 1, 2 and 4.** `Bond.overdue` (the part of `accrued` that was due and not paid) and `CapitalBook.dues` (the list behind `personalDue`) were added. Principal repaid from the credit line frees its own room under the debt cap, so swapping a bond for the credit line is possible where total debt does not rise. `creditAssets` moved to `company.ts` beside `debtRoom`, because `creditAvailable` needs both. The bond half of hooks 12 and 14 (`dividendRefusal` in `payDividend`, bonds and the founder's portfolio in `founderNetWorth`) is already in. `ensureCapital` sets the portfolio value function, so no new module acts on import.

9. **Built in stage C, differing in detail from the sections above.**
   - **Four weeks' notice before a wind-up** (`F.windUpWeeks`). A default (missed bond money, or eight weeks of large overdraft) rates the company D as before; if it is not put right in four more weeks it is wound up. The CFO counts the weeks down. The same holds for rivals.
   - **`src/engine/insolvency.ts` added** for the rival wind-up and successor. The player's forced reset is `windUpPlayer` in `progression.ts`; `advanceTick` hands it to `capitalStep`, because `capital.ts` is loaded by `state.ts` and must stay clear of the tick and its helpers.
   - **Seeded rivals are rated from the start.** They open as going concerns, so their first year counts at the profit their prices aim at (`plannedEbit`) and fades to their own books over the second year (`yearEbit`). Their first rating goes straight to its grade. Bond prices and required returns use the grade the figures already earn (`marketGrade`), not the published one on its way up a step a month. Before this, a bond bought in the first weeks gained up to 5% on a known date (test C15).
   - **The company value for the listing gate is 1.25 times `K.startingInjection`** (`F.ipoMinValue`), not $1M, so that it moves with the starting money. [As built: the factor is gone. The gate is `K.startingInjection` itself, $640,000.]
   - **An injection or owner refinancing into a public company worth nothing** gives at most nine new shares for each old one, in place of being refused: otherwise a founder could not save the company.
   - **The restart grant goes back to the government at the next exit**, out of the founder's part and untaxed. As a taxed gain, a founder could have reset at once, kept 85% of it, spent it on courses and failed again.
   - **The securities course has its own number**, `SECURITIES = 100`, in saves and in `enroll`.
   - `poolAssets`, which caps a single bond issue, still counts cash and bonds only. With $10B of rival shares in it the cap would never bind.
   - A reset removes the player's lanes itself instead of calling `closeLane`; the proceeds are the same and `progression.ts` needs no import from `carriers.ts`.

Measured after stage C (seeds 1 to 3): rival cash at year 10 $2.5B to $3.0B, against $7.1B to $8.1B without dividends; rival fixed assets within 2% (seed 1). No rival refinanced or failed. Rival shares return 5.5% to 5.8% a year with dividends, weighted by size, against the 10% they are priced for: rivals earn less on their assets than their prices aim at, sell plant at a loss when they move or shrink, and hold cash. Energy and property return 7% to 8%, retail about 0%. Returns swing from about -10% to +30% a year with the macro cycle, so a patient founder can time them. Deviation 10 changes these returns.

10. **Share prices retuned so that holders earn about the 10% the owner asked for.** Rivals earn about 6% on their assets, so shares now trade below asset value.
   - Operating assets count at `F.assetReturn` (6% then, 9.5% today) over the return the rating asks, not at cost: 60 cents on the dollar at BBB then, more today. This holds for every company, the player's too. The weight of earnings stays at one half.
   - A computer-run company's earnings are its return on assets averaged over one business cycle (`F.valueMonths`, 36 months), read at month closes only, after the losses on plant it sells. The monthly results sit in `Listing.results`. Before, one year of profit was used, without those losses (about 4% of assets a year), and the price followed each good and bad year.
   - Months before a rival's books began count at `F.openingPlanShare` (0.7, also today) of plan. At full plan every price fell in year 2.
   - `ShareView.dividendYield` was added for the screen.

Measured over 16 years, seeds 1 to 8 unless stated:

| | Before | After |
|---|---|---|
| Median rival, 5-year hold | 7.2% (seeds 1 to 4) | 10.2% |
| Median rival, 10-year hold | 7.6% (seeds 1 to 4) | 10.4% |
| All rivals by size | 6.0% to 6.9% (seeds 1 to 4) | 8.5% to 9.6% |
| Single company, single year, 10th to 90th percentile, retail left out, seeds 1 to 4 | -8% to +20% | -2% to +17% |
| Best calendar window in hindsight against holding, after trading costs: year / business cycle | +1.0 / +0.7 points | -1.5 / -0.5 points |

Rival bonds rated AAA and AA, bought at issue, yield 4.9% to 5.1% after trading costs. New issues ask 5.0% (AAA) to 7.75% (BB) for five years. Tests C17 and C18 hold the band and the calendar strategies.

Not solved by pricing: retail companies earn almost nothing on their assets and return about 0% a year, although rated A or BBB; a few tech companies lose money too. A weaker rating makes a share cheaper for the same profit, but the A-rated group did not in fact return more. In a new realm prices are flat on average in year 1 and rise 11% to 14% in years 2 and 3, because rivals spend heavily on growth at the start; some sectors fall about 15% in the first quarter.

**After the merge with land and districts.** Rivals now pay rent (1.5% to 2.5% of their assets a year) and earn 4.6% to 5.6% on their assets after tax, against 7.0% to 7.5% on the same measure before. `F.assetReturn` went from 6% to 5% and `F.openingPlanShare` from 0.7 to 0.6 to follow that. Over 12 years, seeds 1 to 3, a median rival share returns 7.1% (5 years) and 6.6% (10 years), and all rivals by size 7.6%, 6.5% and 4.4%: under the 10% the owner asked for. Pricing alone reaches 8% only for the median, with `earningsWeight` 0.7 and `openingPlanShare` 0.45, and then every new realm hands holders about 17% and 23% in years 2 and 3. The floors in test C17 were lowered to 6% and 4% until rival earnings are looked at again. [As built: both settings were raised again later, `F.assetReturn` to 9.5% and `F.openingPlanShare` to 0.7. Test C17 now asks a typical rival share for 8% to 11% a year, and all rivals together for 4% to 11%. The returns in this paragraph are from before that.]

`F.rivalBondCap` went from 10% to 3% [as built: it is back at 10%]. At 10% the first quarter's bonds set off enough rival building that the attentive bot chose marketing agencies (C1) over better sites and fell behind the copy-paste bot on seed 1 (0.83 of it; 1.45 on the main line, 1.28 at 3%).

What a listing raises, selling a third of the company (seed 1): single-building companies that list on the same day as before raise 6% to 11% less (T10 $634k against $692k, R3 $385k against $410k). Those near the gate, $800,000 at the time, raise about as much but reach it later: E3 in week 126 against 96, M1 235 against 179. The `manager` bot, which grows on credit, lists in week 281 against 120, worth 0.66 of its book equity against 0.98.

## 14. Structural choices for the owner

The last column is what the code does today.

| Choice | Recommended | Built, and flag |
|---|---|---|
| Who funds the pool | 10% of household saving plus a six-week endowment. **Confirmed by the owner** | on: `F.poolFromSavings` |
| Where the pool's surplus goes | back to savers, outside household spending | differently: to the households that own companies, who spend it. `F.poolTargetWeeks`, `F.poolToOwners` |
| IPO gate | **Owner's decision:** the track record (BBB, a minimum value, four profitable quarters, no tax loan) plus a paid securities course | both on: `F.ipoNeedsCourse = true`. Course price ($25,000) and length (12 weeks) are our proposal; the value gate is $640,000 |
| What happens when the player's company fails | **Owner's decision:** forced reset, no bonus | on: `F.insolvency.player = 'windUp'`, after four weeks' notice |
| How a founder with no personal cash starts again | **Owner's decision:** a government grant tops them up to the $700,000 everyone starts with, less cash, securities and all tuition paid | on, after any reset: `F.restartWealth`; it goes back at the next exit |
| What happens when a rival fails | wound up, successor takes the plants | on: `F.insolvency.rivals = 'windUp'` |
| Buying shares in another company | **Owner's decision:** at most 10% of a company a week; past half the buyer must buy everyone out | on: `F.buyPerTick`, `F.controlShare` |
| Computer-run companies taking over players | undecided | off: `F.aiTakeovers`; the rule is in 16.4 |
| Player holding their own company's bonds | no | off: `F.ownBonds` |
| Tax on personal securities income | realised income joins the exit tax at reset, nothing during play | on, as part of all the cash the founder holds. `F.taxSecurities` now only decides whether the figure is shown |
| Bond priority at reset | after secured credit and tax (your decision; the reset file ranks bonds level with the tax loan) | order in one constant: `F.waterfall` |
| Rivals borrow to grow | yes | on, up to 10% of assets: `F.rivalBonds`, `F.rivalBondCap` |

## 15. Risks to existing balance

The risks are as they were seen before the work. Figures are from that time.

1. **Return medians** (`tests/engine.test.ts`: median five-year stand-alone return between 5% and 20%, each recipe between -12% and 60%). These bots hold no debt or little, and their companies mostly rate BBB by age or size, so interest and limits match today. Larger single plants (over $1M) can reach A or AA after 96 weeks and pay up to 1.1 points less on drawn credit; weak ones can fall to BB and pay 1.25 points more. Expect moves of a few tenths of a point.
2. **Manager against copy-paste** (at least 1.15x at year 10; measured 1.50 against 0.71). The manager borrows and should pass $1M of assets around year 6 (estimated from its net worth), so it gains slightly. Margin is wide.
3. **Rival growth.** Bonds let cash-starved rivals add capacity in year 1; dividends remove cash. Prices come from cost, not cash, so they should hold, but the timing of capacity can shift and `rivalReturns.ts` was calibrated without either. Run the playtest with `F.rivalBonds` and `F.rivalDividends` off and on. If the median moves more than one point, first turn `F.rivalBonds` to refinancing only; do not regenerate the calibration in this slice.
4. **Rival tests** that require zero overdraft and at most two refinancings over five years. The 8-week reserve guards them. If one fails, raise `F.rivalReserveWeeks` before anything else.
5. **Earlier tax payment by rivals** (hook 5) can delay a growth step by up to seven weeks once a year.
6. **Existing bug found while planning:** `resetCompany` ignores the player's freight lanes. The new company keeps the old lane and books its depreciation against zero fixed assets (reproduced: `ppe` 0, `accumDep` -$20,833 after one week). Section 9 fixes it, which raises reset proceeds for a player with lanes.
   Fixed in stage C (test C10c).
7. **Merge conflicts:** `creditLimit`, the interest line and `advanceTick` are one-line edits; take them last and rebase on the store-balance and land work. If land gets its own value, add it inside `siteWorth` and both rating and limits follow.

## 16. Takeovers and revised share rules

Section 17.3 replaces the payment terms of 16.3: only the founder of the bought company is paid cash.

The owner's rules after reviewing stage C: no 20% limit, at most 10% of a company bought per week, a founder may sell past half and then risks a takeover, whoever passes half must buy out the rest and gets everything the company owns, what cash cannot pay is borrowed at the market rate, buybacks are offers at a premium, and the restart grant is the original money less the founder's wealth, study included. Tuning is in `src/data/finance.ts`; the deal itself is `src/engine/takeover.ts`.

**Later rule from the owner: one player may own at most 5% of a computer-run company** (`F.aiOwnershipCap`), so that every player has a chance to buy in. Takeovers are therefore only between companies run by players. See 16.10.

### 16.1 Shapes

- Ledger: asset `goodwill`, liability `acquisitionLoan`. Both are in the statements and on the balance sheet.
- `Listing.bought?: { tick, by }`: shares each buyer bought this week. A new tick opens a new allowance.
- `GameState.takeoverLoan? { ticksLeft, rate }`, `goodwillWeekly?`, `merged?: MergedYear[]` (last-year profit, costs and interest that came with a bought company), `orphaned?` (products whose last computer-run maker was bought).
- `CapitalBook.takeovers?: TakeoverRecord[]`: price, who was paid, where the money came from, debts taken over, goodwill, rating before and after.
- `Founder.tuition?`: all tuition ever paid. Older saves work it out from the courses held.

### 16.2 Control

`founder * 2 > shares` keeps control. While that holds, nobody else can reach a majority. `sellFounderShares`, `goPublic` and `followOn` may go below it; their previews return `controlAtRisk: true` and a `warning` text.

A computer-run company cannot be taken over at all (16.10). In another player's company the buyer passes half when `personal * 2 > shares`. The investor pool is many savers, so it is never an acquirer itself.

A follow-on is sold to the pool only, at most `F.followOnShare` (25%) of the shares every 12 weeks. So no issue can create an outside majority, and watering down a holder at 49% takes repeated, discounted, public issues. `injectForShares` can lift a founder back over half at fair value: they pay for it in full.

### 16.3 The deal

`buyShares(s, key, n, { confirmTakeover })` refuses an order that crosses half unless the flag is set. `takeoverPreview(s, key, n)` runs the deal on a copy and returns the bill, the split of the money, the rating, the Complexity load, overhead and the work people still get done.

Price per share, for every other holder: `max(fair / shares * 1.01, average mid of the last 12 weeks)`. `fair` ignores trading pressure, so selling first cannot make the deal cheaper. A buyer rated D is refused.

Money: the company's cash, then `creditAvailable` (as built: as far as the player allows credit in the order), then a loan at base rate plus the spread of the buyer's rating, repaid over `F.acquisitionTicks` (240 weeks). A second loan is blended into the first. `repayTakeoverLoan` pays early. The loan counts as debt in the rating, the debt cap, the covenant and net worth.

The buyer's own shares go into their company at the same price (paid-in capital). A public buyer issues new shares to the founder for them at fair value.

| Step | Entry on the buyer's ledger |
|---|---|
| Credit line and loan drawn | Dr cash, Cr revolver, Cr acquisitionLoan |
| Purchase and merge | Dr ppe, Dr inventory, Dr goodwill, Dr cash (target's cash less the price paid); Cr each debt and tax balance taken over, Cr paidIn (own shares put in), Cr disposal (bargain gain, if any) |
| Each week | Dr interest, Dr acquisitionLoan, Cr cash; Dr depreciation, Cr goodwill (over 480 weeks) |

`worth = paid + contributed + debts taken over - target cash`. (Changed for companies players built: see 17.9.) Buildings and stock come in at their old book value, scaled down by one factor if `worth` is less; if it is more, the rest is goodwill. If `worth` is negative, the gain goes to `disposal`.

Buildings, land, plots, terminals, lanes, stock, brand, bonds and tax balances move over; bonds keep their terms with a new issuer. A computer-run block becomes one entry with a `count`. The player can sell part of it (`divest(s, id, count)`), but cannot upgrade or automate it. The bought company leaves `s.rivals` and the listings. If a product loses its last computer-run maker, `entryStep` lets a rival enter after the usual wait, sized for the whole realm.

Rating: the bought company's last-year profit counts for the buyer, multiplied by the share of work done at the buyer's new Complexity load, and fades out over 48 weeks. The rating changes at once.

Weekly order: `acquisitionWeek` runs in `close`, after the tax loan and before bonds.

### 16.4 A player's company being bought

`sellToBidder(s, key)` buys the company for a computer-run one. The founder is paid into personal cash, an open restart grant is taken back, and the ordinary reset follows: bonus only at the cap, exit tax as at any exit.

`F.aiTakeovers` is false, and `bidRefusal` refuses while it is. No trigger is built. **Proposed trigger, for the owner to decide:** once a quarter, a computer-run company in the same industry bids if the founder holds half or less, the share price is under the asset value per share, and the bidder would still be rated BBB after paying. The CFO would warn the founder a quarter ahead, which leaves time to buy back shares or put cash in.

### 16.5 Tender offers

`buybackQuote(s, n, premium)` and `buyback(s, n, premium)`. Offer price: market ask or the 12-week average, whichever is higher, plus the premium (0 to 50%).

| Premium | Part of their shares investors hand in |
|---|---|
| 0% | 5% |
| 10% | 35% |
| 20% | 60% |
| 30% | 80% |
| 50% | 100% |

Straight lines in between. Another founder's holding is handed in whole from 10%, and not at all below. The company buys no more than it asked for. One offer every 12 weeks. An offer that would leave some other holder with more than half is refused.

### 16.6 Restart grant

`grant = max(0, $700,000 - personal cash - securities at bid - all tuition ever paid)`, after a forced reset only (as built: after any reset). Examples: broke founder $700,000; $100,000 cash and $40,000 tuition $560,000; $900,000 cash nothing.

It is still paid into the company, still cannot be paid out as a dividend, and still goes back at the next exit. Without that a founder could take the grant, exit and keep it.

### 16.7 Tests (stage T)

- T1 The takeover starts exactly past half, only when confirmed, and matches the preview.
- T2 The loan covers what cash cannot, and an over-stretched buyer is marked down.
- T3 Selling first does not lower the price.
- T4 A player buys a full-size company, standing for another player's, and the realm runs five more years balanced, the same every time.
- T1b A computer-run company cannot be taken over, even from an old holding of half.
- T5 A product that lost its last maker gets a new one.
- T6 A founder who is bought out is paid and starts again by the ordinary reset (bidder driven by the test).
- T7, T8 Tender offers: more shares at a higher premium, never more than asked, cash conserved, no accidental majority.
- T9 The grant, three cases. T10 goodwill and loan run down on time.

C1 to C5 and C12 were our own tests of the old rules and were changed to the new ones.

### 16.8 Measured (seed 1)

Measured before the 5% limit, when computer-run companies could still be bought. The sizes still show what a takeover of a company this large would do.

- The smallest computer-run company, Vantage Property, is worth $55M to $59M. Passing half takes six weeks of purchases and $31M to $33M of the founder's own money. The attentive bot has a net worth of about $0.7M in year 5, so **an ordinary founder cannot buy any computer-run company**.
- If that founder were given the personal money: the company pays $29M to $31M, nearly all by loan at 7.00% (about $0.17M a week), total debt is $38M to $40M, and the rating goes from BBB to B.
- About 470 buildings then sit at 70 times the Complexity cap. Overhead reaches $0.9B to $1.8B a week and the company is wound up by week 12. Test T4 gives its founder very high management skills to get past this.

### 16.9 Deviations and open points

1. The founder's limit of 5% a quarter on selling their own shares is gone too, because selling is not to be limited. Price impact and the pool's cash remain.
2. The bargain gain uses `disposal`, not an account of its own.
3. Shares received for an injection do not count toward the 10% a week.
4. **For the owner:** over-cap overhead makes a takeover of any company this large fatal to an ordinary founder. Computer-run companies are no longer for sale, so this matters only once players can buy each other. Options are a gentler overhead curve, smaller companies for sale, or an integration period.
5. Not built: computer-run companies making tender offers, or building a stake week by week.

### 16.10 Computer-run companies: 5% for each player

- `F.aiOwnershipCap` = 0.05 of the shares outstanding. `buyShares` refuses an order that would pass it and says how many shares are left. The 10% a week limit applies as well.
- `ownershipRoom(s, listing)` is the room left. Share views and quotes carry it as `capRoom` (null for a player's company); `roomToBuy` already counts it.
- If the part rises above 5% without a purchase, because the company bought back shares, nothing is sold by force. The holder cannot buy more until they are under the limit again. The same goes for larger holdings in older saves.
- `takeoverRefusal(buyer, target)` refuses a computer-run target, and `takeOver` throws on one. The merge code stays for takeovers between players.
- Companies run by players are unchanged: 10% a week, no ownership limit, a takeover on passing half.
- `ai.player` marks a company of the realm that stands for another player's. Nothing in the game sets it yet; the takeover tests use it as the target. [As built: the mark is gone. Every company has a `kind`, `human` or `computer`, and the world can hold several players' companies.]
- Computer-run companies never buy shares or bonds of others. They steady the markets for goods, and holding securities does not serve that. Test C19 checks it over ten years.
- They can fail: the rules wind one up after `F.windUpWeeks` weeks in default (section 8). Measured over ten years on seeds 1, 2 and 3 with no player action, none of the 12 did, and none needed its owners to refinance it. So failure is possible but rare, which is why the limit is low.

## 17. Shares on demand, fractional shares, share-for-share takeovers, bond offers

Four rule sets the owner gave after section 16. This section wins wherever an earlier one differs. It is built in four stages, one commit each.

### 17.1 Computer-run companies issue shares on demand

**For sale** means what it means today: everything the investor pool holds (`held.pool`). Shares held by the founder's own account or by other players are not for sale.

```
order n   = fromPool + issued        fromPool = min(n, held.pool)
issued    <= issueRoom(c)
issueRoom = min( floor(F.aiIssuePerWeek * shares at the start of the week) - issued this week,
                 floor(cashUse(c) / price per share) )
cashUse   = max(0, 2 * blockedGrowth(c) - cash)                                  // buildings that are sold out and that cash is too thin to add to
          + max(0, revolver + overdraft - max(0, cash - reserveOf(c)))           // debt that spare cash does not already cover
```

- `F.aiIssuePerWeek` = 0.01. `blockedGrowth` is the test `rivalStep` and the bond rule already use: a block over 97% full whose next step costs half of cash or more. `rivalStep` spends at most half of cash on a step, hence twice the cost.
- `issueRoom` is 0 for a company run by a player, in default, with bond money overdue, or worth nothing.
- Price: the order runs along one line (`fillOrder`), pool shares first. New shares are never sold under fair value: trading pressure below zero counts as zero for them. So other holders lose percentage, not value.
- Entry on the company: Dr cash, Cr paidIn (financing). What the growth does not need goes straight to the credit line: Dr revolver, Cr cash. An overdraft is paid first.
- An order larger than `held.pool + issueRoom` is refused, and the refusal says how much is available. The price effect of the part bought is the existing one. No company is ever created because of share demand.
- The 5% limit is checked on the shares there are before the issue. A holder diluted under 5% can buy back up to it.
- `Listing.issued?: { tick, n }`, `Listing.held.others?` and `CapitalBook.others?`: shares held by other players' own accounts, and cash paid to them. Both stay absent: players in this realm each hold shares in their own portfolio (`personal.portfolio`), and `held.personal` is what all of them hold together.

**With a single player this rarely shows.** One player may hold 5% and investors hold the other 95%, so there is always enough for sale. It matters once many players hold shares. Measured with a stream of new players buying everything on offer for ten years (seed 1), the shares outstanding grow by: Meridian Energy 53%, Halcyon Energy 44%, Ironvale Foods 7%, Crestline Foods 2%, Bluewater 26%, Summit 28%, Arden Tech 128%, Kestrel Tech 56%, Lumen Property 74%, Vantage Property 76%, both retailers 0%. None of the 12 failed.

Tests: I1 pool first, then new shares, value per share kept. I2 no use for cash, no issue. I3 the weekly limit is shared by all buyers. I4 a diluted holder buys back to 5%. I5 round trips through an issue lose. I6 works beside an owner refinancing, dividends and the reserve. I7 ten years with a stream of buyers: no failure, no new company.

### 17.2 Fractional shares

The unit of every share count becomes the milli-share: `SHARE = 1000` units are one share. Prices shown or stored (`mid`, quotes, `takeoverPrice`) stay per whole share. `fair / shares` is a price per unit, so formulas that use only that ratio do not change. It holds for all companies, players' too: control and takeover tests compare exact integers, so nothing breaks there.

- Saves: save shape 5 (`upgradeCapital` in `migrate.ts`) multiplies every stored count by 1000 (listings, weekly records, portfolio, takeover records), once. `ensureCapital` never converts anything, and gives a save still being upgraded its book only after the last upgrade.
- Rounding of money paid to holders: everyone's part is rounded down; the odd cents go to the founder of a player's company, else to the investor pool.
- Rounding of trades: against whoever places the order, as before. A sale can round to 0 cents.
- Rounding of share counts (conversions, injections): down to a milli-share. The fraction is not issued, so its value stays with all holders of the company.
- Upper bound of a share count: 1e15 units (a safe integer is 9e15).
- `sharesForMoney(s, key, cents, side)`: the largest order that costs, or brings in, no more than that.

Tests: M1 a founder with $50 buys into a dear company. M2 thousands of odd dividends and trades conserve cash and shares. M3 an old save has the same holdings and prices. M4 the money order never costs more than was entered. M5 takeover starts one milli-share past half (as built: this is in test T1).

### 17.3 Takeovers convert shares

Only the founder of the bought company is paid cash, with a control premium (below): from the buyer company's cash, then its credit line, then the acquisition loan. Every other holder, the buyer's own person included, gets new shares of the buyer's company.

```
price   = max(fair / shares, 12-week average)        // of the bought company, for everybody
buyer's = the same rule on the buyer's company
new shares of a holder = floor(n * price / buyer's price)
```

**Control premium (owner's rule).** The founder of the bought company gets `F.controlPremium` = 15% over the takeover price, for their own shares only:

```
paid = round(price * founder's shares) * (1 + F.controlPremium)
```

It is part of the same bill: company cash, credit line, then the loan. It raises what was paid for the company, so it ends up in goodwill. In a bargain, where the assets are written down to what was paid, it makes the write-down smaller first. `TakeoverRecord.toFounder` includes it and `premium` names it; the preview shows it on its own line. Nobody else's conversion changes.

The 1% over fair value of section 16 is gone, so that the conversion is equal. Trading pressure still does not count.

| | Dr | Cr |
|---|---|---|
| Founder paid | (part of the purchase entry) | cash, revolver, acquisitionLoan |
| Purchase | ppe, inventory, goodwill, bondsHeld, the bought company's cash | each debt and tax taken over, paidIn at the value of the converted shares, disposal for a bargain |

- Cost basis carries over. Buyer's own holding: its cost becomes `personal.invested`, and no gain is realised. Another player's holding: the cost moves to the new position. The pool: `poolCost` moves over; no income.
- Buyer's company private: **it is listed at fair value by the conversion**, at about $10 a share, if anybody but the buyer has shares to convert. Chosen over paying them cash because the owner asked for conversion, and because half the bill in cash is what sank buyers in 16.8. It skips the conditions for going public (17.7). [Replaced by section 18: a takeover lists nobody, and a private buyer pays everyone cash.]
- Refused if the buyer's company is worth nothing (its shares have no price), or if the conversion would leave some other holder with more than half of it.
- A buyer who had more than half of their company still has: they hold more than half of the shares converted or paid.
- A bought stand-in's founder is paid into `CapitalBook.others`.
- Nothing about follow-ons is automatic. `repayTakeoverLoan` (already there) repays the loan early.

Tests: V1 the owner's example to the cent ($1.6M plus a premium of $240,000 is $1.84M of debt, 204,000 and 36,000 new shares, 1,240,000 of them; without the premium they are worth $10 each). V2 cost basis. V3 a private buyer is listed [now: pays everyone cash]. V4 follow-on before, follow-on and early repayment after. V5 refusals.

[As built: a company cannot take over, or be taken over, while it stands still because its player is away.]

### 17.4 Bond offers

`issueBond` posts `BondOffer { id, issuer, size, face, couponBp, termTicks, mode, posted }` in `CapitalBook.offers`; `face` is what is still unsold. `settleOffers(s, tick)` fills them inside `capitalStep`, after ratings and default checks and before the quarter's computer-run offers. A bond sold in week t earns interest from week t + 1. Offers go in the order they were posted.

For one offer:
1. Nothing is sold while the issuer is in default or has bond money overdue.
2. `room = min(face, debtRoom(issuer))`, in lots of $1,000.
3. The investor pool takes what `bondQuote` allows, if the coupon is at least today's floor. Players' offers share `pool.weekLeft`. Computer-run offers share half of the pool's cash and meet the pool only in their first week.
4. Standing orders of player companies take the rest, lowest `minCouponBp` first. Equal ones split evenly in lots; odd lots go one each in realm order.
5. An all-or-nothing offer is filled whole or not at all. Another sells at least $50,000 at a time, or all that is left of it.
6. What is left stays on offer until `withdrawOffer`. Computer-run companies withdraw at the end of the quarter.

Everyone gets the stated coupon and pays par. The issue fee goes to the pool, which arranges the sale.

`GameState.bondOrder?: { minCouponBp, worstGrade, minFace, maxFace, maxTerm, limit, perIssuer, spent }`. `limit` is all the order may spend, `spent` what it has; setting the order anew starts again from 0. `perIssuer` limits the face held of one company. It pays from cash only. Computer-run companies cannot have one. There are none for shares.

### 17.5 Bonds a company holds

- `Bond.held.companies?: Record<key, face>`, `GameState.bondsOwned?: Record<bond id, { face, cost }>`.
- Asset account `bondsHeld` (at cost). Result account `bondIncome`: coupons, less losses, plus gains. It is outside EBIT, inside pre-tax profit and tax.

| Event | Entry on the holder |
|---|---|
| Purchase | Dr bondsHeld, Cr cash (investing) |
| Coupon | Dr cash, Cr bondIncome (operating) |
| Repaid or called | Dr cash, Cr bondsHeld, difference to bondIncome (investing) |
| Default, wind-up | Dr cash for what is recovered, Dr bondIncome, Cr bondsHeld |
| Sold to the pool | as repaid, at the bid of section 4.4 |

- Payments are split by face, everyone rounded down, odd cents to the pool. They wait in `book.dues` and are booked at the start of `capitalStep`, so the order in which companies close does not matter.
- `Bond.grade` and `Bond.mark` hold the issuer's rating and the fair price of the week, so any company can value what it holds.
- Company value counts them at `mark`.
- **Rating, debt cap and credit line:** `counted = max(0, sum(face * F.heldBondShare[grade]) - everything owed that carries interest)`. Bonds bought with borrowed money therefore count for nothing. The credit line lends on half of the same figure (`F.heldBondLtv`).
- Wind-up and reset sell the holdings to the pool at the bid without price effect. If the pool is short of cash, savers put in the difference (`contributed`).

### 17.6 No lending in circles

An order never buys its own company's bonds, nor those of an issuer that holds, directly or through any chain of companies, bonds of the buyer. It is checked when an offer is filled. A takeover can close a circle: bonds between the two companies are cancelled, and holdings that would lead back to the merged company go to the pool.

Tests: O1 posted now, settled next tick. O2 pool first, then orders, best for the issuer first, even split. O3 filters and limits. O4 all or nothing, unsold parts, withdrawal. O5 coupon, tax, repayment, call. O6 default loss. O7 sale to the pool. O8 two companies and a chain of three cannot lend in circles, and borrowing to lend lifts neither rating nor limit. O9 merger, reset. O10 240 weeks with all of it, books checked after every action and tick.

### 17.7 Deviations and choices

**Built differently, or chosen here**

- 17.1: "for sale" is the investor pool's whole holding. With one player, capped at 5%, the pool always has enough, so no new shares are issued. With many players they can be.
- 17.3: a private buyer goes public by the deal without meeting the conditions of section 5 (course, two years of books, profit). It is a way round them, but only for somebody who can buy a whole company. [Replaced by section 18.]
- 17.3: `repayTakeoverLoan` already repaid the loan early, so there is no `repayAcquisitionLoan`.
- 17.3: with no founder's shares to pay for, a takeover costs no cash and adds no debt of its own.
- 17.4: the "principal" filter looks at the size of the whole offer, not at the part a company takes. The spending limit counts from when the order was last set and does not free up when a bond is repaid.
- 17.4: a company may have five offers open. Offers that nobody bought are reported once, in their first week.
- 17.4: the investors' fee is taken on the whole sale, also on the part companies buy at par.
- 17.4: computer-run companies post their offers at the end of a quarter and sell them a week later. A company marked as another player's no longer issues bonds by itself.
- 17.5: coupons are booked when they are paid, not week by week. A coupon paid in the week the tax year closes counts in the next year.
- 17.5: all interest-bearing debt is set against the bonds held, the credit line too. `creditAvailable` allows for it, so drawing all that is offered stays within the limit. This is stricter than 17.5 first said for the credit line.
- Shares and cash of other players' own accounts are kept as one sum (`held.others`, `CapitalBook.others`) until the realm has accounts for them. [As built: it has them. Each founder has a portfolio of their own, and `held.personal` is what they hold together. `held.others` is left for holders outside the realm.]

**Old tests that changed because a rule did**

- Share counts are written in thousandths: C1, C2, C4, C4b, C7 to C10b, C19, T1, T3, T6, T7, T9.
- Takeover terms: T1 (no cash when there is no other founder), T2 (its target now has a founder with 45%; the buyer keeps some credit, and the dividend ban is tested one grade lower), T3 (no 1% on top), T5 (buildings are sold after each deal, because a company worth nothing cannot give shares), T6 (investors get shares, the bidder starts with less cash).
- Bonds: tests of what follows a sale use a helper that offers and settles at once. B2 no longer expects a refusal for an offer larger than the demand, only the note. B11 runs one week longer, because a bond offered in week 12 now falls due in week 253. T5 clears offers along with the companies it removes by hand.

### 17.8 Does a takeover pay? (`node scripts/takeover-study.ts`, about 8 minutes)

Two companies grown for four years by the manager bot (food makers, equity about $0.8M each), seeds 1 and 2. The target's founder holds 40%, investors 60%. The buyer's founder (a) takes the target over, (b) puts the same money and debt into new buildings of the same kinds, or (c) does nothing. Nobody expands afterwards. Figures are the founder's net worth after ten years against (c), and the yearly after-tax profit before interest on the money put in, averages of both seeds at a 15% premium.

| Target's price | Room: (a) | Room: (b) | Return (a) / (b) | At the cap: (a) | At the cap, then sells down to it |
|---|---|---|---|---|---|
| its own market value (94% and 100% of equity) | +$840k | +$479k | 11.0% / 5.2% | -$2,236k | -$289k |
| 80% of equity | +$959k | +$319k | 14.9% / 4.3% | -$2,127k | -$180k |
| 100% | +$833k | +$479k | 10.9% / 5.2% | -$2,243k | -$292k |
| 120% | +$679k | +$613k | 7.9% / 5.5% | -$2,417k | -$420k |

- **With room under the Complexity cap it pays**, better than building in the average of every case. Four-year-old buildings earn as much as new ones but come at their written-down value, and they earn from the first week.
- **At the cap it does not.** Both buyers fail (loads 187% and 206%), and so do those who build instead. Selling down to the cap at once keeps them alive but still loses against doing nothing. Only switching off the overhead turns it around.
- The premium is small: at a price of 100%, 0%, 15% and 25% give +$872k, +$833k and +$807k, and returns of 11.9%, 10.9% and 10.2%.
- What each part costs a buyer with room by year ten: share dilution $223k (the buyer's own shares are issued at 93% to 94% of its equity), buying the stake on the market $40k, overhead $39k, premium $39k, goodwill write-off $36k, a target of seed 1 earning 9% and not 10% $36k, interest $11k. The higher-of-both price rule adds $38k to the price of one target, whose 12-week average is above today's value.

Limits: two seeds, one kind of company; the founder's spare cash earns nothing in (c); the target is absent from the realm in (b) and (c).

The numbers were measured before 17.9. The study's target rents its land and had its machines set so that their wear counted once, so the changes there should move them little; it was not run again.

**Run again on 2027-01-01, with the entry tax at a merger and the heavier load for further building types and steps.** The finding holds: a buyer with room under the Complexity cap does better by taking over than by building, with the tax or without, and a buyer at the cap fails either way. The figures are kept outside the repository.

### 17.9 Merging a company that a player really built

Until now the merge had only met stand-ins, whose buildings are blocks on rented land. Two things went wrong with a real company: `convert` gave every building a new lease in place of its own land, and the ledger's `land` was never carried over; and it multiplied the machines' quality by `condition`, which for machines on record one by one is that same quality again, and folded their costs into one new group. This section replaces what 16.3 says about book values.

Everything moves once:

| What | Rule |
|---|---|
| Buildings a player put up | Unchanged (level, automation, upgrades, crew, crops, soil, deposit, searches, own limits) under a new id. Site results start from zero, as the buyer's |
| Machines, buildings, ports and airfields, lanes | Cost and write-off so far both carry over, so next week's wear and depreciation are what they would have been. Blocks of a stand-in still start anew at net value |
| Land, plots, finds, survey fees | At cost (`land`, `surveys`), under new plot and survey ids. Two rounds of surveys become one, reviewed when both are back |
| Bargain | If less is paid than the assets stand at, all of them, land and survey fees too, are written down by one factor. Quality of machines is never touched |
| Settings (prices, stock, par, buying limits, sales log) | The buyer's win for every kind of building it already runs, and wherever it has set something. For the rest the bought company's carry on |
| Stock by city, work in progress, brand, custom by city, lane fees | Added together |
| Debts, tax balances, bonds issued and held | As before. Losses of the running tax year are not carried over |
| Bond offers, the standing bond order, prices asked for plots | Withdrawn: the new owner did not agree to them |
| Records | Closed bonds, and `from` on plots the bought company once sold, name the buyer. Only `CapitalBook.takeovers` keeps the old one |

A computer-run buyer (`F.aiTakeovers`, off) still sells the land to the cities and ends surveys. It now also sells the bonds the company held to investors, because computer-run companies may hold none.

The founder of a bought company who is a person of their own (no `ai`) is paid into their own cash. A stand-in's founder is still paid into `CapitalBook.others`. The shape of saves did not change with this. (It has since, for other changes.)

**Was open before two real players could share a realm, and is done now:** every company without `ai` had the key `you`, so two of them could not stand in one capital book; `recountLand` and `publishLand` counted only the host's own land; and there was one portfolio of shares per realm. [As built: every company has its own id, the land of all players counts, and each founder has a portfolio. `tests/manyHumans.test.ts` checks it.]

Tests (`tests/capital.test.ts`, stage P): P1 the company used has all of it, after 132 weeks of ordinary play. P2 land. P3 machines, wear and next week's write-down against the same company left alone. P4 the two balance sheets added up, for a dear and a cheap deal, and 30 weeks after. P5 everything else, no trace of the old name, and a round trip through the database rows. P6 the founder's side: premium, grant, exit and entry tax.

## 18. A private company that takes over a public one

Drenin's rule (2027-01-01): "private companies can't take over public companies without either A, becoming public themselves (assuming they meet the requirements) or B buying out all of the other shareholders." It replaces the silent listing of 17.3.

### 18.1 The two ways

| | A: the buyer's company is public | B: the buyer's company is private |
|---|---|---|
| How it gets there | `goPublic` beforehand, with every condition. A takeover never lists anyone | Nothing to do |
| The bought company's founder | Cash, price x (1 + `F.controlPremium`) | The same |
| Investors, other players, the government, other holders | New shares of the buyer at the plain price | Cash, at the founder's price |
| The buyer's own shares in the target | New shares of the buyer | Put in as they are: equity, no cash |
| Afterwards | Public, with new shareholders | Private, with no outside shareholder |

Cash comes from the company, then its credit line, then the acquisition loan, as in 17.3. The premium goes into goodwill. What the pool gets is its income; what another player or founder gets is cash, with the gain recorded like that of a sale. If only the founder and the buyer hold shares, B is simply the founder's buyout.

### 18.2 What B may cost

There was no limit on the acquisition loan. For a private buyer there is one now:

```
can pay = cash + max(unused credit line, debtRoom)
debtRoom = debtCap of the rating * creditAssets - credit line - bonds - acquisition loan - absence loan
```

`debtRoom` is the room that the funding screen shows. Only the buyer's own books count: what the target owns or owes does not, so a refusal tells nothing about the target. The limit also applies when only the founder is left to pay. A public buyer has none, as before.

### 18.3 The order that passes half

If B can be paid, the order triggers the takeover, after confirmation. If not, it is cut to the largest holding that is not above `F.controlShare`; at half already, it is refused. The message names both ways out: the first listing condition not yet met (the text of `ipoGates`), or that all are met and the founder can go public now; and how much more the company would have to be able to borrow. A larger order leaves fewer shares to buy out, so it can pass where a smaller one is cut.

### 18.4 Other ways past half

| Way | What happens |
|---|---|
| The target buys back shares | Refused if any holder, private or public, would end above half without buying |
| Follow-on, money put in by the founder | New shares go to the pool or to the company's own founder, so an outside holder's part only falls. There is no rights issue |
| Shares converted by another takeover | Cannot lift anyone past half: the buyer brings more than half of the target, so no other holder can have more than half of both. The refusal stays in `takeoverRefusal` as a guard |
| Successor after a wind-up | Starts with investors only; old holders are paid out |
| Two buyers in one week | Orders run one after the other. The first past half takes the company; the second finds it gone and is refused |

### 18.5 Saved games

No new field, so no new save number. `TakeoverRecord.toOthers` was there already, and `listed` is now always false. A company that an old takeover listed stays public; test V3b checks that it loads, balances and trades.

### 18.6 Measured (`node scripts/buyout-study.ts`, about 3 minutes)

Food makers grown by the manager bot; target four years old, worth $752k to $801k; seeds 1 to 3. The buyer's founder already holds half. This table has buyers of the same age (1.06 to 1.16 times the target's worth), averages of the three seeds.

| Held by outsiders | A: cost / new debt | B, 15% to everyone | B, 15% to the founder only |
|---|---|---|---|
| 10% | $360k / $248k | $450k / $338k | $438k / $326k |
| 30% | $180k / $68k | $450k / $338k | $415k / $303k |
| 49% | $9k / $0 | $450k / $338k | $393k / $280k |

- B costs the same whoever holds the other half: 57.5% of the target's price. A is cheap when outsiders hold much, because they are paid in shares.
- All 54 deals by way B could be paid, by buyers from 0.70 to 2.6 times the target's worth. The rating afterwards was A in all but one size: the smallest buyer (0.70) ended at BBB. Under A it was always A.
- Scaled down with the same mix of cash, buildings and debt, a buyer could still pay from 0.60 to 0.82 times the target's worth on (median 0.70).
- **Paying the premium to everyone does not make buyouts unworkable.** It adds at most about 7% of the target's price. Having to pay the outsiders in cash at all is what costs.

Limits: this is whether the deal can be paid on the day, not whether it pays over the years (17.8). The buyers had little debt; one that has used its credit can pay much less. The first half of the target is bought with the founder's own money and is not in the figures.

### 18.7 Tests

`tests/takeoverPaths.test.ts`; V3 and V3b in `tests/capital.test.ts`. Older tests whose private buyer was listed by the deal now list the buyer first or expect cash: `capital` (T1, T2, O9, V3, stage P), `screens`, `quickstart`, `usedMachines`, `freeze`, `manyHumans`, `liveWindows`.

### 18.8 The entry tax

What the founder paid for their shares of the target, the crossing order included, counts as personal money put into their company at the merge and pays the entry tax (`entryTax`, `takeEntryTax` in `src/engine/founderTax.ts`). This is the same for A and B, and there is no other tax on the deal. Two purses therefore have to cover a takeover:

| Purse | Pays | What happens when it is short |
|---|---|---|
| The buyer's founder, own cash | The crossing order and the entry tax | The order stops at half, for A and for B (`ownShort`) |
| The buyer's company | The bill of 18.1 | B: the order stops at half (`short`). A: no limit, as before |

- The company never pays the founder's tax, and room on its credit line does not count for it. That is the corporate veil.
- An order the founder could not pay even without the tax is refused, as any other.
- `ShareTradeQuote.stopped` is a `ControlStop`: the gap of 18.2 with `entryTax` and `ownShort`. Its message names every gap. The previews list the tax on its own line and everything together in `total` (order, tax and bill).
- A larger order leaves less for the company to pay but costs the founder more. So the orders that pass half lie between a smallest and a largest one, and the preview's `most` is that largest one.

### 18.9 What others see of a private company

Drenin (2027-01-01): "hiding your books and assets are the best feature of being private".

- The share list has public companies only. `shareView`, `shareQuote` and `sharesForMoney` now give nothing for a private company that is not the asker's own.
- Of its bonds others see the issuer, the letter grade, coupon, yield, price, time left and the amount on offer. Bonds that wait for buyers are not listed for others until some are sold.
- A takeover by a private company tells the other holders its name and the price they got. The record of the deal, with its cash, loan and ratings, is sent to nobody.
- The bond window of a private company says what an offer shows to others (`BondIssuePreview.shows`).

`tests/privateBooks.test.ts` changes a private company's cash and debt and checks that everything the other players are sent, and the answers to what they can ask, stay the same to the byte.

## 19. A warning before a takeover that can sink the buyer

Drenin (2027-01-02): "there should be a warning, but if it is hardcoded at that point with no doubt or a change in any market couldn't not sink the company, then it shouldn't be allowed. [...] if there is a chance the company could maneuver out of that debt then it should be allowed to do it with a warning".

### 19.1 The warning

`takeoverPreview` has a `warning` (`src/engine/takeoverWarning.ts`), null when there is nothing to say. It is raised for any of these, with limits in `F.takeoverWarning`:

| Reason | When |
|---|---|
| `payments` | Interest and loan payments are more than what both companies earned, and cash and unused credit run out before the takeover loan would be repaid |
| `bonds` | The weekly result is enough, but bonds fall due soon that cash, unused credit and profit do not cover |
| `rating` | The rating afterwards shuts the company out of selling bonds and new shares, or, for a public company, new shares |
| `load` | The Complexity load afterwards is above the cap |
| `default` | The target is in default: its missed payments come with it |

Profit is the last year of both, as the rating counts it (`yearEbit` after the merge), with write-offs added back because they take no cash. Loan payments are those of the first week. The cash is counted ahead at a steady rate; tax bills are left out. The text says that it assumes nothing changes.

### 19.2 What the live app may say

The exact figures after a deal give away the target's running books, which the server tells nobody. `publishedWarning` therefore uses the buyer's own books and, of the target, only its last published close, its rating and its bonds on the board. Debt, payments, profit and rating are then estimates, and the load is not told: that reason appears only when the buyer is above the cap already.

### 19.3 Why nothing is refused

A block needs a deal after which the company fails whatever its founder does. There is none:

- A company is wound up only for bond money it did not pay or an overdraft that stays too large (`defaultCheck`). A low rating, a high load, or owing more than it owns ends nothing. The takeover loan is never called in early.
- The fastest case is a target whose missed bond payment comes with it. The buyer is in default after one tick and is wound up only after the whole notice, and its founder can act before every one of those ticks.
- In that time there is no most that it can raise. Another player may pay any price for a plot of its land. Its founder can sell securities and put money in, also in default. It can sell buildings and stock and cut costs, and its markets may turn.

The size of a rescue has no limit, so no debt is certain to be too large. `tests/takeoverWarning.test.ts` plays the fastest case both ways.

### 19.4 Ways past half

Only `buyShares` can set off a takeover. It trades at once; there is no standing or queued order for shares, and the queue does not accept it. An order split over several purchases meets the warning at the one that passes half, as each has its own preview. Without `confirmTakeover` that one is refused, and the message sends the player to the figures. The switched-off computer bids (`sellToBidder`) have no player to warn.

