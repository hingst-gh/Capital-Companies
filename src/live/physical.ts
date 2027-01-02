/**
 * What the windows for buildings, land, freight and the first days list, made from the server's answers as in `consequences.ts`: every figure is one the
 * server gave, and "–" stands for one that it does not give. No React here.
 */
import { addedShare, buildingName, climateName, districtName, isLab, laborTier, productName, productOf, rules, unitOf, upgradeName, upgradeOf } from './catalog.ts';
import { GAP, list, moneyRows, of, row, you } from './consequences.ts';
import type { Item } from './consequences.ts';
import { area, clean, count, many, money, one, pct, price, qty, realTime, usd } from './format.ts';
import type { Figures } from './preview.ts';
import { added } from '../research/parts.tsx';
import type { OrderEffect, PlayerView } from './types.ts';
import type { Cell4 } from './ui.tsx';

type Me = PlayerView['me'];
type Site = Me['facilities'][number];
type Load = Me['company']['load'];
export type Tenure = 'buy' | 'rent';
const weeks = (n: number | undefined): string => (n === undefined ? GAP : many(n, 'week'));
type After = NonNullable<Figures<'build'>['complexity']>;
const load = (n: number | null): string => (n === null ? GAP : one(n).replace(/\.0$/, ''));
/** The load once what is built is open with its whole crew. `c` is null where the server cannot tell, and undefined from a server that never does: then only today's load is known. */
const loadRows = (c: After | null | undefined, now: Load): Item[] => (c ? [
  row('Complexity load afterwards', `${load(c.after)} of ${load(c.limit)}`, { tone: c.over ? 'bad' : undefined }), row('Admin drag', pct(c.dragAfter), { from: pct(c.dragBefore), tone: (c.dragAfter ?? 0) > (c.dragBefore ?? 0) ? (c.over ? 'bad' : 'amber') : 'good' }),
  row('Admin cost a week', usd(c.adminAfter), { from: usd(c.adminBefore) }),
] : [row('Complexity load', GAP, { from: `${count(now.total)} of ${one(now.cap)}` })]);
/** The warning that something takes the company past what its founder can run. It can be ordered all the same. */
export const overLimit = (c: After | null | undefined): Item[] => (!c?.over ? [] : [{
  note: (c.before ?? 0) > (c.limit ?? 0) ? 'The company is past its limit, and this takes it further.' : 'This takes the company past its limit.', bad: true,
  text: `Its complexity load would be ${load(c.after)}, and ${load(c.limit)} is the most it can run well. Admin drag goes from ${pct(c.dragBefore)} to ${pct(c.dragAfter)} of all wages, and work takes longer. You can still go ahead.`,
}]);
/** Land that stays empty. Nothing when the world has no such rule. */
const emptyRow = (left?: number | null): Item | null => { const R = rules()?.land, n = left ?? R?.idleWeeks; return R?.useIt && n !== undefined ? row('Left empty, it goes back to the city in', many(n, 'week'), { tone: 'amber' }) : null; };

// --- a new building -------------------------------------------------------------------------
export const supplyText = (room: number | null): string => (room === null ? GAP : room > 0.005 ? `${pct(room, 0)} short` : room < -0.005 ? `${pct(-room, 0)} over` : 'in balance');
/** The same where the server gives only quarters, as one private company makes all or most of it. */
export const supplyAbout = (room: number | null, rough: boolean | undefined): string => (!rough ? supplyText(room) : room === null ? 'not known' : room > 0.005 ? `~${pct(room, 0)} short` : room < -0.005 ? `~${pct(-room, 0)} over` : 'enough made');
/** What can be made, and about what where it is in quarters. */
export const madeText = (x: { capacity: number | null; rough?: boolean } | null | undefined): string => (!x?.rough ? qty(x?.capacity ?? null) : x.capacity === null ? 'some' : x.capacity === 0 ? 'little' : `~${qty(x.capacity)}`);
/** Why what is made is not exact. */
export const ROUGH_MADE = '~ means about. Where the only other maker is a private company, what it can make is not public.';
/** What companies use, and about what where the part of one private company is rounded. */
export const usedText = (x: { business: number | null; roughNeed?: boolean }): string => (!x.roughNeed ? qty(x.business) : x.business ? `~${qty(x.business)}` : 'little');
const ROUGH_USED = '~ means about. Where the only other user is a private company, how much it uses is not public.';
/** The same where a figure can be rough for either reason. */
export const ROUGH_EITHER = '~ means about. Where the only other maker or user is a private company, its figures are not public.';
export const supplyTone = (room: number | null): string => (room === null ? '' : room > 0.05 ? 'good' : room < -0.25 ? 'bad' : '');
export const returnTone = (x: number | null): string => (x === null ? '' : x > 0.15 ? 'good' : x < 0 ? 'bad' : '');
const paidStrip = (p: Figures<'build'> | null): Cell4[] => [['Paid now', of(p, (x) => x.payNow, money), p && (p.landNow ?? 0) > 0 ? 'with land' : 'building'], ['Takes', of(rules(), (r) => p?.weeks ?? r.buildings.buildWeeks, (n) => `${n} wk`), 'to build']];
/** `lab`: it is one, also while the figures have not come. */
export function buildStrip(p: Figures<'build'> | null, lab = false): Cell4[] {
  const e = p?.estimate, tone = returnTone(e?.roic ?? null);
  if (lab || e?.lab) return [...paidStrip(p), ['Costs', money(e?.lab?.cost ?? null), 'a week'], ['Research', added(e?.lab?.research), 'a week']];
  return [...paidStrip(p), ['Profit', of(p, (x) => x.estimate.afterTax, money), 'a week'], ['Return', of(p, (x) => x.estimate.roic, pct), 'a year', '', tone]];
}
/** What it makes, and with how many people. */
export function makesText(recipe: string): string {
  const b = productOf(recipe)?.building;
  if (!b) return '';
  return b.lab ? `Researches one product of your choice with a normal crew of ${one(b.crew)} Employees. It makes nothing to sell. Research is a part of the quality of that product in all your buildings that make it.`
    : b.store ? `A store makes nothing of its own. It sells on ${b.sells.map(productName).join(', ')}, bought from any maker. The revenue below is the margin it keeps.`
    : `Makes ${productName(recipe)}: ${qty(b.output)} ${unitOf(recipe)} a week with a normal crew of ${one(b.crew)} Employees.`;
}
/** How that compares, after a figure. Nothing where too little is known of what is wanted. */
const compared = (room: number | null, rough: boolean): string => (room === null && rough ? '' : `: ${supplyAbout(room, rough)}`);
/** What is wanted of a product and what can be made already. */
export function demandText(p: Figures<'build'>, cityName: string): string {
  const hire = `Wage and people available to hire are for the ${laborTier(p.market.tier).toLowerCase()} labor this building hires.`;
  if (p.estimate.lab) return hire;
  const m = p.market, made = m.rough || p.cities.some((c) => c.rough), why = made && m.roughNeed ? `${ROUGH_EITHER} ` : made ? `${ROUGH_MADE} ` : m.roughNeed ? `${ROUGH_USED} ` : '', here = p.cities.find((c) => c.city === p.city), people = hire;
  return m.local ? `It cannot be shipped, so it sells only to households in ${cityName}. They want ${qty(here?.demand ?? null)} a week, and the buildings there can make ${madeText(here)}${compared(here?.room ?? null, !!here?.rough || m.roughNeed)}. ${why}${people}`
    : `Across the realm homes want ${qty(m.households)} a week and companies use ${usedText(m)}. All makers together can make ${madeText(m)}${compared(m.room, m.rough || m.roughNeed)}. ${why}${people}`;
}
/** `equip`: its normal machines are ordered with it, or not. `m` is what the order does to the money, with `credit` from the line. */
export function buildLines(p: Figures<'build'> | null, m: OrderEffect | null, o: { recipe: string; tenure: Tenure; equip: boolean; credit: number; load: Load; /** What a lab is to research, null while none is chosen. */ research?: string | null }): Item[] {
  // `opening` is there only for a new service whose customers build up, and not at all from a server that does not send it.
  const e = p?.estimate ?? null, fills = (e as { opening?: { weeks?: number | null } | null } | null)?.opening?.weeks, x = productOf(o.recipe)?.building.machine ?? null, minus = (n: number): string => usd(-n), lab = isLab(o.recipe);
  return list(
    { head: 'Weekly estimate' }, !lab && row('Revenue', of(e, (x) => x.weeklyRevenue, usd)), row(lab ? 'Supplies' : 'Materials', of(e, (x) => x.materials, minus)), row('Wages', of(e, (x) => x.wages, minus)),
    e && (e.freight ?? 0) > 0 && row('Freight to other cities', usd(-e.freight!)), row('Upkeep, depreciation, overhead, property tax', of(e, (x) => x.runningCosts, minus)), e && (e.rent ?? 0) > 0 && row('Land rent', usd(-e.rent!)),
    ...(lab ? [row('Costs in all, before tax', of(e?.lab ?? null, (x) => x.cost, usd), { kind: 'b' }), row(o.research ? `Adds to our research on ${productName(o.research)}` : 'Adds to our research', o.research ? of(e?.lab ?? null, (x) => x.research ?? null, (n) => `${added(n)} a week`) : 'choose a product', o.research ? { tone: 'good' } : { tone: 'amber' })]
      : [row('Profit after tax', of(e, (x) => x.afterTax, usd), { kind: 'b', tone: e && (e.afterTax ?? 0) < 0 ? 'bad' : 'good' }), row('Return on what it costs, a year', of(e, (x) => x.roic, pct))]),
    you(lab ? 'With a normal crew and all its supplies, at today\'s prices. Research is measured in points of 100, where 100 is the most advanced active company. A lab brings in no money by itself.' : "With a normal crew, at today's prices."),
    !!fills && you(`A new one gains customers over about ${many(fills, 'week')}. The figure above is once it is full.`),
    e?.demandLimited && you(p?.market.local === false ? "Companies would not buy a full building's output at the market price: what they order is shared with other makers and with our own buildings, those still being built or filling up too." : "Households there would not buy a full building's output at the market price."),
    e?.early && you(`Nobody else in the realm makes this yet. While you are the only maker it returns about ${pct(e.early.roic, 0)} a year. The figure above is what to expect once a competitor opens.`),
    { head: 'What it costs' }, row('Building, paid now', of(p, (x) => x.shell, usd)),
    row(o.tenure === 'rent' ? 'Land' : 'Land, paid now', o.tenure === 'rent' && !(p?.landNow) ? 'rented' : of(p, (x) => x.landNow, usd)), row('Paid now, in all', of(p, (x) => x.payNow, usd), { kind: 'b' }), ...moneyRows(m, o.credit),
    e && (e.stock ?? 0) > 0 && row('Goods on the shelves, bought as it opens', usd(e.stock)),
    x && row(`Machines, expected: ${count(x.normal)} × ${productName(x.product)}${e ? ` at Q${count(e.machineQ)}` : ''}`, of(e, (x) => x.machines, usd)),
    x ? you(o.equip ? "The machines are ordered right after the building, on top of its price. They are bought at a week's close once it is open, or sooner with Source Now. Their number, quality and most paid can be changed on the building's page."
      : "It goes up without machines and makes nothing until you set, on the building's page, how many it should hold.") : p && you('A farm runs on its land and has no machines to buy or repair.'),
    row('Opens', of(rules(), (r) => p?.weeks ?? r.buildings.buildWeeks, (n) => `${many(n, 'week')} after work starts`)), ...loadRows(p?.complexity, o.load),
  );
}

// --- what is done to a building -------------------------------------------------------------
/** `p` is null on a server without this preview, `m` is what the order does to the money. */
export const expandLines = (p: Figures<'expand'> | null, m: OrderEffect | null, f: Site, credit: number, load: Load): Item[] => list(
  ...overLimit(p?.complexity),
  row('Level', String(f.level + 1), { from: String(f.level), tone: 'good' }), row('Price, with the land it takes', p ? usd(p.cost) : of(f.costs, (c) => c.upgrade, usd), { kind: 'b' }), ...moneyRows(m, credit),
  row('Weeks it takes', p ? weeks(p.weeks) : GAP), ...loadRows(p?.complexity, load),
  you('The building closes for the work and makes nothing until it reopens. A larger one needs more machines and people to fill it: set the machines on this page.'),
);
export const automateLines = (p: Figures<'automate'> | null, m: OrderEffect | null, f: Site, credit: number, load: Load): Item[] => {
  const R = rules()?.buildings;
  return list(
    ...overLimit(p?.complexity), row('Automation', `${(f.automation ?? 0) + 1}${R ? ` of ${R.automationMaxLevel}` : ''}`, { from: String(f.automation ?? 0), tone: 'good' }), R && !f.upgrades.some((x) => x.id === 'controlStation') && row('Work hours a unit takes', `${clean(pct(-R.automationHoursCut))}`, { tone: 'good' }),
    row('Price', p ? usd(p.cost) : of(f.costs, (c) => c.automate, usd), { kind: 'b' }), ...moneyRows(m, credit), row('Weeks it takes', p ? weeks(p.weeks) : GAP), ...(p ? loadRows(p.complexity, load) : []), you('The building closes for the work and makes nothing until it reopens.'),
  );
};
/** `out` is the upgrade that makes room for it. */
export function upgradeLines(p: OrderEffect | null, f: Site, id: string, out: string | null, credit: number): Item[] {
  const u = upgradeOf(id), n = rules()?.buildings.featureWeeks;
  return list(
    u && you(u.blurb), row('Price', of(f.costs, (c) => c.features[id as keyof typeof c.features], usd), { kind: 'b' }), ...moneyRows(p, credit), row('It works after', weeks(n)), u && row('Added to the price of each expansion', clean(pct(addedShare(id, f.recipe)))),
    row('Upgrade slots used', `${f.upgrades.length + (out ? 0 : 1)} of ${count(f.upgradeSlots)}`),
    out && { note: `${upgradeName(out)} goes.`, text: 'It stops working at once, and what it cost is written off.' }, !out && you('The building stays open meanwhile.'),
  );
}
/** `p` is what the order does to the money: cash and debt stay, and the credit line can shrink with what the building is worth. */
export const removeLines = (p: OrderEffect | null, id: string): Item[] => list(
  upgradeOf(id) && you(upgradeOf(id)!.blurb), row('You get for it', usd(0), { kind: 'b' }), ...moneyRows(p, 0), row('It stops working', 'at once'), row('Its slot is free after', weeks(rules()?.buildings.featureWeeks)), { note: 'What it cost is written off.', text: 'That is a loss on the books, not cash.' },
);
/** `part`: how many of a block are sold, or null for all there is. */
export function divestLines(p: OrderEffect | null, f: Site, part: number | null): Item[] {
  const R = rules(), whole = part === null, find = f.ground?.deposit;
  return list(
    row('Sold', whole ? (f.count > 1 ? `all ${count(f.count)} buildings` : 'the whole building') : `${count(part)} of ${count(f.count)} buildings`), whole && row('It pays', usd(f.costs.sale), { kind: 'b' }), ...moneyRows(p, 0),
    whole && row('On the books, after depreciation, with its land', usd(f.book - f.accumDep + (f.land?.cost ?? 0))), (f.machines?.count ?? 0) > 0 && row('Machines', 'go with it, at their resale value'), !!f.land?.owned && row('Land', `goes back to the city${R ? `, less ${clean(pct(R.land.saleFee))}` : ''}`), !!f.land?.rented && row('Lease', 'ends'),
    find && row('Deposit', 'goes with it', { tone: 'amber' }), (f.crop?.qty ?? 0) > 0 && row('Crop in the ground', 'goes with it', { tone: 'amber' }), R && you(`A sale pays ${clean(pct(R.buildings.saleShare))} of what the building itself is worth. It cannot be taken back once the week has started.`),
  );
}
/** A number of machines: whole, unless it is a part of one. */
export const machinesText = (n: number | null): string => { const x = n === null ? GAP : one(n).replace('.0', ''); return `${x} machine${x === '1' ? '' : 's'}`; };
/** What the most worn `n` machines of a building are offered at on the market, and what a dealer pays for them at once. Null where the server does not say. */
export function sellOffer(groups: NonNullable<Site['machines']>['groups'], n: number): { n: number; quality: number | null; ask: number | null; tradeIn: number | null } {
  let left = n, q = 0, ask: number | null = 0, tradeIn: number | null = 0;
  for (const m of [...groups].sort((a, b) => a.q - b.q)) {
    const take = Math.min(m.n, left);
    if (take <= 1e-9) continue;
    left -= take; q += m.q * take;
    ask = ask === null || (m.ask ?? null) === null ? null : ask + Math.round(m.ask! * take); tradeIn = tradeIn === null || m.tradeIn === null ? null : tradeIn + Math.round(m.tradeIn * take);
  }
  const got = n - left;
  return got > 0 ? { n: got, quality: q / got, ask, tradeIn } : { n: 0, quality: null, ask: null, tradeIn: null };
}
type Listing = Me['usedMachines'][number];
export const sellListedLines = (p: OrderEffect | null, x: Listing): Item[] => list(
  row('A dealer pays', usd(x.tradeIn), { kind: 'b' }), row('Price asked on the market', usd(x.ask)), row('On the books', usd(x.book)), ...moneyRows(p, 0), you(`${machinesText(x.machines)} at Q${count(x.quality)}, listed for ${x.weeks} wk. Left on the market, they sell when a buyer takes them.`),
);
export const takeBackLines = (p: OrderEffect | null, o: Listing['into'][number], credit: number): Item[] => list(row('Freight', usd(o.freight), { kind: 'b' }), ...moneyRows(p, credit));
/** `usual`: what a search for this mineral finds on average today. */
export const searchLines = (p: OrderEffect | null, f: Site, credit: number, usual: { size: number | null; grade: number | null } | undefined): Item[] => list(
  row('The search costs', of(f.costs, (c) => c.search, usd), { kind: 'b' }), ...moneyRows(p, credit), row('The answer comes in', weeks(rules()?.buildings.searchWeeks)),
  row('Left of the deposit now', pct(f.ground?.deposit?.left ?? null, 0)), row('Its grade now', pct(f.ground?.deposit?.grade ?? null, 0)), usual && row('A find is on average', `${pct(usual.size, 0)} of a usual deposit, grade ${pct(usual.grade, 0)}`),
  { note: 'The find replaces the old deposit, better or worse.', text: 'What is left of the old one is given up then. Until then the mine works it.' },
);

// --- land -----------------------------------------------------------------------------------
export function surveyStrip(p: Figures<'survey'> | null, plots: number): Cell4[] {
  return [['Costs', of(p, (x) => x.cost, money), many(plots, 'plot')], ['Takes', of(p, (x) => x.weeks, (n) => `${n} wk`), 'to finish'], ['Grade', of(p, (x) => x.grade[1], (n) => `to ${pct(n, 0)}`), of(p, (x) => x.grade[0], (n) => `from ${pct(n, 0)}`)], ['Land', of(p, (x) => x.land.units, area), 'units a find']];
}
/** What a larger round would cost. `next` is the price of one plot more, null at the most; a server that leaves it out was asked for the whole of the larger round, `all`. */
export const morePlots = (plots: number, most: number, next: number | null | undefined, all: number | null, current: boolean): string => (plots >= most || next === null ? `${many(Math.min(plots, most), 'plot')} at most`
  : `each extra one is dearer · ${next === undefined ? `${many(plots + 1, 'plot')} cost ${usd(all)} in all` : `one more costs ${current ? usd(next) : GAP}`}`);
/** `outlook`: what searches of this mineral find in the whole realm today, and `climate` that of the city. */
export function surveyLines(p: Figures<'survey'> | null, product: string, plots: number, climate: string | null, credit: number, outlook?: { size: number | null; grade: number | null }): Item[] {
  const crop = productOf(product)?.building.crop, big = rules()?.land.bigFind;
  return list(
    row(plots > 1 ? `The round of ${count(plots)} plots costs, in all` : 'The round costs', of(p, (x) => x.cost, usd), { kind: 'b' }), credit > 0 && row('of that, from the credit line', usd(credit), { kind: 's', tone: 'amber' }), row('Company cash afterwards', of(p, (x) => x.companyCashAfter, usd)),
    row('Grade it can find', of(p, (x) => x.grade, ([low, high]) => `${pct(low, 0)} to ${pct(high, 0)}`)), row('on average', of(p, (x) => x.average, (n) => pct(n, 0)), { kind: 's' }),
    crop && row(`Harvest in this climate${climate ? `, ${climateName(climate).toLowerCase()}` : ''}`, of(p, (x) => x.climate, (n) => pct(n, 0)), { tone: p && (p.climate ?? 1) < 1 ? 'bad' : 'good' }),
    outlook && row('Finds across the realm now', `${pct(outlook.size, 0)} of a usual deposit`, { tone: (outlook.size ?? 1) < 0.75 ? 'bad' : (outlook.size ?? 1) < 0.9 ? 'amber' : '' }),
    p?.reserve && row('Deposit it can find', p.reserve.map((n) => `${qty(n)}`).join(' to ') + ` ${unitOf(product)}`), p && (p.bigOdds ?? 0) > 0 && row(`a very big one${big ? `, ${big[0]} to ${big[1]} times average` : ''}`, `${pct(p.bigOdds)} of searches`, { kind: 's' }),
    row(`Land a find takes${p ? `, ${area(p.land.units)} units` : ''}`, of(p, (x) => x.land.cost, (n) => `${usd(n)} to buy`)), row('or to rent it', of(p, (x) => x.land.weekly, (n) => `${usd(n)} a week`), { kind: 's' }),
    you('The cost is not paid back, whatever is found. The land is paid for only if you take it. No other survey can be ordered until you have reviewed this one.'),
  );
}
export interface Take { id: number; tenure: Tenure }
export const reviewLabel = (takes: number, finds: number): string => (takes === 0 ? 'PASS ON ALL' : takes === finds ? (finds === 1 ? 'TAKE IT' : `TAKE ALL ${finds}`) : `TAKE ${takes}, PASS ON ${finds - takes}`);
export function reviewLines(p: Figures<'review'> | null, takes: number, credit: number): Item[] {
  const R = rules()?.land;
  return list(
    row('Land to buy, paid now', of(p, (x) => x.cost, usd), { kind: 'b' }), credit > 0 && row('of that, from the credit line', usd(credit), { kind: 's', tone: 'amber' }), row('Company cash afterwards', of(p, (x) => x.companyCashAfter, usd)),
    p && (p.weekly ?? 0) > 0 && row('Rent a week', usd(p.weekly)), p && (p.tax ?? 0) > 0 && row('Tax a week until you build on it', usd(p.tax)), takes > 0 && emptyRow(),
    row('Survey fee kept with the land', of(p, (x) => x.kept, usd)), row('Survey fee written off', of(p, (x) => x.lost, usd)),
    you(`What you pass on goes on the public list${R ? ` for ${many(R.listWeeks, 'week')}` : ''}, where any company can take it. A building on land you take gets exactly what was found there.`),
  );
}
interface Ground { grade: number | null; deposit: number | null }
const groundRows = (g: Ground): Item[] => list(g.grade !== null && row('Grade', pct(g.grade, 0), { tone: 'good' }), g.deposit !== null && row('Deposit, against an average one', pct(g.deposit, 0)));
const settles = you("It is settled when the week starts. If another company's order for it is carried out first, yours is refused and costs nothing.");
export function listedLines(p: OrderEffect | null, x: Ground & { product: string; units: number | null; claimCost: number | null; claimRent: number | null }, tenure: Tenure, credit: number): Item[] {
  const at = productOf(x.product)?.building.homeDistrict;
  return list(
    ...groundRows(x), row('Land it takes', `${area(x.units)} units${at ? ` of ${districtName(at)}` : ''}`), tenure === 'buy' ? row('You pay', usd(x.claimCost), { kind: 'b' }) : row('Rent a week', usd(x.claimRent), { kind: 'b' }), ...moneyRows(p, credit), emptyRow(),
    tenure === 'rent' && you('Rent follows the land price. Rented land cannot be sold on.'), settles,
  );
}
export const offerLines = (p: OrderEffect | null, o: PlayerView['land']['offers'][number], district: string, credit: number): Item[] => list(
  ...groundRows(o), row('Land', `${area(o.units)} units of ${district}`), row('Worth as plain land', usd(o.worth)), row('You pay', usd(o.ask), { kind: 'b' }), ...moneyRows(p, credit), o.weeksLeft !== null && emptyRow(o.weeksLeft), settles,
);
export const askLines = (p: Figures<'askForPlot'> | null, left: number | null): Item[] => list(
  row('Paid for the land', of(p, (x) => x.paid, usd)), p && (p.fee ?? 0) > 0 && row('Paid for the survey', usd(p.fee)), row('Gain before tax, if it sells', of(p, (x) => x.gain, (n) => usd(n, true)), { kind: 'b', tone: p && (p.gain ?? 0) < 0 ? 'bad' : 'good' }),
  row('The city would pay now', of(p, (x) => x.cityPays, usd)), left !== null && row('Goes back to the city in, sold on or not', many(left, 'week'), { tone: 'amber' }), you('Any company can order it at this price until you take it off the list or build on it. A sale is settled when a week starts.'),
);
type Holding = Me['land']['holdings'][number];
export const giveUpLines = (p: OrderEffect | null, h: Holding): Item[] => {
  const fee = rules()?.land.saleFee;
  return list(
    row(h.bought > 0 ? 'Worth today' : 'Lease', h.bought > 0 ? usd(h.worth) : 'ends', { kind: 'b' }), h.bought > 0 && fee !== undefined && row('The city keeps', `${clean(pct(fee))} of it`), ...moneyRows(p, 0), h.weekly !== null && row(h.rent ? 'Rent and tax a week that end' : 'Tax a week that ends', usd(h.weekly)),
    h.find && { note: 'What was found there is lost to you.', text: `${h.find.name}, grade ${pct(h.find.grade, 0)}. What the survey cost is written off.`, bad: true }, h.ask !== undefined && you('It comes off the public list.'),
  );
};
export const landLines = (p: Figures<'land'> | null, m: OrderEffect | null, tenure: Tenure, credit: number): Item[] => list(
  row('Price a unit', of(p, (x) => x.price, usd)), tenure === 'buy' ? row('You pay', of(p, (x) => x.cost, usd), { kind: 'b' }) : row('Rent a week', of(p, (x) => x.weekly, usd), { kind: 'b' }), ...moneyRows(m, credit), emptyRow(),
  you(tenure === 'buy' ? 'Nobody has looked at what is in the ground here. Bought land keeps its value and is not written down.' : 'Nobody has looked at what is in the ground here. Rent follows the land price, and a lease can be ended at any time.'),
);

// --- freight --------------------------------------------------------------------------------
export const laneLines = (p: Figures<'lane'> | null, m: OrderEffect | null, mode: 'sea' | 'air', level: number, credit: number): Item[] => list(
  row('Size of the lane', `level ${level + 1}`, level > 0 ? { from: `level ${level}`, tone: 'good' } : {}), row('Distance', of(p, (x) => x.km, (n) => `${count(n)} km`)), row('You pay', of(p, (x) => x.cost, usd), { kind: 'b' }), ...moneyRows(m, credit),
  row('One level carries, a week', of(p, (x) => x.capacity, usd)), row("Fees this lane's traffic would pay a week", of(p, (x) => x.traffic, usd), { kind: 'b' }), row('Room all carriers have on it', of(p, (x) => x.room, usd)), row('Price against a truck', of(p, (x) => x.priceRatio, (n) => pct(n, 0))),
  you(`${mode === 'sea' ? 'Sea pays on long hauls and for bulk goods.' : 'Air pays for small goods and not for bulk.'} A lane carries whatever shippers send on it, for a fee. What it carries is not yours to choose.`),
);
const lossTone = (x: number | null | undefined): 'bad' | 'good' | undefined => (x == null ? undefined : x < 0 ? 'bad' : 'good');
/** `level` is what we have there, 0 for a new one. */
export const terminalLines = (p: Figures<'terminal'> | null, m: OrderEffect | null, o: { level: number; levels: number; tenure: Tenure; district: string; credit: number }): Item[] => list(
  row('Levels', String(o.level + o.levels), o.level > 0 ? { from: String(o.level), tone: 'good' } : {}), row('Works', of(p, (x) => x.works, usd)), row(`Land${p ? `, ${area(p.landUnits)} units` : ''}${o.district ? ` of ${o.district}` : ''}`, o.tenure === 'buy' ? of(p, (x) => x.land, usd) : of(p, (x) => x.rent, (n) => `${usd(n)} a week`)),
  row('You pay', of(p, (x) => x.cost, usd), { kind: 'b' }), ...moneyRows(m, o.credit), row('Opens after', weeks(p?.weeks ?? rules()?.buildings.buildWeeks)),
  row('New levels can handle, a week', of(p, (x) => x.capacity, usd)), row("Handling the city's lanes bring, a week", of(p, (x) => x.traffic, usd)), row('Room of companies there, or being built', of(p, (x) => x.companyRoom, (n) => `${p?.rough ? '~' : ''}${usd(n)}`)), row("The city's own room", of(p, (x) => x.publicRoom, usd)),
  row('Expected use of the new levels', of(p, (x) => x.use, (n) => `${p?.rough ? '~' : ''}${pct(n)}`)), row('Fees, a week', of(p, (x) => x.fee, usd)), row(`Wages${p ? `, a crew of ${count(p.crew)}` : ''}`, of(p, (x) => x.wages, (n) => usd(-n))), row('Other costs', of(p, (x) => x.otherCosts, (n) => usd(-n))),
  row('Profit after tax, a week', of(p, (x) => x.profit, usd), { kind: 'b', tone: lossTone(p?.profit) }), row('Return a year', of(p, (x) => x.roic, pct), { tone: lossTone(p?.roic) }), p?.rough && you('~ means about. One here is privately owned and its size is not public, so the fees and the profit are rough too.'), you('Loading pays a fee. Companies load first, by size; the city takes what is left.'),
);
export const closeLines = (p: OrderEffect | null, what: 'lane' | 'terminal', pays: number | null): Item[] => list(
  what === 'terminal' && row('It pays', usd(pays), { kind: 'b' }), ...moneyRows(p, 0), you(what === 'terminal' ? 'The works are sold at a discount, and the land goes back to the city. Its crew leaves.' : 'What can be sold of the lane is sold, all its levels at once. Goods on this route go by truck again, or with another carrier.'),
);

// --- the first days -------------------------------------------------------------------------
type QuickStart = Me['quickStart'];
export type Target = QuickStart['finishNow']['items'][number]['target'];
/** What is under construction in the published week, if this is. Something that is only ordered is not. */
export const underWay = (q: QuickStart, kind: Target['kind'], id: number, feature: string | null = null): QuickStart['finishNow']['items'][number] | undefined => q.finishNow.items.find((x) => x.target.kind === kind && x.target.id === id && (x.target.feature ?? null) === feature);
export const boostOn = (q: QuickStart): boolean => (q.welcomeLeft ?? 0) > 0;
/** The line under the buildings: how long the first days last, or that they are over while something is being built. */
export function boostText(q: QuickStart): { head: string | null; text: string } | null {
  return boostOn(q) ? { head: `Welcome boost · ${many(q.welcomeLeft!, 'week')} left`, text: 'While it lasts you can finish anything under construction at once, for nothing, and Source Now costs nothing extra and can be used any number of times.' }
    : q.finishNow.items.length ? { head: null, text: 'The welcome boost has ended. Building takes its normal time.' } : null;
}
export const finishLines = (p: Figures<'finishNow'> | null, t: { kind: Target['kind']; id: number; feature: string | null }): Item[] => {
  const x = p?.items.find((i) => i.target.kind === t.kind && i.target.id === t.id && (i.target.feature ?? null) === t.feature) ?? null, survey = t.kind === 'survey', others = p?.items.filter((i) => i !== x && (i.target.kind === 'survey') === survey).length ?? 0;
  // A round of surveys is reviewed as a whole, and only the first one is ever in this list.
  if (survey) return list(
    row('It costs', usd(0), { kind: 'b', tone: 'good' }), row('It would take', of(x, (i) => i.weeksLeft, (n) => `${many(n, 'more week')}`)),
    row('Finds are ready to review', of(x, () => others, (n) => (n === 0 ? 'at once' : n === 1 ? 'once the other survey is back too' : `once the other ${n} surveys are back too`))), row('Welcome boost left', of(p, (i) => i.left, (n) => many(n, 'week')), { tone: 'amber' }),
    you("Only a company's first round of surveys can be finished at once. Later rounds take their normal time."),
  );
  return list(
    row('It costs', usd(0), { kind: 'b', tone: 'good' }), row('It would take', of(x, (i) => i.weeksLeft, (n) => `${many(n, 'more week')}`)), row('Works from', 'the coming week'), others > 0 && row('Also under construction', String(others)), row('Welcome boost left', of(p, (i) => i.left, (n) => many(n, 'week')), { tone: 'amber' }),
    you('Each thing is finished by itself, as often as you like while the boost lasts. A building still needs machines and goods to start: Source Now buys them.'),
  );
};
type Source = Figures<'sourceNow'>;
/** What stands before a figure of Source Now that is a limit. */
export const upTo = (x: { upTo: boolean } | null): string => (x?.upTo ? 'up to ' : '');
/** What the whole of it found. */
export function foundText(p: Source): string {
  const open = p.lines.some((l) => l.got === null);
  if (p.upTo) return `${open ? 'Some orders may not be filled. ' : ''}Sellers keep their stock to themselves, so "up to" marks the most it can come to. You pay only for what you get. Nothing is bought until you confirm.`;
  const full = p.lines.filter((l) => (l.got ?? 0) >= (l.wanted ?? 0)).length;
  return `${!p.lines.length ? 'Nothing has to be bought.' : full === p.lines.length ? 'Found everything your buildings ask for, inside your buying rules.' : `Found ${full} of ${many(p.lines.length, 'order')} in full, inside your buying rules.`} Nothing is bought until you confirm.`;
}
export const lackText = (p: Source): string => {
  const inputs = new Set(p.lines.filter((l) => l.facility === null).map((l) => l.product)).size, sites = new Set(p.lines.filter((l) => l.facility !== null).map((l) => l.facility)).size;
  return [(inputs > 0 || !sites) && `${many(inputs, 'input')} short`, sites > 0 && `machines for ${many(sites, 'building')}`].filter(Boolean).join(' · ');
};
export const sourceLabel = (p: Source | null): string => (p && !(p.total ?? 0) && p.batches.length ? 'START PRODUCTION' : p ? `BUY NOW · ${p.upTo ? 'UP TO ' : ''}${usd(p.total)}` : 'BUY NOW');
/** `left`: the weeks of the welcome boost that are left. `part`: only what cash covers is bought. */
export const sourceLines = (p: Source | null, left: number, part: boolean): Item[] => {
  const most = (n: number | null): string => upTo(p) + usd(n);
  return list(
    { head: 'To pay' }, row('Goods', of(p, (x) => x.goods, most)), row('Freight', of(p, (x) => x.freight, most)), row('Extra for speed', left > 0 ? '$0 during the welcome boost' : of(p, (x) => x.premium, most), { tone: left > 0 ? 'good' : undefined }), row('In all', of(p, (x) => x.total, most), { kind: 'b' }),
    part && row('the whole order would cost', of(p, (x) => x.fullCost, most), { kind: 's' }), p && (p.creditUsed ?? 0) > 0 && row('of that, from the credit line', most(p.creditUsed), { kind: 's', tone: 'amber' }),
    row('Company cash', of(p, (x) => x.cashAfter, (n) => `${p?.upTo ? 'at least ' : ''}${usd(n)}`), { from: of(p, (x) => x.cash, usd) }), p && p.debtAfter !== p.debt && row('All debt', most(p.debtAfter), { from: usd(p.debt), tone: 'amber' }),
    left > 0 ? row('Welcome boost left', many(left, 'week'), { tone: 'amber' }) : you('This uses up Source Now until it is ready again. Starting production alone does not.'),
  );
};
/** Milli-units of a product, in words. */
export const amount = (milli: number | null, id: string): string => `${qty(milli)} ${unitOf(id)}`;
export const startItems = (p: Source): Item[] => p.batches.map((b) => row(`${buildingName(b.recipe)}, ${productName(b.recipe)}`, b.upTo ? `up to ${amount(b.units, b.recipe)}` : `${amount(b.units, b.recipe)} · Q${count(b.quality)} · ${price(b.unitCost)} a unit`));

// --- starting over --------------------------------------------------------------------------
export function wipeSteps(p: Figures<'wipe'> | null): [head: string, note: string][] {
  const study = !!p && (p.studying || p.education.length > 0 || p.clearances.length > 0);
  return [
    ['The company is wound up', `${of(p, (x) => x.buildings, (n) => many(n, 'building'))} sold; lenders are paid first, then shareholders`],
    ['Your own money is erased', `personal cash ${of(p, (x) => x.cash, usd)} and investments ${of(p, (x) => x.investments, usd)}`],
    ['Your record is erased', `skills, ${study ? 'courses, ' : ''}experience and past results${p?.resets ? `, ${p.resets} closed compan${p.resets === 1 ? 'y' : 'ies'}` : ''}`],
    [`You start as a new founder${(p?.wait ?? 0) > 0 ? ', once it is possible' : ''}`, `${of(p, (x) => x.start.company, usd)} in the company, ${of(p, (x) => x.start.personal, usd)} of your own and a new welcome boost of ${of(p, (x) => x.start.welcome, (n) => many(n, 'week'))}`],
  ];
}
/** How often this may be done, in real time as in the sandbox. Nothing until the preview is here. */
export const wipeLimit = (p: Figures<'wipe'> | null): string => p === null ? '' : `Allowed only once in ${of(p, (x) => x.weeksBetweenWipes, realTime)}.`;
/** Why the button is off, known without asking: the name has to be typed letter for letter. */
export const wipeMissing = (p: Figures<'wipe'> | null, typed: string): string | null => (p === null || p.refusal !== null || typed === p.company ? null : typed === '' ? 'Type the name of your company to confirm.' : 'That is not the name of your company.');
