# Stock study

## Status

This is a study with measured results, not a plan. It asks what automatic stocking of stores and cafés is worth against looking after stock targets by hand.

| What | State today |
|---|---|
| The stock rules described here | BUILT, and they match `src/engine/stock.ts` and `src/engine/stockView.ts`. Tests: `tests/stock.test.ts`, `tests/stockScreens.test.ts`. |
| The command and the script | `npm run study:stock` still runs `scripts/stock-study.ts`. Its seeds, weeks, price changes and policies are the ones named below. |
| The results | NOT RUN AGAIN since 2027-01-01. The stock rules and the script have not changed since, but other parts of the engine have (the store preview, the freezing of companies whose player is away, trading, and others). So the figures may have moved a little, and a new run is the only way to know. |
| Policy g, "the rule before" | Kept in the code for computer-run companies and test bots. Players cannot choose it. |
| Who may use automatic stocking | Everyone at present (`autoStockAllowed` in `src/engine/stock.ts`). |

Running the script with `-- --write` replaces only what stands between this block and "What it shows". Both of these are kept as they are, so bring them up to date by hand after a new run.

<!-- made by scripts/stock-study.ts: start -->

Made by `npm run study:stock -- --write` (`node scripts/stock-study.ts --write`). Seeds 3, 7, 11, the mean of them; 120 weeks (30 real days) from the opening. The company's own prices change in weeks 40 and 88, by what each case says; another person opens the same buildings beside it from week 64.
Missed is what the same week sells on a copy of the realm where this company's stock has no end, as a share of both together. Gross margin is sales less what the goods cost. Twice and once a day are every 2 and 4 ticks of six hours. Return on capital is profit after tax a year over all it has but cash. Only the tables are written by the script; the last section is kept as it is.

## Stores, well run

A supermarket (C3) in each of two cities, at going prices for 40 weeks, then 4% dearer, then 3% under where it began.

| Policy | Sales | Gross margin on goods | Profit after tax | Return on capital a year | Weeks with something out | Goods out, of all good-weeks | Missed sales | Average stock | Targets changed by hand | Of them by over 5% | Forecast off by (weighted) | MAPE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| a. Automatic, every tick | $10,972,844 | $908,724 (8.3%) | $102,660 (0.9%) | 9.8% (7.8% to 12.8%) | 0 of 120 | 0.0% | $4,274 (0.0%) | $83,820 | 0 | 0 | 3.2% | 3.5% |
| b. Twice a day: copies the suggestion every 2 ticks | $10,976,765 | $908,678 (8.3%) | $102,684 (0.9%) | 9.8% (7.9% to 12.8%) | 0 of 120 | 0.0% | $4,388 (0.0%) | $83,281 | 268 | 22 | 3.2% | 3.4% |
| c. Once a day: copies it every 4 ticks | $10,974,785 | $908,855 (8.3%) | $102,625 (0.9%) | 9.8% (7.8% to 12.9%) | 0 of 120 | 0.1% | $4,298 (0.0%) | $82,932 | 137 | 20 | 3.2% | 3.5% |
| d. Once a day, raised for the night | $10,986,189 | $907,853 (8.3%) | $101,616 (0.9%) | 8.2% (6.6% to 10.3%) | 1 of 120 | 0.2% | $9,292 (0.1%) | $160,510 | 136 | 20 | 3.3% | 3.6% |
| e. Rare: copies it every 28 ticks | $10,973,573 | $909,574 (8.3%) | $103,278 (0.9%) | 10.1% (8.0% to 13.3%) | 1 of 120 | 0.1% | $4,166 (0.0%) | $73,890 | 20 | 17 | 3.2% | 3.5% |
| f. Never after the starting targets | $10,970,066 | $910,909 (8.3%) | $104,704 (1.0%) | 9.8% (7.9% to 12.6%) | 15 of 120 | 2.6% | $23,653 (0.2%) | $93,535 | 0 | 0 | 5.7% | 4.4% |
| g. The rule before: stores follow sales, cafés as if full | $10,965,156 | $908,634 (8.3%) | $102,835 (0.9%) | 9.3% (7.5% to 12.1%) | 1 of 120 | 0.2% | $17,316 (0.2%) | $107,049 | 0 | 0 | – | – |

### What automatic adds

The mean of the seeds, then the least and the most of them. Each seed compares the two in the same realm.

| Automatic against | Profit it adds | As a share of sales | As a share of automatic's profit | Return on capital, points | Gross margin it adds | As a share of gross margin | Seeds in which it earns more |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| b. Twice a day: copies the suggestion every 2 ticks | -$25 (-$1,496 to $1,074) | -0.00% (-0.01% to 0.01%) | -0.0% | -0.01 (-0.15 to 0.09) | $46 (-$1,666 to $1,458) | 0.0% | 2 of 3 |
| c. Once a day: copies it every 4 ticks | $35 (-$790 to $788) | 0.00% (-0.01% to 0.01%) | 0.0% | -0.02 (-0.10 to 0.06) | -$131 (-$1,125 to $687) | -0.0% | 2 of 3 |
| d. Once a day, raised for the night | $1,044 (-$2,828 to $6,317) | 0.01% (-0.03% to 0.06%) | 1.0% | 1.60 (1.10 to 2.53) | $871 (-$3,223 to $6,592) | 0.1% | 1 of 3 |
| e. Rare: copies it every 28 ticks | -$618 (-$1,199 to $98) | -0.01% (-0.01% to 0.00%) | -0.6% | -0.30 (-0.43 to -0.21) | -$850 (-$1,686 to $89) | -0.1% | 1 of 3 |
| f. Never after the starting targets | -$2,044 (-$2,980 to -$1,419) | -0.02% (-0.03% to -0.01%) | -2.0% | 0.05 (-0.17 to 0.27) | -$2,185 (-$2,883 to -$1,414) | -0.2% | 0 of 3 |
| g. The rule before: stores follow sales, cafés as if full | -$175 (-$1,248 to $439) | -0.00% (-0.01% to 0.00%) | -0.2% | 0.50 (0.30 to 0.72) | $90 (-$1,035 to $766) | 0.0% | 2 of 3 |

## Stores, well run and growing

The same two supermarkets, and a third in another city ordered in week 56. Nobody changes a target for it before their next visit.

| Policy | Sales | Gross margin on goods | Profit after tax | Return on capital a year | Weeks with something out | Goods out, of all good-weeks | Missed sales | Average stock | Targets changed by hand | Of them by over 5% | Forecast off by (weighted) | MAPE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| a. Automatic, every tick | $13,846,474 | $1,116,961 (8.1%) | $102,206 (0.7%) | 7.6% (4.7% to 10.6%) | 0 of 120 | 0.0% | $4,494 (0.0%) | $105,039 | 0 | 0 | 3.9% | 4.1% |
| b. Twice a day: copies the suggestion every 2 ticks | $13,850,459 | $1,117,200 (8.1%) | $102,375 (0.7%) | 7.6% (5.0% to 10.5%) | 0 of 120 | 0.0% | $4,684 (0.0%) | $104,095 | 270 | 29 | 3.9% | 4.1% |
| c. Once a day: copies it every 4 ticks | $13,848,590 | $1,115,035 (8.1%) | $100,386 (0.7%) | 7.5% (4.8% to 10.3%) | 0 of 120 | 0.0% | $4,583 (0.0%) | $102,908 | 137 | 26 | 3.9% | 4.0% |
| d. Once a day, raised for the night | $13,867,667 | $1,113,509 (8.0%) | $99,361 (0.7%) | 6.3% (4.0% to 8.3%) | 1 of 120 | 0.3% | $9,627 (0.1%) | $200,050 | 138 | 27 | 4.0% | 4.2% |
| e. Rare: copies it every 28 ticks | $13,849,394 | $1,115,379 (8.1%) | $100,698 (0.7%) | 7.9% (5.1% to 10.7%) | 0 of 120 | 0.0% | $3,468 (0.0%) | $75,883 | 20 | 20 | 3.9% | 4.1% |
| f. Never after the starting targets | $12,373,628 | $1,046,380 (8.5%) | $55,612 (0.4%) | 4.3% (1.7% to 7.5%) | 51 of 120 | 8.6% | $1,522,706 (11.0%) | $86,484 | 0 | 0 | 13.7% | 7.0% |
| g. The rule before: stores follow sales, cafés as if full | $13,838,377 | $1,117,276 (8.1%) | $102,844 (0.7%) | 7.2% (4.7% to 9.9%) | 1 of 120 | 0.2% | $17,967 (0.1%) | $138,427 | 0 | 0 | – | – |

### What automatic adds

The mean of the seeds, then the least and the most of them. Each seed compares the two in the same realm.

| Automatic against | Profit it adds | As a share of sales | As a share of automatic's profit | Return on capital, points | Gross margin it adds | As a share of gross margin | Seeds in which it earns more |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| b. Twice a day: copies the suggestion every 2 ticks | -$169 (-$2,699 to $1,859) | -0.00% (-0.02% to 0.01%) | -0.2% | -0.03 (-0.21 to 0.12) | -$239 (-$2,826 to $1,792) | -0.0% | 2 of 3 |
| c. Once a day: copies it every 4 ticks | $1,820 ($224 to $4,081) | 0.01% (0.00% to 0.03%) | 1.8% | 0.11 (-0.00 to 0.26) | $1,926 ($165 to $4,017) | 0.2% | 3 of 3 |
| d. Once a day, raised for the night | $2,845 (-$3,384 to $11,211) | 0.02% (-0.02% to 0.08%) | 2.8% | 1.31 (0.77 to 2.31) | $3,452 (-$2,832 to $12,199) | 0.3% | 2 of 3 |
| e. Rare: copies it every 28 ticks | $1,508 (-$868 to $6,242) | 0.01% (-0.01% to 0.04%) | 1.5% | -0.32 (-0.49 to -0.12) | $1,581 (-$1,117 to $6,118) | 0.1% | 1 of 3 |
| f. Never after the starting targets | $46,594 ($42,621 to $52,965) | 0.34% (0.31% to 0.39%) | 45.6% | 3.33 (3.10 to 3.79) | $70,580 ($69,050 to $72,550) | 6.3% | 3 of 3 |
| g. The rule before: stores follow sales, cafés as if full | -$638 (-$2,618 to $404) | -0.00% (-0.02% to 0.00%) | -0.6% | 0.40 (0.10 to 0.65) | -$315 (-$2,318 to $748) | -0.0% | 2 of 3 |

## Stores, strained

Four kinds of store over two cities (C3, C4 and C5 in the first, C3, C4 and C7 in the second), which ask 12% more from week 40 and 5% less than at first from week 88.

| Policy | Sales | Gross margin on goods | Profit after tax | Return on capital a year | Weeks with something out | Goods out, of all good-weeks | Missed sales | Average stock | Targets changed by hand | Of them by over 5% | Forecast off by (weighted) | MAPE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| a. Automatic, every tick | $41,536,168 | $3,492,539 (8.4%) | $31,152 (0.1%) | 0.6% (-0.2% to 2.1%) | 3 of 120 | 0.8% | $270,840 (0.6%) | $327,938 | 0 | 0 | 5.8% | 6.9% |
| b. Twice a day: copies the suggestion every 2 ticks | $41,396,164 | $3,485,785 (8.4%) | $27,358 (0.1%) | 0.5% (-0.4% to 2.3%) | 5 of 120 | 1.6% | $491,214 (1.2%) | $322,277 | 1,148 | 146 | 6.0% | 6.9% |
| c. Once a day: copies it every 4 ticks | $41,141,979 | $3,472,391 (8.4%) | $17,197 (0.0%) | 0.3% (-0.6% to 2.0%) | 9 of 120 | 3.1% | $940,583 (2.2%) | $320,376 | 609 | 130 | 6.5% | 7.2% |
| d. Once a day, raised for the night | $41,526,493 | $3,489,077 (8.4%) | $32,465 (0.1%) | 0.6% (-0.3% to 2.0%) | 8 of 120 | 0.9% | $371,453 (0.9%) | $612,262 | 605 | 116 | 5.9% | 6.9% |
| e. Rare: copies it every 28 ticks | $37,918,630 | $3,307,799 (8.7%) | -$89,170 (-0.2%) | -1.8% (-2.6% to -0.6%) | 52 of 120 | 18.4% | $5,798,504 (13.3%) | $263,003 | 92 | 70 | 12.4% | 10.2% |
| f. Never after the starting targets | $40,024,451 | $3,036,729 (7.6%) | -$343,045 (-0.9%) | -6.3% (-7.4% to -4.6%) | 120 of 120 | 8.2% | $5,851,165 (12.8%) | $438,462 | 0 | 0 | 11.7% | 8.7% |
| g. The rule before: stores follow sales, cafés as if full | $41,600,200 | $3,491,300 (8.4%) | $28,802 (0.1%) | 0.5% (-0.3% to 1.9%) | 3 of 120 | 0.4% | $257,864 (0.6%) | $460,684 | 0 | 0 | – | – |

### What automatic adds

The mean of the seeds, then the least and the most of them. Each seed compares the two in the same realm.

| Automatic against | Profit it adds | As a share of sales | As a share of automatic's profit | Return on capital, points | Gross margin it adds | As a share of gross margin | Seeds in which it earns more |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| b. Twice a day: copies the suggestion every 2 ticks | $3,794 (-$6,785 to $10,378) | 0.01% (-0.02% to 0.03%) | 12.2% | 0.07 (-0.14 to 0.20) | $6,754 (-$5,602 to $17,204) | 0.2% | 2 of 3 |
| c. Once a day: copies it every 4 ticks | $13,955 ($8,042 to $21,044) | 0.03% (0.02% to 0.05%) | 44.8% | 0.27 (0.15 to 0.41) | $20,148 ($12,991 to $26,520) | 0.6% | 3 of 3 |
| d. Once a day, raised for the night | -$1,313 (-$9,252 to $5,826) | -0.00% (-0.02% to 0.01%) | -4.2% | 0.05 (-0.02 to 0.10) | $3,462 (-$2,246 to $9,372) | 0.1% | 1 of 3 |
| e. Rare: copies it every 28 ticks | $120,322 ($103,700 to $140,453) | 0.29% (0.25% to 0.33%) | 386.2% | 2.39 (2.07 to 2.75) | $184,741 ($162,388 to $217,415) | 5.3% | 3 of 3 |
| f. Never after the starting targets | $374,197 ($358,826 to $390,340) | 0.90% (0.85% to 0.94%) | 1201.2% | 6.91 (6.70 to 7.17) | $455,811 ($445,684 to $471,044) | 13.1% | 3 of 3 |
| g. The rule before: stores follow sales, cafés as if full | $2,350 (-$2,273 to $7,178) | 0.01% (-0.01% to 0.02%) | 7.5% | 0.08 (-0.05 to 0.17) | $1,239 (-$2,275 to $5,978) | 0.0% | 2 of 3 |

### Ways to forecast

The first policy's weeks, forecast by each method: how far the first and the fourth week ahead were off, as a share of what people wanted.

| Method | Off by |
| --- | ---: |
| In the game: quick level, slight trend that soon fades | 5.8% |
| Last week again | 5.7% |
| Quick level, no trend | 5.9% |
| Slower level, no trend | 7.9% |
| Stronger trend | 6.0% |
| Stronger trend that lasts | 6.8% |
| No lift for weeks that ran out | 6.1% |

## Cafés

A café in each of two cities, with the same price changes as the strained stores.

| Policy | Sales | Gross margin on goods | Profit after tax | Return on capital a year | Weeks with something out | Goods out, of all good-weeks | Missed sales | Average stock | Targets changed by hand | Of them by over 5% |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| a. Automatic, every tick | $1,208,955 | $320,892 (26.5%) | -$171,271 (-14.2%) | -25.9% (-27.5% to -24.5%) | 0 of 120 | 0.0% | $15 (0.0%) | $27,437 | 0 | 0 |
| b. Twice a day: copies the suggestion every 2 ticks | $1,208,531 | $320,804 (26.5%) | -$171,350 (-14.2%) | -25.9% (-27.5% to -24.5%) | 0 of 120 | 0.0% | $23 (0.0%) | $27,335 | 103 | 35 |
| c. Once a day: copies it every 4 ticks | $1,140,178 | $303,572 (26.6%) | -$185,203 (-16.2%) | -28.1% (-30.6% to -26.2%) | 3 of 120 | 0.6% | $17,865 (1.5%) | $26,239 | 63 | 33 |
| d. Once a day, raised for the night | $1,162,807 | $309,464 (26.6%) | -$180,590 (-15.5%) | -26.5% (-28.0% to -25.3%) | 1 of 120 | 0.2% | $13,919 (1.2%) | $34,807 | 66 | 32 |
| e. Rare: copies it every 28 ticks | $718,589 | $195,648 (27.2%) | -$275,653 (-38.4%) | -43.7% (-50.9% to -39.4%) | 30 of 120 | 6.3% | $86,669 (10.8%) | $15,767 | 12 | 12 |
| f. Never after the starting targets | $1,208,520 | $320,924 (26.6%) | -$171,233 (-14.2%) | -27.0% (-28.7% to -25.5%) | 0 of 120 | 0.0% | $0 (0.0%) | $16,204 | 0 | 0 |
| g. The rule before: stores follow sales, cafés as if full | $1,208,619 | $321,010 (26.6%) | -$171,153 (-14.2%) | -25.9% (-27.5% to -24.5%) | 0 of 120 | 0.0% | $15 (0.0%) | $27,248 | 0 | 0 |

### What automatic adds

The mean of the seeds, then the least and the most of them. Each seed compares the two in the same realm.

| Automatic against | Profit it adds | As a share of sales | As a share of automatic's profit | Return on capital, points | Gross margin it adds | As a share of gross margin | Seeds in which it earns more |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| b. Twice a day: copies the suggestion every 2 ticks | $79 ($4 to $228) | 0.01% (0.00% to 0.02%) | no profit | 0.02 (0.01 to 0.04) | $88 ($5 to $250) | 0.0% | 3 of 3 |
| c. Once a day: copies it every 4 ticks | $13,931 ($10,998 to $19,710) | 1.15% (0.90% to 1.63%) | no profit | 2.23 (1.76 to 3.13) | $17,320 ($13,134 to $25,341) | 5.4% | 3 of 3 |
| d. Once a day, raised for the night | $9,319 ($8,686 to $9,777) | 0.77% (0.72% to 0.82%) | no profit | 0.67 (0.53 to 0.79) | $11,428 ($11,086 to $11,619) | 3.6% | 3 of 3 |
| e. Rare: copies it every 28 ticks | $104,382 ($93,101 to $125,228) | 8.63% (7.72% to 10.35%) | no profit | 17.84 (14.90 to 23.36) | $125,244 ($109,322 to $153,828) | 39.0% | 3 of 3 |
| f. Never after the starting targets | -$38 (-$78 to $25) | -0.00% (-0.01% to 0.00%) | no profit | 1.14 (1.04 to 1.24) | -$32 (-$78 to $21) | -0.0% | 1 of 3 |
| g. The rule before: stores follow sales, cafés as if full | -$119 (-$155 to -$53) | -0.01% (-0.01% to -0.00%) | no profit | 0.00 (-0.01 to 0.01) | -$117 (-$168 to -$34) | -0.0% | 0 of 3 |

<!-- made by scripts/stock-study.ts: end -->

## What it shows

- **Automatic stocking earns no more than a player who looks after targets by hand, as long as the company is well run.** Against twice a day, once a day and once a day raised for the night, the mean gap is $35 to $2,800 either way over 30 real days on $11 to $14 million of sales: at most 0.02% of sales and 3% of profit. In five of these six comparisons the seeds do not agree on who earns more, so that is noise. The sixth is once a day in the company that grows: automatic is ahead in every seed, by $200 to $4,100.
- Raising targets for the night doubles the stock for nothing here. It costs 1.3 to 1.6 points of return on capital, all of it money tied up.
- **What automatic saves is work.** In the well run cases a player who copies every change of the suggestion makes about 270 changes in 30 days at two visits a day and about 137 at one. Each is a window of its own. Only 20 to 29 of them move a number by more than 5%, and the player who makes just the 20 of a visit every seventh day earns as much.
- **The strained stores earn so little because of their prices, not because of their formats or their overhead.** With neither of the two price changes the same six stores earn $528,000 to $615,000, 10% to 12% a year, and every format earns 8% to 16% by itself (seeds 3 and 7). The 12% rise, held for 48 weeks, takes about a fifth of all sales of the run, while wages and the buildings cost the same. The neighbour that opens the same stores changes next to nothing. So shares of this company's profit say little: $14,000 is 45% of its profit, 0.03% of its sales and 0.3 points of return.
- There, where demand jumps, automatic beats once a day in every seed, by $14,000 or 0.3 points. Raising targets for the night closes that gap, and twice a day is within the noise.
- **Never touching a target costs nothing while sales stay as they are.** Starting targets are bought again every week, and a supermarket's sales are steady from its first week, so the two supermarkets are served all 120 weeks. It costs once the company changes: a third store makes it miss 11% of sales and half its profit, and formats that sell mostly one of their goods (C4) run short of that one from the start.
- Cafés are the other way round. Their customers take about eight weeks to come, and the suggestion looks two weeks ahead. Copying it once a day in those weeks holds sales back, by 1.2% of the run's sales against automatic in every seed, and the starting targets, left alone, do as well as automatic. The café company loses money under every policy, since two cafés do not carry the cost of running a company. Compare its rows with each other only.
- Stock costs nothing to keep in this game but the money in it: nothing spoils and there is no rent for storage. So too much stock hardly lowers profit, and too little does. That is why the suggestion buys again at one and a half weeks of forecast.

## Where the starting targets come from

- A new store or café starts with what it is expected to sell in its first four weeks together (`K.stockStartWeeks`), by the rules the game already had. For a store that is half of its shelf a week (`K.merchFloor`). When this study was measured each good had an even part of that, twice what it started with before. Since 2027-01-02 the goods share it as shoppers split what the stores of that format in the realm sold last week, so a format that sells mostly one of its goods (C4) no longer runs short of it from the start. For a café it is 10%, 22%, 36% and 54% of a full week, 1.2 full weeks together, where it was half a week.
- A store really fills about 80% of its shelf from its first stocked week, unevenly: the best good sells 1 to 4.5 times an even split, the worst a twentieth. So the four weeks are about two and a half of real sales in all, and for most formats under one of the best good.
- It comes to what the build window counts for shelf stock: $68,000 for a C3, $90,000 for a C4, $97,000 for a C5, $135,000 for a C6, $180,000 for a C7.
- Measured on a newcomer's $640,000 (seeds 3, 7 and 11, joining after week 1 and week 60, land bought): no first building led to any debt. Six weeks instead of four left a C6 with $80,000, and eight cut its buying short.
