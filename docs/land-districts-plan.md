# Land and city districts: implementation plan

## Status

This is the design plan for land, city districts, climate, surveys, migration, and ports and airfields. It was written before any of it was built. All of its stages have since been built, some of them by other rules than the plan gives. The plan below keeps its original reasoning. Where it no longer matches the game, a note in brackets that starts with "As built" says so. The numbers in force are in `src/data/land.ts` and `src/data/transport.ts`, and `TASKS.md` lists what is still open.

| Part | State today | Where |
|---|---|---|
| Stage A: districts, buying and renting, plots, both rules against hoarding, climate, land in the books | BUILT. | `src/engine/districts.ts`, `src/engine/land.ts`, `src/data/land.ts`; `tests/land.test.ts` |
| Stage A: save upgrade and the fix to resets | BUILT. The upgrade is in a file of its own, and a reset sells the company's land, lanes and terminals. | `src/engine/migrate.ts`, `src/engine/progression.ts`; `tests/land.test.ts` |
| Stage B: surveys | BUILT DIFFERENTLY. Surveys are ordered in rounds of several plots, reviewed together, and what is passed on goes to a public list. The fee is an asset until the review. | `src/engine/survey.ts`; `tests/survey.test.ts` |
| Stage B: a stock of ore in each city | NOT BUILT. Minerals do not run out. The average find gets smaller and poorer as the whole realm digs and searches, and recovers. | `src/engine/survey.ts`; `tests/survey.test.ts` |
| Stage B: migration | BUILT DIFFERENTLY. People move when a city has more out of work than is usual for that city, faster than planned, and with a much lower smallest size. | `src/engine/migration.ts`; `tests/migration.test.ts` |
| Stage C1: terminal fees and city terminals | BUILT, with more public room than planned. | `src/engine/routes.ts`, `src/engine/carriers.ts`; `tests/terminals.test.ts`, `tests/transport.test.ts` |
| Stage C2: company ports and airfields | BUILT, with cheaper works and less land a level. Computer-run carriers decide differently. | `src/engine/terminals.ts`, `src/data/transport.ts`; `tests/terminals.test.ts` |
| Stage D: screens | BUILT, except that no screen takes empty land without a survey or builds a port on a plot. The engine allows both. | `src/app/Land.tsx`, `src/app/LandOps.tsx`, `src/app/Freight.tsx` |
| Stage D: recalibration | BUILT (done). `TASKS.md` lists products that still return more or less than the target. | `src/data/rivalReturns.ts`, `scripts/gen-returns.ts` |
| Added after the plan: one company sells a plot to another | BUILT. | `askForPlot` and `buyFromCompany` in `src/engine/land.ts`; `tests/survey.test.ts`, `tests/landOffers.test.ts` |
| Stretch: sell and rent back | NOT BUILT. | |

Line references are to commit `52f5dc2`, from before the work.
Money is integer cents in code. Dollars below are for reading. "Ref" means the price at typical use of a district.

## 0. What the code forced me to change in the design

| # | Design said | Problem found | This plan |
|---|---|---|---|
| 1 | Downtown foot traffic "high" | Store sales react very strongly to traffic weight. Measured with the standalone bot (seed 1, years 3 to 5) by faking the signage lift: +25% weight moved C3 from 11% to 25% a year, C4 14% to 21%, C5 -9% to 2%. At -60%, all three fell to about 5% use. | Traffic factors stay in a narrow band: Downtown 1.08, Commercial 1, Industrial 0.88, Outskirts 0.8. These are what a 2.5x Downtown land price can pay for. |
| 2 | Downtown store near today's total cost | Downtown land has to cost more or Downtown is a free win. | An office Downtown costs the same as today. A shop costs the same in Commercial and about 30% more Downtown when it buys, about 20% less cash up front when it rents. |
| 3 | `shell = catalog x (1 - landShare)` | Cost grows with level^1.7 but land grows linearly, and 25% of the catalog price is machines. A percentage cut is neutral at level 1 only. | Subtract a fixed amount: `shell = today's shell - landRef x level`. Exactly neutral at every level at the ref price. |
| 4 | Sell at today's district price | Buying raises use, which raises the price, so a large buyer could buy, wait and sell at a profit. | Market value uses the price the district would have without your own holding. |
| 5 | Port and airport as facilities | A facility needs a `ProductId`. About every function in `company.ts` and `tick.ts` indexes `RECIPES[f.recipe]`, and the catalog validator, calibration and UI loop over the 91. [As built: the catalog now has 96 products.] | Terminals are records in the freight book, as sea and air lanes already are. No synthetic recipe. |
| 6 | Jobless people drift away | Joblessness is structurally 25% to 41% in every city I ran (3, 6 and 12 cities). An absolute trigger would move people forever. | The trigger is the gap to the realm average, with outflow, inflow and minimum-size limits. [As built: the trigger is the gap to the city's own usual level, see `src/engine/migration.ts`.] |
| 7 | Generate from the seed | The realm seed is not stored; `s.rng` moves on with each roll. Extra draws inside `generateCities` would also change every existing realm. | New city traits come from a hash of the city's own `id, name, x, y`. New games and old saves then use one path. |
| 8 | Dice only for deposit and soil | `build` also rolls for shops, depots and telecoms (`nodeFit`) and for C1, C2 and T14 (`capitalOrAlignment`). | `nodeFit` becomes a fixed value per district, since location is now a real choice. The C1/C2/T14 roll is left alone and listed as an open question. [As built: that roll is gone too. Only land is prospected.] |

Existing problems found on the way (the first two are fixed):
- `resetCompany` does not wind up the player's sea and air lanes. They stay in `s.haul.lanes` with a cost that is no longer in the ledger. Stage A fixes this, because land has to go through the same code. [As built: fixed. A reset sells the lanes.]
- `migrate` in `App.tsx` adds the `freight` account to the player's ledger only, not to the rivals'. [As built: fixed. Saves are upgraded in `src/engine/migrate.ts`, for every company.]
- Signage gives +25% traffic for 10% of the shell cost, so by the numbers in row 1 it is far too cheap. It is outside this slice, but it is larger than any district effect. [As built: signage now lifts traffic by much less, see `signageLift` in `src/data/features.ts`.]

## 1. Data model

The shapes below are the plan's. [As built: see `src/data/cities.ts`, `src/engine/state.ts` and `src/engine/routes.ts` for the ones in use. `City` has no `ore` and no `publicCap`. `Climate` comes from `src/data/recipes.ts`. `Survey` has a `fee` and no `expires`. `Plot` also has an asking price, the id of its offer, the company it came from and what was paid. `Terminal` keeps its last week in `last` in place of `lastFee`.]

### `src/data/cities.ts`
```ts
export type DistrictId = 'downtown' | 'commercial' | 'industrial' | 'outskirts' | 'harbor' | 'airfield';
export type Climate = 'TEMPERATE' | 'CONTINENTAL' | 'MEDITERRANEAN' | 'SUBTROPICAL' | 'TROPICAL' | 'ARID_IRRIGATED';
export interface District {
  area: number;   // land units at the opening population
  base: number;   // cents per unit with nothing in use
  price: number;  // published price this week, cents per unit
  used: number;   // units held by companies, recounted every week
}
// new optional fields on City
districts?: Partial<Record<DistrictId, District>>;   // harbor only on the coast
climate?: Climate;
ore?: Partial<Record<ProductId, { size: number; left: number }>>;   // stage B, milli-units
moved?: number;                                       // stage B, net people moved in, in popBase units
publicCap?: { port?: number; airport?: number };      // stage C, only set by the save upgrade
```
If `recipes.ts` already exports a climate type, use that instead of declaring `Climate` again.

### `src/engine/state.ts`
```ts
export type Tenure = 'buy' | 'rent';
export interface LandHolding {
  district: DistrictId;
  owned: number;   // units bought
  cost: number;    // cents paid for them; the sum over holdings equals ledger.land
  rented: number;  // units rented
  rent: number;    // cents per rented unit per YEAR, repriced weekly
}
export interface Plot extends LandHolding {   // land with no building on it
  id: number; city: number; since: number;    // the week it became idle
  find?: { recipe: ProductId; grade: number; reserve?: number };   // stage B
}
export interface Survey {                      // stage B
  id: number; city: number; recipe: ProductId; ticksLeft: number; expires?: number;
  grade: number; reserve?: number;
}
```
- `Facility` gets `land?: LandHolding`, `climateFit?: number`, `legacyClimate?: boolean`.
- `GameState` gets `plots?: Plot[]`, `nextPlotId?: number`, `surveys?: Survey[]`.
- `SitePnl` gets `rent?: number`, read with `?? 0`.
- `Government` (economy.ts) gets `landSales?`, `landBuybacks?`, `landRent?` as running totals.

Rival blocks never get `land`. [As built: still so.] Their district, units and rent are derived from `recipe`, `level`, `count` and `city`, so state stays O(cities x 6) plus the player's own buildings.

### `src/engine/ledger.ts`
Add `'land'` to `ACCOUNTS` and `ASSET_ACCOUNTS`. Add `'rent'` to `ACCOUNTS` and `PNL_ACCOUNTS`. Land has no depreciation account.

### `src/engine/routes.ts` (stage C)
```ts
export type TerminalKind = 'port' | 'airport';
export interface Terminal {
  id: number; kind: TerminalKind; city: number; owner: string;   // ownerKey(), like Lane
  level: number; adding?: { levels: number; ticksLeft: number };
  book: number; accumDep: number; land?: LandHolding;            // undefined for rivals (derived rent)
  opened: number; lastFee?: number;
}
// Leg gains `handle`: the part of `cents` that is terminal handling at both ends together.
// HaulBook gains:
terminals?: Terminal[]; nextTerminalId?: number;
termCents?: Record<string, number>; termWant?: Record<string, number>; lastTermWant?: Record<string, number>;  // key `port:3`
// HaulWeek gains `terminals` (fees to company terminals). Public terminal fees are part of `public`.
```

### Save compatibility: `src/engine/migrate.ts`, `upgradeSave(s)`
[As built: done. Saves now carry a number for their shape, and each later change has its own entry in that file.] Move the body of `migrate` in `App.tsx` here so tests can call it, then add these steps. Each step only runs when its field is missing.
1. For the player and every rival, set `freight`, `land` and `rent` to `??= 0` in the ledger and in every `history[].ledger`. Without this `assertBalanced` throws.
2. `ensureDistricts(s)` adds districts and climate to every city.
3. Player buildings without `land`: units = footprint x level, `X = min(landRef x level, undepreciated shell)`, post `{ land: X, ppe: -X }`, `f.book -= X`. Undepreciated shell means shell cost less shell depreciation, using the split already in `marketValue`. If land buying is switched off, still record it as owned.
4. Every existing crop building and block gets `legacyClimate = true`, so no farm loses half its harvest on load.
5. Stage B: `ensureOre(s)`. Stage C: `publicCap` = the larger of the default and 1.1x the handling last week's traffic implies, so old lanes do not lose their room. [As built: `ensureGround` starts the realm-wide count of digging in place of `ensureOre`, and the room kept for old lanes is stored with the freight book, not on the city.]
6. Rival blocks keep their old book value. Their prices come from `estimate`, not from book.

## 2. Numbers: `src/data/land.ts` (`LAND`)

### Switches (both ways to hold land and both rules are on)
| Key | Start | Why |
|---|---|---|
| `allowBuy`, `allowRent` | true, true | Both built. At least one must be on; a unit test checks it. |
| `ownShareSurcharge` | true | Anti-hoarding (a). |
| `useIt` | true | Anti-hoarding (b). |

The default when the player does not choose is `buy` if allowed, else `rent`. Buying keeps the total spend equal to today's, so bots and the calibration measure the same thing as now.

### Building groups
`groupOf(recipe)`, first match wins:
1. Override map: C7 and M28 depot, T12 office, M29 and R10 yard.
2. `DEPLETING_EXTRACTION`: mine (includes R2 timber and F9 fishing).
3. Tier B: farm (F1 to F8). Tier A: utility (E3, E4, T11). Tier C: factory.
4. Tier D: yard if `REAL_ESTATE_CONSTRUCTION`, else factory.
5. Tier E: shop if `LOCATION_RETAIL_SHELL`, else office.

I ran this rule over the catalog and all 91 recipes land in a sensible group. [As built: a test checks every product of today's catalog of 96.]

| Group | Land share of today's cost | Home district | Also suits | Why this share |
|---|---|---|---|---|
| farm | 0.40 | outskirts | none | Land is most of what a farm is; leaves 0.35 for shell after 0.25 machines. |
| mine | 0.10 | outskirts | none | Surface rights only. The deposit is already priced separately. |
| utility | 0.08 | industrial | outskirts | Plant-heavy. |
| factory | 0.10 | industrial | none | Usual industrial range. |
| depot | 0.20 | industrial | airfield, harbor | Yards and parking. |
| yard | 0.15 | industrial | commercial | Between depot and factory. |
| shop | 0.20 | commercial | downtown | Location is a large part of a shop. |
| office | 0.15 | downtown | commercial | Small plot on dear land. |

- `landRef(recipe) = round(landShare(group) x buildCostCents(recipe))`
- `footprint(recipe) = max(0.1, landRef / refPrice(home district))`, rounded to 2 decimals. Units needed = `footprint x level`.
- Building outside home and "also suits": shell costs `misfit` more. farm and mine +50%, factory and utility +25%, the rest +10%. It is never refused.

### Districts
| District | Ref price per unit | Base (ref / 1.54) | Area per opening person | Kind multiplier (service, industrial, farm) | Traffic | Site fit |
|---|---|---|---|---|---|---|
| downtown | $20,000 | $12,987 | 0.035 | 0.75, 0.9, 1.7 (the plan had 1.2, 0.8, 0.6) | 1.08 | 0.65 |
| commercial | $8,000 | $5,195 | 0.13 | 1, 1, 1 | 1.00 | 0.65 |
| industrial | $2,500 | $1,623 | 3.6 | 0.8, 1.4, 1.2 | 0.88 | 0.65 |
| outskirts | $500 | $325 | 12 | 0.5, 1, 4 | 0.80 | 0.50 |
| harbor | $5,000 | $3,247 | 400 + 0.003 per person | 1, 1, 1 | 0.90 | 0.65 |
| airfield | $2,000 | $1,299 | 400 + 0.003 per person | 1, 1, 1 | 0.90 | 0.65 |

- Per-city variation: area x (0.8 to 1.2), base x city `wageIndex` x (0.9 to 1.1), both from the city hash. Dear cities have dear land. Smallest area is 200 units.
- `cityUse = 0.3`: share of each district already used by housing, government and other employers. It keeps an empty town from having near-free land and dampens swings.
- Site fit replaces the `nodeFit` roll. 0.65 is the old average, so shop quality does not shift.
- Areas are sized from measured rival use. With the footprints above, company land per person in the realm was 2.4 (outskirts), 0.79 (industrial), 0.036 (commercial) at opening and 3.5, 1.09, 0.040 after two years, about the same across seeds and city counts. Downtown was 0.0061 after two years at a $32,000 ref, so 0.0098 at $20,000. Dividing the two-year figures by 0.3 gives the areas.
- Effective area = `area x (people now / popBase)`, so land keeps pace when joiners grow the realm and newcomers are not priced out. Use the ratio against `popBase`, which migration also moves, so migration alone does not create land.

### Price and holding rules
| Key | Value | Why |
|---|---|---|
| `a`, `g` | 1.5, 2 | Price factor is 1.14 at 0.3 use, 1.54 at 0.6, 2.5 at full, 4.4 at 1.5. Gentle, then steep, never a wall. |
| `smooth` | 0.1 a week | A shock takes a couple of months to show. |
| `b` | 2 | Holding 1% of a district adds 2%, 10% adds 20%, half doubles the price. |
| `rentYield` | 0.10 a year | See section 3. Below the cost of own capital (13.3% before tax at a 10% target), above borrowing at 7% plus 1.2% property tax. Cash-poor starters rent, established companies buy. |
| `rentRiseCap` | 0.5% a week | At most about 27% a year. Falls are not capped. |
| `sellFee` | 5% | Makes round trips lose money. |
| `holdingTax` | 0.2% of market value a week | About 10% a year on idle land. [As built: of the market value, or of the price paid to another company for the plot if that is higher.] |
| `idleWeeks`, `idleRefund` | 48, 0.7 | After a year the city takes it back for 70% of the lower of cost and market value. |

Formulas:
- `U = cityUse + used / effectiveArea`
- `target = base x (1 + a x U^g)`, `price += smooth x (target - price)`, rounded to whole cents
- Purchase price per unit = `price x (1 + b x share)`, with `share` = the company's units in the district after the purchase / effective area. The same factor applies to a player's rent.
- Market value of owned land = `units x min(price, target computed with used - own units)`. Sale proceeds = market value x (1 - `sellFee`).

### Worked examples (city with `wageIndex` 1, no variation)
| Building | Machines | Shell now | Land at ref | Total | Today |
|---|---|---|---|---|---|
| M4 steel mill, Industrial | $120,000 | $312,000 | 19.2 units, $48,000 | $480,000 | $480,000 |
| M4, district at full use (2.5x base) | $120,000 | $312,000 | $77,900 | $509,900 (+6%) | $480,000 |
| M4, empty district (0.3 use) | $120,000 | $312,000 | $35,400 | $467,400 (-3%) | $480,000 |
| F1 grain farm, Outskirts | $30,000 | $42,000 | 96 units, $48,000 | $120,000 | $120,000 |
| K1 advisory office, Downtown | $27,500 | $66,000 | 0.83 units, $16,500 | $110,000 | $110,000 |
| C3 supermarket, Commercial | $45,000 | $99,000 | 4.5 units, $36,000 | $180,000 | $180,000 |
| C3, Downtown, bought | $45,000 | $99,000 | 4.5 units, $90,000 | $234,000 (+30%) | $180,000 |
| C3, Downtown, rented | $45,000 | $99,000 | $188 a week | $144,000 up front | $180,000 |

Is Downtown balanced? The measured lifts average 3.4 points of return for +8% traffic. For C3 at 10% on $180,000: profit $18,000 + $6,100 - $500 extra property tax = $23,600 on $234,000 = 10.1%. That is level with Commercial. It is an interpolation from one seed, so stage A has a test for it.

### Climate
`t = y / mapKm`, `d` = city hash (0 to 1):

| t | Climate |
|---|---|
| under 0.20 | CONTINENTAL |
| 0.20 to 0.55 | TEMPERATE, or MEDITERRANEAN when d > 0.75 |
| 0.55 to 0.88 | SUBTROPICAL, or ARID_IRRIGATED when d > 0.8 |
| 0.88 and up | TROPICAL |

Repair, in realms of 2+ cities, while some crop has no suitable city: set the target to SUBTROPICAL if any uncovered crop does not grow in TEMPERATE, else TEMPERATE. Give it to the city not already repaired whose `t` is nearest the middle of that band (0.715 or 0.375, ties to the lower id). I ran this on 2,000 seeds each for 3, 6 and 12 cities: no failures. 53% of 3-city realms need a repair, 12% of 6-city, 0.4% of 12-city, so in small realms the label will often not match latitude.

`climatePenalty = 0.5`: half the harvest for the same cost, so shipping the crop in nearly always wins.

### Survey, endowment, migration (stage B)
**Superseded.** [As built: see the rows marked below and the Status table.] The rules for ore stocks, claims and the migration trigger below (and wherever this plan names `oreFloor`, `gradeFloor`, `ensureOre`, `drawDown`, `outlook`, `claimSurvey`, `dropSurvey`, `offerWeeks`) were replaced: no city stock, finds drawn from one distribution whose average follows realm-wide digging and searching, survey rounds with a review and a public list, and migration by jobs with no 60% minimum. A round may have several plots, each dearer than the one before. What is passed on stays on the public list for a quarter. `src/data/land.ts` and "Stage B" in TASKS.md hold what is built.

| Key | Value | Why |
|---|---|---|
| `surveyCostShare` | 0.10 of `buildCostCents` | A second roll lifts the expected best grade from 0.65 to about 0.77, worth roughly 2 points of return. At 10% one or two surveys pay and a fifth does not. |
| `surveyWeeks`, `offerWeeks` | 4, 12 | Same as `K.prospectTicks`; then a quarter to decide. |
| `oreYears` (not built) | 30 | Years of the realm's opening output, over all cities. A city holding every mine of one kind runs low in about 10 game years, which is around 17 real days. |
| `oreSpread`, `oreKind` (not built) | 0.2 to 1.8; service 0.7, industrial 1, farm 1.3 | City weights per mineral, from the hash, normalised over cities. This makes cities differ. |
| `oreFloor` (not built) | 0.35 | A worked-out city still gives small finds. Without a floor the realm would run out of ore for good in a shared world. |
| `gradeFloor` (not built) | 0.7 | Rolled grade x (0.7 + 0.3 x left/size). |
| `moveGap` | 8 points of joblessness above the realm average | Just above the normal spread I measured. [As built: no longer the trigger. It caps how much joblessness above the realm's may count as usual for a city.] |
| `moveRate` | 0.4% of the city's people a week (the plan had 0.1%) | The most that can leave. [As built: each week only a small part of those out of work beyond the usual leave, `moveSpeed`.] |
| `moveInCap` | 0.2% of the receiving city's people a week | Small towns are not flooded. |
| `moveFloor` | 10% of opening size (the plan had 60%) | Only a backstop. A town settles at what its remaining jobs support. |

`outlook = oreFloor + (1 - oreFloor) x left / size` scales reserve size. [As built: there is no `outlook`. `averageFind` and `averageGrade` in `src/engine/survey.ts` do this for the whole realm.]

### Terminals (stage C, in `src/data/transport.ts`)
| Key | Port | Airport | Why |
|---|---|---|---|
| Works per level | $210,000 (the plan had $255,000) | $210,000 (the plan had $260,000) | With land, within a starter's reach. |
| Land per level | 3 units (the plan had 9) | 7.5 units (the plan had 20) | Harbor and Airfield ref prices. |
| Capacity per level, handling fees a week | $2,500 | $2,500 | Solved for the return below. |
| Crew per level | 1 general Employee | 1 | $700 a week x local wage. |
| Upkeep | 15% of fees | 15% | |
| Build time | 4 weeks | 4 weeks | `K.buildTicks` |
| Public capacity | max($20,000, $0.60 x people) | max($12,000, $0.30 x people) | Per week, in handling fees. Enough to start; see below. The plan had half or less of this. |

- Port return at 90% use: fees $108,000 a year - crew $33,600 - upkeep $16,200 - depreciation $12,750 - property tax $3,600 - overhead $3,240 = $38,610, after tax $28,960 on $300,000 = **9.7%**. At full use about 12%. [As built: this sum uses the plan's costs. With today's costs the aim is the same, about 10% a year after tax at 90% use, and `tests/terminals.test.ts` checks it.]
- Cost is linear in level, like lanes. Rising harbor land prices give the brake.
- Real scale: on seed 1 the main sea link wants $374,000 a week at 257 km, and 34% of that is handling, so about $64,000 at each end. That is some 20 to 25 private levels on top of the public port. Seed 7 needs about $215,000 at each end.

## 3. Balance neutrality

What a dollar of land costs a rival per year before tax:
- Today, inside the building: target return 12% (9% after tax), depreciation 5%, property tax 1.2%. Total 18.2%.
- Rented at 10%: 10%.

So rival prices fall by 8.2% of land value a year (6.2% after tax). A player who buys saves depreciation on land (3.75% after tax). Net effect on a buying player before recalibration, in points of return: factory -0.25, shop -0.5, farm -1.0. A renting farm lands at about 10.7%. All of that is inside what `RIVAL_RETURN_ADJ` can correct in stage D. [As built: the recalibration was done, so these gaps are in the prices now.]

Rules:
- `baseCapex`, `capexFor` and `buildCostCents` stay as they are. Machine sets, automation, prospecting cost and quality all hang on them.
- The carve-out lives in `shellCost`, `upgradeCost` and one new helper `blockCost(recipe, level, k) = capexFor(...) - landRef x level` for rivals.
- Do not touch the solver in `balance.ts` (`economics`, `tunedRecipes`). Changing its capital cost would change input quantities for the whole supply web. The remaining difference belongs in `rivalReturns.ts`.
- Upgrades (`featureCost`) are a share of the shell and become slightly cheaper (13% for a factory, 27% for a shop, 53% for a farm). To avoid that, `featureCost` uses `shellCost(...) + landRef x level`.

The larger shock is climate, not land. Rivals put most farms in the largest city today. On seed 1 that city becomes subtropical, so grain has to move to the other two cities and pay freight back. Expect food chain prices to move until recalibration.

## 4. Modules and hook points

### New modules
[As built: these files exist, but some functions sit elsewhere or have other names. `climateFit` is worked out by `fitOf` in `districts.ts`, and `landValue` is in `districts.ts`. `survey.ts` has `reviewSurvey`, `takeListed`, `ensureGround`, `countDug` and `groundStep` in place of the claim, drop, ore and outlook functions. `land.ts` also has the sale of plots between companies.]

| File | Holds | Imports |
|---|---|---|
| `src/data/land.ts` | `LAND`, `groupOf`, `landRef`, `footprint` | data only |
| `src/engine/districts.ts` | `cityHash`, `ensureDistricts`, `climateFor`, `climateYield`, `effectiveArea`, `landPrice`, `quoteLand`, `marketPriceWithout`, `trafficOf`, `recountLand`, `publishLand` | data, state types. **Not** `company.ts`, which imports it |
| `src/engine/land.ts` | `takeLand`, `growLand`, `releaseLand`, `buyPlot`, `sellPlot`, `landValue`, `chargeLand`, `idleLandStep` | company, ledger, districts |
| `src/engine/survey.ts` (B) | `surveyLand`, `claimSurvey`, `dropSurvey`, `surveyStep`, `ensureOre`, `drawDown`, `outlook` | |
| `src/engine/migration.ts` (B) | `migrationStep` | |
| `src/engine/terminals.ts` (C) | quotes, build, expand, close, fees, rival step | |
| `src/engine/migrate.ts` | `upgradeSave` | |

Export all from `src/engine/index.ts`.

### Stage A hooks
| File | Function | Change |
|---|---|---|
| state.ts | `newGame` | After `cities: newCities(...)`, call `ensureDistricts(s)`. After `seedRivals`, `recountLand` and `publishLand(s, { settle: true })` (no smoothing). |
| company.ts | `shellCost` | Subtract `landRef(recipe) x level`. New optional `district` argument adds misfit. |
| company.ts | `upgradeCost` | Subtract one `landRef`; keep misfit. Add `upgradeLandCost(s, f)` for the land part. |
| company.ts | `featureCost` | Add `landRef x level` back (section 3). |
| company.ts | `marketValue` | Return `{ shell, machines, land, total }` with `total` including land. `landFactor` still applies to the shell only. |
| company.ts | `creditLimit` | Picks up buildings through `marketValue`; add idle plots. Rivals unchanged (they own no land). |
| company.ts | `netPpe`, `founderNetWorth` | Leave `netPpe`; add `ledger.land` to `founderNetWorth`. |
| company.ts | `estimate` | New last argument `site?: { district?: DistrictId; tenure?: Tenure }`. New result fields `land`, `rent`, `landUnits`, `district`, `tenure`. `capex` includes land when bought. Depreciation leaves land out, property tax includes it. `pretax` subtracts `rent`. Crop `units` x `climateYield`, wages unchanged. Traffic multiplies `units` only where trade is the limit (the store block and `demandLimited`), capped at capacity. For `s.ai`: `capex = blockCost`, `rent` = derived. |
| company.ts | new `bestDistrictFor` | Highest `roic` over home plus "also suits" districts. `bestCityFor` uses the home district only, to stay cheap. |
| actions.ts | `nextBuildCost` | `(s, recipe, city?, site?)`; includes bought land. |
| actions.ts | `build` | `(s, recipe, city?, opts?: { district?, tenure?, plotId? })`. One `pay` for shell plus land, then two posts. `nodeFit` recipes use `LAND` site fit; soil, deposit and `capitalOrAlignment` still roll. |
| actions.ts | `upgrade` | Take one more footprint, same district; tenure follows the existing holding. |
| actions.ts | `divest` | `releaseLand` in addition to today's entry. |
| physical.ts | `beginPhysical`, `physicalFactor` | Set `f.climateFit` weekly (1 if `legacyClimate`); multiply output by `f.climateFit ?? 1`. |
| rivals.ts | `addBlock`, `entryStep`, `rivalStep`, `moveToCheaperLabor` | `capexFor(x, 1, 1)` becomes `blockCost(x, 1, 1)`. Where a block is copied to another city (`{ ...f }`, `{ ...from }`), clear `climateFit` and `legacyClimate`. |
| rivals.ts | `seedRivals` | Crop blocks only in suitable cities, by population. With none suitable (one-city realm), spread as now and divide the count by the yield. In the settling loop, recount and settle land prices each round. |
| rivals.ts | `unitSiteCost`, `cheapestCity` | Add weekly rent per unit; divide labor and rent by `climateYield`. `cheapestCity` skips unsuitable cities for crops. |
| rivals.ts | `entryStep` | If the player's city is unsuitable, enter in the cheapest suitable one. |
| rivals.ts | `priceFromCost` | Add `e.rent` to `fixed`. |
| tick.ts | `clearGoods` | Multiply store `weight` by `trafficOf(c, store, city)`, the capacity-weighted average over that company's stores of the format in the city. |
| tick.ts | `clearHouseholds` | Same factor on `weight` for shop-group services (F18, F19, E6). |
| tick.ts | `close` | Property tax base is `f.book + (f.land?.cost ?? 0)`. Call `chargeLand(s)` before `sweepCash`. Record `rent` in the site results and in `weekCost`. |
| tick.ts | `advanceTick` | At the end, once for the realm: `idleLandStep`, `recountLand`, `publishLand`. |
| sites.ts, statements.ts | `siteResult`, `statementsBetween` | Add rent to direct cost and EBIT; add `land` to the balance and `rent` to the income statement. |
| progression.ts | `resetPreview`, `resetCompany` | Include land at sale value and lanes at `laneWorth`; zero `ledger.land`; clear `plots`, `surveys` and the player's lanes (bump `haul.net`). |

`recountLand` rebuilds `used` from every building, block, plot and terminal, so it cannot drift or go negative. Cost is O(blocks + cities x 6); there were 215 blocks at 3 cities and 583 at 12 when this was written. [As built: it counts the land of every player's company and every computer-run one.]

### Stage B hooks
[As built: the hooks that name `outlook`, `drawDown`, `claimSurvey` and `dropSurvey`, and the survey flow and the migration steps below, were replaced. See `src/engine/survey.ts` and `src/engine/migration.ts`. `build` on a plot with a find works as planned.]

| File | Function | Change |
|---|---|---|
| actions.ts | `build` | With a `plotId`: use its land first, buy or rent any shortfall, sell any surplus. If `find.recipe` matches, use its grade and reserve and roll nothing. |
| physical.ts | `openDeposit`, `rollReserve`, `startProspect` | Optional given reserve. Rolled size x `outlook`, player grade x the grade factor. Same number and order of `nextRandom` calls as today. |
| physical.ts | `physicalUpkeep` | Optional `outlook`; the prospecting part is divided by it. Pass it from `estimate`, `priceFromCost` and `unitSiteCost`, so thin ground makes mining dearer and rivals move away. |
| tick.ts | `runFacility` | After `deplete(f, runs)`, call `drawDown(s, f.city, f.recipe, runs)`. `cities` is shared by reference, so rivals count too. Renewables are skipped. |
| tick.ts | `begin` | `surveyStep(c)` for the player. |
| tick.ts | `advanceTick` | `migrationStep(s)` right after `populationStep(s)` and before `refreshEconomy(s)`. |

Survey flow: `surveyLand(s, city, recipe)` charges the cost, rolls at once (hidden until done, as `startProspect` does) and waits. When finished it is an offer for 12 weeks. `claimSurvey(s, id, tenure)` turns it into a `Plot` with a `find`. `dropSurvey` or expiry removes it.

Migration, per week:
1. Jobless rate per city from last week's `s.econ`; realm average weighted by people.
2. For each city above average + `moveGap`: leavers = the smallest of `moveRate` x people, the excess jobless, and what `moveFloor` allows. Split by tier in proportion to its jobless.
3. Share them over cities below average, by (average - rate) x people, within `moveInCap`. Whole people only; whatever cannot be placed stays.
4. Change `c.people` by `n` and `popBase` by `n / scale`, where `scale` is the current population over the opening one. `populationStep` then keeps working: its base total is unchanged. Leave `otherJobs` alone.

Interaction with wages: this is a second force on the same gap. `moveToCheaperLabor` brings jobs to idle people, and migration takes idle people to jobs, which tightens the source city and makes it less attractive to rivals. Both pull toward balance, so I expect damping, but a town could lose people just before rivals would have come. That is why the trigger is high, the rate slow and the floor firm. The smallest safe version, if the ten-year test shows trouble, is to run `migrationStep` only for cities whose company jobs fell over the past year.

### Stage C hooks
C1, public terminals and the fee split (needs nothing from stage A):
- routes.ts `buildRoutes`: `Leg.handle = rate x terminalKm`. `laneLegCost` and every quoted price stay the same.
- routes.ts `noteHaul`: `linkWant` and `linkCents` take only the haul part; half of `handle` goes to `termWant` / `termCents` for each end.
- carriers.ts `settleHaul`: after lanes, pay terminals. Company terminals share the pot by open level up to capacity, then the public terminal up to its own. Take both out of `left` **before** computing `work`, or handling fees would be counted as truck freight. Add the public part to `week.public`. Anything over capacity stays in `left` and goes by truck.
- carriers.ts, next week's room: `fill[link] = min(lane fill, terminal fill at a, terminal fill at b)`. Everything that reads `fill` works unchanged.
- carriers.ts `laneQuote`: `traffic` for a new lane uses `perKm` only, because lanes no longer earn handling. Lane numbers stay; a full level still earns about 12%. [As built: a lane level was made cheaper later, see `src/data/transport.ts`.] Update the `runningShare` comment, which mentions port dues.

C2, company terminals (needs stage A land):
- terminals.ts `terminalQuote`, `openTerminal`, `expandTerminal`, `closeTerminal`. Ports need `isCoastal(city)`; this is the only ban.
- company.ts: `setTerminalWorth`, added in `creditLimit` like `setLaneWorth`, and to `resetPreview`. `complexity` gets one site plus its crew per terminal through a setter, in the logistics domain.
- economy.ts `refreshEconomy`: add terminal crews to `want[0]` and `playerWant[0]`, so every person is still counted once.
- carriers.ts `carrierStep`, quarterly: the richest carrier adds levels at the end with the most unmet handling, for 25% of the gap, within half its cash. It opens a lane only where its terminals have room. [As built: carriers build what their lanes will need in the coming quarter, then part of what is missing to a set share of the work, and only where a level should pay. See `buildTerminals`.]
- `recountLand` counts terminal land. Rival terminals pay derived rent.

## 5. Ledger entries

| Event | Entry (debit positive) | Cash flow |
|---|---|---|
| Buy land | `land +C, cash -C` | investing |
| Sell land, divest, reset | `cash +P, land -cost, disposal cost - P` | investing |
| Weekly rent | `rent +R, cash -R` | operating |
| Property tax and holding tax | `propertyTax +T, taxesPayable -T` (accrues, no cash, per CLAUDE.md) | none |
| Return to city | `cash +refund, land -cost, disposal cost - refund` | investing |
| Survey | `sga +C, cash -C` (an expense: no asset may exist outside a building's book). [As built: the fee is held in the asset account `surveys` until the review. What is built on carries its part, and what is passed on becomes an `sga` expense.] | see `src/engine/survey.ts` |
| Terminal built | `ppe +works, cash -works` and buy land | investing |
| Terminal fee | `cash +F, revenue -F` | operating |
| Terminal crew, upkeep | `wages +W, cash -W`; `maintenance +U, cash -U` | operating |
| Terminal closed | as `closeLane`, plus sell land | investing |

- Land sales, rent and buybacks go to and from the city. Count them in `s.gov`, so a test can check company cash changes against them.
- A partial sale takes cost in proportion to units, rounded; the last sale takes what is left.
- A gain on land is a negative `disposal` and is taxed like other income.
- Freight identity becomes `carriers + lanes + terminals + public === paid`.

## 6. Build order

All stages are done. This is how the work was planned.

| Stage | Contents | Main files |
|---|---|---|
| A | Districts, buy and rent, plots, both anti-hoarding rules, climate, carve-out, rivals, save upgrade, reset fix | data/land, data/cities, state, ledger, districts, land, migrate, company, actions, rivals, physical (climate), tick, sites, statements, progression, `App.tsx` `migrate` only |
| C1 | Fee split and public terminals | data/transport, routes, carriers, tests/transport |
| B | Surveys, endowment, migration | survey, migration, physical (reserve), actions (`build` with a plot), tick (3 lines), rivals (`unitSiteCost`) |
| C2 | Company terminals | terminals, carriers, company (setters), economy (crew), progression |
| D | UI, then recalibration | app/*, data/rivalReturns, scripts/gen-returns.ts, TASKS.md |

Two engineers in separate worktrees:
1. Engineer 1 does A while engineer 2 does C1. The only shared file is `tests/`, and each uses its own.
2. After A is merged, engineer 1 does B and engineer 2 does C2. They overlap only in `state.ts`, `index.ts` and `migrate.ts` (added lines).
3. D follows both. Recalibrate last, because every earlier stage moves returns.

Inside A, commit in this order: ledger accounts and save upgrade; districts, prices and land actions with rivals not yet paying; rivals paying rent and carved prices; climate.

### Stage D details
[As built: these screens exist. The ore outlook is shown as how minerals stand in the realm, not as a stock of the city.]
- Build sheet: a "Land" block with a district picker (price, units, traffic, suitability), a BUY / RENT toggle (hidden when one is off), land cost or weekly rent, climate note for crops, and the button amount from `nextBuildCost`.
- Building page: district, units, bought or rented, cost, value today, rent. Fix the DIVEST label to include land.
- MKTS > CITIES: a districts table for the open city (price, use %, our units), climate, ore outlook, terminals and their use.
- Finance: `land` on the balance sheet and `rent` on the income statement. Glossary entries.
- `scripts/gen-returns.ts`: divide by `estimate(...).capex` at week 0 instead of the catalog price, and inject 1.5x instead of 1.3x, because land can be above ref. Then run `npm run gen:returns` (16 minutes a pass); expect two passes.
- F15, C2 and C6 already sit at the -0.08 end of the adjustment, so check them by hand.

## 7. Tests

[As built: the tests exist, in `tests/land.test.ts`, `tests/survey.test.ts`, `tests/migration.test.ts`, `tests/terminals.test.ts` and `tests/transport.test.ts`. The points under stage B about the outlook, its floor and the 60% size were replaced along with those rules.]

While working, run `npm run typecheck` and `npx vitest run tests/land.test.ts`. Before each commit add `tests/transport.test.ts tests/progression.test.ts` and, from the engine suite, `npx vitest run tests/engine.test.ts -t "ledger|actions|machines|physical rules|upgrades"`. Run the whole suite once at the end of each stage.

**Stage A** (`tests/land.test.ts`, mostly `rivals: false`)
- Every recipe has a group, a positive footprint and a positive shell; `shell + machines + landRef x level` equals today's cost at levels 1 to 5.
- Same seed gives the same districts, prices and climate; existing city names, sizes and positions are unchanged.
- Buy, expand, divest, rent, plot, reset: books balance, `ledger.land` equals the sum of holding costs, accounts are zero after reset, no lanes left.
- Buying a large plot and selling it later with no one else building always loses money.
- A first small plot costs within 3% of the district price; use above 1 raises the price and is never refused.
- Rent rises at most 0.5% a week. Idle land is taxed and returned at week 48. Each switch turns its rule off.
- Every crop has a suitable city for 200 seeds at 3, 6 and 12 cities. An unsuitable farm harvests half and `estimate` says so. Rivals farm only in suitable cities.
- A supermarket's standalone return Downtown is within 4 points of Commercial over 3 seeds.
- Old save: strip all new fields from a played state, `upgradeSave`, run 24 weeks: balanced, no `NaN`, net worth unchanged on load.
- Ten years with rivals: every book balances, `0 <= used`, prices stay finite and under 10x base, rival refinancing no more than before the change (record the baseline first).

**Stage B**
- A survey uses the same rolls for the same seed; building on its plot rolls nothing; building without a survey rolls exactly as today.
- Outlook falls with extraction by both player and rivals, never under the floor; finds get smaller and poorer.
- Migration keeps the realm total exact to one person each week, respects both caps and the floor, and does nothing in a balanced realm.
- `s.standIns = 300` with migration on: existing wage and price bounds still hold.
- Ten years: ore keeps being made; no city under 60% of opening size.

**Stage C**
- Freight identity holds every week with public and company terminals; prices with room for all equal today's.
- Halving terminal capacity at one end halves the link's fill, and the rest goes by truck.
- Company terminals fill before the public one. Fees never exceed capacity.
- A terminal at 90% use returns 7% to 13%. A port inland is refused.
- Every person is still counted once with terminal crews. Rivals build terminals within two years on seed 1.

**Stage D**
- After recalibration the median standalone return is 9% to 11%, and the existing balance tests pass.

Existing tests that must change, with reasons:
- `checkInvariants` (engine): add land, plots and terminals to the asset check.
- "goes up without machines": pass the city to `nextBuildCost`, since land is priced by city.
- "sells and lends on what a building would fetch": the amount paid now includes land.
- "gives farms machines...": the cash check against `buildCostCents('F1')` becomes shell plus land.
- "levels wages across cities when freight is free": also set `LAND.rentYield` to 0, or rent keeps a wage gap open.
- transport "hands every cent of freight": add `terminals` to the sum.

## 8. Risks and open questions

The risks are as they were seen before the work.

Risks
- Climate moves farms away from the largest city, so food prices will shift before recalibration.
- Land prices and rival moves feed each other. Smoothing, monthly moves and the 4% step should damp it; the ten-year test is the check.
- Downtown balance rests on one seed. If the test fails, change the Downtown price before the traffic factor.
- Terminal room starts below today's unlimited room, so freight costs more in the first year or two until carriers build.
- Rent leaves the realm: roughly $2.7 million a week at ref prices, against roughly $1 to 2.5 million a week of freight. Watch rival cash.

For the owner (each has an answer in the code now)
1. Buy, rent or both? The plan works with either, but calibration has to be rerun if the default changes. [As built: both, and buying is the default.]
2. Keep both anti-hoarding rules? With buildings holding exactly the land they need, only empty plots can be hoarded, so the use-it rule alone may be enough. [As built: both are on.]
3. Should running out of ore be permanent? The plan keeps a 35% floor. [As built: ore never runs out.]
4. Should the C1, C2 and T14 quality roll go too? CLAUDE.md allows dice only for prospecting. [As built: yes, it is gone.]

Stretch, not in any stage: sell and rent back. `LandHolding` already allows part bought and part rented, so it is one action. [Not built.]
