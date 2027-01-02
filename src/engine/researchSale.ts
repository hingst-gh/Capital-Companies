/**
 * Research that changes hands. A company offers what it knows of a product to others at a price (`offerResearch`), and one that buys it has the higher of the
 * two levels while the seller starts again from nothing (`buyResearch`). When a company ends, the government takes its research: at a reset and after a failure
 * it pays for it (`researchWorth`), at a wipe of the account it does not. It then auctions each product by sealed bids (`bidResearch`, `closeAuctions`). What was bought
 * stands in the books at its price and is written down; what own labs cost never does.
 *
 * This module must not import `tick.ts`, `carriers.ts` or `progression.ts`: `state.ts` loads it through `capital.ts`.
 */
import { K } from '../data/constants.ts';
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { estimate } from './company.ts';
import { keyOf } from './credit.ts';
import { noteDeal } from './deals.ts';
import { newLedger, post } from './ledger.ts';
import { pay } from './paying.ts';
import type { Paying } from './paying.ts';
import { companyById, humansOf, linkCompany, worldOf } from './realm.ts';
import type { World } from './realm.ts';
import { canResearch, levelOnReturn, passResearch, releaseResearch, researchLevel, researchQuality, researchSpeed } from './research.ts';
import { newFounder } from './skills.ts';
import type { Exception, GameState, ResearchLot, SitePnl } from './state.ts';
import { badCents, badCredit, badFields, badNumber, badProduct, orNull } from './validate.ts';

type Result = string | null;
type ByProduct<T> = Partial<Record<ProductId, T>>;
const nameOf = (id: ProductId): string => RECIPES[id].name;
const usd = (cents: number): string => `$${(cents / 100).toLocaleString('en-US', { maximumFractionDigits: cents % 100 ? 2 : 0 })}`;
/** The products of a list kept by product, in the catalog's order, which is the same for every company. */
const inOrder = (by: ByProduct<unknown> | undefined): ProductId[] => (by ? ALL_PRODUCT_IDS.filter((id) => by[id] !== undefined) : []);
/** A list kept by product with one entry changed or gone, or nothing once it is empty: such a field is left out of a save. */
function withEntry<T>(by: ByProduct<T> | undefined, id: ProductId, value: T | undefined): ByProduct<T> | undefined {
  const all = { ...by };
  if (value === undefined) delete all[id]; else all[id] = value;
  return Object.keys(all).length ? all : undefined;
}
function setField<F extends 'researchBook' | 'researchSpent' | 'researchOffers'>(c: GameState, field: F, value: GameState[F]): void { if (value === undefined) delete c[field]; else c[field] = value; }

// --- what research is worth -------------------------------------------------------------------------
/**
 * What a week of a new level-1 lab costs, in the city where that is least: the figure the build window shows, for a company that has nothing else and a founder
 * who has learned nothing yet. So it goes by prices and wages everybody sees, and is the same whoever asks.
 */
export function labWeekCost(s: GameState): number {
  const w = worldOf(s), { tick, market, cities, econ, gov, capital, haul } = w, lab = ALL_PRODUCT_IDS.find(isLab)!;
  const nobody: GameState = {
    tick, id: '', kind: 'human', name: '', rng: 1, ledger: newLedger(), cf: { operating: 0, investing: 0, financing: 0 }, personal: { cash: 0, invested: 0, dividends: 0 }, founder: newFounder(''),
    facilities: [], nextFacilityId: 1, inv: {}, policy: {}, market, cities, econ, gov, capital, haul, flows: {}, tax: { ytdPretax: 0, ytdAccrued: 0, graceTicksLeft: 0 }, taxLoan: { ticksLeft: 0, rate: 0 },
    history: [], exceptions: [], parTicks: K.parTicks, lastAdminRate: 0,
  };
  linkCompany(nobody, w);
  return Math.min(...(cities ?? []).map((_, city) => estimate(nobody, lab, 1, 100, true, 0, city).lab!.cost));
}
/** Weeks of full work a level-1 lab takes from nothing to a level, at the speed of each level on the way and with the bar standing still. The last week counts in part. */
export function weeksToLevel(level: number): number {
  const to = Math.min(1, Math.max(0, level));
  for (let at = 0, weeks = 0; ; weeks++) {
    const step = K.research.weekShare * researchSpeed(at);
    if (at + step >= to) return weeks + (to - at) / step;
    at += step;
  }
}
/** What it would cost to do the same research again, in cents. It goes by the level alone, and never by who holds it or what they paid. */
export const replacementCost = (s: GameState, level: number, week = labWeekCost(s)): number => Math.floor(week * weeksToLevel(level));
/** What the government takes research of a level to be worth: a part of that. It reckons in whole points, as everybody reads research: an amount never tells more than they do. */
const salvageOf = (s: GameState, level: number, week?: number): number => Math.floor(K.research.salvageShare * replacementCost(s, level, week));
/**
 * What the government pays for a company's research when it ends, by product: what it takes the level to be worth, and never more than the same part of what the
 * company itself spent on it (`researchSpent`). So nobody is ever paid more than a part of their own costs, however the bar has moved since.
 */
export function researchWorths(c: GameState): { id: ProductId; cents: number }[] {
  const held = c.ai ? [] : inOrder(c.research).filter((id) => researchQuality(c, id) > 0);
  if (!held.length) return [];
  const week = labWeekCost(c);
  return held.map((id) => ({ id, cents: Math.min(salvageOf(c, researchQuality(c, id) / 100, week), Math.floor(K.research.salvageShare * (c.researchSpent?.[id] ?? 0))) }));
}
/** The same for all of it. */
export const researchWorth = (c: GameState): number => researchWorths(c).reduce((a, x) => a + x.cents, 0);
/** Adds to what a company has spent on a product: what its labs cost to run, and what it paid for research. */
export function spentOnResearch(c: GameState, id: ProductId, cents: number): void { if (cents > 0) c.researchSpent = { ...c.researchSpent, [id]: (c.researchSpent?.[id] ?? 0) + cents }; }

/** What a lab has cost to run by its own record, without the goods it used, which are counted at their cost as it uses them. Its building is not in it: that is sold for itself. */
export const labCosts = (x: SitePnl): number => Math.round(x.wages + x.maintenance + x.propertyTax + (x.rent ?? 0));

// --- the books --------------------------------------------------------------------------------------
/** Bought research that is replaced by better is worth nothing any more: what the books still carry of it is a loss. Between two weeks only. */
function writeOffBought(c: GameState, id: ProductId): void {
  const left = c.researchBook?.[id]?.book ?? 0;
  if (left) { post(c.ledger, { disposal: left, research: -left }); c.tax.ytdPretax -= left; }
  setField(c, 'researchBook', withEntry(c.researchBook, id, undefined));
}
/** Pays for research and puts it in the books at its price. The money has to be there. */
function bookBought(c: GameState, id: ProductId, price: number): void {
  writeOffBought(c, id);
  post(c.ledger, { research: price, cash: -price }, c.cf, 'investing');
  c.researchBook = { ...c.researchBook, [id]: { cost: price, book: price } };
  spentOnResearch(c, id, price);
}
/** What is written off of bought research in a week. */
const weekOff = ({ cost, book }: { cost: number; book: number }): number => Math.min(book, Math.ceil(cost / (K.research.boughtLifeYears * K.ticksPerYear)));
/** In the weekly close: writes a week's part of all bought research off. */
export function researchWriteDown(c: GameState): void {
  if (!c.researchBook) return;
  let off = 0;
  const left: ByProduct<{ cost: number; book: number }> = {};
  for (const id of inOrder(c.researchBook)) {
    const { cost, book } = c.researchBook[id]!, part = weekOff({ cost, book });
    off += part;
    if (book > part) left[id] = { cost, book: book - part };
  }
  if (off) post(c.ledger, { depreciation: off, research: -off });
  setField(c, 'researchBook', Object.keys(left).length ? left : undefined);
}
/** Keeps something for the company to read after the coming week: its notes of today are cleared as that week begins. */
function tell(c: GameState, e: Omit<Exception, 'role'>): void { c.researchNews = [...(c.researchNews ?? []), { role: 'CTO', ...e }]; }

// --- from one company to another --------------------------------------------------------------------
const nothingToSell = (id: ProductId): string => `There is no research on ${nameOf(id)} to sell`;
/** Why a company takes no part in this, or null. */
const outside = (c: GameState): Result => (c.ai ? 'Only a player can buy or sell research' : c.frozen ? 'The company stands still while its player is away' : null);
const badResearched = (product: unknown): Result => badProduct(product) ?? (canResearch(product as ProductId) ? null : nothingToSell(product as ProductId));
/** Offers others all of our research on a product for a price, in cents. Null ends the offer. No lab is needed. */
export function offerResearch(s: GameState, product: ProductId, cents: number | null): Result {
  const bad = badResearched(product) ?? orNull(badCents)(cents) ?? outside(s);
  if (bad) return bad;
  if (cents !== null && Math.round(cents) < 1) return 'Enter a price above zero';
  if (cents !== null && researchQuality(s, product) < 1) return nothingToSell(product);
  setField(s, 'researchOffers', withEntry(s.researchOffers, product, cents === null ? undefined : Math.round(cents)));
  return null;
}
/** An offer as everybody may see it. */
export interface ResearchOffer { company: string; quality: number; price: number }
/** What a company asks for its research on a product, or null. One that stands still sells nothing, and neither does one that has none left. */
const askOf = (c: GameState, id: ProductId): number | null => (c.ai || c.frozen || researchQuality(c, id) < 1 ? null : c.researchOffers?.[id] ?? null);
/** Other companies' offers of their research on a product, the best first, then the cheapest. */
export const researchOffers = (c: GameState, id: ProductId): ResearchOffer[] => humansOf(worldOf(c)).flatMap((x) => { const price = x === c ? null : askOf(x, id); return price === null ? [] : [{ company: keyOf(x), quality: researchQuality(x, id), price }]; })
  .sort((a, b) => b.quality - a.quality || a.price - b.price || (a.company < b.company ? -1 : 1));
/** Research counts in whole points, and nobody is told more, so that is what has to get better. */
const noBetter = (c: GameState, id: ProductId, level: number): Result => (pointsOf(level) > researchQuality(c, id) ? null : `Our own research on ${nameOf(id)} is as good`);
const pointsOf = (level: number): number => Math.round(levelOnReturn(level) * 100);

/** Buys all of another company's research on a product. `price` is what the buyer saw: a dearer offer is refused, a cheaper one is taken at what it asks now. */
export function buyResearch(s: GameState, product: ProductId, seller: string, opts: Paying & { price: number }): Result {
  const bad = badResearched(product) ?? badFields(opts, { price: badCents, credit: badCredit }) ?? badNumber(opts.price) ?? outside(s);
  if (bad) return bad;
  const from = companyById(worldOf(s), seller), price = from ? askOf(from, product) : null;
  if (!from || price === null) return 'No longer for sale';
  if (from === s) return 'This research is already ours';
  if (price > opts.price) return `The price has gone up to ${usd(price)}`;
  const level = researchLevel(from, product), refused = noBetter(s, product, level) ?? pay(s, price, opts.credit);
  if (refused) return refused;
  const book = from.researchBook?.[product]?.book ?? 0, gain = price - book, quality = pointsOf(level);
  post(from.ledger, { cash: price, research: -book, disposal: -gain }, from.cf, 'investing');
  from.tax.ytdPretax += gain;
  bookBought(s, product, price);
  for (const field of ['researchBook', 'researchSpent', 'researchOffers'] as const) setField(from, field, withEntry(from[field] as ByProduct<never>, product, undefined));
  const p = from.policy[product];
  if (p?.royalty !== undefined || p?.pendingRoyalty !== undefined) { const { royalty: _, pendingRoyalty: __, ...kept } = p; from.policy[product] = kept; } // nothing stands behind its licence any more
  passResearch(worldOf(s), product, s, level, from);
  noteDeal(s, { kind: 'research', tick: s.tick, seller: keyOf(from), buyer: keyOf(s), product, price, market: replacementCost(s, quality / 100), quality });
  tell(from, { level: 'info', product, amount: price, text: `Our research on ${nameOf(product)} was sold`, note: 'Another company bought all of it at our price. What our labs do on it from here on starts again from nothing.' });
  return null;
}

// --- the government's auctions -----------------------------------------------------------------------
const lotsOf = (s: GameState): readonly ResearchLot[] => worldOf(s).researchLots ?? [];
/** The research quality of a lot, in whole points. */
export const lotQuality = (x: ResearchLot): number => pointsOf(x.level);
/** The lots open for bids on a product, the one that closes first at the top. */
export const openLots = (s: GameState, id: ProductId): ResearchLot[] => lotsOf(s).filter((x) => x.product === id).sort((a, b) => a.closes - b.closes || a.id - b.id);
/**
 * The end of a company's research: the government takes it, and opens an auction for each product. `inWeek`: a week is being worked out and everybody sees the
 * lots right after it. Between two weeks they are seen after the next, and stay open for that one more.
 */
export function auctionResearch(c: GameState, inWeek: boolean): void {
  const w = worldOf(c);
  if (!c.ai && c.research) {
    const held = inOrder(c.research).filter((id) => researchQuality(c, id) > 0), week = held.length ? labWeekCost(c) : 0;
    for (const product of held) {
      const level = researchLevel(c, product), id = w.nextResearchLotId ?? 1;
      w.nextResearchLotId = id + 1;
      // The lowest bid goes by the level alone. What the company was paid may be less, and would tell what it had spent.
      w.researchLots = [...(w.researchLots ?? []), { id, product, level, least: Math.max(1, Math.ceil(K.research.auctionFloor * salvageOf(c, pointsOf(level) / 100, week))), closes: c.tick + K.research.auctionTicks + (inWeek ? 0 : 1) }];
    }
  }
  forgetResearchTrade(c);
  releaseResearch(c);
}
/** Clears what a company had to do with buying and selling research, and its record of what it spent. */
export function forgetResearchTrade(c: GameState): void { delete c.researchBook; delete c.researchSpent; delete c.researchOffers; delete c.researchBids; delete c.researchNews; }
/** Offers an amount for a lot, in cents, in place of what we offered before. Null withdraws it. Nobody else ever sees it, and no money is held: it has to be there when the auction closes. */
export function bidResearch(s: GameState, lot: number, cents: number | null): Result {
  const bad = badNumber(lot) ?? orNull(badCents)(cents) ?? outside(s);
  if (bad) return bad;
  const up = lotsOf(s).find((x) => x.id === lot);
  if (!up) return 'This auction is over';
  const bids = { ...s.researchBids }, cash = cents === null ? null : Math.round(cents);
  if (cash === null) delete bids[lot];
  else {
    if (cash < up.least) return `The lowest bid is ${usd(up.least)}`;
    const refused = noBetter(s, up.product, up.level);
    if (refused) return refused;
    if (bids[lot]?.cash !== cash) bids[lot] = { cash, at: s.tick };
  }
  if (Object.keys(bids).length) s.researchBids = bids; else delete s.researchBids;
  return null;
}
/**
 * Before a week begins, and after the orders for it: closes the auctions whose time is up, one after another. The highest bid of a company that can pay it in
 * cash wins. Of equal ones it is the earlier, then the company's id, so it never matters in what order bids are looked at. Without a winner the research is gone.
 */
export function closeAuctions(w: World): void {
  const due = (w.researchLots ?? []).filter((x) => x.closes <= w.tick + 1).sort((a, b) => a.id - b.id), people = humansOf(w);
  for (const lot of due) {
    const name = nameOf(lot.product), bids = people.flatMap((c) => { const b = c.researchBids?.[lot.id]; return b && !c.frozen ? [{ c, ...b }] : []; })
      .sort((a, b) => b.cash - a.cash || a.at - b.at || (keyOf(a.c) < keyOf(b.c) ? -1 : 1));
    const fits = ({ c, cash }: { c: GameState; cash: number }): Result => noBetter(c, lot.product, lot.level) ?? (cash > c.ledger.cash ? 'The company did not have the cash when the auction closed' : null);
    const failed = new Map(bids.map((b) => [b.c, fits(b)])), won = bids.find((b) => failed.get(b.c) === null);
    w.researchLots = w.researchLots!.filter((x) => x !== lot);
    for (const c of people) if (c.researchBids?.[lot.id]) { const { [lot.id]: _, ...rest } = c.researchBids; if (Object.keys(rest).length) c.researchBids = rest; else delete c.researchBids; }
    for (const b of bids) if (b !== won) tell(b.c, { level: 'info', product: lot.product, amount: b.cash, text: `The auction for research on ${name} went to another bid`, note: failed.get(b.c) ? `${failed.get(b.c)}, so our bid did not count.` : 'Another company bid more, or bid the same before us. Nothing was paid.' });
    if (!won) continue;
    const { c, cash } = won, quality = lotQuality(lot);
    bookBought(c, lot.product, cash);
    if (w.gov) w.gov.researchSales = (w.gov.researchSales ?? 0) + cash;
    passResearch(w, lot.product, c, lot.level);
    noteDeal(c, { kind: 'research', tick: w.tick, buyer: keyOf(c), product: lot.product, price: cash, market: replacementCost(c, quality / 100), quality });
    tell(c, { level: 'info', product: lot.product, amount: cash, text: `We won the research on ${name}`, note: `Our bid was the highest. Our research on it is now ${quality} of 100, and the books carry it at what we paid.` });
  }
  if (w.researchLots && !w.researchLots.length) delete w.researchLots;
}
/** At the end of a week: what a company is told of its offers and bids, and of auctions that have just opened on what it makes or researches. */
export function researchNotes(w: World, c: GameState): void {
  if (c.researchNews) { c.exceptions.push(...c.researchNews); delete c.researchNews; }
  for (const lot of w.researchLots ?? []) {
    if (lot.closes - K.research.auctionTicks !== w.tick || noBetter(c, lot.product, lot.level) !== null || !worksOn(c).has(lot.product)) continue;
    c.exceptions.push({ level: 'info', role: 'CTO', product: lot.product, amount: lot.least, text: `Research on ${nameOf(lot.product)} is up for auction`, note: `The government sells research of ${lotQuality(lot)} of 100 from a company that ended. Bids are sealed and close in ${K.research.auctionTicks} weeks.` });
  }
}
/** The products a company makes, has researched or has a lab on: those it is shown research for sale on. */
export const worksOn = (c: GameState): Set<ProductId> => new Set(ALL_PRODUCT_IDS.filter((id) => canResearch(id) && (researchQuality(c, id) > 0 || c.facilities.some((f) => f.recipe === id || f.researching === id))));

// --- for the screens --------------------------------------------------------------------------------
/** Our research on a product as something to sell: what we ask, what the government would pay if the company ended now, what we paid for it, what of that is still in the books and how much of it is written off a week. */
export interface OwnResearch { ask: number | null; quality: number; worth: number; cost: number; book: number; weekly: number }
/** What is for sale on a product: another company's offer, or a lot of the government with our own bid. */
export interface ResearchForSale { offers: (ResearchOffer & { product: ProductId })[]; lots: { id: number; product: ProductId; quality: number; least: number; weeksLeft: number; bid: number | null }[] }
/** All of our research, by product. Changes nothing. */
export function ownResearch(c: GameState): ByProduct<OwnResearch> {
  const worth = new Map(researchWorths(c).map((x) => [x.id, x.cents])), out: ByProduct<OwnResearch> = {};
  for (const id of ALL_PRODUCT_IDS) {
    const quality = researchQuality(c, id), book = c.researchBook?.[id];
    if (quality > 0 || book || c.researchOffers?.[id] !== undefined) out[id] = { ask: c.researchOffers?.[id] ?? null, quality, worth: worth.get(id) ?? 0, cost: book?.cost ?? 0, book: book?.book ?? 0, weekly: book ? weekOff(book) : 0 };
  }
  return out;
}
/** Whether there is anything of this to show: research of our own, or research for sale on what we work on. */
export function canTradeResearch(c: GameState): boolean { const x = researchForSale(c); return x.offers.length + x.lots.length > 0 || Object.keys(ownResearch(c)).length > 0; }
/** What others sell on the products we work on, and every lot we have bid for. Changes nothing. */
export function researchForSale(c: GameState): ResearchForSale {
  const ids = worksOn(c), bids = c.researchBids ?? {};
  return {
    offers: inOrder(Object.fromEntries([...ids].map((id) => [id, 1]))).flatMap((product) => researchOffers(c, product).map((o) => ({ product, ...o }))),
    lots: lotsOf(c).filter((x) => ids.has(x.product) || bids[x.id]).map((x) => ({ id: x.id, product: x.product, quality: lotQuality(x), least: x.least, weeksLeft: x.closes - c.tick, bid: bids[x.id]?.cash ?? null })).sort((a, b) => a.weeksLeft - b.weeksLeft || a.id - b.id),
  };
}

// --- a takeover -------------------------------------------------------------------------------------
/**
 * The bought research that comes along in a takeover, by product: only where the bought company's level is the higher of the two. What the buyer had paid for
 * research that is now replaced is written off, and what the other had spent on it comes along too. Called before the levels are joined.
 */
export function joinBoughtResearch(buyer: GameState, target: GameState): { id: ProductId; cost: number; book: number }[] {
  const better = inOrder(target.research).filter((id) => levelOnReturn(target.research![id]!) > (buyer.research?.[id] ?? 0));
  for (const id of better) { writeOffBought(buyer, id); spentOnResearch(buyer, id, target.researchSpent?.[id] ?? 0); }
  return better.flatMap((id) => { const x = target.researchBook?.[id]; return x ? [{ id, ...x }] : []; });
}
