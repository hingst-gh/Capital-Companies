/**
 * A frozen company: how things stand with it, and what its notice shows. The server freezes the company of a player who stays away, and POST /rejoin ends that.
 * No React and no browser here. Every part of the answer counts only if it is there, so that an older server's shorter one works too.
 */
import { timeText } from './clock.ts';
import type { Stage } from './clock.ts';
import { clean, count, many, manyShares, pct, rate, price, timeOfDay, usd } from './format.ts';
import type { AbsenceView } from '../shared/api.ts';

type Loose = Record<string, unknown>;
const object = (x: unknown): Loose => (typeof x === 'object' && x !== null ? (x as Loose) : {});
const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null), text = (x: unknown): string | null => (typeof x === 'string' && x ? x : null);
const list = (x: unknown): Loose[] => (Array.isArray(x) ? x.map(object) : []);

/**
 * How things stand with a freeze. Every screen asks this, and nothing else decides it.
 * - `none`: the company runs.
 * - `old`: it is frozen, and the server tells no details of it. Such a server has no POST /rejoin and resumes the company by itself once its player is back.
 * - `frozen`: it stays frozen until the player rejoins.
 * - `rejoining`: the player has, and it resumes with the next published week. Orders that wait for the week are taken; what happens at once is not.
 */
export type FreezeMode = 'none' | 'old' | 'frozen' | 'rejoining';
const DETAILS: (keyof AbsenceView)[] = ['frozenSinceWeek', 'findsReleased', 'debtsReplaced', 'earlierLoan', 'govLoan', 'paidWhileAway', 'holdingsSold'];
/** What is read here of `company`, by the server's own names: none of it is sure to be there, but a name the server does not have is an error. */
type Told = Partial<Record<keyof AbsenceView | 'frozen' | 'rejoining', unknown>>;
/** The details stand in `frozen`, or beside it. */
const freezeIn = (c: Loose): Told => ({ ...c, ...object(c.frozen) });
/** From `company` of the view. */
export function freezeMode(company: unknown): FreezeMode {
  const c = object(company), f = freezeIn(c);
  return !c.frozen ? 'none' : f.rejoining ? 'rejoining' : DETAILS.some((k) => f[k] !== undefined && f[k] !== null) ? 'frozen' : 'old';
}
/** Why a frozen company takes no orders. `FROZEN` also stands for the server's refusal with the code `frozen`. */
export const FROZEN = 'Your company is frozen. Rejoin the world to place orders.', FROZEN_OLD = 'Your company is frozen. It resumes when this week resolves.';
/** This device's time, and the server's clock less this device's. */
export interface Times { now: number; offset: number }
/** ", around 18:00": when a company on its way back resumes. Nothing while that is not known, or once the time has passed. */
export function resumeTime(company: unknown, { now, offset }: Times): string {
  const at = Date.parse(readFrozen(company)?.rejoining?.resumesAt ?? '') - offset;
  return at > now ? `, around ${timeOfDay(at, now)}` : '';
}
/** Why something cannot be ordered because of a freeze, or null. `atOnce`: the server carries it out at once, which it does only for a company that runs. */
export function freezeBlock(company: unknown, atOnce: boolean, times: Times): string | null {
  const mode = freezeMode(company);
  return mode === 'old' ? FROZEN_OLD : mode === 'frozen' ? FROZEN : mode === 'rejoining' && atOnce ? `Trading, Finish now and Source now start again when your company resumes${resumeTime(company, times)}.` : null;
}
/** What to say when the server has refused an order with the code `frozen`. The view may not know of the freeze yet. */
export const frozenRefusal = (company: unknown, times: Times): string => freezeBlock(company, true, times) ?? FROZEN;

/** `resumesAt` is null when the server cannot say. */
export interface Rejoining { resumesAt: string | null }
/**
 * The week a company on its way back goes on with: the one that is open or being resolved, or the one after it, when its player came back after the
 * orders for the first had closed. The server then has no time to give yet, and nor has it while a week is held, when it can be either.
 */
export const resumesWith = (r: Rejoining, stage: Stage): 'this' | 'next' | 'unknown' => (r.resumesAt !== null || stage === 'open' ? 'this' : stage === 'held' ? 'unknown' : 'next');
/** Whether an order given now is carried out as the company resumes. Otherwise it is for the week after that. */
export const inTime = (company: unknown, stage: Stage): boolean => { const r = readFrozen(company)?.rejoining; return !!r && !(resumesWith(r, stage) === 'this' && stage !== 'open'); };
export interface Sold { kind: string; name: string; units: number | null; price: number | null; proceeds: number }
export interface Sale { total: number; items: Sold[] }
export interface Costs { total: number; /** Those above zero. */ split: [name: string, amount: number][] }
export interface Frozen {
  mode: Exclude<FreezeMode, 'none'>;
  /** Set once the player has pressed the button. */ rejoining: Rejoining | null;
  sinceWeek: number | null; finds: number;
  /** A rate is null where there is none, as for a coupon that was not paid. */
  debts: { total: number; items: { kind: string; amount: number; rate: number | null }[] };
  /** What was still owed of the loan for an earlier absence. Null when the server does not say. */ earlier: number | null;
  /** The parts of both that the company's cash paid, and then the owner's own. The loan is for the rest. */ fromCompany: number; fromOwn: number;
  /** Tax on that money, on top of it. The server sends it only where there is one. */ entryTax: number;
  /** What the government lent for costs that came later. */ paid: Costs;
  /** What the company's own cash paid for the same before that. */ spent: Costs;
  loan: { balance: number; rate: number | null; firstWeek: number | null; /** The first payment as things stand. */ weekly: number | null; /** Weeks without a payment, and the part of the profit that is paid. */ grace: number | null; share: number | null } | null;
  sold: { personal: Sale; company: Sale };
}
const saleOf = (x: unknown): Sale => { const s = object(x); return { total: num(s.total) ?? 0, items: list(s.items).map((i) => ({ kind: text(i.kind) ?? '', name: text(i.name) ?? text(i.companyId) ?? '', units: num(i.units), price: num(i.price), proceeds: num(i.proceeds) ?? 0 })) }; };
const costsOf = (x: unknown): Costs => ({ total: num(object(x).total) ?? 0, split: Object.entries(object(x)).filter((e): e is [string, number] => e[0] !== 'total' && (num(e[1]) ?? 0) > 0) });
/** From `POST /rejoin`. It took the request, so the company is on its way back whatever else it says. */
export const rejoinAnswer = (x: unknown): Rejoining => ({ resumesAt: text(object(x).resumesAt) });

/** From `company` of the view, or null when the company is not frozen. */
export function readFrozen(company: unknown): Frozen | null {
  const mode = freezeMode(company);
  if (mode === 'none') return null;
  const f = freezeIn(object(company)), debts = object(f.debtsReplaced), loan = object(f.govLoan), sold = object(f.holdingsSold), balance = num(loan.balance);
  return {
    mode, rejoining: f.rejoining ? rejoinAnswer(f.rejoining) : null, sinceWeek: num(f.frozenSinceWeek), finds: num(f.findsReleased) ?? 0,
    debts: { total: num(debts.total) ?? 0, items: list(debts.items).map((d) => ({ kind: text(d.kind) ?? '', amount: num(d.amount) ?? 0, rate: d.kind === 'bondInterest' ? null : num(d.rate) })) },
    earlier: num(f.earlierLoan), fromCompany: num(f.paidFromCompany) ?? 0, fromOwn: num(f.paidFromPersonal) ?? 0, entryTax: num(f.entryTaxPaid) ?? 0,
    paid: costsOf(f.paidWhileAway), spent: costsOf(object(f.paidWhileAway).fromCash),
    loan: balance ? { balance, rate: num(loan.rate), firstWeek: num(loan.firstPaymentWeek), weekly: num(loan.weeklyPayment), grace: num(loan.graceWeeks), share: num(loan.profitShare) } : null,
    sold: { personal: saleOf(sold.personal), company: saleOf(sold.company) },
  };
}

const DEBTS: Record<string, [one: string, more: string]> = {
  creditLine: ['credit line', 'credit lines'], bond: ['bond', 'bonds'], takeoverLoan: ['takeover loan', 'takeover loans'], taxLoan: ['government tax loan', 'government tax loans'], overdraft: ['overdraft', 'overdrafts'],
  bondInterest: ['unpaid bond interest', 'unpaid bond interest'], taxBill: ['tax bill', 'tax bills'],
};
const COSTS: Record<string, string> = { lanes: 'freight lanes', lane: 'freight lanes', terminals: 'ports and airfields', terminal: 'ports and airfields', tax: 'taxes', taxes: 'taxes' };
/** What was paid for, in a list: "freight lanes, ports, airfields and taxes". */
const costNames = (c: Costs): string => listed([...new Set(c.split.flatMap(([k]) => (COSTS[k] ?? 'other costs').split(' and ')))]);
/** The same with the amounts. */
const costAmounts = (c: Costs): string => `${upper(listed(c.split.map(([k, amount]) => `${COSTS[k] ?? 'other costs'} ${usd(amount)}`)))}.`;
const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const listed = (parts: string[]): string => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);
export const debtName = (kind: string): string => upper(DEBTS[kind]?.[0] ?? 'other debt');

/** What the government loan asks for in a week, with the part of the profit, which the server's figures may leave open. The loan has no last week, so nothing says when it ends. */
export const loanTerms = (share: number | null): string => `each week's interest plus ${share === null ? 'part' : clean(pct(share))} of your average weekly profit`;

export interface FrozenRow { id: 'frozen' | 'finds' | 'debts' | 'earlier' | 'company' | 'own' | 'loan' | 'interest' | 'spent' | 'paid' | 'sold' | 'cash' | 'companyCash'; title: string; /** Can be empty. */ note: string; value: string; /** Opens a list. */ opens?: 'debts' | 'sold' }
/**
 * The rows, without those that have nothing to say. `week` is the coming week, `cash` what the player and the company have now, `days` how long one is away
 * before a freeze, if that is known. The server counts the week of the first payment from the week the company resumes with, or would if its player came back now.
 */
export function frozenRows(f: Frozen, week: number, cash: { own: number | null; company: number | null }, days: number | null): FrozenRow[] {
  const rows: FrozenRow[] = [], { debts, loan, paid, spent } = f, earlier = f.earlier ?? 0, settled = f.fromCompany + f.fromOwn, { personal, company } = f.sold, sold = personal.total + company.total, holdings = personal.items.length + company.items.length;
  // The debts and the earlier loan were paid by the company, by its owner and by the government: what the first two left is in the loan. A server that does not tell of an
  // earlier loan leaves the loan to go by, which bears no interest while the company stands still: what it holds beyond the costs paid later.
  const rest = loan !== null && (f.earlier === null ? loan.balance > paid.total : debts.total + earlier > settled);
  if (f.sinceWeek !== null) { const ago = week - f.sinceWeek; rows.push({ id: 'frozen', title: 'The company was frozen.', note: days === null ? '' : `You had been away for ${many(days, 'day')}.`, value: ago > 0 ? `${many(ago, 'week')} ago` : 'this week' }); }
  if (f.finds > 0) rows.push({ id: 'finds', title: 'Survey finds were released.', note: 'They went on the public list.', value: count(f.finds) });
  if (debts.total > 0) {
    const kinds = [...new Set(debts.items.map((d) => d.kind))].map((k) => { const n = debts.items.filter((d) => d.kind === k).length, [one, more] = DEBTS[k] ?? ['other debt', 'other debts']; return n > 1 && more !== one ? `${n} ${more}` : one; });
    rows.push({ id: 'debts', title: 'Your debts were paid off.', note: `${kinds.length ? `${upper(listed(kinds))}. ` : ''}Your lenders were repaid in full.`, value: usd(debts.total), opens: debts.items.length ? 'debts' : undefined });
  }
  if (earlier > 0) rows.push({ id: 'earlier', title: 'You still owed a government loan from an earlier absence.', note: '', value: usd(earlier) });
  if (f.fromCompany > 0) rows.push({ id: 'company', title: `Your company paid ${usd(f.fromCompany)} of its debts from its own cash.`, note: '', value: '' });
  if (f.fromOwn > 0) rows.push({ id: 'own', title: `You paid ${usd(f.fromOwn)} of your company's debts from your own cash.`, note: f.entryTax > 0 ? `You also paid ${usd(f.entryTax)} of entry tax on it.` : '', value: '' });
  if (loan) {
    // The server's figure is the first payment, which moves with the profit until the last month before it closes.
    const from = loan.firstWeek !== null ? `From week ${loan.firstWeek}` : loan.grace !== null ? `After ${many(loan.grace, 'week')}` : 'Some weeks later', pays = `${from} you pay ${loanTerms(loan.share)}${loan.weekly ? `, about ${usd(loan.weekly)} to start` : ''}.`;
    const rests = loan.firstWeek !== null && loan.grace ? `, and nothing is due for the first ${many(loan.grace, 'week')}` : '';
    rows.push({ id: 'loan', title: settled > 0 && rest ? 'You owe a government loan for the rest.' : settled > 0 ? 'You owe a government loan.' : debts.total > 0 ? 'You owe one government loan in their place.' : earlier > 0 ? 'You still owe that loan.' : 'You owe a government loan.', note: `${loan.rate === null ? '' : `At ${clean(rate(loan.rate))} a year${debts.total > 0 && !(paid.total > 0) ? ', matching your old rates' : ''}. `}Interest starts again when the company resumes${rests}. ${pays}`, value: usd(loan.balance) });
    rows.push({ id: 'interest', title: 'No interest built up while away.', note: 'The loan is frozen with the company.', value: usd(0) });
  }
  if (spent.total > 0) rows.push({ id: 'spent', title: `Your company paid ${usd(spent.total)} from its own cash${spent.split.length ? ` for ${costNames(spent)}` : ''} while you were away.`, note: spent.split.length > 1 ? costAmounts(spent) : '', value: '' });
  // Its own cash came first, so what the government paid is then the rest.
  if (paid.total > 0) rows.push({ id: 'paid', title: spent.total > 0 ? 'The government paid the rest of these costs.' : 'Some costs were still paid.', note: [paid.split.length && costAmounts(paid), loan && (spent.total > 0 ? 'This is part of your loan.' : 'The government paid them, and they are part of your loan.')].filter(Boolean).join(' '), value: usd(paid.total) });
  if (sold > 0) rows.push({ id: 'sold', title: 'Your investments were sold for cash.', note: `${holdings ? `${many(holdings, 'holding')} in other companies, bought` : 'Bought'} by the government.`, value: usd(sold), opens: holdings ? 'sold' : undefined });
  if (cash.own !== null) rows.push({ id: 'cash', title: 'Cash', note: `Your own cash${personal.total > 0 ? ', with that sale added' : ''}${f.fromOwn > 0 ? `${personal.total > 0 ? ' and' : ','} what you paid for the company taken off` : ''}.`, value: usd(cash.own) });
  const went = f.fromCompany > 0, lent = costNames(paid), none = lent !== '' && !(spent.total > 0) && cash.company === 0;
  const off = listed([went && 'what went to its debts', spent.total > 0 && (spent.split.length ? `the cost of ${costNames(spent)}` : 'what it paid while you were away')].filter((x) => x !== false));
  if ((company.total > 0 || off || none) && cash.company !== null) {
    const moved = company.total > 0 ? `With the sale of its own holdings added${off && `, and ${off} taken off`}.` : off && `With ${off} taken off.`;
    rows.push({ id: 'companyCash', title: 'Company cash', note: [moved, none && `There was none for ${lent}.`].filter(Boolean).join(' '), value: usd(cash.company) });
  }
  return rows;
}
/** What was sold, in a line: "1,200 shares at $24.60". A bond's units are cents of what it pays back, and its price is for $100 of that. */
export const soldNote = (s: Sold): string => { const bond = /bond/i.test(s.kind), at = s.price === null ? '' : ` at ${price(s.price)}`; return s.units === null ? (bond ? 'bonds' : 'shares') : bond ? `${usd(s.units)} of bonds${at && `${at} for each $100`}` : `${manyShares(s.units)}${at}`; };

const left = (f: Frozen, now: number): number | null => { const at = f.rejoining?.resumesAt, ms = at ? Date.parse(at) - now : NaN; return Number.isNaN(ms) ? null : ms; };
const when = (f: Frozen, now: number): string => { const ms = left(f, now); return ms !== null && ms > 0 ? `, in ${timeText(ms)}` : ''; };
/** The sentence under "Your company stands still." `now` is the server's time. */
export function frozenIntro(f: Frozen, now: number, stage: Stage = 'open'): string {
  if (!f.rejoining) return 'You were away for a long time. Your company made and sold nothing while it was frozen, and nothing can be ordered until you rejoin.';
  const back = resumesWith(f.rejoining, stage);
  return `You are back. ${back === 'this' ? `It resumes when this week is published${when(f, now)}.` : back === 'next' ? 'Orders for this week had closed, so it resumes a week later.' : 'It resumes once the game goes on.'}`;
}
export function frozenBanner(f: Frozen, now: number, stage: Stage = 'open'): string {
  if (f.mode === 'old') return FROZEN_OLD;
  if (!f.rejoining) return 'Your company is frozen.';
  const ms = left(f, now), back = resumesWith(f.rejoining, stage);
  if (back === 'unknown') return 'Resuming once the game goes on.';
  if (back === 'next') return 'Resuming a week after this one. Orders you place now apply then.';
  return `Resuming ${ms !== null && ms > 0 ? `in ${timeText(ms)}` : 'when this week is published'}. Orders you place now apply ${stage === 'open' ? 'then' : 'a week later'}.`;
}
/** Under the button. The payments of a loan start some weeks after its interest, which its row says. */
export const rejoinNote = (stage: Stage, loan: boolean): string => `${stage === 'open' ? 'Your company resumes when the current week is published.' : 'Orders for this week have closed, so your company resumes a week later.'}${loan ? ' Interest on the loan starts again then.' : ''}`;
