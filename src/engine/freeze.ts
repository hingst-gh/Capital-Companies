/**
 * Freezing the company of a player who stays away, and waking it when they rejoin. The server decides when; only it may call these.
 *
 * At the freeze every debt of the company is paid off, so that nobody waits for money of a player who is not there. The government buys what
 * the founder and the company hold of others, and sells it on (`governmentSells`). Then the company's cash pays the debts, except what it
 * needs to start again, after it the founder's own cash, and the government lends only the rest. All of it happens before the first frozen week begins. The steps run in another order, so that two who
 * freeze together and hold each other's paper come out the same: the government puts up the money first (`freezeCompany`), and the part
 * companies and founders pay comes off its loans when everybody's holdings are sold (`sellHoldingsOfFrozen`).
 *
 * A frozen company stands still. It makes, buys, sells and hires nothing, so it pays no wages, and nothing that running it would cost comes
 * due: no overhead, upkeep, wear, depreciation, property tax or rent. Building works, courses and the year an empty plot may stand idle wait
 * too. Only its freight lanes, ports and airfields work on, because others use them: they earn their fees and cost what they cost. The
 * company's cash pays first, down to what it was left with at the freeze, and the government lends what is missing. The tax of a year that
 * ends is paid in the same way. The loan carries no
 * interest until the player is back. The calendar goes on: months are closed with the same figures. Survey finds go on the public list
 * (`surveyStep`). Nothing it owns counts in what the realm's land, people and markets follow.
 */
import { K } from '../data/constants.ts';
import { F, revolverSpread } from '../data/finance.ts';
import { TRANSPORT } from '../data/transport.ts';
import { clearArrears, governmentTakesBond, governmentTakesShares, holdByGovernment, lendToAbsent, ownShare, taxLoanRate } from './absence.ts';
import type { AbsenceRecord, ReplacedDebt, SoldHolding } from './absence.ts';
import { bondsIssuedBy, companyOf, payHolders, portfolioOf, settleDues } from './bonds.ts';
import { weeklyWages } from './company.ts';
import { endNotches, keyOf } from './credit.ts';
import { recountLand } from './districts.ts';
import { chargeTerminalLand } from './land.ts';
import { post, pretaxIncome } from './ledger.ts';
import { heldBondValue, dropOffers } from './offers.ts';
import { accrueIncomeTax, closeMonth, closeTaxYear } from './periods.ts';
import { entryTax, takeEntryTax } from './progression.ts';
import { companyById, humansOf, nameOf, worldOf } from './realm.ts';
import type { World } from './realm.ts';
import { resettleResearch, returnResearch } from './research.ts';
import { execPayroll, wageBill } from './executives.ts';
import { terminalWages, terminalsOf } from './routes.ts';
import { fairValue, fillOrder, perShare, reprice } from './shares.ts';
import type { GameState } from './state.ts';
import { beginRest, endRest, workedFrom } from './statements.ts';
import { surveyStep } from './survey.ts';
import { chargeTerminals } from './terminals.ts';
import { lanesOf } from './carriers.ts';
import type { CarrierRun } from './carriers.ts';

type Result = string | null;

/** Why a company cannot be frozen, or null. */
export const freezeRefusal = (c: GameState): string | null => c.ai ? 'Only a player\'s company can be frozen' : c.frozen ? 'The company is frozen already' : null;

/** Starts the record of an absence. */
export function beginAbsence(c: GameState): AbsenceRecord {
  return (c.absence = { since: c.tick, finds: 0, paid: { lanes: 0, terminals: 0, tax: 0 }, spent: { lanes: 0, terminals: 0, tax: 0 }, replaced: [] });
}
/** Every debt the company has, at the rate it stands at. Interest on a bond that is not paid yet is a debt of its own, without a rate. */
export function debtsToReplace(c: GameState): ReplacedDebt[] {
  const l = c.ledger, out: ReplacedDebt[] = [], add = (kind: ReplacedDebt['kind'], amount: number, rate: number): void => { if (amount > 0) out.push({ kind, amount, rate }); };
  add('creditLine', -l.revolver, K.baseRate + revolverSpread(c.credit?.grade));
  add('overdraft', -l.overdraft, K.baseRate + K.overdraftSpread);
  add('takeoverLoan', -l.acquisitionLoan, c.takeoverLoan?.rate ?? 0);
  add('taxLoan', -l.taxLoan, c.taxLoan.rate);
  add('taxBill', -l.taxesDuePriorYear, taxLoanRate());
  for (const b of c.capital ? bondsIssuedBy(c.capital, keyOf(c)) : []) add('bond', b.face, b.couponBp / 10_000);
  add('bondInterest', -l.bondInterest, 0);
  return out;
}
/** Pays off every debt with one government loan. Lenders get all they are owed, with the interest up to today and nothing for the early end. */
function replaceDebts(c: GameState, record: AbsenceRecord): void {
  const l = c.ledger, book = c.capital, tick = c.tick + 1;
  record.replaced = debtsToReplace(c);
  if (l.absenceLoan) record.before = { amount: -l.absenceLoan, rate: c.absenceLoan!.rate };
  const owed = record.replaced.reduce((a, d) => a + d.amount, 0);
  if (owed > 0) {
    // The rate at which one loan costs in a year what all of them together did.
    lendToAbsent(c, 'debts', owed, tick, record.replaced.reduce((a, d) => a + d.amount * d.rate, 0) / owed);
    for (const a of ['revolver', 'overdraft', 'acquisitionLoan'] as const) if (l[a]) post(l, { [a]: -l[a], cash: l[a] }, c.cf, 'financing');
    if (l.taxLoan) { if (c.gov) c.gov.taxesReceived -= l.taxLoan; post(l, { taxLoan: -l.taxLoan, cash: l.taxLoan }, c.cf, 'financing'); }
    payTaxBill(c);
    for (const b of book ? bondsIssuedBy(book, keyOf(c)) : []) {
      if (b.accrued) post(l, { bondInterest: b.accrued, cash: -b.accrued }, c.cf, 'operating');
      post(l, { bonds: b.face, cash: -b.face }, c.cf, 'financing');
      payHolders(book!, b, b.accrued, b.face, 'repaid', c.tick);
    }
    settleDues(c);
    delete c.takeoverLoan;
    c.taxLoan = { ticksLeft: 0, rate: 0 };
  }
  clearArrears(c);
  endNotches(c, c.tick);
  c.tax.graceTicksLeft = 0;
}
/** The tax of a year that ended is paid from what the company has beyond the cash it was left with. The rest comes back from the government as a part of the loan. */
function lendTax(c: GameState, tick: number): void {
  const due = -c.ledger.taxesDuePriorYear, own = Math.min(due, Math.max(0, c.ledger.cash - (c.absence?.company?.kept ?? 0)));
  lendToAbsent(c, 'tax', due - own, tick);
  if (c.absence) c.absence.spent.tax += own;
  payTaxBill(c);
  c.tax.graceTicksLeft = 0;
}
function payTaxBill(c: GameState): void {
  const due = -c.ledger.taxesDuePriorYear;
  if (due <= 0) return;
  post(c.ledger, { taxesDuePriorYear: due, cash: -due }, c.cf, 'operating');
  if (c.gov) c.gov.taxesReceived += due;
}

/** Freezes a company from the coming week on. */
export function freezeCompany(w: World, companyId: string): Result {
  const c = companyById(w, companyId);
  if (!c) return 'No such company';
  const refused = freezeRefusal(c);
  if (refused) return refused;
  // Nobody has bought a bond that is still on offer, and nobody may now: it would be a debt.
  const offers = (w as GameState).capital;
  if (offers?.offers?.length) offers.offers = offers.offers.filter((o) => o.issuer !== keyOf(c));
  replaceDebts(c, beginAbsence(c));
  beginRest(c);
  c.frozen = true;
  resettleResearch(w); // its research stays, and no longer sets the bar
  recountLand(c);
  return null;
}
/** Lets a frozen company go on from the coming week, where it stopped. Interest on the government's loan starts again with that week, and the payments after the weeks of grace. */
export function wakeCompany(w: World, companyId: string): Result {
  const c = companyById(w, companyId);
  if (!c) return 'No such company';
  if (!c.frozen) return 'The company is not frozen';
  delete c.frozen;
  returnResearch(c);
  endRest(c);
  if (c.absence) c.absence.back = c.tick;
  if (c.absenceLoan) Object.assign(c.absenceLoan, { graceLeft: K.absenceGraceTicks });
  recountLand(c);
  return null;
}

// --- what the founder and the company hold ------------------------------------------------------
/** The pressure a sale leaves on a price. The price a large sale gets goes on falling past the limit for one order; what stays of it does not. */
const settled = (after: number): number => Math.max(-F.pressureMax, after);
/**
 * Sells the founder's shares and bonds, and the bonds the company holds, to the government. Each goes at what the same sale to the
 * investors would bring at this moment, with its own effect on the price; only the limits on one order and on the investors' cash do not
 * apply. The founder's stake in their own company stays theirs.
 */
export function sellHoldings(s: GameState, c: GameState): void {
  const record = c.absence, book = s.capital;
  if (!record || record.sold) return;
  const sold = (record.sold = { personal: [] as SoldHolding[], company: [] as SoldHolding[] });
  if (!book) return;
  const p = portfolioOf(c);
  // In the order of the market's own lists, which is the same for everybody.
  for (const x of book.listings) {
    const mine = p.shares[x.key];
    if (!mine) continue;
    const issuer = companyOf(s, x.key)!, { cash, after } = fillOrder(x, fairValue(issuer), mine.n, 'sell');
    c.personal.cash += cash;
    p.sold += cash; p.gains += cash - mine.cost;
    delete p.shares[x.key];
    x.held.personal -= mine.n; holdByGovernment(x.held, mine.n); x.pressure = settled(after);
    governmentTakesShares(s, x.key, mine.n, cash);
    reprice(issuer, x);
    sold.personal.push({ kind: 'share', companyId: x.key, name: nameOf(issuer), units: mine.n, price: Math.round(perShare(cash, mine.n)), proceeds: cash });
  }
  for (const b of book.bonds) {
    const mine = p.bonds[b.id];
    if (!mine) continue;
    const { cash, after } = heldBondValue(s, b, mine.face);
    c.personal.cash += cash;
    p.sold += cash; p.gains += cash - mine.cost;
    delete p.bonds[b.id];
    b.held.personal -= mine.face; holdByGovernment(b.held, mine.face); b.pressure = settled(after);
    governmentTakesBond(s, b.id, mine.face, cash);
    sold.personal.push(bondSold(s, b, mine.face, cash));
  }
  if (!K.freezeSellsCompanyHoldings) return;
  dropOffers(book, c); // its standing order goes too
  for (const b of book.bonds) {
    const mine = c.bondsOwned?.[b.id];
    if (!mine) continue;
    const { cash, after } = heldBondValue(s, b, mine.face), gain = cash - mine.cost;
    post(c.ledger, { cash, bondsHeld: -mine.cost, bondIncome: -gain }, c.cf, 'investing');
    c.tax.ytdPretax += gain;
    delete c.bondsOwned![b.id]; delete b.held.companies![keyOf(c)];
    if (!Object.keys(b.held.companies!).length) delete b.held.companies;
    holdByGovernment(b.held, mine.face); b.pressure = settled(after);
    governmentTakesBond(s, b.id, mine.face, cash);
    sold.company.push(bondSold(s, b, mine.face, cash));
  }
  if (c.bondsOwned && !Object.keys(c.bondsOwned).length) delete c.bondsOwned;
}
const bondSold = (s: GameState, b: { issuer: string }, face: number, cash: number): SoldHolding =>
  ({ kind: 'bond', companyId: b.issuer, name: nameOf(companyOf(s, b.issuer)!), units: face, price: Math.round((cash / face) * 10_000), proceeds: cash });
/** What a founder's cash can pay of `debts`: the part that reaches the company, and the entry tax on it, which comes out of the same cash. */
export function foundersPart(c: GameState, debts: number): { toDebts: number; entryTax: number } {
  const most = Math.max(0, c.personal.cash - K.freezeKeepsPersonal), tax = (n: number): number => (K.freezeInjectionPaysEntryTax ? entryTax(c, n) : 0);
  // The least that leaves enough for all of them after the tax, or everything there is.
  let low = 0, high = most;
  while (low < high) { const n = Math.floor((low + high) / 2); if (n - tax(n) >= debts) high = n; else low = n + 1; }
  const entry = tax(low);
  return { toDebts: low - entry, entryTax: entry };
}
/**
 * What a week of running the company costs in cash, as it was set when its player left: wages, goods used, upkeep, overhead, freight, rent
 * and property tax, but no interest. It ran on with those settings until now, so this is what its last weeks cost, back to the last month
 * close at least four weeks ago. If its people had too little to do in them, it is at least the payroll they come back to.
 */
export function weeklyRunningCosts(c: GameState): number {
  const from = workedFrom(c, K.ticksPerMonth), weeks = Math.max(1, c.tick - from.tick);
  // Goods count as they are used and sold. What is bought comes in lumps: a store with a wide stock target buys nothing for weeks, and then weeks of it.
  const spent = (['cogs', 'wages', 'maintenance', 'sga', 'freight', 'rent', 'propertyTax', 'execPay'] as const).reduce((a, x) => a + c.ledger[x] - (from.ledger[x] ?? 0), 0);
  const wages = wageBill(c), payroll = wages + execPayroll(c, wages);
  return Math.max(0, payroll, Math.ceil(spent / weeks));
}
/**
 * The company's own cash pays the debts, those with the highest rate first, down to some weeks of running costs. Then the founder's cash
 * pays. That is a gift to the company: no new shares, and nothing owed back.
 */
function payFromOwnCash(c: GameState): void {
  const a = c.absence!, debts = [...a.replaced, ...(a.before ? [a.before] : [])].sort((x, y) => y.rate - x.rate), owed = debts.reduce((n, d) => n + d.amount, 0);
  const cash = Math.max(0, c.ledger.cash), keeps = Math.min(cash, K.freezeKeepsCompanyWeeks * weeklyRunningCosts(c)), own = Math.min(owed, cash - keeps);
  a.company = { toDebts: own, kept: keeps };
  const { toDebts, entryTax: tax } = foundersPart(c, owed - own), all = toDebts + tax, paid = own + toDebts;
  if (all) {
    // Untaxed, it does not count towards what the founder has put in over the company's life either, so it makes no later deposit dearer.
    if (K.freezeInjectionPaysEntryTax) takeEntryTax(c, all);
    c.personal.cash -= all; c.personal.invested += toDebts;
    a.personal = { toDebts, entryTax: tax };
    if (toDebts) post(c.ledger, { cash: toDebts, paidIn: -toDebts }, c.cf, 'financing');
  }
  if (!paid) return;
  let left = paid, old = 0, year = 0;
  for (const d of debts) { const part = Math.min(left, d.amount); left -= part; year += (d.amount - part) * d.rate; if (d === a.before) old = part; }
  ownShare(c, paid, old, owed > paid ? year / (owed - paid) : 0);
}
/** Before the week begins: sells what newly frozen companies and their founders hold, in the order of the realm, and then lets the companies and the founders pay. By now every debt among them is paid. */
export function sellHoldingsOfFrozen(s: GameState): void {
  const fresh = humansOf(s).filter((c) => c.frozen && c.absence && !c.absence.sold);
  for (const c of fresh) sellHoldings(s, c);
  for (const c of fresh) payFromOwnCash(c);
}

// --- a week of standing still ----------------------------------------------------------------------
/** A frozen company's week: what it was paid for the freight its lanes and terminals moved, and its cash and the profit in its books before it. */
export interface StillRun extends CarrierRun { pretaxBefore: number; cashBefore: number }
/** Starts the week of a frozen company, with what others bought of it since the last one. */
export function standStill(c: GameState): StillRun {
  const e = c.early;
  c.flows = e?.flows ?? {};
  delete c.early; delete c.haulPlan; delete c.hauled;
  return { c, pool: new Map(), revenue: e?.revenue ?? 0, pretaxBefore: pretaxIncome(c.ledger) - (e?.pretax ?? 0), cashBefore: c.ledger.cash };
}
/** Books what a week of its lanes and terminals cost beyond their fees: what the company's cash paid, and what the government lends as it was `short`. Both are told apart by what each of the two cost in that week. */
function payServices(c: GameState, own: number, short: number, tick: number): void {
  const lanes = lanesOf(c).reduce((a, x) => a + Math.round((c.laneFees?.[x.id] ?? 0) * (TRANSPORT.lanes[x.mode].runningShare + K.sgaRevenueShare)), 0);
  const terminals = terminalsOf(c).reduce((a, t) => a + (t.last ? t.last.upkeep + t.last.wages + t.last.rent + Math.round(t.last.fee * K.sgaRevenueShare) : 0), 0);
  const forLanes = (n: number): number => (lanes ? Math.floor((n * lanes) / (lanes + terminals)) : 0), part = forLanes(short);
  if (c.absence) { c.absence.spent.lanes += forLanes(own); c.absence.spent.terminals += own - forLanes(own); }
  lendToAbsent(c, 'lanes', part, tick);
  lendToAbsent(c, 'terminals', short - part, tick);
}
/** The rest of a frozen company's week, after the freight is settled, in place of everything the tick does with the others. */
export function frozenWeek(run: StillRun, tick: number): void {
  const c = run.c, l = c.ledger;
  c.exceptions = [{ level: 'info', role: 'COO', text: 'The company is frozen', note: 'You were away for a long time, so it stands still. Rejoin the world, and it goes on with the next week.' }];
  const w = worldOf(c), listed = w.nextListedId ?? 1;
  surveyStep(c);
  if (c.absence) c.absence.finds += (w.nextListedId ?? 1) - listed;
  for (const p of c.plots ?? []) p.since++;
  for (const x of c.usedMachines ?? []) x.since++; // they are off the market meanwhile
  // What keeps its lanes, ports and airfields working for the others. Running costs of a lane and upkeep of a terminal went off with the fees.
  let wages = 0;
  for (const t of terminalsOf(c)) { const w = terminalWages(t); wages += w; if (t.last) t.last.wages = w; }
  if (wages) post(l, { wages, cash: -wages }, c.cf, 'operating');
  const sga = Math.round(run.revenue * K.sgaRevenueShare);
  if (sga) post(l, { sga, cash: -sga }, c.cf, 'operating');
  chargeTerminals(c);
  chargeTerminalLand(c);
  // What it was left with to start again stays there.
  const short = Math.max(0, (c.absence?.company?.kept ?? 0) - l.cash);
  payServices(c, Math.max(0, run.cashBefore - l.cash - short), short, tick);
  accrueIncomeTax(c, run.pretaxBefore);
  c.tick = tick;
  closeTaxYear(c, tick);
  if (tick % K.ticksPerYear === 0) lendTax(c, tick);
  for (const [id, f] of Object.entries(c.flows) as [keyof typeof c.flows, NonNullable<(typeof c.flows)[keyof typeof c.flows]>][]) {
    if (!f.sold && !f.revenue) continue;
    const x = ((c.monthSales ??= {})[id] ??= { units: 0, revenue: 0 });
    x.units += f.sold; x.revenue += f.revenue;
  }
  closeMonth(c, tick);
}
/** At the end of a week of a company that runs: the record of an absence goes once the first week back is over. */
export function closeAbsence(c: GameState, tick: number): void {
  if (c.absence?.back !== undefined && tick > c.absence.back + 1) delete c.absence;
}
