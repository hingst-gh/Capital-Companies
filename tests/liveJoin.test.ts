/** Founding a company, waiting for it, and coming back to a frozen one, without a browser. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { LiveError } from '../src/live/client.ts';
import type { Client } from '../src/live/client.ts';
import { joiningOf, joinPoll, joinRefusal, NAME_HINT, nameProblem, startFacts, stepAt, STEP_MS, STEPS, waitingIn } from '../src/live/door/join.ts';
import { setExact, timeOfDay, usd } from '../src/live/format.ts';
import { FrozenBanner, useFrozen } from '../src/live/Frozen.tsx';
import { debtName, freezeBlock, freezeMode, FROZEN, FROZEN_OLD, frozenBanner, frozenIntro, frozenRefusal, frozenRows, inTime, readFrozen, rejoinAnswer, rejoinNote, soldNote } from '../src/live/frozen.ts';
import { createStore } from '../src/live/store.ts';
import type { LiveState } from '../src/live/store.ts';
import type { Clock, PlayerView } from '../src/live/types.ts';
import * as E from '../src/engine/index.ts';
import { companyNameRefusal } from '../src/engine/state.ts';
import { meView } from '../src/server/views/index.ts';
import { pair } from './freezeWorld.ts';

const T = Date.parse('2030-01-01T06:00:00Z'), at = (ms: number): string => new Date(T + ms).toISOString(), M = 60_000, H = 60 * M;
const clock = (o: Partial<Clock> = {}): Clock => ({ week: 105, status: 'open', ordersCloseAt: at(-30_000), resolvesAt: at(0), serverTime: at(-H), ...o });
beforeEach(() => setExact(false));

describe('the name', () => {
  it('is measured as the server does it', () => {
    for (const name of ['', 'ab', '  ab  ', 'x'.repeat(33)]) { expect(nameProblem(name), name).toBe(NAME_HINT); expect(companyNameRefusal(name.normalize('NFC').trim())).not.toBeNull(); }
    for (const name of ['abc', ' abc ', 'x'.repeat(32), 'e\u0301'.repeat(32)]) { expect(nameProblem(name), name).toBeNull(); expect(companyNameRefusal(name.normalize('NFC').trim())).toBeNull(); }
    expect(nameProblem('No <tags>')).toBeNull(); // the server says which characters it takes
  });
  it('is refused in words, and a company there already is no refusal', () => {
    expect(joinRefusal(new LiveError('bad_name', 'A company name has 3 to 32 characters.'))).toEqual({ text: 'A company name has 3 to 32 characters.', name: true });
    expect(joinRefusal(new LiveError('name_taken', 'A company has that name.'))).toEqual({ text: 'Another company has that name.', name: true });
    expect(joinRefusal(new LiveError('already_playing', 'You have a company already.'))).toBeNull();
    expect(joinRefusal(new LiveError('offline', 'The game cannot be reached.'))).toEqual({ text: 'The game cannot be reached.', name: false });
    expect(joinRefusal(new LiveError('market_paused', 'Wait for the week.', { reopensAt: at(0) }))).toEqual({ text: 'Wait for the week.', name: false });
    expect(joinRefusal(new TypeError('x'))).toMatchObject({ name: false });
  });
});

describe('the facts of the start', () => {
  it('come from the server, and are a dash where it is silent', () => {
    expect(startFacts(null, null, T)).toEqual({ ownCash: '–', forCourses: '–', week: '–' });
    expect(startFacts({ start: { ownCash: '7', forCourses: null } }, null, T)).toMatchObject({ ownCash: '–', forCourses: '–' });
    expect(startFacts({ start: { ownCash: 123_456_00, forCourses: 7_000_00 } }, clock(), T - H)).toEqual({ ownCash: '$123,456', forCourses: '$7,000', week: 'week 105, Mar Y3' });
  });
  it('name the week after, once orders have closed', () => {
    for (const [c, now] of [[clock(), T - 10_000], [clock({ status: 'resolving', ordersCloseAt: null }), T]] as const) expect(startFacts(null, c, now).week).toBe('week 106, Mar Y3');
  });
});

describe('the wait', () => {
  it('is known from both answers', () => {
    expect(waitingIn({ waiting: true, name: 'Ann', opensAt: null })).toEqual({ name: 'Ann', opensAt: null });
    expect(waitingIn({ companyId: 'c1', name: 'Ann', week: 3 })).toBeNull();
    expect(joiningOf({ joining: { name: 'Ann', opensAt: at(0) } })).toEqual({ name: 'Ann', opensAt: at(0) });
    for (const me of [null, {}, { joining: null }, { view: {}, refused: [] }, { view: {}, joining: { name: 'Ann' } }]) expect(joiningOf(me)).toBeNull();
  });
  it('goes through the steps one at a time, and stays at the last', () => {
    expect([0, STEP_MS - 1, STEP_MS, 2 * STEP_MS, 3 * STEP_MS, 4 * STEP_MS, H].map(stepAt)).toEqual([0, 0, 1, 2, 3, 3, 3]);
    expect(stepAt(-5)).toBe(0); // a clock that was set back
    expect(STEPS).toHaveLength(4);
  });
  it('asks less often after a minute', () => { expect([0, 59_999, 60_000, H].map(joinPoll)).toEqual([3000, 3000, 10_000, 10_000]); });
});

const settle = async (): Promise<void> => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const none = new LiveError('no_company', 'You have no company.');
/** A store over a made-up server, with time in our hands. `answer` is what POST gives. */
function stored() {
  const world = { me: none as unknown, answer: null as unknown, posted: [] as unknown[] }, give = (x: unknown): any => { if (x instanceof Error) throw x; return x; };
  let time = T, timer: { at: number; work: () => void } | null = null;
  const client = {
    clock: async () => clock(), catalog: async () => ({}), me: async () => give(world.me), orders: async () => { if (!(world.me as { view?: unknown }).view) throw none; return []; },
    request: async (method: string, path: string, body: unknown) => { world.posted.push([method, path, body]); return give(world.answer); },
  } as unknown as Client;
  const store = createStore(client, { now: () => time, hidden: () => false, later: (work, ms) => { const mine = { at: time + ms, work }; timer = mine; return () => { if (timer === mine) timer = null; }; } });
  return { world, store, due: () => (timer ? timer.at - time : null), async next() { const t = timer!; timer = null; time = t.at; t.work(); await settle(); } };
}
const PLAYING = { view: { tick: 104 }, refused: [] };
describe('joining, in the store', () => {
  it('goes into the game when the company is there at once', async () => {
    const { world, store } = stored();
    store.start(); await settle();
    expect(store.get().phase).toBe('noCompany');
    world.me = PLAYING; world.answer = { companyId: 'c1', name: 'Ann', week: 105 };
    await store.join('Ann'); await settle();
    expect(world.posted).toEqual([['POST', '/join', { name: 'Ann' }]]);
    expect(store.get()).toMatchObject({ phase: 'playing', joining: null, view: { tick: 104 } });
  });
  it('waits for a company that is founded after the week, and then goes in', async () => {
    const { world, store, due, next } = stored(), joining = { name: 'Ann', opensAt: null };
    store.start(); await settle();
    world.me = { joining }; world.answer = { waiting: true, ...joining };
    await store.join('Ann'); await settle();
    expect([store.get().phase, store.get().joining, due()]).toEqual(['joining', joining, 3000]);
    for (let n = 0; n < 20; n++) await next();
    expect([store.get().phase, due()]).toEqual(['joining', 10_000]);
    world.me = new LiveError('offline', 'The game cannot be reached.'); await next();
    expect(store.get()).toMatchObject({ phase: 'joining', trouble: { text: 'The game cannot be reached.' } });
    world.me = PLAYING; await next();
    expect(store.get()).toMatchObject({ phase: 'playing', joining: null, trouble: null });
  });
  it('shows the same wait after a reload, and the form again when nothing came of it', async () => {
    const { world, store, due, next } = stored();
    world.me = { joining: { name: 'Ann', opensAt: at(0) } };
    store.start(); await settle();
    expect([store.get().phase, due()]).toEqual(['joining', 3000]);
    world.me = none; await next();
    expect(store.get()).toMatchObject({ phase: 'noCompany', joining: null });
  });
  it('passes a refusal on, and loads the game if there is a company already', async () => {
    const { world, store } = stored();
    store.start(); await settle();
    world.answer = new LiveError('name_taken', 'Taken.');
    await expect(store.join('Ann')).rejects.toMatchObject({ code: 'name_taken' }); await settle();
    expect(store.get().phase).toBe('noCompany');
    world.me = PLAYING; world.answer = new LiveError('already_playing', 'You have one.');
    await expect(store.join('Ann')).rejects.toMatchObject({ code: 'already_playing' }); await settle();
    expect(store.get().phase).toBe('playing');
  });
  it('rejoins, and asks for the view that says so', async () => {
    const { world, store } = stored();
    world.me = PLAYING; store.start(); await settle();
    world.answer = { rejoining: true, resumesAt: at(H) }; world.me = { view: { tick: 104, back: true }, refused: [] };
    expect(await store.rejoin()).toEqual({ resumesAt: at(H) }); await settle();
    expect(world.posted).toEqual([['POST', '/rejoin', undefined]]);
    expect(store.get().view).toMatchObject({ back: true });
  });
});

describe('a frozen company', () => {
  const sale = (total: number, ...items: unknown[]) => ({ total, items });
  const FULL = {
    frozenSinceWeek: 102, findsReleased: 2,
    debtsReplaced: { total: 498_000_00, items: [{ kind: 'creditLine', amount: 98_000_00, rate: 0.071 }, { kind: 'bond', amount: 100_000_00, rate: 0.06 }, { kind: 'bond', amount: 100_000_00, rate: 0.06 }, { kind: 'takeoverLoan', amount: 200_000_00, rate: 0.065 }] },
    govLoan: { balance: 498_000_00, rate: 0.064, firstPaymentWeek: 106, weeklyPayment: 3_100_00, graceWeeks: 4, profitShare: 0.25 }, paidWhileAway: { total: 1_500_00, lanes: 1_000_00, terminals: 0, tax: 500_00 },
    holdingsSold: { personal: sale(103_600_00, { kind: 'share', companyId: 'c2', name: 'Kestrel', units: 1_200_000, price: 24_60, proceeds: 29_520_00 }, { kind: 'bond', companyId: 'c3', name: 'Alder', units: 75_000_00, price: 98_77, proceeds: 74_080_00 }), company: sale(0) },
  };
  const CASH = { own: 516_200_00, company: 90_000_00 }, ids = (company: object) => frozenRows(readFrozen(company)!, 105, CASH, 10).map((r) => r.id);
  it('is found in either shape, and only when there is one', () => {
    for (const c of [null, {}, { frozen: null }, { frozen: false, ...FULL }]) expect(readFrozen(c)).toBeNull();
    expect(readFrozen({ frozen: true, ...FULL })).toEqual(readFrozen({ frozen: FULL }));
    expect(readFrozen({ frozen: true })).toMatchObject({ rejoining: null, sinceWeek: null, loan: null });
  });
  it('is one of four things, and a server without details and without a way back is the old kind', () => {
    const resumesAt = at(0);
    for (const c of [null, undefined, {}, { frozen: null }, { frozen: false, frozenSinceWeek: 3, rejoining: { resumesAt } }]) expect(freezeMode(c)).toBe('none');
    for (const c of [{ frozen: { wakesInWeek: 105 } }, { frozen: true }, { frozen: true, rejoining: null }, { frozen: { frozenSinceWeek: null } }]) expect(freezeMode(c)).toBe('old');
    for (const c of [{ frozen: FULL }, { frozen: true, ...FULL }, { frozen: true, frozenSinceWeek: 102, rejoining: null }, { frozen: { wakesInWeek: 105, findsReleased: 0 } }]) expect(freezeMode(c)).toBe('frozen');
    for (const c of [{ frozen: true, rejoining: { resumesAt } }, { frozen: FULL, rejoining: { resumesAt: null } }, { frozen: { ...FULL, rejoining: { resumesAt } } }]) expect(freezeMode(c)).toBe('rejoining');
    expect([{}, { frozen: true }, { frozen: FULL }, { frozen: FULL, rejoining: { resumesAt } }].map((c) => freezeBlock(c, false, { now: T - H, offset: 0 }))).toEqual([null, 'Your company is frozen. It resumes when this week resolves.', 'Your company is frozen. Rejoin the world to place orders.', null]);
  });
  it('keeps what happens at once shut until the company resumes, and says when that is if it is known', () => {
    const back = (resumesAt: unknown): object => ({ frozen: true, ...FULL, rejoining: { resumesAt } }), again = 'Trading, Finish now and Source now start again when your company resumes';
    const times = { now: T - 2 * H, offset: H }, timed = `${again}, around ${timeOfDay(T - H, times.now)}.`; // this device is an hour behind
    expect(freezeBlock(back(at(0)), true, times)).toBe(timed);
    for (const time of [null, 'soon', at(-9 * H)]) expect(freezeBlock(back(time), true, times)).toBe(`${again}.`);
    expect(freezeBlock(back(at(0)), false, times)).toBeNull();
    for (const atOnce of [true, false]) expect([{}, { frozen: true }, { frozen: true, ...FULL }].map((c) => freezeBlock(c, atOnce, times))).toEqual([null, FROZEN_OLD, FROZEN]);
    expect([back(at(0)), back(null), { frozen: true }, { frozen: true, ...FULL }, {}].map((c) => frozenRefusal(c, times))).toEqual([timed, `${again}.`, FROZEN_OLD, FROZEN, FROZEN]);
  });
  it('opens the notice only where the player can rejoin, and otherwise says in one line on the Brief when it resumes', () => {
    const s = { offset: 0, clock: clock({ ordersCloseAt: null, resolvesAt: null }) } as LiveState, drawn = (company: object): string => {
      const Probe = () => { const f = useFrozen({ me: { company: { id: 'c1', ...company } } } as unknown as PlayerView); return f && createElement('div', { 'data-open': f.open }, createElement(FrozenBanner, { s, facts: f.facts, open: () => {} })); };
      return renderToStaticMarkup(createElement(Probe));
    };
    expect(drawn({ frozen: null })).toBe('');
    expect(drawn({ frozen: { wakesInWeek: 105 } })).toBe('<div data-open="false"><div class="banner frozen-line"><span>Your company is frozen. It resumes when this week resolves.</span></div></div>');
    expect(drawn({ frozen: FULL })).toMatch(/^<div data-open="true">.*Your company is frozen\.<\/span><button[^>]*>REJOIN</);
    const back = drawn({ frozen: FULL, rejoining: { resumesAt: null } }); expect(back).toContain('Resuming when this week is published.'); expect(back).not.toContain('REJOIN');
  });
  it('shows every row there is something to say about', () => {
    const rows = frozenRows(readFrozen({ frozen: true, ...FULL })!, 105, CASH, 10);
    expect(rows.map((r) => [r.id, r.value])).toEqual([['frozen', '3 weeks ago'], ['finds', '2'], ['debts', '$498,000'], ['loan', '$498,000'], ['interest', '$0'], ['paid', '$1,500'], ['sold', '$103,600'], ['cash', '$516,200']]);
    const note = Object.fromEntries(rows.map((r) => [r.id, r.note]));
    expect(note.debts).toBe('Credit line, 2 bonds and takeover loan. Your lenders were repaid in full.');
    expect(note.loan).toBe('At 6.4% a year. Interest starts again when the company resumes, and nothing is due for the first 4 weeks. From week 106 you pay each week\'s interest plus 25% of your average weekly profit, about $3,100 to start.');
    expect(note.paid).toBe('Freight lanes $1,000 and taxes $500. The government paid them, and they are part of your loan.');
    expect(note.sold).toBe('2 holdings in other companies, bought by the government.');
    expect(note.cash).toBe('Your own cash, with that sale added.');
    expect(rows.filter((r) => r.opens).map((r) => r.opens)).toEqual(['debts', 'sold']);
  });
  it('says how long one is away before a freeze, and nothing of it when that is not known', () => {
    const first = (days: number | null) => frozenRows(readFrozen({ frozen: true, ...FULL })!, 105, CASH, days)[0].note;
    expect([10, 1, 14, null].map(first)).toEqual(['You had been away for 10 days.', 'You had been away for 1 day.', 'You had been away for 14 days.', '']);
  });
  it('names a coupon that was not paid, without a rate', () => {
    const owed = { kind: 'bondInterest', amount: 2_000_00, rate: 0 }, bond = { kind: 'bond', amount: 100_000_00, rate: 0.06 }, of = (...items: object[]) => readFrozen({ frozen: { wakesInWeek: 106 }, frozenSinceWeek: 102, debtsReplaced: sale(102_000_00, ...items) })!;
    expect(of(bond, owed).debts.items).toEqual([bond, { ...owed, rate: null }]); expect(debtName('bondInterest')).toBe('Unpaid bond interest');
    const note = (...items: object[]) => frozenRows(of(...items), 105, CASH, 10).find((r) => r.id === 'debts')!.note;
    expect(note(bond, owed)).toBe('Bond and unpaid bond interest. Your lenders were repaid in full.');
    expect(note(bond, bond, owed, owed)).toBe('2 bonds and unpaid bond interest. Your lenders were repaid in full.');
  });
  it('leaves out what is absent or nothing', () => {
    expect(ids({ frozen: { wakesInWeek: 105 } })).toEqual(['cash']); // an older server
    expect(ids({ frozen: true, ...FULL, findsReleased: 0, debtsReplaced: sale(0), govLoan: null, paidWhileAway: { total: 0 } })).toEqual(['frozen', 'sold', 'cash']);
    expect(ids({ frozen: true, holdingsSold: { personal: sale(0), company: sale(5_00, { kind: 'share', name: 'K', proceeds: 5_00 }) } })).toEqual(['sold', 'cash', 'companyCash']);
    expect(frozenRows(readFrozen({ frozen: true })!, 105, CASH, 10)[0].note).toBe('Your own cash.');
  });
  it('says what was sold', () => {
    const [share, bond] = readFrozen({ frozen: true, ...FULL })!.sold.personal.items;
    expect([soldNote(share), soldNote(bond)]).toEqual(['1,200 shares at $24.60', '$75,000 of bonds at $98.77 for each $100']);
    expect([{ ...share, units: 1000 }, { ...share, units: null }, { ...bond, price: null }, { ...bond, units: null }].map(soldNote)).toEqual(['1 share at $24.60', 'shares', '$75,000 of bonds', 'bonds']);
  });
  it('asks to rejoin first, and then says when it goes on', () => {
    const now = T - 2 * H - 14 * M, away = readFrozen({ frozen: true, frozenSinceWeek: 102, rejoining: null })!, back = (resumesAt: string | null) => readFrozen({ frozen: true, rejoining: { resumesAt } })!;
    expect(frozenIntro(away, now)).toBe('You were away for a long time. Your company made and sold nothing while it was frozen, and nothing can be ordered until you rejoin.');
    expect(frozenBanner(away, now)).toBe('Your company is frozen.');
    expect(frozenIntro(back(at(0)), now)).toBe('You are back. It resumes when this week is published, in 2 h 14 m.');
    expect(frozenBanner(back(at(0)), now)).toBe('Resuming in 2 h 14 m. Orders you place now apply then.');
    for (const time of [null, at(-9 * H), 'soon']) {
      expect(frozenIntro(back(time), now)).toBe('You are back. It resumes when this week is published.');
      expect(frozenBanner(back(time), now)).toBe('Resuming when this week is published. Orders you place now apply then.');
    }
    expect(rejoinAnswer({ rejoining: true, resumesAt: null })).toEqual({ resumesAt: null });
    expect([rejoinNote('open', true), rejoinNote('open', false)]).toEqual(['Your company resumes when the current week is published. Interest on the loan starts again then.', 'Your company resumes when the current week is published.']);
  });
  it('resumes a week later when the player comes back after the orders have closed, and says so', () => {
    const now = T - 20_000, company = (resumesAt?: string | null): object => ({ frozen: true, ...FULL, ...(resumesAt === undefined ? {} : { rejoining: { resumesAt } }) }), of = (resumesAt?: string | null) => readFrozen(company(resumesAt))!;
    for (const stage of ['closed', 'resolving', 'held'] as const) expect(rejoinNote(stage, false)).toBe('Orders for this week have closed, so your company resumes a week later.');
    for (const stage of ['closed', 'resolving'] as const) {
      expect(frozenIntro(of(null), now, stage)).toBe('You are back. Orders for this week had closed, so it resumes a week later.');
      expect(frozenBanner(of(null), now, stage)).toBe('Resuming a week after this one. Orders you place now apply then.');
    }
    // Whoever came back in time is not late, but what they order now is. While a week is held, the server tells neither apart.
    expect(frozenIntro(of(at(0)), now, 'closed')).toBe('You are back. It resumes when this week is published, in 20 s.');
    expect(frozenBanner(of(at(0)), now, 'closed')).toBe('Resuming in 20 s. Orders you place now apply a week later.');
    expect([frozenIntro(of(null), now, 'held'), frozenBanner(of(null), now, 'held')]).toEqual(['You are back. It resumes once the game goes on.', 'Resuming once the game goes on.']);
    expect([[at(0), 'open'], [null, 'closed'], [at(0), 'closed'], [at(0), 'resolving'], [undefined, 'open']].map(([x, stage]) => inTime(company(x as string), stage as 'open'))).toEqual([true, true, false, false, false]);
    // The server's week is the right one in every stage, so the page adds nothing to it.
    for (const f of [of(), of(null), of(at(0))]) expect(frozenRows(f, 105, CASH, 10).find((r) => r.id === 'loan')!.note).toContain('From week 106 you pay each week\'s interest');
  });
  it('tells what the owner\'s own cash paid, and that the loan is for the rest', () => {
    const rows = (company: object) => frozenRows(readFrozen({ frozen: true, ...FULL, ...company })!, 105, CASH, 10), row = (company: object, id: string) => rows(company).find((r) => r.id === id);
    const some = { paidFromPersonal: 98_000_00 };
    expect(rows(some).map((r) => r.id)).toEqual(['frozen', 'finds', 'debts', 'own', 'loan', 'interest', 'paid', 'sold', 'cash']);
    expect(row(some, 'own')).toMatchObject({ title: 'You paid $98,000 of your company\'s debts from your own cash.', note: '', value: '' });
    expect([row(some, 'loan')!.title, row(some, 'cash')!.note]).toEqual(['You owe a government loan for the rest.', 'Your own cash, with that sale added and what you paid for the company taken off.']);
    expect(row({ ...some, holdingsSold: null }, 'cash')!.note).toBe('Your own cash, what you paid for the company taken off.');
    for (const none of [{}, { paidFromPersonal: 0 }, { paidFromPersonal: null }]) expect([row(none, 'own'), row(none, 'loan')!.title, row(none, 'cash')!.note]).toEqual([undefined, 'You owe one government loan in their place.', 'Your own cash, with that sale added.']);
    // All of the debts: there is no loan, or only one for what was paid later.
    expect(rows({ paidFromPersonal: 498_000_00, govLoan: null, paidWhileAway: null }).map((r) => r.id)).toEqual(['frozen', 'finds', 'debts', 'own', 'sold', 'cash']);
    expect(row({ paidFromPersonal: 498_000_00, govLoan: { ...FULL.govLoan, balance: 1_500_00 } }, 'loan')!.title).toBe('You owe a government loan.');
  });
  it('tells what the company\'s cash paid before the owner\'s, and speaks of a rest only where there is one', () => {
    const of = (fromCompany?: number, fromOwn?: number, more: object = {}, company = 90_000_00) => { const rows = frozenRows(readFrozen({ frozen: true, ...FULL, paidWhileAway: null, paidFromCompany: fromCompany, paidFromPersonal: fromOwn, ...more })!, 105, { ...CASH, company }, 10), at = (id: string) => rows.find((r) => r.id === id); return { ids: rows.map((r) => r.id).filter((id) => ['debts', 'company', 'own', 'loan', 'companyCash'].includes(id)), paid: at('company')?.title, loan: at('loan')?.title, cash: at('companyCash')?.note }; };
    const paid = 'Your company paid $300,000 of its debts from its own cash.', rest = 'You owe a government loan for the rest.', cash = 'With what went to its debts taken off.';
    for (const none of [of(), of(0, 0)]) expect(none).toEqual({ ids: ['debts', 'loan'], paid: undefined, loan: 'You owe one government loan in their place.', cash: undefined });
    expect(of(300_000_00)).toEqual({ ids: ['debts', 'company', 'loan', 'companyCash'], paid, loan: rest, cash });
    expect(of(undefined, 98_000_00)).toEqual({ ids: ['debts', 'own', 'loan'], paid: undefined, loan: rest, cash: undefined });
    expect(of(300_000_00, 98_000_00)).toEqual({ ids: ['debts', 'company', 'own', 'loan', 'companyCash'], paid, loan: rest, cash });
    // Both cover everything: there is no loan, or only one for what was paid later.
    expect(of(300_000_00, 198_000_00, { govLoan: null })).toEqual({ ids: ['debts', 'company', 'own', 'companyCash'], paid, loan: undefined, cash });
    const lanes = { paidWhileAway: { total: 1_000_00, lanes: 1_000_00 } }, later = { ...lanes, govLoan: { ...FULL.govLoan, balance: 1_000_00 } };
    expect(of(300_000_00, 198_000_00, later)).toMatchObject({ loan: 'You owe a government loan.', cash });
    // The caption of the company's cash, with all that moved it. What it paid for lanes is said only if the server says so.
    const sold = { holdingsSold: { personal: sale(0), company: sale(5_00, { kind: 'share', name: 'K', proceeds: 5_00 }) } }, added = 'With the sale of its own holdings added';
    expect([of(300_000_00, 0, sold), of(300_000_00, 0, { ...sold, ...lanes }), of(300_000_00, 0, lanes), of(0, 0, sold), of(0, 0, { ...sold, ...lanes })].map((x) => x.cash)).toEqual([`${added}, and what went to its debts taken off.`, `${added}, and what went to its debts taken off.`, cash, `${added}.`, `${added}.`]);
    const own = { ...later, paidWhileAway: { ...lanes.paidWhileAway, fromCash: { total: 2_000_00, lanes: 2_000_00, terminals: 0, tax: 0 } } };
    expect(of(498_000_00, 0, later).cash).toBe(cash);
    expect([of(498_000_00, 0, own), of(498_000_00, 0, { ...sold, ...own })].map((x) => x.cash)).toEqual(['With what went to its debts and the cost of freight lanes taken off.', `${added}, and what went to its debts and the cost of freight lanes taken off.`]);
    expect([of(0, 0, lanes, 0), of(300_000_00, 0, lanes, 0)].map((x) => x.cash)).toEqual(['There was none for freight lanes.', `${cash} There was none for freight lanes.`]);
  });
  it('tells of an earlier loan right after the debts, and counts it in what the loan is for', () => {
    const of = (company: object) => { const rows = frozenRows(readFrozen({ frozen: true, ...FULL, paidWhileAway: null, earlierLoan: 300_000_00, ...company })!, 105, CASH, 10); return { ids: rows.map((r) => r.id).filter((id) => ['debts', 'earlier', 'company', 'own', 'loan'].includes(id)), earlier: rows.find((r) => r.id === 'earlier'), loan: rows.find((r) => r.id === 'loan')?.title }; };
    const loan = (balance: number) => ({ govLoan: { ...FULL.govLoan, balance } }), rest = 'You owe a government loan for the rest.';
    const some = of({ paidFromCompany: 400_000_00, paidFromPersonal: 98_000_00, ...loan(300_000_00) });
    expect(some).toMatchObject({ ids: ['debts', 'earlier', 'company', 'own', 'loan'], earlier: { title: 'You still owed a government loan from an earlier absence.', note: '', value: '$300,000' }, loan: rest });
    // The new debts alone are covered here, and the old loan is not. Then both are, and what is owed came later.
    expect(of({ paidFromCompany: 498_000_00, ...loan(300_000_00) }).loan).toBe(rest);
    expect(of({ paidFromCompany: 798_000_00, ...loan(1_500_00), paidWhileAway: FULL.paidWhileAway }).loan).toBe('You owe a government loan.');
    expect(of({ paidFromCompany: 798_000_00, govLoan: null }).ids).toEqual(['debts', 'earlier', 'company']);
    expect(of(loan(798_000_00)).loan).toBe('You owe one government loan in their place.');
    expect(of({ debtsReplaced: sale(0), ...loan(300_000_00) })).toMatchObject({ ids: ['earlier', 'loan'], loan: 'You still owe that loan.' });
    expect(of({ debtsReplaced: sale(0), paidFromCompany: 100_000_00, ...loan(200_000_00) })).toMatchObject({ ids: ['earlier', 'company', 'loan'], loan: rest });
    // None, or a server that does not tell of one.
    for (const earlierLoan of [0, null, undefined]) expect(of({ earlierLoan, paidFromCompany: 98_000_00, ...loan(400_000_00) })).toMatchObject({ ids: ['debts', 'company', 'loan'], earlier: undefined, loan: rest });
  });
  it('tells what the company\'s own cash paid while away, apart from what the government lent', () => {
    const of = (fromCash: object | undefined, lent: object = { total: 0, lanes: 0, terminals: 0, tax: 0 }, company = 90_000_00) => { const rows = frozenRows(readFrozen({ frozen: true, ...FULL, debtsReplaced: sale(0), govLoan: (lent as { total: number }).total ? { ...FULL.govLoan, balance: (lent as { total: number }).total } : null, paidWhileAway: { ...lent, fromCash } })!, 105, { ...CASH, company }, 10), at = (id: string) => rows.find((r) => r.id === id); return { spent: at('spent'), paid: at('paid'), cash: at('companyCash')?.note }; };
    const all = { total: 6_000_00, lanes: 1_000_00, terminals: 2_000_00, tax: 3_000_00 }, lent = { total: 9_000_00, lanes: 0, terminals: 4_000_00, tax: 5_000_00 };
    expect(of(all)).toEqual({ spent: { id: 'spent', title: 'Your company paid $6,000 from its own cash for freight lanes, ports, airfields and taxes while you were away.', note: 'Freight lanes $1,000, ports and airfields $2,000 and taxes $3,000.', value: '' }, paid: undefined, cash: 'With the cost of freight lanes, ports, airfields and taxes taken off.' });
    const one = (kind: string) => { const x = of({ total: 7_00, lanes: 0, terminals: 0, tax: 0, [kind]: 7_00 }); return [x.spent!.title, x.spent!.note, x.cash]; };
    for (const [kind, name] of [['lanes', 'freight lanes'], ['terminals', 'ports and airfields'], ['tax', 'taxes']]) expect(one(kind)).toEqual([`Your company paid $7 from its own cash for ${name} while you were away.`, '', `With the cost of ${name} taken off.`]);
    expect(of(all, lent).paid).toMatchObject({ title: 'The government paid the rest of these costs.', note: 'Ports and airfields $4,000 and taxes $5,000. This is part of your loan.', value: '$9,000' });
    // Nothing of its own, or a server that does not say: no row, and no guess about its cash.
    for (const none of [undefined, { total: 0, lanes: 0, terminals: 0, tax: 0 }]) {
      expect(of(none, lent)).toMatchObject({ spent: undefined, paid: { title: 'Some costs were still paid.', note: 'Ports and airfields $4,000 and taxes $5,000. The government paid them, and they are part of your loan.' }, cash: undefined });
      expect(of(none, lent, 0).cash).toBe('There was none for ports, airfields and taxes.');
    }
  });
  it('reads the figures the server gives, and shows a tax on that money only if there was one', () => {
    const own = (company: object) => frozenRows(readFrozen({ frozen: true, ...FULL, paidFromPersonal: 98_000_00, ...company })!, 105, CASH, 10).find((r) => r.id === 'own')!.note;
    expect([{}, { entryTaxPaid: 0 }, { entryTaxPaid: 2_000_00 }].map(own)).toEqual(['', '', 'You also paid $2,000 of entry tax on it.']);
  });
  it('tells the terms of the loan: the part of the profit and the weeks without a payment only if the server knows them, and never an end', () => {
    const note = (loan: object) => frozenRows(readFrozen({ frozen: true, ...FULL, govLoan: { ...FULL.govLoan, ...loan } })!, 105, CASH, 10).find((r) => r.id === 'loan')!.note;
    const start = 'At 6.4% a year. Interest starts again when the company resumes';
    const unsaid = { graceWeeks: null, profitShare: null };
    expect(note(unsaid)).toBe(`${start}. From week 106 you pay each week's interest plus part of your average weekly profit, about $3,100 to start.`);
    expect(note({})).toBe(`${start}, and nothing is due for the first 4 weeks. From week 106 you pay each week's interest plus 25% of your average weekly profit, about $3,100 to start.`);
    expect(note({ graceWeeks: null, profitShare: 0.125, weeklyPayment: null })).toBe(`${start}. From week 106 you pay each week's interest plus 12.5% of your average weekly profit.`);
    expect(note({ firstPaymentWeek: null })).toContain('. After 4 weeks you pay each week\'s interest plus 25% of');
    expect(note({ ...unsaid, firstPaymentWeek: null })).toContain('. Some weeks later you pay each week\'s interest');
    for (const x of [{}, unsaid]) expect(note(x)).not.toMatch(/a week from|until|payments|paid off|weeks? left/);
  });
  it('speaks of a loan that only paid for what came later, and of old rates only when it took nothing else in', () => {
    const loan = (company: object) => frozenRows(readFrozen({ frozen: true, ...FULL, ...company })!, 105, CASH, 10).find((r) => r.id === 'loan')!;
    expect(loan({ debtsReplaced: sale(0) })).toMatchObject({ title: 'You owe a government loan.', note: expect.stringMatching(/^At 6.4% a year\. /) });
    expect(loan({ paidWhileAway: { total: 0 } }).note).toMatch(/^At 6.4% a year, matching your old rates\. /);
  });
  it('shows what the server really sends of a freeze, and where the company\'s own cash went', () => {
    const s = pair(), l = s.ledger;
    s.haul!.terminals!.find((t) => t.id === 1)!.city = 1; E.post(l, { paidIn: l.cash, cash: -l.cash }, s.cf, 'financing');
    s.personal.cash = 500_000_00; // enough for a part of the debts
    expect(E.freezeCompany(s, E.keyOf(s))).toBeNull(); E.advanceTick(s);
    const me = meView(s), c = me.company as Required<typeof me.company>, loan = c.govLoan!, rows = frozenRows(readFrozen(JSON.parse(JSON.stringify(c)))!, s.tick + 1, { own: me.founder.wealth.ownCash, company: me.money.cash }, 10), of = (id: string) => rows.find((r) => r.id === id)!;
    expect(rows.map((r) => r.id)).toEqual(['frozen', 'debts', 'own', 'loan', 'interest', 'paid', 'sold', 'cash', 'companyCash']);
    expect([of('frozen'), of('debts'), of('loan'), of('paid'), of('sold'), of('cash')].map((r) => r.value)).toEqual(['1 week ago', ...[c.debtsReplaced.total, loan.balance, c.paidWhileAway.total, c.holdingsSold.personal.total, me.founder.wealth.ownCash].map((x) => usd(x))]);
    expect([of('own').title, of('loan').title]).toEqual([`You paid ${usd(c.paidFromPersonal)} of your company's debts from your own cash.`, 'You owe a government loan for the rest.']);
    expect(of('loan').note).toMatch(new RegExp(`From week ${s.tick + 5} you pay each week's interest plus 25% of your average weekly profit, about \\${usd(loan.weeklyPayment)} to start\\.$`));
    expect(of('debts').note).toMatch(/^Credit line, takeover loan, government tax loan, bond( and unpaid bond interest)?/);
    expect(of('companyCash')).toMatchObject({ value: '$0', note: 'There was none for ports and airfields.' });
    expect(readFrozen(c)!.sold.personal.items.map(soldNote).join()).toMatch(/shares at \$.*\$100,000 of bonds at \$\d+\.\d\d for each \$100/);
  }, 30_000);
  it('adds up for real freezes, whoever paid the debts', () => {
    const world = pair(), WEEKS = 12;
    world.haul!.terminals!.find((t) => t.id === 1)!.city = 1; // an airfield that costs more than it brings
    /** Ann frozen for some weeks with so much cash, in cents: the company's beyond its reserve, and her own. */
    const freeze = (beyond: number, own: number, weeks = 1) => {
      const s = JSON.parse(JSON.stringify(E.packState(world))) as typeof world; E.linkRealm(s);
      const keeps = WEEKS * E.weeklyRunningCosts(s), l = s.ledger, left = keeps + beyond;
      E.post(l, { paidIn: l.cash - left, cash: left - l.cash }, s.cf, 'financing'); s.personal.cash = own;
      expect(E.freezeCompany(s, E.keyOf(s))).toBeNull(); for (let i = 0; i < weeks; i++) E.advanceTick(s);
      const me = meView(s), c = me.company, rows = frozenRows(readFrozen(JSON.parse(JSON.stringify(c)))!, s.tick + 1, { own: me.founder.wealth.ownCash, company: me.money.cash }, 10), at = (id: string) => rows.find((r) => r.id === id);
      expect(c.paidFromCompany! + c.paidFromPersonal! + (c.govLoan?.balance ?? 0) - c.paidWhileAway!.total!).toBe(c.debtsReplaced!.total! + c.earlierLoan!);
      return { c, keeps, cash: me.money.cash, company: at('company')?.title, own: at('own')?.title, earlier: at('earlier')?.value, spent: at('spent')?.title, loan: at('loan')?.title, note: at('companyCash')?.note };
    };
    const debts = E.debtOf(world), rest = 'You owe a government loan for the rest.', cash = 'With what went to its debts taken off.', fields = 'With what went to its debts and the cost of ports and airfields taken off.', spent = (x: ReturnType<typeof freeze>): string => `Your company paid ${usd(x.c.paidWhileAway!.fromCash.total!)} from its own cash for ports and airfields while you were away.`, says = (n: number): string => `Your company paid ${usd(n)} of its debts from its own cash.`;
    const all = freeze(debts + 10_000_00, 60_000_00);
    expect(all).toMatchObject({ company: says(debts), own: undefined, loan: undefined, spent: spent(all), note: fields });
    // Weeks later its airfields have used what it had beyond the reserve.
    const later = freeze(debts + 2_000_00, 60_000_00, 6);
    expect(later).toMatchObject({ company: says(debts), own: undefined, loan: 'You owe a government loan.', spent: spent(later), note: fields }); expect(later.c.paidWhileAway!.fromCash.total).toBe(2_000_00);
    const part = freeze(250_000_00, 60_000_00);
    expect(part).toMatchObject({ company: says(250_000_00), own: `You paid ${usd(part.c.paidFromPersonal!)} of your company's debts from your own cash.`, earlier: undefined, spent: undefined, loan: rest, note: cash });
    expect([part.c.paidWhileAway!.terminals! > 0, part.cash]).toEqual([true, part.keeps]); // the airfields took nothing from its cash
    expect(freeze(250_000_00, 5_000_000_00)).toMatchObject({ company: says(250_000_00), loan: 'You owe a government loan.', note: cash });
    expect(freeze(-10_000_00, 60_000_00)).toMatchObject({ company: undefined, loan: rest, note: undefined });
    // Back, and away once more with a part of that loan still owed.
    world.personal.cash = 0; E.post(world.ledger, { paidIn: world.ledger.cash, cash: -world.ledger.cash }, world.cf, 'financing');
    expect(E.freezeCompany(world, E.keyOf(world))).toBeNull(); E.advanceTick(world); expect(E.wakeCompany(world, E.keyOf(world))).toBeNull(); E.advanceTick(world);
    E.post(world.ledger, { cash: 200_000_00, revolver: -200_000_00 }, world.cf, 'financing');
    const old = -world.ledger.absenceLoan, again = freeze(250_000_00, 0);
    expect(old).toBeGreaterThan(50_000_00);
    expect(again).toMatchObject({ company: says(250_000_00), earlier: usd(old), loan: rest, note: cash }); expect(again.c.earlierLoan).toBe(old);
  }, 60_000);
});
