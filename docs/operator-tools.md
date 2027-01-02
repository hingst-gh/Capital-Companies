# Operator tools

This guide is for whoever runs the server during a playtest. It describes commands that are built and tested: keep and put back copies of the world, send all players back to the join page, start the
economy or the whole world again, bring a running world in line with new settings, see who gains and who loses by it, and read the health and exploit report. The game is not live yet, so they have only been used on test worlds.

They run from a command line that can reach the database. No HTTP route leads to them (`tests/operator.test.ts` checks it). Some words used below: a **week** is one tick of the game, a **dry run** shows what a command
would do without doing it, and a **seed** is the number a world's map is made from.

- [Running them](#running-them)
- [Saved copies](#saved-copies) · [Reset all players](#reset-all-players) · [Reset the world](#reset-the-world)
- [Who gains and who loses](#who-gains-and-who-loses) · [Rebalance in place](#rebalance-in-place) · [Economy-only reset](#economy-only-reset)
- [Health and exploit report](#health-and-exploit-report)
- [When a week is held](#when-a-week-is-held)
- [What still forces a full reset](#what-still-forces-a-full-reset)

## Running them

`DATABASE_URL` names the database, as for `npm run tick`. Run `npm run db:migrate` first: the commands need all 14 migrations, and refuse to run without the last. In the container image, which has no npm, the
command is `node src/server/operator/main.ts` in place of `npm run operator --`.

```
npm run operator -- copy save <name>
npm run operator -- copy list
npm run operator -- copy restore <name> [--keep-players | --detach-players]
npm run operator -- copy delete <name>
npm run operator -- reset players
npm run operator -- reset economy
npm run operator -- reset world [--seed <n>] [--grow <weeks>]
npm run operator -- rebalance [--over <weeks>]
npm run operator -- rebalance stop
npm run operator -- compare [<copy>] [--with rebalance [--over <weeks>] | --with reset-economy] [--set K.<name>=<number>]...
npm run operator -- report [--weeks <n>] [--json]
npm run operator -- name <new name>      # what --confirm wants to hear
npm run operator -- log
```

A command that changes something prints what it would do and stops. To do it, run it again with `--confirm <world name>`. A world is called
`world-<id>` until `name` gives it another. `--world <n>` picks another world than 1.

`compare`, `rebalance` and `reset economy` also take `--weeks <n>` (how far the report looks ahead: 12, or as many as `--over` if that is more), `--all` (list every player and price) and `--seed <n>` (only
needed when the seed of the world's map is not found). A world made with a `WORLD_DICE` does not hold its seed, so have the seed in `WORLD_SEED` for these three: it is tried and never printed. Without it they say that it was not found, and leave out
what a new world opens with. They say so too when the number there is not this world's, and refuse one that is no seed at all.

Copies are named with small letters, digits, dots, hyphens and underscores, 60 at most, and not beginning with `auto-`. Worlds are named with 2 to 40 small letters, digits and hyphens. Players never see either.

With `--confirm`, a command (`change` in `src/server/operator/commands.ts`):

1. refuses while a week is being resolved: it takes the tick job's own lock (`WORLD_LOCK`, `src/db/ticks.ts`), and the next week waits for it. A week that has been closed for over ten minutes with nobody at work on it does not count: the job must have died;
2. keeps a copy `auto-<time>-before-<command>`, which undoes it;
3. makes the change, reads the world back from the database, and runs `assertSound` and `assertCapitalConserved`;
4. writes time, command and summary to `game.operator_log`.

All four are one transaction: if anything fails, nothing has changed. `copy save` takes nothing away, so it acts at once. `copy delete` and `name`
leave the world alone, so they keep no copy. Nothing deletes automatic copies, so clear them out now and then.

A `pglite:` folder opens in one process at a time, so stop the server first. With Postgres the server can keep running: an open page shows the
new world or the join page at its next request.

## Saved copies

A copy is one row in `game.world_copies`: the world, its week, its published weeks, its orders (all that wait, each founder's last 100 that were dealt with, and older ones that later orders may refer to), a rebalance that is under way, and which
account plays which founder, as account ids. No email address, session or passkey is in it. It is compressed and carries a checksum.

| World | Copy | Unpacked |
| --- | --- | --- |
| New, after one week | 50 kB | 0.31 MB |
| 50 scripted players, week 150 | 0.74 MB | 3.73 MB |
| The same with rich players ($10M each) | 1.10 MB | 5.64 MB |

These are worlds without past orders, so real ones are larger. On the machine they were measured on, saving took about a second and restoring about two. Copies made by an older version upgrade when they are restored (`upgradeSave`). One made by
a newer version is refused.

**Restoring asks about players.** Without a choice, the command shows what both would do.

- `--keep-players`: an account that exists today and had a company in the copy gets it back. Those who joined since go to the join page. Companies
  whose account is gone run on with nobody behind them.
- `--detach-players`: everybody goes to the join page, and the copy's companies stay with nobody behind them. Follow it with `reset players` to
  have the copy's economy and no old companies.

With a company an account also gets back what it had drawn from its grant reserve when the copy was made. A copy from before migration 013 does not say,
and then it stays as it is today. Accounts that go to the join page keep today's. `reset players` leaves every account's reserve as it is. `reset world` fills
them all: it is a new world, and no player can bring it about.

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
Players do not see it: it is on no leaderboard, not in the list of companies and not in the number on the landing page (`src/server/views/played.ts`). The same goes for other companies
with nobody behind them, as after `--detach-players`, except that one with listed shares or with bonds stays in the list of companies, as the boards name it. Its stores are left out of a city's list of stores in the same way.
It is called `Unplayed Starter Company No. 0` (`src/server/starter.ts`), so that players can have the name `My Company`. A world made before it got that name keeps `My Company` for it until `reset world` (or `reset players`).

### How much it shakes the economy

Measured with `scripts/reset-jolt.ts` on 2027-01-01: 50 scripted players, reset at week 150, beside the same world without the reset. Each column is one run with seed 1, so read it as an example. To repeat it, run
`node scripts/reset-jolt.ts 50 150 12 1 <millions>`, with 0, 10 or 40 for the last number.

| | Ordinary players | $10M each | $40M each |
| --- | --- | --- | --- |
| Players' share of capacity / company jobs | 0.4% / 0.3% | 2.5% / 1.8% | 4.7% / 3.8% |
| Prices, weeks 1 to 4 | Middle +0.2% at most, none over 5% | Middle +0.2% at most, none over 5% | One over 5%: Office Workstations +8, +14, +19, +22% |
| Wages, weeks 1 to 4 | -1.1% to +3.4% | -12.1% at worst (week 1), -1.7% to +2.6% in week 4 | -20.0% at worst (week 1), -11.4% to +2.8% in week 4 |
| Computer-run capacity, week 4 | -0.2% | +0.6% | +0.5% |
| People, week 4 | -4.1% | -7.8% | -7.8% |
| Computer-run companies that failed | 0 | 0 | 0 |

With ordinary players, prices and wages are hardly different from the world without the reset. With very rich ones, population falls for about 12 weeks (-21.5%) and
computer-run capacity follows (-5.1%, where it would have grown by 3.7%). Two things soften it: at most 2% of people leave in a week (`K.popMaxWeeklyChange`), and securities pass for nothing.

**What to expect in a world of rich players.** At $40M each, one product jumped in the first weeks: after four weeks it cost 22% more, against 6% more without the reset. By week 8 it was no dearer than it would have been anyway.
Wages in some places fell sharply at first. It is not a fault and the world stays sound, but:

- Real players may make more of one product between them than the scripted ones did, and then the jump is larger. Read the dry run, and look at prices and market shares before you reset.
- Let the world run on for 12 weeks or more before you judge numbers.
- For a calm start, save a copy of the mature economy while players are few, and restore that one.

### Why there is no `--over` for it

Players always leave all at once. Sending them out over several weeks was tried on an earlier version and left out, because it softened nothing. The script for that trial is not in the repository, so its numbers cannot be checked
and are not given here. The reasons still hold: computer-run companies fill a gap at their own pace and only once it is there, and people leave at 2% a week at most either way. It would also make the tick job more complicated. To soften a
reset, restore a copy from before players grew large.

## Reset the world

A new world from today's settings (`newWorld`), from the seed that `--seed` gives, or else the secret one in `WORLD_SEED` ([the seed of the map](deploy.md#the-seed-of-the-map)), or else the world's number, which is public. No command prints the seed or puts it in the log, but `--seed` leaves it in the history of your shell. As a one-off job in the cloud, give that job the secret: `--set-secrets=…,WORLD_SEED=world-seed:latest,WORLD_DICE=world-dice:latest`. The dice start from `WORLD_DICE` if it is set, or else from the seed. With the same dice as before, a company with the same id finds the same again, so put a new number there too if players have played. For another map, change `WORLD_SEED` first: the same seed gives the same one. Orders and weeks of the old world go, and a rebalance that is under way ends. The week that is open keeps its times and becomes week 1.
With `--grow <weeks>`, 200 at most, the new world is first played that many weeks forward without players, as `npm run tick -- --new --grow` does ([the tick job](deploy.md#the-tick-job)); after 60 weeks the open week becomes week 61.
The government's record of absences starts empty. Every account goes to the join page with sign-ins intact, and people who were waiting for a company ask again. Saved copies stay.

## Who gains and who loses

`compare` runs a world twice in memory, as it is and with a change, and shows what differs after 12 weeks, or as many as `--weeks` says (`src/ops/who.ts`, on `compareFix`). It takes a saved copy by name, or
the world as it is now. It never writes, not even to the log. It needs a change to compare: `--with`, `--set` or both. The dry runs of `rebalance` and `reset economy` end with the same report.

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

1. Deploy the new settings. 2. Run `rebalance` to see what is out of line and who gains and loses. 3. Run it with `--confirm`. The tick job then takes one step just before each of the next 4 weeks, or as many as `--over` says (1 to 52).

**What it moves** (`src/server/tick/rebalance.ts`):

| Number | How |
| --- | --- |
| People (`popBase`, `cities[].people`), and jobs at other employers with them | Toward what a new world of the same seed opens with. People who came for players' companies stay |
| Wage index, and size and base price of districts | Same |
| Minerals in the ground | The record of how much there is and how much is dug up is scaled with the new size. Deposits that players have keep their size |
| Sites of computer-run companies | By what the realm needs under the new settings against the old, at most 4 times as many or a quarter. New ones are paid for by the investors, for shares; closed ones are sold as the companies do it themselves. A product that is new to the world gets its first makers |
| What those companies ask | Worked out again for products that are more than 5% off, and moved there step by step |
| Prices of goods that no computer-run company makes | Held at last week's price, then let go over about ten weeks |

Loans, bonds, land that is owned, book values and founders stay. In a world whose settings have not changed there is nothing to do, and the command says so. In the first weeks of a new world, or after an economy-only reset, it can
still list asking prices: the new companies set those themselves at the end of the month.

**Where the schedule is kept.** In the operator's own table (`game.rebalances`: plan, weeks, steps done), not in the saved world. The tick job reads it and takes the step in the week's own transaction, under the
world's lock. So the engine and the save number are untouched, and a world without a rebalance runs exactly as before. A step is worked out from the world, the plan and its number, so a week that is run again gives
the same.

- A week that is held keeps the step for its next try.
- If a week cannot be resolved with the step but can without it, it is published without, and the rebalance ends. `log` and the week's notes say why. A rebalance never costs a week.
- Only one at a time. `rebalance stop` ends it; what its steps changed stays. `reset economy` and `reset world` end it, `reset players` does not.

**One sample** (2027-01-01), 50 rich scripted players at week 150, 10% more people in the realm over 4 weeks: 41 players richer and 9 poorer after 12 weeks, $0.51M richer in all on $383M. The middle price falls 0.7%, wages move by -2.2% to +2.9%, and
people out of work go from 28.7% to 30.0%.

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

**A new product** (for an expansion; none is built) gets no computer-run maker by itself until 96 weeks after a player first sells it (`entryStep`, `K.aiEntryDelayTicks`). `rebalance` gives it its first makers.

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

**Two samples** (2027-01-01), 50 scripted players at week 150, compared after 12 weeks with nobody deciding anything:

| | Rich players ($10M each) | Ordinary players |
| --- | --- | --- |
| Net worth of all now | $383.15M | $29.11M |
| At once | +$0.75M (shares at the middle price, not at what a sale would bring) | $0 |
| After 12 weeks | -$8.87M: 8 richer, 42 poorer | -$0.58M: 22 richer, 20 poorer, 8 the same |
| Poorest, middle, richest third | -1.3%, -3.5%, -2.0% | +0.1%, -1.4%, -3.8% |
| Prices, middle | -0.5%, and 53 of 96 move by 1% or more | -1.0%, 57 of 96 |
| Out of work | From 28.7% to 32.2% | From 29.5% to 33.2% |
| Assets of computer-run companies | -22.3% | -27.3% |

**What to know before using it**

- It makes the economy young, not better. A new world opens with about 35% out of work and smaller companies, so there is less demand than in a mature one, and players who already have capacity to fill tend to lose.
- It rests on several parts of the engine: whatever a later version adds to what computer-run companies own or what the market remembers must be added to `restartEconomy` too. `assertSound` finds missing money, but not a
  forgotten market memory. The list is in step 4 there.
- With players who make most of a product, the new makers are small (a fifth of the need). If those players stop, that product is dear for months.
- To undo it, restore the automatic copy.

## Health and exploit report

`report` measures the last weeks against the owner's goals and lists patterns that may be exploits, each with who took part, the figures and an innocent explanation (`src/ops`). It changes nothing. `--weeks <n>` looks at
the last n weeks (480, all that are kept, if left out), and `--json` gives everything as data. `WATCH_RULES`, a JSON object of numbers, replaces the placeholder thresholds of `src/ops/rules.ts`; keep the real
ones out of the repository, which is public.

The tick job writes one record a week into `game.week_records`, in the week's own transaction, and deletes those older than 480 weeks. If the record cannot be made, the week is still published, with a note in the job's
output. A record holds each company, product and founder, and what happened in the week:

| Deal | Price and market price | Parties |
| --- | --- | --- |
| Goods sold by one player's company to another's, Source Now included | For one unit; the market price is the week's price for that quality | Both companies |
| Used machines, from one player's building to another's | For one unit; the market price is what used ones of that quality go for. Players cannot set this price, so a sale far from it points to a fault in the game | Both companies |
| Land | For the plot; the market price is what it is worth | Both companies |
| New bond taken by a standing order, and shares a company buys back from another founder | For the lot; the market price is the fair price | Both |
| Shares and bonds traded with the investors | For the lot; the market price is the fair price | One player. Players cannot trade these with each other, but one can sell cheap to the investors what another then buys cheap, so the report pairs such trades when they follow within a few weeks |
| Licences on research, by week and product | The royalty for one unit, beside the product's reference price, as a royalty has no going price. The report does not judge them yet | Both companies |
| Takeovers and restart grants | | The buyer and the company; the founder |

Trades that are carried out at once, between two weeks, wait in `game.deals` until the next record takes them in. Not recorded: services, freight, dividends and interest (no single buyer and seller, or no price to
compare), and money a founder puts into their own company.

Players never see any of it. `reset world` and `copy restore` start the records anew, because the weeks that follow are another story.

## When a week is held

The engine could not resolve the week, even without the players' orders. The tick job says `Week <n> is HELD` with the reason, and ends with exit code 20. Every later run does the same until the week can be resolved. Last
week's world stands and orders keep coming in, but no week passes.

There is no operator command to release a held week, and none is needed: **every run of the tick job tries it again**, with the same orders.

1. Read the reason in the line with `is HELD`, in the log of the job.
2. Mend the cause. For a fault in the engine that is a new version: deploy it without **Make the world** ticked. For a world that is broken itself, go back to a copy with `copy restore` ([Saved copies](#saved-copies)).
3. Let the next scheduled run take the week, or start the tick job by hand at once: `npm run tick`, in the container image `node src/server/tick/main.ts`, on Cloud Run with Execute on the page of the job. It ends with 0 and says
   `Week <n> published`.
   If the held week was ended early with `--now`, give `--now` again: `npm run tick -- --now`, in the container image `node src/server/tick/main.ts --now`. Without it the job resolves the week at once, but waits for the week's
   scheduled end before it publishes it. When that time has passed, both do the same.

Starting it before the cause is mended does no harm. It ends with 20 again.

## What still forces a full reset

These lists are a guide for planning a change, not something the program checks. Old saves upgrade themselves (`UPGRADES` in `src/engine/migrate.ts`; the save number is `SAVE_SCHEMA` in `src/engine/state.ts`). That keeps a world loading. It does not make an old world look like a new one.

**A full reset, or a loss nobody would accept:**

- Another number or layout of cities (`K.startingCities`, `newCities`). Buildings, stock (`invAt`), lanes, wages and prices all go by a city's position. Adding one at the end is possible with work; moving or removing one is not.
- Taking out a product or recipe in use. Every building, stock, contract and price that names it needs a replacement.
- Another calendar (`K.ticksPerYear`, `ticksPerMonth`). Loan terms, tax years, and monthly history are saved as week numbers.
- A new way of seeding computer-run companies, if the old world is to show it. Only new worlds run `seedRivals`. `reset economy` is enough here.
- A change that makes past play unfair, such as a money exploit that was used. `reset players` is enough if the economy is healthy.

**Never.** The numbers in brackets are the save numbers of an upgrade that did it:

- New fields and ledger accounts: households (2 to 3), absence loans (8 to 9), stock targets (10 to 11), buildings closed to change their product (14 to 15), used machines on the market (15 to 16).
- Another unit: shares went from whole to thousandths (4 to 5).
- New ids for companies and founders (6 to 7).
- A new model for one part: finds (3 to 4). Even city maps and computer-run companies were once added to old saves (0 to 1), at the price of redrawing the cities.
- Any number in `src/data` in the first list [above](#rebalance-in-place), new screens, new orders, new products.
