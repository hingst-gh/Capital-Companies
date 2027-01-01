# Stock study

Made by `npm run study:stock -- --write` (`node scripts/stock-study.ts --write`). Seeds 3, 7, 11, the mean of them; 120 weeks (30 real days) from the opening. The company's own prices go up 12% in week 40 and to 5% under where they were in week 88; another person opens the same buildings beside it from week 64.
Missed is what the same week sells on a copy of the realm where this company's stock has no end. Return on capital is profit after tax a year over all it has but cash. Only the tables are written by the script; the last section is kept as it is.

## Stores

Four kinds of store over two cities (C3, C4 and C5 in the first, C3, C4 and C7 in the second).

| Policy | Profit after tax | Return on capital a year | Weeks with something out | Goods out, of all good-weeks | Missed units | Missed sales | Average stock | Forecast off by (weighted) | MAPE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| a. Automatic, every tick | $31,406 | 0.6% | 4 of 120 | 0.9% | 69 | $333,750 (0.8%) | $321,794 | 6.5% | 7.2% |
| b. Attentive: copies the suggestion every 2 ticks | $21,937 | 0.4% | 7 of 120 | 1.9% | 137 | $681,370 (1.7%) | $315,582 | 6.9% | 7.3% |
| c. Once a day: copies it every 4 ticks | $714 | 0.0% | 9 of 120 | 3.7% | 276 | $1,356,255 (3.3%) | $306,652 | 7.6% | 7.6% |
| d. Once a day, raised for the ticks away | $19,789 | 0.3% | 8 of 120 | 1.3% | 161 | $782,408 (1.9%) | $592,169 | 6.9% | 7.3% |
| e. Rare: copies it every 28 ticks | -$601,410 | -12.4% | 80 of 120 | 22.6% | 1,726 | $8,329,458 (21.9%) | $204,687 | 17.4% | 12.3% |
| f. Never after the starting targets | -$1,140,395 | -23.7% | 120 of 120 | 21.2% | 4,351 | $22,129,111 (67.0%) | $170,151 | 40.3% | 20.8% |
| g. The rule before: stores follow sales, cafés as if full | $28,802 | 0.5% | 3 of 120 | 0.4% | 52 | $257,864 (0.6%) | $460,684 | – | – |

### Ways to forecast

The first policy's weeks, forecast by each method: how far the first and the fourth week ahead were off, as a share of what people wanted.

| Method | Off by |
| --- | ---: |
| In the game: quick level, slight trend that soon fades | 6.5% |
| Last week again | 6.4% |
| Quick level, no trend | 6.6% |
| Slower level, no trend | 9.4% |
| Stronger trend | 6.7% |
| Stronger trend that lasts | 8.0% |
| No lift for weeks that ran out | 6.8% |

## Cafés

A café in each of two cities.

| Policy | Profit after tax | Return on capital a year | Weeks with something out | Goods out, of all good-weeks | Missed units | Missed sales | Average stock |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| a. Automatic, every tick | -$171,286 | -25.9% | 0 of 120 | 0.0% | 0 | $15 (0.0%) | $27,343 |
| b. Attentive: copies the suggestion every 2 ticks | -$171,364 | -25.9% | 0 of 120 | 0.0% | 0 | $23 (0.0%) | $27,220 |
| c. Once a day: copies it every 4 ticks | -$185,212 | -28.1% | 3 of 120 | 0.6% | 1 | $17,865 (1.6%) | $25,992 |
| d. Once a day, raised for the ticks away | -$181,862 | -26.5% | 2 of 120 | 0.3% | 1 | $16,874 (1.5%) | $37,505 |
| e. Rare: copies it every 28 ticks | -$329,585 | -53.2% | 56 of 120 | 11.6% | 5 | $110,299 (23.1%) | $10,347 |
| f. Never after the starting targets | -$278,691 | -45.6% | 64 of 120 | 13.3% | 3 | $78,972 (11.2%) | $6,938 |
| g. The rule before: stores follow sales, cafés as if full | -$171,153 | -25.9% | 0 of 120 | 0.0% | 0 | $15 (0.0%) | $27,248 |

## What it shows

- Automatic stocking earns about what copying the suggestion by hand earns: $9,000 more than every second tick and $31,000 more than once a day, over 30 real days on sales of about $41 million. Its worth is the clicks it saves.
- Standing still is what costs. A store that never leaves its starting targets misses two thirds of its sales, and one looked after once a week misses a fifth, because customers keep coming for weeks after the opening.
- Going away for a day with raised targets wins back most of what copying once a day loses. It ties up nearly twice the stock.
- Against the rule before, automatic stocking sells about as much from stores with 30% less money in stock. For cafés the two come out the same: theirs soon fill up, and then full capacity is what they use.
- Stock costs nothing to keep in this game but the money in it: nothing spoils and there is no rent for storage. So too much stock hardly lowers profit, and too little does. That is why the suggestion buys again at one and a half weeks of forecast. At one week (tried with seeds 3 and 7) 28 to 32 of the 120 weeks had something out, and at one and a half 3 to 4.
- The café company loses money under every policy, since two cafés do not carry the cost of running a company. Compare its rows with each other only.
