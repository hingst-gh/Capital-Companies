/**
 * The end of a computer-run company (docs/plans/capital-markets.md, section 8). What it owns is sold at a distressed
 * price, everyone is paid in the order of `F.waterfall`, holders lose what is missing, and a successor that the investors
 * fund anew takes over the buildings and stock, so the realm keeps the capacity. A failed player company is reset by
 * force instead (`windUpPlayer` in progression.ts).
 *
 * This module must not import `tick.ts` or `carriers.ts`: `state.ts` loads it through `capital.ts`.
 */
import { F } from '../data/finance.ts';
import { governmentSold, settleLoan } from './absence.ts';
import { settleBonds, shareOf, waterfallOf } from './bonds.ts';
import { keyOf, newCreditFile, weeklyCosts } from './credit.ts';
import { ASSET_ACCOUNTS, LIABILITY_ACCOUNTS, newLedger, post } from './ledger.ts';
import { clearHeldBonds, dropOffers } from './offers.ts';
import { callOwners } from './owners.ts';
import { humansOf, nameOf, renewId, worldOf } from './realm.ts';
import { releaseResearch } from './research.ts';
import { endHoldings, listingOf, newListing, splitPayment } from './shares.ts';
import type { GameState } from './state.ts';

const NUMERALS = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
/** "Arden Tech" is followed by "Arden Tech II", then "III"; past ten a plain number. */
export function successorName(name: string): string {
  const m = / (\S+)$/.exec(name), n = m ? (NUMERALS.indexOf(m[1]) > 1 ? NUMERALS.indexOf(m[1]) : /^\d+$/.test(m[1]) ? Number(m[1]) : 0) : 0;
  return n ? `${name.slice(0, m!.index)} ${NUMERALS[n + 1] ?? n + 1}` : `${name} II`;
}

/** Winds up a computer-run company and puts its successor in the same place. */
export function windUpRival(s: GameState, c: GameState, tick: number): void {
  const book = s.capital!, l = c.ledger, old = keyOf(c), name = nameOf(c), x = listingOf(s, old)!;
  const w = waterfallOf(c), costs = Math.ceil(weeklyCosts(c));
  // 1. The buildings, lanes and terminals go at a distressed price, the stock at cost.
  if (l.ppe || l.accumDep) post(l, { cash: w.buildings, accumDep: -l.accumDep, disposal: l.ppe + l.accumDep - w.buildings, ppe: -l.ppe }, c.cf, 'investing');
  if (l.inventory) post(l, { cash: l.inventory, inventory: -l.inventory }, c.cf, 'operating');
  clearHeldBonds(c); dropOffers(book, c);
  if (l.goodwill) post(l, { disposal: l.goodwill, goodwill: -l.goodwill }); // nobody buys goodwill
  // 2. Secured lenders, then tax. What cannot be paid is written off.
  for (const group of F.waterfall.slice(0, 2)) for (const a of group) {
    const owed = -l[a], paid = w.paid[a] ?? 0;
    if (owed <= 0) continue;
    if (paid) post(l, { [a]: paid, cash: -paid }, c.cf, a === 'taxesDuePriorYear' || a === 'taxesPayable' ? 'operating' : 'financing');
    if (owed > paid) post(l, { [a]: owed - paid, disposal: paid - owed });
    if (a === 'absenceLoan') settleLoan(c, paid, owed - paid);
    else if (s.gov && a !== 'revolver' && a !== 'overdraft' && a !== 'acquisitionLoan') s.gov.taxesReceived += paid;
  }
  // 3. Bondholders. 4. Shareholders.
  settleBonds(c);
  const left = l.cash, { pool: toPool, personal: toFounders, others, founder, gov } = splitPayment(x, left);
  if (left) post(l, { dividends: left, cash: -left }, c.cf, 'financing');
  book.pool.cash += toPool;
  book.pool.income += toPool - x.poolCost;
  if (others) book.others = (book.others ?? 0) + others;
  c.personal.cash += founder;
  if (x.held.gov) governmentSold(c, x.key, x.held.gov, gov);
  endHoldings(c, toFounders);
  for (const a of [...ASSET_ACCOUNTS, ...LIABILITY_ACCOUNTS]) if (l[a] !== 0) throw new Error(`${name} was wound up with ${l[a]} left in ${a}`);

  releaseResearch(c);
  // The successor: funded by a capital call on the investors, it buys what the old company sold.
  renewId(s, c);
  c.name = successorName(name);
  c.ai = { ...c.ai!, rescues: 0 };
  const n = (c.ledger = newLedger()), stock = w.stock, funds = w.buildings + stock + F.successorWeeks * costs;
  c.cf = { operating: 0, investing: 0, financing: 0 };
  post(n, { cash: funds, paidIn: -funds }, c.cf, 'financing');
  if (w.buildings) post(n, { ppe: w.buildings, cash: -w.buildings }, c.cf, 'investing');
  if (stock) post(n, { inventory: stock, cash: -stock }, c.cf, 'operating');
  const hauls = [...(s.haul?.lanes ?? []).filter((y) => y.owner === old), ...(s.haul?.terminals ?? []).filter((y) => y.owner === old)], things = [...c.facilities, ...hauls];
  const worth = things.map((f) => f.book - f.accumDep), total = worth.reduce((a, b) => a + b, 0);
  const books = worth.map((v) => shareOf(w.buildings, v, total));
  if (books.length) books[0] += w.buildings - books.reduce((a, b) => a + b, 0);
  things.forEach((f, i) => {
    const scale = f.book > 0 ? books[i] / f.book : 0;
    if ('recipe' in f) for (const k of ['depositCost', 'depletionDue'] as const) if (f[k] !== undefined) f[k] = Math.floor(f[k]! * scale);
    f.book = books[i]; f.accumDep = 0;
  });
  for (const y of hauls) y.owner = keyOf(c);
  c.tax = { ytdPretax: 0, ytdAccrued: 0, graceTicksLeft: 0 };
  c.taxLoan = { ticksLeft: 0, rate: 0 };
  delete c.takeoverLoan; delete c.goodwillWeekly; delete c.merged;
  c.credit = newCreditFile(tick);
  c.history = [{ tick, ledger: { ...n }, cf: { ...c.cf } }]; c.monthSales = {};
  book.pool.contributed += funds;
  callOwners(s, funds, c);
  book.listings[book.listings.indexOf(x)] = newListing(c, funds);
  for (const h of humansOf(worldOf(s))) h.exceptions.push({ level: 'info', role: 'CFO', text: `${name} failed`, note: `Its lenders and shareholders shared what was left. ${nameOf(c)} took over its buildings and stock.` });
}
