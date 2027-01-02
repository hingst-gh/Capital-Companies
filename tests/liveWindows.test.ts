/** Windows of the live app: what they ask the server, what they list from its answers, and when and how their orders go out. The answers are those of the real previews. */
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { GONE } from '../src/db/orders.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { setCatalog } from '../src/live/catalog.ts';
import { LiveError, createClient } from '../src/live/client.ts';
import * as C from '../src/live/consequences.ts';
import type { Item } from '../src/live/consequences.ts';
import { monthYear, price, realTime, setExact, shares, usd } from '../src/live/format.ts';
import { Orders } from '../src/live/Orders.tsx';
import { hasPhrase, orderText, resultText } from '../src/live/orders.ts';
import { AT_ONCE, NOTHING, PAUSE_MS, createAsker, createSender, effect, emptyRefusal, gateOf, isEffect, mostDollars, niceStep, orEffect, payOf, preview, sentText, sharesOf } from '../src/live/preview.ts';
import type { Ask } from '../src/live/preview.ts';
import { Funding } from '../src/live/screens/Funding.tsx';
import { AbsenceLoanWindow, CreditWindow, SellSharesWindow, TaxWindow } from '../src/live/screens/moneyWindows.tsx';
import { ShareOrder } from '../src/live/screens/tradeWindows.tsx';
import type { LiveState } from '../src/live/store.ts';
import type { Args, Catalog, Clock, Order, OrderEffect, PlayerView, Sent } from '../src/live/types.ts';
import { ActionWindow, Acting, Items, PayChoice, Window, refusedIn } from '../src/live/window.tsx';
import type { Acts } from '../src/live/window.tsx';
import { catalogOf } from '../src/server/catalog.ts';
import { ORDER_TYPES, readArgs } from '../src/server/orders/registry.ts';
import { PREVIEWS, orderEffect, runPreview, wrongArgs } from '../src/server/previews.ts';
import { playerView } from '../src/server/views/index.ts';
import { QUIET, fresh } from './orderCases.ts';

const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const draw = (x: ReactNode): string => renderToStaticMarkup(x);
let rich: GameState, listed: GameState, v: PlayerView, lv: PlayerView;
beforeAll(() => {
  setCatalog(plain(catalogOf(E.worldOf(E.newGame(1))) as Catalog));
  rich = fresh({ args: () => [] }); listed = fresh({ args: () => [], listed: true }); v = plain(playerView(rich)); lv = plain(playerView(listed));
});
/** The rich company with a government loan from an absence, four weeks before its first payment. */
function lentTo(): GameState { const s = E.cloneWorld(rich); E.lendToAbsent(s, 'debts', 5_000_55, s.tick, 0.064); return s; }
/** What the server answers, as it does in `http/app.ts`. */
function serve<R>(s: GameState, ask: Ask<R>): R {
  const b = ask.body, c = E.cloneWorld(s);
  if ('order' in b) { expect(readArgs(ORDER_TYPES[b.order], plain(b.args))).toEqual(plain(b.args)); return plain(orderEffect(ORDER_TYPES[b.order], c, b.args)) as R; }
  const type = PREVIEWS[b.preview]; expect(wrongArgs(type, c, b.args)).toBeNull();
  return plain(runPreview(type, c, plain(b.args))) as R;
}
/** The lines as text, and each can be looked up by the start of its label. */
const text = (items: Item[]): string => items.map((x) => ('label' in x ? `${x.label}: ${x.from === undefined ? '' : `${x.from} → `}${x.value}` : 'say' in x ? x.say : 'note' in x ? `${x.note} ${x.text}` : `[${x.head}]`)).join('\n');
const line = (items: Item[], label: string): string => { const x = items.find((i) => 'label' in i && i.label.startsWith(label)); return x && 'label' in x ? x.value : `no line "${label}" in\n${text(items)}`; };
const sound = (items: Item[]): void => { expect(text(items)).not.toMatch(/NaN|undefined|null|\[object|Infinity|n\/a|!/); };

// --- asking ---------------------------------------------------------------------------------
function asking() {
  let time = 0, timers: { at: number; work: () => void }[] = [];
  const open: { body: unknown; ok: (result: unknown) => void; no: (e: unknown) => void }[] = [];
  const asker = createAsker((body) => new Promise((ok, no) => open.push({ body, ok: (result) => ok({ result }), no })), { later: (work, ms) => { const t = { at: time + ms, work }; timers.push(t); return () => { timers = timers.filter((x) => x !== t); }; } });
  const pass = (ms: number): void => { const end = time + ms; for (;;) { const t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!t) break; timers = timers.filter((x) => x !== t); time = t.at; t.work(); } time = end; };
  return { asker, open, pass, pay: (amount: number) => preview('dividend', { amount }) };
}
describe('asking for a preview', () => {
  it('asks an older server for the order instead, when it does not have the preview', async () => {
    const { asker, open } = asking(), m = {}, ask = orEffect(preview('payTaxes', {}), effect('payTaxes', {}));
    asker.want(ask, m); expect(open[0].body).toEqual({ preview: 'payTaxes', args: {} });
    open[0].no(new LiveError('unknown_preview', 'There is no such preview')); await settle();
    expect(open[1].body).toEqual({ order: 'payTaxes', args: {} });
    open[1].ok({ refusal: null, before: { companyCash: 5 }, after: null }); await settle();
    const a = asker.answer(ask, m); expect(a).toMatchObject({ current: true, error: null }); expect(isEffect(a.figures!)).toBe(true); expect(isEffect({ due: 1 })).toBe(false);
    const other = asking(); other.asker.want(preview('payTaxes', {}), m); other.open[0].no(new LiveError('unknown_preview', 'There is no such preview')); await settle(); expect(other.open).toHaveLength(1); expect(other.asker.answer(preview('payTaxes', {}), m).error).not.toBeNull();
  });
  it('asks at once, then only after the last of several taps', async () => {
    const { asker, open, pass, pay } = asking(), m = {};
    for (const n of [100, 200, 300, 400]) asker.want(pay(n), m);
    expect(open).toHaveLength(1);
    pass(PAUSE_MS - 1); expect(open).toHaveLength(1);
    pass(1); expect(open.map((x) => (x.body as { args: unknown }).args)).toEqual([{ amount: 100 }, { amount: 400 }]);
  });
  it('throws away the answer to an earlier question, in whatever order they come', async () => {
    const { asker, open, pass, pay } = asking(), m = {};
    asker.want(pay(100), m); asker.want(pay(200), m); pass(PAUSE_MS);
    open[1].ok({ amount: 200, refusal: null }); await settle(); open[0].ok({ amount: 100, refusal: 'Old' }); await settle();
    expect(asker.answer(pay(200), m)).toMatchObject({ figures: { amount: 200 }, refusal: null, current: true });
  });
  it('keeps the old figures, marked as such and without their refusal, until the new ones come', async () => {
    const { asker, open, pass, pay } = asking(), m = {};
    asker.want(pay(100), m); open[0].ok({ amount: 100, refusal: 'Too much' }); await settle();
    expect(asker.answer(pay(100), m)).toMatchObject({ refusal: 'Too much', current: true });
    asker.want(pay(200), m);
    expect(asker.answer(pay(200), m)).toMatchObject({ figures: { amount: 100 }, refusal: null, current: false });
    pass(PAUSE_MS); open[1].ok({ amount: 200, refusal: null }); await settle();
    expect(asker.answer(pay(200), m).current).toBe(true);
  });
  it('does not show the figures of a purchase for a sale', async () => {
    const { asker, open } = asking(), m = {}, side = (s: 'buy' | 'sell') => preview('shareOrder', { key: 'c2', n: 1, side: s });
    asker.want(side('buy'), m); open[0].ok({ cash: 1, refusal: null }); await settle(); asker.want(side('sell'), m);
    expect(asker.answer(side('sell'), m)).toMatchObject({ figures: null, current: false });
  });
  it('asks again when the game has moved on, and not when nothing has', async () => {
    const { asker, open, pass, pay } = asking(), before = {}, after = {};
    asker.want(pay(100), before); open[0].ok({ amount: 100, refusal: null }); await settle(); pass(PAUSE_MS);
    asker.want(pay(100), before); expect(open).toHaveLength(1);
    expect(asker.answer(pay(100), after).current).toBe(false);
    asker.want(pay(100), after); expect(open).toHaveLength(2);
  });
  it('remembers the answers of this moment', async () => {
    const { asker, open, pass, pay } = asking(), m = {};
    asker.want(pay(100), m); open[0].ok({ amount: 100, refusal: null }); await settle(); pass(PAUSE_MS);
    asker.want(pay(200), m); open[1].ok({ amount: 200, refusal: null }); await settle(); pass(PAUSE_MS);
    asker.want(pay(100), m); expect(open).toHaveLength(2); expect(asker.answer(pay(100), m)).toMatchObject({ figures: { amount: 100 }, current: true });
  });
  it('takes a refusal that comes alone or as an error for a refusal, and a lost connection for something to try again', async () => {
    const { asker, open, pass, pay } = asking(), m = {};
    asker.want(pay(1), m); open[0].ok({ refusal: 'No such bond' }); await settle(); expect(asker.answer(pay(1), m)).toEqual({ figures: null, refusal: 'No such bond', current: true, error: null }); pass(PAUSE_MS);
    asker.want(pay(2), m); open[1].no(new LiveError('preview_failed', 'This cannot be worked out.')); await settle(); expect(asker.answer(pay(2), m).refusal).toBe('This cannot be worked out.'); pass(PAUSE_MS);
    asker.want(pay(3), m); open[2].no(new LiveError('offline', 'The game cannot be reached.')); await settle(); expect(asker.answer(pay(3), m)).toMatchObject({ current: false, refusal: null, error: 'The game cannot be reached.' });
    asker.retry(); expect(asker.answer(pay(3), m).error).toBeNull(); open[3].ok({ amount: 3, refusal: null }); await settle(); expect(asker.answer(pay(3), m).current).toBe(true);
  });
  it('waits as long as the server says, and asks nothing once stopped', async () => {
    const { asker, open, pass, pay } = asking(), m = {};
    asker.want(pay(1), m); open[0].no(new LiveError('too_many_requests', 'Too many.', { retryAfter: 5 })); await settle();
    pass(4999); expect(open).toHaveLength(1); pass(1); expect(open).toHaveLength(2);
    asker.want(pay(2), m); asker.want(pay(3), m); asker.stop(); pass(60_000); expect(open.length).toBeLessThanOrEqual(3);
    const before = open.length; pass(60_000); expect(open).toHaveLength(before);
  });
  it('has no answer while there is nothing to ask', () => { const { asker } = asking(); expect(asker.answer(null, {})).toEqual(NOTHING); });
});

// --- when it counts -------------------------------------------------------------------------
const T = Date.parse('2027-01-01T12:00:00Z'), HOUR = 3600e3;
const state = (o: Partial<Clock> = {}, orders: unknown[] = []): LiveState => ({ phase: 'playing', offset: 0, view: v, orders, refused: [], fresh: true, clock: { week: 7, status: 'open', ordersCloseAt: new Date(T - HOUR).toISOString(), resolvesAt: new Date(T).toISOString(), serverTime: '', ...o } } as unknown as LiveState);
describe('when an order counts', () => {
  it('knows which orders the server carries out at once', () => { expect([...AT_ONCE].sort()).toEqual(Object.keys(ORDER_TYPES).filter((k) => ORDER_TYPES[k].when === 'immediate').sort()); });
  it('says from when a queued order counts, before and after the cutoff', () => {
    expect(gateOf(state(), T - 3 * HOUR, false)).toEqual({ block: null, note: 'Counts from next week. Figures as things stand today.' });
    expect(gateOf(state({ status: 'closed' }), T - HOUR / 2, false)).toEqual({ block: null, note: 'Orders for week 7 have closed. This counts from the week after.' });
  });
  it('says that a trade happens at once, and why it cannot while the week is resolved', () => {
    expect(gateOf(state(), T - 3 * HOUR, true)).toEqual({ block: null, note: 'Happens at once.' });
    expect(gateOf(state({}, [{ status: 'queued' }]), T - 3 * HOUR, true).note).toBe('Happens at once, before your orders that wait for the week.');
    expect(gateOf(state({ status: 'closed' }), T - HOUR / 2, true).block).toMatch(/^Trading is paused while the week is resolved\. It goes on shortly after .+\.$/);
    for (const atOnce of [true, false]) expect(gateOf(state({ status: 'held' }), T - HOUR / 2, atOnce).block).toMatch(/paused while a problem/);
    expect(gateOf(null, T, true).block).toBe('Waiting for the game.');
  });
  it('takes no order from a frozen company until its player has asked to come back', () => {
    const at = (rejoining?: object, details: object = {}): LiveState => { const s = state(); return { ...s, view: { ...v, me: { ...v.me, company: { ...v.me.company, frozen: true, ...details, ...(rejoining ? { rejoining } : {}) } } } as unknown as PlayerView }; };
    for (const atOnce of [true, false]) {
      expect(gateOf(at(), T - 3 * HOUR, atOnce)).toEqual({ block: 'Your company is frozen. It resumes when this week resolves.', note: '' });
      expect(gateOf(at(undefined, { frozenSinceWeek: 3 }), T - 3 * HOUR, atOnce)).toEqual({ block: 'Your company is frozen. Rejoin the world to place orders.', note: '' });
    }
    expect(gateOf(at({ resumesAt: new Date(T).toISOString() }), T - 3 * HOUR, false)).toEqual({ block: null, note: expect.stringMatching(/^Your company is on its way back\. What you order applies when it resumes, around .+\.$/) });
    const late = at({ resumesAt: new Date(T + HOUR).toISOString() }), closing = { ...late, clock: { ...late.clock!, ordersCloseAt: new Date(T - 1000).toISOString(), resolvesAt: new Date(T + HOUR).toISOString() } };
    expect(gateOf(closing, T, false)).toEqual({ block: null, note: 'Orders for the week your company resumes with have closed. What you order now applies a week later.' });
    expect(gateOf(at({}), T - 3 * HOUR, false).note).toBe('Your company is on its way back. What you order applies when it resumes.');
    expect(gateOf(at({ resumesAt: new Date(T).toISOString() }), T - 3 * HOUR, true)).toEqual({ block: expect.stringMatching(/^Trading, Finish now and Source now start again when your company resumes, around .+\.$/), note: '' });
    expect(gateOf(at({}), T - 3 * HOUR, true).block).toBe('Trading, Finish now and Source now start again when your company resumes.');
  });
  it('puts a refusal as frozen in the words that fit how things stand', () => {
    const s = (company: object): LiveState => ({ ...state(), view: { ...v, me: { ...v.me, company: { ...v.me.company, ...company } } } as unknown as PlayerView }), no = new LiveError('frozen', 'x'), said = (company: object) => (refusedIn(s(company), no) as LiveError).message;
    expect(said({ frozen: true, rejoining: { resumesAt: null } })).toBe('Trading, Finish now and Source now start again when your company resumes.');
    expect(said({ frozen: true, frozenSinceWeek: 3 })).toBe('Your company is frozen. Rejoin the world to place orders.'); expect(said({ frozen: null })).toBe('Your company is frozen. Rejoin the world to place orders.');
    const other = new LiveError('offline', 'Gone.'); expect(refusedIn(s({ frozen: true }), other)).toBe(other);
  });
  it('says the same when the server refuses an order as frozen', async () => {
    const client = createClient({ base: 'http://x', fetch: async () => new Response(JSON.stringify({ error: { code: 'frozen', message: 'The company is frozen' } }), { status: 409 }) });
    await expect(client.send('borrow', { amount: 1 })).rejects.toThrow('Your company is frozen. Rejoin the world to place orders.');
  });
  it('tells what became of it', () => {
    const sent = (status: string, week: number, no?: string) => ({ order: { status, week }, wouldRefuse: no ? { code: 'order_refused', text: no } : null }) as unknown as Sent;
    expect([sentText(sent('applied', 7), 7), sentText(sent('queued', 7), 7), sentText(sent('queued', 8), 7), sentText(sent('queued', 7, 'Not enough cash'), 7)])
      .toEqual(['Done.', 'Sent. It counts from next week.', 'Sent. It counts from the week after.', 'Sent, but it would be refused as things stand: Not enough cash.']);
  });
  it('does not order twice when the answer was lost', async () => {
    const ids: string[] = []; let fail: LiveError | null = new LiveError('offline', 'Gone.'), k = 0;
    const send = createSender(async (_n, _a, id) => { ids.push(id); if (fail) throw fail; return {} as Sent; }, () => `id${++k}`);
    await expect(send('borrow', { amount: 1 }, 7)).rejects.toThrow(); fail = null;
    await send('borrow', { amount: 1 }, 7); await send('borrow', { amount: 1 }, 7);
    expect(ids).toEqual(['id1', 'id1', 'id2']);
    fail = new LiveError('order_refused', 'No.'); await expect(send('borrow', { amount: 1 }, 7)).rejects.toThrow(); fail = null; await send('borrow', { amount: 1 }, 7);
    expect(ids.slice(3)).toEqual(['id3', 'id4']);
  });
});

// --- amounts --------------------------------------------------------------------------------
describe('how much', () => {
  const room = { most: 12_345, mostCash: 50_050 };
  it('takes shares as typed, and starts within the most', () => {
    expect(sharesOf('shares', 'buy', null, null, 1000, null)).toBeNull();
    expect(sharesOf('shares', 'buy', room, 2500, 1000, null)).toBe(2500);
    expect(sharesOf('shares', 'buy', room, null, 1000, null)).toBe(10_000);
    expect(sharesOf('shares', 'buy', { most: 40, mostCash: 1 }, null, 1000, null)).toBe(10);
  });
  it('takes the server\'s number of shares for an amount, and all of them for all the money', () => {
    expect(mostDollars(room, 'buy')).toBe(500); expect(mostDollars(room, 'sell')).toBe(501);
    expect(sharesOf('money', 'buy', room, 99, 300, null)).toBeNull(); expect(sharesOf('money', 'buy', room, 99, 300, 7001)).toBe(7001); expect(sharesOf('money', 'buy', room, 99, 0, 7001)).toBe(0);
    expect(sharesOf('money', 'sell', room, 99, 501, null)).toBe(12_345); expect(sharesOf('money', 'buy', room, 99, 501, null)).toBeNull();
  });
  it('buys for no more than the amount, by the real preview, and the most is within the limits', () => {
    const base = serve(rich, preview('shareOrder', { key: QUIET, n: 1, side: 'buy' })), got = serve(rich, preview('sharesFor', { key: QUIET, cents: 1000_00, side: 'buy' })) as { shares: number }, p = serve(rich, preview('shareOrder', { key: QUIET, n: got.shares, side: 'buy' }));
    expect(got.shares).toBeGreaterThan(0); expect(p.cash).toBeLessThanOrEqual(1000_00); expect(p.cash).toBeGreaterThan(990_00);
    const most = serve(rich, preview('shareOrder', { key: QUIET, n: base.most, side: 'buy' })); expect(most.refusal === null || most.takeover !== null).toBe(true); expect(base.most).toBeLessThanOrEqual(base.weekLeft);
  });
  it('asks for an amount, or says why there is none to enter', () => {
    expect([emptyRefusal(5, 9, 'Enter.', 'Why'), emptyRefusal(0, 9, 'Enter.', 'Why'), emptyRefusal(0, 0, 'Enter.', 'Why'), emptyRefusal(0, 0, 'Enter.', null)]).toEqual([null, 'Enter.', 'Why', 'Enter.']);
    expect([40_000, 9, 0].map(niceStep)).toEqual([1000, 1, 1]);
  });
  it('asks before it borrows, and again when the amount has changed', () => {
    const f = { cashShort: 500, creditAvailable: 800, canIssueBond: true };
    expect(payOf(null, null)).toMatchObject({ short: 0, ready: true, credit: 0 });
    expect(payOf(f, null)).toMatchObject({ short: 500, need: 500, credit: 0, ready: false, left: 300 }); expect(payOf(f, 500)).toMatchObject({ credit: 500, ready: true }); expect(payOf(f, 400).ready).toBe(false);
    expect(payOf({ ...f, creditAvailable: 100 }, 500)).toMatchObject({ ready: false, left: null, need: 0 }); expect(payOf({ ...f, creditAvailable: 100 }, 500, 450)).toMatchObject({ ready: true, credit: 50, loan: 450 });
  });
});

// --- what is listed -------------------------------------------------------------------------
describe('the consequences, from the real previews', () => {
  it('lists all lines before an answer, with a gap for each figure', () => {
    for (const items of [C.debtLines(null, 'borrow'), C.dividendLines(null), C.depositLines(null), C.newSharesLines(null, lv.me.funding), C.tenderLines(null, 1000, lv.me.funding), C.listingLines(null), C.bondIssueLines(null, false), C.shareLines(null, 'buy', { name: 'Us Inc', funding: v.me.funding })]) { sound(items); expect(text(items)).toContain('–'); }
  });
  it('a credit line, drawn and repaid', () => {
    const p = serve(rich, preview('debt', { kind: 'borrow', amount: 5000_00 })), b = C.debtLines(p, 'borrow'); sound(b);
    expect(text(b)).toContain(`Owed: ${usd(p.owed)} → ${usd(p.owed + 5000_00)}`); expect(line(b, 'Company cash')).toBe(usd(rich.ledger.cash + 5000_00)); expect(line(b, 'Interest a week')).toBe(usd(p.weeklyAfter)); expect(line(b, 'Left to draw')).toBe(usd(p.unusedAfter));
    sound(C.debtLines(serve(rich, preview('debt', { kind: 'repayTakeoverLoan', amount: 100_00 })), 'repayTakeoverLoan'));
  });
  it('the government loan, paid back early in part and in full', () => {
    const s = lentTo(), owed = -s.ledger.absenceLoan, ask = (amount: number) => serve(s, preview('debt', { kind: 'repayAbsenceLoan', amount })), p = ask(1000_00), items = C.earlyLines(p, 1000_00); sound(items);
    expect(items.map((x) => 'label' in x && x.label)).toEqual(['You pay, from company cash', 'Interest saved over a year', 'Owed afterwards']);
    expect([line(items, 'You pay'), line(items, 'Interest saved'), line(items, 'Owed afterwards')]).toEqual(['$1,000', usd(p.interestSaved), usd(owed - 1000_00)]); expect(p.interestSaved).toBeGreaterThan(0);
    const over = ask(owed + 500_00), all = C.earlyLines(over, owed + 500_00); expect([line(all, 'You pay'), line(all, 'Accepted'), line(all, 'Owed afterwards')]).toEqual([usd(owed + 500_00), usd(owed), '$0']);
    expect(C.earlyLines(ask(owed), owed).some((x) => 'label' in x && x.label === 'Accepted')).toBe(false); sound(C.earlyLines(null, 0));
    // Refused: nothing is accepted, and the window says why instead.
    const poor = E.cloneWorld(s); E.post(poor.ledger, { paidIn: poor.ledger.cash, cash: -poor.ledger.cash }); const no = serve(poor, preview('debt', { kind: 'repayAbsenceLoan', amount: 1000_00 })); expect(no).toMatchObject({ refusal: 'Not enough corporate cash', most: 0 }); expect(text(C.earlyLines(no, 1000_00))).not.toContain('Accepted');
  });
  it('taxes paid from cash, and with the credit line for what cash does not cover', () => {
    const owing = (due: number): GameState => { const s = E.cloneWorld(rich); E.post(s.ledger, { incomeTax: due, taxesDuePriorYear: -due }); return s; }, has = plain(playerView(rich)).me.money.tax.due ?? 0;
    const a = owing(1000_00), due = plain(playerView(a)).me.money.tax.due!, p = serve(a, effect('payTaxes', {})), items = C.taxLines(p, due, 0); sound(items); expect(due).toBe(has + 1000_00);
    expect(p.refusal).toBeNull(); expect(line(items, "Last year's taxes")).toBe(usd(due)); expect(text(items)).toContain(`Company cash: ${usd(rich.ledger.cash)} → ${usd(rich.ledger.cash - due)}`); expect(text(items)).not.toContain('from the credit line');
    const b = owing(rich.ledger.cash + 1000_00 - has), all = plain(playerView(b)).me.money.tax.due!, no = serve(b, effect('payTaxes', {})), short = all - no.before.companyCash!; expect(no.refusal).not.toBeNull(); expect(no.after).toBeNull(); expect(short).toBe(1000_00);
    const q = serve(b, effect('payTaxes', { credit: short })), lent = C.taxLines(q, all, short); sound(lent); expect(q.refusal).toBeNull(); expect(line(lent, 'of that, from the credit line')).toBe('$1,000'); expect(line(lent, 'Company cash')).toBe('$0');
    // The preview of its own says what is due and short, where the page had to work it out.
    expect(serve(b, preview('payTaxes', {}))).toMatchObject({ due: all, cashShort: short }); expect(serve(b, preview('payTaxes', { credit: short }))).toMatchObject({ refusal: null, fromCredit: short, companyCashAfter: 0 });
  });
  it('a bond, with who buys, the fee, and what it does to the debt and the rating', () => {
    const probe = serve(rich, preview('bondIssue', { amount: 1000_00 * 100, years: 5, coupon: 0, mode: 'partial' })), p = serve(rich, preview('bondIssue', { amount: 200_000_00, years: 5, coupon: probe.leastCoupon!, mode: 'partial' })), items = C.bondIssueLines(p, false); sound(items);
    // A private company is told what others will see; a public one publishes its books anyway.
    expect(text(items)).toContain('Your company is private. Offering a bond shows every player its credit grade and the terms of the offer, and nothing else from its books.');
    const open = serve(listed, preview('bondIssue', { amount: 200_000_00, years: 5, coupon: 0.08, mode: 'partial' })); expect(open.shows).toBeNull(); expect(text(C.bondIssueLines(open, false))).not.toContain('is private');
    expect(p.refusal).toBeNull(); expect(text(items)).toMatch(/sold when the next week starts: to household savings first, then to other players/);
    expect([line(items, 'Cash the company gets'), line(items, 'Selling fee'), line(items, 'Household savings can take')]).toEqual([usd(p.cash), usd(-p.fee), usd(p.canTake)]); expect(line(items, 'Debt afterwards')).toBe(`${usd(p.debtAfter)} of ${usd(p.debtCapAfter)} allowed`);
    // What household savings leave, other companies may still buy.
    const none = { ...p, sells: 0, buys: 0, soldInFull: false, why: 'Investors have no more money for new issues this week.' };
    expect(C.bondIssueLines(none, false)).toContainEqual({ note: 'Household savings would take none of this.', text: "It sells only if other companies' automatic bond orders buy it." }); expect(text(C.bondIssueLines(none, false))).not.toContain('Other players may buy');
    expect(text(C.bondIssueLines({ ...none, buys: 50_000_00 }, false))).toContain('take only $50,000 of this'); for (const x of [p, { ...none, refusal: 'No' }]) expect(text(C.bondIssueLines(x, false))).not.toContain('It sells only if');
    expect(readArgs(ORDER_TYPES.issueBond, p.order as unknown as Args)).toEqual(p.order);
  });
  it('a bond past the limit of the rating: a larger offer sells up to the room there is, and without room the server refuses it', () => {
    const owe = (cents: number): GameState => { const s = E.cloneWorld(rich); E.post(s.ledger, { cash: cents, revolver: -cents }); return s; }, offer = (s: GameState, cents: number) => serve(s, preview('bondIssue', { amount: cents, years: 5, coupon: serve(s, preview('bondIssue', { amount: 100_000_00, years: 5, coupon: 0, mode: 'partial' })).leastCoupon!, mode: 'partial' }));
    const free = offer(rich, 100_000_00), big = offer(rich, Math.ceil(free.canTake / 100_000_00 + 1) * 100_000_00), more = C.bondIssueLines(big, false); sound(more);
    expect(big).toMatchObject({ refusal: null, soldInFull: false, sells: big.canTake, limitRoom: big.canTake }); expect(text(more)).toContain(`${big.why} So it sells up to ${usd(big.limitRoom)} to household savings. Other players may buy more, within what the rating allows.`);
    const full = offer(owe(5 * (rich.ledger.cash + free.debtCapAfter)), 100_000_00), lines = C.bondIssueLines(full, false); sound(lines);
    expect(full.refusal).toBe('The company owes more than this rating allows'); expect(text(lines)).not.toMatch(/It sells only if|sells up to/); expect(lines.find((x) => 'label' in x && x.label === 'Debt afterwards')).toMatchObject({ tone: 'bad' });
  });
  it('a bond paid back early, one sold, and an offer taken back', () => {
    const row = v.me.funding.borrowed.find((r) => r.kind === 'bond')!, p = serve(rich, preview('bondCall', { id: row.id! })) as C0<'bondCall'>, items = C.bondCallLines(p, row); sound(items); expect(line(items, 'Costs the company')).toBe(usd(p.total));
    const h = v.me.funding.bondsHeld[0], q = serve(rich, preview('heldBondSale', { id: h.id, face: h.face })), held = C.heldSaleLines(q, h); sound(held); expect(line(held, 'The company gets')).toBe(usd(q.cash));
    sound(C.withdrawLines({ face: 100_00, size: 200_00 } as never));
  });
  it('the rules of automatic buying', () => {
    const o = { minCouponBp: 600, worstGrade: 3, maxTerm: 96, limit: 500_000_00, perIssuer: 100_000_00 };
    expect(text(C.standingLines(o, 5))).toMatch(/6\.0% or more[^]*BBB or better[^]*2 years or less[^]*\$500,000[^]*\$100,000[^]*again from \$0/); expect(text(C.standingLines(null, 0))).toMatch(/stops buying/);
  });
  it('new shares, own shares, an offer to buy back and going public', () => {
    const a = serve(listed, preview('newShares', { n: 1000 })), b = serve(listed, preview('ownShareSale', { n: 1000 })), c = serve(listed, preview('tender', { n: 1000, premium: 0.2 })), f = lv.me.funding;
    const fresh = C.newSharesLines(a, f), own = C.ownSaleLines(b, f), back = C.tenderLines(c, 1000, f); for (const x of [fresh, own, back]) sound(x);
    expect(line(fresh, 'All shares')).toBe(shares(a.sharesAfter!)); expect(text(fresh)).toContain(`All shares: ${shares(f.shares.total)} → `); expect(line(back, 'All shares')).toBe(shares(c.sharesAfter!)); expect(a.sharesAfter!).toBeGreaterThan(c.sharesAfter!);
    expect(text(C.newSharesLines({ ...a, sharesAfter: undefined } as unknown as typeof a, f))).toContain(`All shares, today: ${shares(f.shares.total)}`);
    expect(line(fresh, 'Cash the company gets')).toBe(usd(a.cash)); expect(line(own, 'Cash you get')).toBe(usd(b.cash)); expect(line(back, 'The company buys')).toBe(`${shares(c.taken)} of 1`);
    expect(text(C.newSharesLines({ ...a, controlAtRisk: true, warning: 'You would hold half or less' }, f))).toContain('You could lose the company.');
    const q = serve(rich, preview('listing', { newShares: 0, founderShares: 0 })), items = [...C.gateLines(q.gates, q.quarters), ...C.listingLines(q)]; sound(items); expect(line(items, 'The company is worth')).toBe(usd(q.fair)); expect(text(items)).toMatch(/MET/);
  });
  it('a dividend and a deposit, with the tax on the way in', () => {
    const d = serve(listed, preview('dividend', { amount: 10_000_00 })), items = C.dividendLines(d); sound(items); expect([line(items, 'You get'), line(items, 'Outside holders')]).toEqual([usd(d.toFounder), usd(d.outside)]);
    const p = serve(rich, preview('inject', { amount: 20_000_000_00 })), x = C.depositLines(p); sound(x); expect(p.tax).toBeGreaterThan(0);
    expect([line(x, 'Tax on the way in'), line(x, 'Reaches the company'), line(x, 'Still tax-free')]).toEqual([usd(p.tax), usd(p.amount - p.tax), usd(p.freeLeft)]);
  });
  it('a trade in shares, both ways', () => {
    const buy = serve(rich, preview('shareOrder', { key: QUIET, n: 10_000, side: 'buy' })), own = { name: v.me.company.name, funding: v.me.funding }, items = C.shareLines(buy, 'buy', own); sound(items);
    expect(line(items, 'You pay')).toBe(buy.cash < 100_00 ? price(buy.cash) : usd(buy.cash)); expect(line(items, 'Your own cash')).toBe(usd(buy.ownCashAfter)); expect(text(items)).not.toContain('Shares you lack');
    const sell = serve(rich, preview('shareOrder', { key: QUIET, n: 50, side: 'sell' })), out = C.shareLines(sell, 'sell', own); sound(out); expect(text(out)).toContain('You get'); expect(text(out)).not.toContain('takeover');
  });
  it('a takeover, with gaps where the server tells nothing of the other company', () => {
    const t = { path: 'shares', toFounder: 5_000_000_00, toOthers: 0, cashShort: 0, creditAvailable: 0, canIssueBond: true, price: 1000, buyerPrice: 2000, bill: 5_000_000_00, premium: 800_000_00, premiumRate: 0.19, severance: 40_000_00, cashInBooks: 100_000_00, cashLeft: 60_000_00, newForYou: 5000, newForOthers: 6000, counted: 9_000_000_00, entryTax: 3_000_000_00, total: 8_010_000_00, fromCash: 1_000_000_00, fromCredit: 2_000_000_00, loan: 2_000_000_00, loanRate: 0.081, loanWeeks: 240, loanWeekly: 9000_00, loadBefore: 0.6, gradeBefore: 'A', ownPartBefore: 1, ownPartAfter: 0.8 };
    const p = { ...serve(rich, preview('shareOrder', { key: QUIET, n: 10_000, side: 'buy' })), crossesControl: true, takeover: t } as C0<'shareOrder'>, items = C.shareLines(p, 'buy', { name: 'Old Mill, Inc.', funding: v.me.funding }); sound(items);
    expect([line(items, 'Severance of its executives'), line(items, 'leaves of the cash')]).toEqual(['$40,000', '$60,000']); expect(text(items)).toMatch(/This order takes over the company\. Past 50% Old Mill takes it over\. Its founder is paid in cash, 19\.0% above the market value/); expect(line(items, '5-year loan at 8.1%')).toBe('$2,000,000 · $9,000 a week');
    expect(text(items)).toContain(`All its debt: ${usd(v.me.funding.allDebt)} → –`); expect(text(items)).toContain('Credit rating: A → –'); expect(line(items, 'Buildings and cash')).toBe('–'); expect(text(items)).toContain('new shares for the other holders');
    // A private company pays everyone in cash and stays private.
    const out = C.shareLines({ ...p, takeover: { ...t, path: 'cash', toFounder: 2_000_000_00, toOthers: 3_000_000_00, newForYou: 0, newForOthers: 0 } } as C0<'shareOrder'>, 'buy', { name: 'Old Mill, Inc.', funding: v.me.funding }); sound(out);
    expect(text(out)).toMatch(/Old Mill is private, so every other shareholder is paid in cash, 19\.0% above the market value\. It stays private/); expect([line(out, 'Old Mill pays all other holders'), line(out, 'to everyone else')]).toEqual(['$5,000,000', '$3,000,000']); expect(text(out)).not.toContain('new shares');
    // Both ways list the founder's entry tax and what everything comes to.
    for (const x of [items, out]) expect([line(x, 'Entry tax, from your own cash'), line(x, 'on what you paid'), line(x, 'All it costs: this order, the entry tax and what Old Mill pays')]).toEqual(['$3,000,000', '$9,000,000', '$8,010,000']);
    const held = C.shareLines({ ...p, crossesControl: false, takeover: null, trades: 7_000, stopped: { cost: 1, funds: 0, short: 1, listing: null, entryTax: 0, ownShort: 0, why: 'It lacks the money' } } as C0<'shareOrder'>, 'buy', { name: 'Old Mill, Inc.', funding: v.me.funding }); sound(held);
    expect(text(held)).toContain('This order stops at half: 7 shares. It lacks the money.');
  });
  it('a trade in bonds', () => {
    const b = v.securities.bonds[0], p = serve(rich, preview('bondOrder', { id: b.id, face: 1000_00, side: 'buy' })), items = C.bondTradeLines(p, 'buy', b); sound(items); expect(line(items, 'You pay')).toBe(usd(p.cash)); expect(line(items, 'It pays you, every 12 weeks')).toBe(usd(p.perPayment));
  });
  it('a course, with own cash before and after', () => {
    const args = { domain: 'MANUFACTURING_LOGISTICS', level: 1 } as const, p = serve(rich, preview('course', args)), m = serve(rich, effect('enroll', args)) as OrderEffect, items = C.courseLines(p, m, 1); sound(items);
    expect(line(items, 'It costs')).toBe(usd(p.courses[0].cost)); expect(line(items, 'Your own cash')).toBe(usd(m.before.ownCash! - p.courses[0].cost!)); expect(text(items)).toContain('Workforce skill');
  });
  it('closing the company, with the chosen plan, and until when it can be taken back', () => {
    const p = serve(rich, preview('reset', { give: 0.5, weights: { workforce: 1, footprint: 2, vertical: 3 } })), items = C.closingLines(p as never, v.me.company.name, 50, 0.9); sound(items);
    expect(line(items, 'Given up for a bonus, 50%')).toBe(usd(-p.given!)); expect(line(items, 'You take home')).toBe(usd(p.payout)); expect(text(items)).toMatch(/Until orders close you can take it back under Orders; after that it cannot be undone/);
    for (const head of ['Sold', 'Paid first', 'Yours', 'Cash you put into it', 'Kept and new start']) expect(text(items)).toContain(`[${head}]`);
  });
  it('closing the company lists a government absence loan among what is paid first, only when there is one', () => {
    const p = serve(rich, preview('reset', { give: 0, weights: { workforce: 1, footprint: 1, vertical: 1 } })) as { owed: { absenceLoan: number } };
    const none = C.closingLines({ ...p, owed: { ...p.owed, absenceLoan: 0 } } as never, v.me.company.name, 0, 0.9), some = C.closingLines({ ...p, owed: { ...p.owed, absenceLoan: 250_000_00 } } as never, v.me.company.name, 0, 0.9);
    expect(text(none)).not.toContain('Government absence loan'); expect(line(some, 'Government absence loan')).toBe(usd(-250_000_00));
  });
  it('tells what an offer to buy back leaves of cash, what of it is kept for tax, and why too little left refuses it', () => {
    const s = E.cloneWorld(listed), f = lv.me.funding, ask = preview('tender', { n: 100_000, premium: 0.2 }), owes = (n: number): void => { E.post(s.ledger, { incomeTax: n, taxesPayable: -n }, s.cf, 'operating'); };
    owes(1_000_00); const p = serve(s, ask), items = C.tenderLines(p, 100_000, f); sound(items); expect(p.refusal).toBeNull(); expect(p.taxOwed).toBeGreaterThanOrEqual(1_000_00);
    expect(items.findIndex((x) => 'label' in x && x.label === 'of that, kept for tax owed')).toBe(items.findIndex((x) => 'label' in x && x.label === 'Company cash afterwards') + 1); expect(line(items, 'of that, kept for tax owed')).toBe(usd(p.taxOwed));
    expect(text(C.tenderLines({ ...p, taxOwed: 0 }, 100_000, f))).not.toContain('kept for tax'); expect(text(C.tenderLines(null, 1000, f))).not.toContain('kept for tax');
    owes(s.ledger.cash - p.taxOwed); expect(serve(s, ask).refusal).toMatch(/^This would leave less cash than the \$[\d,]+ of tax the company owes$/); expect(serve(s, preview('dividend', { amount: 1_000_00 })).refusal).toMatch(/^This would leave less cash than/);
  });
  it('tells the restart grant, what stays in its reserve and when that is full, in real days', () => {
    expect([1, 3, 4, 5, 6, 48, 120].map(realTime)).toEqual(['about 6 hours', 'about 18 hours', 'about 1 day', 'about 1 day', 'about 2 days', 'about 12 days', 'about 30 days']);
    const lose = (s: GameState, left: number): void => { const c = s.ledger.cash - left; E.post(s.ledger, { disposal: c, cash: -c }, s.cf, 'operating'); s.personal.cash = 0; };
    const closing = (s: GameState) => { const p = serve(s, preview('reset', {})), items = C.closingLines(p as never, 'Us', 0, 1); sound(items); return { p, items }; };
    const s = E.newGame(1, { rivals: false }), rich_ = closing(s); expect(line(rich_.items, 'the reserve is then')).toBe('full'); expect(text(rich_.items)).not.toMatch(/full again|not full yet/);
    lose(s, 300_000_00); const a = closing(s);
    expect(a.p.grant).toBeGreaterThan(0); expect(line(a.items, 'and a government grant')).toBe(usd(a.p.grant)); expect(line(a.items, 'Left in your grant reserve')).toBe(usd(a.p.reserve.after)); expect(line(a.items, 'full again in')).toMatch(/^about \d+ days$/); expect(text(a.items)).not.toContain('not full yet');
    // Everything is lost, so the first grant is a full one. Some weeks later that is lost too.
    lose(s, 0); expect(E.resetCompany(s)).toBeNull(); for (let i = 0; i < 40; i++) E.advanceTick(s);
    lose(s, 0); const b = closing(s); expect(b.p.reserve).toMatchObject({ after: 0, fullIn: 80 }); expect(b.p.grant).toBe(b.p.reserve.now);
    expect(text(b.items)).toContain('Your grant reserve is not full yet, so the grant is all that is in it. If you wait, it is full in about 20 days.');
  });
  it('tells the grant in the start after a wipe, which is what the reserve gives', () => {
    for (const [lost, resets] of [[0, 0], [500_000_00, 0], [700_000_00, 1]]) {
      const s = E.newGame(1, { rivals: false }); s.personal.cash = 0; if (lost) E.post(s.ledger, { disposal: lost, cash: -lost }, s.cf, 'operating');
      if (resets) { expect(E.resetCompany(s)).toBeNull(); for (let i = 0; i < 40; i++) E.advanceTick(s); E.post(s.ledger, { disposal: s.ledger.cash, cash: -s.ledger.cash }, s.cf, 'operating'); s.personal.cash = 0; }
      const p = serve(s, preview('wipe', {})), items = C.wipeLines(p); sound(items); expect(p.grant).toBe(resets ? 700_000_00 : p.reserve.now - p.reserve.after); expect([p.refusal === null, p.wait > 0]).toEqual(resets ? [false, true] : [true, false]); expect(line(items, 'Government grant for the new start')).toBe(usd(p.grant)); expect(line(C.wipeLines({ ...p, grant: 123_00 }), 'Government grant for the new start')).toBe('$123');
      // The full start is certain, so nothing says that the grant is all there is.
      expect(text(items)).not.toContain('all that is in it'); expect(C.wipeBlocked(p)).toBe(!!resets); expect(text(items).includes('Not possible yet')).toBe(!!resets);
      if (resets) { expect(line(items, 'Missing today')).toBe(usd(p.short)); expect(p.short).toBe(700_000_00 - p.reserve.now!); expect(line(items, 'It becomes possible')).toBe(`in ${realTime(p.wait)}, ${monthYear(p.possibleTick)}`); expect(p.possibleTick).toBe(s.tick + p.wait); expect(text(items)).toMatch(/\[On that day, not today\]\nGovernment grant .*\n.*\nfull again, from that day, in: about \d+ days\nThis is if your own money stays/); expect(text(items)).not.toContain('done again'); }
    }
    expect(text(C.wipeLines(null))).toBe('Leaves the game with you, in all: –\nGovernment grant for the new start: –');
  });
  it('says that a wipe can be done again only to who has done it before', () => {
    const s = E.newGame(1, { rivals: false }); expect(E.wipeAccount(s, { confirmName: E.companyNameOf(s) })).toBeNull(); for (let i = 0; i < 40; i++) E.advanceTick(s);
    const p = serve(s, preview('wipe', {})), items = C.wipeLines(p); sound(items); expect(p).toMatchObject({ short: 0, wait: 80, waitReserve: 0, waitBetween: 80, refusalKind: 'between' }); expect(line(items, 'It can be done again')).toBe(`in about 20 days, ${monthYear(p.possibleTick)}`);
    expect(text(items)).toMatch(/\[On that day, not today\]\nGovernment grant /); expect(text(items)).toContain('What you give up and your grant reserve would cover the full start today.'); expect(text(items)).not.toMatch(/Missing today|possible today|becomes possible|two reasons/);
    expect(C.wipeRefusal(p)).toBe('Not possible yet: it can be done again in about 20 days.');
    // A wipe that waits brings a refusal of its own, and nothing is in the way.
    expect(C.wipeBlocked({ ...p, wait: 0, waitBetween: 0, refusalKind: 'waiting', refusal: 'Starting over completely is already waiting for this company' })).toBe(false); expect(C.wipeBlocked(null)).toBe(false);
  });
  it('gives each wait its own time when both are in the way, and says which takes longer', () => {
    const s = E.newGame(1, { rivals: false }), ruin = () => { E.post(s.ledger, { disposal: s.ledger.cash, cash: -s.ledger.cash }, s.cf, 'operating'); s.personal.cash = 0; }, run = (n: number) => { for (let i = 0; i < n; i++) E.advanceTick(s); };
    const seen = () => { const p = serve(s, preview('wipe', {})), items = C.wipeLines(p); sound(items); expect(p.short).toBeGreaterThan(0); expect(Math.min(p.waitReserve, p.waitBetween)).toBeGreaterThan(0); expect(line(items, 'Missing today')).toBe(usd(p.short)); expect(line(items, 'It becomes possible')).toBe(`in ${realTime(Math.max(p.waitReserve, p.waitBetween))}, ${monthYear(p.possibleTick)}`); expect(text(items)).toContain('[On that day, not today]'); expect(text(items)).not.toContain('done again'); return { p, said: text(items) }; };
    const both = (p: { waitReserve: number; waitBetween: number }, end: string) => `What you give up and your grant reserve cover the full start in ${realTime(p.waitReserve)}. The last time was too recent: that is over in ${realTime(p.waitBetween)}. ${end}`;
    ruin(); expect(E.wipeAccount(s, { confirmName: E.companyNameOf(s) })).toBeNull(); run(20); ruin();
    const same = seen(); expect(same.p).toMatchObject({ waitReserve: 100, waitBetween: 100, refusalKind: 'between' }); expect(same.said).toContain('Not possible yet, for two reasons.'); expect(same.said).toContain(both(same.p, 'Both take equally long.'));
    s.personal.cash = 300_000_00; const first = seen(); expect(first.p).toMatchObject({ waitBetween: 100, refusalKind: 'between' }); expect(first.p.waitReserve).toBeLessThan(100); expect(first.said).toContain(both(first.p, 'The second takes longer.'));
    ruin(); expect(E.resetCompany(s)).toBeNull(); ruin(); const long = seen(); expect(long.p).toMatchObject({ waitBetween: 100, refusalKind: 'reserve' }); expect(long.said).toContain(both(long.p, 'The first takes longer.'));
    expect(C.wipeRefusal(long.p)).toBe(`Not possible yet: it becomes possible in ${realTime(long.p.wait)}.`);
  });
  it('puts its own sentence only in place of the two refusals that count in weeks', () => {
    const p = serve(E.newGame(1, { rivals: false }), preview('wipe', {})), late = { ...p, wait: 48, waitReserve: 48 };
    expect(C.wipeRefusal({ ...late, refusalKind: 'reserve' })).toBe('Not possible yet: the full start is covered in about 12 days.');
    for (const refusalKind of ['waiting', 'life', null, 'new' as never] as const) expect(C.wipeRefusal({ ...late, refusalKind })).toBeNull();
    expect(C.wipeRefusal(p)).toBeNull(); expect(C.wipeRefusal(null)).toBeNull(); expect(C.wipeWait(p)).toBeNull();
  });
  it('says that a waiting close or wipe will be refused, and why', () => {
    const o = (name: string, status = 'queued'): Order => ({ id: 7, name, args: {}, status, week: 3 }) as Order, s = { refused: [{ id: 7, name: 'x', reason: 'Too early' }] };
    expect(C.startRefused(o('wipeAccount'), s)).toEqual({ head: 'The order to start over completely will be refused as things stand.', reason: 'Too early.' }); expect(C.startRefused(o('resetCompany'), s)?.head).toBe('The order to close the company will be refused as things stand.');
    for (const [x, y] of [[o('borrow'), s], [o('wipeAccount', 'rejected'), s], [o('wipeAccount'), { refused: [] }]] as [Order, typeof s][]) expect(C.startRefused(x, y)).toBeNull();
    const html = draw(createElement(Orders, { s: { ...state({}, [{ ...o('wipeAccount'), args: { confirmName: 'Us', life: 'c1-0' } }]), refused: [{ id: 7, name: 'wipeAccount', reason: 'Too early' }] } as LiveState, v, cancel: async () => {}, onClose: () => {} }));
    expect(html).toContain('It will be refused as things stand. Too early.'); expect(html).not.toMatch(/grant reserve|c1-0/);
  });
  it('says what a waiting close or wipe brings, once the view knows of it', () => {
    const s = E.newGame(1, { rivals: false }), lost = s.ledger.cash; E.post(s.ledger, { disposal: lost, cash: -lost }, s.cf, 'operating'); s.personal.cash = 0;
    const p = serve(s, preview('reset', {})), after = E.cloneWorld(s); expect(E.resetCompany(after)).toBeNull(); const x = plain(playerView(after));
    const o = (id: number, name: string): Order => ({ id, name, args: {}, status: 'queued', week: 3 }) as Order, close = o(7, 'resetCompany'), all = { fresh: true, refused: [], orders: [o(5, 'borrow'), close] as Order[] };
    const said = C.startText(close, all, x); expect(said).toBe(`Government grant for the new company: ${usd(p.grant)}. Left in your grant reserve: ${usd(p.reserve.after)}, full again in ${realTime(p.reserve.fullInAfter)}.`);
    for (const [who, how] of [[all.orders[0], all], [close, { ...all, fresh: false }], [close, { ...all, refused: [{ id: 7, name: 'resetCompany', reason: 'No' }] }]] as const) expect(C.startText(who, how as never, x)).toBeNull();
    // One that would be refused does not hide the one that counts.
    expect(C.startText(close, { ...all, orders: [close, o(9, 'wipeAccount')], refused: [{ id: 9, name: 'wipeAccount', reason: 'No' }] } as never, x)).toBe(said);
    const erased = E.cloneWorld(s), q = serve(s, preview('wipe', {})); expect(E.wipeAccount(erased, { confirmName: q.company })).toBeNull();
    const wipe = o(8, 'wipeAccount'); expect(C.startText(wipe, { ...all, orders: [wipe] }, plain(playerView(erased)))).toBe(`Left in your grant reserve: ${usd(q.reserve.after)}, full again in ${realTime(q.reserve.fullInAfter)}.`);
  });
  it('shows two decimals of a small part when exact figures are asked for', () => {
    const p = serve(rich, preview('shareOrder', { key: QUIET, n: 10_000, side: 'buy' })), own = { name: 'Us', funding: v.me.funding };
    setExact(true); try { expect(line(C.shareLines(p, 'buy', own), 'Your order moves')).toMatch(/\d\.\d\d%/); } finally { setExact(false); }
  });
});
type C0<N extends Parameters<typeof preview>[0]> = import('../src/live/preview.ts').Figures<N>;

// --- the window -----------------------------------------------------------------------------
const acts = (s: LiveState): Acts => ({ s, ask: () => new Promise(() => {}), send: () => new Promise(() => {}), tell: () => {}, toFunding: () => {} });
const confirmOf = (html: string): string => [...html.matchAll(/<button[^>]*class="btn (?:go|stop)"[^>]*>[^<]*/g)].at(-1)![0];
describe('the window', () => {
  const answer = (o: object) => ({ figures: {}, refusal: null, current: true, error: null, retry: () => {}, ...o });
  const shown = (o: object, s: LiveState | null = state({ status: 'open', ordersCloseAt: new Date(Date.now() + HOUR).toISOString(), resolvesAt: new Date(Date.now() + 2 * HOUR).toISOString() })) =>
    draw(createElement(Acting, { value: s && acts(s) }, createElement(ActionWindow, { title: 'Pay', label: 'PAY $5', order: { name: 'payDividend', args: { amount: 500 } }, onClose: () => {}, answer: answer({}), children: null, ...o })));
  it('confirms only on an answer to exactly this question', () => {
    expect(confirmOf(shown({}))).not.toContain('disabled'); expect(shown({})).toContain('Counts from next week.');
    const waits = shown({ answer: answer({ current: false }) }); expect(confirmOf(waits)).toContain('disabled'); expect(waits).toContain('Working it out…');
    const no = shown({ answer: answer({ refusal: 'The company is short of cash' }) }); expect(confirmOf(no)).toContain('disabled'); expect(no).toContain('role="alert">The company is short of cash.<');
    const lost = shown({ answer: answer({ current: false, error: 'The game cannot be reached.' }) }); expect(confirmOf(lost)).toContain('disabled'); expect(lost).toContain('TRY AGAIN');
    expect(shown({ missing: 'Enter an amount.' })).toContain('Enter an amount.'); expect(confirmOf(shown({}, null))).toContain('disabled');
  });
  it('is off for a trade while the market is paused, and says so, with the order still possible for the week after', () => {
    const closed = state({ status: 'closed', ordersCloseAt: new Date(Date.now() - 1000).toISOString(), resolvesAt: new Date(Date.now() + HOUR).toISOString() }), trade = shown({ atOnce: true }, closed);
    expect(confirmOf(trade)).toContain('disabled'); expect(trade).toContain('Trading is paused'); expect(confirmOf(shown({}, closed))).not.toContain('disabled'); expect(shown({}, closed)).toContain('This counts from the week after.');
  });
  it('still lists the consequences for a frozen company, with the button off', () => {
    const s = state({ ordersCloseAt: new Date(Date.now() + HOUR).toISOString(), resolvesAt: new Date(Date.now() + 2 * HOUR).toISOString() }), ice = { ...s, view: { ...v, me: { ...v.me, company: { ...v.me.company, frozen: true } } } as unknown as PlayerView };
    const told = { ...ice, view: { ...ice.view, me: { ...ice.view.me, company: { ...ice.view.me.company, frozenSinceWeek: 3 } } } as unknown as PlayerView };
    for (const [now, why] of [[ice, 'It resumes when this week resolves.'], [told, 'Rejoin the world to place orders.']] as const) { const html = shown({ children: createElement(Items, { items: [{ label: 'You get', value: '$5' }] }) }, now); expect(html).toContain('You get'); expect(html).toContain(why); expect(confirmOf(html)).toContain('disabled'); }
  });
  it('sends an order for the week while the company is on its way back, and keeps what happens at once shut', () => {
    const s = state({ ordersCloseAt: new Date(Date.now() + HOUR).toISOString(), resolvesAt: new Date(Date.now() + 2 * HOUR).toISOString() }), back = { ...s, view: { ...v, me: { ...v.me, company: { ...v.me.company, frozen: true, frozenSinceWeek: 3, rejoining: { resumesAt: null } } } } as unknown as PlayerView };
    expect(confirmOf(shown({}, back))).not.toContain('disabled'); const trade = shown({ atOnce: true }, back); expect(confirmOf(trade)).toContain('disabled'); expect(trade).toContain('start again when your company resumes.');
  });
  it('asks for leave to borrow what cash does not cover', () => {
    const f = { cashShort: 500_00, creditAvailable: 800_00, canIssueBond: true }, pay = (agreed: number | null, funds = f) => ({ pay: payOf(funds, agreed), agree: () => {}, rate: 0.06 });
    expect(shown({ pay: pay(null) })).toMatch(/Short \$500 of cash\.[^]*Use \$500 from the credit line[^]*\$300 left on the line after · 6\.0% a year/); expect(confirmOf(shown({ pay: pay(null) }))).toContain('disabled'); expect(confirmOf(shown({ pay: pay(500_00) }))).not.toContain('disabled');
    expect(draw(createElement(PayChoice, pay(null, { ...f, creditAvailable: 0 })))).toContain('does not cover it');
  });
  it('names its parts for a screen reader, and can be asked for plainly', () => {
    const html = draw(createElement(Window, { title: 'Orders', onClose: () => {}, children: 'x' })); expect(html).toMatch(/role="dialog" aria-modal="true" aria-label="Orders"/); expect(html).not.toContain('CANCEL');
    expect(draw(createElement(Items, { items: [{ label: 'A', value: '2', from: '1', tone: 'good' }], dim: true }))).toMatch(/class="dim"[^]*1 → <span class="good">2/);
  });
  it('tells the government loan of a frozen company in FUNDING as the notice does', () => {
    const s = lentTo(); s.frozen = true; const x = plain(playerView(s)), row = x.me.funding.borrowed.find((b) => b.kind === 'absenceLoan')!, loan = x.me.company.govLoan;
    expect(row).toMatchObject({ graceWeeks: 4, profitShare: 0.25 }); if (loan) expect([x.tick + row.next!.weeks!, row.next!.amount, row.graceWeeks, row.profitShare]).toEqual([loan.firstPaymentWeek, loan.weeklyPayment, loan.graceWeeks, loan.profitShare]);
    expect(draw(createElement(Funding, { v: x, notes: false, chosen: 'absenceLoan' })).replace(/<!-- -->/g, '')).toContain(`in ${row.next!.weeks} wk`);
  });
  it('tells the government loan in FUNDING by its terms, without an end, and opens its window', () => {
    const lv_ = (company: object = {}, weeks?: number): PlayerView => { const x = plain(playerView(lentTo())); Object.assign(x.me.company, company); if (weeks) x.me.funding.borrowed.find((b) => b.kind === 'absenceLoan')!.next!.weeks = weeks; return x; };
    const shownFor = (x: PlayerView): string => draw(createElement(Funding, { v: x, notes: false, chosen: 'absenceLoan' })).replace(/<!-- -->/g, ''), plainOne = lv_(), t = plainOne.tick, now = shownFor(plainOne);
    expect(now).toContain(`From week ${t + 5} you pay each week&#x27;s interest plus 25% of your average weekly profit.`); expect(now).toContain('REPAY EARLY'); expect(now).toMatch(/about \$[\d,]+ in 5 wk/); const row = now.match(/<tr(?:(?!<tr)[^])*?Government absence loan[^]*?<\/tr>/)![0]; expect(row).toContain('<small>interest + profit share</small>'); expect(row).toMatch(/>no end date</); expect(row).not.toMatch(/repaid weekly|>open<|\d yr/); expect(now).not.toMatch(/It pays itself back|NaN|undefined/);
    // The row alone says it: it is there for as long as the loan is, and the notice's figures are not.
    const late = shownFor(lv_({ govLoan: null }, 6)); expect(late).toContain(`From week ${t + 6} you pay each week&#x27;s interest plus 25% of your average weekly profit.`); expect(late).toMatch(/about \$[\d,]+ in 6 wk/); expect(late).not.toContain('in 5 wk');
    const paying = shownFor(lv_({}, 1)); expect(paying).toContain('You pay each week&#x27;s interest plus 25% of'); expect(paying).toContain('each wk');
  });
  it('shows gaps and sends nothing before the first answer', () => {
    const loan = plain(playerView(lentTo())), asked = draw(createElement(AbsenceLoanWindow, { v: loan, row: loan.me.funding.borrowed.find((b) => b.kind === 'absenceLoan')!, onClose: () => {} })); expect(asked).toMatch(/Interest saved over a year[^]*–[^]*REPAY \$0 EARLY/); expect(confirmOf(asked)).toContain('disabled');
    const none = (x: ReactNode) => { const html = draw(x); expect(html).toContain('–'); expect(confirmOf(html)).toContain('disabled'); expect(html).not.toMatch(/NaN|undefined|\[object/); return html; }, p = { onClose: () => {} };
    none(createElement(CreditWindow, { v, start: 'borrow', ...p })); none(createElement(TaxWindow, { v: { ...v, me: { ...v.me, money: { ...v.me.money, tax: { ...v.me.money.tax, due: 500_00 } } } }, ...p })); none(createElement(SellSharesWindow, { v: lv, start: 'own', ...p })); expect(none(createElement(SellSharesWindow, { v, start: 'new', ...p }))).toContain('Go public'); expect(none(createElement(ShareOrder, { v, company: QUIET, start: 'buy', ...p }))).toContain('MOST');
  });
  it('has plain words in the tray for every order it sends', () => {
    const args: Record<string, Args> = { borrow: { amount: 1 }, repay: { amount: 1 }, repayTakeoverLoan: { amount: 1 }, repayAbsenceLoan: { amount: 1 }, issueBond: { face: 200_000_00, termTicks: 96, couponBp: 650, mode: 'all' }, withdrawOffer: { id: 1 }, callBond: { id: 1, credit: 5000_00 }, sellHeldBond: { id: 1, face: 1 }, setBondOrder: { order: null }, goPublic: { newShares: 1, founderShares: 0 }, followOn: { n: 1 }, sellFounderShares: { n: 1 }, buyback: { n: 1, premium: 0.2 }, payDividend: { amount: 1 }, inject: { amount: 1 }, payTaxes: { credit: 5000_00 }, enroll: { domain: 'MANUFACTURING_LOGISTICS', level: 1 }, resetCompany: { give: 0.5 }, buyShares: { key: QUIET, n: 1000 }, sellShares: { key: QUIET, n: 1000 }, buyBond: { id: 1, face: 1 }, sellBond: { id: 1, face: 1 } };
    for (const [name, a] of Object.entries(args)) { expect(ORDER_TYPES[name], name).toBeDefined(); expect(hasPhrase(name)).toBe(true); expect(orderText(name, a, v)).not.toMatch(/NaN|undefined|null/); }
    expect(orderText('setBondOrder', { order: { minCouponBp: 600, worstGrade: 3, limit: 500_000_00 } }, v)).toBe('Automatic bond buying: 6.0% or more, BBB or better, up to $500.0k in all');
    for (const name of ['resetCompany', 'wipeAccount']) expect(orderText(name, { confirmName: 'Us', life: 'c12-3' }, v)).toBe(orderText(name, {}, v));
    expect(resultText({ status: 'rejected', week: 3, reason: GONE } as Order)).toBe('Refused in week 3: This order was for another company, not the one you have now');
    expect(orderText('resetCompany', { give: 0.5 }, v)).toBe('Close the company and start a new one, giving up 50% of the cash'); expect(orderText('goPublic', { newShares: 2000, founderShares: 1000 }, v)).toBe('Go public: 2 new shares and 1 of your own');
  });
});
