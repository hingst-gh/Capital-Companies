# Operating Capital: the game as built

This document describes the rules that the code in this repository carries out today. It is for a reader who wants to understand the game without reading the source.

- **The original specification is kept.** The design this project started from, version 1.3, was written under the working title Capital Companies. It is preserved unchanged in [PRD-v1.3-original.md](PRD-v1.3-original.md). The two documents differ in many places. For how the game behaves, this one is right.
- **How items are marked.** A rule without a mark is built. **Changed** means the original asked for something and the game does it another way. **Added** means the original did not ask for it. **Not built** means no code does it.
- **Where the numbers are.** Rules are described here in words. Prices, rates, limits and other tuning values are in [src/data/constants.ts](../src/data/constants.ts) and the files beside it, which are named where they apply.
- **Two tables at the end** list everything that changed and everything that was not built.

## Contents

1. [Overview and screens](#1-overview-and-screens)
2. [The five invariants](#2-the-five-invariants)
3. [Clock and cadence](#3-clock-and-cadence)
4. [Absent players](#4-absent-players)
5. [Legal entities and tax](#5-legal-entities-and-tax)
6. [Onboarding, skills and education](#6-onboarding-skills-and-education)
7. [Products and recipes](#7-products-and-recipes)
8. [Buying, selling and prices](#8-buying-selling-and-prices)
9. [The order of a tick](#9-the-order-of-a-tick)
10. [Buildings, machines and physical rules](#10-buildings-machines-and-physical-rules)
11. [Cities, land and freight](#11-cities-land-and-freight)
12. [Labor, population, households and government](#12-labor-population-households-and-government)
13. [Complexity and overhead](#13-complexity-and-overhead)
14. [Credit, bonds, shares, takeovers and bankruptcy](#14-credit-bonds-shares-takeovers-and-bankruptcy)
15. [Computer-run companies](#15-computer-run-companies)
16. [Progression and reset](#16-progression-and-reset)
17. [Multiplayer server and live app](#17-multiplayer-server-and-live-app)
18. [Changed from the original spec](#18-changed-from-the-original-spec)
19. [In the original spec but not built](#19-in-the-original-spec-but-not-built)

---

## 1. Overview and screens

Operating Capital (OpCap for short) is an economic and corporate finance simulation. Each player is a founder who owns one operating company in a world shared with other players' companies and computer-run companies. The founder builds sites, buys inputs, hires Employees, makes and sells products, borrows, issues bonds and shares, and can wind the company up and start again with what they have learned.

There are two apps over one engine:

- The **sandbox** ([src/app](../src/app)) is a single-player game. The engine runs in the browser and the save stays on the device.
- The **live app** ([src/live](../src/live)) is the multiplayer client. It shows what the server sends and passes orders back. It does not contain the engine.

Both have the same five main tabs:

| Tab | What it holds |
| :--- | :--- |
| **BRIEF** | The home screen: what needs attention, most serious first, and the company's key figures. |
| **OPS** | SITES, COMPARE, BUILD, LAND, PRICES, STOCK and TEAM (the executives). Each building has a page of its own. |
| **MKTS** | Product markets, cities, other companies and freight. The live app splits them into PRICES, CITIES, RIVALS, FREIGHT and RANKS. |
| **FIN** | IS (income statement), BS (balance sheet), CF (cash flow), FUNDING and TAX. |
| **ME** | The founder's own side: WEALTH, INVEST, SKILLS and RESET. |

- Full statements are open from the first week. They can be set against earlier periods.
- Tapping a statement line opens a note titled "Real-World Finance Parallel", which explains the figure.
- Items on the Brief and the settings of what runs by itself carry the label of the executive who looks after them ([section 13](#13-complexity-and-overhead)).
- Another company's page has the tabs SUMMARY, INCOME, BALANCE and CASH FLOW.
- **Added:** both apps have a help mode and a guided tour ([src/help](../src/help)).
- The sandbox has a clock bar that moves one week, one month, one quarter or one year at a time, or plays by itself. It also has a tuning drawer bound to the constants. Changes made in the drawer are not saved with the game. Neither the clock bar nor the drawer is in the live app.

## 2. The five invariants

[CLAUDE.md](../CLAUDE.md) sets the rules that every change to the engine has to keep. This is how the code holds them.

1. **No random events.** There are no event cards or surprise disasters. Dice are thrown in one place only: what prospecting and land surveys find. Everything else follows from the state of the world, so the same world with the same orders gives the same week. Two other things look random and are not: cities are generated from the world's seed, and the order in which companies take their turn each week is worked out from the week and the company.
2. **Double-entry books.** Every company's ledger is kept in whole cents. A journal entry that does not net to zero is refused, and every company's books are checked when its week closes. A second check covers the whole capital market: the shares, the bonds and the investors' cash. On the server, a week that fails a check is not published.
3. **A strict corporate veil.** The founder's money and the company's money are separate from the first day. Cash passes between them only through money the founder puts in, dividends, trades in the company's shares, and the settlement when a company is wound up or taken over. Personal tax falls due at a reset. The one exception is the entry tax in [section 5](#5-legal-entities-and-tax). When an absent player's company is frozen, the founder's own cash can also be used to pay the company's debts ([section 4](#4-absent-players)).
4. **Two speeds.** Companies buy, produce and sell only when a tick resolves. A founder's trades in shares and bonds happen at once. [Section 3](#3-clock-and-cadence) says what else takes effect between ticks.
5. **One operating company each.** A founder runs at most one company and may own parts of others. Taking over another player's company merges it into the buyer's.

## 3. Clock and cadence

- One **tick** is one week in the game and six hours of real time on the server.
- 4 ticks make a month, 12 make a quarter, and 48 make a year. Each quarter is a season: Spring, Summer, Autumn, Winter.
- **Every tick:** buying, production, sales, wages, interest and tax accrual.
- **Every month:** statements close, credit ratings are reviewed, founders learn, and computer-run companies review their prices and size.
- **Every quarter:** bond coupons are paid, and computer-run companies pay dividends.
- **Every year:** the tax bill is fixed.
- **Economic cycle.** A fixed wave, three game years long, moves prices, with some kinds of product moving more than others. Its phases are Expansion, Late cycle, Contraction and Recovery. **Changed:** there is no central bank. The base interest rate does not move, and there is no consumer price index.

**When a change takes effect**

- **Published prices** (asks, service prices by city, shelf prices and direct-sale settings) wait in a queue and become active when the next tick begins. Until then the old price stands. **Changed:** the original held new prices back until after the coming tick.
- **Internal settings** (crew size, pay, upkeep, soil care, buying limits, stock targets) apply when the next tick resolves. **Changed:** limits on what a company will pay are in this group, not in the queue.
- **Other company business** (ordering a building, changing what one makes, taking land, paying down debt or tax, putting money in, paying a dividend, issuing bonds or shares, resetting) waits in the live game as an order, and is carried out just before the next tick resolves. In the sandbox it is booked as soon as the player presses the button. Building still takes weeks to finish.
- **At once, in both apps:** the founder's own trades in shares and bonds, Finish Now and Source Now.
- **Source Now** is a deliberate exception to the weekly rhythm. See [section 6](#6-onboarding-skills-and-education).

## 4. Absent players

**Changed.** The original gave private companies a harmless sleep and put public ones under a caretaker until they were sold. The game has one rule for everyone, which is a **freeze** ([src/engine/freeze.ts](../src/engine/freeze.ts), [src/server/tick/absence.ts](../src/server/tick/absence.ts)).

- The server freezes a company when its player has been away longer than a set number of ticks.
- The sandbox has no absence rule, because its clock moves only when the player moves it.

**What happens at the freeze**

- The government pays off all the company's debts, including bonds and tax, and one **absence loan** takes their place.
- The founder's shares and bonds, and bonds the company holds, are sold to the government. It sells the shares on gradually.
- The money raised reduces the loan. So does the company's cash above a reserve, and the founder's cash above an amount kept for courses. This use of the founder's cash is not taxed and does not count toward the entry tax allowance.
- Finds from land surveys go on the public list.

**While it is frozen**

- The company stands still. It makes nothing, pays no wages, and its machines and soil do not wear. Building work waits, and the loan charges no interest.
- Its freight lanes, ports and airfields keep working, because other companies use them.
- The calendar goes on. The people who lived off the company's jobs gradually leave.
- Nobody can take it over, and it is never sold off for being away.

**Coming back**

- Logging in does not end a freeze. The player has to choose to rejoin, and the company runs again with the next tick.
- After a period of grace the loan charges interest and takes a share of monthly profit. It has no end date.

## 5. Legal entities and tax

**Companies**

- **Changed:** there are no corporate tiers. Every company has its own books from the start and is private until it sells shares to the public.
- There are no bank or property-trust charters with rules of their own.

**Corporate tax**

- Property tax and income tax build up each week as **Taxes Payable**. No cash leaves the company.
- At the end of the year the amount is fixed as a bill. The player then has 12 ticks to pay it by hand.
- What is unpaid after that becomes a **Government Tax Loan**, with a fee, repaid in parts over a year.
- A loss reduces tax within the same year, never below zero. Losses do not carry into the next year.
- The game warns when cash is lower than the tax owed. **Changed:** this is a notice on the Brief. Nothing stops the player or asks them to confirm.

**Personal tax**

- A founder pays no tax on dividends or gains while playing.
- **Exit tax** is charged at a reset, on the cash the founder would take out above an allowance.
- **Entry tax** (**Added**) is charged when a founder puts personal money into a company above an allowance counted over that company's life. It follows the same scale as the exit tax. Cash taxed on the way in is not taxed again on the way out. What a founder paid for the shares of a company they take over counts as money put in, and the founder pays the entry tax on it from their own cash when the two companies merge.

**Moving money**

- A founder can put money in at any time. In a public company that money buys new shares at their fair value.
- Dividends in a public company go to every shareholder in proportion.
- A dividend is refused when it would break a promise to lenders, or would pay out the government's restart grant, or would leave less cash than the tax the company owes: last year's bill, the tax loan, and this year's tax so far. The same holds for buying back shares.
- **Not built:** an executive salary as a way to take money out. The original spec had one.

## 6. Onboarding, skills and education

**Starting**

- **Changed:** everyone starts the same way: a new company, the same starting cash, most of it put into the company and the rest kept for courses. There are no founder types, job contracts or vouchers.
- On the server a player picks a company name. If the week is being resolved at that moment, the company opens when the new week is published.

**First days** (**Added**, [src/engine/quickstart.ts](../src/engine/quickstart.ts))

- For the first 12 ticks a founder has two free helps.
- **Finish Now** completes building work, upgrades, port or airfield works and the first round of land surveys at once.
- **Source Now** buys the inputs and machines the company needs without waiting for the tick, and lets buildings start work early. After the first days it can be used once a real day, at a price premium.

**Founder skills**

- Three **spans** set how large a company the founder can manage: Workforce, Footprint and Vertical.
- **Industry experience** is kept separately for each of the seven industries. It raises the quality of the crew's work, softens shoppers' resistance to high prices, and lightens the load of managing that industry.
- Founders learn each month from running the company. A span grows from its own kind of load, and growth is fastest when the company is close to what the founder can manage. It slows as the span grows.

**Courses** (paid from personal cash, one at a time)

- For each industry: a Certificate, a Bachelor's degree, an Advanced degree that requires the Bachelor's, and Continuing education that can be repeated.
- A Securities course, which is required before a company can go public.
- Courses are kept through every reset, and study goes on whatever happens to the company.

**Changed:** every recipe is open to everyone from the first day. Courses raise skill and do not unlock products.

## 7. Products and recipes

There are **96 products in seven industries** ([src/data/recipes.ts](../src/data/recipes.ts)):

| Industry | Products | Examples |
| :--- | ---: | :--- |
| Energy and Utilities | 6 | Crude oil, natural gas, grid power, water, refined fuel |
| Food, Beverage and Hospitality | 19 | Crops, livestock, packaged food, cafés and restaurants |
| Manufacturing and Logistics | 32 | Ores, steel, chemicals, rubber, tires, appliances, cars, trucks, machinery, freight |
| Tech and Software | 16 | Silica, chips, displays, phones, software; research, which is not a good (see Research below) |
| Real Estate and Construction | 11 | Limestone, timber, cement, lumber, building services |
| Media, Creative and Retail | 7 | Advertising, media, five store formats |
| Financial Services | 5 | Private credit, commercial bank, property trust, fund sponsor |

- Products sit in five tiers: utilities and logistics, raw materials and crops, intermediates, finished goods and equipment, services and retail.
- **Changed:** the original planned about 82 products in six industries. Financial Services became the seventh.
- **Added:** five of the products exist mainly for government buying: city buses, aircraft, rail cars and locomotives, satellites, and medical equipment.
- **Added:** synthetic rubber and tires are two products (Drenin, 2027-01-02); the original had them as one. Tires are made from rubber and steel, and clothing uses rubber.
- Households buy 18 of the products. The rest are bought by companies or the government.
- **Changed:** the bank, the property trust and the fund sponsor are ordinary service businesses. They use inputs and Employees and sell their service. They take no deposits, make no loans, hold no property pool and run no funds.

**Quality**

- Almost every product has a quality score. It is made up of the quality of the inputs, the skill of the crew, the site and the machines. How much each part counts depends on the recipe.
- For a mine the site means the grade of the deposit. For a farm it means the soil, and crop chemicals count too.
- Grid power has no quality.
- Apparel, furniture and economy cars have **premium inputs**: leather, and for apparel precious metals too. They are optional. They add points on top of all other parts except research, up to the top of the scale, and the better they are themselves the more they add. A maker that goes without makes plain goods, exactly as if they did not exist. One switch on a building covers all its premium inputs, it is an internal setting, and the buying limits of each input can rule one out. What is used is part of what the goods cost to make.
- There is one apparel product. Luxury fashion was a second one until it was merged into it: an old saved game keeps the value of the goods and buildings it had, and a building that made luxury fashion becomes a garment factory with its premium inputs switched on.
- When not enough of a premium input is in stock, the line does not stop: the units without it come out plain, and the week's goods have the average quality. Premium inputs are never taken from what another building of the company cannot do without. A company's stock of one product is a single lot at its average quality, so plain and premium goods of one company are sold as one.
- Research is one more part of the quality, and it counts for more in a complex product than in a simple one. It counts for a product only while an active company, one that is not frozen for absence, holds research on it, and the other parts then count for a little less. Otherwise quality is made up of the other parts alone. A maker that has no research on such a product has that part of its quality at zero. Research is earned in labs, as described below.
- A company's research on a product is measured against the active company that is furthest ahead. That one is always at the top of the scale, and when it advances the others slip back in proportion. A frozen company keeps its research, but nobody is measured against it, and it slips back like the others. When it returns it goes on with what it kept, but never above the top of the scale as it stands then, so its return lowers nobody's quality. Goods already made keep their place on the scale as well, whoever made or holds them: their quality slips as the top advances and recovers when the most advanced company drops out, while what they cost stays in the books unchanged. Goods from computer-run makers do not change, and neither does a machine once it is in a building. In a takeover the buyer keeps the better of the two for each product. A company that ends gives up its research, as described below.
- **Changed:** apart from research, quality is an absolute score, and there are no blueprints.

**Research and labs**

- A **lab** is an office building that a company puts up like any other. It has a crew, machines and supplies, wears and pays like the rest, and can be enlarged and automated. It makes nothing to sell, and research is not a good: it has no price, no market and no stock.
- The player picks one product for each lab. Any product that has a quality can be researched, whether the company makes it or not. Changing the product is free and counts from the next week, and what the company knows of the old one stays. A lab without a product idles while its crew is paid.
- Each week a lab adds to its company's research on that product, in step with the work it really did. A lab that lacks crew, machines or supplies adds less. Several labs of one company on one product add up. The pay stance changes a lab's wages and not its research.
- **Catching up.** The further a company is behind the most advanced one, the more a week of the same work adds. A company that follows therefore gains on the leader, and the leader has to keep working to stay ahead.
- **The order of a week.** The work of all companies is counted at the levels the week began with, and all of it is added before the top of the scale is set anew. Which company is reckoned first never matters.
- A lab's costs are expenses of the week they fall in. What has been learned is not an asset on the balance sheet, unless it was bought (see below).
- Computer-run companies run no labs. Where research counts for a product they count as standing at one fixed level, and they never set the top of the scale.
- **What a player sees:** for each product, their own company's research from 0 to 100, its share of all research done on the product in the last finished week, and the past weeks of both. Everything is as of the last finished week. Other companies' levels and labs are never shown, and nothing forecasts who will lead.
- The build screen shows what a lab costs a week and, once a product is chosen, what it would add. It gives no return for a lab, because what a lab earns depends on whether others license its research.

**Licences on research**

- A licence lets a maker use another company's research on a product in place of its own, for a royalty on each unit it makes. It changes nobody's research, nor the top of the scale, nor what a lab adds.
- **The offer.** A company with a lab that worked on a product in the last finished week may publish a royalty for it. Like an asking price, it counts from the next week. The research quality on offer is the company's own, in whole points. How much output its licences can cover in a week grows with the work its labs did on the product, and is counted in the value of that output at the product's reference price.
- **The limits.** For each product a company makes, or sells under a store format, it sets the highest royalty it pays and the lowest research quality it accepts. Without a highest royalty it uses no licence. Both are internal settings.
- **The choice of a week.** A maker looks only at offers from other companies that are better than its own research and within its limits. It takes the best research first, then the lower royalty. It may use several offers in one week, and what they do not cover is made with its own research. The goods get the average of what went into them, by units. Makers take their turns in the same changing order as when they buy supplies. All offers and levels are those the week began with.
- **The money.** A licence covers only the units whose royalty is paid, from cash or from the part of the credit line that the player allows for automatic buying. The royalty is part of the maker's cost of goods in the week it makes them, and revenue of the company that did the research, which is taxed like any other. A store pays for the sales it makes, not for the shelf space it has. Work carried over from an earlier week has its research and its royalty in it already. Goods finished ahead of the week pay when the week is run.
- **The end of an offer.** An offer lapses when no lab of the company worked on the product in the last week, and the Brief says so. It is withdrawn while the company is frozen, and comes back with it. It ends with the company, also in a takeover, where the buyer keeps its own offers and limits.
- Computer-run companies neither offer licences nor use them.
- **What a player sees.** A maker sees the open offers on what it makes: the company, its research quality and its royalty. It also sees the research quality that went into its goods last week, how much was licensed from whom, and what it paid. When it used none it reads why, such as that no offer is open or within its limits, and the last week it used one and all it ever licensed stay on the page. The company that offers sees how much its licences cover, how much of that was used, and the units and royalties, but not who used them, as no seller is told its buyers. When nobody did, it reads whether an offer was in force. Nobody is shown what another company's offer still covers, or the level of a company that offers nothing.

**Research that changes hands**

- **A sale.** A player's company can offer all it knows of a product to others at a price it sets. No lab is needed. Another player's company accepts with an order, at the price it saw or a lower one; an offer that has become dearer is refused. The money goes from the buyer to the seller in full. The seller's research on the product is then gone: its labs go on and start again from nothing, and its licence offer on it ends. The buyer has the better of its own and the bought research, never the sum, and may license it like any other once a lab of its own works on the product. A purchase that would not raise its research by a whole point is refused, and credit is used only if the player allows it. Nobody is told who bought.
- **The books.** What a company's own labs find out is an expense and has no value in the books. Bought research is an asset at its price, written down in equal weekly parts over a set number of years, which lowers the tax. What the seller gets, less what its books still carry of that research, is a taxed gain or a loss. When better research is bought in its place, what is left in the books is a loss. In a takeover bought research comes along only where the bought company's level was the higher.
- **When a company ends.** At a reset and after a failure the government buys the company's research on each product. The money is part of what the company sells for, so lenders come first and the owner's part is taxed with the rest. When a player starts over completely the government takes it and pays nothing.
- **What the government pays** is a set part of what it would cost a new lab to do the same research again at today's wages and prices, and never more than the same part of what the company itself spent on it, in running its labs and in buying research. It depends on no other company, and bids do not change it, so nobody can raise it for a friend and research is never worth more to end with than it cost.
- **The auction.** The government then sells each product's research by sealed bids, open for a set number of weeks. Everybody who makes or researches the product sees what it is, its quality, the lowest bid and the weeks left, but not whose it was. The lowest bid goes by the level alone. A company may change or withdraw its bid until the close, and no money is held. At the close the highest bid that its company can pay in cash wins; of equal ones the earlier wins. The winner pays the government, which takes the money out of the economy. Without such a bid the research is gone. While it waits for a buyer it does not set the top of the scale.
- Computer-run and frozen companies neither sell, buy nor bid. Bought research counts for no more than the top of the scale as it stands, so a purchase lowers nobody's quality.
- **What a player sees.** Offers and auctions on what they make or research, with the research quality in whole points as of the last finished week, and their own bids. Nobody is told of another company's bid, and a seller is not told who considers its offer.

**Stores and ad campaigns**

- The five store formats are Supermarket and Grocery, Apparel and Home, Electronics and Appliance, Auto Dealership, and the E-Commerce Hub. A store buys household goods and sells them on. The hub ships to every city.
- A maker can also sell straight to households once its building has the Ship to home upgrade.
- **The standard of a store** in a week is the lowest quality among the goods on its shelves, so one poor good sets it for the whole store. A store with nothing on its shelves has no standard that week. For a service to households, and for goods sent straight to homes, the standard is the quality of what was sold.
- **Prestige** belongs to each building that sells to households, those of computer-run companies too. Each week with sales it closes a small part of the gap up to the standard. When the standard is lower it drops to it at once, and in a week without sales it fades a little. A new building begins with a modest prestige, below that of an ordinary store, and has to build its name. Saves from before prestige, and the stores a realm begins with, start at their standard.
- **What prestige does.** It decides how far above the going price a seller of goods can go before shoppers stay away, apart from what the quality itself is worth. It also draws better-off households: the more a household looks for quality, the more prestige counts, and the poorest do not look at it. Around the prestige of a usual computer-run store it changes nothing.
- **Clearance.** For each store the player can set a quality under which goods leave the shelves. They then do not count for the standard and are sold off at a marked-down share of what that store lately got for that good, never above what goods of that quality are worth. The shelf price has no part in it. Clearance goods carry neither the store's prestige nor its draw on shoppers, take up floor space, and may not all sell. All a company has of a good is one stock with one quality, so a good is cleared as a whole. What is kept as supplies for the company's buildings is not sold off and is not listed as on clearance. Stores of a kind buy nothing under the highest line set in any of them. When the chosen line is above the best quality suppliers offer for some or all of the store's goods today, at a price the company's own limits allow, and the company does not make them that good itself, the setting says so in amber and says that those shelves would stay empty. It judges the line that would really hold for buying, the highest among the company's stores of that kind: it names the other stores whose shelves would stay empty too, or the store whose higher line decides. It only warns. This is an internal setting.
- **What is public.** Every player sees the standard and prestige of the stores in a city, one line for each company and kind of store, and without a name for a private company. Only the owner sees the weeks before, which good set the standard, and what is on clearance.
- Companies can buy ad campaigns for household goods they sell. The effect builds up and then fades.

## 8. Buying, selling and prices

**Buying** ([src/engine/offers.ts](../src/engine/offers.ts), [src/engine/purchasing.ts](../src/engine/purchasing.ts))

- A building first uses what its own company has. After that, offers are ranked by what they cost delivered for the quality they bring.
- Offers come from other companies with goods to spare and from the **import desk**, which is always open but sells poor quality at a high price.
- The **OpsX** is the exchange inside the game. For stored goods that computer-run companies make and the world uses, it has no anonymous seller: a buyer deals with a real company or imports.
- For each type of building the player can set the highest price and the lowest quality they accept.
- **Changed:** a seller gets its posted price. The original split the difference between what the seller asked and what the buyer would pay.
- **Changed:** there are no contracts between companies and no switch that forces a site to buy internally.

**Paying**

- A purchase uses cash only, unless the player agrees to use the credit line for it.
- Automatic buying may borrow only up to a limit the player sets. A new company's limit starts at nothing.
- Wages and other fixed costs may use the whole credit line, and then an overdraft at a penalty rate.
- The build window warns when the cash left after the build, with the credit automations may still use, would not pay for the building's machines, inputs and wages in its first weeks. It says how much is missing and leads to that limit and to putting in the founder's own cash. The build stays allowed.
- When a building stands idle or runs short because cash did not pay for what it needs, a CFO note on the BRIEF names it, gives the cause and leads to the limit, or to FUNDING when the credit line is used up too.

**Stock**

- Buildings keep a number of weeks of inputs. The player can set it.
- Stores and cafés hold stock between a lowest and a highest target per product. The game forecasts sales and suggests targets, and **automatic stocking** can apply the suggestions. Automatic stocking is open to every player (Drenin, 2027-01-01). What may later differ between free and paid play is the method that works out how much to stock. **Not built:** there is one method today and no paid play.
- A building stops producing once unsold goods pass a number of weeks that the player can set.

**Prices**

- Better quality is worth a higher price. How much higher depends on who buys the product, households or companies, and not on the product itself.
- Market prices follow what goods really sold for, adjusted to a standard quality. Goods have one market price across the world. Services are priced city by city.
- Goods that no computer-run company makes are priced against imports.
- The **outside book** is a buyer from outside the world. It takes only business goods, never household goods, and only those that no computer-run company makes or that no company in the world uses. Chemicals that farms spread to hold their soil count as used, like any input of a recipe.
- A service cannot be stored. When work goes unsold the inputs are kept for the next week, and the crew is still paid.

## 9. The order of a tick

**Changed:** the original had six steps, with a separate one for power. The engine ([src/engine/tick.ts](../src/engine/tick.ts)) works through the week in the order below. Computer-run companies follow the same steps as players.

1. **Settling in.** Trades made since the last tick are counted, and companies frozen this week have their debts and holdings settled.
2. **Computer-run decisions.** One of them may enter a product that none of them makes yet. Their freight carriers and then the companies themselves decide prices, size and financing.
3. **Automatic stocking** sets its targets where it is switched on.
4. **Prices and timers.** Queued prices become active. Building work, upgrades, ports, surveys, crops and searches for deposits move on a week. Frozen companies are skipped from here on.
5. **People.** The population follows the size of players' companies, and people move between cities.
6. **Jobs, wages and demand** are worked out for each city.
7. **Turns are drawn** for players' companies. Each week has a different order, and computer-run companies come after.
8. **Buying and production.** Each company in turn runs its buildings, those earliest in the supply chain first. A building buys inputs and machines, makes its product, wears its machines, and carries out upkeep and soil care.
9. **Shelves and advertising.** Stores restock. Goods that are short are shared among them. Ad campaigns are bought.
10. **The ground.** The odds of finding minerals move with how much has been dug and searched for.
11. **Households shop**, for goods and then for services. In each city the best-off group shops first.
12. **The government buys** from what companies still have to sell.
13. **Services between companies** are matched, and the outside book takes what it may.
14. **Freight money** reaches the carriers.
15. **Each company closes its week:** wages, overhead, depreciation, rent, interest, loan payments and tax accrual. Cash below zero goes onto the credit line and then the overdraft. At the right weeks this step also closes the month, fixes the tax bill, turns unpaid tax into a loan and awards learning. A building closed to change its product has one week less to go, and after the last one it reopens on the new product.
16. **Research.** The week's work of all labs is added to what their companies know, and then the most advanced active company sets the top of the scale again, product by product. Goods in stock age by it.
17. **Land.** Plots left empty too long go back to the city, and new land prices and rents are published.
18. **Capital markets.** Bond payments, household saving into the investor pool, ratings, defaults and wind-ups, sales of bonds on offer, dividends from computer-run companies, and new share and bond prices.
19. **New market prices** are published.

## 10. Buildings, machines and physical rules

### Buildings

- A company can build any type of building in any city and in any of its districts. The price covers the shell, and the land if it is bought. Machines are bought separately once the building stands, and the build screen orders a normal set unless the player says otherwise.
- Before building, a preview estimates what the new site would earn a week once it is full. Companies share their orders for a service among all makers at the going price, so while a site of ours that sells such a service is being built or still filling up, one more is credited only with the customers it would add. A service sold to households is credited with no more than the share of a city's spending on it that one company may take. A store's preview counts on the other stores in the city having their usual goods, also in a week when the makers have sold out. Goods and inputs are priced and graded as an order would really bring them in: sellers at about equal value share it, within the limits the player has set for that type of building. Costs of shipping to homes count only where the building ships to homes, and the flat part of the weekly overhead counts for a company's only building, as a company pays it once. A lab's preview leaves that part out. For a service sold to households the preview also says in how many weeks it fills, which takes longer than its own pace because a new building is not well known yet.
- Buildings can be enlarged level by level, with no highest level. Output grows in step with the level and the cost grows faster. Each further building the company owns costs more to put up.
- Building, enlarging and automating all take weeks.
- **Changed:** there are no shifts. The player sets the crew as a share of the normal crew. Too few or too many both work less well for each Employee.
- Pay follows one of three stances: budget, standard or elite.
- Automation has a limited number of levels, and each cuts the hours of work a unit takes.
- **Added:** eight upgrades can be installed in a limited number of slots: Ship to home, Extra machine room, Signage, Control station, Computerization, AI integration, Special menu and Dedicated line ([src/data/features.ts](../src/data/features.ts)). Some of them need rented software seats. An upgrade costs a share of the building it goes into, and what a Dedicated line costs depends on the building type: 18% for a store, a café, restaurant or plaza, a warehouse or depot and an office, and 8% for the rest.

### Changing what a building makes

- **Added:** a standing building can change to another product ([src/engine/switching.ts](../src/engine/switching.ts)). Two things decide what that takes: the building type and the specialization of each product ([src/data/shells.ts](../src/data/shells.ts)).
- A **specialization** is a trade that holds several related products, such as Food processing, Road vehicles or Digital services. There are 25 of them, grouped by Drenin on 2027-01-02, and the products in none of them each stand alone. A specialization can span several types of building: Animal products holds the dairy farm, the ranch and the fishery.
- Between products of the same specialization and the same building type a change is free and counts from the next week. To another specialization of the same building type, the player chooses between two ways. One is to pay a tooling charge and stay open. The other is to close for a few weeks without a charge, with the full crew on pay.
- A building can never change to a product of another building type, not even inside its specialization. The player has to sell it and build a new one.
- The machines stay, because all products of a building type run on the same kind of machine. They may be too few or more than enough for the new product.
- The building keeps what it is worth and not its level, so it can come out larger or smaller. Where even the first level costs more for the new product, the player pays the difference as building work. Land it lacks is taken in the same district, bought or rented like the land it has.
- Upgrades that do not fit the new product are taken out and written off. A service that moves to another specialization has to win its customers again from the start. Inside its specialization, as from a café to a restaurant, it keeps them.
- A crop farm can change only while no crop is in the ground, such as in the week its harvest comes in. Mines, wells, quarries, forests and fisheries cannot change, because nobody knows of a deposit of anything else under them. The player surveys land for the other product and builds there.
- Buildings that came with a takeover and are run as one block cannot be changed. Computer-run companies never change a building: they sell and build.
- The player picks the product and the way in a "Change product" window on the building's page, which shows the cost, what is lost and the expected return first. The build list is grouped by building type. Each type is closed until the player opens it, shows the lowest capex and the best return among its products, and stays as the player left it. A search at the bottom of the list finds a product, a building or a building type by part of its name.
- The "Dedicated line" upgrade takes one slot and costs a share of the building that depends on its type: 18% for a store, a café, restaurant or plaza, a warehouse or depot and an office, and 8% elsewhere, so that it earns its cost back in about 4 to 5 years everywhere. The crew then needs 5% fewer work hours. While it is in, being installed or being taken out, the building cannot change to another specialization. Changes inside its specialization stay free. Mines and wells, building types with one specialization, such as crop farms and food plants, and computer-run companies cannot have it.
- Machines can be taken out of a building and listed on the market at the full price for their quality, where other players' buildings, or the seller's own, buy them like any other offer. Listed machines do not wear. They can be taken back into a building or sold at once to a dealer for 30% less. After 13 weeks unsold, a COO note on the BRIEF offers that sale. Computer-run companies neither list nor buy them.

### Machines

- Machines are products that companies make and sell: trucks, factory machinery, heavy gear, workstations and servers.
- A new building that runs on machines makes nothing until it has some. Crop farms run on machines too, which wear and lose value beside the soil.
- **Changed:** one number, the machine's quality, decides how much work it carries, how fast it wears, what it is worth and when it breaks. Machines wear with the hours they work, and wear gets faster as quality falls.
- Upkeep buys parts that undo some of the wear. **Changed:** there are no technicians to hire.
- The player can replace machines by hand or have it done when they fall below a chosen quality. Old ones are traded in. An order to replace is refused while no machine more than a point better is on offer within the building's limits. When that turns out only at the week's end, the order lapses and the player gets a note.

### Power

- Power cannot be stored, and what is not sold in the week is lost.
- A plant sells only in its own city, to households and companies. Household demand follows the seasons.
- A **peaker reserve** can be switched on. It adds output, at a higher fuel cost, when the city's price passes a level the player picks.
- **Changed:** power has no separate market step. **Not built:** fixed capacity contracts.

### Farming

- Each crop has its own growing time, a harvest that differs by season, and at least two climates that suit it. A farm's whole crop comes in at once when it is ripe. The wrong climate cuts the harvest.
- Work wears the soil down. Poor soil lowers quality, and only soil that is completely worn out cuts the size of the harvest.
- The player can choose a soil level to hold and a limit on what to spend. Agricultural chemicals and farm labor then restore the soil. Resting the fields in winter is optional and also helps.
- Chemicals on the crop itself are optional. Going without lowers quality and not the harvest.

### Mines, wells, forests and fisheries

- Each mine or well has a deposit of limited size. Its grade fades as it is dug, output slows near the end, and an empty one makes nothing and employs nobody.
- The player can search for a new deposit under the same building, by hand or automatically. Size and grade are a roll of the dice.
- Forests and fisheries grow back. Working them too hard runs them down.

## 11. Cities, land and freight

**Cities** ([src/data/cities.ts](../src/data/cities.ts))

- A new world opens with three cities: a service city, an industrial city and a farm city. They are generated from the world's seed, each with a climate and a place on the map.

**Districts and land** ([src/data/land.ts](../src/data/land.ts))

- Every city has the districts downtown, commercial, industrial, outskirts and airfield. Cities on the coast also have a harbor.
- The district affects the price of land, the cost of a building that does not belong there, the number of passing shoppers and how well a site suits its work.
- **Changed:** there is no level below the district, so no neighborhoods.
- Land is bought or rented straight from the city. Its price moves each week with how much is in use. Rent follows, by a limited step each week. A company that already holds a lot of a city pays more for further land.
- **Changed:** ground rent replaces the pooled leases of the original. A building cannot be sold to a pool and rented back.
- Bought land left empty is taxed, and after a year it goes back to the city for part of its price.

**Land surveys**

- Farms and mines can be placed on surveyed land, or built without a survey, in which case the quality of the ground is rolled when the building is ordered. To survey, a company orders a round of a few plots in a city and waits some weeks. It then buys, rents or passes on each find.
- Finds that are passed on go to a public list for a time, where other companies can take them. Companies can also put their own empty land on that list at a price they set.
- Minerals become harder to find as the world digs and searches more, and easier again when it does less. They never run out altogether.
- **Changed:** there are no land auctions.

**Freight** ([src/data/transport.ts](../src/data/transport.ts))

- Freight is charged by distance. The buyer pays it on purchases, and a company pays it on its own goods moved between cities. Goods arrive in the same week.
- Logistics Depots are the carriers. A public carrier takes what they cannot.
- **Added:** companies can open sea lanes between coastal cities and air lanes between any two, and can build ports and airfields that earn fees from everyone who uses them.
- How much companies' ports and airfields in a city can handle is shown, but only roughly or not at all where it would tell the size of one private company's.

## 12. Labor, population, households and government

**Labor** ([src/data/labor.ts](../src/data/labor.ts))

- There are three labor tiers: general, skilled and degreed. When a lower tier is short, companies hire from the tier above at its higher wage. If nobody is left, buildings run short of crew.
- Wages in each city rise with employment, steeply when workers are scarce, and also when workers cannot buy what they want locally.
- Part of each city works for the government and for employers outside the game.

**Population**

- The world's population grows and shrinks with the size of players' companies. Frozen companies do not count.
- People without work move, slowly, to cities that have it.
- **Not built:** pollution, housing supply, city budgets, tax abatements, and city education levels.

**Households** ([src/data/households.ts](../src/data/households.ts))

- There are five classes: General workers, Skilled workers, Degreed workers, Jobless, and Company owners. Workers live on wages, the jobless on a benefit, and owners on what the investor pool pays out.
- Spending goes to needs first, then comfort, then extras. Richer households save more. Part of that saving becomes the money of the investor pool ([section 14](#14-credit-bonds-shares-takeovers-and-bankruptcy)).
- Every household splits a need over its products in the same shares, whatever its income. Advertising can shift those shares.
- **Changed:** richer households prefer higher quality inside every product and service. Shoppers weigh price against quality, and how much quality counts grows with a household's income over the local cost of survival: the jobless look at the price first, general workers weigh the two about evenly, and skilled workers, degreed workers and owners look for quality. No product has a prestige number of its own; stores and other sellers do ([section 7](#7-products-and-recipes), "Stores and ad campaigns").
- Above a certain price shoppers do not buy. How far a price may go over the going one differs by product and grows with the seller's prestige. Location, staff skill and advertising also count.

**Government buying** (**Changed**, [src/data/government.ts](../src/data/government.ts))

- The original planned public works contracts during downturns. Instead the government buys a fixed basket every week, in good times and bad: fuel, building materials, vehicles, heavy gear, computers, office supplies and the five government products.
- It buys from what companies have left after households have shopped, and pays no more than a ceiling. Its purchases do not move market prices.

## 13. Complexity and overhead

- Every company has a **Complexity** load. Its three parts match the founder's three spans: workforce, footprint (sites and cities) and vertical (steps of a supply chain and range of products).
- Further buildings of a type the company already runs add less than new types do. A further product of a specialization and a building type the company already runs adds a little. A further specialization in a building type it runs adds more, and so does a further building type inside a specialization it runs. A type of building that shares no specialization with the rest adds a good deal. Making a product and its own ingredient inside one specialization is a step up the supply chain and adds as much as a further specialization. Each production step after the second adds more than the one before it, so a whole supply chain is too much for a new founder to run well and becomes manageable as the vertical span grows. Working in unrelated industries multiplies the load, and experience in an industry reduces it. A lab adds to the workforce and footprint parts like any building and nothing to the vertical part, since research is no step of a supply chain and no product.
- The founder's spans set the cap. Under the cap, administrative overhead is normal or lower. Above it, overhead rises steeply and the work of every Employee counts for less.
- Computer-run companies pay a flat rate of overhead instead.

**Executives** (Drenin, 2027-01-01)

- A company has six seats: operations (COO), people (CHRO), procurement (CPO), marketing (CMO), finance (CFO) and technology (CTO). A clerk fills a seat for nothing and changes nothing.
- A seat is raised one level at a time, each at most once a real day and without waiting for the others. Nothing about it is chance, and executives do not retire. A recruiting fee is paid from cash and rises steeply with the level. There is no highest level: the cost is the limit. Pay is a share of the company's wages with a least amount, rises with the level, and is a cost of its own on the income statement.
- COO, CHRO and CPO each lift the cap for one kind of load: footprint, workforce and vertical. The lift counts at once, so that a new building can be planned on it. What the founder learns still goes by their own cap, without the lift.
- All other effects begin with the next week. COO: slower wear of machines and soil, and cheaper searches for deposits, whose size does not change. CHRO: a little more work from every crew. CPO: less freight to pay; which offer is picked does not change. CMO: marketing that reaches further, and services that gain customers faster until they are full, and prestige that grows faster where the company sells to households, though never past what the quality sold allows. CFO: cheaper borrowing, and better terms when the company issues or buys back shares. In a takeover the finance chiefs of both companies pull on the premium for control. CTO: more research from each lab, and licenses that cover more output. Every further level adds less than the one before.
- A seat can be lowered at any time for severance, also without the cash, which then becomes an overdraft. At a reset all executives leave, with their severance paid after the debts and before the founder. In a takeover the target's executives leave, paid from the target's cash, and the offer shows this before the buyer confirms.
- Executives are the story behind what runs by itself. Hiring one unlocks nothing: every automation works the same with a clerk.
- Other players do not see levels. A listed company's published statements show what its executives cost.
- Computer-run companies have no executives. A company that stands still while its player is away pays them nothing.

## 14. Credit, bonds, shares, takeovers and bankruptcy

The values behind this section are in [src/data/finance.ts](../src/data/finance.ts).

**Ratings**

- Every company has a rating: AAA, AA, A, BBB, BB, B, CCC or D. It is reviewed each month from debt, interest cover, ready cash and profit. Small companies cannot reach the highest grades, and overdrafts and unpaid tax lower the grade.
- A new company starts with a provisional rating. A rating can fall any distance at once but climbs one grade at a time.

**The credit line**

- **Changed:** borrowing is one revolving credit line. Its limit comes from what the company's buildings and stock would fetch, and its interest from the rating. Players cannot lend to each other directly.

**Bonds**

- Companies can offer five-year and ten-year bonds. The rating sets the lowest coupon, and the company may offer more.
- An offer is sold at the next tick, first to the investor pool and then to players' companies with a standing order.
- Coupons are paid each quarter. A company can repay early for a premium.
- Founders can trade bonds at once with the investor pool, using personal cash.
- Companies may hold each other's bonds, but not in a circle.
- Of a private company's bond, other players see who issued it, its letter grade and the terms: coupon, yield, price, time left and the amount on offer. Nothing else from its books is shown, and the app says so before the bond is offered.

**The investor pool**

- The pool stands for outside investors. Household saving pays into it. It buys shares and bonds, and pays its income out to the Company owners class.

**Shares**

- A weekly **fair value** is worked out for every company from its assets, earnings, rating, cash and debt.
- Founders buy and sell shares of public companies at once with the investor pool, in whole shares or fractions. An order moves the price. There is a limit on how much of a company one buyer can take in a week, and on how much of a computer-run company one player can own.
- **Why stay private.** First of all for privacy: a private company does not publish its books or what it owns, while a public one publishes its statements every month (Drenin, 2027-01-01). Totals that could be traced to one private company, such as what can be made of a product in a city, what companies use of it or the parts of a market, are rounded or left out, for the last month and for the one before. Besides that, the founder keeps all of the profit.
- **Why go public.** To raise cash without debt, to let the founder sell shares of their own, and to be able to pay the other shareholders of a company it takes over in its own shares. The founder who is bought out is always paid in cash.
- To go public, the founder needs the Securities course. The company needs a minimum age, size and rating, a run of profitable quarters, and no overdue debt. It has to sell at least a minimum part of itself.
- A public company can issue more shares, buy shares back from holders who accept its offer, and pay dividends. The founder can sell their own shares and is warned when that would cost them control.
- **Not built:** share classes without votes, and funds that hold many shares (ETFs).

**Takeovers**

- A founder whose stake in another player's public company passes half has to take over all of it. The app asks for confirmation first.
- **A public buyer** pays the other founder in cash, with a premium for giving up control. Other shareholders receive shares in the buyer.
- **A private buyer** has to buy out every other shareholder in cash, all at the price the founder gets, and stays private (Drenin, 2027-01-01). If it cannot pay that from its cash and what its rating lets it borrow, the order stops at half, and the app says what is missing. The other way is to go public first, with every condition met. A takeover never makes a company public.
- The bill is paid from cash, then the credit line, then a loan over several years.
- **A warning, never a block.** When the buyer may not be able to carry the deal, the app says so before the player confirms (Drenin, 2027-01-02). The warning gives the new debt, the weekly interest and loan payments against what both companies earned, how long cash and unused credit would last, and the rating and Complexity load. It is a forecast that assumes nothing changes, and it says that too: a player may read the figures differently or have a plan. No takeover is refused because of it, as a company always has some time and some way to recover. In the shared world the forecast knows the other company only by the books it has published, and does not tell its load. What a private buyer has to be able to pay stays as above.
- Everything merges into the buyer: buildings, stock, debts and settings. What the founder paid for their shares of the bought company pays the entry tax above their allowance, from the founder's own cash and on top of the company's bill, for a public and a private buyer alike. An order whose tax the founder cannot pay stops at half too. The price paid above book value is written off over time. The founder who was bought out starts again through the ordinary reset.
- Computer-run companies cannot be taken over. They do not take over players either, because they may not hold shares in other companies (Drenin, 2027-01-01). Frozen companies cannot be taken over.
- **Not built:** a temporary loss of efficiency after a merger. The larger Complexity load applies at once.

**Default and bankruptcy**

- A missed bond payment, or a large overdraft that lasts too long, brings a D rating. The company has some weeks to recover. If it does not, it is wound up.
- Lenders behind the credit line are paid first, then the government, then bondholders, then shareholders.
- A player's company that fails is reset without a bonus, and the founder keeps their skills and courses. A computer-run company is replaced by a successor that investors pay for.

## 15. Computer-run companies

- A new world opens with twelve: two in each of six industry groups. They keep full books and follow the same physical rules as players.
- Each holds blocks of buildings, sized at the start to what households need all the way down the supply chain.
- **The return target.** Prices are balanced so that one well-run building, standing alone, earns about the owner's target return a year (10%). The owner said on 2027-01-01 that the target is meant before the company's overhead, and may change with balance and tuning. It is therefore defined as the building's own return on what it cost to build (shell, machines and bought land, plus shelf stock for a store), after income tax and the flat selling cost of 3% of revenue, and before the admin charge that grows with the size of the company. By that measure the catalog sits at about 10.8% (seed 1, week 60, products near target). The calibration (`npm run gen:returns`) and the build preview still show the figure after the admin charge as well, which is about 9.9% for a small company and about 8.9% at the Complexity cap. Nothing was recalibrated for the new wording.
- They set prices from their full costs plus a target return. They grow when their buildings are full, shrink when buildings stand idle, and move work to cheaper cities.
- They close a building only when the ones left would not be full enough to grow again. Where one more building is a big step, they open it only when what the market wants would keep the new total busy. Stores go by the shoppers they would really win: one is added only where the larger number would still fill its shelves, and idle ones close even when those left are then full. The forecast for a player's store counts on them doing the same.
- When they cannot pay for a whole step of growth they build the part they can pay for, and keep some weeks of costs in cash.
- One of the two in manufacturing, the smaller one, makes everything that has premium inputs with them. So there is a better and dearer maker next to a plainer and cheaper one, and tanneries and ranches have customers.
- A computer-run company that makes a service sold to companies plans what its own buildings used last week, not what its own stores will need, as stores buy services on the exchange. Service work that nobody bought counts as idle time, so it does not grow on it.
- At the opening they do not make every product. Machines, most construction services, financial services and most government products are left to players or imports.
- When a player opens up a product that no computer-run company makes, one of them may enter it later.
- Their owners refinance them a limited number of times. After that they can fail like any other company.
- **Changed:** they are simpler than players' companies in some ways. Their machines are pooled, their upkeep is paid in cash, and their overhead is a flat rate.

## 16. Progression and reset

- A founder can wind up the company and start again at any time. **Changed:** no minimum time is needed. On the server a close waits for the week, and a second one is refused while it waits. A waiting order is only for the company it was given for: if that company is bought up, fails or is wiped first, the order is refused and the next company is left alone. A page has to say which company its close or wipe is for. The order is refused without that, and when it is no longer the player's company.
- **The settlement.** The company is valued at set floor values. Income tax on the year so far, the week in progress included, joins its debts. Debts are paid in order, outside shareholders are paid their part, and any restart grant is returned. The founder pays exit tax on cash above their allowance.
- **What is kept:** skills, experience and courses.
- **The bonus.** **Changed:** there are no legacy points and no endowment. The bonus is faster learning in the next run. It depends on how much each span grew in the run that is ending. Giving up cash raises it a little. The player chooses how to divide it over the three spans, and putting everything into one brings less and less.
- **The restart grant** (**Added**) tops a founder up to the normal starting wealth after any reset. It has to stay in the company until the next one. Each player has a grant reserve of $700,000. Grants come out of it, grants paid back go into it, and it refills in 30 days, or more slowly the more the player drew in the last 90 days. The reserve belongs to the player's account: it is not filled up by a wipe, by time away, or when the operator takes the players out of the world. In a new world that the operator starts, every reserve is full. At a complete wipe the money the player gives up pays for the new start first, and the same reserve gives the rest, or the wipe has to wait.
- **Changed:** the buildings of a company that is reset do not stay in the world. They are not sold to a fund or handed to a board. The world itself goes on, and the founder opens a new company in it.
- **Added:** a player can also wipe their account and begin again as a new founder with no skills. This is limited to once in a set period. **Changed:** a wipe always gives the full $700,000 start. If the money the player gives up and their grant reserve do not cover it, the wipe is refused, and the player reads in how many weeks it will be possible. This is checked when the player asks and again when the week runs. A reset or a failure is never refused for this: a player without money can always start again with what the reserve holds.

## 17. Multiplayer server and live app

- One world is shared by many players and stored in PostgreSQL. The database code is in [src/db](../src/db) and the server in [src/server](../src/server).
- Most changes to a company wait as orders for the next tick. At the announced cutoff the tick job closes the week, carries out the orders, resolves the tick and publishes the result in one database transaction. Players see either the whole old week or the whole new one.
- If a week cannot be resolved or fails a check, it is held. Last week's world stays in place until the next try.
- The few actions that happen at once ([section 3](#3-clock-and-cadence)) are applied between ticks.
- **Who sees what.** Every company's name and industry are public. Its products, cities, rating and shares of product markets, and its full statements up to the last closed month, can be seen only when its shares are public. A private company shows its rating only while it has bonds on offer or outstanding. Everything else about another player's company stays hidden.
- **Leaderboards** (MKTS, RANKS in the live app). Five boards compare the players' companies: the founder's personal wealth without the stake in their own company, sales over the last closed year, return on equity over the same months, growth of sales from one closed quarter to the next, and the number of products a company leads in research. Companies run by the computer, companies that no account plays and frozen companies are on none of them. Wealth and research are as of the last finished week, the other three as of the last closed month. Players see their own row exactly, and the figures of listed companies. Private companies of other players are not ranked on the four boards of companies, and nothing tells that one was left out; the owner of a private company sees where it would stand among the listed ones. The wealth board has everybody, with the wealth of others rounded. There are no rewards for a place, and nothing is forecast.
- Players sign in with a code sent by email, with Google, or with a passkey.
- The live app works on phones and has a wider layout for desktop screens.
- An operator has command line tools for saved copies, resets and rebalancing.
- The sandbox and the server use the same engine, so the same rules apply in both, apart from the freeze.

**Status:** the server, the tick job, the live app and a container image exist in this repository. The server has not been put on a cloud host yet. Leaderboards are built in the live app; the sandbox has none. Payments and native phone apps are not built.

More detail: [live-app.md](live-app.md), [deploy.md](deploy.md), [operator-tools.md](operator-tools.md).

---

## 18. Changed from the original spec

| Subject | Original rule | What the game does instead |
| :--- | :--- | :--- |
| Start of the game | Choose a founder type, use vouchers, perhaps begin as an employee | Everyone founds the same kind of company with the same money |
| First session | Vouchers give instant work | Finish Now and Source Now are free for the first 12 ticks |
| Company forms | Four tiers, from garage to bank or property trust | One kind of company, private until it goes public |
| Product count | About 82 in six industries | 96 in seven industries: luxury fashion is not a product of its own any more, but apparel made with premium inputs |
| Access to recipes | Learned one by one or through degrees | All open from the first day; courses raise skill |
| Banks, property trusts, funds | Special institutions with their own rules | Ordinary service businesses |
| Research labs | Discover blueprints that can be sold | Raise the company's own research on a product, a part of its quality |
| Published prices | Active after the coming tick | Active when the coming tick begins |
| Highest price a buyer will pay | Queued like a selling price | An internal setting for the next tick |
| Order of the tick | Six steps, with power on its own | The longer order in section 9, without a power step |
| Trade price | Midpoint between seller and buyer | The seller's posted price |
| Sourcing | Forced internal supply, then contracts, then the market | Own stock, then the best offer delivered |
| Quality | Relative to the world's research leader | An absolute score, with research as one part of it |
| Crew | Shifts and technicians | Crew size, pay stance, automation and upkeep |
| Machines | A building's condition, repaired with fractions of a machine | Machines are bought, wear out and are replaced, with one quality number |
| Places | City, district, neighborhood | City and district |
| Land | Direct claim or auction | Bought or rented at a published price; passed finds go on a public list |
| Renting | Leases from a shared pool of buildings | Ground rent for land only |
| Economy | Central bank, price index and moving base rate | A fixed cycle and a fixed base rate |
| City growth | Budgets, schools, housing and pollution | Jobs and the size of players' companies |
| Public demand | Contracts during downturns | A fixed weekly basket, bought every week |
| Household money | One local income figure | Five classes that spend in layers and save |
| Founder skills | Six general domains plus executives | Three spans and experience in seven industries; executives are raised level by level, without candidates, chance or retirement |
| Tax warning | A hired CFO makes the player confirm | A notice on the Brief |
| Borrowing | A loan pool, direct loans and a state backstop | A revolving credit line, bonds and a few special government loans |
| Keeping control | Shares without votes, or more than half the votes | One class of share and a warning before control is lost |
| Takeovers | Any company, including computer-run ones | Players' public companies only |
| Long absence | Sleep or caretaker, then a forced sale | A freeze with one government loan, until the player rejoins |
| Personal tax | Only at exit | At exit, and on large amounts put into a company |
| Reset | Ten game years needed for a reward | Allowed at any time; the reward follows skill growth |
| Reset reward | Legacy points for larger spans | Faster learning in the next run |
| After an exit | Buildings live on under new owners | Buildings leave the world |

## 19. In the original spec but not built

No code carries out the items below. Where something else does part of the job, the last column says so.

| Item | What the original described | What exists today |
| :--- | :--- | :--- |
| Sovereign Conduit | A state lender that fills gaps, resells loans and bundles them into bonds | Nothing |
| Loan securitization | Banks packaging loans into senior, middle and first-loss parts | Nothing |
| Bank and property trust charters | Deposits, loan policies, property pools, deal desk | Products with these names, sold as ordinary services |
| Direct bilateral loan cards | Loans between companies, signed within eight ticks | Nothing; companies can hold each other's bonds |
| Partial funding choices | Rolling draws, or money held until a target is met | Bond offers can sell in part or only as a whole |
| Antitrust ladder | Four stages, from a public warning to a forced split | Nothing; ownership limits cover computer-run companies only |
| Specialist employment contracts | Playing as an employee of another company | Nothing |
| Founder archetypes and incubator vouchers | Three starting types and instant first contracts | The same start for all, with the help of the first days |
| CFO guardrail | A window that stops spending below the tax owed | A notice; buying on credit does ask first |
| Process study | Paying to learn a recipe, with neighbors revealed | Nothing in play; helper functions remain unused in `recipes.ts` |
| Research frontier | Breakthroughs, blueprints, royalties and patent sales | Labs that raise a company's own research on a product, licences on it for a royalty a unit, and sale of the research itself, to another company or by auction when a company ends |
| Merger integration friction | A period of lower efficiency after a takeover | The combined Complexity load |
| Municipal tenders | Public works contracts in downturns | Weekly government buying |
| Hibernation and caretaker | Sleep for private companies, autopilot for public ones | The freeze |
| Modernization credit for returning players | A loan to catch up with research | The absence loan, which replaces old debts only |
| Legacy points and endowment split | Giving part of the exit money for lasting points | Faster learning, helped a little by cash given up |
| Exits that keep the company alive | Buyout by a fund, or a spin-out with its own board | Winding up, or a takeover by another player |
| Corporate tiers | Four legal forms with their own limits and taxes | Private or public |
| Central bank and price index | Quarterly rate decisions and monthly inflation | A fixed base rate and price cycle |
| City finances | Tax rates, schools, upkeep and abatements | Nothing |
| Pollution and housing | Limits on neighborhoods and causes of decline | Nothing |
| Neighborhoods | A third level of place below the district | Districts |
| Land auctions | Bidding for surveyed plots | The public list, at a set price |
| Pooled leases and sale with leaseback | Renting space and selling a building to the pool | Ground rent |
| Contracts between companies | Agreed supply in order of priority | Nothing |
| Power capacity contracts | Fixed prices for power | Nothing |
| Share classes without votes | Selling shares while keeping all votes | One class of share |
| Funds (ETFs) | Buying a basket of shares | Single shares and bonds |
| Executive salary | The founder drawing a salary from the company | Dividends, share sales and the reset settlement |
| Shareholder votes and proxies | Votes attached to shares, with automatic voting for absent holders | No votes; holding more than half of a company forces a takeover |
| Seasonal shopping | Household demand for goods rising and falling with the season | Seasons move power demand and crops only |
| Flagship against chain stores | Prestige for single flagship stores, reach for chains | Store formats of different sizes, and a prestige for each store that follows the quality on its shelves. Nothing rewards a single store over a chain |
| Cost of capital and property cash flow figures | WACC and FFO among the diagnostics | Return on capital, margins and debt cover |
| Ownership register search | Searching who owns how much of every listed company | Each listed company's page, with its founder's stake |
| Automatic play in the sandbox | A clock that runs by itself at a chosen speed | Buttons that advance 1, 4, 12 or 48 weeks |

One item that is often assumed to be missing does exist: the **tuning drawer** is built, in the sandbox only.
