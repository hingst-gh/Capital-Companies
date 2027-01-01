/**
 * Plain settings in the live app, against a made-up server that carries out orders with the real registry, engine and view. It runs in two shapes: `old`, from
 * before `me.waiting`, where the view has the waiting orders carried out, and `new`, where the view has what is in force and `me.waiting` what waits.
 */
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { setCatalog } from '../src/live/catalog.ts';
import { LiveError } from '../src/live/client.ts';
import type { Client } from '../src/live/client.ts';
import { Changing, SettingsNote } from '../src/live/controls.tsx';
import { hasPhrase, resultText } from '../src/live/orders.ts';
import { Funding } from '../src/live/screens/Funding.tsx';
import { Land } from '../src/live/screens/Land.tsx';
import { graded, machinesWanted, standingOrder } from '../src/live/screens/look.ts';
import { Ops } from '../src/live/screens/Ops.tsx';
import { chosen, createSettings, fromWeek, limitsOf, IN_FORCE_KEY, PAUSE_MS, same, SETTINGS, stepped, waitingFor } from '../src/live/setting.ts';
import type { Setting, Value } from '../src/live/setting.ts';
import { createStore } from '../src/live/store.ts';
import type { Args, Catalog, Clock, Me, Order, PlayerView } from '../src/live/types.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { applyOrder, ORDER_TYPES, readArgs, replaceKey } from '../src/server/orders/registry.ts';
import { heldTo, settingNow } from '../src/server/orders/settings.ts';
import { playerView } from '../src/server/views/index.ts';
import { fresh } from './orderCases.ts';

const sent = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const settle = async (): Promise<void> => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
const T = Date.parse('2027-01-01T06:00:00Z'), HOUR = 3600e3;
type Shape = 'old' | 'new';
let shape: Shape = 'new';
const use = (x: Shape): void => { shape = x; const c = sent(catalogOf(E.worldOf(E.newGame(1))) as Catalog); if (x === 'old') delete (c.rules as Partial<Catalog['rules']>).settings; setCatalog(c); };
const SHAPES: Shape[] = ['old', 'new'];
beforeAll(() => use('new'));

/** A game with its server, a browser that remembers, and time in our hands. */
function playing({ device = new Map<string, string>() } = {}) {
  const server = {
    world: fresh({ args: () => [] }), week: 1, status: 'open' as Clock['status'], orders: [] as Order[], calls: [] as string[], fail: null as LiveError | null, slow: null as Promise<void> | null,
  };
  let time = T - 3 * HOUR, timers: { at: number; work: () => void }[] = [];
  const closed = (): boolean => server.status !== 'open' || time >= T - HOUR / 2, open = (): number => server.week + (closed() ? 1 : 0);
  const stage = () => {
    const c = E.cloneWorld(server.world), refused: Me['refused'] = [], settings: { order: number; week: number; name: string; key: string; of: Args; values: NonNullable<ReturnType<typeof settingNow>>['values'] }[] = [];
    for (const o of server.orders.filter((x) => x.status === 'queued').sort((a, b) => a.week - b.week || a.id - b.id)) { const reason = applyOrder(c, { type: o.name, args: o.args as Args }); if (reason) refused.push({ id: o.id, name: o.name, reason }); else settings.push({ order: o.id, week: o.week, name: o.name, key: replaceKey(o.name, ORDER_TYPES[o.name], o.args as Args)!, ...settingNow(o.name, ORDER_TYPES[o.name], c, o.args as Args)! }); }
    return { c, refused, settings };
  };
  const answer = async (what: string): Promise<void> => { server.calls.push(what); if (server.slow) await server.slow; if (server.fail) throw server.fail; };
  const client = {
    clock: async () => { await settle0(); return { week: server.week, status: server.status === 'open' && closed() ? 'closed' : server.status, ordersCloseAt: closed() ? null : new Date(T - HOUR / 2).toISOString(), resolvesAt: server.status === 'held' ? null : new Date(T).toISOString(), serverTime: new Date(time).toISOString() } as Clock; },
    me: async () => {
      const { c, refused, settings } = stage();
      if (shape === 'new') return sent({ view: playerView(server.world, c, null, { inForce: E.cloneWorld(server.world), settings }), refused });
      const view = sent(playerView(server.world, c)); delete (view.me as { waiting?: unknown }).waiting;
      return { view, refused };
    },
    orders: async () => sent(server.orders), catalog: async () => null,
    send: async (name: string, args: Args) => {
      const type = ORDER_TYPES[name], read = readArgs(type, args), key = replaceKey(name, type, args);
      await answer(`${name} ${JSON.stringify(args)}`);
      expect(read).toEqual(args); // nothing is sent that the server would throw away
      expect(key, name).not.toBeNull();
      const order = { id: server.orders.length + 1, clientId: 'x', name, args, week: open(), status: 'queued', reason: null, receivedAt: '' } as unknown as Order;
      for (const o of server.orders) if (o.status === 'queued' && o.week === order.week && replaceKey(o.name, ORDER_TYPES[o.name], o.args as Args) === key) Object.assign(o, { status: 'replaced', replacedBy: order.id });
      server.orders.push(order);
      const now = stage(), no = now.refused.find((r) => r.id === order.id), set = now.settings.find((x) => x.order === order.id);
      return sent({ order, appliesNextWeek: closed(), wouldRefuse: no ? { code: 'order_refused', text: no.reason } : null, ...(shape === 'new' ? { held: set ? heldTo(args, set.values) : [] } : {}) });
    },
    cancel: async (id: number) => { await answer(`cancel ${id}`); const o = server.orders.find((x) => x.id === id)!; expect(o.status).toBe('queued'); expect(o.week).toBeGreaterThanOrEqual(open()); o.status = 'cancelled'; return sent(o); },
  } as unknown as Client;
  const settle0 = async (): Promise<void> => { if (server.fail?.code === 'offline') throw server.fail; };
  const around = { now: () => time, later: (work: () => void, ms: number) => { const t = { at: time + ms, work }; timers.push(t); return () => { timers = timers.filter((x) => x !== t); }; } };
  const store = createStore(client, { ...around, hidden: () => false }), settings = createSettings(store, { ...around, storage: { getItem: (k) => device.get(k) ?? null, setItem: (k, v) => void device.set(k, v) } });
  return {
    server, client, store, settings, device, waiting: () => server.orders.filter((o) => o.status === 'queued'), view: (): PlayerView => store.get().view!,
    async start() { store.start(); await settle(); return this; },
    /** Lets time go by, and everything that was due in it happen. */
    async pass(ms: number) { const end = time + ms; for (;;) { const t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!t) break; timers = timers.filter((x) => x !== t); time = Math.max(time, t.at); t.work(); await settle(); } time = end; await settle(); },
    /** The week is resolved and published. */
    async resolve() {
      for (const o of server.orders) if (o.status === 'queued' && o.week === server.week) { const reason = applyOrder(server.world, { type: o.name, args: o.args as Args }); Object.assign(o, { status: reason ? 'rejected' : 'applied', reason }); }
      for (const p of Object.values(server.world.policy)) { // as the engine publishes prices when a week begins
        if (p!.pendingAskOffset !== null) { p!.askOffset = p!.pendingAskOffset; p!.pendingAskOffset = null; }
        if (p!.pendingAskPrice !== undefined) { if (p!.pendingAskPrice === null) delete p!.askPrice; else p!.askPrice = p!.pendingAskPrice; delete p!.pendingAskPrice; }
        for (const [city, x] of Object.entries(p!.pendingCityOffset ?? {})) { if (x === null) delete p!.cityOffset?.[Number(city)]; else (p!.cityOffset ??= {})[Number(city)] = x; }
        delete p!.pendingCityOffset;
        const r = p!.pendingRetail; if (r) { if (r.shelfMarkup !== undefined) p!.shelfMarkup = r.shelfMarkup ?? undefined; if (r.shelfPrice !== undefined) p!.shelfPrice = r.shelfPrice ?? undefined; if (r.direct !== undefined) p!.direct = r.direct; if (r.directMarkup !== undefined) p!.directMarkup = r.directMarkup; p!.pendingRetail = null; }
      }
      server.week++; server.status = 'open'; time = T - 3 * HOUR; store.poke(); await settle();
    },
  };
}
const game = () => playing().start();
const idOf = (v: PlayerView, recipe: string): number => v.me.facilities.find((f) => f.recipe === recipe)!.id;
const inputOf = (v: PlayerView, recipe: string): string => v.me.buying.find((b) => b.building === recipe)!.inputs[0].product;
/** Each setting on something the company of the tests owns, with two values it can take. */
const CASES: Record<keyof typeof SETTINGS, (v: PlayerView) => [Setting<any>, Value, Value]> = {
  paused: (v) => [SETTINGS.paused(idOf(v, 'M17')), true, true], staff: (v) => [SETTINGS.staff(idOf(v, 'M17')), 70, 130], stance: (v) => [SETTINGS.stance(idOf(v, 'M17')), 'elite', 'budget'],
  upkeep: (v) => [SETTINGS.upkeep(idOf(v, 'M17')), 0.35, 0.25], optional: (v) => { const x = SETTINGS.optional(idOf(v, 'F1')), other = !x.view(v); return [x, other, other]; }, software: (v) => [SETTINGS.software(idOf(v, 'T11')), 20, 30],
  soil: (v) => [SETTINGS.soil(idOf(v, 'F1')), 0.45, 0.55], soilSpend: (v) => [SETTINGS.soilSpend(idOf(v, 'F1')), 1000_00, 2000_00], winterRest: (v) => { const x = SETTINGS.winterRest(idOf(v, 'F1')), other = !x.view(v); return [x, other, other]; },
  searchByItself: (v) => { const x = SETTINGS.searchByItself(idOf(v, 'M1')), other = !x.view(v); return [x, other, other]; }, peaker: (v) => [SETTINGS.peaker(idOf(v, 'E3')), { on: true, minPrice: 5100 }, { on: true, minPrice: 5200 }],
  machines: (v) => { const x = SETTINGS.machines(idOf(v, 'M17')), n = x.view(v)!; return [x, n + 1, n + 2]; }, machineQuality: (v) => [SETTINGS.machineQuality(idOf(v, 'M17')), 35, 45], machinePrice: (v) => [SETTINGS.machinePrice(idOf(v, 'M17')), 900_00, 800_00],
  replaceBelow: (v) => [SETTINGS.replaceBelow(idOf(v, 'M17')), 35, 0], parWeeks: () => [SETTINGS.parWeeks('M17'), 5, 6], maxPrice: (v) => [SETTINGS.maxPrice('M17', inputOf(v, 'M17')), 1100, 1200], minQuality: (v) => [SETTINGS.minQuality('M17', inputOf(v, 'M17')), 35, 45],
  stockTarget: () => [SETTINGS.stockTarget('F18', 'F8'), { min: 1000, max: 2000 }, { min: 1500, max: 1500 }], stockAuto: () => [SETTINGS.stockAuto(), true, true],
  ask: () => [SETTINGS.ask('M17'), 0.07, -0.03], askFixed: () => [SETTINGS.askFixed('M17'), 5100, 5200], askInCity: () => [SETTINGS.askInCity('F18', 0), 0.07, -0.03], stockWeeks: () => [SETTINGS.stockWeeks('M17'), 7, 0],
  shelf: () => [SETTINGS.shelf('M17'), { markup: 0.35, price: null }, { markup: null, price: 9100 }], direct: (v) => { const x = SETTINGS.direct('M17'), other = !x.view(v); return [x, other, other]; }, directMarkup: () => [SETTINGS.directMarkup('M17'), 0.35, 0.55],
  sell: (v) => { const x = SETTINGS.sell('M17'), other = !x.view(v); return [x, other, other]; }, allowImport: (v) => { const x = SETTINGS.allowImport('M17'), other = !x.view(v); return [x, other, other]; },
  marketing: () => [SETTINGS.marketing('M17'), 750_00, 1000_00], autoCredit: () => [SETTINGS.autoCredit(), 3000_00, 0],
};

describe.each(SHAPES)('each plain setting, %s shape', (kind) => {
  beforeAll(() => use(kind));
  it.each(Object.keys(CASES) as (keyof typeof SETTINGS)[])('%s: waits as one order, is replaced, and goes when set back', async (name) => {
    const g = await game(), [x, first, second] = CASES[name](g.view()), before = x.view(g.view()) as Value, look = () => g.settings.look(x);
    expect(before, name).toBeDefined(); expect(hasPhrase(x.order)).toBe(true);
    expect(look()).toMatchObject({ now: before, value: before, state: 'still', undo: false });
    g.settings.set(x, first); await g.pass(PAUSE_MS);
    expect(g.waiting()).toHaveLength(1);
    expect(look()).toMatchObject({ now: before, value: first, state: 'waiting', from: 'from next week', refusal: null, capped: false, undo: true });
    expect(chosen(g.view(), x)).toEqual(first); // the server understood the same by it
    if (kind === 'new') { expect(x.now ? x.now(g.view()) : x.view(g.view())).toEqual(before); expect(g.view().me.waiting.map((w) => w.order)).toEqual([g.waiting()[0].id]); expect(g.device.size).toBe(0); }
    g.settings.set(x, second); await g.pass(PAUSE_MS);
    expect(g.waiting()).toHaveLength(1);
    expect(look()).toMatchObject({ now: before, value: second, state: 'waiting' });
    g.settings.set(x, before); await g.pass(PAUSE_MS);
    expect(g.waiting()).toHaveLength(0);
    expect(g.server.calls.at(-1)).toMatch(/^cancel /);
    expect(look()).toMatchObject({ now: before, value: before, state: 'still', undo: false });
    g.settings.set(x, first); await g.pass(PAUSE_MS); await g.resolve();
    expect(look()).toMatchObject({ now: first, value: first, state: 'still' });
    expect(g.device.get(IN_FORCE_KEY) ?? '{}').toBe('{}');
  });
});

describe.each(SHAPES)('changing a setting, %s shape', (kind) => {
  beforeAll(() => use(kind));
  const ready = async (o = {}) => { const g = await playing(o).start(), staff = SETTINGS.staff(idOf(g.view(), 'M17')); return { g, staff, look: () => g.settings.look(staff), base: staff.view(g.view())! }; };
  it('puts quick taps together, and sends nothing when they end where they began', async () => {
    const { g, staff, look, base } = await ready();
    for (const more of [10, 20, 30, 40, 50]) { g.settings.set(staff, base - more); await g.pass(200); }
    expect(g.server.calls).toEqual([]); expect(look()).toMatchObject({ state: 'saving', value: base - 50, now: base });
    await g.pass(PAUSE_MS);
    expect(g.server.calls).toEqual([`configure ${JSON.stringify({ id: staff.of.id, staffPct: base - 50 })}`]);
    g.settings.set(staff, base - 60); g.settings.set(staff, base - 50); await g.pass(PAUSE_MS);
    expect(g.server.calls).toHaveLength(1);
  });
  it('sends at once when the control goes away, and a typed value when it is complete', async () => {
    const { g, staff, base } = await ready(), weeks = SETTINGS.stockWeeks('M17');
    g.settings.set(staff, base - 10); g.settings.leave(staff); await settle();
    expect(g.waiting()).toHaveLength(1);
    g.settings.type(weeks, 1); g.settings.type(weeks, 12); await g.pass(5 * PAUSE_MS);
    expect(g.waiting()).toHaveLength(1);
    g.settings.settle(weeks); await settle();
    expect(g.waiting().map((o) => o.args)).toEqual([{ id: staff.of.id, staffPct: base - 10 }, { product: 'M17', weeks: 12 }]);
    g.settings.type(weeks, 13); await g.settings.flush(); await settle();
    expect(g.waiting().at(-1)!.args.weeks).toBe(13);
  });
  it('sends what was chosen while the last one was on its way', async () => {
    const { g, staff, look, base } = await ready();
    let arrive = () => {}; g.server.slow = new Promise((done) => { arrive = done; });
    g.settings.set(staff, base - 10); await g.pass(PAUSE_MS);
    g.settings.set(staff, base - 20); await g.pass(PAUSE_MS);
    expect(g.server.calls).toHaveLength(1);
    g.server.slow = null; arrive(); await settle();
    expect(look().value).toBe(base - 20);
    await g.pass(PAUSE_MS);
    expect(g.waiting().map((o) => o.args.staffPct)).toEqual([base - 20]);
  });
  it('puts the value back and says why when it does not get through', async () => {
    const { g, staff, look, base } = await ready();
    g.server.fail = new LiveError('too_many_requests', 'Too many requests. Wait a moment.', { retryAfter: 9 });
    g.settings.set(staff, base - 10); await g.pass(PAUSE_MS);
    expect(look()).toMatchObject({ value: base, state: 'still', error: expect.stringContaining('Too many requests. Wait a moment.') });
    g.server.fail = null; g.settings.set(staff, base - 20);
    expect(look().error).toBeNull();
    await g.pass(PAUSE_MS); expect(look()).toMatchObject({ value: base - 20, state: 'waiting' });
  });
  it('shows why the server would refuse it, and keeps it waiting', async () => {
    const { g } = await ready(), f = g.view().me.facilities.find((x) => x.recipe === 'M17')!, x = SETTINGS.machines(f.id), base = x.view(g.view());
    g.settings.set(x, f.machines!.room! + 1); await g.pass(PAUSE_MS);
    expect(g.waiting()).toHaveLength(1);
    expect(g.settings.look(x)).toMatchObject({ now: base, value: f.machines!.room! + 1, state: 'waiting', refusal: 'No room for more machines.' });
    g.settings.undo(x); await settle();
    expect(g.waiting()).toHaveLength(0);
    expect(g.settings.look(x)).toMatchObject({ value: base, state: 'still', refusal: null });
  });
  it('shows the value the server holds it to when that is less than was asked', async () => {
    const { g } = await ready(), x = SETTINGS.stockWeeks('M17');
    g.settings.set(x, 500); await g.pass(PAUSE_MS);
    const held = chosen(g.view(), x)!;
    expect(held).toBeLessThan(500);
    expect(g.settings.look(x)).toMatchObject({ value: held, capped: true, state: 'waiting' });
  });
  it('after the cutoff counts from the week after, behind what waits already', async () => {
    const { g, staff, look, base } = await ready();
    g.settings.set(staff, base - 10); await g.pass(PAUSE_MS); await g.pass(2.6 * HOUR);
    expect(g.settings.blocked()).toBeNull(); expect(g.settings.lateNote()).toContain('Orders for week 1 have closed.');
    expect(look()).toMatchObject({ value: base - 10, from: 'from next week', undo: false });
    g.settings.set(staff, base - 20); await g.pass(PAUSE_MS);
    expect(g.waiting().map((o) => o.week)).toEqual([1, 2]);
    expect(look()).toMatchObject({ now: base, value: base - 20, from: 'from the week after', before: { value: base - 10, from: 'from next week' }, undo: true });
    g.settings.set(staff, base - 10); await g.pass(PAUSE_MS); // what is without it is the earlier one
    expect(g.waiting().map((o) => o.week)).toEqual([1]);
    g.settings.set(staff, base); await g.pass(PAUSE_MS); // that one cannot be taken back any more
    expect(g.waiting().map((o) => [o.week, o.args.staffPct])).toEqual([[1, base - 10], [2, base]]);
    await g.resolve();
    expect(look()).toMatchObject({ now: base - 10, value: base, state: 'waiting', from: 'from next week', before: null });
  });
  it.runIf(kind === 'new')('needs no memory of its own: the server tells both values, and what an older page kept is dropped', async () => {
    const device = new Map([[IN_FORCE_KEY, '{"x [\\"configure\\"]":{"week":1,"value":5}}']]), { g, staff, base } = await ready({ device });
    g.settings.set(staff, base - 10); await g.pass(PAUSE_MS);
    expect(createSettings(g.store, { now: () => T - 3 * HOUR, later: () => () => {}, storage: null }).look(staff)).toMatchObject({ now: base, value: base - 10, state: 'waiting', undo: true });
    expect(g.device.get(IN_FORCE_KEY)).toBe('{}');
  });
  it.runIf(kind === 'new')('takes back the order that the server names, also when the list of orders lacks it', async () => {
    const { g, staff, look, base } = await ready(), orders = g.client.orders;
    g.settings.set(staff, base - 10); await g.pass(PAUSE_MS);
    g.client.orders = async () => []; g.store.poke(); g.server.week++; g.store.poke(); await settle(); g.server.week--; g.store.poke(); await settle();
    expect(g.store.get().orders).toEqual([]); expect(look()).toMatchObject({ now: base, value: base - 10, state: 'waiting' });
    g.client.orders = orders; g.settings.set(staff, base); await g.pass(PAUSE_MS);
    expect(g.server.calls.at(-1)).toBe('cancel 1');
  });
  it.runIf(kind === 'new')('says from the answer to the order that a value was held, before the view has come', async () => {
    const { g } = await ready(), x = SETTINGS.stockWeeks('M17'); let arrive = () => {}; const gate = new Promise<void>((done) => { arrive = done; }), me = g.client.me;
    g.client.me = async (had) => { await gate; return me(had); };
    g.settings.set(x, 500); await g.pass(PAUSE_MS);
    expect(g.store.get().fresh).toBe(false); expect(g.settings.look(x)).toMatchObject({ value: limitsOf('stockWeeks').most, capped: true, state: 'waiting' });
    arrive(); await settle(); expect(g.settings.look(x)).toMatchObject({ value: limitsOf('stockWeeks').most, capped: true });
  });
  it.runIf(kind === 'old')('remembers on this device what is in force, as the view has only what waits', async () => {
    const { g, staff, base } = await ready();
    g.settings.set(staff, base - 10); await g.pass(PAUSE_MS);
    const again = createSettings(g.store, { now: () => T - 3 * HOUR, later: () => () => {}, storage: { getItem: (k) => g.device.get(k) ?? null, setItem: () => {} } }), elsewhere = createSettings(g.store, { now: () => T - 3 * HOUR, later: () => () => {}, storage: null });
    expect(again.look(staff)).toMatchObject({ now: base, value: base - 10 });
    expect(elsewhere.look(staff)).toMatchObject({ now: undefined, value: base - 10, state: 'waiting', undo: true });
  });
  it('still knows what is in force when two settings are changed together and the server is slow', async () => {
    const g = await game(), id = idOf(g.view(), 'M17'), a = SETTINGS.stance(id), b = SETTINGS.upkeep(id), before = b.view(g.view());
    let let1 = () => {}, let2 = () => {};
    g.server.slow = new Promise((done) => { let1 = done; }); g.settings.set(a, 'elite'); await g.pass(PAUSE_MS);
    g.server.slow = new Promise((done) => { let2 = done; }); g.settings.set(b, 0.35); await g.pass(PAUSE_MS);
    let1(); await settle(); await g.pass(2000); // a whole round comes in between the two answers
    let2(); await settle(); await g.pass(2000);
    expect(g.settings.look(b)).toMatchObject({ now: before, value: 0.35, state: 'waiting' });
  });
  it('is off while the week is resolved, while the game is held, and while the company is frozen until its player has asked to come back', async () => {
    const { g, staff, look, base } = await ready();
    for (const [status, text] of [['resolving', /being resolved/], ['held', /paused while a problem is fixed/]] as const) {
      g.server.status = status; g.store.poke(); await settle();
      if (status === 'resolving') await g.pass(3 * HOUR);
      expect(g.settings.blocked()).toMatch(text);
      g.settings.set(staff, base - 10); await g.pass(PAUSE_MS);
      expect([look().value, g.server.calls]).toEqual([base, []]);
    }
    const h = await ready(), frozen = { details: null as object | null }, me = h.g.client.me; h.g.server.world.frozen = true;
    // The server tells of no details and no way back yet, so those answers are put in here.
    h.g.client.me = async (had) => { const r = await me(had); if (r !== 'unchanged' && frozen.details) Object.assign(r.view.me.company, frozen.details); return r; };
    h.g.server.week++; h.g.store.poke(); await settle();
    const note = (): string => renderToStaticMarkup(createElement(Changing, { value: h.g.settings }, createElement(SettingsNote)));
    expect(h.g.settings.blocked()).toBe('Your company is frozen. It resumes when this week resolves.'); expect(note()).toContain('It resumes when this week resolves.');
    h.g.settings.set(h.staff, h.base - 10); await h.g.pass(PAUSE_MS); expect([h.look().value, h.g.server.calls]).toEqual([h.base, []]);
    frozen.details = { frozenSinceWeek: 1 }; h.g.server.week++; h.g.store.poke(); await settle();
    expect(h.g.settings.blocked()).toBe('Your company is frozen. Rejoin the world to place orders.'); expect(note()).toContain('Rejoin the world to place orders.');
    h.g.settings.set(h.staff, h.base - 10); await h.g.pass(PAUSE_MS); expect([h.look().value, h.g.server.calls]).toEqual([h.base, []]);
    frozen.details = { rejoining: { resumesAt: new Date(T).toISOString() } }; h.g.server.week++; h.g.store.poke(); await settle();
    expect(h.g.settings.blocked()).toBeNull(); expect(h.g.settings.lateNote()).toMatch(/^Your company is on its way back\. What you order applies when it resumes, around .+\.$/);
    h.g.settings.set(h.staff, h.base - 10); await h.g.pass(PAUSE_MS); expect(h.look()).toMatchObject({ value: h.base - 10, state: 'waiting' });
  });
  it('forgets what was not sent when somebody else signs in', async () => {
    const { g, staff, base } = await ready();
    g.settings.set(staff, base - 10); g.server.fail = new LiveError('not_signed_in', 'Sign in first.'); await g.settings.flush(); await settle();
    expect(g.store.get().phase).toBe('signedOut'); g.server.fail = null;
    await g.start(); expect(g.settings.look(staff)).toMatchObject({ value: base, state: 'still' });
  });
});

describe('the prices that wait in the settings themselves', () => {
  const OLD = ['pendingAskOffset', 'pendingAskPrice', 'pendingCityOffset', 'pendingRetail'] as const, late = { pendingAskOffset: 0.11, pendingAskPrice: 7700, pendingCityOffset: { 0: 0.12 }, pendingRetail: { shelfMarkup: 0.9, direct: false, directMarkup: 0.8 } };
  const priced = [SETTINGS.ask('M17'), SETTINGS.askFixed('M17'), SETTINGS.askInCity('M17', 0), SETTINGS.shelf('M17'), SETTINGS.direct('M17'), SETTINGS.directMarkup('M17')] as Setting<any>[];
  const change = (v: PlayerView, how: (p: Record<string, unknown>) => void): PlayerView => { const x = sent(v); how(x.me.products.M17.settings as unknown as Record<string, unknown>); return x; };
  it('are read only from a server without me.waiting, so that they may go', async () => {
    use('new'); const v = (await game()).view(), is = priced.map((x) => x.now!(v)), look = (w: PlayerView) => priced.map((x) => chosen(w, x));
    expect(look(v)).toEqual(is);
    expect(look(change(v, (p) => { for (const k of OLD) delete p[k]; }))).toEqual(is);
    const with_ = change(v, (p) => { Object.assign(p, late); }); expect(look(with_)).toEqual(is);
    delete (with_.me as { waiting?: unknown }).waiting; expect(look(with_)).toEqual([0.11, 7700, 0.12, { markup: 0.9, price: null }, false, 0.8]);
  });
});

describe('settings changed by a button or a window of their own', () => {
  beforeAll(() => use('new'));
  /** The view with one order waiting, as the new server gives it. */
  const waits = (v: PlayerView, name: string, of: Args, values: Args): PlayerView => ({ ...v, me: { ...v.me, waiting: [{ order: 9, week: v.tick + 1, name, key: 'k', of, values } as unknown as PlayerView['me']['waiting'][number]] } });
  const shown = (page: ReactNode): string => renderToStaticMarkup(page).replaceAll('&#x27;', "'").replace(/<[^>]*>/g, '|');
  it('show what waits: the standing order for bonds, a plot for sale, a machine to trade in, machines wanted', async () => {
    const v = (await game()).view(), terms = { minCouponBp: 500, worstGrade: 3, minFace: 100_00, maxFace: 1000_00, maxTerm: 240, limit: 7_000_00, perIssuer: 100_00 }, fin = (x: PlayerView) => shown(createElement(Funding, { v: x, notes: false }));
    expect(fin(waits(v, 'setBondOrder', {}, { order: terms }))).toMatch(/Automatic buying.*of \$7.*\|ON\|/); expect(standingOrder(waits(v, 'setBondOrder', {}, { order: null }))).toBeNull(); expect(standingOrder(v)).toBe(v.me.funding.bondOrder);
    const r = v.me.land.holdings.find((h) => h.use.kind === 'empty' && h.bought > 0 && h.rented === 0)!, land = (x: PlayerView) => shown(createElement(Land, { v: x, chosen: `empty${r.use.id}`, openSite: () => {}, build: () => {} }));
    const bare: PlayerView = { ...v, me: { ...v.me, land: { ...v.me.land, holdings: v.me.land.holdings.map((h) => { const { ask: _, ...rest } = h; return rest as typeof h; }) } } };
    expect(land(waits(bare, 'askForPlot', { id: r.use.id }, { price: 40_000_00 }))).toContain('asks $40'); expect(land(bare)).not.toContain('asks $');
    const f = v.me.facilities.find((x) => x.recipe === 'M17')!, site = (x: PlayerView) => shown(createElement(Ops, { v: x, site: f.id, chosen: 'machines' }));
    expect(site(waits(v, 'replaceMachines', { id: f.id }, { count: 1 }))).toContain("Trading in 1 at the week's close."); expect(site(waits(v, 'replaceMachines', { id: f.id }, { count: null }))).not.toContain('Trading in');
    expect(machinesWanted(waits(v, 'setMachineWant', { id: f.id }, { want: 77 }), f)).toBe(77); expect(machinesWanted(v, f)).toBe(f.machineWant);
  });
  it('leave out our own offers by what the server says of them', async () => {
    const v = (await game()).view(), offer = { id: 'x:1', city: 0, district: 'industrial', units: 4, ask: 9_999_00, product: null, grade: null, deposit: null, worth: 1, weeksLeft: null } as unknown as PlayerView['land']['offers'][number];
    const land = (mine: boolean) => shown(createElement(Land, { v: { ...v, land: { ...v.land, offers: [offer] }, me: { ...v.me, land: { ...v.me.land, offers: [{ id: 'x:1', mine, idleTax: null }] as never } } }, openSite: () => {}, build: () => {} }));
    expect(land(false)).toContain('by a company, not surveyed'); expect(land(true)).not.toContain('by a company, not surveyed');
  });
  it('know from the catalog what has a quality, and without it that power has none', () => {
    for (const x of SHAPES) { use(x); expect([graded('E3'), graded('M17')]).toEqual([false, true]); }
    const c = sent(catalogOf(E.worldOf(E.newGame(1))) as Catalog); for (const p of c.products) delete (p as { graded?: boolean }).graded; setCatalog(c);
    expect([graded('E3'), graded('M17')]).toEqual([false, true]); use('new');
  });
});

describe('what goes with it', () => {
  it('steps from one round number to the next, inside the limits it knows', () => {
    expect([stepped(0.07, true, 0.01), stepped(0.05, false, 0.05), stepped(95, true, 10, 0, 100), stepped(100, true, 10, 0, 100), stepped(47, false, 5), stepped(0.3, true, 0.05)]).toEqual([0.08, 0, 100, 100, 45, 0.35]);
    expect(same({ on: true, minPrice: 1 }, { on: true, minPrice: 1 })).toBe(true); expect(same(0.1 + 0.2, 0.3)).toBe(true); expect(same(null, undefined)).toBe(false);
  });
  it('words the week', () => { expect([fromWeek(4, 4), fromWeek(5, 4), fromWeek(6, 4)]).toEqual(['from next week', 'from the week after', 'from week 6']); });
  it('finds an order that sets two things at once, and no order for another building', () => {
    const order = (id: number, name: string, args: Args): Order => ({ id, name, args, week: 1, status: 'queued' }) as Order;
    const all = [order(1, 'setBuyLimit', { recipe: 'M17', input: 'M4', maxPrice: 5, minQ: 3 }), order(2, 'setBuyLimit', { recipe: 'C5', input: 'M4', maxPrice: 6 }), order(3, 'setBuyLimit', { recipe: 'M17', input: 'M4', minQ: 9 })];
    expect(waitingFor(all, SETTINGS.maxPrice('M17', 'M4')).map((o) => o.id)).toEqual([1]);
    expect(waitingFor(all, SETTINGS.minQuality('M17', 'M4')).map((o) => o.id)).toEqual([1, 3]);
  });
  it('does not call a replaced order refused', () => { expect(resultText({ status: 'replaced', week: 3, reason: null } as Order)).toBe('A later order took its place'); });
});

describe.each(SHAPES)('the controls, %s shape', (kind) => {
  beforeAll(() => use(kind));
  const draw = (g: Awaited<ReturnType<typeof game>>, x: ReactNode): string => renderToStaticMarkup(createElement(Changing, { value: g.settings }, x)).replaceAll('&#x27;', "'");
  const text = (html: string): string => html.replace(/<[^>]*>/g, '');
  it('draw every screen with settings, with a name on each control', async () => {
    const g = await game(), v = g.view();
    const pages: ReactNode[] = [...(['PRICES', 'STOCK'] as const).map((start) => createElement(Ops, { v, start })), ...v.me.facilities.flatMap((f) => [undefined, 'out', ...(f.machines ? ['machines'] : [])].map((chosen) => createElement(Ops, { v, site: f.id, chosen }))), createElement(Funding, { v, notes: false, chosen: 'auto' })];
    for (const page of pages) { const html = draw(g, page); expect(html).not.toMatch(/NaN|undefined|\[object|label="null/); expect(html).toMatch(/class="step"|class="seg"/); }
    const prices = draw(g, pages[0]);
    for (const part of ['Raise: ', 'Lower: ', 'GOING', 'Marketing for ']) expect(prices).toContain(part);
  });
  it('show the value in force beside the one that waits, and the refusal', async () => {
    const g = await game(), v = g.view(), f = v.me.facilities.find((x) => x.recipe === 'M17')!, staff = SETTINGS.staff(f.id), at = () => text(draw(g, createElement(Ops, { v: g.view(), site: f.id, chosen: 'machines' })));
    g.settings.set(staff, 70); expect(at()).toContain('saving…');
    await g.pass(PAUSE_MS); expect(at()).toMatch(/now [\d.]+ \(\d+%\) · from next weekundo/);
    g.settings.set(SETTINGS.machines(f.id), f.machines!.room! + 1); await g.pass(PAUSE_MS);
    expect(at()).toContain('Would be refused as things stand: No room for more machines.');
  });
  it('keep the controls that hang on a setting while it waits to be switched on', async () => {
    const g = await game(), v = g.view(), farm = idOf(v, 'F1'), plant = idOf(v, 'E3'), at = (site: number) => text(draw(g, createElement(Ops, { v: g.view(), site, chosen: 'out' })));
    for (const [x, off, on, label, id] of [[SETTINGS.soil(farm), 0, 0.5, 'Soil spend cap', farm], [SETTINGS.peaker(plant), { on: false, minPrice: null }, { on: true, minPrice: 5100 }, 'Switch in at', plant]] as [Setting<any>, Value, Value, string, number][]) {
      if (!same(x.view(v) as Value, off)) continue;
      g.settings.set(x, on); await g.pass(PAUSE_MS); expect(at(id), label).toContain(label);
      g.settings.set(x, off); await g.pass(PAUSE_MS); expect(at(id), label).not.toContain(label);
    }
    const auto = () => text(draw(g, createElement(Funding, { v: g.view(), notes: false, chosen: 'auto' })));
    g.settings.set(SETTINGS.autoCredit(), 0); await g.pass(PAUSE_MS); expect(auto()).not.toContain('At most');
    g.settings.set(SETTINGS.autoCredit(), 3000_00); await g.pass(PAUSE_MS); expect(auto()).toContain('At most');
  });
  it('stop at the limits of the catalog', async () => {
    const g = await game(), v = g.view(), most = limitsOf('stockWeeks').most, x = SETTINGS.stockWeeks('M17'), raise = (html: string): string => /<button[^>]*aria-label="Raise: Unsold [^"]*"[^>]*>/.exec(html)![0];
    expect(most === undefined).toBe(kind === 'old');
    const site = idOf(v, 'M17'), page = () => draw(g, createElement(Ops, { v: g.view(), site, chosen: 'out' }));
    g.settings.set(x, most ?? 7); await g.pass(PAUSE_MS);
    expect(raise(page()).includes('disabled')).toBe(kind === 'new');
  });
  it('are off with one line that says why', async () => {
    const g = await game(); g.server.status = 'held'; g.store.poke(); await settle();
    const html = draw(g, createElement(Ops, { v: g.view(), site: idOf(g.view(), 'F1') }));
    expect(html.match(/The game is paused while a problem is fixed/g)).toHaveLength(1);
    for (const [, attributes] of html.matchAll(/<(?:button|input)([^>]*(?:role="radio"|class="step" aria-label="(?:Raise|Lower))[^>]*)>/g)) expect(attributes).toContain('disabled');
  });
});
