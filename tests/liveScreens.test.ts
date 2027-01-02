/** The figure screens of the live app, drawn from views that the real server code makes: FIN, MKTS and the company page. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { Brief as SandboxBrief } from '../src/app/App.tsx';
import { GLOSSARY as SANDBOX_GLOSSARY } from '../src/app/glossary.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import type { Client } from '../src/live/client.ts';
import { createClient, LiveError } from '../src/live/client.ts';
import { industryName, setCatalog } from '../src/live/catalog.ts';
import { lastClose, monthOf, monthYear } from '../src/live/figures.tsx';
import { GLOSSARY } from '../src/live/glossary.ts';
import { CompanyPage, LineNote, noteOf, sayStatements, StatementTab } from '../src/live/screens/Company.tsx';
import { Fin, LinePanel, partsOf, periodOf } from '../src/live/screens/Fin.tsx';
import type { Jump } from '../src/live/screens/Fin.tsx';
import { INDUSTRIES } from '../src/live/screens/look.ts';
import { Brief } from '../src/live/Brief.tsx';
import { Facility } from '../src/live/screens/Facility.tsx';
import { placeOf } from '../src/live/notice.ts';
import type { Notice } from '../src/live/notice.ts';
import { Mkts } from '../src/live/screens/Mkts.tsx';
import * as screens from '../src/live/screens/Mkts.tsx';
import type { CompanyStatements, PlayerView } from '../src/live/types.ts';
import type { Prefs } from '../src/live/ui.tsx';
import { catalogOf } from '../src/server/catalog.ts';
import { companyStatements, playerView } from '../src/server/views/index.ts';
import { fresh } from './orderCases.ts';

const PREFS: Prefs = { exact: false, notes: true, devAccount: '', devIn: false, remember: false }, client = {} as Client, nothing = (): void => {};
/** As it arrives: what JSON cannot carry is gone. */
const sent = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const textOf = (html: string): string => html.replace(/<[^>]*>/g, '\n').replaceAll('&#x27;', "'").replaceAll('&amp;', '&').replace(/\n+/g, '\n');
const shown = (what: Parameters<typeof renderToStaticMarkup>[0], where: string): string => {
  const html = renderToStaticMarkup(what), text = textOf(html);
  expect(text, where).not.toMatch(/\bNaN\b|\bundefined\b|\bnull\b|Infinity|\[object/);
  expect(html, where).not.toMatch(/NaN|undefined|\[object/);
  return text;
};
const fin = (v: PlayerView, prefs: Partial<Prefs> = {}): string => shown(createElement(Fin, { v, prefs: { ...PREFS, ...prefs }, setPrefs: nothing }), JSON.stringify(prefs));
const mkts = (v: PlayerView, start: 'PRICES' | 'CITIES' | 'RIVALS' | 'FREIGHT'): string => shown(createElement(Mkts, { v, prefs: PREFS, setPrefs: nothing, client, start }), start);
const page = (v: PlayerView, id: string, prefs: Partial<Prefs> = {}): string => shown(createElement(CompanyPage, { v, id, from: 'RIVALS', back: nothing, prefs: { ...PREFS, ...prefs }, setPrefs: nothing, client }), id);

const linePanel = (v: PlayerView, line: string, by: 'building' | 'product', go: (to: Jump) => void) => LinePanel({ line, by, parts: partsOf(v, line, 'month', by, periodOf(v, 'month', 'prior')), setBy: nothing, go, onClose: nothing });
/** Every screen and sub-tab, every panel a row can open, and every company's page both ways. */
function everything(v: PlayerView): void {
  for (const tab of ['IS', 'BS', 'CF', 'FUNDING', 'TAX']) for (const report of ['month', 'quarter', 'year'] as const) for (const versus of ['prior', 't12m', 'yoy'] as const) fin(v, { fin: tab, report, versus });
  for (const line of Object.keys(GLOSSARY)) for (const partsBy of ['building', 'product'] as const) for (const report of ['month', 'quarter', 'year'] as const) shown(createElement(Fin, { v, prefs: { ...PREFS, partsBy, report }, setPrefs: nothing, first: line }), line);
  for (const tab of ['PRICES', 'CITIES', 'RIVALS', 'FREIGHT'] as const) mkts(v, tab);
  for (const id of ALL_PRODUCT_IDS) shown(createElement(screens.Prices, { v, open: nothing, first: id }), id);
  for (const c of v.cities) shown(createElement(screens.Cities, { v, first: c.id }), c.name);
  for (const r of v.freight.routes) shown(createElement(screens.Freight, { v, open: nothing, first: `${r.a}:${r.b}` }), `${r.a}:${r.b}`);
  for (const c of v.companies) for (const figures of ['total', 'share'] as const) page(v, c.id, { figures });
  expect(page(v, 'nobody')).toContain('This company no longer exists.');
}

/** A founder with a shop's worth of buildings next to the computer-run companies, at week 4 and at week 60. */
let game: GameState;
const at: Record<number, PlayerView> = {};
beforeAll(() => {
  setCatalog(sent(catalogOf(E.worldOf(E.newGame(1)))));
  game = E.upgradeSave(E.newGame(5, { personalCash: 60_000_000_00, injection: 30_000_000_00, spans: 200 }));
  E.refreshPrices(game);
  at[0] = sent(playerView(game));
  for (const id of ['M17', 'E3', 'F18'] as const) expect(E.build(game, id, 0)).toBeNull();
  for (const f of game.facilities) if (f.machines) expect(E.setMachineWant(game, f.id, Math.min(2, E.machineRoom(f)))).toBeNull();
  for (const week of [4, 60]) { E.advance(game, week - game.tick); at[week] = sent(playerView(game)); }
}, 120_000);

describe('the figure screens', () => {
  it.each([0, 4, 60])('draw every part at week %i', (week) => { everything(at[week]); });
  it('draw a company that has built nothing, at weeks 4 and 60', () => {
    const s = E.upgradeSave(E.newGame(1));
    for (const week of [4, 60]) { E.advance(s, week - s.tick); const v = sent(playerView(s)); expect(v.me.facilities).toHaveLength(0); everything(v); }
  });
  it('draw a small world whose founder has everything: bonds, land, a port and a lane', () => { everything(sent(playerView(fresh({ args: () => [] })))); });
  it('show our research on the page of a building only where it counts', () => {
    const v = sent(at[60]), [a, b] = v.me.facilities, page = (f: typeof a): string => shown(createElement(Facility, { v, f, back: nothing }), f.recipe);
    expect(page(a) + page(b)).not.toMatch(/research/i);
    v.me.research = { [a.recipe]: { quality: 40, weight: 0.1, share: 0, history: [] } };
    expect(page(a)).toMatch(/Research\nour research on this product · 10% of its quality\n0% of all research on it last week was ours\n40\nof 100\n/);
    expect(page(b)).not.toMatch(/research/i);
  });
  it('say that a building without machines is waiting for them, not that it has 0 Employees', () => {
    const v = sent(at[60]), [a] = v.me.facilities, page = (f: typeof a): string => shown(createElement(Facility, { v, f, back: nothing }), f.recipe);
    expect(page(a)).not.toMatch(/waiting for machines/);
    expect(page({ ...a, waitsForMachines: true, staffPct: 0, employees: 0 })).toMatch(/Employees\nNobody is hired until it holds machines\.[^\n]*\nwaiting for machines/);
  });
  it('draw before the catalog has come', () => { const known = sent(catalogOf(E.worldOf(E.newGame(1)))); setCatalog(null); try { everything(at[60]); } finally { setCatalog(known); } });
  it('draw a view whose optional parts are null', () => {
    const v = sent(at[60]), m = v.me.money;
    Object.assign(m, { cashLastWeek: null, returnOnCapital: null, tax: { accrued: null, due: null, graceWeeksLeft: 0, loan: null, loanWeeksLeft: 0 }, creditLimit: null });
    for (const p of ['month', 'quarter', 'year'] as const) m.statements[p] = { current: null, prior: null, yearAgo: null };
    for (const c of v.cities) Object.assign(c, { economy: null, climate: null });
    for (const p of Object.values(v.market.products)) Object.assign(p, { price: null, history: [null, null], cityPrices: null, volume: null, shelfPrice: null, computerMakers: { made: false }, lastMonth: null });
    for (const x of Object.values(v.market.finds)) Object.assign(x, { size: null, grade: null });
    v.freight = { ...v.freight, lastWeek: null, index: null, publicPrice: null } as unknown as PlayerView['freight'];
    v.companies.forEach((c, n) => Object.assign(c, n % 3 === 0 ? { name: null, rating: null, industry: null, mainCity: null, ageWeeks: null, marketShare: null, unitShare: null, summary: null }
      : n % 3 === 1 ? { rating: null, marketShare: null, unitShare: null, summary: { ...c.summary, current: null, prior: null, months: [], priceNow: null, sharesNow: null } }
      : { summary: { ...c.summary, prior: null, months: [], priceNow: null, current: c.summary?.current && { ...c.summary.current, revenue: null, ebitda: null, netIncome: null, debt: null, totalAssets: null, rating: null, price: null } } }));
    everything(v);
  });

  it('show our own statements, with the change from the period before', () => {
    const v = at[60], { current, prior } = v.me.money.statements.month, text = fin(v);
    for (const part of ['Income statement · current', 'Cost of goods sold', 'Net income', 'FEB Y2', 'FUNDING']) expect(text).toContain(part);
    expect(current!.income.revenue).toBeGreaterThan(0);
    expect(prior!.toTick).toBe(56);
    expect(fin(v, { report: 'year' })).toContain('No comparison period yet for this choice.');
    expect(fin(v, { versus: 't12m' })).toContain('Last 12M');
    expect(fin(at[0])).toContain('Income statement · to date');
    const owing = (due: number): PlayerView => ({ ...v, me: { ...v.me, money: { ...v.me.money, tax: { ...v.me.money.tax, due } } } });
    expect(fin(owing(12_345_00), { fin: 'TAX' })).toContain('PAY TAXES · $12,345');
    expect(renderToStaticMarkup(createElement(Fin, { v: owing(0), prefs: { ...PREFS, fin: 'TAX' }, setPrefs: nothing }))).toMatch(/<button[^>]*disabled=""[^>]*>PAY TAXES</);
    const funding = fin(v, { fin: 'FUNDING' });
    expect(funding).toContain('Money borrowed');
    expect(funding).not.toContain('Income statement');
    expect(funding.trim().split('\n').slice(-5)).toEqual(['IS', 'BS', 'CF', 'FUNDING', 'TAX']);
  });
  it('say of a product whether a computer-run company makes it, and nothing of one that may follow', () => {
    const v = sent(at[60]), panel = (made: boolean): string => { v.market.products.M17.computerMakers = { made }; return shown(createElement(screens.Prices, { v, open: nothing, first: 'M17' }), 'M17'); };
    expect(panel(false)).toMatch(/Rivals\nNo computer-run company makes it yet\n/);
    expect(panel(true)).not.toContain('No computer-run company');
  });
  it('say what a statement line is made of, from the results of the buildings', () => {
    const text = shown(createElement(Fin, { v: at[60], prefs: PREFS, setPrefs: nothing, first: 'Wages' }), 'Wages');
    expect(text).toContain('What makes up Wages');
    expect(text).toContain(`${RECIPES.M17.facilityName} L1`);
  });
  it('lead from a part of a line to the building, the product or the page it is about', () => {
    const went: unknown[] = [], v = sent(playerView(fresh({ args: () => [] }))), tap = (line: string, partsBy: 'building' | 'product', n = 0): void => {
      let to: (() => void) | undefined, seen = 0;
      const look = (x: unknown): void => { if (Array.isArray(x)) return x.forEach(look); const e = x as { type?: unknown; props?: { className?: string; onClick?: () => void; children?: unknown } } | null; if (!e || typeof e !== 'object' || !e.props) return; if (e.type === 'button' && e.props.className === 'drv' && seen++ === n) to = e.props.onClick; look(e.props.children); };
      look(linePanel(v, line, partsBy, (x) => went.push(x))); expect(to, line).toBeDefined(); to!();
    };
    tap('Revenue', 'building'); tap('Revenue', 'product'); tap('Inventory', 'building'); tap('Credit line', 'building');
    expect(went).toEqual([{ site: expect.any(Number) }, { product: expect.any(String) }, { ops: 'STOCK' }, { fin: 'FUNDING' }]);
    expect(v.me.facilities.map((f) => f.id)).toContain((went[0] as { site: number }).site); expect(v.market.products).toHaveProperty((went[1] as { product: string }).product);
    // And the place opens there.
    expect(shown(createElement(Mkts, { v, prefs: PREFS, setPrefs: nothing, client, product: 'M17' }), 'M17')).toContain('Made from');
    const ranged = { ...v, market: { ...v.market, products: { ...v.market.products, F18: { ...v.market.products.F18, cityRange: { low: 410, high: 485 } } } } }; // for a wide page only
    expect(shown(createElement(Mkts, { v: ranged, prefs: PREFS, setPrefs: nothing, client, product: 'F18' }), 'F18')).not.toMatch(/City low|\$4\.10|We bought/);
  });
  it('show the switch for notes only where there are notes, and hide them all with it', () => {
    const v = at[60], read = "CFO'S READ";
    for (const tab of ['IS', 'BS', 'CF']) { expect(fin(v, { fin: tab }).includes('EXEC NOTES'), tab).toBe(tab === 'IS'); expect(fin(v, { fin: tab }).includes(read), tab).toBe(tab === 'IS'); expect(fin(v, { fin: tab, notes: false }), tab).not.toContain(read); }
    const brief = (notes: boolean): string => shown(createElement(Brief, { v, prefs: { ...PREFS, notes }, setPrefs: nothing }), 'BRIEF');
    expect(brief(true)).toContain(read); expect(brief(false)).toContain('EXEC NOTES'); expect(brief(false)).not.toContain(read);
  });
  it('say the first notice of the brief as it is written, and count machines in whole ones unless there is a part', () => {
    expect([4, 4.0002, 3.9999, 0.5, 3.96, 7.985, 6.25].map(E.machinesSaid)).toEqual(['4', '4', '4', '0.5', '3.96', '7.99', '6.3']);
    for (const [have, said] of [[1.0002, '1'], [1.5, '1.5']] as const) {
      const s = fresh({ args: () => [] }), f = s.facilities.find((x) => x.recipe === 'M17')!, text = (): string => s.exceptions.find((e) => e.facilityId === f.id && / of \d+ machines$/.test(e.text))!.text;
      f.machines = [{ n: have, q: 60, v: 0 } as never]; f.machineWant = have; E.advanceTick(s);
      expect(text()).toMatch(new RegExp(` has ${said} of \\d+ machines$`));
      const lab = { ...s.exceptions[0], text: 'R&D Lab has 4 of 8 machines' }; s.exceptions = [lab];
      expect(shown(createElement(Brief, { v: sent(playerView(s)), prefs: PREFS, setPrefs: nothing }), 'BRIEF')).toContain('First: R&D Lab has 4 of 8 machines.');
      expect(shown(createElement(SandboxBrief, { s, ui: { notes: true, report: 4, versus: 'prior', fin: 'IS', ops: 'SITES', cmpReport: 4, cmpSites: [] }, setUi: nothing, open: nothing, go: nothing }), 'BRIEF')).toContain('First: R&D Lab has 4 of 8 machines.');
    }
  });
  it('lead from a line of the brief to the place where it can be put right, as in the sandbox', () => {
    const v = at[60], f = v.me.facilities[0].id, to = (e: object) => placeOf(v, { level: 'warn', role: 'COO', note: '', text: '', ...e } as Notice);
    expect(to({ text: 'Out of inputs', facilityId: f })).toEqual({ site: f }); expect(to({ text: 'Was sold', facilityId: 9999 })).toEqual({ ops: 'PRICES' });
    expect(to({ role: 'CFO', text: 'Buying cut by $4,000' })).toEqual({ fin: 'FUNDING', row: 'auto' }); expect(to({ role: 'CFO', text: 'Income tax is due' })).toEqual({ fin: 'TAX' }); expect(to({ role: 'CFO', text: 'Sold $100,000 of bonds' })).toEqual({ fin: 'FUNDING' });
    expect(to({ role: 'CPO', text: 'Ran out, and the target was too low' })).toEqual({ ops: 'STOCK' }); expect(to({ text: 'Idle land in Port' })).toEqual({ ops: 'LAND' }); expect(to({ role: 'CPO', text: 'No buyer for steel' })).toEqual({ ops: 'PRICES' });
    for (const x of Object.values(at)) if (x.me.notices.length) { const html = renderToStaticMarkup(createElement(Brief, { v: x, prefs: PREFS, setPrefs: nothing, open: nothing })); expect(html.match(/<button class="xrow whole"/g)).toHaveLength(x.me.notices.length); for (const e of x.me.notices) expect(['site', 'ops', 'fin']).toContain(Object.keys(placeOf(x, e))[0]); }
  });
  it('have buttons for the industries that do not read like a tab', () => {
    expect(INDUSTRIES.map(([id]) => id).sort()).toEqual([...new Set(ALL_PRODUCT_IDS.map((id) => RECIPES[id].domain as string))].sort());
    for (const [, label] of INDUSTRIES) expect(['BRIEF', 'OPS', 'MKTS', 'FIN', 'ME']).not.toContain(label);
    expect(INDUSTRIES.find(([id]) => id === 'FINANCIAL_SERVICES')![1]).toBe(industryName('FINANCIAL_SERVICES').toUpperCase());
  });
  it('take what the owners were paid out of the books exactly', () => {
    const s = fresh({ args: () => [] }), before = s.ledger.dividends;
    E.advance(s, 4 - (s.tick % 4));
    const paid = s.ledger.dividends, retained = E.sinceStart(s).balance.retained;
    expect(E.payDividend(s, 1_000_00)).toBeNull();
    expect(E.sinceStart(s).balance.retained - retained).toBe(-(s.ledger.dividends - paid));
    expect(paid).toBeGreaterThanOrEqual(before);
  });
});

describe('the company page', () => {
  const listed = (v: PlayerView) => v.companies.filter((c) => c.listed && c.summary?.current);
  it('works out the same ratios as the sandbox', () => {
    const v = at[60];
    expect(listed(v).length).toBeGreaterThan(3);
    for (const c of listed(v)) {
      const own = E.companySummary(game, c.id)!, b = own.books!, text = page(v, c.id), one = (x: number): string => x.toFixed(1);
      expect(text, c.id).toContain(`\n${b.balance.debt === 0 ? 'no debt' : b.debtToEbitda.now === null ? 'no EBITDA' : `${one(b.debtToEbitda.now)}x`}\n`);
      // The live app works from the share price in whole cents, so the last digit of a high P/E may differ by that rounding.
      const pe = own.market!.priceToEarnings.now, cents = own.market!.price.now;
      if (pe !== null) expect(Math.abs(Number(/\nP\/E\n([\d.]+)\n/.exec(text)?.[1]) - pe), c.id).toBeLessThanOrEqual(0.05 + (pe * 0.5) / cents! + 1e-9);
      expect(text, c.id).toContain(`\nYield\n${one((own.market!.dividendYield.now ?? 0) * 100)}%\n`);
      expect(text, c.id).not.toContain('next update');
      expect(text, c.id).toContain('in Mar Y2');
      const each = (b.perShare.revenue / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      expect(page(v, c.id, { figures: 'share' }), c.id).toContain(`\n$${each}\n`);
    }
  });
  it('says what a company that is not listed keeps to itself', () => { expect(page(at[60], at[60].me.company.id)).toContain('Private company: statements are not published.'); });
  it('says more of a private rival only where the server does', () => {
    const v = sent(at[60]), c = v.companies.find((x) => x.listed)!;
    Object.assign(c, { listed: false, kind: 'human', products: null, cities: null, mainCity: null, marketShare: null, marketShareBefore: null, unitShare: null, summary: null, rating: null });
    const bare = page(v, c.id); expect(bare).toContain('\nBooks\nHidden\n'); expect(bare).toContain('Its credit rating shows only while it has bonds on offer or not yet paid back.'); expect(bare).not.toMatch(/Rating\n|Market share\n|none yet/);
    c.rating = { grade: 'BB', provisional: false }; expect(page(v, c.id)).toContain('\nRating\nBB\nhas bonds\n'); expect(mkts(v, 'RIVALS')).toContain(`\n${c.name} \nBB\n`);
  });
  it('reads our own home city and market share where only we see them', () => {
    const v = sent(at[60]), us = v.me.company.id, city = v.cities[v.cities.length - 1]; expect(v.companies.find((c) => c.id === us)).toMatchObject({ mainCity: null, unitShare: null });
    v.me.about = { ...v.me.about, mainCity: city.id, unitShare: { M17: { share: 0.123, was: 0.11 }, F18: { share: 0.3, was: 0.2 } }, rough: ['F18'], roughBefore: [] };
    const text = page(v, us); expect(text).toContain(`\nCity\n${city.name}\nhome city\n`); expect(text).toContain('\n12.3%\n+1.3 pt\n'); expect(text).toContain('\n~30%\n–\n'); expect(text).toContain('~ means about. Too few private companies sell such a product');
    // Once listed, the list has figures for everybody, and ours are still the better ones.
    const listed = v.companies.find((c) => c.listed && c.summary?.current)!, own = v.companies.findIndex((c) => c.id === us); v.companies[own] = { ...listed, id: us, unitShare: { M17: { share: 0.1, was: 0.1 } } };
    expect(page(v, us)).toContain('\n12.3%\n');
  });
  it('marks the parts of a listed company that the server gives in tenths', () => {
    const v = sent(at[60]), c = v.companies.find((x) => x.listed && x.summary?.current)!, id = 'M17', row = (share: number, was: number | null) => ({ company: { id: c.id, name: c.name! }, units: null, share, was, avgPrice: 100 });
    c.unitShare = { [id]: { share: 0.6, was: 0.5 } }; v.market.products[id].lastMonth = { toTick: 60, units: null, rough: true, roughBefore: true, rows: [row(0.6, 0.5)] };
    expect(page(v, c.id)).toContain('\n~60%\n–\n');
    // The month before was in tenths and this one is not: the two cannot be compared.
    c.unitShare = { [id]: { share: 0.634, was: 0.5 } }; v.market.products[id].lastMonth = { toTick: 60, units: 1, rough: false, roughBefore: true, rows: [row(0.634, 0.5)] };
    expect(page(v, c.id)).toContain('\n63.4%\n–\n'); expect(page(v, c.id)).toContain('No change is shown where too few private companies sold the product the month before.'); expect(page(v, c.id)).not.toContain('~ means about');
    // An exact part that happens to be a whole tenth is compared.
    v.market.products[id].lastMonth!.roughBefore = false; expect(page(v, c.id)).toContain('\n63.4%\n+13.4 pt\n'); expect(page(v, c.id)).not.toContain('No change is shown');
  });
  it('says once why the room of ports and airfields is not exact, and that ours are among them', () => {
    const v = sent(at[60]), c = v.cities[0], NOTE = '~ means about. Where a private company runs the only one, or one of two, its size is not public.';
    for (const x of v.cities) for (const t of Object.values(x.terminals)) Object.assign(t, { cityRoom: 100_000, cityUsed: 50_000, companyRoom: 0, companyUsed: 0, rough: false });
    const freight = (): string => textOf(renderToStaticMarkup(createElement(screens.Freight, { v, open: nothing }))), city = (): string => textOf(renderToStaticMarkup(createElement(screens.Cities, { v, first: c.id })));
    v.me.freight.terminals = []; expect(freight()).not.toContain('~'); expect(city()).not.toContain('~');
    Object.assign(c.terminals.airport!, { companyRoom: null, companyUsed: null, rough: true });
    for (const text of [freight(), city()]) { expect(text.split(NOTE)).toHaveLength(2); expect(text).toContain('~50% full'); expect(text).not.toMatch(/null|NaN/); }
    expect(freight()).toContain('\nsome\nprivate\n'); expect(city()).toContain('privately owned ones too');
    v.me.freight.terminals = [{ ...at[60].me.freight.terminals[0], id: 1, kind: 'airport', city: c.id, level: 1, room: 250_000, staff: 1, crew: 1 }] as never;
    expect(freight()).toContain('\nsome\nours included\n'); expect(city()).toContain('companies run some too, ours among them');
  });
  it('puts all private sellers in one last row that opens nothing', () => {
    const v = sent(at[60]), id = 'M17', listed = v.companies.find((c) => c.listed)!, panel = (rough: boolean): string => {
      v.me.about = { ...v.me.about, unitShare: {}, rough: [], roughBefore: [] };
      v.market.products[id].lastMonth = { toTick: 60, units: rough ? null : 900, rough, roughBefore: false, rows: [{ company: { id: listed.id, name: listed.name! }, units: rough ? null : 500, share: rough ? 0.6 : 0.56, was: null, avgPrice: 100 }, { company: null, units: rough ? null : 400, share: rough ? 0.4 : 0.44, was: null, avgPrice: rough ? null : 120 }] };
      const html = renderToStaticMarkup(createElement(screens.Prices, { v, open: nothing, first: id })); return html.slice(html.indexOf('who-sold'), html.indexOf('>About<'));
    };
    for (const rough of [true, false]) {
      const html = panel(rough), rows = html.split('<tr').slice(2); expect(rows).toHaveLength(2); expect(rows[0]).toContain('class="tap"'); expect(rows[1]).toContain('Private companies'); expect(rows[1]).not.toMatch(/tap|tabindex/i);
      expect(textOf(rows[1])).toContain(rough ? '\n~40%\n–\n–\n' : '\n44.0%\n–\n$1.20\n'); expect(html.includes('Too few private companies sell this to show exact figures.')).toBe(rough);
    }
  });
  it('a lane of a private company has no name and leads nowhere', () => {
    const v = sent(at[60]), c = v.companies.find((x) => x.listed)!; v.me.freight.lanes = [];
    v.freight.lanes = [{ id: 901, mode: 'air', a: 0, b: 1, level: 2, owner: null, room: 5 }, { id: 902, mode: 'air', a: 0, b: 1, level: 3, owner: { id: c.id, name: c.name! }, room: 5 }] as never;
    const html = renderToStaticMarkup(createElement(screens.Freight, { v, open: nothing })), rows = html.slice(html.lastIndexOf('<tbody>')).split('<tr').slice(1); expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('privately owned · level 2'); expect(rows[0]).not.toMatch(/tap|tabindex/i); expect(rows[1]).toContain(`${c.name} · level 3`); expect(rows[1]).toContain('class="tap"');
  });
  it('draws the full statements once the server sends them', () => {
    const v = at[60];
    for (const c of listed(v)) {
      const st = sent(companyStatements(E.worldOf(game), game, c.id)) as CompanyStatements, s = c.summary!, now = s.current!;
      for (const [whole, year] of [[true, st.statements.year!], [false, { current: null, prior: null, yearAgo: null }]] as const) for (const tab of ['INCOME', 'BALANCE', 'CASH FLOW'] as const) {
        const text = shown(createElement(StatementTab, { tab, st: { ...st, statements: { ...st.statements, year } }, s, b: { now, before: s.prior, priorYear: s.prior, young: !whole, sinceFounding: false } }), `${c.id} ${tab}`);
        if (tab === 'INCOME') expect(text).toContain(`\nRevenue\n$${Math.round(st.statements.month!.current!.income.revenue / 100).toLocaleString('en-US')}\n`);
      }
    }
  });
  it('explains every line of a statement as FIN does', () => {
    const v = at[60], c = listed(v)[0], st = sent(companyStatements(E.worldOf(game), game, c.id)) as CompanyStatements, s = c.summary!, b = { now: s.current!, before: s.prior, priorYear: s.prior, young: false, sinceFounding: false };
    for (const tab of ['INCOME', 'BALANCE', 'CASH FLOW'] as const) {
      const html = renderToStaticMarkup(createElement(StatementTab, { tab, st, s, b, line: tab === 'INCOME' ? 'Net profit' : null, explain: nothing })), rows = html.match(/<tr[^>]*><th scope="row"/g)!;
      expect(rows.length, tab).toBeGreaterThan(3); for (const row of rows) expect(row, tab).toContain('tap'); if (tab === 'INCOME') expect(html).toMatch(/<tr class="tap sel b"/);
    }
    expect([noteOf('Net profit'), noteOf('Operating profit'), noteOf('Bonds and interest')]).toEqual([GLOSSARY['Net income'], GLOSSARY['Operating profit (EBIT)'], GLOSSARY['Bonds and interest owed']]);
    for (const line of ['Income from bonds held', 'Surveys and finds', 'Paid above asset value', 'Takeover loan', 'Government absence loan', 'Bonds of other companies', 'Freight']) expect(noteOf(line), line).toBeTruthy();
    expect(shown(createElement(LineNote, { line: 'Net profit', onClose: nothing }), 'note')).toContain(GLOSSARY['Net income']);
  });
  it('asks for the statements by the company, and says in a plain sentence why there are none', async () => {
    const asked: string[] = [], answer = (status: number, body: unknown) => createClient({ base: 'http://game', fetch: (async (url: string) => { asked.push(url); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch });
    const refused = async (status: number, code: string, message: string) => sayStatements(await answer(status, { error: { code, message } }).statements('c2').then(() => null, (e: unknown) => e));
    expect(await refused(404, 'no_such_company', 'There is no such company')).toEqual({ said: 'This company is no longer in business, so it has no statements.', again: false });
    expect(await refused(403, 'statements_private', 'A private company does not publish its statements')).toEqual({ said: 'This company is private, so it does not publish its statements.', again: false });
    expect(await refused(500, 'internal', 'Something went wrong')).toEqual({ said: 'Something went wrong.', again: true });
    expect(await answer(200, { toTick: 4 }).statements('c/2')).toEqual({ toTick: 4 });
    expect([asked[0], asked.at(-1)]).toEqual(['http://game/companies/c2/statements', 'http://game/companies/c%2F2/statements']);
    await expect(answer(500, { error: { code: 'internal', message: 'Something went wrong' } }).statements('c2')).rejects.toBeInstanceOf(LiveError);
  });
});

describe('words and dates', () => {
  it('tells the months as the game does', () => {
    for (let tick = 1; tick < 120; tick++) { const { month, year } = E.dateOf(tick); expect(monthOf(tick)).toEqual({ month, year }); }
    expect(monthYear(60)).toBe('Mar Y2');
    for (const week of [0, 4, 60]) expect(lastClose(at[week])).toBe(week);
    expect(lastClose({ tick: 62, date: { week: 3 } } as PlayerView)).toBe(60);
  });
  it('explains each statement line as the sandbox does, without numbers of the rules', () => {
    const plain = (t: string): string => t.replace('spread over 20 years', 'spread over their life').replace('within 12 weeks', 'within the weeks of grace');
    expect(GLOSSARY).toMatchObject(Object.fromEntries(Object.entries(SANDBOX_GLOSSARY).map(([k, t]) => [k, plain(t)])));
    // And the lines that the sandbox leaves without a note.
    expect(Object.keys(GLOSSARY).filter((k) => !(k in SANDBOX_GLOSSARY))).toEqual(['Freight', 'Income from bonds held', 'Surveys and finds', 'Paid above asset value', 'Bonds of other companies', 'Takeover loan', 'Government absence loan', 'EBITDA', 'Profit per share', 'Dividends paid', 'Cash at the end']);
    for (const t of Object.values(GLOSSARY)) expect(t).not.toMatch(/\d/);
  });
});
