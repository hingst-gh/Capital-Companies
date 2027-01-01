/** The OPS, ME and FUNDING screens of the live app, drawn from real views of the server: every screen and every detail that a row opens. */
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';
import { merchOf, STORE_RECIPES } from '../src/data/retail.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { setCatalog } from '../src/live/catalog.ts';
import * as F from '../src/live/format.ts';
import { Funding } from '../src/live/screens/Funding.tsx';
import { graded, periodLabel, shelfOf } from '../src/live/screens/look.ts';
import { Me } from '../src/live/screens/Me.tsx';
import { Ops } from '../src/live/screens/Ops.tsx';
import type { Catalog, PlayerView } from '../src/live/types.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { playerView } from '../src/server/views/index.ts';
import { fresh } from './orderCases.ts';

/** As the server sends it: through JSON, which drops what is undefined. */
const sent = (s: GameState): PlayerView => JSON.parse(JSON.stringify(playerView(s))) as PlayerView;
const draw = (x: ReactNode): string => renderToStaticMarkup(x);
/** What is read on the screen, labels for screen readers too. */
const words = (html: string): string => [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]).join(' | ') + ' | ' + html.replace(/<[^>]*>/g, ' | ');
const BAD = /NaN|undefined|\bnull\b|\[object|Infinity|n\/a%/;

/** Every screen, closed and with each of its details open, by name. */
function everything(v: PlayerView): Record<string, string> {
  const out: Record<string, string> = {}, ops = (name: string, o: object) => { out[`OPS ${name}`] = draw(createElement(Ops, { v, ...o })); }, me = (name: string, o: object) => { out[`ME ${name}`] = draw(createElement(Me, { v, notes: true, ...o })); };
  for (const recipe of [null, 'F1', 'M17', 'F18', 'M1']) ops(`BUILD ${recipe ?? ''}`, { start: 'BUILD', ...(recipe ? { chosen: recipe } : {}) });
  for (const start of ['SITES', 'COMPARE', 'LAND', 'PRICES', 'STOCK'] as const) ops(start, { start });
  for (const f of v.me.facilities) for (const chosen of [undefined, 'machines', 'out', ...v.me.buying.find((b) => b.building === f.recipe)!.inputs.map((i) => i.product)]) ops(`building ${f.id} ${chosen ?? ''}`, { site: f.id, chosen });
  for (const b of v.me.buying) for (const i of b.inputs) ops(`STOCK ${b.building} ${i.product}`, { start: 'STOCK', chosen: `${b.building} ${i.product}` });
  const l = v.me.land, land = [...l.holdings.map((h) => h.use.kind + h.use.id), ...l.found.map((x) => `found${x.id}`), ...l.searching.map((x) => `search${x.id}`), ...v.land.finds.map((x) => `listed${x.id}`), ...v.land.offers.map((x) => `offer${x.id}`)];
  for (const chosen of land) ops(`LAND ${chosen}`, { start: 'LAND', chosen });
  const { wealth, investing, skills } = v.me.founder;
  for (const start of ['WEALTH', 'INVEST', 'SKILLS', 'RESET'] as const) me(start, { start });
  for (const r of wealth.rows) me(`WEALTH ${r.kind}${r.id}`, { start: 'WEALTH', chosen: r.kind + r.id, openCompany: () => {} });
  for (const c of investing.companies) me(`INVEST s${c.key}`, { start: 'INVEST', chosen: `s${c.key}` });
  for (const b of investing.bonds) me(`INVEST b${b.id}`, { start: 'INVEST', chosen: `b${b.id}` });
  for (const id of [...skills.spans.map((x) => x.id), ...skills.industries.map((x) => x.domain)]) me(`SKILLS ${id}`, { start: 'SKILLS', chosen: id });
  const f = v.me.funding;
  for (const chosen of [undefined, 'standing', ...f.borrowed.map((r) => r.kind + (r.id ?? '')), ...f.offers.map((o) => `offer${o.id}`), ...f.bondsHeld.map((h) => `held${h.id}`), ...f.shares.holders.map((h) => h.id)]) out[`FUNDING ${chosen ?? ''}`] = draw(createElement(Funding, { v, notes: true, chosen }));
  return out;
}
function expectSound(v: PlayerView): Record<string, string> {
  const all = everything(v);
  for (const [name, html] of Object.entries(all)) { const text = words(html), bad = BAD.exec(text); expect(bad ? `${name}: …${text.slice(Math.max(0, bad.index - 80), bad.index + 30)}` : '').toBe(''); expect(html.length, name).toBeGreaterThan(200); }
  return all;
}

const played: Record<number, PlayerView> = {};
let rich: PlayerView, catalog: Catalog;
beforeAll(() => {
  catalog = JSON.parse(JSON.stringify(catalogOf(E.worldOf(E.newGame(1)))));
  setCatalog(catalog);
  const manager = E.strategies.manager(true);
  played[4] = sent(E.runBot('Manager', manager, 4, { seed: 1 }).state);
  played[60] = sent(E.runBot('Manager', manager, 60, { seed: 1 }).state);
  rich = sent(fresh({ args: () => [] }));
}, 240_000);

describe('the OPS, ME and FUNDING screens', () => {
  it.each([4, 60])('show a played company in week %i', (week) => {
    const v = played[week], all = expectSound(v);
    expect(v.tick).toBe(week);
    expect(v.me.facilities.length).toBeGreaterThan(0);
    for (const f of v.me.facilities) expect(all['OPS SITES']).toContain(f.recipe in RECIPES ? RECIPES[f.recipe].facilityName.replace(/ \(\w+\)$/, '').replace(/&/g, '&amp;') : f.recipe);
    expect(all['OPS SITES']).toContain(`CONTRIB · ${week === 4 ? 'JAN Y1' : 'MAR Y2'}`);
    expect(all['OPS COMPARE']).toContain('Return on book');
    expect(all['ME WEALTH']).toContain('Net worth');
    expect(all['FUNDING ']).toContain('Credit line');
  });

  it('show a company that has one of everything: land, finds, bonds, shares, a takeover loan', () => {
    const all = expectSound(rich), { land, funding, founder } = rich.me;
    expect(land.holdings.some((h) => h.use.kind === 'empty')).toBe(true);
    expect(funding.borrowed.map((b) => b.kind)).toEqual(expect.arrayContaining(['creditLine', 'bond', 'takeoverLoan']));
    expect(founder.wealth.rows.map((r) => r.kind)).toEqual(expect.arrayContaining(['share', 'bond']));
    expect(funding.bondsHeld.length).toBeGreaterThan(0);
    expect(all['OPS PRICES']).toMatch(/Store shelves.*Direct to households.*Marketing.*Unsold stock to hold/s);
  });

  it('show a new company with no buildings', () => {
    const v = sent(E.newGame(7)), all = expectSound(v);
    expect(v.me.facilities).toEqual([]);
    expect(all['OPS SITES']).toContain('No sites yet.');
    expect(all['OPS COMPARE']).toContain('Build a facility to compare.');
    expect(all['OPS STOCK']).toContain('Empty.');
  });

  it('get by without the parts of a view that may be missing', () => {
    for (const from of [rich, played[60]]) {
      const v = structuredClone(from) as unknown as { [k: string]: any };
      for (const f of v.me.facilities) {
        Object.assign(f, { ground: null, search: null, peaker: null, land: null, costs: { automate: null, search: null, upgrade: null, sale: null, features: {} }, staffPct: null, automation: null, normalCrew: null, employees: null, hours: null, wages: null, upgradeSlots: null });
        if (f.crop) f.crop.weeksToHarvest = null;
        if (f.machines) Object.assign(f.machines, { quote: null, resale: null, count: null, working: null, hours: null, normal: null, room: null, quality: null, replaceBelow: null, unitsEach: null, offers: [], groups: [] });
        for (const r of Object.values<any>(f.results)) Object.assign(r, { margin: null, returnOnBook: null });
      }
      for (const g of Object.values<any>(v.me.products)) Object.assign(g, { stock: null, lastWeek: null, priceByCity: null, price: null, shelfPrice: null, directPrice: null, bid: null, soldDirect: null, sales: [], stockByCity: [] });
      for (const b of v.me.buying) for (const i of b.inputs) { i.need = null; i.needOfAll = null; for (const o of i.offers) Object.assign(o, { left: null, seller: null }); }
      for (const p of Object.values<any>(v.market.products)) Object.assign(p, { price: null, cityPrices: null, shelfPrice: null, adLift: null });
      for (const k of ['month', 'quarter', 'year']) v.me.money.statements[k] = { current: null, prior: null, yearAgo: null };
      Object.assign(v.me.funding, { bondOrder: null, up: null, down: null }); Object.assign(v.me.funding.shares, { price: null, change: null });
      for (const b of v.me.funding.borrowed) Object.assign(b, { next: null, weeksLeft: null });
      for (const h of v.me.funding.bondsHeld) h.issuer = null;
      for (const o of v.me.funding.offers) o.fundBuys = null;
      for (const d of v.me.funding.drivers) d.value = null;
      Object.assign(v.me.founder.wealth, { gainPct: null }); Object.assign(v.me.founder.investing, { gainPct: null }); v.me.founder.skills.study = null; Object.assign(v.me.founder, { paidIn: null, takenOut: null });
      for (const x of v.me.founder.skills.industries) x.next = null;
      for (const r of v.me.founder.wealth.rows) r.yield = null;
      for (const c of v.securities.shares) Object.assign(c, { price: null, yearChange: null, dividendYield: null });
      for (const b of v.securities.bonds) Object.assign(b, { issuer: null, yield: null, price: null, onOffer: null });
      for (const c of v.me.founder.investing.companies) c.capRoom = null;
      for (const c of v.cities) { c.climate = null; for (const d of c.districts) Object.assign(d, { price: null, rentYear: null, full: null, shoppers: null }); }
      for (const h of v.me.land.holdings) h.weeksLeft = null;
      for (const o of v.land.offers) Object.assign(o, { units: null, worth: null, ask: null, product: null, grade: null, deposit: null, weeksLeft: null });
      expectSound(v as unknown as PlayerView);
    }
  });

  it('show what the server now says: costs, limits, default standing, what was put in', () => {
    const all = expectSound(rich), v = played[60], drawn = everything(v), usd = (x: number) => '$' + Math.round(x / 100).toLocaleString('en-US');
    for (const f of v.me.facilities) {
      const html = drawn[`OPS building ${f.id} `];
      if (f.costs.sale !== null) expect(html).toContain(usd(f.costs.sale));
      if (f.costs.automate !== null) expect(html).toContain(`the next level costs ${usd(f.costs.automate)}`);
      for (const cost of Object.values(f.costs.features)) if (cost !== null) expect(html).toContain(usd(cost));
    }
    expect(all['FUNDING ']).toContain('Credit for automations');
    expect(all['ME WEALTH']).toMatch(/tax-free|taxed on the way in/);
    expect(all['ME RESET']).toContain(usd(rich.me.founder.closing.entry.putIn));
    for (const h of rich.me.founder.investing.held.shares) expect(all[`ME WEALTH share${h.key}`]).toContain(usd(h.cost));
    const late = structuredClone(rich), s = late.me.funding.standing as unknown as Record<string, unknown>, text = () => words(draw(createElement(Funding, { v: late, notes: true })));
    Object.assign(s, { inDefault: false, overdraftWeeks: 1, cureWeeks: 0 }); expect(text()).toContain('Default in ');
    Object.assign(s, { inDefault: true, defaultWeeks: 1, cureWeeks: 0 }); expect(text()).toContain('Company closes in ');
    Object.assign(s, { inDefault: true, cureWeeks: 2 }); expect(text()).toContain('Recovering from default.');
    // The loan of an absence: nothing is paid in its first weeks.
    const loan = (weeks: number): string => { late.me.funding.borrowed = [{ kind: 'absenceLoan', owed: 100_000_00, rate: 0.07, weeksLeft: 95 + weeks, capped: true, next: { amount: 1_100_00, principal: 1_000_00, weeks }, overdue: null }]; return text(); };
    expect(loan(4)).toMatch(/Government absence loan.*in 4 wk/); expect(loan(4)).not.toContain('each wk'); expect(loan(1)).toMatch(/Government absence loan.*each wk/);
  });
  it('draw before the catalog has come, with ids for names', () => {
    setCatalog(null);
    try { for (const v of [rich, played[60]]) { const all = expectSound(v); expect(all['OPS SITES']).toContain(v.me.facilities[0].recipe); } }
    finally { setCatalog(catalog); }
  });

  it('do nothing by themselves: money, ownership and everything physical go through a window', () => {
    const all = everything(rich);
    // Without the server's answer the one button that spends money stays off.
    for (const [, attributes, label] of all['OPS BUILD M17'].matchAll(/<button([^>]*class="btn go"[^>]*)>([^<]*)/g)) expect(attributes, label).toContain('disabled');
    for (const [name, html] of Object.entries(all)) if (!name.startsWith('OPS')) expect(html.includes('role="dialog"'), name).toBe(false);
    for (const label of ['BORROW', 'REPAY', 'ISSUE BOND', 'DIVIDEND', 'BUY BACK', 'PUT CASH IN']) expect(all['FUNDING ']).toContain(`>${label}</button>`);
    expect(Object.values(all).join('')).not.toMatch(/comes? with (a later|the next) update/);
  });

  it('open a company\'s figures only where the app has such a page', () => {
    const key = rich.me.founder.investing.companies.find((c) => c.key !== rich.me.company.id)!.key, panel = (o: object) => /<button class="more way-in"[^>]*>/.exec(draw(createElement(Me, { v: rich, notes: true, start: 'INVEST', chosen: `s${key}`, ...o })))![0];
    expect(panel({})).toContain('disabled');
    expect(panel({ openCompany: () => {} })).not.toContain('disabled');
  });
});

describe('what the screens know by themselves', () => {
  it('knows the one product without a quality, which the catalog does not mark', () => {
    expect(ALL_PRODUCT_IDS.filter((id) => !graded(id))).toEqual(ALL_PRODUCT_IDS.filter((id) => RECIPES[id].qualityModel === 'QUALITYLESS_CAPACITY'));
  });
  it('tells the goods on a store\'s shelves from what the store runs on', () => {
    for (const store of STORE_RECIPES) expect(shelfOf(store)).toEqual(merchOf(store));
  });
  it('names the period that the results are over, as the calendar does', () => {
    for (const tick of [0, 3, 4, 13, 50, 97]) {
      const v = { tick } as PlayerView, end = Math.floor(tick / 4) * 4, d = E.dateOf(Math.max(1, end)), month = F.MONTHS[d.month - 1];
      expect([periodLabel(v, 'month'), periodLabel(v, 'quarter'), periodLabel(v, 'year')]).toEqual([end < 4 ? 'to date' : `${month} Y${d.year}`, end < 12 ? 'to date' : `Q${d.season + 1} Y${d.year}`, end < 48 ? 'to date' : `Y${d.year}`]);
      if (tick) expect(F.monthYear(tick).toUpperCase()).toBe(`${F.MONTHS[E.dateOf(tick).month - 1]} Y${E.dateOf(tick).year}`);
    }
  });
  it('writes figures as the sandbox does, and a missing one as n/a', () => {
    expect([F.usd(396_600_49), F.usd(-5, true), F.qty(12_500), F.qty(1_250_400), F.fewShares(50), F.fewShares(12_345_678_000), F.manyShares(1000), F.partText(0.0001), F.timeLeft(47), F.timeLeft(72), F.briefName('Old Mill, Inc.'), F.area(0.25)])
      .toEqual(['$396,600', '$0', '12.5', '1,250', '<0.1', '12.3M', '1 share', '<0.1%', '47 wk', '1.5 yr', 'Old Mill', '0.25']);
    for (const f of [F.usd, F.qty, F.fewShares, F.partText, F.timeLeft, F.area]) expect(f(null)).toBe('n/a');
  });
});
