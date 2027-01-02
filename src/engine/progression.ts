/**
 * Learning and the company reset.
 *
 * Learning (monthly): a founder's spans and industry expertise grow with how hard the company runs against its
 * Complexity cap. Coasting earns a trickle, running at the cap earns the full rate, and each span grows in
 * proportion to the kind of load the company actually carries. Within one company a span learns slower the more
 * it has already grown there, so a founder who sits at the cap gains little and a reset opens growth up again.
 *
 * Reset (any time): the company is wound up at audited floor values, debts are paid in order, and what is left goes
 * to the founder after the exit tax. Skills and expertise are kept. A bonus to learning speed is paid only if the
 * company reached its cap during the run; it is sized by the run's skill growth relative to where the run started,
 * lifted a little by cash given up, and spread over the spans with diminishing returns.
 * capital-markets: bondholders are paid after other lenders and tax, then outside shareholders take their part. A company
 * that fails is reset by force: buildings at a distressed price, no bonus, and a grant if the founder is left with too little.
 */
import { companyOf, heldBondsBid, settleBonds } from './bonds.ts'; // capital-markets:
import { clearHeldBonds, dropOffers } from './offers.ts'; // capital-markets:
import { portfolioWorth, realizedOf, releasePortfolio } from './brokerage.ts'; // capital-markets:
import { closeListing, fairValue, isPublic, keepsControl, listingOf, splitPayment } from './shares.ts'; // capital-markets:
import { onPlayerSold, takeOver, takeoverRefusal } from './takeover.ts'; // capital-markets:
import type { TakeoverRecord } from './takeover.ts'; // capital-markets:
import { F } from '../data/finance.ts'; // capital-markets:
import { settleLoan } from './absence.ts';
import { K } from '../data/constants.ts';
import { RECIPES } from '../data/recipes.ts';
import type { IndustryDomain } from '../data/recipes.ts';
import { keyOf } from './credit.ts';
import { noteDeal } from './deals.ts';
import { newLedger, post } from './ledger.ts';
import { freeName, nameOfId, renewId, worldOf } from './realm.ts';
import { DEFAULT_COMPANY_NAME, startFounder } from './state.ts';
import type { GameState } from './state.ts';
import { ensureCapital } from './capital.ts';
import { lanesOf } from './carriers.ts';
import { recountLand } from './districts.ts';
import { clearExecutives, severanceOwed } from './executives.ts';
import { auctionResearch, researchWorth } from './researchSale.ts';
import { clearance, complexity, countOf, headcount, stockClearance } from './company.ts';
import { terminalStaff, terminalsOf } from './routes.ts';
import { exitTax, restartAllowance, takeEntryTax } from './founderTax.ts';
import { drawGrant, grantOffer, repayGrant } from './grants.ts';
import type { GrantReserveView } from './grants.ts';
import { bookIncomeTax, unbookedTax } from './periods.ts';
import { SPANS, baseCap, founderOf, newRun, tuitionPaid } from './skills.ts';
import type { Spans } from './skills.ts';
import { badFields, badNumber, badSwitch } from './validate.ts';

export { entryFree, entryTax, exitKeep, exitTax, restartAllowance, takeEntryTax } from './founderTax.ts';

/** Share of the full learning rate earned at a load against the cap. */
export function strainAt(ratio: number): number {
  if (ratio >= K.strainChaosFrom) return K.strainChaos;
  if (ratio >= K.strainFullAt) return 1;
  return K.strainFloor + (1 - K.strainFloor) * Math.pow(Math.max(0, ratio) / K.strainFullAt, K.strainPower);
}
/** How much slower a level learns than the starting level. */
export function resistanceAt(level: number): number {
  return Math.pow(K.skillStart / Math.max(K.skillStart, level), K.skillResistPower);
}
/** How much slower a span learns once it has grown this share within one run. */
export function fatigueAt(runGrowth: number): number {
  return Math.pow(1 + Math.max(0, runGrowth) / K.runFatigueHalf, -K.runFatiguePower);
}

/** Called at the end of each week for the player's company; applies the month's learning at month end. */
export function learningStep(s: GameState, tick: number): void {
  const fo = founderOf(s);
  const run = fo.run;
  const c = complexity(s);
  if (c.total > 0) {
    // Executives carry load for the company, and the founder learns from the load against their own cap.
    const phi = strainAt(c.ownRatio);
    run.weeks++;
    run.loadSum += c.ownRatio;
    if (c.ownRatio >= K.resetGateRatio) run.weeksAtCap++;
    for (const k of SPANS) run.strain[k] += phi * (c.parts[k] / c.total);
    // Expertise grows in the industries the company works in, by their share of its buildings and people.
    const by: Partial<Record<IndustryDomain, number>> = {};
    let all = 0;
    for (const f of s.facilities) {
      const w = K.cuPerSite * (1 + K.cuPerSiteLevel * (f.level - 1)) * countOf(f) + K.cuPerFte * headcount(f);
      const d = RECIPES[f.recipe].domain;
      by[d] = (by[d] ?? 0) + w; all += w;
    }
    for (const t of terminalsOf(s)) {
      const w = K.cuPerSite * (1 + K.cuPerSiteLevel * (Math.max(1, t.level) - 1)) + K.cuPerFte * terminalStaff(t);
      const d = RECIPES.M28.domain;
      by[d] = (by[d] ?? 0) + w; all += w;
    }
    for (const d of Object.keys(by) as IndustryDomain[]) run.strainBy[d] = (run.strainBy[d] ?? 0) + (K.expertiseStrainFloor + (1 - K.expertiseStrainFloor) * phi) * (by[d]! / all);
  }
  if (tick % K.ticksPerMonth !== 0) return;
  const weeks = K.ticksPerMonth;
  let speed = 0;
  for (const k of SPANS) {
    fo.skills[k] += K.skillBaseMonthly * fo.speed[k] * (run.strain[k] / weeks) * resistanceAt(fo.skills[k]) * fatigueAt(fo.skills[k] / (run.restSkills ?? run.startSkills)[k] - 1);
    speed += fo.speed[k] / SPANS.length;
  }
  for (const d of Object.keys(run.strainBy) as IndustryDomain[]) {
    const e = fo.expertise[d] ?? 0;
    fo.expertise[d] = e + K.expertiseBaseMonthly * speed * (run.strainBy[d]! / weeks) * (K.expertiseEase / (K.expertiseEase + e));
  }
  run.lastLoad = run.weeks > 0 ? run.loadSum / run.weeks : 0;
  run.lastStrain = (run.strain.workforce + run.strain.footprint + run.strain.vertical) / weeks;
  run.weeks = 0; run.loadSum = 0; run.strain = { workforce: 0, footprint: 0, vertical: 0 }; run.strainBy = {};
}

/** How much of a span's slowdown a reset clears, for its growth since it last rested. */
export function restAt(growth: number): number {
  const g = Math.max(0, growth);
  return (g * g) / (g * g + K.resetRestHalf * K.resetRestHalf);
}

/** How a bonus is spread: each span's multiple of the bonus for the chosen weights (an even spread gives 1 each). */
export function spreadOf(weights: Partial<Spans>): Spans {
  const raw = SPANS.map((k) => Math.max(0, weights[k] ?? 0));
  const sum = raw.reduce((a, b) => a + b, 0);
  const out = {} as Spans;
  SPANS.forEach((k, i) => {
    const share = K.resetFloor + (1 - SPANS.length * K.resetFloor) * (sum > 0 ? raw[i] / sum : 1 / SPANS.length);
    out[k] = Math.pow(SPANS.length * share, K.resetConcave);
  });
  return out;
}

export interface ResetPreview {
  /** Winding up: what the buildings, land, freight lanes, terminals and stock fetch, what is owed, and debt the lenders lose if it falls short. */
  assets: number; /** The part of `assets` that is land, sold back to the cities. */ land: number; stock: number; /** What the government pays for what the company has researched. */ research: number; cash: number; debts: number; shortfall: number;
  /** The part of `debts` that is income tax on this year's profit not in the books yet: what was earned since the last week closed. Negative when a loss since then lowers the tax owed. */
  unbookedTax: number;
  /** What the executives are owed as they leave, as far as what is left after the debts covers it. */
  severance: number;
  /** Left for the founder before the choice of how much to give up. */
  proceeds: number;
  given: number; tax: number;
  /** What reaches the founder's own cash. */
  payout: number;
  /** Relative skill growth over the run, and whether the company reached its cap. */
  growth: number; eligible: boolean; weeksAtCap: number;
  /** Learning speed earned: the base bonus for an even spread, and what each span would gain with these weights. */
  points: number; gained: Spans;
  /** capital-markets: what the bonds the company holds fetch. */
  heldBonds: number;
  /** capital-markets: owed to bondholders, and what they would get. */
  bonds: number; bondsPaid: number;
  /** capital-markets: the proceeds split between outside shareholders and the founder, and the part of a restart grant that goes back. */
  outside: number; founderPart: number; grantBack: number;
  /** capital-markets: income realised on the founder's own securities in this run. The exit tax reads it as part of their own cash, not apart. */
  securities: number;
  /** The cash the exit tax is read on: what the founder would hold after the reset, their own cash included. */
  taxed: number;
  /** The government's grant the next company would start with, and the player's reserve it comes from. */
  grant: number; reserve: GrantReserveView;
}

/** What a reset would pay today for a share of the proceeds given up (0 to 1) and a spread over the spans. */
export function resetPreview(s: GameState, give = 0, weights: Partial<Spans> = {}, forced = false, /** The whole account goes: the government takes the research and pays nothing for it. */ wiped = false): ResetPreview {
  const fo = founderOf(s);
  const l = s.ledger;
  const { total: assets, land } = clearance(s, forced);
  const stock = stockClearance(s, forced);
  const cash = l.cash;
  const owes = -(l.revolver + l.overdraft + l.taxLoan + l.taxesDuePriorYear + l.taxesPayable + l.bonds + l.bondInterest + l.acquisitionLoan + l.absenceLoan); // capital-markets: bonds rank last
  const bonds = -(l.bonds + l.bondInterest); // capital-markets:
  const heldBonds = heldBondsBid(s); // capital-markets: investors buy the bonds the company holds
  const research = wiped ? 0 : researchWorth(s);
  const gross = assets + stock + research + heldBonds + cash;
  // Severance comes after all debts and before any owner. It is a cost of the year, so what can be paid of it lowers the tax.
  const leaving = severanceOwed(s), unbooked = unbookedTax(s, Math.min(leaving, Math.max(0, gross - owes - unbookedTax(s)))); // profit since the last week closed is taxed like the rest
  const debts = owes + unbooked, severance = Math.min(leaving, Math.max(0, gross - debts));
  const proceeds = Math.max(0, gross - debts) - severance;
  const shortfall = Math.max(0, debts - gross);
  give = Math.min(1, Math.max(0, give));
  // capital-markets: outside shareholders take their part, and a restart grant goes back, before anything is the founder's.
  const own = listingOf(s), outside = own?.public ? proceeds - splitPayment(own, proceeds).founder : 0;
  const founderPart = proceeds - outside, grantBack = Math.min(founderPart, fo.run.grant ?? 0), mine = founderPart - grantBack;
  const securities = F.taxSecurities ? realizedOf(s) - (fo.run.startSecurities ?? 0) : 0;
  const given = Math.round(mine * give);
  // The exit tax falls on the cash the founder would walk away with, whatever its source: what the company leaves them and
  // what they already hold, dividends and realised securities income included. Money given up is not taxed.
  const holds = Math.max(0, s.personal.cash) + mine - given;
  const tax = exitTax(holds, restartAllowance(fo.skills), fo.taxedCash ?? 0);
  const growth = baseCap(fo.skills) / baseCap(fo.run.startSkills) - 1;
  const eligible = fo.run.weeksAtCap >= K.resetGateWeeks;
  const taper = 1 / (1 + K.resetTaper * fo.resets.length);
  const points = eligible && !forced ? K.resetConversion * growth * (1 + K.resetCashTopUp * Math.pow(give, K.resetCashPower)) * taper : 0;
  const spread = spreadOf(weights);
  const gained = { workforce: points * spread.workforce, footprint: points * spread.footprint, vertical: points * spread.vertical };
  const payout = mine - given - tax, { grant, reserve } = grantOffer(s, grantBack, shortOfStart(s, s.personal.cash + payout) - given);
  return { assets, land, stock, research, cash, debts, unbookedTax: unbooked, shortfall, severance, proceeds, given, tax, payout, growth, eligible, weeksAtCap: fo.run.weeksAtCap, points, gained, bonds, bondsPaid: Math.min(bonds, Math.max(0, gross - (debts - bonds))), outside, founderPart, grantBack, securities, heldBonds, taxed: holds, grant, reserve };
}

/** What is wrong with the choices for a reset, or null. */
function badReset(opts: unknown): string | null {
  return badFields(opts, { give: badNumber, injection: badNumber, forced: badSwitch, weights: (w) => badFields(w, { workforce: badNumber, footprint: badNumber, vertical: badNumber }) });
}
/** The first half of every wind-up: sells all the company has, pays everyone in order and gives the founder what `p` leaves them. */
function payOut(s: GameState, p: ResetPreview): void {
  const fo = founderOf(s), l = s.ledger;
  // 0. Income tax on the year so far, the week in progress included, joins the debts. What the sale below brings is not part of it.
  bookIncomeTax(s, p.unbookedTax);
  // 1. Buildings and stock clear at the audited floor, land goes back to the cities, and the freight lanes and terminals are closed.
  // Surveys and finds not built on are worth nothing to a buyer.
  const net = l.ppe + l.accumDep + l.land + l.surveys;
  if (l.ppe || l.land || l.surveys) post(l, { cash: p.assets, disposal: net - p.assets, accumDep: -l.accumDep, ppe: -l.ppe, land: -l.land, surveys: -l.surveys }, s.cf, 'investing');
  if (s.gov) s.gov.landBuybacks = (s.gov.landBuybacks ?? 0) + p.land;
  const lanes = lanesOf(s);
  if (s.haul && lanes.length) { s.haul.lanes = s.haul.lanes.filter((x) => !lanes.includes(x)); s.haul.net++; }
  if (s.haul?.terminals) { const gone = terminalsOf(s); s.haul.terminals = s.haul.terminals.filter((x) => !gone.includes(x)); }
  if (l.inventory) post(l, { cash: p.stock, disposal: l.inventory - p.stock, inventory: -l.inventory }, s.cf, 'operating');
  // The government buys the research. What the books still carry of what was bought goes with it.
  if (p.research || l.research) post(l, { cash: p.research, disposal: l.research - p.research, research: -l.research }, s.cf, 'investing');
  if (p.research && s.gov) s.gov.researchBought = (s.gov.researchBought ?? 0) + p.research;
  clearHeldBonds(s); if (s.capital) dropOffers(s.capital, s); // capital-markets:
  if (l.goodwill) post(l, { disposal: l.goodwill, goodwill: -l.goodwill }); // capital-markets: nobody buys goodwill
  // 2. Debts in order: the credit line, overdraft and takeover loan, what the government lent, then taxes. What cannot be paid is written off.
  for (const a of ['revolver', 'overdraft', 'acquisitionLoan', 'absenceLoan', 'taxLoan', 'taxesDuePriorYear', 'taxesPayable'] as const) {
    const owed = -l[a];
    if (owed <= 0) continue;
    const paid = Math.min(owed, Math.max(0, l.cash));
    if (paid) post(l, { [a]: paid, cash: -paid }, s.cf, a === 'taxesDuePriorYear' || a === 'taxesPayable' ? 'operating' : 'financing');
    if (owed > paid) post(l, { [a]: owed - paid, disposal: -(owed - paid) });
    if (a === 'absenceLoan') settleLoan(s, paid, owed - paid);
    else if (s.gov && a !== 'revolver' && a !== 'overdraft' && a !== 'acquisitionLoan') s.gov.taxesReceived += paid;
  }
  settleBonds(s); // capital-markets: then bondholders, who lose what is missing
  if (p.severance) post(l, { severance: p.severance, cash: -p.severance }, s.cf, 'operating'); // and the executives, who leave with the company
  // 3. What is left goes to the founder; the part given up and the exit tax leave the founder's pocket.
  const left = l.cash;
  if (left) post(l, { dividends: left, cash: -left }, s.cf, 'financing');
  closeListing(s, p.outside); // capital-markets: outside shareholders are paid and the new company starts private
  const mine = left - p.outside - p.grantBack; // capital-markets:
  if (p.grantBack && s.gov) s.gov.grantsPaid = (s.gov.grantsPaid ?? 0) - p.grantBack; // capital-markets:
  repayGrant(s, p.grantBack);
  s.personal.cash += mine - p.given - p.tax;
  fo.taxedCash = Math.max(0, s.personal.cash);
  s.personal.dividends += mine;
  if (s.gov) s.gov.taxesReceived += p.tax;
}
/** Clears the wound-up company off the books, so that a new one can start in the same realm. */
function emptyCompany(s: GameState, /** It failed, as a week was worked out. */ inWeek = false): void {
  s.ledger = newLedger();
  s.cf = { operating: 0, investing: 0, financing: 0 };
  s.facilities = [];
  s.plots = [];
  s.surveys = [];
  delete s.laneFees; delete s.hauled; delete s.haulPlan;
  recountLand(s);
  s.inv = {}; s.invAt = {}; s.wip = {}; delete s.usedMachines;
  s.policy = {}; s.flows = {};
  s.tax = { ytdPretax: 0, ytdAccrued: 0, graceTicksLeft: 0 };
  s.taxLoan = { ticksLeft: 0, rate: 0 };
  s.takeoverLoan = undefined; s.goodwillWeekly = undefined; s.merged = undefined; // capital-markets:
  delete s.absenceLoan; delete s.absence; delete s.rests;
  s.credit = undefined; // capital-markets: a new company starts unrated (BBB terms)
  s.salesLog = {}; s.brand = {}; s.lastLocal = {};
  s.parByType = {}; s.buyLimits = {};
  delete s.stockTargets; delete s.stockLog;
  s.parTicks = K.parTicks;
  s.exceptions = []; s.monthSales = {}; s.monthBought = {};
  s.lastAdminRate = 0;
  s.frozen = false;
  auctionResearch(s, inWeek);
  clearExecutives(s);
  delete s.ahead; delete s.creditWeek;
  // Purchases since the last tick stay on the week's list of sales, and still count toward what one company may take of a product.
  if (s.early) s.early = { flows: {}, revenue: 0, pretax: 0, soldLocal: {}, trades: s.early.trades, took: s.early.took };
}
/**
 * Winds the company up and starts a new one. `give` is the share of the proceeds given up for a larger bonus,
 * `weights` spreads the bonus over the spans, and `injection` is the founder cash put into the new company.
 */
export function resetCompany(s: GameState, opts: { give?: number; weights?: Partial<Spans>; injection?: number; /** capital-markets: the company failed. */ forced?: boolean } = {}): string | null {
  if (s.ai) return 'Only a player can reset';
  const bad = badReset(opts);
  if (bad) return bad;
  const fo = founderOf(s);
  const p = resetPreview(s, opts.forced ? 0 : opts.give ?? 0, opts.weights ?? {}, opts.forced);
  payOut(s, p);
  // 4. The bonus.
  for (const k of SPANS) fo.speed[k] += p.gained[k];
  fo.resets.push({ tick: s.tick, growth: p.growth, eligible: p.eligible, points: p.points, gained: p.gained, payout: p.payout, given: p.given, tax: p.tax, ...(opts.forced ? { forced: true } : {}) });
  // 5. A new company in the same realm. Skills, expertise and personal money carry over; nothing of the old company does.
  emptyCompany(s, !!opts.forced);
  // A span rests only as far as it has grown since it last did, so a quick reset clears little of its slowdown.
  const was = fo.run.restSkills ?? fo.run.startSkills, rest = {} as Spans;
  for (const k of SPANS) rest[k] = was[k] + (fo.skills[k] - was[k]) * restAt(fo.skills[k] / was[k] - 1);
  fo.run = newRun(fo.skills, { tick: s.tick, invested: s.personal.invested, dividends: s.personal.dividends, securities: realizedOf(s), rest });
  // After any reset, chosen or forced, the government tops the founder up to the money everyone starts with. Money given
  // up for a larger bonus counts as money they still have, so the grant never pays for the bonus. Their reserve may hold less.
  const grant = drawGrant(s, shortOfStart(s, s.personal.cash) - p.given);
  // Cash that has just passed the exit tax goes into the new company free; more than that, sold out of investments
  // later or kept back from an earlier life, pays the entry tax like any other deposit.
  fo.run.freeIn = fo.taxedCash;
  const inj = Math.min(Math.max(0, Math.round(opts.injection ?? K.startingInjection)), s.personal.cash);
  const reaches = takeEntryTax(s, inj);
  s.personal.cash -= inj;
  s.personal.invested += reaches;
  if (reaches) post(s.ledger, { cash: reaches, paidIn: -reaches }, s.cf, 'financing');
  if (grant) { // capital-markets:
    post(s.ledger, { cash: grant, paidIn: -grant }, s.cf, 'financing');
    fo.run.grant = grant;
    noteDeal(s, { kind: 'grant', tick: s.tick, founder: fo.id, amount: grant });
    if (s.gov) s.gov.grantsPaid = (s.gov.grantsPaid ?? 0) + grant;
  }
  s.history = [{ tick: s.tick, ledger: { ...s.ledger }, cf: { ...s.cf } }];
  return null;
}

/**
 * capital-markets: what a founder who starts again gets, after a failure or a reset of their own choosing: the money everyone starts with, less cash, securities at what
 * they would fetch, and all tuition ever paid, as far as their reserve goes. Tuition counts as money they still have, so failing never pays for study.
 */
export function restartGrant(s: GameState): number {
  return grantOffer(s, 0, shortOfStart(s, s.personal.cash)).grant;
}
/** What a founder with this much cash of their own lacks of the money everyone starts with. */
const shortOfStart = (s: GameState, cash: number): number => Math.max(0, F.restartWealth - cash - portfolioWorth(s) - tuitionPaid(s));
/** capital-markets: why another company cannot take over the player's now, or null. */
export function bidRefusal(s: GameState, key: string): string | null {
  const buyer = companyOf(s, key), x = listingOf(s);
  return !F.aiTakeovers ? 'Computer-run companies do not take over players'
    : !buyer?.ai ? 'No such company'
    : !x || !isPublic(s) ? 'The company is not public'
    : keepsControl(x.held.founder, x.shares) ? 'The founder still holds more than half'
    : fairValue(s) <= 0 ? 'The company is worth less than it owes'
    : takeoverRefusal(s, buyer, s);
}
/**
 * capital-markets: what follows for the founder of a company that `takeOver` has just emptied. They were paid for their shares with the
 * control premium; any restart grant goes back, and they start a new company by the ordinary reset: with the bonus for the run's skill
 * growth, and with the exit tax.
 */
function startAfterSale(s: GameState, deal: TakeoverRecord, opts: { weights?: Partial<Spans>; injection?: number } = {}): void {
  const fo = founderOf(s), back = Math.min(deal.toFounder, fo.run.grant ?? 0), rate = deal.premiumRate ?? F.controlPremium, price = deal.price * (1 + rate);
  if (back) { s.personal.cash -= back; if (s.gov) s.gov.grantsPaid = (s.gov.grantsPaid ?? 0) - back; repayGrant(s, back); }
  fo.run.grant = undefined;
  resetCompany(s, opts);
  fo.resets.at(-1)!.soldTo = deal.buyer;
  s.exceptions.push({ level: 'bad', role: 'CFO', amount: deal.toFounder, text: `${nameOfId(worldOf(s), deal.buyer)} took over your company`, note: `It passed half of the shares and paid $${(price / 100).toFixed(2)} for each of yours, ${Math.round(rate * 100)}% above the market value. You keep your skills and your money, and a new company is ready.` });
}
onPlayerSold(startAfterSale); // another player's order for shares closes a takeover by itself (`buyShares`)
/**
 * capital-markets: a computer-run company in the realm buys the player's company. Nothing in the game calls this yet (`F.aiTakeovers`): it
 * stands ready for computer-run bidders if the owner wants them. Another player's company takes over through `buyShares`.
 */
export function sellToBidder(s: GameState, key: string, opts: { weights?: Partial<Spans>; injection?: number } = {}): string | null {
  const refused = badReset(opts) ?? bidRefusal(s, key);
  if (refused) return refused;
  startAfterSale(s, takeOver(s, companyOf(s, key)!, s), opts);
  return null;
}

/** capital-markets: ends a company that failed. Lenders are paid first, the founder keeps the rest and starts again without a bonus. */
export function windUpPlayer(s: GameState): void {
  const p = resetPreview(s, 0, {}, true);
  resetCompany(s, { forced: true });
  const grant = founderOf(s).run.grant ?? 0;
  s.exceptions.push({
    level: 'bad', role: 'CFO', amount: p.shortfall || undefined, text: 'The company failed and was wound up',
    note: `${p.shortfall ? 'What it owned did not cover its debts.' : 'Its debts were paid in full.'} A new company is ready, started with ${grant ? 'your own cash and a government grant that has to stay in it' : 'your own cash'}. You keep your skills.`,
  });
}

/**
 * Ends a founder's whole account and starts a new one in the same realm: the company is wound up as a failed one is, the founder's
 * investments go back to the investors, and what personal money is left goes out of the game, on the government's record. Then a new
 * founder joins, as in a new game, with what the account's grant reserve gives them. Returns the money that left. Whether the player may do this is for the caller to check.
 */
export function startAgain(s: GameState): number {
  payOut(s, resetPreview(s, 0, {}, true, true));
  emptyCompany(s);
  releasePortfolio(s);
  // The new company and founder are nobody the world has seen: old records go on naming the ones before.
  const w = worldOf(s), was = founderOf(s).id, x = listingOf(s);
  renewId(w, s);
  if (x) x.key = keyOf(s);
  // The new founder's money is what the old one gives up, as far as it goes, and the rest comes out of the account's grant reserve. What is given up beyond that refills it.
  const left = s.personal.cash, own = Math.min(Math.max(0, left), K.startingPersonalCash);
  repayGrant(s, left - own);
  const start = own + drawGrant(s, K.startingPersonalCash - own);
  if (s.gov) { s.gov.wipedOut = (s.gov.wipedOut ?? 0) + left; s.gov.wipeStarts = (s.gov.wipeStarts ?? 0) + start; }
  s.personal = { cash: start, invested: 0, dividends: 0 };
  s.name = freeName(w, DEFAULT_COMPANY_NAME, s);
  delete s.surveyLimit; // a founder's own, so a new one has the ordinary limit
  delete s.nextSurveyId; // and a first round of surveys again (`inFirstRound`), which an ordinary reset does not give
  s.autoCredit = K.autoCreditStart; delete s.stockAuto;
  s.history = [];
  startFounder(s);
  s.founder!.replaces = was;
  ensureCapital(w as GameState);
  return left;
}
