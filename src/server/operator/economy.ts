/**
 * Starts the computer-run economy again around the players: new computer-run companies, opening prices and wages, and people spread over the
 * cities as when the world opened. Players keep their companies, cash, buildings, land, skills and debts. What they hold of computer-run
 * companies becomes cash at its last price. This works on a world in memory, between two weeks, and knows nothing of the database.
 *
 * All money that comes or goes is on the record of the investors (`capital.pool`): what holders are paid and what the new companies start
 * with is money the investors bring in (`contributed`); what the old ones had left goes out again (`distributed`), and what the investors
 * lose on them is booked against their income.
 */
import { F, SHARE } from '../../data/finance.ts';
import { ALL_PRODUCT_IDS } from '../../data/recipes.ts';
import { governmentSold } from '../../engine/absence.ts';
import { midPrice, payHolders, portfolioOf, settleDues } from '../../engine/bonds.ts';
import { ensureCapital } from '../../engine/capital.ts';
import { capacityOf } from '../../engine/company.ts';
import { keyOf } from '../../engine/credit.ts';
import { publishLand, recountLand } from '../../engine/districts.ts';
import { refreshEconomy } from '../../engine/economy.ts';
import { computePrice } from '../../engine/market.ts';
import { computersOf, humansOf, removeCompany, runningOf } from '../../engine/realm.ts';
import { realmSitesOf, seedRivals } from '../../engine/rivals.ts';
import { newHaulBook } from '../../engine/routes.ts';
import type { GameState } from '../../engine/state.ts';
import { linkRealm } from '../../engine/tick.ts';
import { openingOf, otherJobsAim } from '../tick/rebalance.ts';

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
type Tier3 = [number, number, number];

/** What starting again moved. Money in cents. */
export interface EconomyAgain {
  gone: number; come: number;
  /** For shares and bonds of the old companies, by who held them. */
  paid: { founders: number; companies: number; government: number; outside: number };
  /** Cash of the old companies: to lenders, in tax, and out of the game with the investors. */
  lenders: number; taxes: number; left: number;
  /** What the investors had paid for the old companies' shares and bonds, and what they put into the new ones. */
  writtenOff: number; started: number; poolTopUp: number;
  lanes: number; terminals: number;
  /** People who live in another city or tier than before. */
  moved: number;
}

/** Changes the world. `seed` is that of its map, and says how the cities opened; without it people stay where they are. */
export function restartEconomy(w: GameState, seed: number | null): EconomyAgain {
  const book = w.capital!, { pool } = book, old = computersOf(w), ids = new Set(old.map(keyOf)), people = humansOf(w), gov = w.gov!;
  const out: EconomyAgain = { gone: old.length, come: 0, paid: { founders: 0, companies: 0, government: 0, outside: 0 }, lenders: 0, taxes: 0, left: 0, writtenOff: 0, started: 0, poolTopUp: 0, lanes: 0, terminals: 0, moved: 0 };
  // 1. Everybody but the investors is paid for what they hold of the old companies, with money the investors bring in for it.
  const pay = (to: keyof EconomyAgain['paid'], cents: number): void => { out.paid[to] += cents; pool.contributed += cents; pool.income -= cents; };
  for (const x of book.listings.filter((y) => ids.has(y.key))) {
    const worth = (n: number): number => Math.floor((n / SHARE) * x.mid);
    for (const c of people) {
      const p = portfolioOf(c), mine = p.shares[x.key];
      if (!mine) continue;
      const cash = worth(mine.n);
      c.personal.cash += cash; p.sold += cash; p.gains += cash - mine.cost;
      delete p.shares[x.key];
      pay('founders', cash);
    }
    if (x.held.gov) { const cash = worth(x.held.gov); governmentSold(w, x.key, x.held.gov, cash); pay('government', cash); }
    if (x.held.others) { const cash = worth(x.held.others); book.others = (book.others ?? 0) + cash; pay('outside', cash); }
    pool.income -= x.poolCost; out.writtenOff += x.poolCost;
  }
  for (const b of book.bonds.filter((y) => ids.has(y.issuer))) {
    // The price is for the face; interest that has built up comes on top, as on any sale of the whole issue.
    const price = Math.max(0, Math.round(b.face * midPrice(w, b))), cash = pool.cash, income = pool.income;
    const held = { founders: b.held.personal, government: b.held.gov ?? 0, companies: sum(Object.values(b.held.companies ?? {})) };
    out.writtenOff += b.poolCost;
    const before = { founders: sum(people.map((c) => c.personal.cash)), companies: sum(people.map((c) => c.ledger.cash)), government: gov.absence ? gov.absence.sold + gov.absence.income : 0 };
    payHolders(book, b, b.accrued, price, 'called', w.tick);
    settleDues(w);
    // The investors' own part would only go round in a circle.
    pool.cash = cash; pool.income = income - b.poolCost;
    if (held.founders) pay('founders', sum(people.map((c) => c.personal.cash)) - before.founders);
    if (held.companies) pay('companies', sum(people.map((c) => c.ledger.cash)) - before.companies);
    if (held.government) pay('government', gov.absence!.sold + gov.absence!.income - before.government);
  }
  book.listings = book.listings.filter((x) => !ids.has(x.key));
  if (book.offers) book.offers = book.offers.filter((o) => !ids.has(o.issuer));
  // 2. What cash they have pays lenders and taxes; the rest goes out with the investors. Buildings and stock are simply gone.
  for (const { ledger: l } of old) {
    let cash = Math.max(0, l.cash);
    const take = (n: number): number => { const x = Math.min(cash, Math.max(0, n)); cash -= x; return x; };
    out.lenders += take(-(l.revolver + l.overdraft + l.acquisitionLoan));
    const tax = take(-(l.taxLoan + l.taxesDuePriorYear + l.taxesPayable));
    gov.taxesReceived += tax; out.taxes += tax;
    pool.income += cash; pool.distributed += cash; out.left += cash;
  }
  if (w.haul) {
    const lanes = w.haul.lanes.filter((x) => !ids.has(x.owner)), terminals = (w.haul.terminals ?? []).filter((x) => !ids.has(x.owner));
    out.lanes = w.haul.lanes.length - lanes.length; out.terminals = (w.haul.terminals ?? []).length - terminals.length;
    // Last week's traffic is of an economy that is gone; lanes and terminals of players stay open.
    w.haul = { ...newHaulBook(), ...(w.haul.early ? { early: w.haul.early } : {}), lanes, terminals, nextLaneId: w.haul.nextLaneId, nextTerminalId: w.haul.nextTerminalId, net: w.haul.net + 1 };
  }
  for (const c of old) removeCompany(w, c);
  // 3. People live where they did when the world opened, with those who came for players' companies among them.
  const open = seed === null ? null : openingOf(seed), base = (w.popBase ??= w.cities!.map((c) => [...c.people] as Tier3)), was = w.cities!.map((c) => [...c.people]);
  if (open) open.cities!.forEach((c, i) => { base[i] = [...c.people] as Tier3; delete w.cities![i].moved; });
  const all = sum(base.map(sum)), scale = (all + (w.popExtra ?? 0)) / all;
  w.cities!.forEach((c, i) => { c.people = base[i].map((n) => Math.round(n * scale)) as Tier3; });
  out.moved = Math.round(sum(w.cities!.flatMap((c, i) => c.people.map((n, k) => Math.abs(n - was[i][k])))) / 2);
  // 4. Prices, wages and everything the market remembers start as in a new world. The price history goes on.
  w.market.pressure = {}; w.market.cityPrice = {}; w.market.runRate = {}; w.shelf = {}; w.adLift = {};
  for (const id of ALL_PRODUCT_IDS) w.market.price[id] = computePrice(w, id, w.tick + 1);
  for (const key of ['econ', 'otherJobs', 'basketGap', 'usualIdle', 'realmNeeds', 'realmMakers', 'realmSites', 'wanted', 'offered', 'orphaned'] as const) delete w[key];
  linkRealm(w);
  refreshEconomy(w, false);
  linkRealm(w);
  // 5. New companies for what players do not make themselves. A building makes what it really made lately, not what it could.
  const made: Parameters<typeof seedRivals>[1] = {};
  for (const c of runningOf(w)) for (const f of c.facilities) if (f.buildTicksLeft === 0 && !f.paused) made[f.recipe] = (made[f.recipe] ?? 0) + capacityOf(f, w.tick + 1) * Math.min(1, f.lastUtil);
  const brought = pool.contributed;
  // The names of the new companies begin at a place that follows from the generator, and everybody sees them. So it stands at the seed meanwhile, as in a new world: the real dice stay secret.
  const dice = w.rng;
  w.rng = seed ?? 1;
  seedRivals(w, made);
  w.rng = dice;
  linkRealm(w); // gives the new companies their listings
  out.come = computersOf(w).length; out.started = pool.contributed - brought;
  // Other employers have as many jobs as `planRebalance` would want, so that there is nothing to rebalance afterwards.
  if (open) { const aim = otherJobsAim(w, open), rows = w.otherJobs!, has = aim.map((_, k) => sum(rows.map((r) => r[k]))); for (const r of rows) for (const k of r.keys()) if (has[k]) r[k] = Math.round((r[k] * aim[k]) / has[k]); }
  w.realmSites = realmSitesOf(runningOf(w), w.cities!.length);
  recountLand(w);
  publishLand(w, { settle: true });
  // 6. The investors have at least the cash they open a world with, or the new companies would find no buyer for a bond.
  const least = Math.floor(F.poolEndowmentWeeks * sum(w.econ!.map((e) => e.spending.saved)));
  if (pool.cash < least) { out.poolTopUp = least - pool.cash; pool.contributed += out.poolTopUp; pool.cash = least; }
  pool.weekLeft = Math.floor(F.poolWeeklyShare * pool.cash);
  ensureCapital(w);
  linkRealm(w);
  return out;
}
