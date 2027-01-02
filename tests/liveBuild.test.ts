/** Everything physical in the live app: what the windows for buildings, land, freight and the first days list from the server's answers, and when their buttons are off. */
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { costShareOf } from '../src/data/features.ts';
import { addedShare, setCatalog } from '../src/live/catalog.ts';
import type { Item } from '../src/live/consequences.ts';
import { equipNow, loadJobs, saveJobs } from '../src/live/equip.ts';
import { pct, usd } from '../src/live/format.ts';
import { placeOf } from '../src/live/notice.ts';
import { orderText, remember } from '../src/live/orders.ts';
import * as P from '../src/live/physical.ts';
import { effect, gateOf, payOf, preview } from '../src/live/preview.ts';
import type { Ask, Figures } from '../src/live/preview.ts';
import { Build, byReturn, emptyPlots, usualSite } from '../src/live/screens/Build.tsx';
import { Land } from '../src/live/screens/Land.tsx';
import { Freight } from '../src/live/screens/Mkts.tsx';
import { Ops } from '../src/live/screens/Ops.tsx';
import { FinishWindow, withoutMachines } from '../src/live/screens/Quickstart.tsx';
import { SiteWindow } from '../src/live/screens/siteWindows.tsx';
import type { LiveState } from '../src/live/store.ts';
import type { Catalog, Order, OrderArgs, OrderName, PlayerView } from '../src/live/types.ts';
import { WipeWindow } from '../src/live/Wipe.tsx';
import { Acting, PayChoice } from '../src/live/window.tsx';
import type { Acts } from '../src/live/window.tsx';
import { catalogOf } from '../src/server/catalog.ts';
import { ORDER_TYPES, readArgs } from '../src/server/orders/registry.ts';
import { PREVIEWS, orderEffect, runPreview, wrongArgs } from '../src/server/previews.ts';
import { playerView } from '../src/server/views/index.ts';
import { at, fresh } from './orderCases.ts';

const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const draw = (x: ReactNode): string => renderToStaticMarkup(x);
const view = (s: GameState): PlayerView => plain(playerView(s));
/** What the server answers, as it does in `http/app.ts`. */
function serve<R>(s: GameState, ask: Ask<R>): R {
  const b = ask.body, c = E.cloneWorld(s);
  if ('order' in b) { expect(readArgs(ORDER_TYPES[b.order], plain(b.args))).toEqual(plain(b.args)); return plain(orderEffect(ORDER_TYPES[b.order], c, b.args)) as R; }
  const type = PREVIEWS[b.preview]; expect(wrongArgs(type, c, b.args)).toBeNull();
  return plain(runPreview(type, c, plain(b.args))) as R;
}
/** An answer from a server that lacks some of its fields. */
const without = <T extends object>(x: T, ...fields: string[]): T => Object.fromEntries(Object.entries(x).filter(([k]) => !fields.includes(k))) as T;
const does = <N extends OrderName>(s: GameState, name: N, args: OrderArgs[N]) => serve(s, effect(name, args));
const text = (items: Item[]): string => items.map((x) => ('label' in x ? `${x.label}: ${x.from === undefined ? '' : `${x.from} → `}${x.value}` : 'say' in x ? x.say : 'note' in x ? `${x.note} ${x.text}` : `[${x.head}]`)).join('\n');
const line = (items: Item[], label: string): string => { const x = items.find((i) => 'label' in i && i.label.startsWith(label)); return x && 'label' in x ? x.value : `no line "${label}" in\n${text(items)}`; };
const from = (items: Item[], label: string): string | undefined => { const x = items.find((i) => 'label' in i && i.label.startsWith(label)); return x && 'label' in x ? x.from : undefined; };
/** Plain sentences, whole numbers, and "–" only for what the previews do not give. */
const sound = (items: Item[], gaps: string[] = []): void => {
  expect(text(items)).not.toMatch(/NaN|undefined|null|\[object|Infinity|n\/a|!/);
  expect(items.flatMap((x) => ('label' in x && x.value === '–' ? [x.label] : []))).toEqual(gaps);
};
let rich: GameState, v: PlayerView, first: GameState;
beforeAll(() => {
  setCatalog(plain(catalogOf(E.worldOf(E.newGame(1))) as Catalog));
  rich = fresh({ args: () => [] }); v = view(rich); first = E.newGame(3);
});
const siteOf = (s: GameState, id: ProductId) => view(s).me.facilities.find((f) => f.id === at(s, id).id)!;
const T = Date.now(), HOUR = 3600e3;
const state = (now: PlayerView = v, clock: object = {}): LiveState => ({ phase: 'playing', offset: 0, view: now, orders: [], refused: [], fresh: true, clock: { week: 7, status: 'open', ordersCloseAt: new Date(T + HOUR).toISOString(), resolvesAt: new Date(T + 2 * HOUR).toISOString(), serverTime: '', ...clock } } as unknown as LiveState);
const acts = (s: LiveState): Acts => ({ s, ask: () => new Promise(() => {}), send: () => new Promise(() => {}), tell: () => {}, toFunding: () => {} });
const inside = (x: ReactNode, s: LiveState = state()): string => draw(createElement(Acting, { value: acts(s) }, x));
const button = (html: string, label: RegExp): string => [...html.matchAll(/<button[^>]*>(?:(?!<\/button>)[^])*/g)].map((m) => m[0]).find((b) => label.test(b.replace(/<[^>]*>/g, ''))) ?? `no button ${label}`;
const confirmOf = (html: string): string => [...html.matchAll(/<button[^>]*class="btn (?:go|stop)"[^>]*>[^<]*/g)].at(-1)![0];

describe('a new building', () => {
  const args = { recipe: 'M17' as ProductId, city: 0, district: 'industrial' as const, tenure: 'buy' as const };
  it('lists what it costs, what it earns and what the order does to cash and debt', () => {
    const p = serve(rich, preview('build', args)), m = does(rich, 'build', args), load = v.me.company.load, items = P.buildLines(p, m, { recipe: 'M17', tenure: 'buy', equip: true, credit: 0, load });
    sound(items); expect(line(items, 'Complexity load afterwards')).toMatch(/^[\d.]+ of \d+$/); expect(line(items, 'Admin drag')).toBe(pct(p.complexity!.dragAfter)); expect(from(items, 'Admin drag')).toBe(pct(p.complexity!.dragBefore));
    const old = P.buildLines(without(p, 'complexity', 'weeks'), m, { recipe: 'M17', tenure: 'buy', equip: true, credit: 0, load }); sound(old, ['Complexity load']); expect(from(old, 'Complexity load')).toMatch(/^\d+ of /); expect(line(old, 'Opens')).toBe('4 weeks after work starts');
    expect(line(items, 'Paid now, in all')).toBe(usd(p.payNow)); expect(line(items, 'Opens')).toBe('4 weeks after work starts');
    expect(from(items, 'Company cash')).toBe(usd(m.before.companyCash)); expect(line(items, 'Company cash')).toBe(usd(m.after!.companyCash));
    expect(m.before.companyCash! - m.after!.companyCash!).toBe(p.payNow);
    expect(text(items)).toContain('The machines are ordered right after the building');
    expect(text(P.buildLines(p, m, { recipe: 'M17', tenure: 'buy', equip: false, credit: 0, load }))).toContain('goes up without machines and makes nothing'); expect(text(items)).not.toMatch(/without machines|empty/);
    expect(P.buildStrip(p).map((c) => c[0])).toEqual(['Paid now', 'Takes', 'Profit', 'Return']);
  });
  it('warns of going past the complexity limit, and only then', () => {
    const c = serve(rich, preview('build', args)).complexity!, far = { ...c, before: 20, after: 34.2, limit: 28, over: true, dragBefore: 0.259, dragAfter: 0.549 }, said = P.overLimit(far);
    expect(P.overLimit({ ...c, over: false })).toEqual([]); expect(P.overLimit(null)).toEqual([]); expect(P.overLimit(undefined)).toEqual([]);
    sound(said); expect(said).toEqual([{ note: 'This takes the company past its limit.', bad: true, text: 'Its complexity load would be 34.2, and 28 is the most it can run well. Admin drag goes from 25.9% to 54.9% of all wages, and work takes longer. You can still go ahead.' }]);
    expect(text(P.overLimit({ ...far, before: 30 }))).toContain('is past its limit, and this takes it further');
    const items = P.buildLines({ ...serve(rich, preview('build', args)), complexity: far }, null, { recipe: 'M17', tenure: 'buy', equip: true, credit: 0, load: v.me.company.load });
    expect(text(items)).toContain('Complexity load afterwards: 34.2 of 28\nAdmin drag: 25.9% → 54.9%');
  });
  it('says who does not buy it all: households for what stays in a city, companies for the rest', () => {
    const lines = (recipe: 'F18' | 'C1') => { const p = serve(rich, preview('build', { recipe, city: 0 })); return text(P.buildLines({ ...p, estimate: { ...p.estimate, demandLimited: true } } as typeof p, null, { recipe, tenure: 'buy', equip: true, credit: 0, load: v.me.company.load })); };
    expect(lines('F18')).toContain('Households there would not buy'); expect(lines('F18')).not.toContain('Companies would not buy');
    expect(lines('C1')).toContain('Companies would not buy'); expect(lines('C1')).not.toContain('Households there');
  });
  it('has the line on customers for a café, from the server itself', () => {
    const p = serve(rich, preview('build', { recipe: 'F18', city: 0 })), weeks = (p.estimate as { opening?: { weeks: number } }).opening?.weeks; expect(weeks).toBeGreaterThan(0);
    expect(text(P.buildLines(p, null, { recipe: 'F18', tenure: 'buy', equip: true, credit: 0, load: v.me.company.load }))).toContain(`gains customers over about ${weeks} weeks`);
  });
  it('shows dashes until the server has answered, and never a figure of its own', () => {
    const items = P.buildLines(null, null, { recipe: 'M17', tenure: 'buy', equip: true, credit: 0, load: v.me.company.load });
    for (const label of ['Revenue', 'Paid now, in all', 'Company cash']) expect(line(items, label)).toBe('–');
  });
  it('rents the land without paying for it now', () => {
    const p = serve(rich, preview('build', { ...args, tenure: 'rent' })), items = P.buildLines(p, null, { recipe: 'M17', tenure: 'rent', equip: true, credit: 0, load: v.me.company.load });
    expect(text(items)).toContain('\nLand: rented\n'); expect(p.payNow).toBe(p.shell); expect(line(items, 'Land rent')).toBe(usd(-p.estimate.rent!));
  });
  it('says over how many weeks a new service gains its customers, when the server does', () => {
    const p = serve(rich, preview('build', args)), o = { recipe: 'M17', tenure: 'buy' as const, equip: true, credit: 0, load: v.me.company.load };
    const lines = (opening?: unknown) => { const items = P.buildLines({ ...p, estimate: { ...p.estimate, opening } } as typeof p, null, o); return text(items); };
    expect(lines({ weeks: 6 })).toContain('A new one gains customers over about 6 weeks. The figure above is once it is full.'); expect(lines({ weeks: 1 })).toContain('over about 1 week.');
    for (const none of [undefined, null, {}, { weeks: null }]) expect(lines(none)).not.toContain('gains customers');
  });
  it('says what is made and wanted in words', () => {
    const shop = serve(rich, preview('build', { recipe: 'F18', city: 0 })), maker = serve(rich, preview('build', args)), name = v.cities[0].name;
    for (const s of [P.demandText(shop, name), P.demandText(maker, name), P.makesText('M17'), P.makesText('F18')]) { expect(s).not.toMatch(/NaN|undefined|null|–|!/); expect(s.length).toBeGreaterThan(40); }
    // A city other than the chosen one can be the one that is not exact: the table shows it, so the text says why.
    const other = { ...maker, cities: maker.cities.map((c, n) => ({ ...c, rough: n === 1 })) }; expect(P.demandText(other, name)).toContain(P.ROUGH_MADE); expect(P.demandText({ ...maker, market: { ...maker.market, rough: false }, cities: maker.cities.map((c) => ({ ...c, rough: false })) }, name)).not.toContain('~');
    expect(shop.market.local ? P.demandText(shop, name) : `sells only to households in ${name}`).toContain(`households in ${name}`);
    expect([P.supplyAbout(null, true), P.supplyAbout(null, false)]).toEqual(['not known', '–']); expect([P.supplyText(0.3), P.supplyText(-0.4), P.supplyText(0), P.supplyText(null)]).toEqual(['30% short', '40% over', 'in balance', '–']);
  });
  it('goes on a plot surveyed for it, never by itself on one surveyed for something else', () => {
    const empty = emptyPlots(v); expect(empty.length).toBeGreaterThan(0);
    const plot = { ...empty[0], city: 1, district: 'rural', find: { product: 'M1', name: 'Iron', grade: 1 } } as unknown as (typeof empty)[number], with1: PlayerView = { ...v, me: { ...v.me, land: { ...v.me.land, holdings: [plot] } } };
    expect(usualSite(with1, 'M1', 1).plot).toBe(plot.use.id); expect(usualSite(with1, 'M17', 1).plot).toBeNull(); expect(usualSite(with1, 'M1', 0).plot).toBeNull();
  });
  it('waits for the answer before it can be ordered, and not at all while the company is frozen', () => {
    const html = inside(createElement(Build, { v, chosen: 'M17', done: () => {} })); expect(confirmOf(html)).toContain('disabled'); expect(html).toContain('ORDER THEM');
    const ice = { ...v, me: { ...v.me, company: { ...v.me.company, frozen: true } } } as unknown as PlayerView;
    for (const x of [createElement(Build, { v: ice, chosen: 'M17', done: () => {} }), createElement(SiteWindow, { v: ice, f: ice.me.facilities[0], act: { do: 'expand' }, onClose: () => {} })]) { const cold = inside(x, state(ice)); expect(cold).toContain('Your company is frozen.'); expect(confirmOf(cold)).toContain('disabled'); }
  });
  it('orders its machines once the server shows the building, one wish for one building', () => {
    const had = v.me.facilities.map((f) => f.id), job = (order: number, city = 0) => ({ order, recipe: 'M17', city, want: 4, had }), old = v.me.facilities.find((f) => f.recipe === 'M17')!;
    const order = (id: number, status = 'queued', name = 'build', args: object = {}) => ({ id, status, name, args, week: 7 }) as unknown as Order, builds = [1, 2, 3].map((id) => order(id));
    expect(equipNow([job(1)], v, builds)).toEqual({ ready: [], left: [job(1)] });
    const more = (want = 0) => ({ ...v, me: { ...v.me, facilities: [...v.me.facilities, { ...old, id: 901, machineWant: want, city: 0 }, { ...old, id: 902, machineWant: 0, city: 0 }] } }) as PlayerView;
    expect(equipNow([job(1), job(2), job(3)], more(), builds)).toEqual({ ready: [{ order: 1, id: 901, want: 4 }, { order: 2, id: 902, want: 4 }], left: [job(1), job(2), job(3)] });
    expect(equipNow([job(1, 1)], more(), builds).ready).toEqual([]);
    // Sent on this page already, it is kept until the server shows it: in the setting itself (old shape) or as an order that waits (new shape).
    expect(equipNow([job(1)], more(), builds, new Set([1]))).toEqual({ ready: [], left: [job(1)] });
    expect(equipNow([job(1)], more(4), builds)).toEqual({ ready: [], left: [] });
    expect(equipNow([job(1)], more(), [...builds, order(9, 'queued', 'setMachineWant', { id: 901, want: 4 })])).toEqual({ ready: [], left: [] });
    // With the order that builds goes the wish.
    for (const gone of [[], [order(1, 'cancelled')], [order(1, 'rejected')]]) expect(equipNow([job(1)], more(), gone)).toEqual({ ready: [], left: [] });
  });
  it('keeps the wishes in the tab, by company and order', () => {
    const kept = new Map<string, string>(), tab = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, x: string) => void kept.set(k, x) }, job = { order: 12, recipe: 'M17', city: 0, want: 4, had: [1] };
    saveJobs('c1', [job], tab); saveJobs('c2', [{ ...job, order: 13 }], tab);
    expect(Object.keys(JSON.parse([...kept.values()][0]).c1)).toEqual(['12']);
    expect(loadJobs('c1', tab)).toEqual([job]); saveJobs('c1', [], tab); expect(loadJobs('c1', tab)).toEqual([]); expect(loadJobs('c2', tab)).toHaveLength(1);
  });
});

describe('paying', () => {
  it('never takes credit until the player agrees to the exact sum that is missing', () => {
    const poor = E.cloneWorld(rich), cost = serve(rich, preview('build', { recipe: 'M17', city: 0 })).payNow!, move = poor.ledger.cash - Math.round(cost / 2);
    E.post(poor.ledger, { cash: -move, revenue: move }, poor.cf, 'operating');
    const p = serve(poor, preview('build', { recipe: 'M17', city: 0 })); expect(p.cashShort).toBeGreaterThan(0); expect(p.refusal).not.toBeNull();
    const none = payOf(p, null); expect(none).toMatchObject({ short: p.cashShort, credit: 0, ready: false });
    const yes = payOf(p, p.cashShort!); expect(yes).toMatchObject({ credit: p.cashShort, ready: true });
    expect(payOf({ ...p, cashShort: p.cashShort! + 1 }, p.cashShort!).ready).toBe(false); // a dearer choice asks again
    const m = does(poor, 'build', { recipe: 'M17', city: 0, credit: yes.credit }), items = P.buildLines(p, m, { recipe: 'M17', tenure: 'buy', equip: true, credit: yes.credit, load: v.me.company.load });
    expect(line(items, 'of that, from the credit line')).toBe(usd(p.cashShort)); expect(m.after!.debt! - m.before.debt!).toBe(p.cashShort);
  });
  it('can buy a part of what Source Now finds with the cash there is', () => {
    const pay = payOf({ cashShort: 500_00, creditAvailable: 0, canIssueBond: false }, null), html = inside(createElement(PayChoice, { pay, agree: () => {}, rate: 0.06, part: { on: true, set: () => {}, note: '$100 now' } }));
    expect(html).toContain('Buy only what cash covers'); expect(html).toContain('only a part can be bought');
  });
});

describe('what is done to a building', () => {
  it('a level more: the price the server gives is the cash that goes', () => {
    const f = siteOf(rich, 'M17'), m = does(rich, 'upgrade', { id: f.id }), p = serve(rich, preview('expand', { id: f.id })) as Figures<'expand'>, items = P.expandLines(p, m, f, 0, v.me.company.load); expect(m.refusal).toBeNull();
    sound(items); expect(line(items, 'Weeks it takes')).toMatch(/^\d+ weeks$/); expect(line(items, 'Complexity load afterwards')).toMatch(/ of /); expect(line(items, 'Price')).toBe(usd(f.costs.upgrade));
    sound(P.expandLines(null, m, f, 0, v.me.company.load), ['Weeks it takes', 'Complexity load']); expect(text(P.expandLines({ ...p, complexity: { ...p.complexity!, over: true } }, m, f, 0, v.me.company.load))).toMatch(/^(This takes the company|The company is) past its limit/); expect([from(items, 'Level'), line(items, 'Level')]).toEqual([String(f.level), String(f.level + 1)]); expect(m.before.companyCash! - m.after!.companyCash!).toBe(f.costs.upgrade);
  });
  it('automation: the next step, its price and what it saves', () => {
    const f = siteOf(rich, 'M17'), m = does(rich, 'automate', { id: f.id }), p = serve(rich, preview('automate', { id: f.id })) as Figures<'automate'>, items = P.automateLines(p, m, f, 0, v.me.company.load); expect(m.refusal).toBeNull();
    sound(items); sound(P.automateLines(null, m, f, 0, v.me.company.load), ['Weeks it takes']); expect(line(items, 'Automation')).toMatch(/^1 of \d+$/); expect(line(items, 'Work hours a unit takes')).toMatch(/^−\d/); expect(m.before.companyCash! - m.after!.companyCash!).toBe(f.costs.automate);
  });
  it('upgrades: one more, one in the place of another, one taken out', () => {
    const f = siteOf(rich, 'F18'), id = Object.keys(f.costs.features)[0] as OrderArgs['addFeature']['feature'], m = does(rich, 'addFeature', { id: f.id, feature: id }), items = P.upgradeLines(m, f, id, null, 0);
    sound(items); expect(line(items, 'Price')).toBe(usd(f.costs.features[id] ?? null)); expect(line(items, 'Upgrade slots used')).toBe(`${f.upgrades.length + 1} of ${f.upgradeSlots}`); expect(text(items)).toContain('stays open');
    const swap = P.upgradeLines(m, f, id, 'computerization', 0); expect(text(swap)).toMatch(/goes\. It stops working at once/); expect(line(swap, 'Upgrade slots used')).toBe(`${f.upgrades.length} of ${f.upgradeSlots}`);
    // Taking one out pays nothing: cash and debt stay, and both are said. Before the answer they are gaps.
    const g = siteOf(rich, 'M17'), args = { id: g.id, feature: 'shipHome' as const }; expect(g.upgrades.some((x) => x.id === 'shipHome')).toBe(true);
    const gone = does(rich, 'removeFeature', args), lines = P.removeLines(gone, 'shipHome'); expect(gone.refusal).toBeNull(); sound(lines);
    expect(line(lines, 'You get for it')).toBe('$0'); expect([gone.after!.companyCash, gone.after!.debt]).toEqual([gone.before.companyCash, gone.before.debt]);
    expect([from(lines, 'Company cash'), line(lines, 'Company cash')]).toEqual([usd(gone.before.companyCash), usd(gone.after!.companyCash)]); expect([from(lines, 'All debt'), line(lines, 'All debt')]).toEqual([usd(gone.before.debt), usd(gone.after!.debt)]);
    expect([from(lines, 'Credit line left'), line(lines, 'Credit line left')]).toEqual([usd(gone.before.creditLeft), usd(gone.after!.creditLeft)]);
    sound(P.removeLines(null, 'shipHome'), ['Company cash', 'All debt', 'Credit line left to draw']);
  });
  it('selling it, or its weakest machine', () => {
    const f = siteOf(rich, 'F18'), m = does(rich, 'divest', { id: f.id }), items = P.divestLines(m, f, null); expect(m.refusal).toBeNull();
    sound(items); expect(line(items, 'It pays')).toBe(usd(f.costs.sale)); expect(m.after!.companyCash! - m.before.companyCash!).toBe(f.costs.sale);
    expect(line(P.divestLines(null, { ...f, count: 10 }, 5), 'Sold')).toBe('5 of 10 buildings');
    const g = siteOf(rich, 'M17'), sale = does(rich, 'sellMachine', { id: g.id }); expect(sale.refusal).toBeNull(); expect(sale.after!.companyCash! - sale.before.companyCash!).toBe(g.machines!.resale);
  });
  it('what an upgrade adds to an expansion, as it is for the building in view', () => {
    for (const f of v.me.facilities) for (const id of ['dedicatedLine', 'computerization'] as const) expect(addedShare(id, f.recipe)).toBe(costShareOf(id, f.recipe));
    const shop = siteOf(rich, 'F18'); expect(line(P.upgradeLines(null, shop, 'dedicatedLine', null, 0), 'Added to the price')).toBe('18%');
    if ('dedicatedLine' in shop.costs.features) expect(inside(createElement(Ops, { v, site: shop.id }))).toContain('adds 18% to each expansion');
  });
  it('selling machines out of it, and those on the market', () => {
    const s = E.cloneWorld(rich), f = s.facilities.find((x) => x.recipe === 'M17')!;
    f.machines = [{ n: 2.4, q: 50 }, { n: 1, q: 33.3 }]; E.poolMachines(f);
    for (const n of [1, 2, 3, 4]) { const e = E.machineSale(s, f, n), c = P.sellOffer(siteOf(s, 'M17').machines!.groups, n); expect([c.ask, c.tradeIn]).toEqual([e.market, e.dealer]); expect([c.n, c.quality]).toEqual([expect.closeTo(e.n, 2), expect.closeTo(e.quality, 0)]); }
    expect(P.sellOffer([], 1)).toMatchObject({ n: 0, ask: null }); expect(P.sellOffer([{ n: 1, q: 50, ratedHours: 1, tradeIn: 5 } as never], 1)).toMatchObject({ ask: null, tradeIn: 5 }); // an older server
    expect(E.listMachines(s, f.id, 2)).toBeNull(); s.tick += 13; E.usedNotes(s);
    const view = plain(playerView(s)), all = view.me.usedMachines, x = all[0], note = view.me.notices.find((e) => e.listing === x.id)!;
    expect(placeOf(view, note)).toEqual({ ops: 'STOCK', chosen: `used:${x.id}` });
    const sale = does(s, 'sellListedNow', { listing: x.id }); expect(sale.after!.companyCash! - sale.before.companyCash!).toBe(x.tradeIn); sound(P.sellListedLines(sale, x));
    const back = does(s, 'unlistMachines', { listing: x.id, id: x.into[0].id }); expect(back.refusal).toBeNull(); expect(back.before.companyCash! - back.after!.companyCash!).toBe(x.into[0].freight); sound(P.takeBackLines(back, x.into[0], 0));
    for (const take of [true, false]) { const html = inside(createElement(SiteWindow, { v: view, f: siteOf(s, 'M17'), act: { do: 'listed', listing: x.id, take }, onClose: () => {} })); expect(html).not.toMatch(/NaN|undefined|\[object|—/); expect(confirmOf(html)).toContain('disabled'); }
    const sell = inside(createElement(SiteWindow, { v: view, f: siteOf(s, 'M17'), act: { do: 'sellMachine' }, onClose: () => {} }));
    for (const t of ['LIST ON THE MARKET', 'sells when a buyer takes it', 'SELL NOW', '30% less, paid at once']) expect(sell).toContain(t);
    const stock = inside(createElement(Ops, { v: view, start: 'STOCK' })), none = inside(createElement(Ops, { v, start: 'STOCK' }));
    expect(stock).toContain('Listed machines'); expect(stock).toContain('listed 13 wk'); expect(none).not.toContain('Listed machines');
  });
  it('a new deposit replaces the old one, better or worse', () => {
    const f = siteOf(rich, 'M1'), m = does(rich, 'prospect', { id: f.id }), items = P.searchLines(m, f, 0, v.market.finds.M1); expect(m.refusal).toBeNull();
    sound(items); expect(line(items, 'The search costs')).toBe(usd(f.costs.search)); expect(text(items)).toContain('better or worse');
  });
  it('a window for each, off until the server has answered', () => {
    for (const act of [{ do: 'expand' }, { do: 'automate' }, { do: 'search' }, { do: 'divest' }, { do: 'add', upgrade: 'computerization' }, { do: 'remove', upgrade: 'shipHome' }] as const) {
      const html = inside(createElement(SiteWindow, { v, f: siteOf(rich, act.do === 'search' ? 'M1' : 'M17'), act, onClose: () => {} }));
      expect(html, act.do).not.toMatch(/NaN|undefined|\[object/); expect(confirmOf(html), act.do).toContain('disabled'); expect(html).toContain('CANCEL');
    }
  });
});

describe('land', () => {
  const clean = (): GameState => { const s = E.cloneWorld(rich); E.reviewSurvey(s); return s; };
  it('a survey: each plot more is dearer, the whole round is one price', () => {
    const s = clean(), ask = (plots: number) => serve(s, preview('survey', { city: 0, product: 'M1', plots })), [one, two, three] = [1, 2, 3].map(ask);
    expect(two.cost! - one.cost!).toBeGreaterThan(one.cost!); expect(three.cost! - two.cost!).toBeGreaterThan(two.cost! - one.cost!);
    expect(P.morePlots(1, 5, one.next, null, true)).toBe(`each extra one is dearer · one more costs ${usd(two.cost! - one.cost!)}`); expect(P.morePlots(1, 5, undefined, two.cost, true)).toBe(`each extra one is dearer · 2 plots cost ${usd(two.cost)} in all`);
    expect(P.morePlots(1, 5, one.next, null, false)).toContain('–'); expect([P.morePlots(3, 5, null, null, true), P.morePlots(3, 3, undefined, null, true)]).toEqual(['3 plots at most', '3 plots at most']);
    const items = P.surveyLines(three, 'M1', 3, v.cities[0].climate ?? null, 0, v.market.finds.M1); sound(items);
    expect(line(items, 'The round of 3 plots costs, in all')).toBe(usd(three.cost)); expect(line(items, 'Company cash afterwards')).toBe(usd(three.companyCashAfter)); expect(line(items, 'Finds across the realm now')).toContain('of a usual deposit');
    expect(P.surveyStrip(three, 3)[0]).toEqual(['Costs', expect.any(String), '3 plots']);
    const farm = P.surveyLines(serve(s, preview('survey', { city: 0, product: 'F1' })), 'F1', 1, v.cities[0].climate ?? null, 0); sound(farm); expect(line(farm, 'Harvest in this climate')).toMatch(/%$/);
  });
  it('holds to the limit the server gives, and orders nothing while finds wait for their review', () => {
    const limit = view(clean()).me.land.survey.limit!, over = serve(clean(), preview('survey', { city: 0, product: 'M1', plots: limit + 1 })); expect(limit).toBeGreaterThan(1); expect(over.refusal).not.toBeNull();
    expect(v.me.land.found.length).toBeGreaterThan(0); expect(v.me.land.survey.blocked).not.toBeNull();
    const screen = inside(createElement(Land, { v, openSite: () => {}, build: () => {} })); expect(screen).toContain('REVIEW 1 FIND'); expect(screen).not.toContain('ORDER A SURVEY');
    const free = view(clean()), html = inside(createElement(Land, { v: free, openSite: () => {}, build: () => {} }), state(free)); expect(button(html, /ORDER A SURVEY/)).not.toContain('disabled');
    const busy = E.cloneWorld(clean()); expect(E.surveyLand(busy, 0, 'F1')).toBeNull(); const b = view(busy); expect(button(inside(createElement(Land, { v: b, openSite: () => {}, build: () => {} }), state(b)), /ORDER A SURVEY/)).toContain('disabled');
  });
  it('a review: buy or rent any, pass on the rest', () => {
    const id = v.me.land.found[0].id, take = serve(rich, preview('review', { takes: [{ id, tenure: 'buy' }] })), pass = serve(rich, preview('review', { takes: [] }));
    sound(P.reviewLines(take, 1, 0)); sound(P.reviewLines(pass, 0, 0)); expect(line(P.reviewLines(take, 1, 0), 'Land to buy')).toBe(usd(v.me.land.found[0].claimCost)); expect(line(P.reviewLines(pass, 0, 0), 'Land to buy')).toBe('$0');
    expect([P.reviewLabel(0, 3), P.reviewLabel(1, 1), P.reviewLabel(3, 3), P.reviewLabel(2, 3)]).toEqual(['PASS ON ALL', 'TAKE IT', 'TAKE ALL 3', 'TAKE 2, PASS ON 1']);
  });
  it('the public list: a find another company passed on, settled when the week starts', () => {
    const s = clean(), now = view(s), x = now.land.finds[0], f = { ...x, ...now.me.land.listed.find((y) => y.id === x.id)! };
    for (const tenure of ['buy', 'rent'] as const) { const m = does(s, 'takeListed', { id: f.id, tenure }); expect(m.refusal).toBeNull(); const items = P.listedLines(m, f, tenure, 0); sound(items); expect(text(items)).toContain('settled when the week starts'); expect(m.before.companyCash! - m.after!.companyCash!).toBe(tenure === 'buy' ? f.claimCost : 0); }
    const gone = does(s, 'takeListed', { id: 999_999, tenure: 'buy' }); expect(gone.refusal).not.toBeNull(); expect(gone.after).toBeNull();
  });
  it('asking a price for a plot, and giving one up', () => {
    const h = emptyPlots(v)[0], p = serve(rich, preview('askForPlot', { id: h.use.id, price: 50_000_00 })), items = P.askLines(p, h.weeksLeft); expect(p.refusal).toBeNull(); sound(items); expect(line(items, 'Gain before tax')).toBe(usd(p.gain, true));
    const up = P.giveUpLines(does(rich, 'sellPlot', { id: h.use.id }), h); sound(up); expect(line(up, 'Worth today')).toBe(usd(h.worth));
  });
  it('new land in a district', () => {
    const args = { city: 0, district: 'downtown' as const, units: 5, tenure: 'buy' as const }, p = serve(rich, preview('land', args)), m = does(rich, 'buyPlot', args), items = P.landLines(p, m, 'buy', 0); sound(items);
    expect(line(items, 'You pay')).toBe(usd(p.cost)); expect(m.before.companyCash! - m.after!.companyCash!).toBe(p.cost);
  });
  it('has a button for what an empty plot can do: a price only on bought land', () => {
    const h = emptyPlots(v)[0], panel = (o: object): string => { const plot = { ...h, ...o }, now = { ...v, me: { ...v.me, land: { ...v.me.land, holdings: [plot] } } } as PlayerView; return inside(createElement(Land, { v: now, chosen: `empty${h.use.id}`, openSite: () => {}, build: () => {} })); };
    const mine = panel({ bought: 5, rented: 0 }); for (const label of ['SELL TO CITY', 'SET A PRICE', 'BUILD ON IT']) expect(mine).toContain(label);
    expect(panel({ bought: 5, rented: 0, ask: 100 })).toContain('TAKE OFF LIST');
    const leased = panel({ bought: 0, rented: 5 }); expect(leased).toContain('END LEASE'); expect(leased).not.toContain('SET A PRICE');
  });
});

describe('freight', () => {
  it('a lane: what it costs and carries, and the fees it cannot tell', () => {
    const p = serve(rich, preview('lane', { mode: 'air', a: 0, b: 2 })), m = does(rich, 'openLane', { mode: 'air', a: 0, b: 2 }), items = P.laneLines(p, m, 'air', 0, 0); expect(p.refusal).toBeNull(); sound(items); expect(line(items, "Fees this lane's traffic would pay a week")).toBe(usd(p.traffic));
    expect(line(items, 'You pay')).toBe(usd(p.cost)); expect(m.before.companyCash! - m.after!.companyCash!).toBe(p.cost); expect(line(items, 'Price against a truck')).toBe(pct(p.priceRatio, 0)); expect(from(P.laneLines(p, m, 'air', 2, 0), 'Size of the lane')).toBe('level 2');
  });
  it('a port or airfield, and closing what we have', () => {
    const args = { kind: 'airport' as const, city: 1, levels: 2, tenure: 'buy' as const }, p = serve(rich, preview('terminal', args)), m = does(rich, 'openTerminal', args), items = P.terminalLines(p, m, { level: 0, levels: 2, tenure: 'buy', district: 'Outskirts', credit: 0 }); expect(p.refusal).toBeNull();
    expect(line(items, 'Opens after')).toBe(`${p.weeks} weeks`); expect(line(P.terminalLines(p, m, { level: 1, levels: 2, tenure: 'buy', district: '', credit: 0 }), 'Opens after')).toBe(`${p.weeks} weeks`); expect(line(P.terminalLines(without(p, 'weeks'), m, { level: 1, levels: 2, tenure: 'buy', district: '', credit: 0 }), 'Opens after')).toBe(`${p.weeks} weeks`);
    expect([line(items, 'Expected use of the new levels'), line(items, 'Fees, a week'), line(items, 'Wages, a crew of'), line(items, 'Other costs'), line(items, 'Profit after tax, a week'), line(items, 'Return a year')]).toEqual([pct(p.use), usd(p.fee), usd(-p.wages!), usd(-p.otherCosts!), usd(p.profit), pct(p.roic)]); expect(p.use).not.toBeNull(); expect(p.profit).not.toBeNull();
    const profit = (x: number | null) => P.terminalLines({ ...p, profit: x }, m, { level: 0, levels: 2, tenure: 'buy', district: '', credit: 0 }).find((i) => 'label' in i && i.label.startsWith('Profit after tax')) as { value: string; tone?: string };
    expect([profit(1_200_00), profit(-1_200_00), profit(null)].map((x) => [x.value, x.tone])).toEqual([['$1,200', 'good'], [usd(-1_200_00), 'bad'], ['–', undefined]]);
    sound(items); expect(m.before.companyCash! - m.after!.companyCash!).toBe(p.cost);
    const t = v.me.freight.terminals[0], shut = does(rich, 'closeTerminal', { id: t.id }); expect(shut.after!.companyCash! - shut.before.companyCash!).toBe(t.saleValue); sound(P.closeLines(shut, 'terminal', t.saleValue));
    sound(P.closeLines(does(rich, 'closeLane', { id: v.me.freight.lanes[0].id }), 'lane', null));
  });
  it('opens a lane only from a city with a working depot', () => {
    const key = `${v.freight.routes[0].a}:${v.freight.routes[0].b}`, screen = (now: PlayerView) => inside(createElement(Freight, { v: now, open: () => {}, first: key })), none = { ...v, me: { ...v.me, facilities: v.me.facilities.filter((f) => f.recipe !== 'M28'), freight: { ...v.me.freight, lanes: [] } } } as PlayerView;
    expect(button(screen(none), /OPEN AIR LANE/)).toContain('disabled'); expect(screen(none)).toContain('It takes a working');
    expect(button(screen(v), /ADD A LEVEL|OPEN AIR LANE/)).not.toContain('disabled');
  });
});

describe('the first days', () => {
  const building = (left: number | null): GameState => { const s = E.cloneWorld(rich); at(s, 'F18').buildTicksLeft = 3; if (left !== null) s.founder!.welcomeUntil = s.tick + left; return s; };
  it('finishes what is under way, for nothing, as long as the boost lasts', () => {
    const s = building(5), now = view(s), f = now.me.facilities.find((x) => x.buildTicksLeft === 3)!, goal = { kind: 'building' as const, id: f.id, feature: null, name: 'Store' }, items = P.finishLines(serve(s, preview('finishNow', {})), goal); sound(items);
    expect(line(items, 'It costs')).toBe('$0'); expect(line(items, 'It would take')).toBe('3 more weeks'); expect(line(items, 'Welcome boost left')).toBe('5 weeks'); expect(P.boostText(now.me.quickStart)!.head).toBe('Welcome boost · 5 weeks left');
    const html = inside(createElement(Ops, { v: now, start: 'SITES' }), state(now)); expect(button(html, /FINISH NOW/)).not.toContain('disabled');
  });
  it('has no button once the boost is over, or while the work is only ordered', () => {
    const over = view(building(0)); expect(P.boostOn(over.me.quickStart)).toBe(false); expect(P.boostText(over.me.quickStart)).toMatchObject({ head: null }); expect(inside(createElement(Ops, { v: over, start: 'SITES' }), state(over))).not.toContain('FINISH NOW');
    const now = view(building(5)), id = now.me.facilities.find((x) => x.buildTicksLeft === 3)!.id, ordered = { ...now, me: { ...now.me, quickStart: { ...now.me.quickStart, finishNow: { ...now.me.quickStart.finishNow, items: [] } } } } as PlayerView;
    const html = inside(createElement(Ops, { v: ordered, start: 'SITES' }), state(ordered)); expect(id).toBeGreaterThan(0); expect(html).toContain('Work starts next week. Then you can finish it at once.'); expect(html).not.toContain('>FINISH NOW');
  });
  it('happens at once, so not while the week is resolved', () => {
    const now = view(building(5)), f = now.me.facilities.find((x) => x.buildTicksLeft === 3)!, closed = state(now, { status: 'closed', ordersCloseAt: new Date(T - HOUR).toISOString() }); expect(gateOf(closed, T, true).block).not.toBeNull();
    expect(confirmOf(inside(createElement(FinishWindow, { goal: { kind: 'building', id: f.id, feature: null, name: 'Store' }, onClose: () => {} }), closed))).toContain('disabled');
  });
  /** A new company in its first days with a round of surveys under way. */
  const searching = (plots: number): GameState => { const s = E.cloneWorld(first); expect(E.surveyLand(s, 0, 'F1', plots)).toBeNull(); return s; };
  const landOf = (now: PlayerView): string => inside(createElement(Land, { v: now, openSite: () => {}, build: () => {} }), state(now));
  const goalOf = (now: PlayerView) => { const x = now.me.land.searching[0]; return { kind: 'survey' as const, id: x.id, feature: null, name: `${x.name}, ${x.cityName}` }; };
  it('finishes a survey of the first round: a button on its row, and the order the server takes', () => {
    const s = searching(1), now = view(s), goal = goalOf(now), html = landOf(now); expect(button(html, /FINISH NOW/)).toContain(`aria-label="Finish now: ${goal.name.replace('&', '&amp;')}"`); expect(html).toContain('Back in 4 wk'); expect(html).toContain('0 of 4 steps done');
    const items = P.finishLines(serve(s, preview('finishNow', {})), goal); sound(items); expect(line(items, 'It costs')).toBe('$0'); expect(line(items, 'It would take')).toBe('4 more weeks'); expect(line(items, 'Finds are ready to review')).toBe('at once');
    expect(text(items)).not.toMatch(/Works from|building|construction/);
    const args = { kind: goal.kind, id: goal.id }; expect(readArgs(ORDER_TYPES.finishNow, args)).toEqual(args); expect(E.finishNow(s, args)).toBeNull();
    const done = view(s); expect(done.me.land.found.map((x) => x.id)).toEqual([goal.id]); expect(landOf(done)).toContain('REVIEW 1 FIND'); expect(landOf(done)).not.toContain('FINISH NOW');
  });
  it('says that a round is reviewed once all of its surveys are back', () => {
    const s = searching(2), now = view(s), goal = goalOf(now), lines = () => P.finishLines(serve(s, preview('finishNow', {})), goal); expect(landOf(now).match(/>FINISH NOW</g)).toHaveLength(2);
    sound(lines()); expect(line(lines(), 'Finds are ready to review')).toBe('once the other survey is back too'); expect(E.finishNow(s, { kind: 'survey', id: goal.id })).toBeNull();
    const rest = view(s); expect(rest.me.land.found).toEqual([]); expect(landOf(rest).match(/>FINISH NOW</g)).toHaveLength(1); expect(line(P.finishLines(serve(s, preview('finishNow', {})), goalOf(rest)), 'Finds are ready to review')).toBe('at once');
  });
  it('has no button and no timer on a later round of surveys, or after the boost', () => {
    const s = searching(1); E.finishNow(s, { kind: 'survey', id: 1 }); E.reviewSurvey(s); expect(E.surveyLand(s, 0, 'F1')).toBeNull();
    const over = searching(1); over.founder!.welcomeUntil = over.tick;
    for (const x of [s, over]) { const now = view(x), html = landOf(now); expect(now.me.land.searching).toHaveLength(1); expect(html).not.toContain('FINISH NOW'); expect(html).not.toContain('class="timer"'); }
  });
  it('sources now: what is short, what it costs and what is left of the boost', () => {
    const s = E.cloneWorld(rich); s.founder!.welcomeUntil = s.tick + 5; at(s, 'M17').machineWant = 6;
    const p = serve(s, preview('sourceNow', {})), items = P.sourceLines(p, 5, false); sound(items); expect(p.lines.length).toBeGreaterThan(0);
    expect(line(items, 'Extra for speed')).toBe('$0 during the welcome boost'); expect(p.premium).toBe(0); expect(line(items, 'In all')).toBe(usd(p.total)); expect(line(items, 'Welcome boost left')).toBe('5 weeks'); expect(P.sourceLabel(p)).toBe(`BUY NOW · ${usd(p.total)}`);
    s.founder!.welcomeUntil = s.tick; const later = P.sourceLines(serve(s, preview('sourceNow', {})), 0, false); expect(line(later, 'Extra for speed')).not.toContain('boost'); expect(text(later)).toContain('uses up Source Now');
    for (const t of [P.foundText(p), P.lackText(p)]) expect(t).not.toMatch(/NaN|undefined|!/);
  });
  it('says "up to" before every figure of Source Now that is a limit', () => {
    const s = E.cloneWorld(rich), real = serve(s, preview('sourceNow', {})), batch = { facility: 1, recipe: 'M17', units: 4_000, already: 0, quality: 50, cost: 100_00, unitCost: 25_00, upTo: false } as (typeof real.batches)[number];
    const p = { ...real, upTo: true, goods: 90_00, freight: 10_00, premium: 5_00, total: 105_00, fullCost: 200_00, creditUsed: 20_00, debtAfter: (real.debt ?? 0) + 20_00, batches: [batch, { ...batch, quality: null, cost: null, unitCost: null, upTo: true }] }, items = P.sourceLines(p, 0, true); sound(items);
    for (const [label, value] of [['Goods', '$90'], ['Freight', '$10'], ['Extra for speed', '$5'], ['In all', '$105'], ['the whole order would cost', '$200'], ['of that, from the credit line', '$20']]) expect(line(items, label), label).toBe(`up to ${value}`);
    expect(line(items, 'Company cash')).toContain('at least '); expect(line(items, 'All debt')).toContain('up to ');
    expect(P.sourceLabel(p)).toBe('BUY NOW · UP TO $105'); expect(P.foundText(p)).toContain('"up to" marks the most it can come to');
    const [exact, limit] = P.startItems(p).map((x) => text([x])); expect(exact).not.toContain('up to'); expect(limit).toContain('up to 4'); expect(limit).not.toMatch(/Q|a unit|n\/a/);
    expect(text(P.sourceLines({ ...p, upTo: false }, 0, true))).not.toMatch(/up to|at least/);
    const pay = payOf({ cashShort: 500_00, creditAvailable: 900_00, canIssueBond: false }, null), choice = (limit: boolean): string => inside(createElement(PayChoice, { pay, agree: () => {}, rate: 0.06, limit }));
    expect(choice(true)).toContain('Short up to $500 of cash.'); expect(choice(true)).toContain('Use up to $500 from the credit line'); expect(choice(true)).toContain('at least $400 left'); expect(choice(false)).not.toContain('up to');
  });
  it('points out a building that makes nothing for want of machines', () => {
    const s = E.cloneWorld(rich), f = at(s, 'M17'); f.machines = []; f.machineWant = 0; const now = view(s); expect(withoutMachines(now).map((x) => x.id)).toContain(f.id);
    expect(inside(createElement(Ops, { v: now, start: 'SITES' }), state(now))).toContain('has no machines on order, so it makes nothing.');
  });
  it('keeps Source Now shut for a frozen company, with the reason in the live app\'s words', () => {
    const bar = (rejoining: object | null): string => { const now = structuredClone(v); Object.assign(now.me.company, { frozen: true, frozenSinceWeek: 3, rejoining }); return inside(createElement(Ops, { v: now, start: 'SITES' }), state(now)); };
    for (const [back, why] of [[null, 'Your company is frozen. Rejoin the world to place orders.'], [{ resumesAt: null }, 'Trading, Finish now and Source now start again when your company resumes.']] as const) {
      const html = bar(back); expect(button(html, /SOURCE NOW/)).toContain('disabled'); expect(html).toContain(`<small class="sub">${why}</small>`); expect(html).toContain('Nothing is bought while the company is frozen.'); expect(html).not.toContain('next use in');
    }
  });
  it('starts a new founder on an empty list with a way to build', () => {
    const now = view(first), html = inside(createElement(Ops, { v: now, start: 'SITES' }), state(now)); expect(now.me.facilities).toEqual([]); expect(html).toContain('Build the first one'); expect(button(html, /\+ BUILD/)).not.toContain('disabled'); expect(html).not.toContain('SOURCE NOW');
  });
});

describe('the build list', () => {
  it('has the best return first and what has no estimate last', () => { expect([{ roic: null }, { roic: -0.2 }, { roic: 0.4 }, { roic: null }, { roic: 0 }].sort(byReturn).map((x) => x.roic)).toEqual([0.4, 0, -0.2, null, null]); });
});

describe('the order list', () => {
  it('still names a building that a waiting order sells, and one that was only ordered', () => {
    const f = v.me.facilities[0], without = { ...v, me: { ...v.me, facilities: v.me.facilities.slice(1) } } as PlayerView;
    remember(v); expect(orderText('divest', { id: f.id }, without)).toBe(orderText('divest', { id: f.id }, v)); expect(orderText('setMachineWant', { id: 1e12 + 3000, want: 2 }, v)).toBe('Machines at a new building: 2');
  });
  it('names the survey that is finished at once, also when it is back or reviewed', () => {
    const s = E.cloneWorld(first), none = view(s); E.surveyLand(s, 1, 'F1'); const now = view(s), x = now.me.land.searching[0], say = `Finish the survey for ${x.name} in ${x.cityName} now`, args = { kind: 'survey', id: x.id };
    expect(orderText('finishNow', { kind: 'survey', id: 999 }, none)).toBe('Finish a land survey at once'); expect(orderText('finishNow', args, now)).toBe(say);
    E.finishNow(s, { kind: 'survey', id: x.id }); expect(orderText('finishNow', args, view(s))).toBe(say); remember(now); expect(orderText('finishNow', args, none)).toBe(say);
    expect(orderText('finishNow', { kind: 'building', id: x.id }, now)).toBe('Finish a building at once');
  });
});

describe('starting over', () => {
  it('lists what goes, and wants the name letter for letter', () => {
    const p = serve(rich, preview('wipe', {})), steps = P.wipeSteps(p); expect(steps).toHaveLength(4); expect(steps.flat().join(' ')).not.toMatch(/NaN|undefined|null|–|!/);
    expect(p.refusal).toBeNull(); expect(P.wipeMissing(p, '')).toMatch(/^Type the name/); expect(P.wipeMissing(p, p.company.toLowerCase())).toMatch(/not the name/); expect(P.wipeMissing(p, p.company)).toBeNull();
    const html = inside(createElement(WipeWindow, { onClose: () => {} })); expect(confirmOf(html)).toContain('disabled'); expect(html).toContain('A normal reset keeps your skills'); expect(html).not.toContain('Allowed only once'); expect(p.weeksBetweenWipes).toBe(120); expect(P.wipeLimit(p)).toBe('Allowed only once in about 30 days.'); expect(P.wipeLimit({ ...p, wait: 7 })).toBe(P.wipeLimit(p));
    expect(steps[3][0]).toBe('You start as a new founder'); expect(P.wipeSteps({ ...p, wait: 1 })[3][0]).toBe('You start as a new founder, once it is possible');
  });
});

describe('a building without machines', () => {
  it('is served as waiting for machines, and no longer once it holds one', async () => {
    const E = await import('../src/engine/index.ts'), { playerView } = await import('../src/server/views/index.ts');
    const s = E.newGame(7, { rivals: false });
    expect(E.build(s, 'M4', 0)).toBeNull();
    const f = s.facilities.find((x) => x.recipe === 'M4')!, seen = () => playerView(s).me.facilities.find((x) => x.id === f.id)!;
    expect(f.machines?.some((m) => m.n > 0)).toBeFalsy();
    expect(seen()).toMatchObject({ waitsForMachines: true, staffPct: 0 });
    f.machines = [{ ...(f.machines?.[0] ?? {}), n: 1 } as never];
    expect(seen().waitsForMachines).toBe(false);
    expect(seen().staffPct).toBeGreaterThan(0);
  });
});
