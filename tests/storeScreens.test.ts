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
import { onClearance } from '../src/live/screens/look.ts';
import type { PlayerView } from '../src/live/types.ts';
import { ClearanceGoods, PrestigeFigures, StoreList, belowLine, floorWords, roomWords, standardWords } from '../src/stores/parts.tsx';
import type { Standing } from '../src/stores/parts.tsx';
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
  it('mark a good under the line of a store that sells it, and no other', () => {
    const lines = [{ store: 'C5', below: 50 }, { store: 'C5', below: 60 }], sells = (): string[] => ['M22'];
    expect(belowLine(lines, sells, 'M22', 55)).toBe('on clearance: under quality 60'); expect([belowLine(lines, sells, 'M22', 60), belowLine(lines, sells, 'T7', 10), belowLine(lines, sells, 'M22', null)]).toEqual([null, null, null]);
    expect(floorWords(40, 45)).toBeNull(); expect(floorWords(40, undefined)).toContain('40');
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
  it('lists the stores of a city in the sandbox by company', () => {
    const big = E.newGame(1); E.advanceTick(big); const list = words(createElement(StoresIn, { s: big, city: 0 }));
    expect(E.storeFronts(big, 0).length).toBeGreaterThan(4); for (const x of E.storeFronts(big, 0)) expect(list).toContain(E.nameOf(x.company).replace('&', '&amp;'));
  });
});
