/**
 * Takes every player out of a world and leaves the economy as it is. Each company ends as it does when one player wipes their account
 * (`startAgain`): it is wound up, everybody it owes is paid in order, and the founder's own money leaves the game. Only their shares and bonds
 * go another way (`handOver`). This works on a world in
 * memory and knows nothing of the database.
 */
import { K } from '../../data/constants.ts';
import { SHARE } from '../../data/finance.ts';
import { portfolioView } from '../../engine/brokerage.ts';
import { lanesOf } from '../../engine/carriers.ts';
import { complexity, countOf } from '../../engine/company.ts';
import { keyOf } from '../../engine/credit.ts';
import { holdingsOf, recountLand } from '../../engine/districts.ts';
import { startAgain } from '../../engine/progression.ts';
import { companyById, humansOf, removeCompany } from '../../engine/realm.ts';
import { terminalsOf } from '../../engine/routes.ts';
import type { GameState } from '../../engine/state.ts';
import { linkRealm } from '../../engine/tick.ts';
import { nameStarter } from '../starter.ts';

const sum = <T>(xs: T[], of: (x: T) => number): number => xs.reduce((a, x) => a + of(x), 0);

/** What players have in a world and share with others. Money in cents. */
export interface PlayersHold {
  companies: number; frozen: number; listed: number;
  personalCash: number; companyCash: number; stock: number; debts: number;
  buildings: number; buildingsBook: number; land: number; landUnits: number; plots: number;
  /** Buildings on a deposit, and how many of them have less than a tenth of it left. */
  mines: number; minesNearlyEmpty: number;
  /** Finds on empty plots, and plots of surveys that are under way or wait for a review. */
  finds: number; surveys: number;
  lanes: number; terminals: number;
  /** Shares of players' companies in the hands of others, at their last price. */
  sharesHeld: { investors: number; government: number; otherPlayers: number; outside: number };
  /** Bonds of players' companies, face value, by holder. */
  bondsHeld: { investors: number; government: number; founders: number; companies: number };
  /** What founders hold of computer-run companies, at what it would fetch. */
  sharesOfComputers: number; bondsOfComputers: number;
  /** What the companies themselves hold of computer-run companies' bonds, face value. */
  companyBondsOfComputers: number;
  /** What the government lent while players were away and is still owed. */
  absenceLoans: number;
  /** What the government holds of computer-run companies for founders who went away: shares at their last price, bonds at face value. */
  govOfComputers: { shares: number; bonds: number };
  /** People who live in the realm because of these companies. */
  people: number;
}
export function playersHold(w: GameState): PlayersHold {
  const all = humansOf(w), book = w.capital, ids = new Set(all.map(keyOf)), theirs = (key: string): boolean => ids.has(key);
  const facilities = all.flatMap((c) => c.facilities), mines = facilities.filter((f) => f.reserve !== undefined), land = all.flatMap(holdingsOf);
  const listings = (book?.listings ?? []).filter((x) => theirs(x.key) && x.public), bonds = (book?.bonds ?? []).filter((b) => theirs(b.issuer));
  const atMid = (of: (x: (typeof listings)[number]) => number, from = listings): number => sum(from, (x) => Math.floor((of(x) / SHARE) * x.mid));
  const views = all.map(portfolioView);
  return {
    companies: all.length, frozen: all.filter((c) => c.frozen).length, listed: listings.length,
    personalCash: sum(all, (c) => c.personal.cash), companyCash: sum(all, (c) => c.ledger.cash), stock: sum(all, (c) => c.ledger.inventory),
    debts: 0 - sum(all, ({ ledger: l }) => l.revolver + l.overdraft + l.acquisitionLoan + l.taxLoan + l.taxesDuePriorYear + l.taxesPayable + l.bonds + l.bondInterest + l.absenceLoan),
    buildings: sum(facilities, countOf), buildingsBook: sum(facilities, (f) => f.book - f.accumDep), land: sum(land, (h) => h.land.cost),
    landUnits: Math.round(sum(land, (h) => h.land.owned + h.land.rented)), plots: sum(all, (c) => c.plots?.length ?? 0),
    mines: mines.length, minesNearlyEmpty: mines.filter((f) => f.reserve! < 0.1 * (f.reserve0 ?? 0)).length,
    finds: sum(all, (c) => (c.plots ?? []).filter((p) => p.find).length), surveys: sum(all, (c) => c.surveys?.length ?? 0),
    lanes: sum(all, (c) => lanesOf(c).length), terminals: sum(all, (c) => terminalsOf(c).length),
    sharesHeld: { investors: atMid((x) => x.held.pool), government: atMid((x) => x.held.gov ?? 0), otherPlayers: atMid((x) => x.held.personal), outside: atMid((x) => x.held.others ?? 0) },
    bondsHeld: { investors: sum(bonds, (b) => b.held.pool), government: sum(bonds, (b) => b.held.gov ?? 0), founders: sum(bonds, (b) => b.held.personal), companies: sum(bonds, (b) => sum(Object.values(b.held.companies ?? {}), (n) => n)) },
    sharesOfComputers: sum(views, (v) => sum(v.shares.filter((x) => !theirs(x.key)), (x) => x.worth)), bondsOfComputers: sum(views, (v) => sum(v.bonds.filter((x) => !theirs(x.issuer)), (x) => x.worth)),
    companyBondsOfComputers: sum(all, (c) => sum(Object.entries(c.bondsOwned ?? {}), ([id, h]) => (theirs(book!.bonds.find((b) => b.id === Number(id))!.issuer) ? 0 : h.face))),
    absenceLoans: 0 - sum(all, (c) => c.ledger.absenceLoan),
    govOfComputers: { shares: atMid((x) => x.held.gov ?? 0, (book?.listings ?? []).filter((x) => !theirs(x.key))), bonds: sum((book?.bonds ?? []).filter((b) => !theirs(b.issuer)), (b) => b.held.gov ?? 0) },
    people: Math.round(K.popPerCu * sum(all, (c) => { const x = complexity(c); return c.frozen ? 0 : x.cap * Math.min(1, x.ratio); })),
  };
}

/**
 * Gives all a founder holds of other companies to the investors for nothing. A wipe of one account sells it to them. For every player at once
 * that would take most of the cash the investors have, and it would leave the game with the founders: computer-run companies would find
 * no buyer for a bond for months.
 */
function handOver(w: GameState, c: GameState): void {
  const p = c.personal.portfolio, book = w.capital;
  if (!p || !book) return;
  for (const [key, mine] of Object.entries(p.shares)) { const { held } = book.listings.find((x) => x.key === key)!; held.pool += mine.n; held.personal -= mine.n; p.gains -= mine.cost; }
  for (const [id, mine] of Object.entries(p.bonds)) { const { held } = book.bonds.find((b) => b.id === Number(id))!; held.pool += mine.face; held.personal -= mine.face; p.gains -= mine.cost; }
  p.shares = {}; p.bonds = {};
}

/** What taking the players out moved. Money in cents. */
export interface PlayersGone {
  /** Companies and founders that are gone, by their old ids. */
  companies: string[]; founders: string[];
  /** The empty company that stays as the world's first, as in a new world. Nobody plays it. */
  seat: string;
  /** Founders' own money that left the game. */
  personalMoney: number;
  /** What the investors' cash went up by with their part of the companies, and what they booked as income from it: less than nothing when it was less than they had paid. */
  poolCash: number; poolIncome: number;
  /** Paid by cities for land, and by companies in tax. */
  landBuybacks: number; taxes: number;
  /** Of the absence loans: paid back, and lost. */
  absenceRepaid: number; absenceLost: number;
  /** What the government got for its shares and bonds of the companies that are gone. */
  govPaid: number;
}
/** Changes the world. The order is the realm's own, so the same world gives the same result. */
export function removePlayers(w: GameState): PlayersGone {
  const all = humansOf(w), companies = all.map(keyOf), founders = all.map((c) => c.founder!.id), gov = w.gov!;
  const read = () => ({ cash: w.capital?.pool.cash ?? 0, income: w.capital?.pool.income ?? 0, land: gov.landBuybacks ?? 0, taxes: gov.taxesReceived, repaid: gov.absence?.repaid ?? 0, lost: gov.absence?.writtenOff ?? 0, sold: gov.absence?.sold ?? 0 });
  const before = read();
  let personalMoney = 0;
  // First, so that the investors get what the companies pay out on it.
  for (const c of all) handOver(w, c);
  for (const c of all) if (c.account) delete c.account.grants; // each leaves as with a full reserve, which the sums below count on; what was drawn is with the accounts (`carryReserves`)
  for (const c of all) personalMoney += startAgain(c);
  // Everybody's affairs are settled, and each has the empty company that a wipe starts. Those go; the world's first has to stay.
  for (const c of all.slice(1)) {
    const key = keyOf(c);
    if (w.capital) w.capital.listings = w.capital.listings.filter((x) => x.key !== key);
    removeCompany(w, c);
    delete w.gone![key]; // nobody ever saw it
    gov.wipeStarts! -= K.startingPersonalCash; // nor did anybody get this money
  }
  nameStarter(w);
  // What was bought and sold since the last week is of companies that are gone.
  delete w.early; delete w.researchLots;
  w.account = { wipes: 0 };
  recountLand(w);
  linkRealm(w);
  const now = read();
  if (companies.some((id) => companyById(w, id))) throw new Error('A company is still there');
  return {
    companies, founders, seat: w.id, personalMoney, poolCash: now.cash - before.cash, poolIncome: now.income - before.income,
    landBuybacks: now.land - before.land, taxes: now.taxes - before.taxes, absenceRepaid: now.repaid - before.repaid, absenceLost: now.lost - before.lost, govPaid: now.sold - before.sold,
  };
}

/** The finds on the public list: they belong to nobody and stay. */
export const listedFinds = (w: GameState): number => w.listed?.length ?? 0;
