/** What both apps draw of changing what a building makes (`src/switching/parts.tsx`), and the previews the live app fills it with. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import * as E from '../src/engine/index.ts';
import { usd } from '../src/live/format.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import { Outcome, ProductList, SpecializationNote, Ways, byType, cashNeeded, confirmLabel } from '../src/switching/parts.tsx';
import type { Change, Group } from '../src/switching/parts.tsx';
import { at, fresh } from './orderCases.ts';

const show = { usd: (c: number) => usd(c), pct: (x: number) => `${(x * 100).toFixed(1)}%` }, text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const week = { afterTax: 100_00, roic: 0.1 };
const change = (x: Partial<Change> = {}): Change => ({
  sameSpecialization: false, level: { from: 3, to: 3 }, topUp: 0, land: { units: 0, cost: 0, rentPerWeek: 0 }, pay: { charge: 300_00, machineSet: 1000_00, cashNeeded: 300_00 }, close: { weeks: 3, cost: 90_00, cashNeeded: 0 },
  lost: { features: [], notes: [] }, before: week, like: week, after: week, ...x,
});
const outcome = (c: Change) => renderToStaticMarkup(createElement(Outcome, { c, to: 'Soap', show })), ways = (c: Change, how: 'pay' | 'close' | null = null) => renderToStaticMarkup(createElement(Ways, { c, how, choose: () => {}, show }));

describe('the window', () => {
  it('shows both ways as equals, with neither chosen', () => {
    const html = ways(change());
    expect(html.match(/role="radio"/g)).toHaveLength(2);
    expect(html).not.toContain('aria-checked="true"');
    expect(text(html)).toMatch(/Pay tooling Cost \$300 30% of a new machine set Time closed None Cash needed today \$300 .*Close 3 weeks Cost \$90 profit given up and wages paid while closed Time closed 3 weeks Cash needed today \$0/);
    expect(confirmLabel(change(), null, show)).toBe('CONFIRM');
    expect(confirmLabel(change(), 'close', show)).toBe('CLOSE 3 WEEKS');
    expect(confirmLabel(change(), 'pay', show)).toBe('PAY TOOLING · $300');
  });
  it('shows one free card inside a specialization, and its building work all the same', () => {
    const c = change({ sameSpecialization: true, topUp: 50_00, pay: { charge: 0, machineSet: 1000_00, cashNeeded: 50_00 } }), html = ways(c);
    expect(html.match(/role="radio"/g)).toHaveLength(1);
    expect(text(html)).toMatch(/Free, from next week .*Cash needed today \$50/);
    expect(confirmLabel(c, null, show)).toBe('CHANGE PRODUCT · $50');
  });
  it('warns of a lower level, and only says a higher one', () => {
    expect(outcome(change({ level: { from: 3, to: 2 } }))).toMatch(/class="note sw-level"><b>Comes out at level 2, down from 3\.</);
    const up = outcome(change({ level: { from: 1, to: 2 } }));
    expect(up).not.toContain('class="note');
    expect(text(up)).toContain('comes out at 2, up from 1');
  });
  it('gives building work and land a line each, and says what is lost', () => {
    const html = text(outcome(change({ topUp: 26_000_00, land: { units: 1.6, cost: 4079_00, rentPerWeek: 0 }, lost: { features: [{ name: 'Oven' }], notes: ['Customers have to find it'] } })));
    expect(html).toMatch(/Building work \$26,000 More land, 1\.6 units \$4,079/);
    expect(html).toMatch(/What changes and what is lost Oven, an upgrade that does not fit Soap\. Customers have to find it\./);
    expect(text(outcome(change()))).toMatch(/Nothing\. The machines stay\./);
    expect(text(outcome(change()))).not.toMatch(/Building work|More land/);
    expect(text(outcome(change({ land: { units: 2, cost: 0, rentPerWeek: 30_00 } })))).toMatch(/Rent for more land, 2 units \$30 a week/);
  });
  it('sets the two products against each other at prices that last, and tells of a season apart', () => {
    const season = (roic: number) => text(outcome(change({ before: { afterTax: 900_00, roic }, like: { afterTax: 148_00, roic: 0.148 }, after: { afterTax: 156_00, roic: 0.156 } })));
    expect(season(0.234)).toMatch(/Expected return, a year 14\.8% now, 15\.6% after This week it earns 23\.4%, at this season(?:'|&#x27;)s price\. Profit after tax, a week \$148 now, \$156 after/);
    for (const near of [0.148, 0.167, 0.129]) expect(season(near)).not.toContain('This week');
    for (const far of [0.168, 0.128]) expect(season(far)).toContain('This week');
  });
  it('names the cost of a lab, and no return, whichever side it stands on', () => {
    const lab = { afterTax: -70_00, roic: -0.4, lab: { cost: 70_00 } };
    for (const [x, said] of [[change({ after: lab }), /a year 10\.0% now, – after Profit after tax, a week \$100 now, costs \$70 after/], [change({ before: lab, like: lab }), /a year – now, 10\.0% after Profit after tax, a week costs \$70 now, \$100 after/]] as const) {
      const got = text(outcome(x)); expect(got).toMatch(said); expect(got).toContain('A lab sells nothing.'); expect(got).not.toMatch(/40|This week/);
    }
  });
  it('lists products under their specialization, refused ones off and with the reason', () => {
    const p = (product: string, name: string, reason: string | null = null) => ({ product, name, ok: reason === null, reason });
    const groups: Group[] = [{ specialization: 'a', name: 'Cosmetics', current: true, products: [p('1', 'Cream')] }, { specialization: 'b', name: 'Clothing', current: false, products: [p('2', 'Shirts'), p('3', 'Coats')] }, { specialization: 'c', name: 'Furniture', current: false, products: [p('4', 'Furniture', 'No land left')] }];
    const html = renderToStaticMarkup(createElement(ProductList, { type: 'Light goods factory', now: 'Soap', groups, pick: () => {} }));
    expect(text(html)).toMatch(/Same specialization: Cosmetics free, from next week Cream .*Specialization: Clothing pay or close Shirts .*Coats .*Other specializations pay or close Furniture No land left\./);
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    // One reason that holds for every other specialization is said once; the building's own products stay open.
    const tied = groups.map((g) => (g.current ? g : { ...g, products: g.products.map((x) => ({ ...x, ok: false, reason: 'Its Dedicated line ties it to Cosmetics. Take the upgrade out first' })) }));
    const held = renderToStaticMarkup(createElement(ProductList, { type: 'Light goods factory', now: 'Soap', groups: tied, pick: () => {} }));
    expect(held.match(/Take the upgrade out first\./g)).toHaveLength(1);
    expect(held.match(/disabled=""/g)).toHaveLength(tied.slice(1).flatMap((g) => g.products).length);
    expect(text(renderToStaticMarkup(createElement(ProductList, { type: 'Bank', now: 'Loans', groups: [], pick: () => {} })))).toMatch(/No other product is made in this building type/);
  });
});

describe('the build list', () => {
  it('keeps the order of its rows inside a type, and puts the type with the best of them first', () => {
    const all = E.productTree().flatMap((t) => t.specializations.flatMap((x) => x.products.map((p) => p.product as string))).reverse(), got = byType(all, (x) => x, E.productTree());
    expect(got).toHaveLength(E.productTree().length);
    expect(got[0].rows[0]).toBe(all[0]);
    for (const g of got) expect(g.rows).toEqual(all.filter((x) => g.rows.includes(x)));
    expect(got.flatMap((g) => g.rows).sort()).toEqual([...all].sort());
    expect(byType(['M17', 'F18'], (x) => x, [])).toEqual([{ type: '', name: '', rows: ['M17', 'F18'] }]);
  });
});

describe('the previews', () => {
  it('give the cash that the order then takes, by either way', () => {
    for (const route of ['pay', 'close'] as const) {
      const s = fresh({ args: () => [] }), f = at(s, 'M17'); f.features = []; const c = runPreview(PREVIEWS.switchPreview, E.cloneWorld(s), { id: f.id, product: 'M16' }) as unknown as Change, before = s.ledger.cash;
      expect(E.switchProduct(s, f.id, 'M16', route)).toBeNull();
      expect(before - s.ledger.cash).toBe(cashNeeded(c, route));
    }
  });
  it('say why not, and change nothing', () => {
    const s = fresh({ args: () => [] }), f = at(s, 'M17'), was = JSON.stringify(E.packState(s));
    expect(runPreview(PREVIEWS.switchPreview, E.cloneWorld(s), { id: f.id, product: 'F18' })).toEqual({ refusal: expect.stringMatching(/Sell it and build a new one/) });
    expect(runPreview(PREVIEWS.switchOptions, E.cloneWorld(s), { id: f.id })).toMatchObject({ refusal: null, buildingType: 'Light goods factory' });
    expect(runPreview(PREVIEWS.switchOptions, E.cloneWorld(s), { id: 99_999 })).toEqual({ refusal: 'No such facility' });
    expect(JSON.stringify(E.packState(s))).toBe(was);
  });
  it('names the specialization of a new building, and what we make of it', () => {
    const note = (product: string, makes: string[]): string => text(renderToStaticMarkup(createElement(SpecializationNote, { product, makes, tree: E.productTree() })));
    expect(note('F8', ['M17'])).toBe(' Specialization: Animal products , with Livestock (Cattle/Poultry) and Wild &amp; Farmed Seafood. ');
    expect(note('F8', ['F7', 'M17'])).toContain('We already make Livestock (Cattle/Poultry), so this is less of a load');
    expect(note('F8', ['F7', 'F8'])).not.toContain('already'); // another one of the same
    expect(note('M17', ['M18'])).toBe('');
  });
});
