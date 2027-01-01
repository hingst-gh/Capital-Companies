/**
 * What a company does with land: takes it by buying or renting, gives it back, and pays for holding it. Land is bought from and
 * sold to the city, which keeps running totals of both, so every cent that leaves a company's cash can be traced.
 */
import type { DistrictId } from '../data/cities.ts';
import { K } from '../data/constants.ts';
import { DISTRICT_IDS, LAND, landUnits, roundUnits } from '../data/land.ts';
import { blockRent, districtOf, landValue, quoteLand, saleProceeds, terminalRent, weeklyRent } from './districts.ts';
import { keyOf } from './credit.ts';
import { noteDeal } from './deals.ts';
import { post } from './ledger.ts';
import { badPaying, pay, shortOf } from './paying.ts';
import type { Paying } from './paying.ts';
import { takeLandOfferId, worldOf } from './realm.ts';
import { terminalLevels, terminalsOf } from './routes.ts';
import { sitePnlOf } from './state.ts';
import type { Facility, GameState, LandHolding, Plot, Tenure } from './state.ts';
import { badCents, badCity, badNumber, badTenure } from './validate.ts';

const dollars = (cents: number): string => `$${Math.round(cents / 100).toLocaleString()}`;
/** Why land cannot be taken this way here, or null when it can. */
export function landError(s: GameState, city: number, district: DistrictId, tenure: Tenure): string | null {
  const wrong = badCity(s, city) ?? badTenure(tenure);
  if (wrong) return wrong;
  if (!DISTRICT_IDS.includes(district) || !districtOf(s, city, district)) return 'This city has no such district';
  if (tenure === 'buy' ? !LAND.allowBuy : !LAND.allowRent) return tenure === 'buy' ? 'Land can only be rented' : 'Land can only be bought';
  return null;
}

/** Changes the count of land in use at once; the weekly recount settles it. */
function noteUse(s: GameState, city: number, district: DistrictId, units: number): void {
  const d = districtOf(s, city, district);
  if (d) d.used = Math.max(0, roundUnits(d.used + units));
}
/** A gain or loss on land is part of the year's taxable profit, though it is booked between two weeks. */
function bookLandSale(s: GameState, cost: number, proceeds: number): void {
  post(s.ledger, { cash: proceeds, land: -cost, disposal: cost - proceeds }, s.cf, 'investing');
  s.tax.ytdPretax += proceeds - cost;
  if (s.gov) s.gov.landBuybacks = (s.gov.landBuybacks ?? 0) + proceeds;
}

/**
 * Expenses what is still held of a survey's fee once nothing will come of it. During the week's close the profit is counted from
 * the books; at any other time it has to be taken off the year's taxable profit here.
 */
export function writeOffFee(s: GameState, x: { fee?: number } | undefined, inClose = false): void {
  if (!x?.fee) return;
  post(s.ledger, { sga: x.fee, surveys: -x.fee });
  if (!inClose) s.tax.ytdPretax -= x.fee;
  delete x.fee;
}

/** Takes land for a company, onto an existing holding if one is given. The money must already be there (see `pay`). */
export function takeLand(s: GameState, city: number, district: DistrictId, units: number, tenure: Tenure, onto?: LandHolding): LandHolding {
  const h = onto ?? { district, owned: 0, cost: 0, rented: 0, rent: 0 };
  units = roundUnits(units);
  if (units <= 0) return h;
  const q = quoteLand(s, city, district, units);
  if (tenure === 'buy') {
    post(s.ledger, { land: q.cost, cash: -q.cost }, s.cf, 'investing');
    if (s.gov) s.gov.landSales = (s.gov.landSales ?? 0) + q.cost;
    h.owned = roundUnits(h.owned + units); h.cost += q.cost;
  } else {
    // One lease for the whole holding: what was rented before keeps its rent, the rest comes in at today's.
    h.rent = Math.round((h.rent * h.rented + q.rent * units) / (h.rented + units));
    h.rented = roundUnits(h.rented + units);
  }
  noteUse(s, city, district, units);
  return h;
}
/** Sells this many bought units of a holding. The cost leaves in proportion; the last sale takes what is left. */
function sellUnits(s: GameState, city: number, h: LandHolding, units: number): number {
  units = Math.min(roundUnits(units), h.owned);
  if (units <= 0) return 0;
  const proceeds = Math.round((saleProceeds(landValue(s, city, h)) * units) / h.owned);
  const cost = units >= h.owned ? h.cost : Math.round((h.cost * units) / h.owned);
  bookLandSale(s, cost, proceeds);
  h.owned = roundUnits(h.owned - units); h.cost -= cost;
  noteUse(s, city, h.district, -units);
  return proceeds;
}
/** Ends this many units of a lease. It costs nothing. */
function endLease(s: GameState, city: number, h: LandHolding, units: number): void {
  units = Math.min(roundUnits(units), h.rented);
  if (units <= 0) return;
  h.rented = roundUnits(h.rented - units);
  if (h.rented <= 0) h.rent = 0;
  noteUse(s, city, h.district, -units);
}
/** Gives a whole holding back: sells what was bought, ends the lease on the rest. Returns what the sale paid. */
export function releaseLand(s: GameState, city: number, h: LandHolding | undefined): number {
  if (!h) return 0;
  const got = sellUnits(s, city, h, h.owned);
  endLease(s, city, h, h.rented);
  return got;
}

/** How a building's next piece of land would be taken: as it holds what it has, unless that way is switched off. */
export function growTenure(f: Facility): Tenure {
  const want: Tenure = f.land && f.land.owned <= 0 && f.land.rented > 0 ? 'rent' : 'buy';
  return want === 'buy' ? (LAND.allowBuy ? 'buy' : 'rent') : LAND.allowRent ? 'rent' : 'buy';
}
/** Units one more level needs. */
function growUnits(f: Facility): number { return roundUnits(landUnits(f.recipe, f.level + 1) - landUnits(f.recipe, f.level)); }
/** Cents the land for one more level costs today: nothing when it is rented. */
export function upgradeLandCost(s: GameState, f: Facility): number {
  return f.land && growTenure(f) === 'buy' ? quoteLand(s, f.city ?? 0, f.land.district, growUnits(f)).cost : 0;
}
/** Adds the land one more level needs, in the building's own district. */
export function growLand(s: GameState, f: Facility): void {
  if (!f.land) return;
  takeLand(s, f.city ?? 0, f.land.district, growUnits(f), growTenure(f), f.land);
}

/** Takes an empty piece of land, to build on later. */
export function buyPlot(s: GameState, city: number, district: DistrictId, units: number, tenure: Tenure = 'buy', opts: Paying = {}): string | null {
  const wrong = badCity(s, city) ?? badNumber(units) ?? badPaying(opts);
  if (wrong) return wrong;
  const bad = landError(s, city, district, tenure);
  if (bad) return bad;
  units = roundUnits(units);
  if (!Number.isFinite(units) || units < LAND.minUnits) return `The smallest piece of land is ${LAND.minUnits} units`;
  const { cost } = quoteLand(s, city, district, units);
  // Renting costs nothing today, so only its size stops an endless lease.
  if (tenure === 'rent' && badCents(cost)) return 'That is more land than anyone can rent';
  const refused = tenure === 'rent' ? null : Number.isSafeInteger(cost) ? pay(s, cost, opts.credit) : shortOf(cost);
  if (refused) return refused;
  const land = takeLand(s, city, district, units, tenure);
  s.nextPlotId ??= 1;
  (s.plots ??= []).push({ ...land, id: s.nextPlotId++, city, since: s.tick });
  return null;
}
/** Sells an empty piece of land, or ends its lease. */
export function sellPlot(s: GameState, id: number): string | null {
  const p = s.plots?.find((x) => x.id === id);
  if (!p) return 'No such plot';
  writeOffFee(s, p.find);
  releaseLand(s, p.city, p);
  s.plots = s.plots!.filter((x) => x !== p);
  return null;
}
/** Why an empty plot cannot be put on the public list at this price, or taken off it with null; or null. Only bought land can be sold on. */
export function askRefusal(s: GameState, id: number, price: number | null): string | null {
  const p = s.plots?.find((x) => x.id === id);
  if (!p) return 'No such plot';
  if (price === null) return null;
  const wrong = badCents(price);
  if (wrong) return wrong;
  if (p.owned <= 0 || p.rented > 0) return 'Rented land cannot be sold on';
  return Number.isSafeInteger(price) && price > 0 ? null : 'Enter a price';
}
/** Asks a price for an empty plot on the public list, or takes it off with null. */
export function askForPlot(s: GameState, id: number, price: number | null): string | null {
  const refused = askRefusal(s, id, price);
  if (refused) return refused;
  const p = s.plots!.find((x) => x.id === id)!;
  if (price === null) { delete p.ask; delete p.offerId; return null; }
  // An order to buy that waits for the old price must not find the new one.
  if (p.ask !== price) p.offerId = takeLandOfferId(worldOf(s));
  p.ask = price;
  return null;
}
/**
 * One company buys another's empty plot at the price asked: the same cents leave the one and reach the other. What was found
 * there goes with the land. Whoever sold the plot to its present owner cannot have it back for less than that owner paid; anyone
 * else can buy it at any price. The year until idle land returns to the city runs on, so passing a plot around does not save it.
 */
export function buyFromCompany(buyer: GameState, seller: GameState, plotId: number, opts: Paying = {}): string | null {
  const bad = badPaying(opts);
  if (bad) return bad;
  const p = seller.plots?.find((x) => x.id === plotId);
  if (!p || p.ask === undefined) return 'No longer for sale';
  if (buyer === seller) return 'This land is already yours';
  const price = p.ask;
  if (p.from === keyOf(buyer) && price < (p.paid ?? 0)) return `You sold them this land for ${dollars(p.paid!)}, so you cannot buy it back for less`;
  const refused = pay(buyer, price, opts.credit);
  if (refused) return refused;
  if (!buyer.ai && !seller.ai) noteDeal(buyer, { kind: 'land', tick: buyer.tick, seller: keyOf(seller), buyer: keyOf(buyer), city: p.city, district: p.district, units: p.owned, price, market: landValue(seller, p.city, p) });
  const fee = p.find?.fee ?? 0, gain = price - p.cost - fee;
  post(seller.ledger, { cash: price, land: -p.cost, surveys: -fee, disposal: -gain }, seller.cf, 'investing');
  seller.tax.ytdPretax += gain;
  seller.plots = seller.plots!.filter((x) => x !== p);
  post(buyer.ledger, { land: price, cash: -price }, buyer.cf, 'investing');
  buyer.nextPlotId ??= 1;
  const { ask: _ask, offerId: _offer, from: _from, paid: _paid, find, ...land } = p;
  (buyer.plots ??= []).push({ ...land, id: buyer.nextPlotId++, cost: price, from: keyOf(seller), paid: price, ...(find ? { find: { recipe: find.recipe, grade: find.grade, ...(find.reserve === undefined ? {} : { reserve: find.reserve }) } } : {}) });
  return null;
}
/** Cents a building on this plot would still have to pay for land it lacks. Surplus land is not counted. */
export function plotShortfall(s: GameState, p: Plot, need: number, tenure: Tenure): number {
  const lack = roundUnits(need - p.owned - p.rented);
  return lack > 0 && tenure === 'buy' ? quoteLand(s, p.city, p.district, lack).cost : 0;
}
/** Turns a plot into the land under a building: what is missing is taken, what is left over goes back, leased land first. */
export function settlePlot(s: GameState, p: Plot, need: number, tenure: Tenure): LandHolding {
  const lack = roundUnits(need - p.owned - p.rented);
  if (lack > 0) takeLand(s, p.city, p.district, lack, tenure, p);
  else if (lack < 0) {
    const off = Math.min(-lack, p.rented);
    endLease(s, p.city, p, off);
    sellUnits(s, p.city, p, roundUnits(-lack - off));
  }
  s.plots = s.plots!.filter((x) => x !== p);
  return { district: p.district, owned: p.owned, cost: p.cost, rented: p.rented, rent: p.rent };
}

/** The week's tax on leaving a plot idle: on what it is worth, or on the price paid to another company for it when that is higher. */
export function idleTax(s: GameState, p: Plot): number { return LAND.useIt ? Math.round(Math.max(p.paid ?? 0, landValue(s, p.city, p)) * LAND.holdingTax) : 0; }
/** The week's rent for the land under a company's ports and airfields. */
function terminalRents(s: GameState): number {
  let rent = 0;
  for (const t of terminalsOf(s)) {
    const r = t.land ? weeklyRent(t.land.rented, t.land.rent) : Math.round(terminalRent(s, t.kind, terminalLevels(t), t.city));
    rent += r;
    if (t.last) t.last.rent = r;
  }
  return rent;
}
function payRent(s: GameState, rent: number): void {
  if (rent <= 0) return;
  post(s.ledger, { rent, cash: -rent }, s.cf, 'operating');
  if (s.gov) s.gov.landRent = (s.gov.landRent ?? 0) + rent;
}
/** The part of `chargeLand` that a company pays while it stands still: others use what stands on it. */
export function chargeTerminalLand(s: GameState): void { payRent(s, terminalRents(s)); }
/** The week's cost of holding land: rent, property tax on empty land, and the tax on leaving it idle. Taxes accrue and take no cash. */
export function chargeLand(s: GameState): void {
  let rent = 0, tax = 0;
  for (const f of s.facilities) {
    const r = s.ai ? Math.round(blockRent(s, f.recipe, f.level, f.city ?? 0) * (f.count ?? 1)) : f.land ? weeklyRent(f.land.rented, f.land.rent) : 0;
    if (r <= 0) continue;
    rent += r;
    const site = sitePnlOf(f);
    site.rent = (site.rent ?? 0) + r;
  }
  rent += terminalRents(s);
  for (const p of s.plots ?? []) {
    rent += weeklyRent(p.rented, p.rent);
    tax += Math.round((p.cost * K.propertyTaxRate) / K.ticksPerYear) + idleTax(s, p);
  }
  payRent(s, rent);
  if (tax > 0) post(s.ledger, { propertyTax: tax, taxesPayable: -tax });
}
/** Land left empty for a year goes back to the city, which pays part of the lower of its cost and its worth. */
export function idleLandStep(s: GameState): void {
  if (!LAND.useIt || !s.plots?.length) return;
  for (const p of [...s.plots]) {
    const left = p.since + LAND.idleWeeks - s.tick;
    const place = `${p.district} land in ${s.cities?.[p.city]?.name ?? 'the city'}`;
    if (left <= 0) {
      const refund = Math.round(LAND.idleRefund * Math.min(p.cost, landValue(s, p.city, p)));
      writeOffFee(s, p.find);
      if (p.owned > 0) bookLandSale(s, p.cost, refund);
      noteUse(s, p.city, p.district, -(p.owned + p.rented));
      s.plots = s.plots.filter((x) => x !== p);
      s.exceptions.unshift({ level: 'bad', role: 'COO', amount: refund, text: `The city took back idle ${place}`, note: `Nothing was built on it for ${LAND.idleWeeks} weeks. The city paid ${Math.round(LAND.idleRefund * 100)}% of the lower of its cost and its worth.` });
    } else if (left <= K.ticksPerQuarter) {
      s.exceptions.push({ level: 'warn', role: 'COO', text: `Idle ${place} goes back to the city in ${left} wk`, note: 'Build on it or sell it before then. Until it is built on it carries a weekly tax.' });
    }
  }
}
