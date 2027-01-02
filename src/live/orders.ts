/** Orders in plain words: "Ask price for Bread: +4%". */
import { buildingName, gradeAt, industryName, productName, upgradeName } from './catalog.ts';
import { units } from '../stock/parts.tsx';
import type { Args, Order, PlayerView } from './types.ts';
import { clean, count, money, pct, price, rate, shares } from './format.ts';

/** Whether a waiting order made it: such an id counts until the week runs, and names nothing after that. */
const made = (id: unknown): boolean => typeof id === 'number' && id >= 1e12;
/** The buildings seen so far, by company and id. The view has the waiting orders carried out, so a building that is being sold is not in it any more. */
const seen = new Map<string, string>();
/** The same for surveys, which leave the view once they are reviewed. */
const surveys = new Map<string, { product: string; city: number }>();
type Land = PlayerView['me']['land'];
const surveysOf = (l: Land): (Land['searching'][number] | Land['found'][number])[] => [...l.searching, ...l.found];
export function remember(v: PlayerView): void {
  for (const f of v.me.facilities) seen.set(`${v.me.company.id} ${f.id}`, f.recipe);
  for (const x of surveysOf(v.me.land)) surveys.set(`${v.me.company.id} ${x.id}`, x);
}
/** Looks things up by the ids that orders carry. What is not found keeps its id, so that two orders can still be told apart. */
const namer = (v: PlayerView) => {
  const building = (id: unknown): string => buildingName(String(id)), city = (id: unknown): string => v.cities.find((c) => c.id === id)?.name ?? `city ${id}`;
  return {
    product: (id: unknown): string => productName(String(id)), building, city,
    /** One of the player's own buildings. The city is named when there are several of the kind. */
    site(id: unknown): string {
      const all = v.me.facilities, f = all.find((x) => x.id === id);
      return f ? building(f.recipe) + (all.filter((x) => x.recipe === f.recipe).length > 1 ? `, ${city(f.city)}` : '') : made(id) ? 'a new building' : seen.has(`${v.me.company.id} ${id}`) ? building(seen.get(`${v.me.company.id} ${id}`)) : `building ${id}`;
    },
    survey(id: unknown): string | null { const x = surveysOf(v.me.land).find((y) => y.id === id) ?? surveys.get(`${v.me.company.id} ${id}`); return x ? `${productName(x.product)} in ${city(x.city)}` : null; },
    district: (at: unknown, id: unknown): string => v.cities.find((c) => c.id === at)?.districts.find((d) => d.id === id)?.name ?? String(id),
    lot(id: unknown): string { const x = v.me.researchSale.lots.find((y) => y.id === id); return x ? ` on ${productName(x.product)}` : ''; },
    company: (id: unknown): string => v.companies.find((c) => c.id === id)?.name ?? `company ${id}`,
    plot(id: unknown): string { const h = v.me.land.holdings.find((x) => x.use.kind === 'empty' && x.use.id === id); return h ? `${h.districtName}, ${h.cityName}` : made(id) ? 'new land' : `plot ${id}`; },
  };
};
type Names = ReturnType<typeof namer>;
type Say = (a: Args, n: Names) => string;

const n = (x: unknown): number => (typeof x === 'number' ? x : NaN);
const cash = (x: unknown): string => money(n(x)), share = (x: unknown): string => clean(pct(n(x), 1, true)), onOff = (x: unknown): string => (x ? 'on' : 'off');
const part = (x: unknown): string => clean(pct(n(x))), weeks = (x: unknown): string => `${n(x)} week${n(x) === 1 ? '' : 's'}`, whole = (x: unknown): string => count(n(x));
/** What is set at once in one order: only the parts that were sent. */
const parts = (...of: [sent: unknown, text: () => string][]): string => of.filter(([sent]) => sent !== undefined).map(([, text]) => text()).join(', ') || 'no change';
/** A limit that can be taken off with null. */
const limit = (x: unknown, text: (x: unknown) => string): string => (x === null ? 'none' : text(x));
const rented = (x: unknown): string => (x === 'rent' ? ', rented land' : x === 'buy' ? ', bought land' : '');
const portName = (kind: unknown): string => (kind === 'port' ? 'port' : 'airfield');

/** The main terms of a standing order for bonds. */
const buying = (o: Args): string => `${rate(n(o?.minCouponBp) / 1e4)} or more, ${gradeAt(n(o?.worstGrade))} or better, up to ${cash(o?.limit)} in all`;

const PHRASES: Record<string, Say> = {
  build: (a, k) => `Build: ${k.building(a.recipe)}${a.city === undefined ? '' : ` in ${k.city(a.city)}`}${rented(a.tenure)}`,
  upgrade: (a, k) => `Add a level: ${k.site(a.id)}`,
  switchProduct: (a, k) => `Change product: ${k.site(a.id)} to ${k.product(a.product)}${a.route === 'pay' ? ', pay tooling' : a.route === 'close' ? ', close for retooling' : ''}`,
  automate: (a, k) => `Automate further: ${k.site(a.id)}`,
  addFeature: (a, k) => `Upgrade for ${k.site(a.id)}: ${upgradeName(String(a.feature))}`,
  removeFeature: (a, k) => `Take out of ${k.site(a.id)}: ${upgradeName(String(a.feature))}`,
  divest: (a, k) => `Sell building: ${k.site(a.id)}${n(a.count) > 1 ? `, ${whole(a.count)} of them` : ''}`,
  configure: (a, k) => `${k.site(a.id)}: ${parts([a.paused, () => (a.paused ? 'pause' : 'start again')], [a.staffPct, () => `staffing ${n(a.staffPct)}%`], [a.stance, () => `pay ${a.stance}`], [a.maintFloor, () => `upkeep ${part(a.maintFloor)}`], [a.useOptional, () => `optional inputs ${onOff(a.useOptional)}`])}`,
  setSoilCare: (a, k) => `Soil care at ${k.site(a.id)}: ${parts([a.floor, () => `keep at ${part(a.floor)}`], [a.cap, () => `most a week ${limit(a.cap, cash)}`], [a.winterFallow, () => `winter rest ${onOff(a.winterFallow)}`])}`,
  prospect: (a, k) => `Search for a new deposit: ${k.site(a.id)}`,
  setResearch: (a, k) => `Research at ${k.site(a.id)}: ${a.product === null ? 'none' : k.product(a.product)}`,
  setClearance: (a, k) => `Clearance at ${k.site(a.id)}: ${a.minQuality === null || n(a.minQuality) === 0 ? 'none' : `goods under quality ${whole(a.minQuality)}`}`,
  setRoyalty: (a, k) => `License on our research on ${k.product(a.product)}: ${a.cents === null ? 'none offered' : `${price(n(a.cents))} a unit`}`,
  setLicenceLimits: (a, k) => `Licenses for ${k.product(a.product)}: ${parts([a.maxRoyalty, () => `highest royalty ${limit(a.maxRoyalty, (x) => price(n(x)))}`], [a.minQuality, () => `lowest research quality ${limit(a.minQuality, whole)}`])}`,
  offerResearch: (a, k) => `Our research on ${k.product(a.product)}: ${a.cents === null ? 'not for sale' : `for sale at ${cash(a.cents)}`}`,
  buyResearch: (a, k) => `Buy research on ${k.product(a.product)} from ${k.company(a.seller)} for ${cash(a.price)}`,
  bidResearch: (a, k) => `Bid for research${k.lot(a.lot)}: ${a.cents === null ? 'withdrawn' : cash(a.cents)}`,
  setPeaker: (a, k) => `Extra output at ${k.site(a.id)}: ${a.on ? (a.minPrice === undefined ? 'on' : `from a price of ${price(n(a.minPrice))}`) : 'off'}`,
  setSaas: (a, k) => `Rented software at ${k.site(a.id)}: up to ${n(a.pct)}%`,
  setMachineWant: (a, k) => `Machines at ${k.site(a.id)}: ${whole(a.want)}`,
  setMachineLimits: (a, k) => `Machine limits at ${k.site(a.id)}: ${parts([a.minQ, () => `least quality ${limit(a.minQ, whole)}`], [a.maxPrice, () => `most paid ${limit(a.maxPrice, cash)}`])}`,
  setReplaceBelow: (a, k) => `Replace machines at ${k.site(a.id)}: ${a.q === null ? 'the usual rule' : n(a.q) === 0 ? 'never by itself' : `below quality ${whole(a.q)}`}`,
  replaceMachines: (a, k) => `Replace machines now at ${k.site(a.id)}: ${whole(a.count)}`,
  sellMachine: (a, k) => `Sell ${n(a.count) > 1 ? `${whole(a.count)} machines` : 'a machine'}: ${k.site(a.id)}`,
  listMachines: (a, k) => `List ${n(a.count) > 1 ? `${whole(a.count)} machines` : 'a machine'} on the market: ${k.site(a.id)}`,
  unlistMachines: (a, k) => `Take listed machines back: ${k.site(a.id)}`,
  sellListedNow: () => 'Sell listed machines at once',
  setAskOffset: (a, k) => `Ask price for ${k.product(a.product)}: ${share(a.offset)}`,
  setAskPrice: (a, k) => `Ask price for ${k.product(a.product)}: ${a.price === null ? 'follow the market' : `fixed at ${price(n(a.price))}`}`,
  setCityAskOffset: (a, k) => `Ask price for ${k.product(a.product)} in ${k.city(a.city)}: ${a.offset === null ? 'same as elsewhere' : share(a.offset)}`,
  setStockWeeks: (a, k) => `Unsold stock of ${k.product(a.product)}: hold ${weeks(a.weeks)}`,
  setShelf: (a, k) => `Shelf price for ${k.product(a.good)}: ${parts([a.price ?? undefined, () => `fixed at ${price(n(a.price))}`], [a.markup ?? undefined, () => `${share(a.markup)} on cost`]).replace('no change', 'follow the market')}`,
  setMarketing: (a, k) => `Ads for ${k.product(a.good)}: ${cash(a.weeklyCents)} a week`,
  setDirect: (a, k) => `${k.product(a.good)} straight to homes: ${parts([a.on, () => onOff(a.on)], [a.markup, () => `${share(a.markup)} on our price`])}`,
  setSell: (a, k) => `${k.product(a.product)}: ${a.sell ? 'sell it' : 'keep it for our own use'}`,
  setAllowImport: (a, k) => `Imports of ${k.product(a.product)}: ${a.allow ? 'allowed' : 'not allowed'}`,
  setParWeeks: (a, k) => `Supplies for ${k.building(a.recipe)}: keep ${weeks(a.weeks)}`,
  setStockTarget: (a, k) => `Stock of ${k.product(a.good)}, ${k.product(a.user)}: ${a.min === a.max ? `top up to ${units(n(a.max))} every week` : `when below ${units(n(a.min))}, buy up to ${units(n(a.max))}`}`,
  setStockAuto: (a) => `Automatic stocking: ${onOff(a.on)}`,
  setBuyLimit: (a, k) => `Buying ${k.product(a.input)} for ${k.building(a.recipe)}: ${parts([a.maxPrice, () => `most paid ${limit(a.maxPrice, (x) => price(n(x)))}`], [a.minQ, () => `least quality ${limit(a.minQ, whole)}`])}`,
  buyPlot: (a, k) => `Take land: ${k.district(a.city, a.district)}, ${k.city(a.city)}${rented(a.tenure)}`,
  sellPlot: (a, k) => `Give up land: ${k.plot(a.id)}`,
  askForPlot: (a, k) => `Land on offer, ${k.plot(a.id)}: ${a.price === null ? 'take it off the list' : cash(a.price)}`,
  buyOffer: () => 'Buy land that is on offer',
  surveyLand: (a, k) => `Survey for ${k.product(a.id)} in ${k.city(a.city)}${n(a.plots) > 1 ? `: ${whole(a.plots)} plots` : ''}`,
  reviewSurvey: (a) => { const took = Array.isArray(a.takes) ? a.takes.length : 0; return `Survey review: ${took ? `take ${whole(took)}, pass on the rest` : 'pass on all finds'}`; },
  takeListed: (a) => `Take land with a find${rented(a.tenure)}`,
  openTerminal: (a, k) => `Build ${a.kind === 'port' ? 'a' : 'an'} ${portName(a.kind)}: ${k.city(a.city)}`,
  expandTerminal: () => 'Enlarge a port or airfield',
  closeTerminal: () => 'Close a port or airfield',
  openLane: (a, k) => `Open ${a.mode === 'sea' ? 'a sea' : 'an air'} route: ${k.city(a.a)} to ${k.city(a.b)}`,
  closeLane: () => 'Close a freight route',
  borrow: (a) => `Borrow on the credit line: ${cash(a.amount)}`,
  repay: (a) => `Pay back the credit line: ${cash(a.amount)}`,
  setAutoCredit: (a) => `Credit line for the weekly automatic buying: ${a.cents === null ? 'all of it' : n(a.cents) === 0 ? 'none of it' : `up to ${cash(a.cents)}`}`,
  payTaxes: () => 'Pay the taxes that are due',
  inject: (a) => `Put your own cash into the company: ${cash(a.amount)}`,
  payDividend: (a) => `Pay a dividend: ${cash(a.amount)}`,
  repayTakeoverLoan: (a) => `Pay back the takeover loan: ${cash(a.amount)}`,
  repayAbsenceLoan: (a) => `Pay back the government absence loan: ${cash(a.amount)}`,
  issueBond: (a) => `Offer a bond: ${cash(a.face)} at ${pct(n(a.couponBp) / 1e4, 2)} a year`,
  withdrawOffer: () => 'Withdraw a bond offer',
  callBond: () => 'Pay a bond back early',
  sellHeldBond: (a) => `Sell a bond the company holds: ${cash(a.face)}`,
  setBondOrder: (a) => (a.order === null ? 'Automatic bond buying: off' : `Automatic bond buying: ${buying(a.order as Args)}`),
  goPublic: (a) => `Go public: ${shares(n(a.newShares))} new shares${n(a.founderShares) > 0 ? ` and ${shares(n(a.founderShares))} of your own` : ''}`,
  followOn: (a) => `Sell new shares: ${shares(n(a.n))}`,
  sellFounderShares: (a) => `Sell your own shares in the company: ${shares(n(a.n))}`,
  buyback: (a) => `Buy back shares: ${shares(n(a.n))}${n(a.premium) > 0 ? ` at ${part(a.premium)} above the price` : ''}`,
  renameCompany: (a) => `Rename the company: ${a.name}`,
  enroll: (a) => `Take a course: ${industryName(String(a.domain))}`,
  setExecLevel: (a) => (n(a.level) === 0 ? `Let the ${a.role} go` : `Bring the ${a.role} to level ${n(a.level)}`),
  resetCompany: (a) => `Close the company and start a new one${n(a.give) > 0 ? `, giving up ${part(a.give)} of the cash` : ''}`,
  wipeAccount: () => 'Wipe everything and start over',
  finishNow: (a, k) => { const what = a.kind === 'survey' ? k.survey(a.id) : null; return what ? `Finish the survey for ${what} now` : a.kind === 'survey' ? 'Finish a land survey at once' : 'Finish a building at once'; },
  sourceNow: () => 'Buy supplies at once',
  buyShares: (a, k) => `Buy shares of ${k.company(a.key)}: ${shares(n(a.n))}`,
  sellShares: (a, k) => `Sell shares of ${k.company(a.key)}: ${shares(n(a.n))}`,
  buyBond: (a) => `Buy a bond: ${cash(a.face)}`,
  sellBond: (a) => `Sell a bond: ${cash(a.face)}`,
};
/** For an order this version of the app has no words for: its name taken apart, and the first plain value. */
function unknown(name: string, args: Args): string {
  const words = name.replace(/([A-Z])/g, (c) => ` ${c.toLowerCase()}`).trim(), first = Object.values(args).find((v) => typeof v === 'string' || typeof v === 'number');
  return words[0].toUpperCase() + words.slice(1) + (first === undefined ? '' : `: ${first}`);
}
/** What a purchase may draw on the credit line, for every order that can say so. */
const onCredit = (a: Args): string => (n(a.credit) > 0 ? `, up to ${cash(a.credit)} from the credit line` : '');
export const orderText = (name: string, args: Args, v: PlayerView): string => (Object.hasOwn(PHRASES, name) ? PHRASES[name](args, namer(v)) + onCredit(args) : unknown(name, args));
export const hasPhrase = (name: string): boolean => Object.hasOwn(PHRASES, name);

/** What became of an order that waits no longer. */
export const resultText = (o: Order): string => (o.status === 'applied' ? `Done in week ${o.week}` : o.status === 'cancelled' ? 'Cancelled' : o.status === 'replaced' ? 'A later order took its place' : `Refused in week ${o.week}: ${o.reason ?? 'no reason was given'}`);
