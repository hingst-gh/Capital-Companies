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
const DETAILS: (keyof AbsenceView)[] = ['frozenSinceWeek', 'findsReleased', 'debtsReplaced', 'govLoan', 'paidWhileAway', 'holdingsSold'];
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
export interface Frozen {
  mode: Exclude<FreezeMode, 'none'>;
  /** Set once the player has pressed the button. */ rejoining: Rejoining | null;
  sinceWeek: number | null; finds: number;
  /** A rate is null where there is none, as for a coupon that was not paid. */
  debts: { total: number; items: { kind: string; amount: number; rate: number | null }[] };
  /** The parts of them that the company's cash paid, and then the owner's own. The loan is for the rest. */ fromCompany: number; fromOwn: number;
  /** Tax on that money, on top of it. The server sends it only where there is one. */ entryTax: number;
  paid: { total: number; split: [name: string, amount: number][] };
  loan: { balance: number; rate: number | null; firstWeek: number | null; /** The first payment as things stand. */ weekly: number | null; /** Weeks without a payment, and the part of the profit that is paid. */ grace: number | null; share: number | null } | null;
  sold: { personal: Sale; company: Sale };
}
const saleOf = (x: unknown): Sale => { const s = object(x); return { total: num(s.total) ?? 0, items: list(s.items).map((i) => ({ kind: text(i.kind) ?? '', name: text(i.name) ?? text(i.companyId) ?? '', units: num(i.units), price: num(i.price), proceeds: num(i.proceeds) ?? 0 })) }; };
/** From `POST /rejoin`. It took the request, so the company is on its way back whatever else it says. */
export const rejoinAnswer = (x: unknown): Rejoining => ({ resumesAt: text(object(x).resumesAt) });

/** From `company` of the view, or null when the company is not frozen. */
export function readFrozen(company: unknown): Frozen | null {
  const mode = freezeMode(company);
  if (mode === 'none') return null;
  const f = freezeIn(object(company)), debts = object(f.debtsReplaced), paid = object(f.paidWhileAway), loan = object(f.govLoan), sold = object(f.holdingsSold), balance = num(loan.balance);
  return {
    mode, rejoining: f.rejoining ? rejoinAnswer(f.rejoining) : null, sinceWeek: num(f.frozenSinceWeek), finds: num(f.findsReleased) ?? 0,
    debts: { total: num(debts.total) ?? 0, items: list(debts.items).map((d) => ({ kind: text(d.kind) ?? '', amount: num(d.amount) ?? 0, rate: d.kind === 'bondInterest' ? null : num(d.rate) })) },
    fromCompany: num(f.paidFromCompany) ?? 0, fromOwn: num(f.paidFromPersonal) ?? 0, entryTax: num(f.entryTaxPaid) ?? 0,
    paid: { total: num(paid.total) ?? 0, split: Object.entries(paid).filter((e): e is [string, number] => e[0] !== 'total' && (num(e[1]) ?? 0) > 0) },
    loan: balance ? { balance, rate: num(loan.rate), firstWeek: num(loan.firstPaymentWeek), weekly: num(loan.weeklyPayment), grace: num(loan.graceWeeks), share: num(loan.profitShare) } : null,
    sold: { personal: saleOf(sold.personal), company: saleOf(sold.company) },
  };
}

const DEBTS: Record<string, [one: string, more: string]> = {
  creditLine: ['credit line', 'credit lines'], bond: ['bond', 'bonds'], takeoverLoan: ['takeover loan', 'takeover loans'], taxLoan: ['government tax loan', 'government tax loans'], overdraft: ['overdraft', 'overdrafts'],
  bondInterest: ['unpaid bond interest', 'unpaid bond interest'], taxBill: ['tax bill', 'tax bills'],
};
const COSTS: Record<string, string> = { lanes: 'freight lanes', lane: 'freight lanes', terminals: 'ports and airfields', terminal: 'ports and airfields', tax: 'taxes', taxes: 'taxes' };
const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const listed = (parts: string[]): string => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);
export const debtName = (kind: string): string => upper(DEBTS[kind]?.[0] ?? 'other debt');

/** What the government loan asks for in a week, with the part of the profit, which the server's figures may leave open. The loan has no last week, so nothing says when it ends. */
export const loanTerms = (share: number | null): string => `each week's interest plus ${share === null ? 'part' : clean(pct(share))} of your average weekly profit`;

export interface FrozenRow { id: 'frozen' | 'finds' | 'debts' | 'company' | 'own' | 'loan' | 'interest' | 'paid' | 'sold' | 'cash' | 'companyCash'; title: string; /** Can be empty. */ note: string; value: string; /** Opens a list. */ opens?: 'debts' | 'sold' }
/**
 * The rows, without those that have nothing to say. `week` is the coming week, `cash` what the player and the company have now, `days` how long one is away
 * before a freeze, if that is known. The server counts the week of the first payment from the week the company resumes with, or would if its player came back now.
 */
export function frozenRows(f: Frozen, week: number, cash: { own: number | null; company: number | null }, days: number | null): FrozenRow[] {
  const { lanes = 0, terminals = 0 } = Object.fromEntries(f.paid.split);
  // While the company stands still its loan bears no interest: what it holds beyond the costs paid later is debt that nobody's own cash covered.
  const rows: FrozenRow[] = [], { debts, loan, paid } = f, settled = f.fromCompany + f.fromOwn, rest = loan !== null && loan.balance > paid.total, { personal, company } = f.sold, sold = personal.total + company.total, holdings = personal.items.length + company.items.length;
  if (f.sinceWeek !== null) { const ago = week - f.sinceWeek; rows.push({ id: 'frozen', title: 'The company was frozen.', note: days === null ? '' : `You had been away for ${many(days, 'day')}.`, value: ago > 0 ? `${many(ago, 'week')} ago` : 'this week' }); }
  if (f.finds > 0) rows.push({ id: 'finds', title: 'Survey finds were released.', note: 'They went on the public list.', value: count(f.finds) });
  if (debts.total > 0) {
    const kinds = [...new Set(debts.items.map((d) => d.kind))].map((k) => { const n = debts.items.filter((d) => d.kind === k).length, [one, more] = DEBTS[k] ?? ['other debt', 'other debts']; return n > 1 && more !== one ? `${n} ${more}` : one; });
    rows.push({ id: 'debts', title: 'Your debts were paid off.', note: `${kinds.length ? `${upper(listed(kinds))}. ` : ''}Your lenders were repaid in full.`, value: usd(debts.total), opens: debts.items.length ? 'debts' : undefined });
  }
  if (f.fromCompany > 0) rows.push({ id: 'company', title: `Your company paid ${usd(f.fromCompany)} of its debts from its own cash.`, note: '', value: '' });
  if (f.fromOwn > 0) rows.push({ id: 'own', title: `You paid ${usd(f.fromOwn)} of your company's debts from your own cash.`, note: f.entryTax > 0 ? `You also paid ${usd(f.entryTax)} of entry tax on it.` : '', value: '' });
  if (loan) {
    // The server's figure is the first payment, which moves with the profit until the last month before it closes.
    const from = loan.firstWeek !== null ? `From week ${loan.firstWeek}` : loan.grace !== null ? `After ${many(loan.grace, 'week')}` : 'Some weeks later', pays = `${from} you pay ${loanTerms(loan.share)}${loan.weekly ? `, about ${usd(loan.weekly)} to start` : ''}.`;
    const rests = loan.firstWeek !== null && loan.grace ? `, and nothing is due for the first ${many(loan.grace, 'week')}` : '';
    rows.push({ id: 'loan', title: settled > 0 && rest ? 'You owe a government loan for the rest.' : debts.total > 0 && !(settled > 0) ? 'You owe one government loan in their place.' : 'You owe a government loan.', note: `${loan.rate === null ? '' : `At ${clean(rate(loan.rate))} a year${debts.total > 0 && !(paid.total > 0) ? ', matching your old rates' : ''}. `}Interest starts again when the company resumes${rests}. ${pays}`, value: usd(loan.balance) });
    rows.push({ id: 'interest', title: 'No interest built up while away.', note: 'The loan is frozen with the company.', value: usd(0) });
  }
  if (paid.total > 0) {
    const parts = paid.split.map(([k, amount]) => `${COSTS[k] ?? 'other costs'} ${usd(amount)}`);
    rows.push({ id: 'paid', title: 'Some costs were still paid.', note: [parts.length && `${upper(listed(parts))}.`, loan && 'The government paid them, and they are part of your loan.'].filter(Boolean).join(' '), value: usd(paid.total) });
  }
  if (sold > 0) rows.push({ id: 'sold', title: 'Your investments were sold for cash.', note: `${holdings ? `${many(holdings, 'holding')} in other companies, bought` : 'Bought'} by the government.`, value: usd(sold), opens: holdings ? 'sold' : undefined });
  if (cash.own !== null) rows.push({ id: 'cash', title: 'Cash', note: `Your own cash${personal.total > 0 ? ', with that sale added' : ''}${f.fromOwn > 0 ? `${personal.total > 0 ? ' and' : ','} what you paid for the company taken off` : ''}.`, value: usd(cash.own) });
  // At the freeze the company keeps a reserve. Its cash pays for lanes, ports and airfields only with what it has beyond that, and it has nothing beyond when it could not pay all its debts alone.
  const services = listed([lanes > 0 && COSTS.lanes, terminals > 0 && COSTS.terminals].filter((x) => x !== false)), went = f.fromCompany > 0, bore = services !== '' && went && f.fromOwn === 0 && !rest;
  const off = listed([went && 'what went to its debts', bore && `the cost of ${services}`].filter((x) => x !== false)), none = services !== '' && !bore && cash.company === 0;
  if ((company.total > 0 || went || none) && cash.company !== null) {
    const moved = company.total > 0 ? `With the sale of its own holdings added${off && `, and ${off} taken off`}.` : off && `With ${off} taken off.`;
    rows.push({ id: 'companyCash', title: 'Company cash', note: [moved, none && `There was none for ${services}.`].filter(Boolean).join(' '), value: usd(cash.company) });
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
