# Households in classes, and government buying: implementation plan

## Status

This is the plan for household classes, for households that live off company profits, for a government that buys goods, and for five goods made for it. Both pieces and the five goods have been built, much as written here. The measured tables are results from the time of the work. Prices have been calibrated again since, so today's figures will differ. They were not measured again for this document.

| Part | State today | Where |
|---|---|---|
| Piece A: classes as a list | BUILT. | `src/data/households.ts`, `src/engine/economy.ts`; `tests/households.test.ts` |
| Piece A: company owners, one purse a city | BUILT. Companies that stand still while their player is away are left out when the money is shared over the cities. | `src/engine/owners.ts`; `tests/households.test.ts` |
| Piece B: government buying | BUILT. | `governmentBuys` in `src/engine/tick.ts`, `src/data/government.ts`; `tests/households.test.ts` |
| Section 5: City Buses, Aircraft, Rail Cars & Locomotives, Satellites, Medical Equipment | BUILT. | `src/data/recipes.ts`; `tests/government-products.test.ts` |
| Calibrating returns with this demand in | BUILT (done). All five goods have a line of their own. | `src/data/rivalReturns.ts` |
| Other buyers for the five goods | NOT BUILT. | |
| Owners from the first week of a new world | NOT BUILT. | |

Scope: household classes that are no longer tied to job tiers, a fourth class that lives off company profits (piece A), and a government that buys goods with money households save (piece B). Engine first, then the smallest change to the screens.
Households stay groups per city. No household has stored wealth of its own.
All money is integer cents. Tuning lives in `K` (`src/data/constants.ts`), `F` (`src/data/finance.ts`), `src/data/households.ts` and `src/data/government.ts`.

## 0. Facts the design rests on

Measured headless before the change (seed 1, three cities, no player).

| Fact | Value |
|---|---|
| Household income, saving, a week | about $228M, about $38M |
| Part of the saving that pays into the investor pool | 10% (`F.poolSavingsShare`); the other 90% leaves the game |
| Wealth of the employed (income over the local cost of survival) | general 3.4 to 3.9, skilled 5.8 to 6.5, degreed 8.9 to 11.6 |
| Who owns computer-run companies | the investor pool, all of it. `held.founder` is always 0 for them and `assertCapitalConserved` refuses anything else |
| Where their dividends go | into the pool's cash. Each quarter the pool gives back what it holds above 12 weeks of saving (`pool.distributed`), and that money leaves the game |
| Size of that | nothing until about week 180, then $15M to $31M a week |
| Rights issues and successors of failed companies | paid by a capital call that is counted in `pool.contributed` and comes from nowhere; none happened in 240 weeks |
| Storable business goods nobody in the realm makes | trucks, heavy gear, factory machinery, servers, workstations, cement, framing, HVAC |

[As built: the table is the state before the change. What the pool gives back now goes to the owners, and refinancing draws on their purses first.]

So the first idea, to pay owners the founder's part of rival dividends, would pay them nothing. The real money is what the pool gives back, and that is what this plan uses.

## 1. Piece A: classes

`HOUSEHOLD_CLASSES` in `src/data/households.ts` lists the classes. Each has an id, a name, a source (`wage` of a job tier, `benefit`, or `profits`) and optionally `people` (its share of the heads on that source) and `payMult` (its pay against the average of that source). `refreshEconomy` loops over the list. Job tiers, hiring and wages are untouched.

Any list has to give out each source exactly once: for every source the `people` shares add up to 1, and so do `people` times `payMult`. `setHouseholdClasses` checks this, so a fifth class can neither create money nor lose any. It is a new line in the list and no other change. The default list has the three wage classes, the jobless and the owners.

### Owners
- **Money in.** What the pool gives back each quarter, times `F.poolToOwners` (1). It goes to the cities by the book value of the buildings of the companies the pool holds, times the part of each company it holds. The founder's own dividends stay with the founder.
- **Purse.** One per city in `s.owners`: a buffer for the group. Each week 1/`K.ownerPayoutWeeks` of it is paid out.
- **Payout weeks: 48.** With 12, income falls by 65% between two quarterly payments; with 48 it falls by 22%.
- **Heads.** Target = weekly income / (`K.ownerTargetWealth` x cost of survival). The count moves by at most `K.ownerMaxWeeklyChange` (1%) of itself, or `K.ownerMinStepShare` of the city's people where that is more, so it can start from nothing. Owners are not in `city.people` and take no jobs.
- **First owners.** The first few households would share millions, so they are paid at most `K.ownerMaxWealth` (36) times the cost of survival. The rest waits in the purse while the count grows.
- **No opening money.** A new realm starts without owners. They appear when the pool first gives money back, about week 190, and take three to four years to reach their number, so demand never jumps.
- **Capital calls.** When a computer-run company's owners refinance it, or fund a successor, the purses of its cities pay first. What they cannot cover is new money, as before.
- **Books.** For every city: received = paid + drawn + purse. Checked every week in `assertCapitalConserved`.
- **Saves.** `ensureHouseholds(s)` adds everything that is missing.

## 2. Piece B: government buying

- **Budget.** Each week and city: `K.govBuyShare` of the household saving that leaves the game. What is not spent lapses. Nothing is created.
- **Basket.** `GOVERNMENT_BASKET` in `src/data/government.ts`: storable goods that households do not buy.
- **Order.** After companies and stores have bought and households have shopped, before the outside book buys. Sellers keep back what their company customers usually take.
- **Who sells.** Every company with the good on sale. Offers are ranked by delivered price for the quality. Within the tie band players are served first, sharing when there are several, then the others share.
- **Ceiling.** At standard quality, the lowest of `K.govCeilingOverGoing` x the going price, `K.govCeilingOverRef` x the catalog price, `K.importMarkup` x the going price (all the outside book pays) and `K.importMarkup` x the catalog price (the import desk). For a good sold against imports, the going price in the first test includes the maker's premium, or no maker would ever qualify.
- **Freight.** The government pays it on top, to the carriers.
- **Market price.** Government sales are left out of the average that moves it, and out of the pressure on goods nobody else makes.

- **Resale.** Only a company that makes the good can sell it to the government, so buying at the going price and selling at the ceiling is not a trade.
- **Saves.** `ensureHouseholds(s)` adds the counters too.

## 3. Measured

Ten years without a player, before and after both pieces, seeds 1, 2 and 3. Prices and capacity are averages of the last year.

| | Change |
|---|---|
| Owner households after ten years | 2.7% of the people (seed 1), at 17 to 18 times the cost of survival |
| Household income, saving | +12% to +16%, +33% to +45% |
| Jobs with computer-run companies | +11% to +14% |
| Price of consumer goods | -0.8% to +3.9%, most by 0% to 2% |
| Capacity for luxury fashion, jewelry, streaming | +19% to +24%, +24% to +37%, +22% to +27% |
| Government share of capacity for steel and motors | 7% after ten years; 5% to 6% at year five, fuel 5% |
| Government budget spent | about half: the goods nobody in the realm makes take the rest of the weights, and that part lapses (section 5 has it with buses) |
| A tick | 17.8 ms before, 18.4 ms after |

Return of one building run alone (method of `scripts/gen-returns.ts`), before and after: fuel 9.9% and 10.0%, steel 10.3% and 10.0%, motors 11.3% and 10.0%, office consumables 9.3% and 9.2%, trucks 9.1% and 10.1%, heavy gear 10.3% and 10.4%, servers 8.0% and 8.1%, workstations 9.3% and 9.6%, cement 8.2% and 8.3%, framing 9.1% and 9.2%, building systems 10.7% and 10.7%, luxury fashion 10.1% and 10.0%, jewelry 11.1% and 11.0%, electric vehicles 10.8% and 10.3%, streaming 11.9% and 12.1%, telecom 10.5% and 7.3%, restaurants 8.5% and 8.7%, smartphones 10.8% and 10.7%, department store 11.7% and 10.5%.
Telecom is not a trend: with owners off and the government's share anywhere from 0 to 10% its result jumps between 7.4% and 13.3% without order. Its sales over the run are about 30 times its building's cost, so the smallest change in prices moves its return by points.

## 4. Open

- Returns were not calibrated again. `npm run gen:returns` should run once more with this demand in. [As built: done. `src/data/rivalReturns.ts` has lines for the five new goods too.]
- Owners appear only when the pool first pays out, about week 190. A world that should have them from the start needs opening money in the purses, which would be new money.
- Capital calls take all that is in the purses of a company's cities if they need it. None has happened in a measured run, so this is tested but not seen in play.
- Office consumables have so little to spare that the government gets almost none.
- Freight Capacity (M28), Fleet Maintenance (M29), Building Contractors (R10), Cloud Compute (T11) and building shells (R7 to R9) are left out: they cannot be stored and are matched to buyers inside the week they are made.
- The founder's own dividends never become owner income.

## 5. New government products

Five goods made mainly for the government, all storable, all made by skilled labor in a factory (Industrial district), all from inputs already in the catalog. Inputs are per unit, before the solver's scale (0.99 to 1.07).

| | M30 City Buses | M31 Aircraft | M32 Rail Cars & Locomotives | T15 Satellites | T16 Medical Equipment |
|---|---|---|---|---|---|
| Closest existing good | trucks (M25) | heavy gear (M27) | heavy gear (M27) | servers (T10) | servers (T10) |
| Inputs | M16 7, M15 5, T6 9, M7 5, T4 3, M11 3, E3 25 | M5 110, M6 75, M15 40, T4 50, T5 20, M7 15, E3 150 | M4 105, M15 22, M5 30, M11 12, E3 90 | T4 34, T6 30, T2 40, M5 110, T14 0.4, E3 100 | T4 8, T5 6, M6 8, M15 3, M8 8, E3 25 |
| Reference price | $95,000 | $480,000 | $180,000 | $360,000 | $62,000 |
| Level 1 build cost | $700,000 | $1,850,000 | $1,650,000 | $1,700,000 | $950,000 |
| Level 1 output a week | 0.40 | 0.21 | 0.38 | 0.26 | 0.83 |
| Work hours a unit, crew | 348, 3.5 | 1,744, 9.1 | 720, 6.9 | 1,314, 8.4 | 227, 4.7 |
| Freight weight per 100 | 90 | 300 | 250 | 25 | 12 |
| Study weeks | 40 | 46 | 42 | 48 | 34 |
| Share of the basket (weights sum to 1.05) | 0.10 | 0.04 | 0.03 | 0.02 | 0.03 |
| Made by computer-run companies from the start | yes | no | no | no | no |
| Bought today by | government, outside book | government, outside book | government, outside book | government, outside book | government, outside book |

- **Basket.** Buses take 0.10 of the 0.13 trucks had as a stand-in. The other four take their weight from heavy gear, servers, workstations, cement, framing and building systems. Fuel, supplies, steel and motors keep theirs, and the weights still sum to 1.05, so what the government spends on those does not change.
- **Makers.** `GOVERNMENT_SUPPLIED` lists the goods computer-run companies make for the government when a realm opens. Only buses are on it: three plants in the whole realm, sized by the bus money. The government's money for each of the other four fills less than one plant. A rival there would take the custom a first player is meant to find, and satellites need Tech Blueprints that nobody in the realm makes. Adding a good is one id in that list.
- **They do not export.** With the ordinary rules a maker of a good nobody in the realm uses sells the rest of its output to the outside book. Tried, that grew three bus plants to 93 in five years and the makers of chassis from 59 to 113. So their makers sell to the government alone, and open another plant only when all plants would still be nine tenths full.
- **Price of a supplied good.** It follows the computer-run makers alone, and the outside book pays a player that price and no more. Without this a player who sold abroad and asked 2% over the going price was the whole of the price, walked it up every week, and earned several times the plant's cost a year.
- **No saved field.** Products are looked up by id with a fallback, so saves keep their shape number. (The number has gone up since, for other changes.)

Measured, seeds 1 to 3, five years without a player:

| | Before | After |
|---|---|---|
| Part of the government's budget spent, first year | 15% to 20% | 25% to 27% |
| Same, years two to five | 47% | 56% |
| Spent on buses a year | | $7M to $10M |
| Bus plants | | 3 to 5 |
| A tick (200 weeks, seed 1) | 19.0 ms | 19.0 ms |

Return of one building run alone (method of `scripts/gen-returns.ts`, seed 1; in brackets the mean of seeds 1 to 4): buses 13.5% (13.7%), aircraft 10.2% (9.4%), rail 11.8% (12.7%), satellites 13.6% (13.5%), medical 13.2% (12.6%). Before and after for others: trucks 9.4% and 10.1%, chassis 9.8% and 9.9%, motors 11.0% and 10.7%, batteries 9.9% and 10.0%, chips 10.6% and 10.8%, wire 10.0% and 10.1%, steel 10.0% and 9.9%. Buses vary most by seed: 10.7% to 17.8%.

### Open
- The five had no line in `rivalReturns.ts` at first, and returned a little more than the 10% target. [As built: each has its own line now.]
- Other buyers later: a transit operator for buses, air-freight carriers and an airline for aircraft, rail carriers, mines and farms for rail stock, telecom, cloud and streaming for satellites, private clinics for medical equipment. None is wired: carriers buy lanes and depots with money, not vehicles, and new inputs would move the cost of calibrated products.
- Two years after a player first sells one of the four open goods a computer-run company enters it, and grows on sales to the outside book, as it already did for trucks and heavy gear.
- Saves from before have no bus makers. One enters two years after a player first sells buses.
- The 44% of the budget that still lapses is for the goods nobody makes.

### Bringing the four player-first goods to 10% (2026-12-31)

[As built: the calibration this section asks for has been run. The adjustments in use are in `src/data/rivalReturns.ts`, not the ones tried below.]

M31, M32, T15 and T16 measure 9.6%, 12.6%, 13.5% and 12.6% (mean of seeds 1 to 4, years 3 to 8). Raising the building cost does
not move them: the recipe solver rescales the inputs to cancel it, and the computer-run company that enters about two years
after a player's first sale prices from that same cost. Cutting returns through heavier inputs works but bends the recipes
(motors came to about 41% of a satellite), so it was tried and dropped. The lever is the usual one: once a computer-run company
has entered, it prices with `RIVAL_RETURN_ADJ[id]`, so `npm run gen:returns` moves these goods like any other. Tried in memory
only: -0.025 took M32 to 10.5%, -0.03 took T15 to 10.8% and T16 to 9.8%.
