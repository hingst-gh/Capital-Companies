# Households in classes, and government buying: implementation plan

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
- **Who sells.** Every company with the good on sale. Offers are ranked by delivered price for the quality. Within the tie band the player is served first, then the others share.
- **Ceiling.** At standard quality, the lowest of `K.govCeilingOverGoing` x the going price, `K.govCeilingOverRef` x the catalog price, `K.importMarkup` x the going price (all the outside book pays) and `K.importMarkup` x the catalog price (the import desk). For a good sold against imports, the going price in the first test includes the maker's premium, or no maker would ever qualify.
- **Freight.** The government pays it on top, to the carriers.
- **Market price.** Government sales are left out of the average that moves it, and out of the pressure on goods nobody else makes.

## 3. Proposed, not built

New goods for government orders, all from inputs already in the catalog:

| Product | Made from | Who else buys it |
|---|---|---|
| City Buses | Auto Chassis & Frames (M16), Electric Motors (M15), Battery Cells (T6), Tires (M7), Microchips (T4), Industrial Glass (M11), Grid Power (E3) | a future transit operator selling rides to households |
| Aircraft | Aluminum & Copper Wire (M5), Polymers (M6), Electric Motors (M15), Microchips (T4), Display Panels (T5), Rubber & Tires (M7), Grid Power (E3) | freight carriers with air lanes, a future airline |
| Satellites | Microchips (T4), Battery Cells (T6), Lithium & Rare Earths (T2), Aluminum & Copper Wire (M5), Tech Blueprints (T14), Grid Power (E3) | telecom networks (T12), cloud and streaming companies |
| Rail Cars & Locomotives | Structural Steel (M4), Electric Motors (M15), Aluminum & Copper Wire (M5), Industrial Glass (M11), Grid Power (E3) | freight carriers with rail lanes, mines and farms |
| Medical Equipment | Microchips (T4), Display Panels (T5), Polymers (M6), Electric Motors (M15), Solvents & Chemicals (M8), Grid Power (E3) | private clinics, once health is a household expense (today it is part of `rest`) |

