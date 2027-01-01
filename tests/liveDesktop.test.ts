/** The desktop layout of the live app: what the desk says from a view, what its keys do, and the columns that only a wide page has. */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as E from '../src/engine/index.ts';
import { setCatalog } from '../src/live/catalog.ts';
import type { Client } from '../src/live/client.ts';
import { Brief } from '../src/live/Brief.tsx';
import { ourGoods } from '../src/live/BriefTables.tsx';
import { Desk, doneWith } from '../src/live/Desk.tsx';
import { DESKTOP, ROOMY, keyAct } from '../src/live/desktop.ts';
import type { Pressed } from '../src/live/desktop.ts';
import { readInfo, yearWeek } from '../src/live/door/rules.ts';
import { bare, usd } from '../src/live/format.ts';
import { placeOf } from '../src/live/notice.ts';
import { Fin } from '../src/live/screens/Fin.tsx';
import { Mkts } from '../src/live/screens/Mkts.tsx';
import { Ops } from '../src/live/screens/Ops.tsx';
import type { LiveState } from '../src/live/store.ts';
import type { Clock, Order, PlayerView } from '../src/live/types.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { playerView } from '../src/server/views/index.ts';

// There is no window here to measure, so the page is told that it is wide.
vi.mock('../src/live/desktop.ts', async (original) => ({ ...(await original<typeof import('../src/live/desktop.ts')>()), useDesktop: () => true, useRoomy: () => true, useTap: () => 'Click' }));

const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T, nothing = (): void => {};
const say = (x: ReactNode): string => { const t = renderToStaticMarkup(x).replace(/<[^>]*>/g, '\n').replaceAll('&#x27;', "'").replaceAll('&amp;', '&').replace(/\n+/g, '\n'); expect(t).not.toMatch(/\bNaN\b|undefined|\bnull\b|Infinity|\[object/); return t; };
const heads = (x: ReactNode): string[] => [...renderToStaticMarkup(x).matchAll(/<th scope="col"[^>]*>(.*?)<\/th>/g)].map((m) => m[1]);
const PREFS = { exact: false, notes: true, devAccount: '', devIn: false, remember: false }, HOUR = 3600e3;
let v: PlayerView, young: PlayerView;
beforeAll(() => {
  setCatalog(plain(catalogOf(E.worldOf(E.newGame(1)))));
  const s = E.upgradeSave(E.newGame(5, { personalCash: 60_000_000_00, injection: 30_000_000_00, spans: 200 }));
  E.refreshPrices(s); young = plain(playerView(s));
  for (const id of ['M17', 'E3', 'F18'] as const) expect(E.build(s, id, 0)).toBeNull();
  for (const f of s.facilities) if (f.machines) expect(E.setMachineWant(s, f.id, Math.min(2, E.machineRoom(f)))).toBeNull();
  E.advance(s, 60); v = plain(playerView(s));
});
const clock = (o: Partial<Clock> = {}): Clock => ({ week: 61, status: 'open', ordersCloseAt: new Date(Date.now() + 2 * HOUR + 30_500).toISOString(), resolvesAt: new Date(Date.now() + 3 * HOUR).toISOString(), serverTime: '', ...o }) as Clock;
const order = (id: number, o: Partial<Order>): Order => ({ id, name: 'borrow', args: { amount: 1000_00 * id }, week: 61, status: 'queued', reason: null, ...o }) as Order;
const state = (orders: Order[] = [], o: Partial<LiveState> = {}): LiveState => ({ phase: 'playing', offset: 0, view: v, orders, refused: [], fresh: true, clock: clock(), ...o }) as unknown as LiveState;
const desk = (s: LiveState, brief = false, view = v): string => say(createElement(Desk, { s, v: view, brief, cancel: async () => {} }));

describe('the desk', () => {
  it('counts down to the cutoff, and says what the clock line says when it is past or held', () => {
    expect(desk(state())).toMatch(/Week 61\n2 h 0 m\nleft for orders\nOrders for week 61 close at \n/);
    expect(desk(state([], { clock: clock({ status: 'closed', ordersCloseAt: new Date(Date.now() - HOUR).toISOString() }) }))).toMatch(/until the week resolves\nOrders for week 61 have closed\./);
    expect(desk(state([], { clock: clock({ status: 'held' }) }))).toContain('The game is paused while a problem is fixed\nA problem came up');
    expect(desk(state([], { clock: clock({ ordersCloseAt: null, resolvesAt: null }) }))).toContain('Taking orders\nOrders for week 61 are open.');
  });

  it('lists the waiting orders with their refusals, and each can be taken back', () => {
    const s = state([order(1, {}), order(2, { week: 62 }), order(3, { status: 'applied', week: 60 })], { refused: [{ id: 2, name: 'borrow', reason: 'Over the limit.' }] as LiveState['refused'] }), text = desk(s);
    expect(text).toContain('Waiting orders · 2'); expect(text).toContain('applies in week 62\nWould be refused as things stand: Over the limit.');
    expect(renderToStaticMarkup(createElement(Desk, { s, v, brief: false, cancel: async () => {} })).match(/aria-label="Cancel: /g)).toHaveLength(2);
    expect(desk(state())).toContain('Waiting orders · 0\nNothing is waiting.');
  });

  it('shows what needs the player, and on the Brief the orders of the last week instead', () => {
    const done = [order(3, { status: 'applied', week: 59 }), order(4, { status: 'rejected', week: 60, reason: 'Too late.' }), order(5, { status: 'replaced', week: 60 })], notices = [{ role: 'CFO', level: 'bad', text: 'Tax is due', note: '', amount: 500_00 }] as unknown as PlayerView['me']['notices'];
    const needy = { ...v, me: { ...v.me, notices } };
    expect(desk(state(done), false, needy)).toMatch(/Needs you · 1\nCFO\nTax is due\n500\n/); expect(desk(state(done), false, needy)).not.toContain('Done with');
    const brief = desk(state(done), true, needy); expect(brief).not.toContain('Needs you'); expect(brief).toContain('Done with · week 60'); expect(brief).toContain('Refused in week 60: Too late.'); expect(brief).not.toContain('week 59');
    expect(doneWith(done.slice(0, 1), 61)).toMatchObject({ title: 'Done with', list: [{ id: 3 }] }); expect(desk(state(), true)).not.toContain('Done with');
  });

  it('leads from what needs the player to its place, as the lines of the Brief do', () => {
    const notices = [{ role: 'CFO', level: 'bad', text: 'Income tax is due', note: '' }, { role: 'COO', level: 'warn', text: 'Out of inputs', note: '', facilityId: v.me.facilities[0].id }] as unknown as PlayerView['me']['notices'], needy = { ...v, me: { ...v.me, notices } };
    const went: unknown[] = [], rows: { onClick: () => void }[] = [];
    const look = (x: unknown): void => { if (Array.isArray(x)) return x.forEach(look); const e = x as ReactElement<{ className?: string; onClick: () => void; children?: unknown }> | null; if (!e || typeof e !== 'object') return; if (e.type === 'button' && e.props.className === 'order') rows.push(e.props); look(e.props?.children); };
    const Seen = (): ReactNode => { const tree = Desk({ s: state(), v: needy, brief: false, cancel: async () => {}, open: (e) => went.push(placeOf(needy, e)) }); look(tree); return tree; };
    renderToStaticMarkup(createElement(Seen));
    expect(rows).toHaveLength(2);
    for (const b of rows) b.onClick();
    expect(went).toEqual([{ fin: 'TAX' }, { site: v.me.facilities[0].id }]);
  });

  it('gives the cash, and only the lines that the view can back', () => {
    const money = (o: object): PlayerView => ({ ...v, me: { ...v.me, money: { ...v.me.money, cash: 1000_00, cashLastWeek: -50_00, ...o } } }), tax = v.me.money.tax;
    expect(desk(state(), false, money({ tax: { ...tax, accrued: 200_00, due: 100_00 } }))).toContain(`Cash\n${usd(1000_00)}\nsince last week\n${bare(-50_00, true)}\nleft once the tax is paid\n900\n`);
    const accruing = desk(state(), false, money({ tax: { ...tax, accrued: 200_00, due: 0 } })); expect(accruing).toContain('since last week'); expect(accruing).not.toContain('left once');
    const less = desk(state(), false, money({ cashLastWeek: null, tax: { ...tax, accrued: null, due: null } })); expect(less).not.toContain('since last week'); expect(less).not.toContain('left once');
  });
});

describe('the keys of a desktop', () => {
  const at = (key: string, o: Partial<Pressed> = {}) => keyAct({ key, held: false, typing: false, window: false, panel: false, ...o });
  it('opens the five tabs with 1 to 5, except where a number is typed or a window is open', () => {
    expect(['1', '2', '3', '4', '5'].map((k) => at(k))).toEqual([0, 1, 2, 3, 4]); expect(['0', '6', 'a', 'F1', 'ArrowDown', 'Enter'].map((k) => at(k))).toEqual([null, null, null, null, null, null]);
    for (const o of [{ typing: true }, { window: true }, { held: true }]) expect(at('1', o)).toBeNull();
  });
  it('closes a panel with Escape, also from a field, and leaves windows to themselves', () => {
    expect(at('Escape')).toBeNull(); expect(at('Escape', { panel: true })).toBe('close'); expect(at('Escape', { panel: true, typing: true })).toBe('close'); expect(at('Escape', { panel: true, window: true })).toBeNull();
  });
});

describe('the wide pages', () => {
  const fin = (o: object, view = v) => createElement(Fin, { v: view, prefs: { ...PREFS, ...o }, setPrefs: nothing });
  it('sets every period that was sent beside the chosen one', () => {
    expect(heads(fin({ fin: 'IS' }))).toEqual(['Line', 'Current', 'vs FEB Y2', 'FEB Y2', 'MAR Y1', 'Last 12M', '% of sales', 'Line', 'Current', 'vs FEB Y2', 'FEB Y2', 'MAR Y1', 'Last 12M', '']);
    expect(heads(fin({ fin: 'BS' }))).toEqual(['Line', 'Current', 'vs FEB Y2', 'FEB Y2', 'MAR Y1']); expect(heads(fin({ fin: 'CF', versus: 't12m' }))).toEqual(['Line', 'Current', 'FEB Y2', 'MAR Y1', 'Last 12M']);
    for (const tab of ['IS', 'BS', 'CF']) for (const report of ['month', 'quarter', 'year']) for (const versus of ['prior', 't12m', 'yoy']) { say(fin({ fin: tab, report, versus })); say(fin({ fin: tab, report, versus }, young)); }
  });
  it('puts our buildings and our goods beside the P&L of the Brief', () => {
    const brief = (view: PlayerView) => createElement(Brief, { v: view, prefs: PREFS, setPrefs: nothing, openSite: nothing }), text = say(brief(v));
    expect(text).toContain(`Our buildings\ncontribution in `); expect(text).toContain(`${v.me.facilities.length} buildings`); expect(heads(brief(v)).slice(-8)).toEqual(['Building', 'Util', 'Cond', 'Contrib', 'Good', 'Market', 'Week', 'Our price']);
    expect(renderToStaticMarkup(brief(v)).match(/<tr class="tap"/g)).toHaveLength(v.me.facilities.length);
    expect(say(brief({ ...v, me: { ...v.me, facilities: [], buying: [] } }))).not.toContain('Our buildings');
  });
  it('gives our asking price for what we make, and the most we pay for what we buy', () => {
    const goods = ourGoods(v), made = goods.filter((g) => v.me.facilities.some((f) => f.recipe === g.id)), of = (id: string, view = v) => ourGoods(view).find((g) => g.id === id)!;
    expect(goods.slice(0, made.length)).toEqual(made); expect(made.every((g) => /^(ask |not sold)/.test(g.ours))).toBe(true); expect(new Set(goods.map((g) => g.id)).size).toBe(goods.length);
    const b = v.me.buying[0], i = b.inputs.find((x) => !made.some((m) => m.id === x.product))!, limited = (maxPrice?: number) => ({ ...v, me: { ...v.me, buying: [{ ...b, inputs: [{ ...i, maxPrice }] }] } });
    expect(of(i.product, limited(1234)).ours).toBe('max $12.34'); expect(of(i.product, limited()).ours).toMatch(/^bid \$/);
  });
  it('says click where a phone says tap', () => {
    expect(say(createElement(Ops, { v, site: v.me.facilities[0].id }))).toContain('Click a row to change'); expect(say(createElement(Ops, { v, start: 'STOCK' }))).toContain('Click an input');
  });
  it('adds the week, the volume, our price and our share to the prices', () => {
    const prices = createElement(Mkts, { v, prefs: PREFS, setPrefs: nothing, client: {} as Client, start: 'PRICES' });
    expect(heads(prices)).toEqual(['Item', '48w', 'Price', 'Week', '48 wk', 'Vol/w', 'Our price', 'Our share']); expect(say(prices)).toMatch(/\nask \$/); expect(say(prices)).toMatch(/\nbid \$/);
  });
  it('puts the strip of buildings over an open one, with the sub-tabs', () => {
    const html = renderToStaticMarkup(createElement(Ops, { v, site: v.me.facilities[1].id })), strip = html.slice(html.indexOf('class="sites-strip"'));
    expect(strip.match(/aria-current="/g)).toHaveLength(v.me.facilities.length); expect(strip.match(/aria-current="true"/g)).toHaveLength(1); expect(strip).toContain('class="subnav"');
  });
  it('draws the year only when the date and the week agree', () => {
    const of = (week: number, month: number, year: number) => yearWeek(readInfo({ date: { month, year, week: 1 } }), { week } as Clock);
    expect(of(158, 4, 4)).toBe(14); expect(of(48, 12, 1)).toBe(48); expect(of(49, 1, 2)).toBe(1); expect(of(158, 5, 4)).toBeNull(); expect(of(158, 4, 3)).toBeNull(); expect(yearWeek(readInfo(null), null)).toBeNull();
  });
  it('keeps every rule of the desktop styles behind its widths, and to the live app', () => {
    const css = readFileSync(new URL('../src/live/desktop.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), from = [...css.matchAll(/^@media \(min-width: (\d+)px\)/gm)].map((m) => Number(m[1]));
    expect(from).toContain(DESKTOP); expect(from).toContain(ROOMY); expect(Math.min(...from)).toBe(DESKTOP);
    expect(css.split('\n').filter((l) => /^\S/.test(l) && !/^(@media|\})/.test(l))).toEqual([]);
    for (const [, selector] of css.matchAll(/(?:^|[{};])\s*([^{};@]+)\{/g)) if (!/^\.front\b/.test(selector.trim())) expect(selector.trim()).toMatch(/^\.app\.live/);
  });
});
