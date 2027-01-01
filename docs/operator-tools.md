# Operator tools

Commands for whoever runs the server during a playtest: keep and put back copies of the world, send all players back to the join page, start the
economy or the whole world again, bring a running world in line with new settings, and see who gains and who loses by it. They run from a command line that can reach the database. No HTTP route leads to them (`tests/operator.test.ts` checks it).

- [Running them](#running-them)
- [Saved copies](#saved-copies) · [Reset all players](#reset-all-players) · [Reset the world](#reset-the-world)
- [Who gains and who loses](#who-gains-and-who-loses) · [Rebalance in place](#rebalance-in-place) · [Economy-only reset](#economy-only-reset)
- [What still forces a full reset](#what-still-forces-a-full-reset)

## Running them

`DATABASE_URL` names the database, as for `npm run tick`. Run `npm run db:migrate` once first (`010_operator.sql`, `011_rebalance.sql`).

```
npm run operator -- copy save <name>
npm run operator -- copy list
npm run operator -- copy restore <name> [--keep-players | --detach-players]
npm run operator -- copy delete <name>
npm run operator -- reset players
npm run operator -- reset economy
npm run operator -- reset world [--seed <n>]
npm run operator -- rebalance [--over <weeks>]
npm run operator -- rebalance stop
npm run operator -- compare [<copy>] [--with rebalance [--over <weeks>] | --with reset-economy] [--set K.<name>=<number>]...
npm run operator -- name <new name>      # what --confirm wants to hear
npm run operator -- log
```

A command that changes something prints what it would do and stops. To do it, run it again with `--confirm <world name>`. A world is called
`world-<id>` until `name` gives it another. `--world <n>` picks another world than 1.

`compare`, `rebalance` and `reset economy` also take `--weeks <n>` (how far the report looks ahead, 12), `--all` (list every player and price) and `--seed <n>` (only
needed when the seed of the world's map is not found).

With `--confirm`, a command (`change` in `src/server/operator/commands.ts`):

1. refuses while a week is being resolved: it takes the tick job's own lock (`WORLD_LOCK`, `src/db/ticks.ts`), and the next week waits for it;
2. keeps a copy `auto-<time>-before-<command>`, which undoes it;
3. makes the change, reads the world back from the database, and runs `assertSound` and `assertCapitalConserved`;
4. writes time, command and summary to `game.operator_log`.

All four are one transaction: if anything fails, nothing has changed. `copy save` takes nothing away, so it acts at once. `copy delete` and `name`
leave the world alone, so they keep no copy. Nothing deletes automatic copies, so clear them out now and then.

A `pglite:` folder opens in one process at a time, so stop the server first. With Postgres the server can keep running: an open page shows the
new world or the join page at its next request.

## Saved copies

A copy is one row in `game.world_copies`: the world, its week, its orders (all that wait, and each founder's last 100 that were carried out) and which
account plays which founder, as account ids. No email address, session or passkey is in it. It is compressed and carries a checksum.

| World | Copy | Unpacked |
| --- | --- | --- |
| New | 56 kB | |
| 50 players, week 150 | 0.90 MB | 5.59 MB |
| The same with rich players ($10M each) | 1.24 MB | 7.49 MB |

Saving takes about a second and restoring about three. Copies made by an older version upgrade when they are restored (`upgradeSave`). One made by
a newer version is refused.

**Restoring asks about players.** Without a choice, the command shows what both would do.

- `--keep-players`: an account that exists today and had a company in the copy gets it back. Those who joined since go to the join page. Companies
  whose account is gone run on with nobody behind them.
- `--detach-players`: everybody goes to the join page, and the copy's companies stay with nobody behind them. Follow it with `reset players` to
  have the copy's economy and no old companies.

A copy has the whole government record of absences, companies that stand still, and rejoins that wait, so they come back as they were (with
`--detach-players` the rejoins are cancelled).

A rebalance that is under way is in the copy too, with the steps that are done. Restoring puts it back, and ends one that was not in the copy.

The open week keeps its deadline and becomes the week after the copy. The tick job's own pre-week files (`SNAPSHOT_DIR`) are named by week, so weeks
that are run again overwrite them. They hold no orders and no accounts, which is why copies do not use them.

## Reset all players

Every company of a person is wound up as in a wipe of one account (`startAgain`), in the realm's order, and all accounts go to the join page. They get
start money, the welcome boost and new ids like anybody new, and no wipe is counted. The dry run prints each of these with its amounts.

| Left behind | What happens | Why |
| --- | --- | --- |
| Buildings, machines, stock | Sold off and gone | A computer-run company builds its own where there is custom |
| Land and empty plots | Back to the cities, which pay for it | As in a wipe; prices follow from use |
| Mines, and finds on plots | Gone with what is left in them | Handing them out would favour whoever joins first. Finds on the public list stay, and so does how hard the ground was worked |
| Shares in players' companies | Each holder (investors, government) gets their part of what is left; the listing ends | The order every winding-up follows |
| Bonds and loans of players' companies | Paid before shareholders, as far as it goes; lenders lose the rest | Same |
| Founders' shares and bonds in other companies | Pass to the investors for nothing | Selling them took 65 to 95% of the investors' cash, and computer-run companies would have found no buyer for a bond for months |
| Bonds that players' companies hold | Sold to the investors | Creditors need the money |
| Lanes, ports, airfields | Close; freight goes by public carrier | Computer-run carriers look for gaps every quarter (`carrierStep`) |
| Frozen companies | Wound up like the others; a rejoin that waits is cancelled | Their players start anew with everybody else |
| Absence loans | Paid from what the company fetches, after the bank and before taxes, bondholders and shareholders; the rest is written off in the government's record (`gov.absence`) | Same as one wipe, and nobody is left to owe it |
| What the government holds of players' companies for founders who went away | Paid out like any other outside holder | It bought them at market price and bears the same risk |
| What it holds of computer-run companies | Stays: shares go on being sold to the investors, 1/20 of each holding a week, and bonds run until they are paid back | Those companies carry on |
| Waiting orders | Cancelled | Their founders are gone |
| People waiting for a company | Still get it, under the name they asked for | They have nothing to lose |
| History | Past orders, takeovers, closed bonds and the names of gone companies stay | No ranking is stored anywhere |

One empty company that nobody plays stays as the world's first, as in a new world: the first person's company is still the root of the state.

### How much it shakes the economy

Measured with `scripts/reset-jolt.ts`: 50 scripted players, reset at week 150, beside the same world without the reset.

| | Ordinary players | $10M each | $40M each |
| --- | --- | --- | --- |
| Players' share of capacity / company jobs | 0.5% / 0.3% | 2.3% / 1.7% | 4.2% / 3.3% |
| Prices, weeks 1 to 4 | Middle +0.3%, none over 5% | None over 5% | One over 5%: Office Workstations +18, +32, +44, +52% |
| Wages, weeks 1 to 4 | -2.6% to +4.6% | -3.7% to +1.6% | -7.0% at worst (week 1), -0.7% to +2.7% in week 4 |
| Computer-run capacity, week 4 | 0.0% | +1.0% | +0.8% |
| People, week 4 | -4.1% | -7.8% | -7.8% |
| Computer-run companies that failed | 0 | 0 | 0 |

With ordinary players it is hardly different from the world without the reset. With very rich ones, population falls for about 12 weeks (-20.7%) and
computer-run capacity follows (-3.9%, where it would have grown). Workstations reach +76% by week 12; they were rising without the reset too (+35%).
Two things soften it: at most 2% of people leave in a week (`K.popMaxWeeklyChange`), and securities pass for nothing. The workstation
jump is left as it is: it shows when players carried most of one product. Real players may concentrate more than the scripted ones, so read the dry run.

**What to expect in a world of rich players.** At $40M each, the price of one product rose 52% in four weeks and 76% in twelve. The reset takes away whatever
players made, and computer-run companies add only about 7% a month, so a product that players made much of stays dear for months. Prices of
what is made from it follow. It is not a fault and the world stays sound, but:

- Newcomers meet a high price there. It is a good first business for whoever sees it, and not a fair test of that product's tuning.
- Look at prices before you reset (market shares show which products players carry), and let the world run on for 12 weeks or more before you judge numbers.
- For a calm start, save a copy of the mature economy while players are few, and restore that one.

### Why there is no `--over` for it

Sending players out over several weeks was tried on the $40M world above, and it does not soften anything:

| Players leave over | Worst wage move | Workstations, week 12 | Workstations, week 24 | People, week 12 |
| --- | --- | --- | --- | --- |
| 1 week | -11.7% | +76% | +81% | 260,000 |
| 4 weeks | -10.5% | +105% | +112% | 260,000 |
| 8 weeks | -10.9% | +102% | +112% | 260,000 |

Computer-run companies fill a gap at their own pace and only once it is there, and people leave at 2% a week either way. It would not be cheap either: the tick job
would have to cut accounts loose and cancel orders while it resolves a week, and carry on after a held one, and those who are out could join again among players who still
have everything. To soften a reset, restore a copy from before players grew large.

## Reset the world

A new world from today's settings (`newWorld`), with the world's number as its seed unless `--seed` gives another. Orders and weeks of the old world go.
The government's record of absences starts empty. Every account goes to the join page with sign-ins intact, and people who were waiting for a company ask again. Saved copies stay.

## Who gains and who loses

`compare` runs a world twice in memory, as it is and with a change, and shows what differs after 12 weeks (`src/ops/who.ts`, on `compareFix`). It takes a saved copy by name, or
the world as it is now. It never writes, not even to the log. The dry runs of `rebalance` and `reset economy` end with the same report.

```
npm run operator -- compare mature --with reset-economy
npm run operator -- compare mature --set K.cities.realmPopulation=286000 --with rebalance
```

- `--set` tries a number of `K`, `F`, `LAND`, `TRANSPORT` or `RECIPES` before it is deployed. With `--with rebalance`, saved numbers follow it as the real command would make them.
- For each player's company and founder: net worth, what the change does to it at once, company and personal cash, profit and rating. Then the poorest, middle and richest third, prices by product,
  wages by city, people, people out of work, and computer-run companies.
- **Nobody decides anything in either run.** It shows whom a change hits, not what players will do about it. Many idle companies lose money in both runs.
- Changed code cannot be compared with old code in one process. Run the copy under each version and compare the two.
- Two tables the engine works out once and keeps (worn machines, who uses a product) do not feel `--set`. The report says so when it matters.

## Rebalance in place

New tuning numbers for a running world. Most need nothing but a deploy. `rebalance` is for the others: numbers worked out from the settings when the world was made, and saved.

1. Deploy the new settings. 2. Run `rebalance` to see what is out of line and who gains and loses. 3. Run it with `--confirm`. It then takes one step just before each of the next 4 weeks (`--over`).

**What it moves** (`src/server/tick/rebalance.ts`):

| Number | How |
| --- | --- |
| People (`popBase`, `cities[].people`), and jobs at other employers with them | Toward what a new world of the same seed opens with. People who came for players' companies stay |
| Wage index, and size and base price of districts | Same |
| Minerals in the ground | The record of how much there is and how much is dug up is scaled with the new size. Deposits that players have keep their size |
| Sites of computer-run companies | By what the realm needs under the new settings against the old, at most 4 times as many or a quarter. New ones are paid for by the investors, for shares; closed ones are sold as the companies do it themselves. A product that is new to the world gets its first makers |
| What those companies ask | Worked out again for products that are more than 5% off, and moved there step by step |
| Prices of goods that no computer-run company makes | Held at last week's price, then let go over about ten weeks |

Loans, bonds, land that is owned, book values and founders stay. In a world whose settings have not changed there is nothing to do, and the command says so. In the first weeks after an economy-only reset it can
list asking prices: the new companies set those themselves at the end of the month.

**Where the schedule is kept.** In the operator's own table (`game.rebalances`: plan, weeks, steps done), not in the saved world. The tick job reads it and takes the step in the week's own transaction, under the
world's lock. So the engine and the save number are untouched, and a world without a rebalance runs exactly as before. A step is worked out from the world, the plan and its number, so a week that is run again gives
the same.

- A week that is held keeps the step for its next try.
- If a week cannot be resolved with the step but can without it, it is published without, and the rebalance ends. `log` and the week's notes say why. A rebalance never costs a week.
- Only one at a time. `rebalance stop` ends it; what its steps changed stays. `reset economy` and `reset world` end it, `reset players` does not.

**One sample**, 50 rich players at week 150, 10% more people in the realm over 4 weeks: 39 players richer and 11 poorer after 12 weeks, $0.35M in all on $416M. The middle price falls 0.6%, wages move by -2.0% to 0.0%, and
people out of work go from 28.6% to 29.9%.

**Applies by itself at the next week.** The engine reads these from `src/data` every time: `K`, `F`, `LAND`, `TRANSPORT`, and recipes through `tunedRecipes()`
(`src/data/balance.ts`): wages (`K.weeklyWage`), taxes, household baskets, output and inputs per building, staffing, wear, freight rates, price bounds,
build costs of new buildings, Complexity caps.

Two of them do not move at once:

- **Market prices.** `computePrice` (`src/engine/market.ts`) is the reference price times a factor for pressure, but for a product that computer-run
  companies make, the price goes on from last week's and follows real sales (`refreshPrices`). A new reference price reaches it as those companies ask differently, which they do monthly (`priceFromCost`).
  Only products they do not make jump at once, and `rebalance` holds those.
- **Computer-run companies.** They price for `K.aiTargetReturn` plus `RIVAL_RETURN_ADJ` (`src/data/rivalReturns.ts`), a generated table: after a change of recipes, costs or
  wages run `npm run gen:returns`, or they price for the old world. Capacity follows at 7% a month up (`K.aiGrowStep`) and 10% down (`K.aiShrinkMax`).

**Saved in the world, so it does not move by itself:**

The list `rebalance` was made from, with what would be risky to move:

| Number | Where | Deriving it again | Risk |
| --- | --- | --- | --- |
| Market price, pressure, city prices | `market.price`, `.pressure`, `.cityPrice` | Reference at zero pressure, or leave: they close most of the gap in weeks | Low. Stock is booked at cost, so no books change |
| Computer-run companies' size and cash | `facilities[].count`, `ledger.cash` | `realmSiteNeeds` gives the target; `addBlock` or the shrink rule in `rivals.ts` moves toward it | Medium: a resize moves jobs and needs money from somewhere |
| Book value of buildings and machines | `facilities[].book`, `accumDep` | Leave. It is what was paid | High if changed: profit, grades and tax change with no trade. New buildings cost the new amount, so early owners gain or lose |
| Cities: number, place, climate, wage index | `cities[]`, from `newCities` | Wage index can be set; the rest is where everything stands | Low for the wage index, very high for the rest |
| People | `popBase`, `popExtra` | Scale `popBase`; `populationStep` carries `popExtra` on | Medium: it scales demand and labour together, but `cities[].people` and `otherJobs` must move with it |
| Jobs at other employers, usual idle rate | `otherJobs`, `usualIdle` | The last part of `seedRivals`; `usualIdle` is set again when removed | Medium: wages jump if `otherJobs` is wrong |
| Districts: size and base price | `cities[].districts`, from `LAND.districts` | Rewrite size and base price, then `recountLand` and `publishLand` | Medium: an area below what is in use leaves no land to buy |
| Land under a building | `facilities[].land.owned` | Leave: an owner keeps the plot they bought | High if changed: takes or gives property |
| Deposits | `facilities[].reserve`, `plots[].find`, `ground` | Multiply what is left by new size over old | Medium: value changes at once, and differently by player |
| Loan rates and coupons | `taxLoan`, `takeoverLoan`, `absenceLoan`, `capital.bonds[]` | Leave: agreed terms | High if changed: it rewrites contracts |
| Credit grades | `credit.grade` | Nothing: `rerate` runs monthly | Low |
| Investors' money | `capital.pool` | A booked contribution or payout | Medium: `assertCapitalConserved` must still hold |
| Founders: skills, start money, boost time, free allowance | `founder`, `welcomeUntil`, `run.freeIn` | Leave: new numbers are for new founders | Unfair between players, not unsound |
| Building and survey time under way | `buildTicksLeft` | Leave | None |

**A new product** (for a DLC) gets no computer-run maker by itself until 96 weeks after a player first sells it (`entryStep`, `K.aiEntryDelayTicks`). `rebalance` gives it its first makers.

## Economy-only reset

`reset economy` starts computer-run companies, prices, wages and the spread of people over cities again, as in a new world (`restartEconomy` in `src/server/operator/economy.ts`). Players keep companies, cash, buildings, land, finds,
skills, debts, accounts and waiting orders.

| Link between the two | What happens |
| --- | --- |
| Shares and bonds of computer-run companies held by founders, players' companies, people outside and the government | Paid in cash at the last price, bonds with the interest that has built up. Players did not choose the day, so nobody pays a fee |
| Where that money comes from | The investors bring it in: `pool.contributed`, booked as a loss in `pool.income`. Nothing appears without an entry |
| What investors hold of the old companies | Written off at what they paid. Their cash is brought up to what a new world has, if it is lower |
| Cash of the old companies | Pays lenders and taxes owed; the rest leaves with the investors (`pool.distributed`). Buildings and stock are gone |
| Money of the new companies | From the investors (`pool.contributed`), as in a new world |
| Computer-run companies in players' companies | They hold nothing there. `assertCapitalConserved` forbids bonds, and shares are held by founders, investors, people outside and the government only |
| What investors (the household fund), the government and people outside hold in players' companies | Stays, and so do the companies' listings |
| Contracts | There are none between companies. Trade is settled every week |
| Lanes, ports, airfields of the old companies | Close. Freight there goes by public carrier until a new one looks at the gap, every quarter. Players' stay open |
| Frozen companies, and what was lent while players were away | Stay as they are. What the government holds of computer-run companies for absent founders is paid to it and booked as sold |
| Players' trades since the last week | Stay and count for the coming one |
| Waiting orders | Stay. One for shares or bonds of an old company is refused when its week comes |
| Land | The old companies' plots go back and land is priced again. Players' plots do not move |
| Finds on the public list, and how hard the ground was worked | Stay: players' mines depend on them |
| People who came for players' companies | Stay, or a third of the realm would be out of work |
| What the new companies make | What the realm needs less what players really made last week, and at least a fifth of it |
| A week that is held | The reset works, and the week is run again with it |

**Two samples**, 50 players at week 150, compared after 12 weeks with nobody deciding anything:

| | Rich players ($10M each) | Ordinary players |
| --- | --- | --- |
| Net worth of all now | $416.10M | $34.17M |
| At once | +$0.76M (shares at the middle price, not at what a sale would bring) | $0 |
| After 12 weeks | -$12.13M: 11 richer, 39 poorer | -$1.22M: 17 richer, 29 poorer, 4 the same |
| Poorest, middle, richest third | -0.9%, -4.0%, -2.9% | -0.3%, -3.6%, -5.5% |
| Prices, middle | -0.6%, and 55 of 96 move by 1% or more | -0.9%, 55 of 96 |
| Out of work | 28.6% > 32.2% | 29.5% > 33.2% |
| Assets of computer-run companies | -22.7% | -27.2% |

**What to know before using it**

- It makes the economy young, not better. A new world opens with 35% out of work and smaller companies, so there is less demand than in a mature one, and players with much capacity lose most.
- It rests on several parts of the engine: whatever a later version adds to what computer-run companies own or what the market remembers must be added to `restartEconomy` too. `assertSound` finds missing money, but not a
  forgotten market memory. The list is in step 4 there.
- With players who make most of a product, the new makers are small (a fifth of the need). If those players stop, that product is dear for months.
- To undo it, restore the automatic copy.

## What still forces a full reset

Old saves upgrade themselves (`UPGRADES` in `src/engine/migrate.ts`, now at 11). That keeps a world loading. It does not make an old world look like a new one.

**A full reset, or a loss nobody would accept:**

- Another number or layout of cities (`K.startingCities`, `newCities`). Buildings, stock (`invAt`), lanes, wages and prices all go by a city's position. Adding one at the end is possible with work; moving or removing one is not.
- Taking out a product or recipe in use. Every building, stock, contract and price that names it needs a replacement.
- Another calendar (`K.ticksPerYear`, `ticksPerMonth`). Loan terms, tax years, and monthly history are saved as week numbers.
- A new way of seeding computer-run companies, if the old world is to show it. Only new worlds run `seedRivals`. `reset economy` is enough here.
- A change that makes past play unfair, such as a money exploit that was used. `reset players` is enough if the economy is healthy.

**Never:**

- New fields and ledger accounts: absence loans (8 to 9), households.
- Another unit: shares went from whole to thousandths (4 to 5).
- New ids for companies and founders.
- A new model for one part: finds (3 to 4). Even city maps and computer-run companies were once added to old saves (0 to 1), at the price of redrawing the cities.
- Any number in `src/data` in the first list [above](#rebalance-in-place), new screens, new orders, new products.
