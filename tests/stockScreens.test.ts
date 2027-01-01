/** The screens for stock targets and automatic stocking, drawn for both apps from one and the same company. */
import { createElement, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { StockTargets as SandboxTargets } from '../src/app/Targets.tsx';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { setCatalog } from '../src/live/catalog.ts';
import type { Client } from '../src/live/client.ts';
import { Changing } from '../src/live/controls.tsx';
import { orderText } from '../src/live/orders.ts';
import { Ops } from '../src/live/screens/Ops.tsx';
import { createSettings } from '../src/live/setting.ts';
import { createStore } from '../src/live/store.ts';
import type { Catalog, PlayerView } from '../src/live/types.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { playerView } from '../src/server/views/index.ts';
import { RiskTable, Suggested, riskWords, stateOf, targetText, units } from '../src/stock/parts.tsx';
import type { Row, Target } from '../src/stock/parts.tsx';

const ok = (r: string | null): void => expect(r).toBeNull();
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const draw = (x: ReactNode): string => renderToStaticMarkup(x).replace(/<!-- -->/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
const words = (html: string): string => [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]).join(' | ') + ' | ' + html.replace(/<[^>]*>/g, ' | ');

let s: GameState;
beforeAll(() => {
  setCatalog(plain(catalogOf(E.worldOf(E.newGame(1)))) as unknown as Catalog);
  s = E.newGame(3, { personalCash: 100_000_000_00, injection: 30_000_000_00, spans: 1000 });
  for (const id of ['C3', 'F18', 'M17'] as const) ok(E.build(s, id, 0));
  for (const f of s.facilities) { f.buildTicksLeft = 1; if (f.machines) ok(E.setMachineWant(s, f.id, E.normalMachines(f.recipe, f.level))); }
  for (let i = 0; i < 20; i++) { for (const r of E.stockView(s).rows) ok(E.setStockTarget(s, r.user, r.good, r.suggestion)); E.advanceTick(s); }
}, 120_000);
const copy = (): GameState => E.cloneWorld(s);
const shelf = (g: GameState = s) => E.stockView(g).rows.find((r) => r.user === 'C3' && r.good === 'F15')!;
const APPS = {
  sandbox: (g: GameState, first?: string, only?: ProductId): string => draw(createElement(SandboxTargets, { s: g, act: () => {}, first, only })),
  live: (g: GameState, first?: string, only?: ProductId): string => draw(only ? createElement(Ops, { v: seen(g), site: g.facilities.find((f) => f.recipe === only)!.id }) : createElement(Ops, { v: seen(g), start: 'STOCK', chosen: first })),
};
/** The live page with its controls, which nobody presses. */
const around = { now: () => 0, later: () => () => {} };
const working = (v: PlayerView, chosen?: string): string => draw(createElement(Changing, { value: createSettings(createStore({} as Client, { ...around, hidden: () => true }), { ...around, storage: null }) }, createElement(Ops, { v, start: 'STOCK', chosen })));
const seen = (g: GameState): PlayerView => plain(playerView(g)) as unknown as PlayerView;
const inputs = (html: string): string[] => html.match(/<input[^>]*aria-label="Buy [^>]*>/g) ?? [];

describe.each(Object.keys(APPS) as (keyof typeof APPS)[])('stock targets in the %s app', (app) => {
  const show = APPS[app];
  it('lists every good under its building type, shelves before supplies, in plain words', () => {
    const html = show(s), all = E.stockView(s).rows, text = words(html);
    for (const r of all) expect(html).toContain(`Stock target for ${RECIPES[r.good].name}`);
    expect(html.match(/class="tap"[^>]*aria-label="Stock target for/g)).toHaveLength(all.length);
    expect(html.indexOf('Supermarket & Grocery · on the shelves')).toBeGreaterThan(0);
    expect(html.indexOf('Supermarket & Grocery · on the shelves')).toBeLessThan(html.indexOf('Supermarket & Grocery · supplies'));
    expect(text).not.toMatch(/\btick|NaN|undefined|\b[CFM]\d+\b/i);
  });
  it('shows a target of one number once, and marks what is wrong with a target', () => {
    const g = copy(), r = shelf(g); g.stockLog!['C3:F15'].out.fill(0);
    const cell = (): string => show(g).split('Stock target for Packaged Groceries')[1].split('</tr>')[0];
    ok(E.setStockTarget(g, 'C3', 'F15', { min: 1000, max: 1000 })); expect(cell()).toMatch(/below forecast[^]*>1</);
    ok(E.setStockTarget(g, 'C3', 'F15', { min: 0, max: r.most })); expect(cell()).toContain('far above forecast');
    ok(E.setStockTarget(g, 'C3', 'F15', r.suggestion)); expect(cell()).toContain('>fine<'); expect(cell()).toContain(targetText(r.suggestion));
  });
  it('opens a good with its two numbers, the sales, the suggestion and both risks', () => {
    const html = show(s, 'C3:F15'), r = shelf();
    expect(inputs(html)).toHaveLength(2); expect(html).toContain('USE SUGGESTION'); expect(html).toContain('SET TARGET');
    expect(html).toContain(`at most ${(r.most / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 })}`);
    expect(html.match(/<i style="height/g)).toHaveLength(r.history.length + 4);
    expect(html).toContain('sitting in stock'); for (const w of ['Next week', 'In 2 weeks', 'In 4 weeks', 'Tied up', 'Cover']) expect(html).toContain(w);
  });
  it('while automatic stocking is on, shows the suggestions and nothing to type', () => {
    const g = copy(); ok(E.setStockAuto(g, true));
    const html = show(g, 'C3:F15'); expect(html).toContain('set automatically'); expect(html).toContain('Auto target'); expect(html).toContain('switch automatic stocking off');
    expect(inputs(html)).toHaveLength(0); expect(html).not.toContain('SET TARGET'); expect(html).not.toContain('USE SUGGESTION'); expect(html).toContain(targetText(shelf(g).suggestion));
  });
  it('shows its own goods on the page of a store, and nothing on that of a factory', () => {
    const store = show(s, undefined, 'C3'), factory = show(s, undefined, 'M17');
    expect(store).toContain('Stock targets'); expect(store).toContain('Stock target for Packaged Groceries'); expect(store).not.toContain('Stock target for Raw Milk'); expect(factory).not.toContain('Stock targets');
  });
  it('asks for no suggestion for everything at once', () => { expect(show(s)).not.toMatch(/all suggestions|apply/i); });
});

describe('what only one app can show', () => {
  it('tells why a number over the maximum is refused, and does not take it', () => {
    const g = copy(), r = shelf(g); g.stockTargets!['C3:F15'] = { min: 0, max: r.most + 1000 };
    const html = APPS.sandbox(g, 'C3:F15'), why = E.setStockTarget(copy(), 'C3', 'F15', { min: 0, max: r.most + 1000 })!;
    expect(why).toMatch(/ or less/); expect(html).toContain(why); expect(html).toMatch(/<button[^>]*disabled=""[^>]*>SET TARGET/); expect(html).not.toContain('sitting in stock');
  });
  it('leads from the buying rules of a store to its targets, and leaves a factory its weeks', () => {
    const html = working(seen(s));
    expect(html).toContain('aria-label="Stock targets for Supermarket & Grocery"'); expect(html).not.toMatch(/nput par for Supermarket/); expect(html).toMatch(/nput par for Household & Personal Care/);
  });
  it('keeps the switch off and shut, without a price, where automatic stocking is not open', () => {
    const v = seen(s); v.me.stock.autoAllowed = false; v.me.stock.auto = true;
    const html = working(v, 'C3:F15'), group = /<[^>]*aria-label="Automatic stocking"[^]*?<\/div>/.exec(html)![0];
    expect(group.match(/disabled=""/g)).toHaveLength(2); expect(html).toContain('not open to this company'); expect(html).not.toMatch(/premium|upgrade|subscri/i);
    expect(inputs(html)).toHaveLength(2); expect(html).not.toContain('Auto target');
  });
  it('tells a waiting target in words, with parts of a unit', () => {
    expect(orderText('setStockTarget', { user: 'C3', good: 'F15', min: 6131, max: 8992 }, seen(s))).toBe('Stock of Packaged Groceries, Supermarket & Grocery: when below 6.1, buy up to 9');
    expect(orderText('setStockAuto', { on: true }, seen(s))).toBe('Automatic stocking: on');
  });
});

describe('the parts both apps draw', () => {
  const row = (o: Partial<Row> = {}): Row => ({ user: 'C3', good: 'F15', kind: 'shelf', most: 50_000, onHand: 5000, target: { min: 5000, max: 8000 }, suggestion: { min: 6000, max: 9000 }, history: [{ units: 4000, ranOut: false }], forecast: [4000, 4000, 4000, 4000], risk: [], ...o });
  it('fills in the suggestion and does nothing else', () => {
    const filled: Target[] = [], r = row(), find = (x: ReactNode): ReactElement<{ onClick?: () => void; disabled?: boolean }> | null => {
      if (Array.isArray(x)) { for (const y of x) { const hit = find(y as ReactNode); if (hit) return hit; } return null; }
      if (!isValidElement<{ children?: ReactNode }>(x)) return null;
      return x.type === 'button' ? x as ReactElement<{ onClick?: () => void }> : find(x.props.children);
    };
    const button = find(Suggested({ row: r, value: r.target, use: (t) => filled.push(t) }))!; button.props.onClick!();
    expect(filled).toEqual([{ min: 6000, max: 9000 }]); expect(r.target).toEqual({ min: 5000, max: 8000 });
    expect(find(Suggested({ row: r, value: r.suggestion, use: () => {} }))!.props.disabled).toBe(true);
  });
  it('knows the state of a good', () => {
    expect(stateOf(row())).toBe('fine'); expect(stateOf(row({ history: [{ units: 1, ranOut: true }] }))).toBe('out');
    expect(stateOf(row(), { min: 0, max: 3999 })).toBe('low'); expect(stateOf(row(), { min: 0, max: 16_001 })).toBe('high'); expect(stateOf(row({ onHand: 30_000 }))).toBe('high');
    expect(stateOf(row({ history: [], forecast: [null, null, null, null] }))).toBe('fine');
  });
  it('says both risks plainly', () => {
    const money = (c: number): string => `$${c / 100}`, week = (o: object) => ({ week: 1, stock: 3000, forecast: 4000, missed: 0, missedValue: 0, tied: 900_00, cover: 0.8, ...o });
    const risk = [week({}), week({ week: 3, missed: 1000, missedValue: 250_00 })];
    expect(riskWords(risk, money).missed).toBe('May miss about $250 of sales in 3 weeks.'); expect(riskWords(risk, money).tied).toBe('About $900 sitting in stock next week: enough for 0.8 weeks of sales.');
    expect(riskWords([week({ cover: null })], money, 'use').tied).toBe('About $900 sitting in stock next week, with no use expected.'); expect(riskWords([week({})], money).missing).toBe(false);
    expect(draw(createElement(RiskTable, { risk, money, verb: 'sales' }))).toMatch(/<td class="amber">1<small>\$250/);
  });
  it('writes small and large quantities', () => { expect([268, 5190, 120_400, 0].map(units)).toEqual(['0.27', '5.2', '120', '0']); });
});
