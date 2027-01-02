/** Store standard, prestige and clearance on the screens of both apps: the parts they share (`src/stores`), and the pages and lists they stand in. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { StorePart, StoresIn, onClearance as marked } from '../src/app/Stores.tsx';
import { setCatalog } from '../src/live/catalog.ts';
import { Facility } from '../src/live/screens/Facility.tsx';
import { onClearance, shelfSupply } from '../src/live/screens/look.ts';
import type { PlayerView } from '../src/live/types.ts';
import { ClearanceGoods, PrestigeFigures, StoreList, belowLine, emptyWords, floorWords, roomWords, standardWords } from '../src/stores/parts.tsx';
import type { Standing, Supply } from '../src/stores/parts.tsx';
import { catalogOf } from '../src/server/catalog.ts';
import { playerView } from '../src/server/views/index.ts';
import { at, fresh } from './orderCases.ts';

const words = (x: Parameters<typeof renderToStaticMarkup>[0]): string => renderToStaticMarkup(x).replace(/<[^>]*>/g, '|').replace(/\|+/g, '|');
const name = (id: string): string => RECIPES[id as ProductId].name, sent = (s: GameState): PlayerView => JSON.parse(JSON.stringify(playerView(s))) as PlayerView;
const store: Standing = { kind: 'store', now: 64.6, standard: 70.2, lowest: 'M22', room: 0, history: [{ tick: 1, now: 60, standard: 70 }, { tick: 2, now: 64.6, standard: 70.2 }] };

describe('the words', () => {
  it('say the price room without a sign, and nothing of what comes next', () => {
    expect(roomWords(0.18)).toContain('up to 18% further above the going price'); expect(roomWords(-0.12)).toContain('12% less'); expect(roomWords(0)).toContain('as at a usual store');
    for (const x of [0.18, -0.12, 0]) expect(roomWords(x)).not.toMatch(/next week|ceiling|will/);
  });
  it('name the product that set the standard, and say why there is none', () => {
    expect(standardWords(store, name)).toContain(name('M22')); expect(standardWords({ ...store, standard: null, lowest: null }, name)).toContain('Nothing stood on its shelves');
    expect(standardWords({ ...store, kind: 'service' }, name)).toContain('quality of what was sold');
  });
  it('mark a good that a store has to sell off, and no other', () => {
    const lines = [{ store: 'C5', below: 50, goods: [] }, { store: 'C5', below: 60, goods: ['M22'] }];
    expect(belowLine(lines, 'M22')).toBe('on clearance: under quality 60'); expect(belowLine(lines, 'T7')).toBeNull();
    expect(floorWords(40, 45)).toBeNull(); expect(floorWords(40, undefined)).toContain('40');
  });
  it('warn when no supplier reaches the clearance line, for all goods or for some', () => {
    const g = (best: number | null, dear = best, made: number | null = null): Supply => ({ product: 'x', best, dear, made });
    expect(emptyWords(75, [g(74.9), g(20)])).toBe("No supplier offers any of this store's goods at Q75 or better. The shelves would stay empty.");
    expect(emptyWords(75, [g(74), g(20), g(null), g(75)])).toBe('3 of 4 goods have no supplier at Q75 or better. Those shelves would stay empty.');
    expect(emptyWords(75, [g(74), g(80)])).toBe('1 of 2 goods has no supplier at Q75 or better. That shelf would stay empty.');
    expect(emptyWords(75, [g(50, 80), g(90)])).toBe('1 of 2 goods has no supplier at Q75 or better within our price limits. That shelf would stay empty.');
    // Met, made by ourselves, no line, nothing known, and goods that are missing whatever the line is.
    for (const [line, goods] of [[75, [g(75)]], [75, [g(20, 20, 80)]], [null, [g(20)]], [0, [g(20)]], [75, []], [75, [g(null), g(90)]]] as [number | null, Supply[]][]) expect(emptyWords(line, goods)).toBeNull();
  });
  it('draw the figures, the goods and the stores', () => {
    const page = words(createElement(PrestigeFigures, { x: store, name })); for (const x of ['|Standard|70|', '|Prestige|65|', name('M22')]) expect(page).toContain(x);
    expect(words(createElement(PrestigeFigures, { x: { ...store, kind: 'service' }, name }))).not.toContain('going price');
    const goods = words(createElement(ClearanceGoods, { name, write: { price: (n) => `$${n}`, units: (n) => String(n / 1000) }, goods: [{ product: 'T7', quality: 41.3, units: 2000, revenue: 9000, price: 4500 }] }));
    expect(goods).toContain(`|${name('T7')}|41|2|$4500|`);
    const list = words(createElement(StoreList, { name, hidden: true, rows: [{ store: 'C5', company: 'Acme', standard: 60, prestige: 55 }, { store: 'C5', company: null, standard: null, prestige: 20 }] }));
    for (const x of ['Acme', 'Private company', '|60|55|', '|–|20|', 'not told for private companies']) expect(list).toContain(x);
  });
});

describe('the building page', () => {
  let s: GameState, v: PlayerView;
  beforeAll(() => {
    s = fresh({ args: () => [] }); setCatalog(JSON.parse(JSON.stringify(catalogOf(E.worldOf(s)))));
    const f = at(s, 'C5'); f.prestige = { now: 64.6, std: 70.2, low: 'M22', cleared: { T7: { units: 2000, revenue: 9000 } } }; s.inv.M22 = { qty: 5000, cost: 100, quality: 41 }; expect(E.setClearance(s, f.id, 45)).toBeNull(); v = sent(s);
  });
  it('shows standard, prestige and clearance in both apps, with the same words', () => {
    const live = words(createElement(Facility, { v, f: v.me.facilities.find((x) => x.recipe === 'C5')!, back: () => {} })), box = words(createElement(StorePart, { s, f: at(s, 'C5'), act: () => {}, off: false }));
    for (const page of [live, box]) for (const x of ['Store standard and prestige', '|Standard|70|', '|Prestige|65|', `${name('M22')} had the lowest quality`, '|Clearance|', 'Clear goods under', '|Q45|', `|${name('T7')}|`]) expect(page).toContain(x);
    expect(words(createElement(StorePart, { s, f: at(s, 'F1'), act: () => {}, off: false }))).toBe('');
  });
  it('marks the goods in stock under the line, in both apps', () => {
    for (const id of ['M22', 'F1'] as const) expect(onClearance(v, id)).toBe(marked(s, id));
    expect(marked(s, 'M22', 'C5')).toContain('45'); expect(onClearance(v, 'F1')).toBeNull();
  });
  it('warns at the setting, in both apps, by the offers the store buys from, and not where the view has none', () => {
    const f = at(s, 'C5'), pages = (v: PlayerView): string[] => [createElement(Facility, { v, f: v.me.facilities.find((x) => x.recipe === 'C5')!, back: () => {} }), createElement(StorePart, { s, f, act: () => {}, off: false })].map((x) => words(x).replaceAll('&#x27;', "'"));
    const best = E.shelfSupply(s, 'C5').map((x) => x.best ?? 0), all = Math.floor(Math.max(...best)) + 1, was = f.clearBelow!;
    expect(shelfSupply(sent(s), 'C5').map((x) => x.best)).toEqual(best.map((q) => Math.round(q * 10) / 10));
    expect(E.setClearance(s, f.id, all)).toBeNull(); const high = sent(s);
    for (const page of pages(high)) expect(page).toContain(`No supplier offers any of this store's goods at Q${all} or better. The shelves would stay empty.`);
    high.me.buying = []; expect(pages(high)[0]).not.toContain('No supplier');
    expect(E.setClearance(s, f.id, 1)).toBeNull(); for (const page of pages(sent(s))) expect(page).not.toMatch(/o supplier/);
    expect(E.setClearance(s, f.id, was)).toBeNull();
  });
  it('lists the stores of a city in the sandbox by company', () => {
    const big = E.newGame(1); E.advanceTick(big); const list = words(createElement(StoresIn, { s: big, city: 0 }));
    expect(E.storeFronts(big, 0).length).toBeGreaterThan(4); for (const x of E.storeFronts(big, 0)) expect(list).toContain(E.nameOf(x.company).replace('&', '&amp;'));
  });
});
