/** Labs and research on the screens of both apps: the parts they share (`src/research`), and the pages, lists and windows a lab stands in. */
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { CompanyResearch, LabPart, MakerLicences, MakerResearch, knownOf } from '../src/app/Research.tsx';
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { researchable, setCatalog, userName } from '../src/live/catalog.ts';
import type { Client } from '../src/live/client.ts';
import type { Item } from '../src/live/consequences.ts';
import { equipNow } from '../src/live/equip.ts';
import { buildLines, buildStrip, makesText } from '../src/live/physical.ts';
import { Build } from '../src/live/screens/Build.tsx';
import { ResearchSales } from '../src/live/screens/researchSale.tsx';
import { Facility } from '../src/live/screens/Facility.tsx';
import { Mkts } from '../src/live/screens/Mkts.tsx';
import { Ops } from '../src/live/screens/Ops.tsx';
import type { Order, PlayerView } from '../src/live/types.ts';
import { LabResearch, LicenceOffers, ProductPicker, ResearchList, ResearchPast, added, optionGroups, usedNotes } from '../src/research/parts.tsx';
import { catalogOf } from '../src/server/catalog.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import { playerView } from '../src/server/views/index.ts';
import { LAB } from './orderCases.ts';

const sent = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T, nothing = (): void => {};
const html = (x: ReactNode): string => renderToStaticMarkup(x), plain = (x: string): string => x.replace(/<[^>]+>/g, ' ').replaceAll('&#x27;', "'").replaceAll('&amp;', '&').replace(/\s+/g, ' ');
const text = (x: ReactNode): string => { const got = plain(html(x)); expect(got).not.toMatch(/NaN|undefined|\bnull\b|Infinity|\[object/); return got; };
const PREFS = { exact: false, notes: true, devAccount: '', devIn: false, remember: false };
const MADE: ProductId = 'M17', OTHER: ProductId = 'F5';

/** A company with a factory and a lab that has worked on the factory's product for some weeks. */
let s: GameState, v: PlayerView;
const labOf = (c: GameState) => c.facilities.find((f) => f.recipe === LAB)!;
beforeAll(() => {
  setCatalog(sent(catalogOf(E.worldOf(E.newGame(1)))) as never);
  s = E.upgradeSave(E.newGame(5, { personalCash: 60_000_000_00, injection: 30_000_000_00, spans: 400 })); E.refreshPrices(s);
  for (const id of [MADE, LAB]) { expect(E.build(s, id, 0)).toBeNull(); const f = s.facilities.at(-1)!; expect(E.setMachineWant(s, f.id, E.normalMachines(id, 1))).toBeNull(); }
  expect(E.setResearch(s, labOf(s).id, MADE)).toBeNull();
  E.advance(s, 14); v = sent(playerView(s));
}, 120_000);

describe('the shared parts', () => {
  it('offer what the company makes first, and everything else once under its building type', () => {
    const all = ALL_PRODUCT_IDS.filter(E.canResearch), groups = optionGroups(all, [MADE, LAB, 'E3'], E.productTree(), (id) => RECIPES[id as ProductId].name);
    expect(groups[0]).toEqual({ name: 'We make', products: [MADE] });
    expect(groups.flatMap((g) => g.products).sort()).toEqual([...all].sort());
    expect(groups.length).toBeGreaterThan(5); expect(groups.map((g) => g.name)).not.toContain('Other');
    expect(optionGroups(all, [], [], (id) => id).map((g) => g.name)).toEqual(['All products']); // before the tree has come
  });
  it('say small steps exactly and never a bare zero for what is added', () => expect([0.005, 0.0169, 0.25, 0, null].map(added)).toEqual(['+0.50', '+1.7', '+25', '+0.00', '–']));
  it('draw the past from the second week on', () => {
    const weeks = [{ tick: 1, own: 4, share: 90 }, { tick: 2, own: 9, share: 80 }];
    expect(html(createElement(ResearchPast, { weeks: weeks.slice(1) }))).toBe('');
    const got = html(createElement(ResearchPast, { weeks }));
    expect(got).toContain('Our research over the last 2 weeks: from 4 to 9 of 100'); expect(got).toContain('from 90% to 80%');
  });
  it('say that a lab without a product idles, and list nothing for a company without research', () => {
    expect(text(createElement(LabResearch, { product: null, known: null, perWeek: null }))).toContain('no product to research yet');
    expect(html(createElement(ResearchList, { rows: [], open: nothing }))).toBe('');
  });
  it('mark the product in the picker, with our research beside its name', () => {
    const got = html(createElement(ProductPicker, { groups: [{ name: 'We make', products: ['a', 'b'] }], value: 'b', pick: nothing, name: (id) => id.toUpperCase(), quality: (id) => (id === 'b' ? 40 : 0), none: 'None' }));
    expect(got).toMatch(/<option value="b" selected="">B · ours 40<\/option>/); expect(got).toContain('<option value="a">A</option>');
  });
});

describe('the sandbox', () => {
  it('shows on a lab what it works on and adds, and on the maker what that is worth to it', () => {
    const f = labOf(s), got = text(createElement(LabPart, { s, f, act: nothing, off: false }));
    expect(got).toContain(`Our research ${E.researchQuality(s, MADE)} of 100`); expect(got).toMatch(/It adds \+[\d.]+ a week Our share 100% last week/);
    expect(text(createElement(MakerResearch, { s, id: MADE, pct: (x) => `${Math.round(x * 100)}%` }))).toMatch(/Research our research on this product · \d+% of its quality · 100% of all research on it last week was ours/);
    expect(html(createElement(MakerResearch, { s, id: OTHER, pct: String }))).toBe('');
    expect(text(createElement(CompanyResearch, { s, act: () => {}, place: () => 'Here', open: nothing }))).toMatch(new RegExp(`Research as of last week .*${RECIPES[MADE].name}.* L1, Here`));
  });
  it('gives the figures that the server of the live game sends', () => {
    const { quality, share, history } = v.me.research[MADE];
    expect(sent(knownOf(s, MADE))).toEqual({ quality, share, history: history.map((x) => expect.objectContaining(x)) });
  });
});

describe('the live app', () => {
  const site = (id: string) => v.me.facilities.find((f) => f.recipe === id)!, page = (f = site(LAB), w = v): string => text(createElement(Facility, { v: w, f, back: nothing }));
  it('has research in place of output, price and sales on the page of a lab, and the rest as on any building', () => {
    const got = page();
    for (const has of ['Product to research', 'Our research', 'It adds', 'Cost ', 'Supplies', 'Employees', 'Machines', 'Pay stance', 'CHANGE PRODUCT', 'DIVEST']) expect(got, has).toContain(has);
    for (const no of ['Q out', 'Margin', 'Contrib', 'Inputs and output', ' ask', 'Past sales', 'market price', 'Stock targets', 'Inputs for one', 'lifts quality', 'osing money']) expect(got, no).not.toContain(no);
  });
  it('keeps the parts of a lab in one order, each in a box that the desktop layout can place', () => {
    const boxes = (f: PlayerView['me']['facilities'][number]): string[] => [...html(createElement(Facility, { v, f, back: nothing })).matchAll(/class="contents (fac[^"]*)"/g)].map((m) => m[1]);
    expect(boxes(site(LAB))).toEqual(['fac', 'fac-lab', 'fac-set', 'fac-io', 'fac-more', 'fac-up']); expect(boxes({ ...site(LAB), lab: { product: null, perWeek: null } })[0]).toBe('fac fac-none');
    expect(boxes(site(MADE))).toEqual(['fac', 'fac-set', 'fac-io', 'fac-more', 'fac-up']);
  });
  it('says when a lab has nothing to work on', () => {
    const f = { ...site(LAB), lab: { product: null, perWeek: null } };
    expect(page(f, { ...v, me: { ...v.me, facilities: v.me.facilities.map((x) => (x.id === f.id ? f : x)) } })).toContain('no product to research yet');
  });
  it('shows the weeks behind the research on the page of a maker', () => { const got = page(site(MADE)); expect(got).toContain('of all research on it last week was ours'); expect(got).toMatch(/Research · \d+ wk/); });
  it('lists the research of the company under its sites, and has no price for it', () => {
    const ops = (start: string): string => text(createElement(Ops, { v, start } as never));
    expect(ops('SITES')).toMatch(/Research as of last week/);
    expect(ops('PRICES')).not.toContain(RECIPES[LAB].name);
    expect(ops('STOCK')).toContain(userName(LAB));
  });
  it('has no market for research', () => {
    expect(v.market.products).not.toHaveProperty(LAB); expect(v.me.products).not.toHaveProperty(LAB);
    expect(text(createElement(Mkts, { v, prefs: PREFS, setPrefs: nothing, client: {} as Client, start: 'PRICES' } as never))).not.toMatch(/blueprint|\bResearch\b/i);
  });
  it('offers in the build sheet only what can be researched, and no return', () => {
    expect(researchable().sort()).toEqual(ALL_PRODUCT_IDS.filter(E.canResearch).sort()); expect(researchable().some((id) => isLab(id as ProductId))).toBe(false);
    const got = html(createElement(Build, { v, chosen: LAB, done: nothing } as never)); expect(got).toContain('aria-label="Product to research"'); expect(plain(got.slice(got.indexOf('What it researches')))).not.toMatch(/ROI|Want/);
    expect(makesText(LAB)).toMatch(/research/i);
  });
  it('says what a lab would cost and, with a product, add', () => {
    const ask = (args: object) => sent(runPreview(PREVIEWS.build, E.cloneWorld(s), { recipe: LAB, city: 0, ...args })) as never;
    const words = (items: Item[]): string => items.map((x) => ('label' in x ? `${x.label}: ${x.value}` : '')).join('\n'), o = { recipe: LAB, tenure: 'buy' as const, equip: true, credit: 0, load: v.me.company.load };
    const open = words(buildLines(ask({}), null, { ...o, research: null })), told = words(buildLines(ask({ researching: OTHER }), null, { ...o, research: OTHER }));
    for (const x of [open, told]) { expect(x).toMatch(/Costs in all, before tax: \$/); expect(x).not.toMatch(/Revenue|[Pp]rofit|[Rr]eturn|NaN|undefined/); }
    expect(open).toContain('choose a product'); expect(told).toMatch(new RegExp(`Adds to our research on .*: \\+[\\d.]+ a week`));
    for (const x of [buildStrip(ask({ researching: OTHER })), buildStrip(null, true)]) expect(x.map((c) => c[0])).toEqual(['Paid now', 'Takes', 'Costs', 'Research']);
  });
  it('sends the product to a new lab once the server shows the building', () => {
    const order = { id: 1, status: 'queued', name: 'build', args: {}, week: 7 } as unknown as Order, job = { order: 1, recipe: LAB, city: 0, want: 0, research: OTHER, had: [] };
    const idle = { ...v, me: { ...v.me, facilities: [{ ...site(LAB), id: 900, lab: { product: null, perWeek: null } }] } } as PlayerView;
    expect(equipNow([job], idle, [order]).ready).toEqual([{ order: 1, id: 900, research: OTHER }]);
    expect(equipNow([job], idle, [order, { ...order, id: 2, name: 'setResearch', args: { id: 900, product: OTHER } } as Order])).toEqual({ ready: [], left: [] });
  });
});

describe('licences on the screens of both apps', () => {
  /** Ours is the company with the lab; a second person makes the product with its research. */
  let us: GameState, them: GameState;
  beforeAll(() => {
    us = E.cloneWorld(s); expect(E.joinWorld(us, { name: 'Ben Works' })).toEqual(expect.any(Object)); them = E.humansOf(us).find((c) => c !== us)!;
    E.post(them.ledger, { cash: 30_000_000_00, paidIn: -30_000_000_00 }, them.cf, 'financing');
    expect(E.build(them, MADE, 0)).toBeNull(); expect(E.setMachineWant(them, them.facilities[0].id, E.normalMachines(MADE, 1))).toBeNull(); E.advance(us, 14);
    expect(E.setRoyalty(us, MADE, 5000)).toBeNull(); expect(E.setLicenceLimits(them, MADE, { maxRoyalty: 9000 })).toBeNull();
    E.advance(us, 1); expect(E.setRoyalty(us, MADE, 7000)).toBeNull(); E.assertSound(us);
  }, 120_000);
  const box = { act: nothing, off: false };
  const live = (c: GameState, id: number): string => { const w = sent(playerView(c)) as PlayerView; return text(createElement(Facility, { v: w, f: w.me.facilities.find((f) => f.id === id)!, back: nothing })); };
  it('a lab shows its royalty, what waits, and what the licences brought, but not who used them', () => {
    expect(us.royalties![MADE]!.week!.units).toBeGreaterThan(0);
    const got = text(createElement(LabPart, { s: us, f: labOf(us), ...box })), sentTo = live(us, labOf(us).id);
    for (const x of [got, sentTo]) { expect(x).toMatch(/Licenses to others .*Royalty for a license .*\$50\.00.* Covered .* Licensed .* Royalties /); expect(x).not.toContain('Ben Works'); }
    expect(got).toContain('$70.00');
    expect(text(createElement(CompanyResearch, { s: us, act: nothing, place: () => 'Here', open: nothing }))).toContain(`License for ${RECIPES[MADE].name}`);
  });
  it('a maker sees whose research it used, what it paid, its limits and the open offers', () => {
    for (const got of [text(createElement(MakerLicences, { s: them, id: MADE, ...box })), live(them, them.facilities[0].id)]) {
      expect(got).toMatch(/Research used last week/); expect(got).toMatch(/licensed/); expect(got).toContain(`from ${E.nameOf(us)} at $50.00`);
      expect(got).toMatch(/Highest royalty .*\$90\.00.*Lowest research quality/); expect(got).toContain('within our limits');
    }
    expect(html(createElement(MakerLicences, { s: them, id: OTHER, ...box }))).toBe('');
  });
  it('say why nothing was licensed, in the same words in both apps', () => {
    const c = E.cloneWorld(us), maker = E.humansOf(c).find((x) => x !== c)!, both = (x: GameState, el: typeof LabPart | typeof MakerLicences, p: object, id: number): string[] => [text(createElement(el as never, { s: x, ...p, ...box } as never)), live(x, id)];
    const made = (): string[] => both(maker, MakerLicences, { id: MADE }, maker.facilities[0].id), lab = (): string[] => both(c, LabPart, { f: labOf(c) }, labOf(c).id);
    for (const got of lab()) expect(got).not.toContain('no maker used our offer');
    expect(E.setLicenceLimits(maker, MADE, { maxRoyalty: 4999 })).toBeNull(); E.advance(c, 1);
    for (const got of made()) { expect(got).toContain('every offer that is good enough is over our highest royalty'); expect(got).toContain(`last used in week ${c.tick - 1}:`); }
    for (const got of lab()) { expect(got).toMatch(/No maker used our offer last week/); expect(got).not.toContain('Ben Works'); }
    delete c.policy[MADE]!.royalty;
    for (const got of made()) expect(got).toContain('no company offers a license on it any more');
  });
  it('an offer says why it is not used, and a week says when it was licensed in part or not at all', () => {
    const write = { money: (c: number) => `$${c / 100}`, price: (c: number) => `$${c / 100}`, units: (n: number) => String(n / 1000) };
    const at = (own: number, most: number | null, least: number | null): string => text(createElement(LicenceOffers, { offers: [{ name: 'Ann', quality: 50, royalty: 700 }], own, most, least, write }));
    for (const [own, most, least, why] of [[50, 900, null, 'no better than ours'], [10, null, null, 'we have set no highest royalty'], [10, 600, null, 'over our highest royalty'], [10, 900, 60, 'under our lowest quality'], [10, 700, 50, 'within our limits']] as const) expect(at(own, most, least)).toContain(why);
    const none = { last: null, total: { units: 0, paid: 0 } }, idle = { quality: 20, made: null, units: 0, paid: 0, from: [] };
    expect(usedNotes({ ...idle, ...none, why: 'tooDear' }, write)).toEqual(['owned · no license was used last week: every offer that is good enough is over our highest royalty']);
    expect(usedNotes({ ...idle, why: 'ended', last: { tick: 24, units: 9000, paid: 2700 }, total: { units: 180_000, paid: 54_000 } }, write)).toEqual(['owned · no license was used last week: no company offers a license on it any more', 'last used in week 24: 9 units for $27', 'in all 180 units made under licenses, for $540']);
    expect(usedNotes({ ...none, why: null, quality: 20, made: 9000, units: 4000, paid: 2800, from: [{ name: null, quality: 50, royalty: 700, units: 4000, paid: 2800 }] }, write).join()).toMatch(/licensed in part · 4 of 9.*\$28/);
  });
});

describe('research for sale on the screens of both apps', () => {
  it('lists what we ask, what others ask and the auctions, with our own bid, and keeps quiet without any', () => {
    const us = E.cloneWorld(s), ids: GameState[] = [];
    for (const name of ['Ann Works', 'Gone Works']) { expect(E.joinWorld(us, { name })).toEqual(expect.any(Object)); ids.push(E.humansOf(us).find((c) => E.nameOf(c) === name)!); }
    const [ann, gone] = ids, draw = (c: GameState): string[] => { const v = sent(playerView(c)) as PlayerView; return [text(createElement(CompanyResearch, { s: c, act: nothing, place: () => 'Here', open: nothing })), text(createElement(ResearchSales, { v }))]; };
    for (const got of draw(us)) { expect(got).toContain(`Sell research on ${RECIPES[MADE].name}`); expect(got).toContain('not for sale'); expect(got).toContain('No research on what we make or research is for sale now'); }
    us.research = { ...us.research, [MADE]: 0.2, [OTHER]: 0.9 }; ann.research = { [MADE]: 1 }; gone.research = { [MADE]: 0.6 }; E.resettleResearch(E.worldOf(us)); E.auctionResearch(gone, true);
    expect(E.offerResearch(ann, MADE, 400_000_00)).toBeNull(); expect(E.offerResearch(us, OTHER, 50_000_00)).toBeNull(); const lot = us.researchLots![0]; expect(E.bidResearch(us, lot.id, lot.least)).toBeNull();
    for (const got of draw(us)) { expect(got).toMatch(/from Ann Works 100 \$400/); expect(got).toMatch(/government auction · 4 wk left our bid \$[\d.,km]+ 60 \$[\d.,km]+ or more/); expect(got).toContain('$50.0k'); expect(got).not.toContain('Gone Works'); }
  });
});
