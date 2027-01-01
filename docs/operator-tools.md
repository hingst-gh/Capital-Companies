# Operator tools

Commands for whoever runs the server during a playtest: keep and put back copies of the world, send all players back to the join page, start a
new world. They run from a command line that can reach the database. No HTTP route leads to them (`tests/operator.test.ts` checks it).

- [Running them](#running-them)
- [Saved copies](#saved-copies) · [Reset all players](#reset-all-players) · [Reset the world](#reset-the-world)
- Not built, only worked out: [rebalance in place](#rebalance-in-place) · [economy-only reset](#economy-only-reset) ·
  [what still forces a full reset](#what-still-forces-a-full-reset) · [who gains and who loses](#who-gains-and-who-loses)

## Running them

`DATABASE_URL` names the database, as for `npm run tick`. Run `npm run db:migrate` once first (`010_operator.sql`).

```
npm run operator -- copy save <name>
npm run operator -- copy list
npm run operator -- copy restore <name> [--keep-players | --detach-players]
npm run operator -- copy delete <name>
npm run operator -- reset players
npm run operator -- reset world [--seed <n>]
npm run operator -- name <new name>      # what --confirm wants to hear
npm run operator -- log
```

A command that changes something prints what it would do and stops. To do it, run it again with `--confirm <world name>`. A world is called
`world-<id>` until `name` gives it another. `--world <n>` picks another world than 1.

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

## Reset the world

A new world from today's settings (`newWorld`), with the world's number as its seed unless `--seed` gives another. Orders and weeks of the old world go.
The government's record of absences starts empty. Every account goes to the join page with sign-ins intact, and people who were waiting for a company ask again. Saved copies stay.

---

The rest is analysis. None of it is built.

## Rebalance in place

New tuning numbers for a running world. Most need nothing but a deploy.

**Applies by itself at the next week.** The engine reads these from `src/data` every time: `K`, `F`, `LAND`, `TRANSPORT`, and recipes through `tunedRecipes()`
(`src/data/balance.ts`): wages (`K.weeklyWage`), taxes, household baskets, output and inputs per building, staffing, wear, freight rates, price bounds,
build costs of new buildings, Complexity caps.

Two of them do not move at once:

- **Market prices.** `computePrice` (`src/engine/market.ts`) is the reference price times a factor for pressure, so a new reference price shows at once. Real sales then
  pull it back by half the gap a week (`K.realPriceBlend`) until computer-run companies ask differently, which they do monthly (`priceFromCost`).
- **Computer-run companies.** They price for `K.aiTargetReturn` plus `RIVAL_RETURN_ADJ` (`src/data/rivalReturns.ts`), a generated table: after a change of recipes, costs or
  wages run `npm run gen:returns`, or they price for the old world. Capacity follows at 7% a month up (`K.aiGrowStep`) and 10% down (`K.aiShrinkMax`).

**Saved in the world, so it does not move by itself:**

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

**A new product** (for a DLC) gets no computer-run maker until 96 weeks after a player first sells it (`entryStep`, `K.aiEntryDelayTicks`). To have
makers from the start, an operator command would open blocks for it with `realmSiteNeeds` and `addBlock`.

**Phasing in a large change.** Keep a list in the world: path of the number, old value, new value, first week, number of weeks. At the start of each tick set every
number on it as a function of the week alone, then call `touchTuning()`. It stays deterministic, a restored copy carries its own list, and eight to
twelve weeks gives computer-run companies two or three monthly decisions. Needed with it: every world in one process must set its numbers before it runs, as `K` is
shared; and the server's catalog and previews must read the same numbers. Saved numbers above move by an operator command at a week boundary with a copy
first. The list is a small change. The care is in the second point, as a preview with other numbers than the tick would mislead players.

## Economy-only reset

Computer-run companies, prices, wages and population back to a healthy start, while players keep cash, buildings, land, skills and debts.

**What ties the two together**

| Link | What to do |
| --- | --- |
| Players' shares in computer-run companies | Pay the last price (`listing.mid`) in cash and close the listing |
| Players' and their companies' bonds of them (`personal.portfolio.bonds`, `bondsOwned`) | Pay face value and what has accrued; take them off both books |
| Where that cash comes from | It must be booked. The investors' cash may not cover it, so an entry in `w.gov` beside the absence book |
| What investors hold of them | Written off against `pool.income`, then a fresh start of the pool's cash |
| What the government holds of them (`gov.absence.shares`) | Same, through `governmentSold` |
| Computer-run companies in players' companies | None. `assertCapitalConserved` forbids them to hold bonds, and shares are held by founders, investors, people outside the game and the government only. Investors' and the government's claims on players stay |
| Lanes and terminals they own | Close, or hand to the new carrier. Otherwise freight is public for a quarter |
| Trades since the last week (`w.early`) | Run it between weeks and drop or settle them first |
| Land | Their plots go back; `recountLand`. Players' plots do not move |
| Finds and worked ground | `ground` stays, as players' deposits depend on it |
| Takeover of one of them under way | Refuse to run, or cancel it |

**It was tried** in a throwaway script of about 40 lines on copies of two worlds at week 150, one with ordinary and one with rich players: pay out, close their listings and bonds, `seedRivals`, and put players'
companies back. Both stayed sound (`assertSound`) for 24 weeks and no company failed. The middle price was 11.5% over reference after 24 weeks; a new world has
11.6% and the mature ones 13.0 to 13.2%. Founders' net worth was the same at once ($416.1M to $416.9M, rich players). After 24 weeks with nobody deciding anything it was $368M, against
$392M without the reset. It also showed what a real one must do better:

- `seedRivals` overwrites `w.rivals`, which also holds all players but the first. It needs a variant that keeps them.
- It sizes companies as if players did not exist. Players' capacity must come off `realmSiteNeeds`; without that, workstations fell 28%.
- `popExtra` must stay. Dropping it gave 35% jobless at the start.
- $75.7M of cash for shares had no counter-entry.

**Design.** A function `restartEconomy(w)` beside `players.ts`, in this order: settle securities, close listings, lanes and land, clear the market numbers, seed with players' capacity taken off,
set `otherJobs` with players' jobs counted, relink, assert. `change` in `commands.ts` gives it the dry run, copy and log. About 250 to 350 lines with the changes to `seedRivals`, plus tests: about the size of
`reset players`.

**Verdict: costly, not fragile.** The links are few and every one is checked by an existing assertion, so a mistake stops the command rather than the
world. The cost is in fairness: margins of all players change in a week, and those who hold shares are cashed out at the last price. With copies
and a rebalance in place, it is worth building only once a mature economy has gone wrong and players must keep what they have.

## What still forces a full reset

Old saves upgrade themselves (`UPGRADES` in `src/engine/migrate.ts`, now at 10). That keeps a world loading. It does not make an old world look like a new one.

**A full reset, or a loss nobody would accept:**

- Another number or layout of cities (`K.startingCities`, `newCities`). Buildings, stock (`invAt`), lanes, wages and prices all go by a city's position. Adding one at the end is possible with work; moving or removing one is not.
- Taking out a product or recipe in use. Every building, stock, contract and price that names it needs a replacement.
- Another calendar (`K.ticksPerYear`, `ticksPerMonth`). Loan terms, tax years, and monthly history are saved as week numbers.
- A new way of seeding computer-run companies, if the old world is to show it. Only new worlds run `seedRivals`. An economy-only reset would do here.
- A change that makes past play unfair, such as a money exploit that was used. `reset players` is enough if the economy is healthy.

**Never:**

- New fields and ledger accounts: absence loans (8 to 9), households.
- Another unit: shares went from whole to thousandths (4 to 5).
- New ids for companies and founders.
- A new model for one part: finds (3 to 4). Even city maps and computer-run companies were once added to old saves (0 to 1), at the price of redrawing the cities.
- Any number in `src/data` in the first list [above](#rebalance-in-place), new screens, new orders, new products.

## Who gains and who loses

A report, on a saved copy, of what a rebalance or economy reset does to each player.

**There now** (`src/ops`): `compareFix` (`compare.ts`) runs one world twice, with and without a change to `K` or another table, and lists founders by change in net worth,
companies by equity, failures, goals and flags. `drive` lets a script play both. `recordTick` and `buildReport` give the numbers per week. It changes no world. Only
`tests/ops.test.ts` calls it.

**Missing:**

1. A command that loads a row of `game.world_copies` and runs it. Nearly free: `lookAtCopy` in `src/server/operator/copies.ts` reads one already.
2. A change to the world itself (`transform(w)`) beside the change to `K`. Without it, neither the saved numbers above nor an economy reset can be compared.
3. A table for week 0: what each player gains or loses at the moment of the change, before the economy answers.
4. Comparing two versions of the code. `compareFix` changes numbers in one process. For code, run the copy under each version and compare the two records.
5. Company names beside ids, and the split by size of player: whether beginners or the rich pay for it.
6. Two tables the engine works out once and keeps (worn machines, who uses a product) do not feel the change. The report says so when it matters.

Items 1, 2, 3 and 5 are about 150 lines. They are worth building before any rebalance: they show whom it hurts. All results assume standing
settings or a script; real players adapt.
