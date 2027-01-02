# Tasks

This is the build log of Operating Capital. The first section says where the project stands and the second how to read the rest, which is
the record, in the order the work was written down.

## Where the project stands

Checked against the code on 2027-01-01.

**Built**
- The engine (`src/engine`): one world with several cities, 96 products (the designer's 91 less luxury fashion, now a part of apparel, synthetic rubber on its own, and five made for the government), households in classes, computer-run companies, and the companies of one or many players. Every week is worked out the same way from the same start, and the books are checked to the cent.
- What a player can do in a company: build, staff, equip, expand and upgrade buildings; change what a building makes, inside its building type; farms, mines and power plants with their own rules; stores and cafés with stock targets; land, districts and surveys; freight lanes, ports and airfields; taxes; a credit line with a rating; bonds, shares, going public and takeovers.
- What a player can do as a founder: skills that grow with the work, experience and courses by industry, personal shares and bonds, a reset into a new company, and a complete wipe of the account. New players get a quick start, and both apps have a help mode and a tour.
- Two browser apps with the same five tabs (BRIEF, OPS, MKTS, FIN, ME). The sandbox (`src/app`) runs the whole game in the page. The live app (`src/live`) talks to the server and holds neither the engine nor its tuning. It has layouts for phone and desktop.
- The server (`src/server`, `src/db`): one shared world in Postgres, a tick job with an order cutoff, joining, sign-in by emailed code, Google or passkey, companies that freeze while their player is away, and operator tools for playtests. This repository records it running on one machine only.
- Saved games are in shape 28, and older ones are brought up to date when they are loaded.

**Not built yet**

World and economy
- Neighborhoods inside a district, and auctions for surveyed land.
- A central bank and a price index. The base interest rate is fixed, and the business cycle is a fixed wave on prices.
- City taxes, schools and public works that make a city grow or decline. People only follow jobs from city to city.
- Power traded between cities, fixed supply contracts, and solar or wind plants.
- Real machines for computer-run companies, which still pay for upkeep in cash.
- Airlines, railways, telecoms and clinics as buyers of the products that only the government buys today.

Companies and careers
- Specialist careers (working for another company) and the study of single recipes.
- Computer-run companies taking over players (the switch `F.aiTakeovers` is off and nothing triggers it).
- A wind-up over several weeks in which other companies bid.

Finance
- Direct loans between companies (they can only buy each other's bonds), the government's loan conduit and the bundling of loans into securities.
- Banks, real estate trusts and fund sponsors with rules of their own. Their products (K3 to K5) exist, but run like any other service building.
- The antitrust ladder.

Live game
- Cloud hosting. The image and the instructions exist (`docs/deploy.md`), but this repository records no live deployment.
- Google's own mark on the sign-in button.
- Android and iOS apps and payments.

The smaller open points are the unchecked boxes in the sections below.

## How to read the record

- `[x]` is done and `[ ]` is open. A checked box that describes a problem means the problem is gone. A line that begins with "Later:" says what replaced or finished the line or section above it.
- Measured figures (returns, test counts, months to a reset) are those of the day they were written. They were not measured again for this check.
- "M1" to "M6" are the milestones of the original specification, `docs/PRD-v1.3-original.md`. `docs/PRD.md` describes the game as it is built.
- Two planning documents that the notes name, the supply web plan and the "Prestiging, Liquidation & Reset Arc" file, are not in this repository.

Slices follow the milestones of the original specification, but each one ends with something playable in the sandbox.

## Slice 1: playable single-company sandbox
- [x] Integer-cent double-entry ledger, calendar, cash-flow tagging (M1)
- [x] Accrued tax float, year-end lock, Q1 grace window, Government Tax Loan (M1)
- [x] One-tick latency queue for public ask prices (M1)
- [x] All 91 catalog recipes runnable, with a tuning layer in `src/data/balance.ts` (M2, partial)
  - Later: 96 recipes, with the five products made for the government.
- [x] Exchange with rest-of-world depth, price pressure, import desk fallback (M2, simplified)
  - Later: companies trade with each other directly (Slice 2, pieces 2 to 4). The outside exchange is left for goods that companies in the realm do not both make and use, and the import desk stays as the last resort.
- [x] Production, quality, machine wear and OEM-priced maintenance, shifts, levels (M2, simplified)
  - Later: shifts were replaced by Employees (Slice 1c), and the machine rules by "Machines on one number".
- [x] Complexity Units and the admin overhead multiplier (M3, partial)
- [x] Revolving credit against a borrowing base, overdraft (M5, minimal)
  - Later: the credit rating sets the rate and the size of the line ("Capital markets core").
- [x] Playtest bots and `npm run playtest` balance report
- [x] Invariant, determinism and balance tests
- [x] Plain five-tab sandbox UI with the playtest clock bar and tuning drawer
  - Later: replaced by the designed screens (Slice 1b and "Missing screens"). The clock bar and the tuning drawer are still there.

## Slice 1b: approved UI and per-building results
- [x] Exceptions carry an executive role, a one-line note and an amount, sorted by severity
- [x] Per-building results: output and materials at market price, own wages, upkeep, depreciation and property tax; overhead, interest and tax stay at company level (`src/engine/sites.ts`, rule accepted by Drenin 2026-12-30)
- [x] Sandbox restyled to the approved "Terminal, revised" dark design: Brief, Ops, Facility, Markets, Finance, Me
- [x] Building comparison (up to four, remembered dropdowns and period)

## Slice 1c: Employees replace shifts (Drenin, 2026-12-30)
- [x] Recipes state labor as hours per unit; Employees supply 40 hours a week each
- [x] Output follows a bell curve around peak staffing; normal crew is 75% of peak; per-recipe curve overrides in `K.staffCurves`
- [x] Building size caps the hours a building can hold; automation levels cut hours per unit for a capital cost
- [x] City population caps the work hours a city can supply (with the cities slice)
  - Later: done in Slice 2, piece 1.

## Slice 1d: machines separate from building and labor (Drenin, 2026-12-30)

Later: the wear and quality rules of this section were replaced, last by "Machines on one number".

- [x] Each building has a machine count and each machine a life in workable hours
- [x] Wear = hours of operation / number of machines / life hours; extra machines can be bought
- [x] Machine quality falls on a curve with wear (`K.machineQualityExponent`)
- [x] Machines as traded goods bought from the OEM product's market, with their own quality grades
  - Later: done in "Machines as products".

## Slice 1e: authored labor numbers and a 10% target (Drenin, 2026-12-30)
- [x] Every recipe targets a 10% return; bot hurdle is half the target
- [x] `src/data/labor.ts`: hours per unit and Level-1 size in weekly hours for all 91 recipes
- [x] Output = size / hours per unit; the tier throughput ratio only seeds `npm run gen:labor`

## Not yet built after Slice 1 (the list as it was then, with what became of it)
- [x] Cities, districts, land surveys and freight (M2): Slice 2 and "Land and districts"
- [ ] Neighborhood nodes and auctions for prospected land (M2)
- [x] Grid power as use-it-or-lose-it capacity with a peaker reserve; multi-week crops and soil fertility (M2): Slice 2, piece 5
- [x] Retail merchandise flow and B2C household demand (M2)
- [x] Computer-run corporations with real balance sheets (M2): Slice 2, piece 2. An outside exchange and an import desk remain beside them
- [x] A fixed business cycle on prices, and three labor tiers (M3)
- [ ] A price index, a central bank that moves the base rate, city evolution through taxes and public works, C-suite (M3)
- [x] Onboarding (quick start, help and tour) and degrees (M4)
- [ ] Specialist careers and process study (M4)
- [x] Credit ratings, IPO and bonds (M5): "Capital markets core"
- [ ] Direct loans, conduit, banks and REITs with rules of their own (M5)
- [x] Takeovers, exit and reset (M6). In place of hibernation a company freezes while its player is away
- [ ] Antitrust (M6)
- [x] Database, accounts and a shared-realm tick scheduler (`src/db`, `src/server`): "Multiplayer server"

## Slice 2: the supply web

Plan and decisions: the "Capital Companies: supply web plan" document, which is not in this repository.

### Piece 1: cities and household demand
- [x] Seeded city generator (same seed and count give the same cities); the sandbox starts with three
- [x] Every building stands in a city, hires there and pays that city's wage; build in any city from week one
- [x] Every person counted once: player company, other employers (stand-in for AI corporations), government, or jobless on a benefit
- [x] Wages rise as a city's people are hired; a tier that runs short hires from the tier above; buildings run short when nobody is left
- [x] Households spend in layers (survival, comfort, discretionary) with a mix that shifts with wealth; savings rise with income
- [x] Household demand replaces the flat market depth for consumer products; services sell only in their own city
- [x] Sandbox: city picker on the build sheet, city on every building, Cities view under MKTS
- [x] Each city has its own size and mix of people; the realm total is fixed
- [x] Test freight: flat fee per m3 per km on consumer goods sold in other cities and on own goods moved between cities
  - Later: freight carriers replaced the flat test fee (piece 4). The fee is still the base rate.
- [ ] Government ledger with tax receipts against wages and benefits (still only running totals, which now also cover land, grants and what the government buys)
- [x] Per-city prices for local services
  - Later: done in piece 4.
- [ ] Set labor tier per recipe (still assigned by product tier)

### Piece 2: AI corporations
- [x] Several companies share one realm: the tick runs every company, then clears households once
- [x] Computer-run companies seeded per domain, as blocks of buildings, with their own books, hires and tax
- [x] Households buy from every seller by lowest landed cost (2% tie band, 60% cap per seller per city)
- [x] Rivals adjust asks monthly and add or close buildings (monthly since the cost-pricing change); owners refinance one that runs dry
- [x] Storable output stops at two weeks of unsold stock; consumer prices follow offered against wanted
- [x] Sandbox: Rivals view, seller shares on product sheet, compact saves
- [x] Rivals make raw and intermediate goods too, sized down the whole chain and spread over the cities
- [x] Company-to-company sales clear together, cheapest ask first; prices follow offered against wanted
- [x] Player sets weeks of unsold stock to hold per product (default 2, up to 26)
- [x] Ship-to-home cost on goods sold straight to households: parcel fee and pick-and-pack hours per m3
- [x] Overstaffing loses output faster for cheaper labor; overhead surcharge and reduced labor value only above the Complexity cap
- [x] Input par set per building type
  - Later: stores, cafés, restaurants and filling stations hold stock targets instead ("Stock targets and automatic stocking").
- [x] Stored non-household inputs are bought straight from other companies' spare stock (cash moves buyer to seller), best value first
- [x] Max price and min Q per input for each building type, with an exception when the limits leave a building short
- [x] No outside buyer or anonymous seller for a stored product that companies in the realm make and use; only real companies, then imports
- [x] Market price is what a product really sold for, restated at standard quality (asks stand in when nothing changed hands)
- [x] Rivals price each product from full cost plus a fixed return (6% after tax), make at most Q60, and grow or shrink monthly with their sales
  - Later: the return was raised and is adjusted per product, and the Q60 cap gave way to a quality gap sized per product (piece 3 and "Combined game and balance").
- [x] Rivals that make their own input buy it from a company offering better value (a player wins at equal value) and shrink their own stage
- [x] A rival enters a product nobody else makes two game years after a player first sells it (25% of the player's capacity, then its usual growth)
- [x] Every product a rival makes is priced from real sales; products nobody in the realm uses still sell to the outside book
- [x] Asset-light services give a large return on a quality edge once a rival sets the price (K2 34%); revisit with the progression slice
  - Later: covered by the calibration of every product ("Live operations", last line).
- [x] Household goods used as inputs are bought from their makers' real offers
- [ ] The exchange and import desk are not limited by real supply
  - The exchange sells only goods that companies in the realm do not both make and use. The import desk has no limit.
- [x] Standalone returns now range widely by market; revisit once rivals price and expand more smoothly
  - Later: covered by the same calibration.
- [x] Rivals pay dividends or reinvest (they hoard cash today)
  - Later: done. They pay down their credit line and pay dividends ("Capital markets core", stage C).
### Piece 3: retail merchandise, foot traffic and brand
- [x] Stores (C3 to C7) are no longer household products: a store-batch is shelf space, and a store resells the household goods its format carries (`src/data/retail.ts`)
- [x] Stores buy goods from their makers through real offers, under the same max price and min Q limits as any input; scarce stock is shared pro rata
- [x] Shelf price per good: the going price by default, a markup on cost, or a fixed price (`setShelf`, published for the next cycle)
- [x] Households shop by income group: affordability gate, price for the quality as the group values it, foot traffic (shelf space, store quality, marketing)
- [x] Hard price limit per product above the going price for the quality (`PRICE_CURVES`), softened but never lifted by store staff
- [x] Direct-to-household sales by makers cost 30% of the sale plus parcels and freight, and reach 15% of each group (`setDirect`)
- [x] Marketing: a weekly ad budget buys C1 campaigns, remembered with 10% weekly fade; lifts the seller's foot traffic and the good's share of the need (`setMarketing`)
- [x] Computer-run stores price each unit at cost plus its share of the store's running cost and return, and will not stock goods far above market
- [x] Stores use power, packaging and services only for shelf space that sold; store screens under OPS > PRICES and STOCK
- [x] A store that cannot pay for its stock raises a CFO warning; test companies budget 1.5x the shelf stock cost before building a store
- [x] Rivals make goods 5 quality points below a player's building (K.aiQualityGap) instead of a flat Q60 cap, which had pushed rival prices 10 to 20% above reference
- [x] City labor limit (Drenin, 2026-12-30): wages climb steeply as a city's tier runs out (`K.wageScarcity`); rival makers of shippable goods move and grow toward the cheapest city (`moveToCheaperLabor`, `cheapestCity`); the realm is seeded already settled. City wages stay within about 2% of each other (were 25% apart). Rival target return raised 6% to 9%: median standalone return 10.0%, range -3.5% to 26.6% over half the catalog
- [x] Population arrives and leaves with each company's growth toward its Complexity cap; shrinks on freeze (Drenin, 2026-12-30). `src/engine/population.ts`: `K.popPerCu` people per Complexity point in use, at most `K.popMaxWeeklyChange` 2% a week, every city and tier scaled alike, leavers taken from the jobless. `standIns` sizes the realm for other players' companies to test waves: 500 joining then leaving moves wages and prices under 1%
- [ ] Stand-in companies add people and demand but do not hire or sell. Since then a realm can hold many player companies ("Multiplayer server"), but the wave test was not repeated with them
- [x] Wages react to what workers can buy locally, most for degreed workers (Drenin, 2026-12-30). Measured and wired: `basketGap` per city and tier is the smoothed share of a tier's shopping that went unmet (missing or priced out); `K.wageBasketSens` adds to wages above `K.basketGapNormal` 5%. Switched on at [0.25, 0.5, 0.8] (coordinator's call, Drenin can change it); median standalone return 9.6%, range -3.6% to 25.7%. Measured: normal cities run 0.1 to 3%, a town stripped of shops and services 59/64/67%. Proposed [0.25, 0.5, 0.8]
- [x] After that change services earn a median 20.7% a year alone (was 11.8%) and household goods makers 20 to 38%, against a 10% target; market prices rest 5 to 20% above reference. Needs a rebalance of rival pricing
  - Later: done by the calibration to `K.playerTargetReturn` ("Combined game and balance", "Live operations").
- [x] Build preview subtracts a service's idle capacity and unsold work before promising sales for another site
- [x] A weak demand exception shows the price and Employees controls directly under it
- [x] Services pay for inputs only on work that sells (Drenin's decision): the inputs of unsold work carry over to next week (`GameState.wip`), wages and upkeep are paid in full
- [ ] Retail companies still run about 1% under break-even: their marketing and salon arms waste unsold capacity (older issue, not the stores)
- [ ] Marketing covers stored household goods only; services and computer-run companies do not advertise yet
- [x] Skilled labor softening a high price uses the store's staffing stance as a stand-in until progression
  - Later: done: it uses the workforce skill that industry experience sets (`priceRelief`).
- [x] The standalone bot picks a store's city by wages, not by local demand; small towns leave specialist stores half empty
  - Later: bots pick the city with the best estimated return (`bestCityFor`).
### Piece 4: land, nodes and freight carriers (land, air, sea legs; no delivery delay)
- [x] Buyer pays freight by distance on every purchase (makers, stores), capitalized into stock cost; offers ranked and limited on delivered price (`src/engine/freight.ts`, `inputOffers(s, id, city)`)
- [x] Freight fee $1 per m3 per km, capped at 8% of value per 100 km for bulky goods; exchange 60 km and import desk 120 km away
- [x] Rivals site and price with freight (`unitSiteCost` = labor + inbound + outbound freight); realm seeded settled
- [x] Local services priced city by city (`market.cityPrice`, `policy.cityAsk`, `priceIn`)
- [x] Build estimate counts inbound freight and the discount needed to match nearer makers; buying card shows delivered price and freight
- [ ] General-labor wages differ by city again (about 1.4x) because bulky goods stay near customers; skilled and degreed converge
- [x] Stock has a city (`invAt`, `placeOf`): it sits where it was made or where the ordering building type mainly runs; using or selling it elsewhere takes the nearest pile and pays freight; a seller's offer is split by the city it ships from
- [x] Each product has its own freight rate per km (`freightRatePerKm`), shown on the build sheet
- [x] Services can be priced per city by the player (`setCityAskOffset`); products have one price across the realm (Drenin's rule)
- [x] A selling price can be a fixed dollar amount (`setAskPrice`)
- [x] Going price counts what makers used themselves at their ask; rivals price on the realm's real run rate per good (`market.runRate`, floor 60%); a player within 1% of a rival's own value counts as equal (`playerTieEdge`)
- [x] A computer-run buyer fills a player's offer first among offers within the tie band, instead of sharing the order by stock size (a one-building player got about 3%). Goods sold to businesses now earn a lone player 7 to 13%
- [x] Half-catalog median is 13.3%, above the 10% target: household goods 14 to 19%, stores and services 15 to 28%; K1 1.4%, F11 5.3%
  - Later: recalibrated since ("Combined game and balance", "Live operations").
- [ ] Purchases for a building type land in its main city only; stores in other cities pay freight to bring stock over
- [x] Freight carriers as companies (`src/engine/carriers.ts`, `src/data/transport.ts`): every freight payment goes into the realm's freight book and is paid out each week to the Logistics Depots (M28) that had capacity, cheapest for the quality first, each in proportion to its ask; the public carrier takes what is left at 5% over the base rate. Shippers' cash out equals carriers' cash in plus the public carrier's take
- [x] Freight price level (`haul.index`): published each week from what carriers really charged the week before; bounded by the public carrier's rate
- [x] Sea and air lanes between specific cities (`openLane`, `closeLane`, `laneQuote`): sea only between coastal cities, air between any two; a lane too short to beat a truck cannot be opened; owner earns the fees on its legs up to the lane's room, pays 60% of them in running costs, and writes the lane off over 10 years
- [x] Multi-leg routes (`src/engine/routes.ts`): cheapest chain of truck, sea and air legs per product, each leg paid; tables rebuilt only when a lane opens or closes; no delivery delay by any mode
- [x] While a link's lanes are too small for its traffic, shippers pay a price between truck and lane by the share the lanes can carry (published for the next week)
- [x] Computer-run carriers add depots while the public carrier hauls too much, and open or extend the lane with the most traffic waiting (`carrierStep`)
- [x] MKTS > FREIGHT screen: who carried last week's freight, our carrier's price against the public carrier, routes by city pair, lane quotes and our lanes
- [x] Port and airport buildings: today a lane's price includes its terminals; which cities are coastal comes from the map (within a quarter of its width from an edge)
  - Later: done in stage C2 of "Land and districts": a lane no longer includes its terminals.
- [ ] Lanes still add no Complexity (company ports and airfields do) and need no Employees or fuel; their running cost is a flat share of fees that leaves the realm
- [ ] Lane owners cannot set their own tariff; a lane's price is a fixed share of the truck rate
- [ ] Carrier quality only decides who gets work first; it does not earn a higher fee
- [x] Land, districts and nodes inside a city (owned by nobody yet)
  - Later: done in "Land and districts". Neighborhood nodes are not built.
### Piece 5: physical rules
All of it lives in `src/engine/physical.ts`, with numbers in `constants.ts` under "physical rules" and tests under "physical rules: ..." in `tests/engine.test.ts`.
- [x] Crops take their growth time: a farm tends every week, the crop sits in the ground (its cost stays in inventory) and reaches stock as one harvest (`growCrop`, `Facility.crop`). Computer-run blocks stand for many farms sown in turn, so they harvest every week, each lot one growth time after it was sown, and open the game already sown
- [x] A farm sows against its unsold stock plus what is already in the ground (`cropRoom`), so a strong season is not read as a glut
- [x] Soil: work wears it (see the 10-year rule below), it is the fertility share of crop quality, chemicals and farm labor hold it at a level the farm sets under a weekly spend cap (`setSoilCare`, `tendSoil`), and fields rested in winter recover a little (`winterFallow`)
- [x] Deposits: mines, wells and quarries hold a finite reserve rolled at prospecting; grade fades as it empties, the last 15% comes out slowly, an empty mine makes nothing; a new deposit is prospected for 25% of the building's price over 4 weeks (`prospect`, by hand or by itself); the deposit's cost is written down as it is dug
  - Later: new mines start from land surveys, and the realm never runs out of minerals ("Land and districts", stage B). A mine that stands can still prospect under itself.
- [x] Forests and fishing grounds grow back a normal week's take each week: a bigger crew runs the stock down
- [x] Power: households want more in summer and winter (`K.powerSeasonDemand`); a plant's peaker reserve adds 30% output above a price the owner sets, at 1.6x the fuel on the extra (`setPeaker`); unsold power is never carried over (a plant only burns gas for power that sells)
- [x] Computer-run companies live under the same rules: they hold their soil with bought chemicals, prospect in good time and run peakers when the city price passes their ask; the realm is seeded with makers of farm chemicals
- [x] Balance: soil upkeep (about 1.5% of a farm's revenue) and the next deposit (about 2% of a mine's build cost a year) are counted in the solver and in the build estimate; lone farms earn 9 to 12%, lone mines 10 to 11%, a lone power plant 9%
- [x] Farms keep their machines (Drenin, 2026-12-30, after trying farms without them: "can we add machines back in for farms so they have a form of depreciation as well"): crop farms run on the shared machine code like every building. The no-machinery variant stays as a switch, `K.farmsHaveNoMachines` (off): no machines to buy or repair, build price without the machine set, machinery share of quality spread over the rest (`usesMachines`, `buildCostCents`, `qualityWeightsOf`)
- [x] Soil is the farm's wearing asset: completely neglected it goes from the grade the land was found at to nothing in 10 years of full work (`K.soilLifeYears`; 0 gives the catalog's wear per harvest), with no floor. Quality falls all the way; the harvest stays full until the soil is truly at nothing and then is cut to 60%, never stopped (`K.deadSoilYield`; 1 gives the PRD's quality-only rule). This replaces the machine-curve yield rule built earlier the same evening
- [x] Balance for the above: the solver counts machine upkeep, soil upkeep and the money tied up in a growing crop (`cropCarryShare`), which lowers a farm's water, power and fuel. Lone farms earn 9 to 11% a year in years 2 to 5 (first year 5 to 8%), no overdraft
- [x] Climate regions per crop, prospecting land before building, and cities that shrink when their jobs go: done in "Land and districts"
- [ ] Regional grid clearing between cities, fixed capacity contracts and a solar/wind plant variant are not built; power still sells only in the plant's own city to households and to any company
- [ ] The realm opens just after winter, so crop prices start a few percent high until the first spring harvests arrive
- [ ] An upgraded mine keeps its old deposit and simply empties it faster; a worked-out deposit's remaining book value is not written off

### Machines as products (Drenin, 2026-12-30)
- [x] Machines and repair parts are units of the recipe's equipment product, bought from real offers with freight (`buyEquipment`, `machineQuote`); extra machines are capitalized, parts are expensed
- [x] Each building keeps its installed machine quality (`machineQ`, standard Q50); machines' share of product quality = grade x wear curve (`machineContribution`, K.machineGradePerPoint 0.01)
  - Later: machines are no part of product quality any more ("Machines, third pass"), and `machineContribution` is gone.
- [x] Worn machines break below the upkeep level and working machines cap worked hours; a normal set carries the normal crew (`workingMachines`, `machineHoursCap`, `staffedPct`)
- [x] Per-building machine target quality and max price (`setMachineLimits`), shown with broken machines and hours carried on the building screen
- [x] A new building still comes with standard Q50 machines inside the build price; they are not bought from offers
  - Later: done in "Machines, second pass": the building goes up without machines.
- [ ] Computer-run companies still pay upkeep as cash and do not buy real machines, so a player who makes machinery has no customers among them yet. Other players' companies do buy them
- [x] Enterprise SaaS as a weekly top-up to an office's computers (Drenin: a top-up, not a replacement)
  - Later: done in "Machines, second pass" (`setSaas`).
- [x] "Where to build" view: demand, supply, gap, price, wage, free labor and return by city and by product
  - Later: done in the next section.


## Where to build
- [x] `buildBrief(s, id)` (src/engine/brief.ts): per city what homes want, what makers there can make, going price, wage and free people of the building's labor tier, estimated return; realm totals for household demand, business use and capacity; room left for a newcomer
- [x] Build sheet compares the cities in one table; build list ranks every product for one picked city and shows a supply column
- [ ] Business use is known realm-wide only, so a city's share of it is spread by household demand
- [ ] Stores show no demand or supply figure (their demand is the goods they carry)

## Machines, second pass (Drenin 2026-12-30)
- [x] Each machine wears and is repaired on its own (`Facility.machines`: groups of count, quality, condition); the building shows the pooled average (`poolMachines`)
- [x] Player buildings go up without machines: the build price is the shell (`shellCost`), and `Facility.machineWant` says how many to hold (`setMachineWant`); bought at the week's close within the building's target quality and max price
- [x] Build estimate shows machines as an expected cost at the cheapest machine on offer (`equipmentQuote`)
- [x] Exception and in-place control when a building holds fewer machines than a normal crew needs
- [x] A building with no machines hires and pays nobody (`staffPctOf`)
- [x] `sellMachine`: most worn first, for K.machineResale 50% of cost times condition; the shortfall is a loss on disposal
  - Later: a machine fetches its market price at its quality, less a dealer's fee (`tradeInValue`). `K.machineResale` is not used any more.
- [ ] Rivals still come with pooled machines and pay upkeep in cash
- [x] Enterprise SaaS as a top-up for buildings that run on computers (T9/T10): `setSaas` percent, at most K.saasMaxTopUp 50% more hours than the working computers carry; seats (T13) rented weekly only for hours the computers cannot carry, expensed as upkeep

## Machines, third pass (Drenin 2026-12-31)

Later: "Machines on one number" folded condition into quality. `K.machineExpiryWarn` and `K.machineRatedCondition` of this section are not used any more.

- [x] Life unchanged (K.wearPerShiftTick, 250 weeks neglected); wear speeds up as a machine runs down (`wearRateAt`, K.wearAccel 2); at nothing it expires, leaves the building and its remaining cost is written off; warning below K.machineExpiryWarn
- [x] A machine's quality sets the hours it carries (`machineHours`: grade x condition / K.machineRatedCondition) and is no part of product quality (the recipes' machinery share counts as fixed K.machineQualityFixed; spreading it over inputs collapsed quality down the chain)
- [x] The exchange's machines gain K.machineProgressPerYear 2% quality a year
- [x] Own five-year write-down per machine group (K.machineDepreciationTicks), shell stays on twenty years
- [x] Building sales and the borrowing limit use `marketValue` (shell at cost less age, floor K.shellResidual; machines at resale value)
- [ ] Rivals keep pooled machines on the twenty-year clock. (The other half, that a well-kept machine never ended, is done: upkeep undoes only a part of the wear)

## Slice 3: progression (skills, learning, the growing cap, reset)

Decisions: Drenin's "Prestiging, Liquidation & Reset Arc" file (not in this repository) as amended on 2026-12-29 and 2026-12-30. Every number is a stand-in in `src/data/constants.ts`.

- [x] Founder with three management spans (workforce, footprint, vertical), kept across companies (`src/engine/skills.ts`)
- [x] Monthly learning by load against the cap: a trickle when coasting, full from 95%, slower at higher levels; each span grows with the load the company actually carries (`src/engine/progression.ts`)
- [x] The Complexity cap grows with the founder: each span carries its own kind of load
- [x] Industry expertise sets workforce skill, which feeds product quality, the build estimate and how far store staff soften a high price
- [x] A financial company's capital fit is fixed instead of rolled like land
- [x] Reset at any time: wind-up at floor values, debts paid in order, exit tax on what the run earned, new company in the same realm
- [x] Bonus only if the company reached its cap; sized by skill growth relative to the start of the run; cash given up lifts it by up to 20%; spread over the spans with diminishing returns; taper kept as a setting, off
- [x] `npm run playtest:reset`: founders over decades with and without resets
- [x] Plain test panel under ME (the real skills and reset screens are not designed)
  - Later: replaced by the designed SKILLS and RESET screens ("Missing screens").
- [ ] Wind-up over four weeks with other companies bidding (needs other players or bidding rivals)
- [x] Degrees: done in "Experience and study by industry"
- [ ] Process study and Specialist careers (executives: see their own section)
- [ ] Learning that cuts hours per unit (parked on the idea board)
- [x] Rebalance the three kinds of load: a building 2, an Employee 4, each further product 2, so load follows the size of the company and staffing gives fine control
  - Later: the three loads were set again in "What each span carries".

### Pacing (Drenin, 2026-12-30): a month to the cap and a week held there, then reset; staying must earn less
- [x] Within one company a span learns slower the more it has grown there (`fatigueAt`, K.runFatigueHalf 0.2, power 2); a reset clears it
- [x] Gains are in levels (K.skillBaseMonthly 0.6), so they are a smaller share of a higher level; slowing by level kept as a setting, off
- [x] Learning concentrates near the cap (K.strainPower 6, floor 2%)
- [x] Bonus needs 28 weeks (one real week) at 95% of the cap or more (K.resetGateWeeks)
  - Later: no time at the cap is needed any more (`K.resetGateWeeks` 0).
- [x] Starting cap 12 (K.cuCap): about what the starting money can build in the first weeks; K.popPerCu 25 keeps 300 people per full company
  - Later: both numbers changed in "What each span carries".
- [x] Wind-up pays market value for buildings (K.resetAssetFloor 1)
- [x] Admin surcharge stops growing at four times the cap, so no load can overflow the books
- [x] `rideCap` bot wrapper and `npm run playtest:reset [realMonths]`: on the combined game the bot resets at months 2.3, 3.6 and 4.3; after five months its skills are at 174% of a new founder's against 144% for one who stays
- [ ] The first company takes the cautious bot 2.3 months, not 1; at that time later companies took 3 to 5 weeks each rather than two months
  - Later: measured again with more starting money ("Experience and study by industry"). A full month is still not reached.

### What each span carries (Drenin, 2026-12-31): five buildings to start, wide is discounted, tall is costly
- [x] Vertical: each further production step the company runs (the product's tier: farm or mine, utility, materials, finished goods, store or office) adds K.cuPerExtraKind 8; a further product inside a step adds K.cuPerExtraRecipe 1.5
- [x] Footprint: a building weighs K.cuPerSite 3; every repeat of one type weighs half (K.cuSiteRepeat), in any city
- [x] Workforce: K.cuPerFte 3 per Employee, no discount; carries more buildings or bigger ones
- [x] Unrelated industries multiply the whole load by 5% each (K.cuSectorPenalty, was 15%), since a chain already pays for its steps
- [x] Starting cap 28 (K.cuCap), K.popPerCu 11: five cafes 75%, five supermarkets 96%, food plant + supermarket 83%, farm + plant + supermarket 130%
- [x] Starting money $500k with $450k put into the company (was $400k / $350k); a reset still puts in only the founder's own cash
  - Later: $700k and $640k ("Experience and study by industry").
- [x] `playtest:reset 5`: first bonus at month 2.3 with $500k (3.3 with $400k, 1.6 with $700k, 1.5 with $800k)
- [ ] Make or buy by bot over ten years: buying wins for groceries, making wins for coffee into cafes; the bots stop at their return hurdle, not at the cap

### Entry tax on money put into a company (Drenin, 2026-12-31)
- [x] `entryTax` / `takeEntryTax` / `entryFree`: everything a founder puts in over a company's life is counted (`run.putIn`); above the restart allowance it pays the exit tax curve, wherever the money came from
- [x] Routes covered: deposits, new shares in the founder's own listed company, the cash put in at a reset; the founding deposit counts toward the allowance
- [x] Free: the allowance, the restart grant, and cash that has just passed an exit tax (`run.freeIn`); buying other companies' shares and bonds is untouched
- [x] Money taken out as a dividend and put back counts again
- [x] The put-cash-in window shows the tax and how much may still go in free
- [x] Not a route today: paying company debt from personal money. If one is added it must go through `takeEntryTax`
  - Later: it exists now, when an absent player's company freezes. By Drenin's decision it is not taxed and does not count (`foundersPart` in `src/engine/freeze.ts`, `K.freezeInjectionPaysEntryTax`).
- [x] Reset and wealth screens should show the tax paid so far (`run.entryTaxPaid`); with "Design the missing game screens"
  - Later: done (`src/app/MeScreens.tsx`).

### Grant reserve (Drenin, 2027-01-01: "Make each further grant smaller and smaller and replenish over time")
- [x] Each account has its own reserve of $700k (`src/engine/grants.ts`, `account.grants`). A grant takes what it needs from it, a grant that goes back refills it, and it fills again in 30 days (`K.grantRefillTicks`)
- [x] It fills more slowly the more was drawn in the last 90 days (`K.grantForgetTicks`): twice as long after two full grants, four times after three. In the long run nobody draws much more than one full grant in 90 days
- [x] A wipe starts with the money the player gives up, and the reserve adds what is missing to $700k; the record goes on with the new founder
- [x] The reset and wipe windows show the grant, what is left and when the reserve is full again
- [x] Live app: both windows, the waiting order and ME > RESET tell the grant, what is left and when the reserve is full again, in real days; the buyback window lists the tax owed, as the dividend window did
- [x] Passing money to a friend before each reset: $30.9M a month before, at most about $0.26M a month with the reserve (`node scripts/grant-study.ts curve steady`)
- [x] Old saves start with a full reserve, less a grant that is still in the company, counted from the week it was paid
- [x] On the server the reserve is kept with the account (`game.accounts.grant_reserve`, migration 013). Before, every look at the world and every week forgot it, so each restart paid a full grant. `recallAccounts` puts it into the world, `writeWorld` writes it back
- [x] It outlives a wipe, a freeze, `reset players` and joining again as a new founder; `copy restore --keep-players` puts back what the copy had. `reset world` fills every account's reserve (`tests/reserveServer.test.ts`)
- [x] Measured through the order list and the tick job: 20 rounds of the land route in one week bring a pair $350,032, as in `node scripts/grant-study.ts week`; six rounds, one a week, $378,974
- [x] A second CLOSE COMPANY is refused while one waits, as it would close the new company (`notAfter` in `src/server/orders/registry.ts`); the same after a wipe that waits
- [x] A waiting order dies with the company it was given for (`game.orders.life`, migration 014, `Lives` in `src/db/orders.ts`): a takeover or a failure leaves the id of the company as it was, so a waiting close or wipe used to hit the next one (`tests/orphanOrders.test.ts`)
- [x] A wipe gives the full start or is refused, with the weeks until it is possible (`wipePreview`, `grantWait`); `wait`, `possibleTick` and `short` in the preview. Resets and failures are unchanged (`tests/grants.test.ts`, `tests/reserveServer.test.ts`)
- [x] A second wipe is refused while one waits
- [x] `life` in `me.company` and in the previews `reset` and `wipe`; `resetCompany` and `wipeAccount` take it back and are refused for another company (`lifeMark` in `src/db/orders.ts`, `tests/orphanOrders.test.ts`).
- [x] Live erase window: while it is not possible, what is missing, when it becomes possible in days and by the game's calendar, and the figures of that day; a waiting close or wipe that would be refused says why (`src/live/Wipe.tsx`, `wipeLines`, `startRefused`)
- [x] The operator's weekly record has a `wipe` event with the old and the new founder and the grant
- [x] The wipe preview has `grant`; the refusal of a dividend or buyback rounds the tax owed like the screens
- [x] Live app, checked against a real server: the erase window shows the preview's `grant`; what the reset and erase windows foretell is what the tick pays; a close or wipe that waits turns both buttons off, with the reason

### Taxes that could be avoided around a reset (2027-01-01)
- [x] Takeover: what the founder paid for the target's shares counts as personal money put in and pays the entry tax at the merge, from the founder's own cash (`ShareTradeQuote.entryTax`); too little cash refuses the order (since stage 18: stops it at half); the preview shows it. No new saved field: `personal.portfolio.shares[].cost` has what was paid
- [x] Dividends and buybacks: refused when less cash than the tax owed would be left (`taxOwedNow` in `src/engine/bonds.ts`), this year's tax so far included
- [x] Reset, failure and wipe: income tax on profit since the last week closed is booked before debts are paid (`unbookedTax`, `bookIncomeTax` in `src/engine/periods.ts`)
- [x] `scripts/grant-study.ts` measures each route: `node scripts/grant-study.ts buyin unpaid land`

### Restart grant on any reset (Drenin, 2026-12-31)
- [x] A chosen reset is topped up to $700k like a failure, counting personal cash, securities and tuition; the grant is owed back first at the next exit
- [x] Cash given up for a larger bonus counts as money still held, so the grant never pays for the bonus
- [x] Measured with the grant, new realm, five months: weekly resets 124% of starting skills, two weeks 146%, month 141%, two months 162%, never 148%
- [x] `WAIT=<ticks>` on the reset playtest joins a realm that has already run; at seven game years a monthly reset returns $701k, $751k, $859k
- [x] Multiplayer: money passed to another player before a reset drew a fresh grant each time. Later: limited by the grant reserve. The operator's report has a detector for it (`preResetTransfer` in `src/ops/exploits.ts`), which now gets its events
- [x] Personal securities sold and injected after a reset are still outside the exit tax; with Drenin
  - Later: closed by the entry tax, which counts personal money wherever it came from.

### Reset pacing re-measured with a founder test player (2026-12-31)
- [x] `strategies.founder`: builds only what fits under the cap, one project at a time, keeps a month of materials and wages in cash; with `rideCap(..., false)` it takes on extra crew only where that reaches the edge
- [x] `npm run playtest:reset -- [never|hold|ticks] [months] [span]` runs one founder and one reset policy
- [x] Cause of the day-two cap: the cap holds about 3.6 median buildings (load 7.8 each, about $42k per load unit), $640k buys three, and 30% extra crew covers the rest; the old manager bot also spent its last cash on buildings and starved
- [x] New founder, five months: never resets 148% of starting skills; resets every week 114%, two weeks 128%, month 143% with speed x1.19, two months 149% with speed x1.21
- [x] Veteran with the restart allowance and no bonus speed: twice the cap ($1.31M) reaches it in 0.9 months, four times ($2.44M) in 1.9 months, neither wound up
- [ ] First climb takes days, not three weeks: needs a larger starting cap or less starting money (Drenin's numbers), recommendation sent
- [ ] Balance: a novice founder's build estimates are under 9% a year for all but one product; a store's estimate is far above what it earns (C4: $2,479 a week estimated, a small loss earned); first-year depreciation runs at twice the estimate
  - Later: build estimates were matched to the books ("Missing screens") and prices were calibrated again. The novice case was not measured again.

### Reset at any time, and an exit tax back to a moderate start (Drenin, 2026-12-31)
- [x] The bonus no longer needs time at the cap (K.resetGateWeeks 0, kept as a reserve setting): it follows skill growth, which is slow away from the cap
- [x] A reset rests a span only as far as it has grown since it last rested (`restAt`, K.resetRestHalf 0.08), so resetting often clears little of the slowdown
- [x] Exit tax on the cash a founder would hold after the reset, their own included (`exitTax`, `exitKeep`): free up to $700k x (cap growth)^0.9 (`restartAllowance`), then $180k x (excess / $1M)^0.4; $2M keeps $0.9M, $5M $1.0M, $20M $1.3M
- [x] Cash that passed an exit is not taxed again (`founder.taxedCash`); a failure and a takeover are exits too
- [x] ME > RESET, SKILLS and the closing window follow these rules: no weeks-held figures while K.resetGateWeeks is 0, the tax on all the cash held with the part kept free, and how much slowdown a reset clears per span (`resetView.rest`)
- [x] Measured over six months: a new founder resetting every week ends at 112% of a new founder's skills, every month 124%, after a week held at the cap 148%; a founder with $50M who buys to the cap gained 251% by resetting weekly before, and is now taxed to about $1.3M at the first exit
- [x] Not closed: cash parked in other companies' shares and bonds is outside the tax; options are with Drenin
  - Later: still outside the exit tax until they are sold, but the entry tax catches the money on its way into a company.
- [ ] The manager bot fails with a veteran's cap and cash, so veteran climb times are not measured

### Experience and study by industry (Drenin, 2026-12-31): one level per industry, earned by running and bought by study
- [x] One number per industry (`founder.expertise`): earned by running a company there, slower at each level, and added to in set chunks by study
- [x] It sets workforce skill as before and now takes load off that industry's Employees and buildings: 40% x level / (level + 20) (`reliefAt`); production steps are not discounted
- [x] The industry known best counts in full, each further one 60% of the one before (K.educationFocus); whoever is ahead in levels ranks first
- [x] Degrees, once per industry, paid from the founder's own cash, one course at a time (`K.courses`): Certificate $15k / 12 weeks / +3 levels, Bachelor's $60k / 48 weeks / +9 (no certificate needed), Advanced $150k / 96 weeks / +15 (needs the bachelor's)
- [x] Continuing education after the advanced degree, repeatable (`K.continuing`): 12 weeks, +4 levels, $100k rising 25% with every one taken in any industry
- [x] $60k kept back at the start (Drenin): four certificates or a bachelor's
- [x] Starting money $700k, $640k into the company (Drenin, 2026-12-31): first bonus at month 1.6 (cap reached at 0.6), next cap 2.6 months after the reset; after five months a resetter is at 161% of a new founder's skills, a stayer at 148%
- [ ] At $700k the manager bot ends ten years behind the cafe chain bot; the test that compares them is pinned to the old starting money
- [x] `enroll` takes tuition at once; `studyStep` runs each week whatever happens to the company; a reset keeps courses and a course under way
- [x] All recipes stay open; no recipe study
- [ ] Not built: a little from related fields, employer-paid tuition, city education, bank and REIT clearances
- [x] The securities course that clears a founder to go public (`K.securitiesCourse`), and explanations of the statement lines (`src/help/pages/fin.ts`)

## Machines on one number (Drenin 2026-12-31)
- [x] One quality per machine sets hours (`machineHoursAt`), wear (`wearRateAt`, slower above standard), worth and breaking at nothing; old saves fold grade x condition into it
- [x] Upkeep (the building's `maintFloor`, now effort 0 to 1) undoes at most K.machineUpkeepMaxUndo of a week's wear; parts cost K.machineRepairCostShare of the wear undone
- [x] Replace: `replaceMachines` (weakest first, at the close) and `setReplaceBelow` (automatic, default K.machineReplaceBelow); the old machine goes only when a better one was bought within the building's limits
- [x] Worth: `tradeInValue` = the market's price at that quality (lower of the going price and the import rule) less K.machineTradeInFee; used for trade-in, sale, building sale and lending
- [x] Machines below standard are priced for the work left in them (`machineWorkLeft` in `qualityMult`); the import desk's basic machine too
- [ ] Machines above standard keep the ordinary quality premium, which is cheap for the hours and life they add; rivals keep pooled machines

## Combined game and balance (2026-12-31)
- [x] Transport, progression and physical rules merged with the machine rules; 115 tests
- [x] Rival quality gap sized per product (`rivalQualityGap`, K.aiQualityEdge)
- [x] Per-product rival pricing calibrated to K.playerTargetReturn (`npm run gen:returns`, src/data/rivalReturns.ts): 88 products, median 9.9%, 76 within 2 points
  - Later: 95 products, every one but Freight Capacity (M28).
- [x] Market value counts a mine's remaining deposit, a farm's soil (`landFactor`) and freight lanes (`laneWorth`)
- [ ] A new realm opens at reference prices and climbs to the settled level over about eight weeks; seed it settled
- [x] Car dealerships and two tech services still earn well over target; two store formats lose money for the standalone bot
  - Later: covered by the calibration in "Live operations".

## Building upgrades (2026-12-31)
- [x] Slots that come with expansion (1, +1 per 2 levels, at most 4); install, swap and removal take 4 weeks (src/data/features.ts)
- [x] Ship to home (needed to sell direct), extra machine room (1.5x without, 3x with), store signage (more foot traffic, `FEATURE_RULES.signageLift`)
- [x] Upgrades scale with the building: cost is a share of the shell, and each expansion costs that share more
- [x] Upgrades panel on the building page; 119 tests
- [ ] Computer-run companies pay nothing for upgrades
- [x] Control station, computerization, AI integration, special menu (measured with and without; none is always right); 122 tests
- [ ] More upgrades: private label, cold storage, loading dock, signage for local services

## Slice: capital markets core (docs/plans/capital-markets.md)
Stage A: credit rating and rating-driven borrowing
- [x] Every company, player and computer-run, is rated AAA to CCC each month on debt, interest cover, cash and profit (`src/engine/credit.ts`, tuning in `src/data/finance.ts`)
- [x] The rating sets the credit line's rate and size; BBB equals the terms from before ratings, to the cent
- [x] An overdraft, an unpaid prior-year tax bill over 2% of assets and a Government Tax Loan each cost grades; tax owed is kept as a monthly line
- [x] New companies hold a provisional BBB for two years; scoring them on their opening losses starved sound start-ups of working credit
- [x] Computer-run companies pay their yearly tax before it costs them a grade
- [x] `creditView` and `ratingOf` for a later screen; the player's CFO reports each rating change with its main cause; 141 tests
- [x] Rating on the Finance screen (test panel), and the App's three credit line rate labels show the rated rate
  - Later: both are on the designed FUNDING screen.

Stage B: bonds and the investor pool
- [x] Investor pool: opens with six weeks of household saving, takes in 10% of saving each week, returns what is over twelve weeks' worth each quarter (`src/engine/capital.ts`)
- [x] Five and ten year bonds (`src/engine/bonds.ts`): the coupon floor comes from the rating, demand from rating, coupon and company size; issue, weekly interest, quarterly coupon, early repayment, maturity
- [x] Unpaid prior-year tax or a tax loan halves what investors buy at once, and the coupon floor rises as the rating falls
- [x] Bonds and the credit line share one debt cap; owners are not paid when that would break it, at B or below, or with bond money overdue
- [x] A missed bond payment, or an overdraft over 5% of assets for eight weeks, is a default: rated D, no new credit, back to CCC after four clean weeks. The CFO warns ahead of an overdraft default and an uncovered maturity
- [x] Founders buy and sell other companies' bonds from personal cash at a spread that makes every quick round trip lose (`src/engine/brokerage.ts`)
- [x] Computer-run companies sell bonds for growth their cash cannot pay
- [x] A reset pays bondholders after secured debt and tax; holders lose what is missing
- [x] Every week checks that bonds, pool, portfolio and ledgers agree to the cent (`assertCapitalConserved`)
- [x] Bond and pool test panels; bonds have their own balance sheet row
  - Later: replaced by the designed screens ("Missing screens").

Stage C: shares, IPO, dividends, brokerage, reset settlement
- [x] Every company has a listing and a live fair value: half what its operating assets ordinarily earn, half its own earnings, both at the return its rating asks, plus net cash (`src/engine/shares.ts`)
- [x] Founders buy and sell shares of computer-run companies from personal cash, up to 10% of a company a week; every round trip and pump attempt loses
- [x] Computer-run companies pay down their credit line and pay dividends quarterly; owner refinancing is a rights issue and is refused a third time in two years
- [x] Going public: two years of books, BBB, a value of at least the money a founder puts in at the start (`F.ipoMinValue`), four profitable quarters, no tax loan, and the paid securities course (in Financial Services on the course list). Later issues, founder sales, buybacks, pro-rata dividends and injections for shares
- [x] A company in default has four weeks to recover, then is wound up: rivals pass to a successor (`src/engine/insolvency.ts`), the player is reset without a bonus
- [x] A government grant tops a failed founder up to the $700,000 everyone starts with, less cash, securities and all tuition paid; it cannot be paid out and goes back at the next exit
- [x] Reset pays lenders, tax, bondholders, then every shareholder; income realised on own securities joins the exit tax; the player's freight lanes are sold too (they were left behind before)
- [x] Computer-run companies are rated on their figures from the start, which closes the free gain on their early bonds
- [x] Share prices retuned: a typical rival share held 5 to 10 years returns about 10% a year with dividends, above bonds, and no calendar strategy beats holding (tests C17, C18)
- [x] Plain test panel: rating, bonds, listing and share actions under FIN, CREDIT; course, portfolio, market and investor fund under ME
  - Later: the panel (`Capital.tsx`) is gone. FIN, FUNDING and the ME screens took its place ("Missing screens").
- [ ] Retail and some tech rivals earn too little for any share price to give a fair return
- [x] Final design of the share, portfolio, listing and reset-settlement screens
  - Later: done in "Missing screens".
- [x] Joined with land and districts: land, plots and terminals count for credit, share value and wind-ups; a failed carrier's terminals go to its successor
- [ ] Rivals earn about 5% on their assets now that they pay rent, so their shares return 6% to 7% a year, not the 10% asked for
  - Later: `F.assetReturn` was raised, and test C17 now checks for 8% to 11% a year (its title still says 6%).

Stage T: takeovers and revised share rules (plan, section 16)
- [x] At most 10% of a company bought per week, in place of the 20% limit; selling is not limited
- [x] A founder can sell past half, after a warning
- [x] Whoever passes half buys out everyone else (`src/engine/takeover.ts`): paid from cash, credit line, then a five-year loan; all assets, debts, bonds and taxes merge; preview and confirmation first
- [x] A founder whose company is bought is paid and starts again by the ordinary reset (at that time in the engine and tests only)
  - Later: another player can trigger it by buying more than half of the shares (`closeSale`, "Multiplayer server").
- [x] Buybacks are tender offers: a higher premium brings in more shares
- [x] Share panels show the weekly allowance, control warning, takeover preview, takeover loan and tender offer
- [x] One player may own at most 5% of a computer-run company (`F.aiOwnershipCap`); the buy form shows the limit and the room left; larger holdings are never sold by force
- [x] Computer-run companies cannot be taken over; the merge code stays for takeovers between players, tested with a stand-in player company
- [x] Test that only the investor pool and the player ever hold shares or bonds
  - Later: players' companies may hold bonds too (stage 17), and the government holds what it takes over from frozen companies. Computer-run companies still hold neither.
- [ ] Owner to decide: overhead above the Complexity cap ruins an ordinary founder who takes over a company as large as the computer-run ones (matters once players can buy each other)
- [ ] Owner to decide: whether computer-run companies may take over players (`F.aiTakeovers`, off; trigger not built)

### Stage 17: shares on demand, parts of a share, share-for-share takeovers, bond offers (plan section 17)
- [x] Computer-run companies sell new shares when investors have none left, only for growth or debt, at most 1% a week
- [x] Shares are counted in thousandths; old saves are converted; the order form takes an amount of money or a number of shares
- [x] A takeover pays only the other founder in cash; every other share becomes shares of the buyer's company at equal value
- [x] New bonds are offers that sell next week: investors first, then standing orders of players' companies; unsold parts stay until withdrawn
- [x] Companies hold bonds (`bondsHeld`, `bondIncome`), sell them, lose on defaults, and cannot lend in circles (`src/engine/offers.ts`)
- [x] Panels for offers, automatic buying, bonds held and the new takeover preview
- [x] The founder of a bought company is paid 15% over the takeover price for their own shares (`F.controlPremium`), on its own line in the preview
- [x] Study of whether takeovers pay (`scripts/takeover-study.ts`, plan 17.8): yes with room under the Complexity cap, no for a buyer already at it
- [x] The merge carries over everything a company built by a player holds, once: land, machines with their wear and write-off, surveys, settings, freight, debts (plan 17.9; tests P1 to P6)
- [x] Before real players can buy each other: company keys of their own (every person's company is called `you`), land counts and share holdings for more than one player in a realm (plan 17.9)
  - Later: done: see Ids and "Several people in one world" in "Multiplayer server".
- [x] Decided (Drenin, 2027-01-01): a takeover no longer makes a private buyer public (stage 18)

### Stage 18: a private company that takes over a public one (plan section 18)
- [x] A public buyer as before; a private one pays every other shareholder cash at the founder's price and stays private
- [x] An order past half that a private buyer cannot pay for stops at half, and says what is missing for either way
- [x] Buybacks, new shares, conversions, successors and two buyers in one week keep to the rule (`tests/takeoverPaths.test.ts`)
- [x] Companies that an old takeover listed stay public; no change to saves
- [x] Both apps, the server's previews, help and PRD
- [x] Study of what each way costs (`scripts/buyout-study.ts`, plan 18.6)
- [x] The entry tax at the merge is in what the previews say a takeover costs, and an order whose tax the founder cannot pay stops at half, for a public and a private buyer (plan 18.8)
- [x] Nothing in shares, bonds and takeovers tells others about a private company's books (`tests/privateBooks.test.ts`, plan 18.9); the bond window says what an offer shows
- [x] Help and PRD give privacy as the first reason to stay private

### Stage 19: a warning before a takeover that can sink the buyer (plan section 19)
- [x] A forecast with its reasons and figures in the preview, for a public and a private buyer (`src/engine/takeoverWarning.ts`); it stops nothing
- [x] The server's preview works it out from the other company's published books only; both apps show it before the order
- [x] Checked whether any takeover is certain to fail: none is, so nothing is refused (plan 19.3, `tests/takeoverWarning.test.ts`)
- [x] Help, PRD and plan
- [ ] Owner to decide: whether the live app may tell the exact debt, rating and load after a takeover. Today it does not, as they give away the other company's running books

## Land and districts (docs/land-districts-plan.md)
### Stage A: land, districts, climate
- [x] Ledger accounts `land` and `rent`, on the balance sheet, income statement and building results; `upgradeSave` in the engine brings old saves up to date
- [x] Up to six districts per city, as only a coastal city has a harbor (`src/data/land.ts`, `src/engine/districts.ts`): area and base price from the city itself, one weekly price per land unit that rises with use
- [x] The land part of a building's price is a fixed amount per level taken out of its shell, so at the usual land price it costs what it did
- [x] Buy or rent, on by default; expansion takes one more footprint the same way; rent rises at most 0.5% a week
- [x] Empty plots (`buyPlot`, `sellPlot`, `build` with a `plotId`); own-holdings surcharge and use-it rule, each with a switch
- [x] Location quality is set by the district, not rolled; shops see more or fewer shoppers by district
- [x] Computer-run companies rent the land under their blocks and price it in
- [x] Climate per city, every crop suitable somewhere in realms of three cities or more; half the harvest elsewhere; rivals farm only where the crop grows; farms in old saves keep full harvests
- [x] A company reset sells the land and closes the player's freight lanes
- [x] `tests/land.test.ts`; 147 tests
### Stage B: surveys, finds, migration
- [x] Survey rounds (`src/engine/survey.ts`): 1 to 3 plots at once (`LAND.surveyPlots`; `surveyLimit` per founder, never over 5), 4 weeks, each further plot dearer (10%, 12.5%, 15%, 17.5%, 20% of build cost). One round open per company until it is reviewed: buy or rent any of the finds, the rest go to the public list
- [x] The fee is an asset until the review; a find taken carries its part into the deposit or the land, the rest is an expense (`surveys` account)
- [x] Public list: finds passed on, for 12 weeks, at the normal land price; it belongs to the realm and survives a reset. A company can offer land it bought at its own price (`askForPlot`, `buyFromCompany`); rented land cannot be sold and the year to build does not start over. The company that sold a plot cannot buy it back for less than it got; no other limit on prices. Resold empty land is taxed on the price paid or its market value, whichever is higher
- [x] A frozen company's finds are released to the list and its round closes
- [x] Minerals never run out: size and grade of a find come from one distribution (`findAverage`, `gradeAverage`), poorer while the realm digs and searches more than it needs, back to normal after; a find of 2 to 4 times normal is always possible
- [x] A building put up on unsurveyed ground and sold within a year loses the price of one search, so building to look is no way round the survey
- [x] A mine whose deposit is dug out employs nobody, the player's or a computer-run one
- [x] People follow jobs (`src/engine/migration.ts`): each week 2% of those out of work beyond a city's usual share leave, at most 0.4% of its people; half of a loss takes 63 to 75 weeks; they come back when jobs do. Only a 10% backstop is left of the old 60% minimum
- [x] `tests/survey.test.ts`, `tests/migration.test.ts`
- [ ] Mining towns keep their mines for good, since ground is the same everywhere: a town only shrinks when jobs go for another reason
- [x] The server sets `frozen` after 40 weeks away and takes it back on return (`src/server/tick/absence.ts`)
- [x] Several founders in one realm who buy each other's land (`buyOffer`, `tests/landOffers.test.ts`)
- [ ] Offers for a piece of land gathered over a week, with the highest winning
- [x] Store chains no longer run out of cash: seeds 4, 5 and 6 stay solvent for 40 years (`scripts/store-chains.ts`)
- [x] Mine and well prices recalibrated with `npm run gen:returns` after minerals stopped running out
- [x] Saves numbered 3 become 4: an old survey, paid for or returned, is one round that waits for its review, with no claim date (`upgradeFinds`)
- [ ] Test C17: `F.assetReturn` is now 0.095; confirm it passes with household classes and government buying in (not run for this check)
- [x] `priceFromCost` in `src/engine/rivals.ts` spreads freight over imports as well as purchases
### Stage C2: company ports and airfields (`src/engine/terminals.ts`, `tests/terminals.test.ts`)
- [x] `openTerminal`, `expandTerminal`, `closeTerminal`, `terminalQuote`: built on harbor or airfield land, bought, rented or from a plot; 4 weeks to build, any number of levels, crew, upkeep, write-off, property tax
- [x] They count toward Complexity, expertise, the credit limit and a reset, and their crews are hired in the city
- [x] Company terminals work first, the city's own takes the rest; computer-run carriers build toward 85% of the work and ahead of their lanes
- [x] A lane level costs $185k (was $225k) and a terminal level $210k plus about $15k of land: about 10% a year after tax each at 90% use and the usual freight price
- [x] The cities' own room doubled ($0.60 and $0.30 a week per person); over ten years on eight realms freight costs 4% less to 1% more than before terminals had limits (C1 alone: 2% to 17% more)
- [ ] Computer-run carriers never close a lane or terminal that has lost its traffic
### Later stages
- [x] C1: port and airport handling split and public terminals
### Stage D: screens and balance
- [x] Build sheet: Land block with every district of the city (price, land or rent, shoppers, return), buy or rent, climate note, building on land we hold; the button shows what is paid now (`src/app/Land.tsx`)
- [x] OPS > LAND: order a round of surveys, review its finds side by side, the public list, empty land with its weekly tax, the weeks until it returns to the city and a price to sell it at
- [x] Building page shows its land; expanding and divesting include it
- [x] MKTS > CITIES: climate, districts, minerals, port and airfield. MKTS > FREIGHT: our ports and airfields, every city's room, quote, build, expand and close; city handling fees shown apart from the public carrier
- [x] Finance: land on the balance sheet, rent on the income statement, empty land under the balance sheet
- [x] Returns recalibrated in two passes, measured on what a building really costs in its city: median 12.8% before, 10.1% after; 19, then 74 of 89 products within 2 points of 10%
- [x] The attentive bot weighs districts and renting, and no longer cuts a store's crew when shelves are partly idle (its trade follows its open shelf space); that habit was why it fell behind the copy-paste bot
- [x] C2, C6, K2 to K5, M29, T12 and T14 still return 14% to 26%: their adjustment is at the end of its range, so the range or their recipes need a look
  - Later: the calibration in "Live operations" records every calibrated product within 2 points. T14 is a lab since save 19: it sells nothing and has no return to calibrate.
- [x] The online store (C7) loses money run alone, as it did before land
  - Later: covered by the same calibration.
- [x] A screen to take empty land without a survey: in the live app (`TakeLandWindow`). The sandbox has none
- [ ] No screen to build a port or airfield on a plot, though the engine and the server take one (`plotId`)
- [ ] In a realm's first weeks the estimate has no store sales to go by, so it shows a store in a poor district earning as much as on a commercial street

## Missing screens (wealth, investing, skills, reset, funding, land, settings)
- [x] Engine: read-only views and order previews in `src/engine/screens.ts` (`tests/screens.test.ts`), checked against the real actions; company name (`renameCompany`), and `exportSave` / `importSave` for a copy of the game
- [x] UI: the eleven designed screens built on them (`kit.tsx`, `MeScreens.tsx`, `Funding.tsx`, `LandOps.tsx`, `Settings.tsx`); the plain test panels are gone
- [x] Build estimate matches the books: prices the machine a building buys first, upkeep is parts only, a store's margin comes from shelf prices and goods on offer, shelf stock counts as money tied up; prices recalibrated on real cost (267 tests)
- [x] The same screens after the capital-markets follow-ups: pieces of shares, the 5% limit, bonds on offer, bonds held and automatic buying, takeovers paid in cash to the founder and in shares to everyone else (300 tests)
- [x] Follow-up check of those screens after the rule changes: the entry tax (paid so far, still tax-free) on WEALTH, RESET and the close window, MOST for orders by amount, one decimal on base screens, automatic buying with its figures, land panels that list the week's tax and the city's price instead of a paragraph (504 tests)
- [x] Company page (`src/engine/companyView.ts`, `Company.tsx`, `tests/companyView.test.ts`): main figures in total or per share and the three statements of any listed company as of the last closed month, opened from INVEST, WEALTH and RIVALS; a private company shows only who it is (market share is left out: sales by product are not kept per month)
- [x] MKTS > RIVALS shows only what companies publish (`rivalRows` in `src/engine/companyView.ts`, `Rivals.tsx`): sales and net profit of the last 12 closed months, rating and share price, nothing for a private company; a row opens the company page, and the old sheet with sites, how busy they are, prices and live cash is gone
- [x] Market share as of the last closed month (`marketShares` and `companyShares` in `src/engine/companyView.ts`): who sold a consumer product on its PRICES sheet, with the change in points and the month's average price, a row opening the company page; the same shares on the page of every company, private ones too, whose product count now also comes from the closed month
- [x] Goods no computer-run company makes: the maker's price is steady from day one (import-parity premium, paid to the maker only), a player's sales are no longer read as a shortage, and the outside book pays a player no more than the import costs (271 tests)

## Multiplayer server
- [x] 1. Input checks and a tick that one bad order cannot break: every player order checks its arguments (`src/engine/validate.ts`) and refuses a bad one without changing anything; `tryAdvanceTick` (`src/engine/guard.ts`) runs a week on a copy, checks the books and every number, and keeps the week before if it fails; `tests/hostile.test.ts` sends hostile values to every order and fails when a new order is not on its list
- [x] 2. Fair order for purchases and a shared offer index: one ranked list of offers per product and city for all buyers (`src/engine/purchasing.ts`); players' companies buy in an order drawn from the week and their keys, ahead of the computer-run ones, which keep their fixed order; players' offers tied at equal value share the sale by what they have; the week's sales between companies are listed in `trades` on the realm, which is not saved; `node scripts/bench-tick.ts` times a tick
- [ ] 3. Many human companies in one world (split world from companies, stable company and founder ids)
  - [x] Save shape 5 for the capital-markets follow-ups: share counts in thousandths, accounts for bonds held, bond offers and takeover records, tested on a save written by the version before (shape 4), an older one (shape 2), and a round trip through the database rows
  - [x] Numbered save versions: every save carries `schema`, older ones go through the ordered `UPGRADES` list in `src/engine/migrate.ts`, newer ones are refused, and the browser keeps the old save under a backup key before an upgraded one replaces it; `tests/saves.test.ts` loads saves from before the number
  - [x] World accessors, part 1: `src/engine/realm.ts` says who is in the world and leads from any company to it (`worldOf`, `companiesOf`, `cloneWorld`); `market`, `economy`, `districts`, `company` and `carriers` read it instead of `rivals`, and `tests/realm.test.ts` keeps it so; `scripts/parity.ts` shows that a change left the game as it was
  - [x] World accessors, part 2: every other file asks `realm.ts` too (`tick`, `capital`, `shares`, `bonds`, `credit`, `owners`, `takeover`, the app); `tests/realm.test.ts` lists the few lines that may still read `rivals`; `linkRealm` ties every company to its world
  - [x] Ids: every company (`c1`), founder (`f1`) and offer of land (`o1`) has one from the world's counters, never used twice; books and records keep the id, people read `nameOf` and `nameOfId`, and `gone` keeps the names of companies that ended. A complete wipe gives a new founder and company new ids, and the account moves on to them (`Founder.replaces`). A person cannot take the name of another person's company, capitals or not (`humanNameRefusal`); `scripts/parity.ts --financial` shows a change of keys alone moved no number
  - [x] Several people in one world: each founder has their own purse and portfolio, payments to holders reach each of them, limits are per founder, and land, population, prices and newcomers count every person's company; `held.personal` is what all founders hold together
  - [x] People deal with each other: land through the public list, shares of a listed company, bonds, and a takeover once the owner holds half or less, after which the founder who sold starts again by the ordinary reset (`closeSale`)
  - [x] `joinWorld` and `newWorld` (`src/engine/world.ts`) give everybody the same start; `tests/manyHumans.test.ts` plays three people for 200 weeks with every feature on, through the database and the tick job too
  - [ ] Top-level shape of the state: the first player's company is still the world's root
  - [x] `POST /join`: a signed-in person founds a company at once, between two weeks (`src/server/join.ts`, `tests/join.test.ts`); a complete wipe ties the account to the new founder, limited by the accounts table
  - [x] Joining never pauses: from the cutoff until the week is published, and while one is held, the request and its name wait on the account (`009_waiting_joins.sql`) and the tick job founds the company with the new week
- [x] 4. Per-player view that hides other companies' private data
  - [x] The views (served by `/me`): `src/server/views` builds what one player sees from named fields; `rules.ts` holds every ruling on who sees what; `tests/views.test.ts` marks all that is private in every company and looks for it in the view
  - [x] Books of listed companies: a summary of the last closed months in every view, the full statements on request (`companyStatements`), private companies neither
  - [x] What a private company owns stays hidden (`rules.ts`, `tests/privacy.test.ts`): products, cities, home city, rating (but while it has bonds on offer or outstanding), market share and lanes without its name; its age runs on while its player is away; Source Now gives limits where the figures would tell a seller's stock
  - [x] Market share on the product's page: listed companies by name, all private ones in one row, in tenths while one or two of them sold it (`src/server/views/shares.ts`)
  - [x] What can be made in a city, what companies use, what they were paid for freight and the room of their ports are left out or in quarters where they would tell what one private company has (`src/server/views/room.ts`), and the month before has its own `roughBefore`
  - [ ] Before launch, revisit what is still guessable about a private company (accepted for now, 2027-01-01): with two other companies in a sum, one of them private, holding one building each, the capacity and business need previews stay exact, so "a sum of two is one each" can be guessed (tightening `src/server/views/room.ts` is small but makes more build figures rough); shares in tenths allow a rough estimate of a single private rival's sales; a Source Now line shows that a seller fell short; a terminal owner can work out total room from its own fees; a player being away can be noticed from offers and bonds vanishing; in the first week after two more companies start using a good, the previous sole user's need can show exactly
  - [x] The live page sends `life` with every close and wipe, and shows the refusal for another company (`lifeFor`, `movedText`, `tests/liveLife.test.ts`)
  - [x] `life` is required on close and wipe orders (`NO_LIFE` in the order registry, `tests/orders.test.ts`, `tests/orphanOrders.test.ts`), and the sample has it
  - [x] The wipe preview has both waits apart (`waitReserve`, `waitBetween`) and always shows the week it becomes possible; `refusalKind` in the previews `reset` and `wipe` (`tests/grants.test.ts`, `tests/reserveServer.test.ts`)
  - [x] The erase window uses them: each wait in real days and which takes longer, its own sentence by `refusalKind`, and "On that day" in every blocked case (`wipeLines`, `wipeRefusal`; `tests/liveWindows.test.ts`, `tests/liveLife.test.ts`)
  - [x] Live app: each screen with a "~" or a missing change says once why (MKTS, BUILD, the port and airfield window, the company page), and the help says so too
  - [x] The live screens and the help say what is hidden or a limit: parts in tenths, our own figures from `me.about`, "up to" in Source Now, private companies and lanes (`src/live/screens/Company.tsx`, `tests/liveScreens.test.ts`, `tests/liveBuild.test.ts`)
  - [x] Market share by product as of the last closed month, for every company: each month end keeps what a company sold of each product (`Snapshot.sales`, `tests/monthSales.test.ts`), and computer-run companies keep 15 month ends (`K.rivalCloses`), so the company page has the year before too
- [x] 5. Player orders and an order queue separate from world state (it must not pass on `forced` of `resetCompany`, `realm` of `callBond` and `sellHeldBond` or `owner` of `buyback`: those are the engine's own)
  - [x] Order queue (served by `/orders`): `src/server/orders/registry.ts` names every order and puts its arguments together itself, so the engine's own cannot be sent; `src/db/orders.ts` takes orders in for the open week, once each, cancels them up to the cutoff and shows a company with its waiting orders carried out; `tests/orders.test.ts` fails when an order of the engine is not on the list
- [x] 6. Freeze a company after 40 ticks away, until its player rejoins
  - [x] Version 1: a company with no debt, outside shareholders, lanes or terminals stands still (`src/engine/freeze.ts`) until the week after its player is back
  - [x] Version 2, for every company (`src/engine/freeze.ts`, `absence.ts`): one government loan at matching rates pays all debts at once, without interest until the player is back; the founder's holdings in others and the bonds the company holds go to the government, which sells the shares on by a twentieth a week; lanes and terminals work on, paid from the company's cash and then the loan; nothing it owns counts in the realm, and wages follow its jobs over four weeks when it returns (`K.absencePhaseTicks`). `gov.absence` is the government's ledger, checked by `assertCapitalConserved`. `tests/freeze.test.ts`; `scripts/absence-study.ts` measures whether going away pays
  - [x] The founder's own cash pays the debts first (`foundersPart` in `src/engine/freeze.ts`), after their holdings are sold and down to what is kept for courses (`K.freezeKeepsPersonal`), and the loan covers the rest: no new shares, and by Drenin's ruling no entry tax, nor does it count towards it (`K.freezeInjectionPaysEntryTax`). `/me` has `paidFromPersonal`, and `entryTaxPaid` if the tax is on. Save shape 10. `node scripts/absence-study.ts own` measures it
  - [x] The company's own cash pays before its founder's (`payFromOwnCash` in `src/engine/freeze.ts`), the dearest debts first, after the bonds it holds are sold and down to twelve weeks of running costs (`K.freezeKeepsCompanyWeeks`, `weeklyRunningCosts`). What is kept stays there until the return: lanes, terminals and tax are paid from cash above it and then by the loan. `/me` has `paidFromCompany`. Save shape 12. `node scripts/absence-study.ts company moved` measures it
  - [x] After the live app's trial: the week of the return and of the first payment are right after the cutoff and while a week is held (`src/server/http/reader.ts`), that payment is exact (`loanAhead`), a rating loses what was taken off for debts the freeze paid (`endNotches`), and the preview `debt` tells what paying the absence loan early saves
  - [x] The loan is paid back at a pace the company can meet: after four weeks the interest each week and a quarter of last month's profit (`K.absenceLoanProfitShare`), without a last week. `node scripts/absence-study.ts terms` compares it with level payments and with the debts before
  - [x] Only `POST /rejoin` ends a freeze (`src/server/rejoin.ts`): looking around does not, and orders are refused with `frozen` before it
- [ ] 7. World stored in Postgres as rows
  - [x] World stored as rows (database layer, local): `src/db` holds the client, the migration runner and `worldRows.ts`, which splits a world into one row for the world, one per company and one per founder and writes only changed rows; `tests/db.test.ts` plays 200 weeks through the database and gets the same bytes as in memory
  - [ ] Past closes (`history`) moved out of the company rows
- [x] 8. Server with scheduled tick and announced order cutoff
  - [x] Tick job (local): `src/server/tick/run.ts` closes a week for orders, carries them out, resolves and publishes it in one transaction, leaves out an order that would stop the week, holds a week the engine refuses and sets the next cutoff from its own running time; `npm run tick` runs it (`--now`, `--watch 60`); `tests/tickjob.test.ts` plays 50 weeks with orders through it and gets the same bytes as in memory
  - [x] HTTP server (local, at first with development sign-in only): `src/server/http` answers `/clock`, `/me` and `/orders` behind one `resolveAccount`, keeps each player's view until the world or their orders change, and carries out the founder's own trades at once (`src/server/orders/trade.ts`), except from the cutoff until the week is published; accounts stand apart from founders (`004_accounts.sql`); `npm run server` runs it; `tests/http.test.ts` plays 20 weeks over HTTP and gets the same bytes as in memory, and sends every order in the registry
  - [x] Sign-in by emailed code (local; emails go through Resend since "Hosting"): Better Auth behind `src/server/http/signIn.ts`, its tables in the schema `auth` (`005_sign_in.sql`) as the only place with email addresses; routes to ask for a code, sign in, sign out here or everywhere and read one's own account; limits per email and network address; `tests/auth.test.ts`
  - [x] More ways in (local; the owner has yet to make the OAuth client, `docs/live-app.md`): staying signed in or not, Google (`src/server/http/google.ts`), passkeys (`src/server/http/passkeys.ts`), tables in `008_google_and_passkeys.sql`, tested against stand-ins in `tests/signInWays.test.ts`
  - [x] Interface for the browser app (local): `/catalog` (only what the screens show), `/companies/:id/statements`, `/preview` (`src/server/previews.ts`), `wouldRefuse` on a waiting order, `/dev/claim` in development, and `src/shared/api.ts` with the types and no code; market shares by units and by money for two closed months; a setting given again replaces the one that waits, and what is only ordered has a stable id (`src/server/orders/handles.ts`); `tests/iface.test.ts`. Real joining is `joinAccount`
- [ ] 9. Cloud setup
  - The image, the instructions and the load test are ready ("Hosting"). Nothing in this repository records a cloud deployment.


## Live web app (`docs/live-app.md`)
- [x] The shell: a second build (`src/live`, `npm run build:live`) that talks to the server over HTTP and fails if it would load the engine, its tuning or the server (`tests/liveBundle.test.ts`); sign-in by emailed code or as a test account, the week clock with its cutoff, the navigation, the waiting orders with what became of the last ones, settings, and BRIEF read-only from the player view (`tests/live.test.ts`)
- [x] FIN read-only: income statement, balance sheet and cash flow with the periods and comparisons, what each line is made of, and TAX (`src/live/screens/Fin.tsx`, `tests/liveScreens.test.ts`)
- [x] MKTS read-only: prices with the product panel, cities, rivals and freight (`src/live/screens/Mkts.tsx`), and the company page with its figures in total or per share (`src/live/screens/Company.tsx`)
- [x] OPS read-only: sites, the building page, compare, land, prices and stock; ME read-only: wealth, invest, skills and reset; FIN > FUNDING read-only (`src/live/screens`, `tests/liveOpsMe.test.ts`)
- [x] The company page's statements from `GET /companies/:id/statements`, with a sentence for a company that is private or gone
- [x] The screens show what the server now serves: costs of a building, recipes, last month's market shares, default standing, credit for automations, entry tax, cost and gain of holdings, and the public rules in their sentences
- [x] What the view still lacked: the figures of each screen (`tests/viewFields.test.ts`), what is not served and why, and no word of when a computer-run rival will enter a product
- [x] Settings in `/me` with the value in force, those that wait in `me.waiting`, their limits in the catalog, and values held to a limit in the answer to an order (`src/server/orders/settings.ts`, `tests/http.test.ts`)
- [x] Previews of building, expansion and automation with the Complexity load once open, weeks, and one more survey plot; refusals in plain words (`src/server/words.ts`, `tests/viewFields.test.ts`)
- [x] `src/live/setting.ts` reads `me.waiting` instead of remembering the value in force on the device, takes limits from the catalog and shows `held` (`tests/liveSettings.test.ts`)
- [x] The windows for building, expanding and automating show the weeks, the complexity load and the admin drag, with a warning past the limit; PAY TAXES and the share windows use the server's figures (`tests/liveBuild.test.ts`, `tests/liveWindows.test.ts`)
- [x] A new building's machines are still ordered after a reload (`src/live/equip.ts`)
- [x] Taken out: what `src/live` kept for a server without `me.waiting` and `rules.settings`. Every step and range of a setting comes from the catalog, and no screen reads the older `pending…` fields (`stepOf` in `src/live/setting.ts`, `tests/liveSettings.test.ts`)
- [x] The lines of the Brief lead to the place they are about, as in the sandbox (`src/live/notice.ts`, `tests/liveScreens.test.ts`)
- [x] Landing page, sign-in, code page, fingerprint offer and the settings page "Sign-in" as approved (`src/live/door`, `tests/liveDoor.test.ts`)
- [x] The server's side of them: `GET /info`, `remember`, fingerprint or face sign-in, Google
- [x] The page's side: the Google row with LINK and UNLINK, a word for `?signin=failed` and `?signin=mismatch`, and a sentence for each refusal (`src/live/door`, `tests/liveDoor.test.ts`)
- [ ] Google's mark and button by its branding rules
- [x] The other read-only screens (FIN, MKTS, OPS and ME, listed above)
- [x] Plain settings: prices, staffing, machines, soil, stock and buying limits, marketing and the credit for automations, each with the value in force beside the one that waits (`src/live/setting.ts`, `src/live/controls.tsx`, `tests/liveSettings.test.ts`)
- [x] Naming a company and joining, the wait while a week is resolved, and the notice of a frozen company with REJOIN THE WORLD (`src/live/door/Join.tsx`, `src/live/door/SettingUp.tsx`, `src/live/Frozen.tsx`, `tests/liveJoin.test.ts`)
- [x] The start money and the days until a freeze from `GET /info`, and the wait for a company while a week is held, seen in the browser against the real server
- [x] On the way back from a freeze, orders for the week go out while trades, Finish now and Source now stay shut, with the reason (`freezeBlock` in `src/live/frozen.ts`)
- [x] A freeze seen in the browser against the real server: the notice and its two lists, looking around, what is shut, the way back also after the cutoff, and the government loan in FUNDING until its first payments
- [x] From the server: `paidFromPersonal`, what the owner's own cash paid of the debts, in the notice (`frozenRows` in `src/live/frozen.ts`), and the loan's terms in words: each week's interest and a part of the profit, without an end
- [x] Paying back the government absence loan early from FUNDING (`AbsenceLoanWindow` in `src/live/screens/moneyWindows.tsx`)
- [x] From the server: `graceWeeks` and `profitShare` of the absence loan in the notice and, from the loan's own row, in FUNDING; use, fees, costs, profit and return of a port or airfield; the weeks between two wipes; a bond offer past the rating's limit, refused by the preview (`tests/liveJoin.test.ts`, `tests/liveBuild.test.ts`, `tests/liveWindows.test.ts`)
- [x] Preview windows for money and ownership: everything in FIN > FUNDING and ME, and BUY and SELL on the company page, with what each order would do before it is sent (`src/live/window.tsx`, `src/live/preview.ts`, `src/live/consequences.ts`, `tests/liveWindows.test.ts`)
- [x] Preview windows for building, upgrades, machines, land, surveys and freight, on the same window (`src/live/physical.ts`, `src/live/screens/siteWindows.tsx`, `landWindows.tsx`, `freightWindows.tsx`, `tests/liveBuild.test.ts`)
- [x] Taking out an upgrade shows what it does to cash, debt and the credit line (`removeLines` in `src/live/physical.ts`), and the government absence loan stands in FUNDING with "no end date"
- [x] PAY TAXES in FIN > TAX, on the same window (`TaxWindow` in `src/live/screens/moneyWindows.tsx`)
- [ ] What the previews still lack: the list in `docs/live-app.md`
- [x] The build sheet: what can be built in which city, land to buy or rent, and cash or credit (`src/live/screens/Build.tsx`)
- [x] Share and bond trades, which happen at once
- [x] Quick start: Finish now and Source now, with what is left of the welcome boost (`src/live/screens/Quickstart.tsx`)
- [x] FINISH NOW on the first round of land surveys, in OPS > LAND, and the survey named in the order list (`src/live/screens/Land.tsx`, `src/live/orders.ts`)
- [x] The build window says over how many weeks a new service gains its customers, from `estimate.opening.weeks` of the `build` preview (`buildLines` in `src/live/physical.ts`)
- [x] Renaming the company and starting over completely, in Settings (`src/live/Settings.tsx`, `src/live/Wipe.tsx`)
- [x] Names, units, recipes and public rules from `GET /catalog` (`src/live/catalog.ts`), types from `src/shared/api.ts`, and START A TEST COMPANY under Developer sign-in
- [x] `/me`: `graceWeeks` and `profitShare` of the absence loan in `govLoan` and on its row in `funding.borrowed[]`, whose next payment is that of the notice in every state
- [x] `/me`: the freeze figures add up to the cent (`earlierLoan`), what the company's own cash paid while away (`paidWhileAway.fromCash`), and the share of a product's sales the company bought (`products[].boughtShare`, kept at month close); save 13
- [x] `boughtShare` is a part of all that changed hands, the exchange's own supply too (`World.monthTraded`), so nothing has to be capped at 1; save 14
- [x] The sold share by units (`unitShare`, `lastMonth.rows`, the sandbox's tables) has the same divisor, so the exchange's own supply counts
- [x] The frozen notice shows an earlier government loan and what the company's own cash paid while away, and the bond window takes what it sells up to from `limitRoom`
- [x] `terminal` preview: `use`, fees, costs, `profit` and land we have (`plotId`)
- [x] Catalog `rules.settings`: steps, and ranges for staff, software seats, upkeep, soil floor, machines wanted and automation credit
- [x] A player's bond offer is refused when the company owes more than its rating allows, as the sandbox's window did; `weeksBetweenWipes` in the `wipe` preview
- [x] Google sign-in begun signed in refuses another address (`?signin=mismatch`)

### Spots that confused the people who wrote the help
- [x] Amounts go to M at a million and B at a billion; cues say "cannot be undone"; the erase window says it is allowed once in a set number of weeks
- [x] A bond is not offered past the debt limit, and a note says when household savings would take none of it; the build list has the best return first
- [x] Executive notes switch in the settings, and no switch on statements without notes; notes on every line of a company's statements
- [x] Parts of a FIN line open the building, the product or the page they are about; product, city and route panels use the height of a window
- [x] Server: expected use and profit of new terminal levels (`terminal.use`, `terminal.profit`, read when served), and how many weeks lie between two erasures (`weeksBetweenWipes` of the `wipe` preview)
- [x] Server, for the desktop pages: `market.products[].cityRange` and `GET /me/statements` (earlier closed periods of our own books)
- [x] Previews: money in whole cents, and the limit on a bond by name (`bondIssue.limit`, `limitRoom`); the older waiting fields are gone from `/me`
- [x] `boughtShare`: a count of units bought of each product a month, kept at each close

## Households in classes and government buying (`docs/plans/households-government.md`)
- [x] Household classes are a list in `src/data/households.ts`, apart from the job tiers; a fifth class is one more line (`tests/households.test.ts` runs two such lists)
- [x] Company owners: a class paid from what the investors give back each quarter, through one purse per city; its number moves slowly with that income, and the purses pay first when a computer-run company asks its owners for money
- [x] Government buying: a twentieth of the household saving that leaves the game buys fuel, steel, motors, trucks, servers and building goods from whoever makes them, never above what an import costs, and moves no market price (`src/data/government.ts`)
- [x] Five products made for the government: City Buses (M30), Aircraft (M31), Rail Cars & Locomotives (M32), Satellites (T15) and Medical Equipment (T16). Computer-run companies make the buses from the start; the rest is open to a player (`tests/government-products.test.ts`)
- [ ] Other buyers for them: transit, airlines and air carriers, rail carriers, telecom and cloud, clinics
- [x] Prices have to be calibrated again with the owners' and the government's demand in (`npm run gen:returns`)
  - Later: done: last line of "Live operations".

## Luxury as quality (`careOf` and `qualitySlopeOf` in `src/data/retail.ts`, `tests/households.test.ts`)
- [x] Demand by wealth and quality: the prestige number of each product is gone. Each need is split in the basket's own shares, the worth of quality depends only on who buys (`K.qualitySlope`), and how much it counts grows with a household's wealth (`K.qualityCare`), for goods (`shopAround`) and now for services too, by income group (`shopForService`)
- [ ] Recalibrate `src/data/rivalReturns.ts` after it (`npm run gen:returns`): services sold to households are the furthest off
- [x] Premium inputs (`RecipeInput.premium`, `usePremium` in `src/engine/tick.ts`, `tests/premium.test.ts`): leather for apparel, furniture and economy cars, and precious metals for apparel, add quality points on top before research; one switch a building (`configure.useOptional`), cover short of the whole gives plain goods for the rest, and `hasOptional` / `usesInput` are the one place that says which inputs a building uses; save 25 puts stray switches off. Computer-run makers got them with the next point
- [x] One apparel product in place of two: `M19` is gone from the catalog and from every save (`src/data/retired.ts`, `mergeRetired` in `src/engine/retired.ts`, `tests/retired.test.ts`; save 26). It runs before the numbered upgrades, posts nothing and keeps the value of stock and buildings. The smaller computer-run maker takes premium inputs (`choosePremiumMaker`)
- [ ] Recalibrate after the merge (`npm run gen:returns`)

## Live operations: economy and exploit report (`src/ops`, `npm run watch:report`)
- [x] One flat record of the world per tick (`record.ts`), made from today's game; building rows at month ends unless asked otherwise
- [x] Every threshold in one object (`rules.ts`); the live values come from a private setting, the ones in the repository are placeholders
- [x] Eight of the owner's goals measured, never called met on too little data (`goals.ts`)
- [x] Seven exploit detectors, each with its innocent explanation (`exploits.ts`)
- [x] A flag for starting over unusually often, whether by a chosen reset, a failure or an erased account; stronger when large grants came with it or value was passed on first (`frequentResets`; owner, 2027-01-02). The server writes the `wipe` event
- [x] A flag for a royalty on research far above an ordinary part of the reference price between the same two players, week after week (`inflatedRoyalties`); what it paid above that also counts as value passed before a reset
- [x] The report as text and as data, with the new money restart grants added (`report.ts`)
- [x] Trying a change on a copy of the world: who gains and who loses (`compare.ts`)
- [x] Deals between players (goods, used machines, land, shares, bonds) and restart grants: the engine writes them down with both prices (`src/engine/deals.ts`, never saved and in no player's view), trades carried out at once included
- [x] The tick job stores a record of each week (`game.week_records`, migration 012), and `npm run operator -- report` makes the report from them (`tests/records.test.ts`)
- [x] Detector for land, used machines, shares and bonds far from their price, also by way of the investors (`offMarketAssets`)
- [ ] 'Explained' events, so that the detector for unexplained wealth has less to guess. Services, freight and money founders put into their own company are not recorded as deals
- [x] Many human companies: the engine and the adapter (`recordTick`) cover every founder
- [x] The 10% return is judged after tax and before the admin charge that grows with company size, built up from the ledger (owner: before overhead, 2027-01-01; the reading is the coordinator's); the figure after everything is shown beside it
- [ ] Owner to confirm the numbers marked as stand-ins
- [ ] Two engine tables are worked out once and never again (worth of a worn machine in `constants.ts`, users of a product in `freight.ts`), so a tried change does not reach them; the comparison says so when it matters
- [x] Computer-run companies spread inbound freight over purchases and imports together (one asked 174,000 times the reference price before)
- [x] Calibration with the five government goods (median 10.0%, 95 of 95 within 2 points); build preview shows the lasting return for a good nobody makes yet and names the early premium apart

## New player quick start (`src/engine/quickstart.ts`, `tests/quickstart.test.ts`)
- [x] First days: twelve ticks from joining, kept by the founder (`welcomeUntil`), not renewed by a reset
- [x] Finish now: buildings, upgrades and terminals under construction done at once in the first days
- [x] Source Now: buys what the coming tick would, with rules for scarce goods and one company's share, a premium after the first days, and cash only unless the player allows an amount of credit
- [x] Production starts as soon as Source Now has bought, at most a week ahead, and is made again in the ordinary way at the tick
- [x] Complete wipe of the account, once in 120 ticks; saves of version 6
- [x] Screens for all of it (`src/app/Quickstart.tsx`, the wipe in Settings)
- [x] Every purchase between ticks spends cash only unless the player allows an amount of credit (`src/engine/paying.ts`, `tests/paying.test.ts`)
- [x] A limit on the credit the tick's automations may use (`autoCredit`), with warnings from the CFO; wages and other fixed costs keep the whole line; saves of version 8
- [x] Source Now holds back half a week of a scarce good, and imports in its place cover the coming week only
- [x] Screens: ask for credit on every purchase, and set the automations' limit on the Funding screen
- [x] The build window of both apps warns when the cash a build leaves would not run the building at first (`openingCash` in `src/engine/openingCash.ts`, `firstWeeks` of the `build` preview, `src/stock/CashShort.tsx`, `tests/cashShort.test.ts`)
- [x] The CFO's "Buying cut" note names the building that stood idle or ran short for lack of cash and the ways out, and "Out of cash and credit" says it where no limit is in the way (`starvedOf` in `src/engine/tick.ts`)

### First day, smoothed after playing it (2026-12-31)
- [x] The automations' credit limit counts only what they drew themselves and still owe; the player's own borrowing and fixed costs leave it alone, and repayments pay the player's own part first
- [x] Source Now leaves orders under 2% of a week's need to the tick (`K.sourceNowMinShare`), and buys whole machines only when cash or the share limit cuts an order
- [x] Build sheet orders a new building's normal machines unless told not to (app only; the engine still starts a building at none)
- [x] Source Now's result warns when the inputs cost more than the going price; the CFO's "Buying cut" title keeps its amount on a phone
- [x] Build preview for a good nobody makes yet: lasting return at the price an entrant will set, and the return while sole maker beside it; week-0 open-field check matches week 1

- [x] Build preview for another site of a service: idle hours of a site still gaining customers no longer count against it, and a service sold to households is held back by our sites in the same city only (`idleService`)
- [x] Build sheet says about how many weeks a new service takes to gain its customers (`Estimate.opening`)
- [x] The survey list starts with what grows in the city, so the survey window no longer opens on a crop that does badly there
- [x] FINISH NOW in the welcome boost also ends the wait for a company's first round of land surveys; later rounds take their normal time, and a wiped account has a first round again (`inFirstRound`)

### Desktop layout of the live app (2027-01-01)
- [x] From 1024 px: tabs on top, the screen in the centre, and a right column for the desk, docked panels and windows; the phone and the sandbox unchanged (`src/live/desktop.css`, `Desk.tsx`, `desktop.ts`, `tests/liveDesktop.test.ts`)
- [x] MKTS, PRICES: the column "City low–high" from 1280 px, and the range as a line in the product's panel
- [x] FIN: up to seven periods side by side, and bars of a line over up to twelve periods in its panel (`src/live/past.ts`, `GET /me/statements`)
- [x] The sample recorded again, with our earlier periods and the previews in whole cents
- [x] MKTS, PRICES: the column "We bought" from 1440 px, and a line with the change in the product's panel (`me.products[].boughtShare`)
- [x] The Brief lists our buildings and goods beside the P&L, help and its texts for the desk stand in the right column, and a building's page has two columns from 1024 px
- [x] A lab's page uses both columns, and the window to bid for research says when the bid is more than today's cash, in both apps (`shortBid` in `src/research/parts.tsx`, `tests/researchBid.test.ts`)
- [x] A preview of the live app with sample data, in one file that needs no server (`npm run build:sample`, `src/live/sample/`, `scripts/record-sample.ts`, `tests/liveSample.test.ts`)
- [x] MKTS, RANKS: leaderboards by wealth, sales, return, growth and research, with a company's places next to ours (`src/live/screens/Ranks.tsx`, `src/live/ranks.ts`, `tests/liveRanks.test.ts`)
- [x] `GET /ranks` on the server, with its types in `src/shared/api.ts` (`src/server/views/ranks.ts`, `RANKS` in `rules.ts`, `tests/ranks.test.ts`, `tests/privacy.test.ts`)
- [ ] Leaderboards: whether private companies of other players stay off the boards of companies, or show their place without the figure (`RANKS` in `src/server/views/rules.ts`; they stay off for now)
- [x] What needs the player leads to its place from the desk, as from the Brief (`src/live/notice.ts`)

## Operator tools for playtests (`src/server/operator`, `docs/operator-tools.md`)
- [x] Commands from a command line only (`npm run operator`): dry run by default, `--confirm <world name>`, a copy first, a log entry, and the world checked before it is kept (`tests/operator.test.ts`)
- [x] Saved copies of a world with its orders, in the database and without sign-in data (`010_operator.sql`); restoring keeps or detaches today's players
- [x] Reset all players while the economy carries on, and how much that shakes it (`scripts/reset-jolt.ts`)
- [x] Reset the whole world, sign-ins kept
- [x] Who gains and who loses by a change, run on a saved copy or the world as it is (`compare`, `src/ops/who.ts`)
- [x] Rebalance in place, phased in by the tick job from the operator's own table (`rebalance`, `011_rebalance.sql`)
- [x] Economy-only reset: new computer-run companies, prices and wages around the players (`reset economy`)
- [x] Tried and left out: sending players out over several weeks. It softens nothing (`docs/operator-tools.md`)

## Hosting (`Dockerfile`, `docs/deploy.md`)
- [x] One image for the server, the tick job, the migrations and the operator, tried with Docker on one machine (`tests/deploy.test.ts`)
- [x] `GET /health` and `GET /ready`, requests finish before a stop, `DB_CONNECTIONS`, and exit codes of the tick job that a scheduler can go by
- [x] A held week ends the tick job with exit code 20, so that the host shows a failed run; a retry of it changes nothing but the count and time of its tries (`tests/tickjob.test.ts`)
- [x] Load test with 100 players (`npm run load:test`), and what it showed to be slow in `GET /me`: courses, the public part, copies of the world
- [x] The copy that shares closed books changes none of them, for every order, a wipe, a reset, a freeze and two years of weeks (`tests/trialWorld.test.ts`); what all players share is new after every trade and holds nothing private
- [x] Sign-in codes are sent through Resend, chosen by `EMAIL_PROVIDER` behind one small interface (`src/server/http/email.ts`, `tests/email.test.ts`); a code that could not be sent does not count
- [x] Requests and trades on a copy that shares every company they do not touch (`tryOn`), the same to the byte as a full copy and a full write (`tests/sealedWorld.test.ts`), and `--arrive` in the load test
- [x] The server and the operator's commands start only on a database that has had exactly the migrations they come with, and `GET /ready` says so too; the tick job refuses one that is behind (`migrationRefusal` in `src/db/migrate.ts`)
- [ ] Before more than 300 players come within minutes: past share prices in rows of their own, so that a trade does not write them all again (known limits in `docs/deploy.md`)
- [x] Scripts for the cloud project (`scripts/cloud`), a deployment from GitHub without a stored key and with the owner's approval (`.github/workflows/deploy.yml`), and the owner's guide (`docs/cloud-setup.md`); `tests/cloudFiles.test.ts` keeps pull requests, unpinned actions and the identity of the project out. Tried with stand-ins for `gcloud` only
- [x] A test at the server's own address, off by default: the server gives out the page (`SERVE_GAME`), no emailed codes (`EMAIL_SIGN_IN=off`), and a list of who may sign in (`ALLOWED_EMAILS` from the secret `allowed-emails`, `LIMIT_SIGN_IN`). Steps in `docs/cloud-setup.md`. Not tried on Cloud Run or with Google
- [x] A new world can be played forward without players before it opens: `npm run tick -- --new --grow <weeks>`, the same for `reset world`, and a field in the deployment (`src/server/starter.ts`, `tests/grow.test.ts`)
- [x] The seed of the map can be a secret: `WORLD_SEED`, from the secret `world-seed`, for the run that makes the world (`src/server/starter.ts`, `tests/worldSeed.test.ts`)
- [ ] The owner puts a seed into `world-seed` before the world is made
- [ ] Known limit: the seed can be found from the cities players see, and with it the dice of surveys (`docs/deploy.md`, "The seed of the map")
- [ ] The owner decides whether the first test opens on a brand-new world or on one that was played forward
- [ ] The owner runs the scripts and approves the first deployment
- [ ] The owner sets up the email for a failed week by the clicks in `docs/cloud-setup.md`, and checks it the first time a run fails
- [ ] Put it in the cloud

## Help and tour (`src/help`, `tests/help.test.ts`)
- [x] Help mode in both apps: boxes, a panel that explains, NEXT through every page, and no tap that reaches the game
- [x] Tour of the game, offered once and started again from the settings
- [x] The texts of every page in the five tabs, the building and company pages, the settings and the windows (`src/help/README.md` says how)
- [x] The tour follows the round of a visit, explains every sub-tab in working order (land, building, staff first), and draws examples where a new player has nothing; "?" on a page shows only what is there
- [x] The sandbox screens ask before something is sold, closed or taken out (`AskFirst` in `src/app/kit.tsx`), say "next week" everywhere, and the confusing spots the help writers found are cleared up
- [x] People without a job read as "available to hire" in both apps, the help and the tour (column "To hire" under MKTS, CITIES), as they are the pool companies hire from. Wording only, the engine's figures and names are unchanged

## Stock targets and automatic stocking (`src/engine/stock.ts`, `src/engine/stockView.ts`, `tests/stock.test.ts`)
- [x] Stores hold each good to a target the player sets (buy below `min`, up to `max`); targets never follow sales by themselves. Computer-run companies and bots keep the rule from before (`stocksBySales`), proven with `scripts/parity.ts`
- [x] Cafés, restaurants, filling stations and the supplies of stores hold targets too; weeks of capacity stay for factories, farms, mines and power plants, and `setParWeeks` is refused for the others
- [x] Starting targets once, when a building type opens, with a Brief note; saves of version 11 fill in what each company held until now
- [x] Forecast from the company's own last twelve weeks, a suggestion, and both risks of a target (missed sales, money tied up), shown to everyone
- [x] Automatic stocking: sets every target to the suggestion each tick and nothing else. One gate for a later premium check (`autoStockAllowed`), open to everyone now
- [x] Orders `setStockTarget` and `setStockAuto`, `me.stock`, the preview `stockTarget`, limits in the catalog; own sales and forecast are in no other player's view
- [x] Brief notes: ran out with a target below the forecast, and far more stock than sells
- [x] Study of what automatic stocking is worth (`npm run study:stock`, `docs/stock-study.md`)
- [x] Screens in both apps for targets, forecast, both risks and the switch, on OPS · STOCK and the page of a store or café, with their help; drawn from shared parts (`src/stock/parts.tsx`, `src/app/Targets.tsx`, `src/live/screens/Targets.tsx`, `tests/stockScreens.test.ts`)
- [x] Starting targets are four weeks of a new building's expected sales (`K.stockStartWeeks`), with the suggestion's own ratio between the two numbers; equal to the shelf stock the build window counts, and checked against a newcomer's cash. Weeks before a building has worked are not on record, so nothing is suggested from them
- [x] Study again with two well run companies, the gaps in dollars, shares of sales, profit and gross margin and points of return, their spread over the seeds, and the changes made by hand
- [x] The build preview of a store judges it over the years: a good its makers are out of this week is priced as bought from them, and one that could only be sold at a loss counts for nothing, as stores never sell below cost (`goodMarginQuote`). Preview only, play is unchanged
- [x] Store preview: a new store's shelf mix and fill come from the week's own shopping rule with one more store in the city, computer-run stores resized to their custom; the "full stores" cliff is gone (error against year 2: 5.1 to 2.3 points, 1.5 from week 36)
- [x] The preview against what buildings really earned over two years: goods and inputs as `buy` shares an order (`bandQuote`, used by both), makers' real input quality, parcel costs only when shipping to homes, the flat overhead, and a fill time that follows prestige (`fillWeeks`); a new store's starting targets follow what shoppers buy (`shelfShare`)
- [ ] Owner to decide who gets automatic stocking

## Changing what a building makes (`src/data/shells.ts`, `src/engine/switching.ts`, `tests/switching.test.ts`)
- [x] Building type > specialization > product, and the order `switchProduct`: free inside a specialization, else a tooling charge of 30% of a new machine set or three weeks closed with the crew on pay (`K.retool`); previews that only read, save 15, and three load settings at 0 (`cuPerExtraProduct`, `cuPerExtraSpecialization`, `cuPerExtraBuildingType`). Engine and server
- [x] Screens in both apps: the window "Change product" on a building (`src/switching/parts.tsx`), the closure on its page and in the lists, the build list by building type, the previews `switchOptions`, `switchPreview` and `productTree`, and the help
- [x] Build list in both apps: building types are closed until opened and stay as left (`buildOpen`), with the lowest capex and best return of each; a search at the bottom finds the building for a product (`searched`, `useTypes`, `ListSearch` in `src/switching/parts.tsx`)
- [x] Machines on the market (`src/engine/usedMachines.ts`, `tests/usedMachines.test.ts`): `listMachines` offers a building's most worn machines to every player's buildings at the market price for their quality, `unlistMachines` takes them back into any building of ours with room, `sellListedNow` and `sellMachine` with a count sell at 30% less at once; a COO note offers that after 13 weeks; window "Sell machines" and block "Listed machines" in both apps, with their help
- [x] Upgrade "Dedicated line" (`dedicatedLine` in `src/data/features.ts`): 5% fewer work hours for a share of the shell that depends on the building type (`costShareOf`: crop farm 5%; store, food service, warehouse and office 18%; the rest 8%), and no change to another specialization until the works to take it out are over; not for mines and wells, one-specialization types or computer-run companies. Payback before tax 3.9 to 5.0 years in every building type
- [x] Specializations of several products (`GROUPS` in `src/data/shells.ts`, Drenin's grouping of 2027-01-02): 26 groups, which can span building types. A free change needs the same specialization and the same building type. Shown in the window "Change product", on the build window (`SpecializationNote`) and in the help; `specializationOf` is the one place to ask
- [x] Synthetic rubber (M33) and tires (M7) as two products; save 23 gives older games computer-run rubber plants with stock and turns clothing makers' tires into rubber (`upgradeRubber`, `tests/rubber.test.ts`)
- [ ] An upgrade of a lab for products of one field: take one specialization as the field

## Research (`src/engine/research.ts`, `tests/research.test.ts`)
- [x] Research as a part of every product's quality (`withResearch`, weight by complexity in `K.research`): levels measured against the active company furthest ahead (`settleResearch`), kept through a freeze and capped on return, higher of the two at a takeover, dropped with a company that ends; save 18, own research only in the views, a line on the page of a building in both apps. At this step nothing earned research, so play was unchanged, to the byte
- [x] Labs: the office building of T14 researches one product the player picks (`setResearch`) and sells nothing; Tech Blueprints are gone as a good and as an input. All work of a week is added before the bar is set (`researchWeek`), a company behind gains faster (`researchSpeed`), computer-run makers stand at one fixed level (`computerLevel`), and a lab adds nothing to the vertical load; save 19 with a year of weekly history. Screens in both apps (`src/research/parts.tsx`, `tests/researchScreens.test.ts`): picker on the lab and in the build sheet, cost in place of a return, the weeks behind the figures, and the list "Research" under OPS > SITES, with help and sample data
- [x] Goods age with the bar (`src/engine/lots.ts`, `tests/researchStock.test.ts`): a lot carries the research points in it beside its quality (`Grade.rp`, left out when there are none), every place that joins lots goes through `addLot` / `blendOf`, and `settleResearch` ages stock, crops, carried work and batches made ahead wherever they are (`ageStock`). Cost and money do not move, goods made by the computer do not age, and the views send nothing new; save 20
- [x] Licences on research (`src/engine/licences.ts`, `tests/licences.test.ts`): a company with a working lab publishes a royalty a unit (`setRoyalty`, waits like an ask), a maker sets a highest royalty and a lowest quality (`setLicenceLimits`), and `licensed` in `tick.ts` takes the best offers week by week, in the makers' changing order, for units that are paid for. What an offer covers follows its labs' work (`K.research.coverPerLab`). Royalties are cost of goods for the maker and revenue for the lab company; computer-run companies take no part; save 21 adds only fields that are left out where unused. `me.licences` in the views, screens in both apps, help
- [x] Both sides of a licence read why nothing was licensed last week, and a maker keeps the last week it used one and its total (`whyNoLicence`, `whyNoTaker`, `GameState.licensedIn`, save shape 24, `tests/licenceServer.test.ts`)
- [x] An order to trade machines in is refused while nothing more than a point better is on offer, and leaves a note when it lapses at the week's end (`NO_BETTER_MACHINE`, `tests/usedMachines.test.ts`)
- [x] Research that changes hands (`src/engine/researchSale.ts`, `tests/researchSale.test.ts`): a sale between players (`offerResearch`, `buyResearch`), bought research as an asset that is written down, what the government pays when a company ends (`researchWorth`, the lower of a part of the cost of doing it again and of what was spent), and its auctions by sealed bids (`bidResearch`, `closeAuctions`); save 27 with a line in the books and what each company has spent. `me.researchSale` in the views, lists and windows in both apps, help and sample data

## Executives (`src/data/executives.ts`, `src/engine/executives.ts`, `tests/executives.test.ts`)
- [x] Six seats with levels (`setExecLevel`, one level at a time, a raise once a day for each seat), fee, weekly pay, severance, and the lift of the cap by COO, CHRO and CPO; learning keeps to the founder's own cap (`ownRatio`); save 22
- [x] What each seat improves, in force from the week after a raise (`execEffect`); the finance chiefs of both sides in the premium for control
- [x] Reset, wind-up, freeze and takeover; own lines on the statements
- [x] Brief notes four weeks ahead: stock that will run out, machines that will fall under the level for replacing them
- [x] The view `me.execs`, the preview `executive`, and severance in the takeover offer; levels are in no other player's view
- [x] OPS · TEAM in both apps (`src/team/parts.tsx`, `tests/teamScreens.test.ts`), the executive's name on what runs by itself, help and tour
- [x] A new founder with a whole chain on the first day stays over the cap through the first week, whichever chiefs are raised
- [x] The CMO builds prestige faster (`fasterPrestige`), never past the ceiling and never softening the drop
- [x] The hire window tells the room a level adds, what a week saves in overhead less the pay, and how much of the cap is used (`roomOf`, `roomText`)
- [ ] Brand for the CMO, once it is in the game
- [ ] Measure again: pacing of resets with seats bought early, returns, freight, ratings, takeovers, research, tick time; and when a whole chain pays for a new founder

## Store standard, prestige and clearance (`src/engine/prestige.ts`, `tests/prestige.test.ts`)
- [x] Standard (lowest quality on the shelf; what was sold for services and direct sales) and prestige for each building that sells to households (`prestigeWeek`), settings in `K.prestige`; save 28, where every seller starts at its ceiling; a building opened later starts at `K.prestige.start`
- [x] Price room (`priceRoom`, the one function of prestige in every price limit) and the draw on richer households (`prestigeDraw`), both 1 at `K.prestige.neutral`, in `src/data/retail.ts`
- [x] Clearance (`setClearance`): the price from what the store really got, capped at the market value, no prestige or draw, and a floor under what the stores of that kind buy
- [x] Views (`me.facilities[].prestige`, `me.buying[].inputs[].floor`, `cities[].stores`), screens in both apps (`src/stores/parts.tsx`), help
- [x] On clearance is only what the coming week would offer (`clearsNow`, by the same `forShelf` the week sells from), so goods held as supplies are not listed or marked
- [x] A warning at the clearance setting, in both apps, when the line is above what suppliers offer (`shelfSupply`, `emptyWords`); the live app works it out from the offers in `me.buying`
- [x] The warning judges the highest line among the stores of the kind and names the other stores it empties, or the one whose line decides (`storesBeside`, `me.facilities[].clearBelow`); goods on clearance show their quality with one decimal
- [ ] The focus factor on the ceiling (`PRESTIGE_HOOKS.focus`): it is in the formula and stands at 1
- [ ] Calibrate the settings against a full run

## Load for running several things (`complexity` in `src/engine/company.ts`, `tests/progression.test.ts`, `tests/switching.test.ts`)
- [x] Three levels of charge in place of the charge per kind: a further product, a further specialization, a further building type (`K.cuPerExtraProduct`, `K.cuPerExtraSpecialization`, `K.cuPerExtraBuildingType`); a building type counts once for each production step it works at
- [x] The charge goes by specializations that span building types (`rangeLoad`): a building type that shares one with the rest weighs like a specialization, a product and its own ingredient inside one weigh like two specializations (`ownChainSteps`), and a company whose products share none pays what it did
- [x] Each production step after the second costs more than the one before (`K.cuFurtherStepRise`, `furtherStepLoad`), so a whole chain on a new founder's first day runs over the cap and is no longer the best opening; nothing is locked
- [x] Playtest option `TARGET` (share of the cap to run at) in `npm run playtest:reset`: coasting, at the cap and well over it, for a new and a rich founder

## How computer-run companies grow (`rivalStep` in `src/engine/rivals.ts`, `tests/rivalGrowth.test.ts`)
- [x] A building is closed only when the rest would stay under the growing line (`idleSites`), and a small block grows only when what its market wants keeps the new total over the closing line (`ordersFor`), so stores no longer open and close by turns; the lines are `K.aiGrowAbove` and `K.aiShrinkBelow`
- [x] What farms spread to hold their soil counts in `realmNeeds` (`weeklyUse`), so makers of farm chemicals serve the farms and no longer a bottomless outside buyer
- [x] A maker that cannot pay for a whole step builds the part it can pay for and keeps some weeks of costs (`affordableStep`)
- [x] A computer-run store block goes through a week's shopping before it grows (`storeFill`), so a small city no longer keeps two half-busy stores; the preview of a player's store (`storeOutlook`) resizes the others by the same rule
