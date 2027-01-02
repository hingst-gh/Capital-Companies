/**
 * What the windows list, made from the server's previews: for each action its lines, and for some the four figures on top. Every figure is one
 * the server gave, and "–" stands for one that it has not given or does not give. No React here, so that each list can be tested against the real preview.
 */
import { gradeAt, rules } from './catalog.ts';
import { sentence } from './client.ts';
import { YEAR_WEEKS, briefName, fewShares, fine, gradeTone, many, manyShares, money, monthYear, one, partText, pct, price, rate, realTime, shares, short, timeLeft, usd } from './format.ts';
import type { Figures, Side } from './preview.ts';
import type { LiveState } from './store.ts';
import type { Order, OrderEffect, PlayerView } from './types.ts';
import type { Cell4 } from './ui.tsx';

/** One line, a heading, a sentence, or a warning that stands out. */
export type Item =
  | { label: string; value: string; /** What it is now, before the action. */ from?: string; /** `b` a total, `s` part of the line above. */ kind?: 'b' | 's'; tone?: string }
  | { head: string } | { say: string; tone?: string } | { note: string; text: string; bad?: boolean };
type Row = Extract<Item, { label: string }>;
export const GAP = '–';
type More = Pick<Row, 'kind' | 'tone' | 'from'>;
export const row = (label: string, value: string, more: More = {}): Row => ({ label, value, ...more });
/** A figure of a preview, or the gap where the preview is not there yet. */
export const of = <P, T>(p: P | null, get: (p: P) => T | null | undefined, show: (x: T) => string): string => { const x = p === null ? null : get(p); return x === null || x === undefined ? GAP : show(x); };
export const list = (...items: (Item | false | null | undefined | '' | 0)[]): Item[] => items.filter((x) => !!x);
const years = (weeks: number): string => `${one(weeks / YEAR_WEEKS).replace('.0', '')} years`;
const tone = (bad: boolean | undefined, word: string): string | undefined => (bad ? word : undefined);
type Funding = PlayerView['me']['funding'];
/** What the founder holds of their own company today. */
export const ownPart = (f: Funding): number => f.shares.holders.find((h) => h.id === 'founder')?.part ?? 1;
export const you = (s: string): Item => ({ say: s });
/** A word about losing control, in the server's own sentence. */
const control = (p: { warning: string | null } | null): Item | null => (p?.warning ? { note: 'You could lose the company.', text: p.warning, bad: true } : null);

// --- debts ----------------------------------------------------------------------------------
export function debtLines(p: Figures<'debt'> | null, kind: 'borrow' | 'repay' | 'repayTakeoverLoan'): Item[] {
  return list(
    row('Owed', of(p, (x) => x.owedAfter, usd), { from: of(p, (x) => x.owed, usd), tone: kind === 'borrow' ? 'amber' : 'good' }),
    row('Interest a week', of(p, (x) => x.weeklyAfter, usd), { from: of(p, (x) => x.weekly, usd) }),
    kind !== 'repayTakeoverLoan' && row('Left to draw afterwards', of(p, (x) => x.unusedAfter, usd)),
    row('Company cash afterwards', of(p, (x) => x.companyCashAfter, usd), { kind: 'b' }),
  );
}
/** Paying back the government loan early. `asked`: what was entered; the server takes no more than is owed. */
export function earlyLines(p: Figures<'debt'> | null, asked: number): Item[] {
  return list(
    row('You pay, from company cash', usd(asked)),
    p !== null && p.refusal === null && p.accepted < asked && row('Accepted', usd(p.accepted), { kind: 's', tone: 'amber' }),
    row('Interest saved over a year', of(p, (x) => x.interestSaved, usd), { tone: 'good' }),
    row('Owed afterwards', of(p, (x) => x.owedAfter, usd), { kind: 'b' }),
  );
}
export function bondIssueStrip(p: Figures<'bondIssue'> | null, young: boolean): Cell4[] {
  const none = p?.leastCoupon === null;
  return [
    ['Raises', of(p, (x) => x.cash, money), 'after fee'], ['Coupon', none ? 'n/a' : of(p, (x) => x.order.couponBp / 10_000, rate), 'a year'], ['Costs', of(p, (x) => x.perYear, money), 'a year'],
    ['Rating', of(p, (x) => x.nextWith, String), young ? 'new company' : `score ${of(p, (x) => x.scoreAfter, (n) => String(Math.round(n)))}`, '', p ? gradeTone(p.nextWith) : ''],
  ];
}
/** `young`: the company is not scored yet. */
export function bondIssueLines(p: Figures<'bondIssue'> | null, young: boolean): Item[] {
  const fee = rules()?.bonds.fee, face = p?.order.face ?? null;
  return list(
    p?.shows && you(`${p.shows}.`),
    you("It is sold when the next week starts: to household savings first, then to other players' companies that buy automatically. The figures below count household savings alone."),
    row('Household savings can take, at most', of(p, (x) => x.canTake, usd)),
    row('Household savings buy', of(p, (x) => x.buys, (n) => (n <= 0 ? 'none of it' : p!.soldInFull ? `${usd(n)}, all of it` : `${usd(n)} of ${usd(face)}`)), { kind: 'b', tone: p ? (p.soldInFull ? 'good' : 'amber') : undefined }),
    p && p.refusal === null && p.sells > 0 && !p.soldInFull && you(`${p.why ? `${p.why} ` : ''}So it sells up to ${usd(p.limitRoom)} to household savings. Other players may buy more, within what the rating allows. What nobody takes stays on offer until you withdraw it.`),
    p && unsold(p),
    row(`Selling fee${fee === undefined ? '' : `, ${pct(fee)}`}`, of(p, (x) => -x.fee, usd)), row('Cash the company gets, next week', of(p, (x) => x.cash, usd), { kind: 'b' }),
    row(p ? `Interest, every ${p.paymentWeeks} weeks` : 'Interest', of(p, (x) => x.perPayment, usd)), row('Paid back in full', of(p, (x) => x.sells, (n) => `${usd(n)} in ${monthYear(p!.repaidTick)}`)),
    row('Debt afterwards', of(p, (x) => x.debtAfter, (n) => `${usd(n)} of ${usd(p!.debtCapAfter)} allowed`), { tone: tone(p !== null && p.debtAfter > p.debtCapAfter, 'bad') }),
    row('Credit line left to draw', of(p, (x) => x.creditAfter, usd), { from: of(p, (x) => x.creditBefore, usd), tone: p && p.creditAfter < p.creditBefore ? 'amber' : 'good' }),
    row('Rating score', !p ? GAP : young ? `${p.grade} while the company is new` : `${Math.round(p.scoreBefore)} → ${Math.round(p.scoreAfter)} · ${p.nextWith === p.grade ? `stays ${p.grade}, floor ${p.gradeFloor}` : p.nextWithout === p.nextWith ? `${p.nextWith} next month either way` : `${p.nextWith} next month`}`,
      { tone: tone(p !== null && !young && p.nextWith !== p.grade && p.nextWithout !== p.nextWith, 'amber') }),
  );
}
/** When household savings alone would not buy it. The companies of other players still may, so it can be offered all the same. */
const unsold = (p: Figures<'bondIssue'>): Item | null => (p.sells > 0 || p.refusal !== null ? null : p.buys > 0
  ? { note: `Household savings would take only ${usd(p.buys)} of this.`, text: "It sells only if other companies' automatic bond orders buy the rest." }
  : { note: 'Household savings would take none of this.', text: "It sells only if other companies' automatic bond orders buy it." });
export function bondCallLines(p: Figures<'bondCall'> | null, r: Funding['borrowed'][number]): Item[] {
  return list(
    r.next && row('Next payment', `${usd(r.next.amount)} in ${r.next.weeks} wk`), r.weeksLeft !== null && row('Otherwise paid back in', timeLeft(r.weeksLeft)),
    row('Paid back in full, early', of(p, (x) => x.principal, usd)), row('interest so far', of(p, (x) => x.interest, usd), { kind: 's' }), row('extra charge for paying early', of(p, (x) => x.premium, usd), { kind: 's' }),
    row('Costs the company', of(p, (x) => x.total, usd), { kind: 'b' }), p !== null && p.fromCredit > 0 && row('of that, from the credit line', usd(p.fromCredit), { kind: 's', tone: 'amber' }),
    row('Company cash afterwards', of(p, (x) => x.companyCashAfter, usd)),
  );
}
export const withdrawLines = (o: Funding['offers'][number]): Item[] => list(
  row('Taken off the market', usd(o.face)), o.face < o.size && row('Sold already, and stays a debt', `${usd(o.size - o.face)} of ${usd(o.size)}`), you('Nothing is paid for taking an offer back. You can offer a bond again at any time.'),
);
export const heldSaleLines = (p: Figures<'heldBondSale'> | null, h: Funding['bondsHeld'][number]): Item[] => list(
  row('Yearly interest', rate(h.couponBp / 10_000)), row('It pays now, every quarter', usd(h.quarterly)), row('Paid back in full in', timeLeft(h.weeksLeft)), row("All of it, paid · worth at today's price", `${usd(h.cost)} · ${usd(h.worth)}`),
  row('The company gets', of(p, (x) => x.cash, usd), { kind: 'b' }), row('Company cash afterwards', of(p, (x) => x.companyCashAfter, usd)),
);
/** The rules of the automatic buying, in one sentence each. */
export function standingLines(o: { minCouponBp: number; worstGrade: number; maxTerm: number; limit: number; perIssuer: number } | null, spent: number): Item[] {
  if (!o) return [you('Your company stops buying new bonds. It keeps those it has, and goes on getting their interest.')];
  return list(
    row('It buys bonds that pay', `${rate(o.minCouponBp / 10_000)} or more`), row('rated', `${gradeAt(o.worstGrade)} or better`, { kind: 's' }), row('for', `${years(o.maxTerm)} or less`, { kind: 's' }),
    row('Spends at most', usd(o.limit), { kind: 'b' }), row('on one company, at most', usd(o.perIssuer), { kind: 's' }), spent > 0 && you('Saving starts the count of what is spent again from $0.'),
  );
}

/** What an order does to the company's money, before and after. `credit` is what the player would draw for it. */
export const moneyRows = (p: OrderEffect | null, credit: number): Item[] => list(
  credit > 0 && row('of that, from the credit line', usd(credit), { kind: 's', tone: 'amber' }),
  row('Company cash', of(p, (x) => x.after?.companyCash, usd), { from: of(p, (x) => x.before.companyCash, usd) }), row('All debt', of(p, (x) => x.after?.debt, usd), { from: of(p, (x) => x.before.debt, usd) }),
  row('Credit line left to draw', of(p, (x) => x.after?.creditLeft, usd), { from: of(p, (x) => x.before.creditLeft, usd) }),
);
/** `p` is what the order does to the money. */
export const taxLines = (p: OrderEffect | null, due: number, credit: number): Item[] => [row("Last year's taxes, paid in full", usd(due), { kind: 'b' }), ...moneyRows(p, credit)];

// --- shares of the own company --------------------------------------------------------------
type Deal = Figures<'newShares'> | Figures<'ownShareSale'>;
export function saleStrip(p: Deal | null, fresh: boolean, f: Funding): Cell4[] {
  const risk = p?.controlAtRisk, bad = risk ? 'bad' : '';
  return [['Price', price(f.shares.price), 'today'], ['Buyers pay', of(p, (x) => x.price || null, price), 'a share'], ['Raises', of(p, (x) => x.cash, money), fresh ? 'to company' : 'to you'], ['You hold', of(p, (x) => x.founderAfter, pct), risk ? 'half or less' : 'afterwards', bad, bad]];
}
/** All shares there are, before and after. A server from before `sharesAfter` leaves today's number. */
const allShares = (p: { sharesAfter?: number | null } | null, f: Funding): Item => (p && p.sharesAfter == null ? row('All shares, today', shares(f.shares.total)) : row('All shares', of(p, (x) => x.sharesAfter, shares), { from: shares(f.shares.total) }));
export const newSharesLines = (p: Figures<'newShares'> | null, f: Funding): Item[] => list(
  row('Average price per share', of(p, (x) => x.price || null, price)), row('Selling fee', of(p, (x) => -x.fee, usd)), row('Cash the company gets', of(p, (x) => x.cash, usd), { kind: 'b' }), row('Company cash afterwards', of(p, (x) => x.companyCashAfter, usd)),
  row('Your part of the company', of(p, (x) => x.founderAfter, fine), { from: fine(ownPart(f)), tone: p?.controlAtRisk ? 'bad' : 'amber' }), allShares(p, f),
  you("The cash goes to the company. Everyone's part, yours too, gets smaller."), control(p),
);
export const ownSaleLines = (p: Figures<'ownShareSale'> | null, f: Funding): Item[] => list(
  row('Average price per share', of(p, (x) => x.price || null, price)), row('Cash you get', of(p, (x) => x.cash, usd), { kind: 'b' }), row('Your own cash afterwards', of(p, (x) => x.ownCashAfter, usd)),
  row('Your part of the company', of(p, (x) => x.founderAfter, fine), { from: fine(ownPart(f)), tone: p?.controlAtRisk ? 'bad' : 'amber' }), you('The cash goes to you, not to the company.'), control(p),
);
export function listingStrip(p: Figures<'listing'> | null): Cell4[] {
  return [['Buyers pay', of(p, (x) => x.price, price), 'a share'], ['Part sold', of(p, (x) => x.float, pct), 'to investors'], ['Raises', of(p, (x) => x.companyNet, money), 'to company'], ['You keep', of(p, (x) => x.founderAfter, pct), p?.controlAtRisk ? 'half or less' : 'of it', p?.controlAtRisk ? 'bad' : '']];
}
export const gateLines = (gates: readonly { ok: boolean; text: string }[], quarters: number[] | null): Item[] => list(
  { head: 'Conditions' }, ...gates.map((g) => row(g.text, g.ok ? 'MET' : 'NOT YET', { tone: g.ok ? 'good' : 'amber' })),
  quarters && row('Profit of the last quarters', quarters.length ? quarters.map((x) => money(x)).join(' · ') : 'none closed yet'),
);
export const listingLines = (p: Figures<'listing'> | null): Item[] => list(
  row('The company is worth', of(p, (x) => x.fair, usd)), row('It is split into', of(p, (x) => x.shares, (n) => `${manyShares(n)}, all yours`)), row('Investors pay, per share', of(p, (x) => x.price, price)), row('Discount they ask for a new company', of(p, (x) => x.discount, pct)),
  row('Selling fee', of(p, (x) => -x.fee, usd)), row('Cash the company gets', of(p, (x) => x.companyNet, usd), { kind: 'b' }), row('Cash you get', of(p, (x) => x.founderNet, usd)),
  row('Your part of the company', of(p, (x) => x.founderAfter, pct), { from: '100.0%', tone: p?.controlAtRisk ? 'bad' : 'amber' }), control(p),
);
export function tenderStrip(p: Figures<'tender'> | null): Cell4[] {
  return [['Market', of(p, (x) => x.market || null, price), 'a share'], ['Your offer', of(p, (x) => x.price || null, price), of(p, (x) => x.premium, (n) => pct(n, 0, true))], ['Costs', of(p, (x) => x.cash, money), 'the company'], ['You hold', of(p, (x) => x.founderAfter, pct), 'afterwards']];
}
/** `n` is how many shares the offer is for. */
export const tenderLines = (p: Figures<'tender'> | null, n: number, f: Funding): Item[] => list(
  row('Holders would hand in', of(p, (x) => x.offered, manyShares)), row('The company buys', of(p, (x) => x.taken, (x) => `${shares(x)} of ${shares(n)}`), { kind: 'b' }), row('Costs the company', of(p, (x) => x.cash, usd), { kind: 'b' }),
  row('Company cash afterwards', of(p, (x) => x.companyCashAfter, usd), { tone: tone(p !== null && p.companyCashAfter < 0, 'bad') }), p !== null && p.taxOwed > 0 && keptForTax(p.taxOwed), row('Your part of the company', of(p, (x) => x.founderAfter, fine), { from: fine(ownPart(f)), tone: 'good' }), allShares(p, f),
  you('The shares handed in are cancelled, so everyone else owns a larger part. The more you offer, the more they hand in.'),
);

/** Tax owed has to stay in cash, whatever is paid to owners. */
const keptForTax = (owed: number): Row => row('of that, kept for tax owed', usd(owed), { kind: 's' });
// --- money between the founder and the company ----------------------------------------------
export function dividendStrip(p: Figures<'dividend'> | null, listed: boolean): Cell4[] {
  return [['Pays out', of(p, (x) => x.amount, money), 'to everyone'], ['Per share', listed ? of(p, (x) => x.perShare, price) : GAP, listed ? 'same for all' : 'not listed'], ['You get', of(p, (x) => x.toFounder, money), 'to own cash', 'good'], ['Outside', of(p, (x) => x.outside, money), 'investors']];
}
export const dividendLines = (p: Figures<'dividend'> | null): Item[] => list(
  p?.limit && p.refusal === null && you(`What stops more: ${p.limit[0].toLowerCase()}${p.limit.slice(1)}.`),
  row('You get', of(p, (x) => x.toFounder, usd), { kind: 'b' }), row('Outside holders get', of(p, (x) => x.outside, usd)), row('Company cash afterwards', of(p, (x) => x.companyCashAfter, usd)), p !== null && p.taxOwed > 0 && keptForTax(p.taxOwed), row('Your own cash afterwards', of(p, (x) => x.ownCashAfter, usd)),
  you('Every share gets the same. You pay no tax on it until you close the company.'),
);
export const depositLines = (p: Figures<'inject'> | null): Item[] => list(
  row('Tax on the way in', of(p, (x) => x.tax, usd), { tone: tone(p !== null && p.tax > 0, 'amber') }), row('Reaches the company', of(p, (x) => x.reaches, usd), { kind: 'b' }),
  row('Still tax-free, before this', of(p, (x) => x.freeLeft, usd)), row("Put in so far, over this company's life", of(p, (x) => x.putIn, usd)), row('tax paid on that', of(p, (x) => x.taxPaid, usd), { kind: 's' }),
  row('Company cash afterwards', of(p, (x) => x.companyCashAfter, usd)), row('Your own cash afterwards', of(p, (x) => x.ownCashAfter, usd)),
  p !== null && p.newShares > 0 && row('New shares you get for it', shares(p.newShares)), row('Your part of the company', of(p, (x) => x.partAfter, fine), { from: of(p, (x) => x.partBefore, fine), tone: 'good' }),
);

// --- the founder's trades -------------------------------------------------------------------
type Board = PlayerView['securities'];
const gain = (x: number | null): string => (x === null || x === 0 ? '' : x > 0 ? 'good' : 'bad');
export function shareStrip(p: Figures<'shareOrder'> | null, c: Board['shares'][number], runBy: string): Cell4[] {
  const over = p !== null && (p.partAfter ?? 0) > 0.5, amber = over ? 'amber' : '';
  return [
    ['Price', c.worthless ? 'none' : price(c.price), c.yearChange === null ? 'no year yet' : `${pct(c.yearChange, 1, true)} year`, gain(c.yearChange)], ['Run by', runBy, `rated ${c.rating}`],
    ['You hold', of(p, (x) => x.partBefore, partText), of(p, (x) => x.held, fewShares)], ['After', of(p, (x) => x.partAfter, partText), over ? 'over half' : of(p, (x) => x.heldAfter, fewShares), amber, amber],
  ];
}
/** `f` is the player's own company, which would do the taking over. */
export function shareLines(p: Figures<'shareOrder'> | null, side: Side, own: { name: string; funding: Funding }): Item[] {
  const t = p?.takeover ?? null, name = briefName(own.name), buy = side === 'buy';
  const above = t ? `${pct(t.premiumRate)} above the market value` : 'with a premium on the market value', past = `Past 50% ${name} takes it over. ${!t ? `Its founder is paid in cash, ${above}`
    : t.path === 'cash' ? `${name} is private, so every other shareholder is paid in cash, ${above}. It stays private` : `Its founder is paid in cash, ${above}, and all other shares become shares of ${name}`}.`;
  return list(
    row(buy ? 'You pay, from your own cash' : 'You get', of(p, (x) => x.cash, (c) => (c < 100_00 ? price(c) : usd(c))), { kind: 'b' }),
    p !== null && p.fresh > 0 && row('New shares the company sells for this', shares(p.fresh)),
    p?.stopped && p.trades > 0 && { note: `This order stops at half: ${manyShares(p.trades)}.`, text: `${p.stopped.why}.`, bad: true },
    p?.crossesControl && { note: t ? 'This order takes over the company.' : 'This order would take over the company.', text: past, bad: true },
    ...(p?.warning && t ? warningLines(p.warning, name) : []),
    ...(t ? takeoverLines(t, name, own.funding) : []),
    row('Average price per share', of(p, (x) => (x.cash > 0 ? x.average : null), price)), row('Cost of trading, in that', of(p, (x) => x.tradingCost, usd)), row('Your order moves the price', of(p, (x) => x.priceMove, (x) => fine(x, true))),
    !t && row(`Your part of ${p?.name ?? 'the company'}`, of(p, (x) => x.partAfter, fine), { from: of(p, (x) => x.partBefore, fine), tone: 'amber' }),
    !t && buy && p !== null && p.toControl > 0 && row('Shares you lack for a takeover, before this', shares(p.toControl)),
    row('Your own cash afterwards', of(p, (x) => x.ownCashAfter, usd)),
  );
}
/** Why our company may not be able to carry the takeover, and the figures behind it. The order can still be given. */
function warningLines(w: NonNullable<Figures<'shareOrder'>['warning']>, name: string): Item[] {
  return list(
    { note: `Warning: this can sink ${name}.`, text: `${w.reasons.map((r) => r.text).join(' ')} ${w.assumes}`, bad: true },
    row('New debt, with what the other company owes', usd(w.debt.added), { kind: 's', tone: 'amber' }), row('Interest a week, afterwards', usd(w.interest), { kind: 's' }), row('Paid back on loans a week', usd(w.repayments), { kind: 's' }),
    row('Both earned a week, over the last year', usd(w.profit), { kind: 's', tone: tone(w.profit < w.interest + w.repayments, 'bad') }), row('Cash and unused credit, afterwards', usd(w.funds), { kind: 's' }),
    row('which lasts, if nothing changes', w.weeks === null ? 'as long as the loan runs' : `about ${many(w.weeks, 'week')}`, { kind: 's', tone: tone(w.weeks !== null, 'bad') }),
    row('Credit rating, by these figures', w.rating.after, { from: w.rating.before, kind: 's' }), row('Complexity load, of the cap', of(w.load, (x) => x.after, pct), { from: pct(w.load.before), kind: 's' }),
  );
}
/** The server leaves out what would come with the other company, as its books are its own. Those lines stay, without a figure. */
function takeoverLines(t: NonNullable<Figures<'shareOrder'>['takeover']>, name: string, f: Funding): Item[] {
  return list(
    row('Its shares count for, each', price(t.price)), ...(t.path === 'cash' ? [row(`${name} pays all other holders, in cash`, usd(t.bill), { kind: 'b' }), row('to its founder', usd(t.toFounder), { kind: 's' }), row('to everyone else', usd(t.toOthers), { kind: 's' })]
      : [row(`${name} pays its founder, in cash`, usd(t.bill), { kind: 'b' })]), row(`of that, the ${pct(t.premiumRate)} premium for giving up the company`, usd(t.premium), { kind: 's' }),
    row('from its cash', usd(t.fromCash), { kind: 's' }), row('from its credit line', usd(t.fromCredit), { kind: 's', tone: tone(t.fromCredit > 0, 'amber') }),
    t.loan > 0 ? row(`${years(t.loanWeeks).replace(/ years$/, '')}-year loan at ${pct(t.loanRate)}`, `${usd(t.loan)} · ${usd(t.loanWeekly)} a week`, { kind: 's', tone: 'amber' }) : row('with a loan', 'none needed', { kind: 's' }),
    ...(t.path === 'shares' ? [row(`All other shares become shares of ${name}, at`, price(t.buyerPrice)), row('new shares for you', shares(t.newForYou), { kind: 's' }), row('new shares for the other holders', shares(t.newForOthers), { kind: 's' })]
      : [you(`${name} stays private and gives out no shares. What you hold of the other company goes into it.`)]),
    t.entryTax > 0 && row('Entry tax, from your own cash', usd(t.entryTax), { tone: 'amber' }), t.entryTax > 0 && row('on what you paid for your shares in all', usd(t.counted), { kind: 's' }),
    row(`All it costs: this order${t.entryTax > 0 ? ', the entry tax' : ''} and what ${name} pays`, usd(t.total), { kind: 'b' }),
    row(`Your part of ${name}`, pct(t.ownPartAfter), { from: pct(t.ownPartBefore), tone: t.ownPartAfter < t.ownPartBefore ? 'amber' : 'good' }),
    ...((t.severance ?? 0) > 0 ? [row('Severance of its executives, out of its own cash', usd(t.severance), { tone: 'amber' }), t.cashLeft !== null && row('leaves of the cash in its last published books', usd(t.cashLeft), { from: usd(t.cashInBooks), kind: 's' })] : []),
    row(`Buildings and cash ${name} gets`, GAP), row('and takes on debts and taxes of', GAP, { kind: 's' }), row('All its debt', GAP, { from: usd(f.allDebt) }), row('Complexity load', GAP, { from: pct(t.loadBefore) }), row('Credit rating', GAP, { from: t.gradeBefore }),
    you('What the other company owns and owes is not told before it is yours. A load above 100% slows your people down, so you may have to sell buildings.'),
  );
}
export function bondTradeStrip(p: Figures<'bondOrder'> | null, b: Board['bonds'][number]): Cell4[] {
  return [['Price', `$${one(b.price === null ? null : b.price / 100)}`, 'per $100'], ['Pays', pct(b.coupon), `yields ${pct(b.yield)}`], ['Left', timeLeft(b.weeksLeft), `rated ${b.rating}`], ['After', of(p, (x) => x.heldAfter, money), p ? `now $${short(p.held)}` : '']];
}
export const bondTradeLines = (p: Figures<'bondOrder'> | null, side: Side, b: Board['bonds'][number]): Item[] => list(
  side === 'buy' ? row('On offer', usd(b.onOffer)) : row('You hold', of(p, (x) => x.held, usd)), row(side === 'buy' ? 'You pay, from your own cash' : 'You get', of(p, (x) => x.cash, usd), { kind: 'b' }),
  row('That is, per $100', of(p, (x) => (x.cash > 0 ? x.per100 : null), price)), row('Cost of trading, in that', of(p, (x) => x.tradingCost, usd)), row('Your order moves the price', of(p, (x) => x.priceMove, (x) => fine(x, true))),
  row(`${side === 'buy' ? 'It pays you' : 'Interest you give up'}${p ? `, every ${p.paymentWeeks} weeks` : ''}`, of(p, (x) => x.perPayment, usd)), row('Paid back in full in', timeLeft(b.weeksLeft)), row('Your own cash afterwards', of(p, (x) => x.ownCashAfter, usd)),
);

// --- skills and closing ---------------------------------------------------------------------
export function courseLines(p: Figures<'course'> | null, money: OrderEffect | null, level: number): Item[] {
  const c = p?.courses.find((x) => x.level === level) ?? null, next = p?.next?.level === level ? p.next : null;
  return list(
    row('It costs, from your own cash', of(c, (x) => x.cost, usd), { kind: 'b' }), row('Your own cash', of(money, (x) => x.after?.ownCash, usd), { from: of(money, (x) => x.before.ownCash, usd) }), row('It takes', of(c, (x) => x.weeks, (n) => many(n, 'week'))),
    c?.levels === 0 && you('It raises no level. It is needed to go public.'),
    next && row(`Level in ${p!.industry}`, one(next.levelAfter), { from: one(next.levelBefore), tone: 'good' }), next && row('Workforce skill', pct(next.skillAfter), { from: pct(next.skillBefore), tone: 'good' }), next && row(`Load taken off ${p!.industry}`, pct(next.reliefAfter), { from: pct(next.reliefBefore), tone: 'good' }),
    you('You study one course at a time. What you learn stays with you when you close a company.'),
  );
}
type Closing = PlayerView['me']['founder']['closing'];
type Reserve = Closing['reserve'];
/** What a new start leaves in the grant reserve, and when that is full again. `later`: the start is not today. */
export const reserveLines = (r: Reserve, later = false): Item[] => list(
  row('Left in your grant reserve', usd(r.after)), r.fullInAfter > 0 ? row(later ? 'full again, from that day, in' : 'full again in', realTime(r.fullInAfter), { kind: 's' }) : row('the reserve is then', 'full', { kind: 's' }),
);
/** When the grant takes all there is before the reserve has filled up. How much more waiting would bring is not known: what a founder lacks by then is not either. */
const notFull = (r: Reserve): Item | false => r.fullIn > 0 && r.after === 0 && { say: `Your grant reserve is not full yet, so the grant is all that is in it. If you wait, it is full in ${realTime(r.fullIn)}.`, tone: 'amber' };
/** Something is in the way of a wipe: the full start is not covered, or the last wipe was too short a time ago. Not `refusal`, which also comes when one waits already. */
export const wipeBlocked = (p: Figures<'wipe'> | null): boolean => p !== null && p.wait > 0;
/** What a wipe waits for, in short and in real days, in place of the server's sentence, which counts in weeks. Null when neither wait is in the way. */
export const wipeWait = (p: Figures<'wipe'> | null): string | null => (p === null || p.wait <= 0 ? null
  : `Not possible yet: ${p.waitBetween <= 0 ? 'the full start is covered' : p.waitReserve <= 0 ? 'it can be done again' : 'it becomes possible'} in ${realTime(p.wait)}.`);
/** Why the server refuses a wipe, where the page says it in days. Null for a refusal of any other kind, for which the server's own text is shown. */
export const wipeRefusal = (p: Figures<'wipe'> | null): string | null => (p?.refusalKind === 'reserve' || p?.refusalKind === 'between' ? wipeWait(p) : null);
/** The two waits, each with its own time, and which of them decides when both are in the way. */
function waitNote({ waitReserve: reserve, waitBetween: between }: Figures<'wipe'>): Item {
  const covers = `What you give up and your grant reserve cover the full start in ${realTime(reserve)}.`;
  if (between <= 0) return { note: 'Not possible yet: it always gives the full start.', text: `${covers} The reserve fills up by itself.`, bad: true };
  if (reserve <= 0) return { note: 'Not possible yet: the last time was too recent.', text: 'What you give up and your grant reserve would cover the full start today.', bad: true };
  return { note: 'Not possible yet, for two reasons.', text: `${covers} The last time was too recent: that is over in ${realTime(between)}. ${reserve === between ? 'Both take equally long.' : `The ${reserve > between ? 'first' : 'second'} takes longer.`}`, bad: true };
}
/** The start, the grant and what is left of the reserve are always those of the day it becomes possible, which is today when nothing is in the way. */
export function wipeLines(p: Figures<'wipe'> | null): Item[] {
  const blocked = wipeBlocked(p);
  return list(
    blocked && waitNote(p!), blocked && p!.short > 0 && row('Missing today', usd(p!.short), { kind: 'b', tone: 'amber' }),
    blocked && row(p!.waitReserve > 0 ? 'It becomes possible' : 'It can be done again', `in ${realTime(p!.wait)}, ${monthYear(p!.possibleTick)}`, { kind: 'b' }),
    row('Leaves the game with you, in all', of(p, (x) => x.discarded, usd)),
    blocked && { head: 'On that day, not today' },
    row('Government grant for the new start', of(p, (x) => x.grant, usd)), ...(p ? reserveLines(p.reserve, blocked) : []), blocked && you('This is if your own money stays as it is now.'),
  );
}
/** Which company a close or a wipe is for: the one whose figures the window shows, or else the one on the page. The server refuses the order for any other, and without one. There always is one: a window opens only on a loaded page. */
export const lifeFor = (figures: { life?: string } | null, v: PlayerView | null | undefined): string => (figures?.life ?? v?.me.company.life) as string;
const STARTS = ['resetCompany', 'wipeAccount'];
/**
 * For a waiting order that starts over: the grant it brings and what stays in the reserve. The view has waiting orders carried out, so `closing` there is
 * of the company that comes next, and its reserve now is what this start leaves. Null for other orders, for one that would be refused, and until the view knows of it.
 */
export function startText(o: Order, s: Pick<LiveState, 'fresh' | 'refused' | 'orders'>, v: PlayerView): string | null {
  const starts = s.orders.filter((x) => x.status === 'queued' && STARTS.includes(x.name) && !s.refused.some((r) => r.id === x.id)), { closing: { reserve: r }, wealth } = v.me.founder;
  if (!s.fresh || starts.at(-1)?.id !== o.id) return null;
  return `${o.name === 'resetCompany' ? `Government grant for the new company: ${usd(wealth.grantOwed)}. ` : ''}Left in your grant reserve: ${usd(r.now)}, ${r.fullIn > 0 ? `full again in ${realTime(r.fullIn)}` : 'so it is full'}.`;
}
/** For a waiting order that starts over and would be refused as things stand: why, as a sentence. Null for any other. */
export function startRefused(o: Order, s: Pick<LiveState, 'refused'>): { head: string; reason: string } | null {
  const no = o.status === 'queued' && STARTS.includes(o.name) ? s.refused.find((r) => r.id === o.id) : undefined;
  return no ? { head: `${o.name === 'resetCompany' ? 'The order to close the company' : 'The order to start over completely'} will be refused as things stand.`, reason: sentence(no.reason) } : null;
}
export const SPANS = ['workforce', 'footprint', 'vertical'] as const;
export const SPAN_SHORT = { workforce: 'Workforce', footprint: 'Footprint', vertical: 'Vertical' };
/** A bonus to learning speed, with a second decimal while it is too small for one. */
export const bonus = (x: number | null): string => pct(x, x !== null && x > 0 && x < 0.001 ? 2 : 1, true);
/** The last check before closing the company. `give` is the part of the cash given up, in percent; `heldAt` the load that counts. */
export function closingLines(v: Closing, company: string, give: number, heldAt: number): Item[] {
  const name = briefName(company), ready = v.weeksShort === 0, minus = (label: string, c: number, more: More = {}): Row => row(label, usd(-c), { tone: c > 0 ? 'bad' : undefined, ...more });
  return list(
    v.points > 0 ? { note: `${bonus(v.points)} learning speed`, text: `for skills that grew ${pct(v.growth)} in this run. ${SPANS.map((k) => `${SPAN_SHORT[k]} ${bonus(v.gained[k])}`).join(', ')}.` }
      : { note: 'No bonus today.', text: `${ready ? 'Your skills have not grown in this run.' : `The company has held ${pct(heldAt, 0)} of its cap for ${v.weeksAtCap} of ${v.weeksNeeded} weeks, ${v.weeksShort} short.`}${v.given > 0 ? ` The ${usd(v.given)} you chose to give up would buy nothing.` : ''}` },
    { head: 'Sold' }, row('Buildings and land, at market', usd(v.assets)), row(`Stock, at ${pct(v.stockAt, 0)} of cost`, usd(v.stock)), (v.research ?? 0) > 0 && row('Research, to the government', usd(v.research)), v.heldBonds > 0 && row('Bonds of other companies, to investors', usd(v.heldBonds)), row('Cash in the company', usd(v.cash)),
    { head: 'Paid first' }, minus('Credit line', v.owed.creditLine), v.owed.takeoverLoan > 0 && minus('Takeover loan', v.owed.takeoverLoan), (v.owed.absenceLoan ?? 0) > 0 && minus('Government absence loan', v.owed.absenceLoan), minus(v.owed.bondCount ? many(v.owed.bondCount, 'bond') : 'Bonds', v.owed.bonds), minus('Taxes and bond interest owed', v.owed.taxesAndInterest),
    v.severance > 0 && minus('Severance of your executives', v.severance),
    v.shortfall > 0 && row('Lenders lose, not you', usd(v.shortfall), { tone: 'amber' }), minus(`Outside holders, ${pct(1 - v.part)} of what is left`, v.outside),
    { head: 'Yours' }, row(`Your part, ${pct(v.part)}`, usd(v.founderPart)), v.grantBack > 0 && minus('Restart grant goes back', v.grantBack), minus(`Given up for a bonus, ${give}%`, v.given), minus('Exit tax', v.tax),
    row('on the cash you would hold, your own included', usd(v.taxed), { kind: 's' }), row(v.taxedBefore > v.allowance ? 'free, as it was taxed at an earlier exit, up to' : 'free of tax, up to', usd(v.taxFree), { kind: 's' }), row('You take home', usd(v.payout), { kind: 'b', tone: v.payout < 0 ? 'bad' : 'good' }),
    { head: 'Cash you put into it' }, row('Put in so far', usd(v.entry.putIn)), row('tax paid on the way in, not given back', usd(v.entry.paid), { kind: 's', tone: tone(v.entry.paid > 0, 'amber') }), row('could still go in tax-free', usd(v.entry.left), { kind: 's' }),
    { head: 'Kept and new start' }, row('You keep', 'skills, experience, courses'), row('and your investments', usd(v.investments), { kind: 's' }), row('New company starts with', `${usd(v.nextInjection)} of your cash`), row('and a government grant', usd(v.grant), { kind: 's' }), ...reserveLines(v.reserve), row('Your own cash after that', usd(v.ownCashAfter), { kind: 's' }), notFull(v.reserve),
    { say: `It happens when the week is resolved. Until orders close you can take it back under Orders; after that it cannot be undone. Every building, contract and share of ${name} is then gone${v.weeksNeeded > 0 && v.weeksAtCap > 0 ? `, and the ${many(v.weeksAtCap, 'week')} start again from 0` : ''}.`, tone: 'bad' },
  );
}
