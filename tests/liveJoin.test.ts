/** Founding a company, waiting for it, and coming back to a frozen one, without a browser. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { LiveError } from '../src/live/client.ts';
import type { Client } from '../src/live/client.ts';
import { joiningOf, joinPoll, joinRefusal, NAME_HINT, nameProblem, startFacts, stepAt, STEP_MS, STEPS, waitingIn } from '../src/live/door/join.ts';
import { setExact, timeOfDay } from '../src/live/format.ts';
import { FrozenBanner, useFrozen } from '../src/live/Frozen.tsx';
import { debtName, freezeBlock, freezeMode, FROZEN, FROZEN_OLD, frozenBanner, frozenIntro, frozenRefusal, frozenRows, readFrozen, rejoinAnswer, soldNote } from '../src/live/frozen.ts';
import { createStore } from '../src/live/store.ts';
import type { LiveState } from '../src/live/store.ts';
import type { Clock, PlayerView } from '../src/live/types.ts';
import { companyNameRefusal } from '../src/engine/state.ts';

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
    govLoan: { balance: 498_000_00, rate: 0.064, firstPaymentWeek: 106, weeklyPayment: 3_100_00 }, paidWhileAway: { total: 1_500_00, lanes: 1_000_00, terminals: 0, tax: 500_00 },
    holdingsSold: { personal: sale(103_600_00, { kind: 'share', companyId: 'c2', name: 'Kestrel', units: 1_200_000, price: 24_60, proceeds: 29_520_00 }, { kind: 'bond', companyId: 'c3', name: 'Alder', units: 1, price: 1, proceeds: 74_080_00 }), company: sale(0) },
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
    const s = { offset: 0 } as LiveState, drawn = (company: object): string => {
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
    expect(note.loan).toBe('At 6.4% a year, matching your old rates. Interest and payments start again when the company resumes. You then pay $3,100 a week, from week 106.');
    expect(note.paid).toBe('Freight lanes $1,000 and taxes $500.');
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
    expect([soldNote(share), soldNote(bond)]).toEqual(['1,200 shares at $24.60', 'bonds']);
  });
  it('asks to rejoin first, and then says when it goes on', () => {
    const now = T - 2 * H - 14 * M, away = readFrozen({ frozen: true, frozenSinceWeek: 102, rejoining: null })!, back = (resumesAt: string | null) => readFrozen({ frozen: true, rejoining: { resumesAt } })!;
    expect(frozenIntro(away, now)).toBe('You were away for a long time. Nothing ran while it was frozen, and nothing can be ordered until you rejoin.');
    expect(frozenBanner(away, now)).toBe('Your company is frozen.');
    expect(frozenIntro(back(at(0)), now)).toBe('You are back. It resumes when this week is published, in 2 h 14 m.');
    expect(frozenBanner(back(at(0)), now)).toBe('Resuming in 2 h 14 m. Orders you place now apply then.');
    for (const time of [null, at(-9 * H), 'soon']) {
      expect(frozenIntro(back(time), now)).toBe('You are back. It resumes when this week is published.');
      expect(frozenBanner(back(time), now)).toBe('Resuming when this week is published. Orders you place now apply then.');
    }
    expect(rejoinAnswer({ rejoining: true, resumesAt: null })).toEqual({ resumesAt: null });
  });
});
