/**
 * Bond offers, standing orders and the bonds companies hold (docs/plans/capital-markets.md, sections 17.4 to 17.6).
 * A new issue is posted by `issueBond` and sold here in the next week: to the investor pool first, then to the companies of
 * players whose standing order accepts it. What nobody takes stays on offer. Computer-run companies never buy.
 *
 * This module must not import `tick.ts` or `carriers.ts`: `state.ts` loads it through `capital.ts`.
 */
import { CCC, D, F, GRADE_NAMES } from '../data/finance.ts';
import type { Grade } from '../data/finance.ts';
import { bidOf, bondQuote, bondsIssuedBy, companyOf, fairPrice, feeOn, fillBond, floorBpOf, lots, shareOf } from './bonds.ts';
import type { Bond, BondOffer, CapitalBook } from './capital.ts';
import { debtRoom } from './company.ts';
import { computerRun, keyOf } from './credit.ts';
import { noteDeal } from './deals.ts';
import { post } from './ledger.ts';
import { companiesOf, nameOf, worldOf } from './realm.ts';
import type { GameState } from './state.ts';
import { badFields } from './validate.ts';

/** What a player's company buys by itself, from its own cash, when a new bond meets every condition. */
export interface BondStandingOrder {
  minCouponBp: number;
  /** The lowest rating it accepts: a larger number is a worse grade. */
  worstGrade: Grade;
  /** Size of the whole issue, and its longest term. */
  minFace: number; maxFace: number; maxTerm: number;
  /** Most it may spend in all, and the most it may hold of one company. */
  limit: number; perIssuer: number;
  /** Spent since the order was set. */
  spent: number;
}
const usd = (cents: number) => `$${Math.floor(cents / 100).toLocaleString('en-US')}`;
const realmOf = (s: GameState): GameState[] => companiesOf(worldOf(s));

// --- who holds what ---------------------------------------------------------------------------
/** Whether `from` holds bonds of `to`, directly or through companies whose bonds it holds. */
export function lendsTo(book: CapitalBook, from: string, to: string): boolean {
  const seen = new Set([from]), next = [from];
  while (next.length) {
    const key = next.pop()!;
    for (const b of book.bonds) if (b.held.companies?.[key] && !seen.has(b.issuer)) {
      if (b.issuer === to) return true;
      seen.add(b.issuer); next.push(b.issuer);
    }
  }
  return false;
}
/** Face a company holds of one issuer's bonds. */
const heldOf = (book: CapitalBook, holder: string, issuer: string): number => bondsIssuedBy(book, issuer).reduce((a, b) => a + (b.held.companies?.[holder] ?? 0), 0);
/** Publishes each issuer's rating and the price of its bonds, so that a holder can value them from the book alone. */
export function markBonds(s: GameState): void {
  for (const b of s.capital?.bonds ?? []) { b.grade = companyOf(s, b.issuer)?.credit?.grade ?? D; b.mark = fairPrice(s, b); }
}

// --- standing orders -----------------------------------------------------------------------------
/** Why a company cannot have this standing order, or null. */
export function bondOrderRefusal(c: GameState, o: Omit<BondStandingOrder, 'spent'>): string | null {
  const money = [o.minFace, o.maxFace, o.limit, o.perIssuer];
  if (computerRun(c)) return 'Computer-run companies do not buy bonds';
  if (!Number.isInteger(o.minCouponBp) || o.minCouponBp < 0 || o.minCouponBp > 10_000) return 'The lowest interest must be between 0% and 100%';
  if (!Number.isInteger(o.worstGrade) || o.worstGrade < 0 || o.worstGrade >= D) return 'Choose the lowest rating to accept';
  if (!F.bondTerms.includes(o.maxTerm)) return 'Bonds run for five or ten years';
  if (!money.every((n) => Number.isSafeInteger(n) && n >= 0 && n % F.bondLot === 0)) return `Amounts go in steps of ${usd(F.bondLot)}`;
  if (o.maxFace < o.minFace) return 'The largest issue is smaller than the smallest';
  if (o.limit < F.bondLot || o.perIssuer < F.bondLot) return `The limits must be at least ${usd(F.bondLot)}`;
  return null;
}
/** Sets a company's standing order, with nothing spent yet, or takes it away. */
export function setBondOrder(c: GameState, o: Omit<BondStandingOrder, 'spent'> | null): string | null {
  if (o === null) { delete c.bondOrder; return null; }
  const bad = badFields(o, {}); // the conditions are checked below
  if (bad) return bad;
  const refused = bondOrderRefusal(c, o);
  if (refused) return refused;
  c.bondOrder = { minCouponBp: o.minCouponBp, worstGrade: o.worstGrade, minFace: o.minFace, maxFace: o.maxFace, maxTerm: o.maxTerm, limit: o.limit, perIssuer: o.perIssuer, spent: 0 };
  return null;
}
/** Face this company's order would take of an offer at most; 0 when it does not want or may not have it. */
function wants(book: CapitalBook, c: GameState, o: BondOffer, issuer: GameState): number {
  const w = c.bondOrder, key = keyOf(c), grade = issuer.credit?.grade ?? D;
  if (!w || c.frozen || c === issuer || computerRun(c) || c.credit?.grade === D || c.credit?.missed) return 0;
  if (o.couponBp < w.minCouponBp || grade > w.worstGrade || o.size < w.minFace || o.size > w.maxFace || o.termTicks > w.maxTerm) return 0;
  const most = lots(Math.min(w.limit - w.spent, w.perIssuer - heldOf(book, key, o.issuer), c.ledger.cash));
  return most > 0 && !lendsTo(book, o.issuer, key) ? most : 0;
}
/**
 * Shares `amount` out among the orders: the lowest accepted interest first, equal ones evenly in lots of `F.bondLot`. Lots that
 * do not divide go one each in the order of the realm.
 */
export function shareOut(amount: number, orders: { minCouponBp: number; most: number }[]): number[] {
  const got = orders.map(() => 0);
  for (const bp of [...new Set(orders.map((o) => o.minCouponBp))].sort((a, b) => a - b)) {
    for (let open = orders.map((_, i) => i).filter((i) => orders[i].minCouponBp === bp && orders[i].most > 0); open.length && amount > 0; open = open.filter((i) => got[i] < orders[i].most)) {
      const each = Math.max(F.bondLot, lots(Math.floor(amount / open.length)));
      for (const i of open) { const n = Math.min(each, orders[i].most - got[i], amount); got[i] += n; amount -= n; }
    }
  }
  return got;
}

// --- the weekly sale -------------------------------------------------------------------------------
/** Takes an offer back. What was sold of it stays sold. */
export function withdrawOffer(c: GameState, id: number): string | null {
  const offers = c.capital?.offers, i = offers?.findIndex((o) => o.id === id && o.issuer === keyOf(c)) ?? -1;
  if (i < 0) return 'No such offer';
  offers!.splice(i, 1);
  return null;
}
/** A company that ends takes its offers and its order with it. */
export function dropOffers(book: CapitalBook, c: GameState): void {
  const key = keyOf(c);
  if (book.offers?.length) book.offers = book.offers.filter((o) => o.issuer !== key);
  delete c.bondOrder;
}
/** Who would buy what of an offer now: the pool, then companies in the order of the realm. Changes nothing. */
function matchOffer(s: GameState, o: BondOffer, tick: number, rivalMoney: number): { pool: number; companies: { c: GameState; face: number }[]; total: number } {
  const book = s.capital!, issuer = companyOf(s, o.issuer)!, grade = issuer.credit?.grade ?? D, none = { pool: 0, companies: [], total: 0 };
  if (grade === D || issuer.credit?.missed) return none;
  const room = Math.min(o.face, lots(debtRoom(issuer))), byComputer = computerRun(issuer);
  // Investors look at a computer-run company's offer once, in its first week, with money kept for those companies.
  const asks = grade < CCC && o.couponBp >= floorBpOf(issuer, o.termTicks) && (!byComputer || tick <= o.posted + 1);
  const pool = asks ? Math.max(0, Math.min(room, bondQuote(issuer, { ...o, face: o.face }, byComputer ? rivalMoney : undefined).most)) : 0;
  const buyers = realmOf(s).map((c) => ({ c, minCouponBp: c.bondOrder?.minCouponBp ?? 0, most: wants(book, c, o, issuer) })).filter((b) => b.most > 0);
  const got = shareOut(room - pool, buyers), companies = buyers.map((b, i) => ({ c: b.c, face: got[i] })).filter((b) => b.face > 0);
  const total = pool + companies.reduce((a, b) => a + b.face, 0);
  return total < (o.mode === 'all' ? o.face : Math.min(F.bondMin, o.face)) ? none : { pool, companies, total };
}
/** One week of sales, in the order the offers were posted. A bond sold in week `tick` earns interest from the next one. */
export function settleOffers(s: GameState, tick: number): void {
  const book = s.capital;
  if (!book?.offers?.length) return;
  let rivalMoney = Math.floor(F.poolRivalShare * book.pool.cash);
  for (const o of [...book.offers]) {
    const issuer = companyOf(s, o.issuer)!, { pool, companies, total } = matchOffer(s, o, tick, rivalMoney);
    if (total > 0) {
      const fee = feeOn(total), byComputer = computerRun(issuer);
      const b = fillBond(issuer, o, total, pool, fee, tick);
      const spent = Math.max(0, pool - fee);
      if (byComputer) rivalMoney = Math.max(0, rivalMoney - spent); else book.pool.weekLeft = Math.max(0, book.pool.weekLeft - spent);
      for (const { c, face } of companies) {
        post(c.ledger, { bondsHeld: face, cash: -face }, c.cf, 'investing');
        (b.held.companies ??= {})[keyOf(c)] = face;
        (c.bondsOwned ??= {})[b.id] = { face, cost: face };
        c.bondOrder!.spent += face;
        if (!computerRun(c) && !byComputer) noteDeal(s, { kind: 'security', tick, what: 'bond', issuer: keyOf(issuer), bond: b.id, seller: keyOf(issuer), buyer: keyOf(c), units: face, price: face, market: Math.round(face * fairPrice(s, b)), fraction: face / b.face, heldAfter: face / b.face });
        if (!c.ai) c.exceptions.push({ level: 'info', role: 'CFO', amount: face, text: `Bought a bond of ${nameOf(issuer)}`, note: `Your standing order took ${usd(face)} at ${(o.couponBp / 100).toFixed(2)}% a year.` });
      }
      o.face -= total;
      if (o.face === 0) book.offers.splice(book.offers.indexOf(o), 1);
    }
    if (!issuer.ai && (total > 0 || tick === o.posted + 1)) issuer.exceptions.push(total > 0
      ? { level: 'info', role: 'CFO', amount: total, text: `Sold ${usd(total)} of bonds`, note: o.face ? `${usd(o.face)} found no buyer yet and stays on offer.` : 'The whole offer is sold.' }
      : { level: 'info', role: 'CFO', amount: o.face, text: 'No buyers for the bond on offer', note: 'It stays on offer. Withdraw it, or offer more interest.' });
  }
  markBonds(s);
}
/** At the end of a quarter computer-run companies take back what did not sell, before they make new offers. */
export function withdrawComputerOffers(s: GameState): void {
  const book = s.capital;
  if (book?.offers?.length) book.offers = book.offers.filter((o) => { const c = companyOf(s, o.issuer); return !!c && !computerRun(c); });
}

// --- selling what a company holds --------------------------------------------------------------------
/** Books bonds that leave a company for the investor pool, at this price. */
function toPool(book: CapitalBook, c: GameState, b: Bond, face: number, cash: number): void {
  const key = keyOf(c), mine = c.bondsOwned![b.id], cost = face === mine.face ? mine.cost : Math.round(mine.cost * (face / mine.face));
  post(c.ledger, { cash, bondsHeld: -cost, bondIncome: cost - cash }, c.cf, 'investing');
  c.tax.ytdPretax += cash - cost;
  // In a forced sale savers put in what the pool is short of, so that no company's end depends on the pool's cash of the day.
  const short = Math.max(0, cash - book.pool.cash);
  book.pool.contributed += short; book.pool.cash += short - cash;
  b.poolCost += cash; b.held.pool += face;
  mine.face -= face; mine.cost -= cost;
  b.held.companies![key] -= face;
  if (mine.face === 0) { delete c.bondsOwned![b.id]; delete b.held.companies![key]; }
  if (!Object.keys(b.held.companies!).length) delete b.held.companies;
  if (!Object.keys(c.bondsOwned!).length) delete c.bondsOwned;
}
/** What investors pay for so much of a bond in one sale, which moves its price along a line as it fills, and the pressure that leaves. */
export function heldBondValue(realm: GameState, b: Bond, face: number): { cash: number; after: number } {
  const move = F.bondImpact * (face / b.face);
  return { cash: Math.max(0, Math.floor(face * fairPrice(realm, b) * (1 + b.pressure - move / 2) * (1 - F.bondHalfSpread))), after: b.pressure - move };
}
export interface HeldBondQuote { cash: number; after: number; error: string | null }
/** What selling a held bond to investors would bring in now. `realm` is the state that holds every company, when that is not the seller. */
export function heldBondQuote(c: GameState, id: number, face: number, realm = c): HeldBondQuote {
  const b = c.capital?.bonds.find((x) => x.id === id), mine = c.bondsOwned?.[id];
  if (!b || !mine) return { cash: 0, after: b?.pressure ?? 0, error: 'The company does not hold this bond' };
  if (!Number.isSafeInteger(face) || face <= 0 || face % F.bondLot !== 0) return { cash: 0, after: b.pressure, error: `Bonds trade in steps of ${usd(F.bondLot)}` };
  const { cash, after } = heldBondValue(realm, b, face);
  return { cash, after, error: face > mine.face ? 'The company does not hold that much of this bond' : cash > c.capital!.pool.cash ? 'Investors do not have the cash to buy it' : Math.abs(after) > F.pressureMax ? 'The order would move the price too far' : null };
}
export function sellHeldBond(c: GameState, id: number, face: number, realm = c): string | null {
  const q = heldBondQuote(c, id, face, realm);
  if (q.error) return q.error;
  const b = c.capital!.bonds.find((x) => x.id === id)!;
  if (!c.ai) noteDeal(realm, { kind: 'security', tick: c.tick, what: 'bond', issuer: b.issuer, bond: id, seller: keyOf(c), units: face, price: q.cash, market: Math.round(face * fairPrice(realm, b)), fraction: face / b.face });
  toPool(c.capital!, c, b, face, q.cash);
  b.pressure = q.after;
  return null;
}
/** Sells bonds a company has to give up to the pool at the bid of the week, without moving the price. All of them, or those `which` picks. */
export function clearHeldBonds(c: GameState, which: (b: Bond) => boolean = () => true): void {
  const book = c.capital;
  for (const id of Object.keys(c.bondsOwned ?? {})) {
    const b = book!.bonds.find((x) => x.id === Number(id))!;
    if (which(b)) toPool(book!, c, b, c.bondsOwned![b.id].face, bidOf(b, c.bondsOwned![b.id].face));
  }
}

/**
 * The bonds of a company that is bought pass to the buyer, at cost, after its own bonds have become the buyer's. A bond
 * between the two is cancelled: the buyer cannot owe itself. A holding that would now lead back to the buyer goes to the pool.
 */
export function mergeHeldBonds(book: CapitalBook, buyer: GameState, target: GameState): void {
  const key = keyOf(buyer), old = keyOf(target), into = (buyer.bondsOwned ??= {});
  for (const [id, had] of Object.entries(target.bondsOwned ?? {})) {
    const b = book.bonds.find((x) => x.id === Number(id))!, by = b.held.companies!, to = (into[b.id] ??= { face: 0, cost: 0 });
    to.face += had.face; to.cost += had.cost;
    delete by[old]; by[key] = to.face;
  }
  delete target.bondsOwned;
  for (const b of bondsIssuedBy(book, key)) {
    const mine = into[b.id];
    if (!mine) continue;
    const interest = shareOf(b.accrued, mine.face, b.face), gain = mine.face + interest - mine.cost;
    post(buyer.ledger, { bonds: mine.face, bondInterest: interest, bondsHeld: -mine.cost, bondIncome: -gain });
    buyer.tax.ytdPretax += gain;
    b.face -= mine.face; b.accrued -= interest; b.overdue = Math.min(b.overdue, b.accrued);
    delete into[b.id]; delete b.held.companies![key];
    if (!Object.keys(b.held.companies!).length) delete b.held.companies;
    if (b.face === 0) { book.bonds.splice(book.bonds.indexOf(b), 1); book.closed.push({ id: b.id, issuer: key, how: 'repaid', tick: buyer.tick, lossFace: 0 }); }
  }
  if (!Object.keys(into).length) delete buyer.bondsOwned;
  if (buyer.credit?.missed && !bondsIssuedBy(book, key).some((b) => b.overdue > 0)) delete buyer.credit.missed;
  clearHeldBonds(buyer, (b) => lendsTo(book, b.issuer, key));
}

// --- views ----------------------------------------------------------------------------------------------
export interface OfferView extends BondOffer { gradeName: string; mine: boolean; /** What would sell in the coming week if nothing changed. */ likely: number }
export function offersOf(s: GameState, key = keyOf(s)): OfferView[] {
  const book = s.capital;
  return (book?.offers ?? []).filter((o) => o.issuer === key).map((o) => ({
    ...o, gradeName: GRADE_NAMES[companyOf(s, o.issuer)?.credit?.grade ?? D], mine: o.issuer === keyOf(s),
    likely: matchOffer(s, o, s.tick + 1, Math.floor(F.poolRivalShare * book!.pool.cash)).total,
  }));
}
export interface HeldBondView { id: number; issuer: string; gradeName: string; couponBp: number; weeksLeft: number; face: number; cost: number; /** What investors would pay, before the order's own effect. */ worth: number; quarterly: number }
export function heldBondsOf(s: GameState): HeldBondView[] {
  return Object.entries(s.bondsOwned ?? {}).map(([id, h]) => {
    const b = s.capital!.bonds.find((x) => x.id === Number(id))!;
    return {
      id: b.id, issuer: b.issuer, gradeName: GRADE_NAMES[companyOf(s, b.issuer)?.credit?.grade ?? D], couponBp: b.couponBp, weeksLeft: Math.max(0, b.matures - s.tick), face: h.face, cost: h.cost,
      worth: Math.floor(h.face * fairPrice(s, b) * (1 + b.pressure) * (1 - F.bondHalfSpread)), quarterly: Math.floor((h.face * b.couponBp) / 40000),
    };
  });
}
