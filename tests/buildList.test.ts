/** The build list of both apps: building types that open on a tap and stay as they were left, and the search under them (`src/switching/parts.tsx`). */
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Build as SandboxBuild } from '../src/app/App.tsx';
import * as E from '../src/engine/index.ts';
import { setCatalog } from '../src/live/catalog.ts';
import type { Ask } from '../src/live/preview.ts';
import { Build as LiveBuild } from '../src/live/screens/Build.tsx';
import { Ops } from '../src/live/screens/Ops.tsx';
import type { Catalog, PlayerView } from '../src/live/types.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import { playerView } from '../src/server/views/index.ts';
import { ListSearch, TypeRow, highest, lowest, searched, useTypes } from '../src/switching/parts.tsx';

const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T, s = E.newGame(3), answers = new Map<string, unknown>();
// Nothing is asked while a page is only written out, so the server's answers are put in here.
vi.mock('../src/live/window.tsx', async (load) => ({
  ...(await load<object>()),
  useAsk: (ask: Ask<unknown> | null) => {
    const b = ask?.body as { preview: keyof typeof PREVIEWS; args: object } | undefined, key = JSON.stringify(b);
    if (b && !answers.has(key)) answers.set(key, plain(runPreview(PREVIEWS[b.preview] as never, E.cloneWorld(s), b.args as never)));
    return { figures: b ? answers.get(key) : null, refusal: null, error: null, current: true, retry: () => {} };
  },
}));
let v: PlayerView;
beforeAll(() => { setCatalog(plain(catalogOf(E.worldOf(s)) as Catalog)); v = plain(playerView(s)); });

interface Given { open?: string[]; find?: string }
const nothing = (): void => {}, APPS: [string, (o: Given) => string][] = [
  ['the sandbox', ({ open, find }) => renderToStaticMarkup(createElement(SandboxBuild, { s, act: nothing, ui: { buildOpen: open }, setUi: nothing, start: null, find, done: nothing }))],
  ['the live app', ({ open, find }) => renderToStaticMarkup(createElement(LiveBuild, { v, open, find, done: nothing }))],
];
const rows = (html: string, kind: RegExp): string[] => [...html.matchAll(/<tr class="([^"]*)"[^>]*>(.*?)<\/tr>/gs)].filter((m) => kind.test(m[1])).map((m) => m[2].replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim());
const types = (html: string): string[] => rows(html, /^grp-row/), products = (html: string): string[] => rows(html, /^tap/);

describe.each(APPS)('the build list of %s', (_, draw) => {
  it('is closed at first, with what each building type offers', () => {
    const html = draw({}), all = E.productTree();
    expect(types(html)).toHaveLength(all.length); expect(products(html)).toEqual([]);
    expect(html.match(/<button type="button" aria-expanded="false"/g)).toHaveLength(all.length);
    for (const line of types(html)) expect(line).toMatch(/ \d+ products? .*(\d|–).* lowest .*(\d|–).* best$/);
    expect(types(html).find((x) => x.startsWith('Office'))).toContain('8 products');
  });
  it('shows the products of the types that were left open, and of no other', () => {
    const html = draw({ open: ['office'] });
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(products(html)).toHaveLength(8);
  });
  it('finds a product and shows its building, whatever was open', () => {
    const html = draw({ open: ['office'], find: 'CofFee' });
    expect(types(html).length).toBeGreaterThan(0); expect(html).not.toContain('aria-expanded="false"');
    expect(products(html).length).toBeGreaterThanOrEqual(types(html).length); expect(products(html).length).toBeLessThan(10);
    for (const line of products(html)) expect(line).toMatch(/coffee|café/i);
    expect(draw({ open: ['office'], find: '  ' })).toContain('aria-expanded="true"');
  });
  it('finds a building and a building type by name too', () => {
    expect(products(draw({ find: 'lab' })).some((x) => /\blab/i.test(x))).toBe(true);
    const office = draw({ find: 'office' }); expect(types(office).some((x) => x.startsWith('Office 8 products'))).toBe(true);
  });
  it('says so when nothing matches', () => {
    const html = draw({ find: 'zzqx' });
    expect(html).toContain('Nothing matches “zzqx”.'); expect(html).not.toContain('<table'); expect(html).toContain('aria-label="Clear the search"');
  });
  it('has the search last on the page, where it is held at the lower edge', () => expect(draw({})).toMatch(/<div class="find"(?:(?!<table|<\/p>).)*$/s));
});

describe('opening and searching', () => {
  const using = (kept: string[], keep: (x: string[]) => void, first?: string): ReturnType<typeof useTypes> => {
    let got: ReturnType<typeof useTypes>; const Probe = (): null => { got = useTypes(kept, keep, first); return null; };
    renderToStaticMarkup(createElement(Probe)); return got!;
  };
  it('opens and closes a type on a tap, and hands on what is open to be kept', () => {
    const keep = vi.fn(), at = using(['store'], keep), row = (type: string) => TypeRow({ name: type, n: 2, open: at.isOpen(type), toggle: () => at.toggle(type), capex: '1', roi: '1', faded: false }) as ReactElement<{ onClick: () => void }>;
    row('office').props.onClick(); expect(keep).toHaveBeenLastCalledWith(['store', 'office']);
    row('store').props.onClick(); expect(keep).toHaveBeenLastCalledWith([]);
  });
  it('leaves what is kept alone during a search', () => {
    const keep = vi.fn(), at = using(['store'], keep, 'coffee');
    expect([at.isOpen('office'), at.isOpen('store')]).toEqual([true, true]); expect(keep).not.toHaveBeenCalled();
  });
  it('takes the live app’s kept types from the settings of the device', () => {
    const html = renderToStaticMarkup(createElement(Ops, { v, start: 'BUILD', prefs: { exact: false, notes: true, devAccount: '', devIn: false, remember: false, buildOpen: ['store'] }, setPrefs: nothing }));
    expect(products(html)).toHaveLength(4);
  });
  it('wants every word, and has no figure where there is none', () => {
    const groups = [{ name: 'Food plant', rows: ['Ground coffee', 'Bread'] }, { name: 'Café', rows: ['Coffee'] }], of = (q: string) => searched(groups, q, (r) => [r]).map((g) => [g.name, ...g.rows]);
    expect(of('plant coffee')).toEqual([['Food plant', 'Ground coffee']]); expect(of('FOOD')).toEqual([['Food plant', 'Ground coffee', 'Bread']]); expect(of('cafe')).toEqual([['Café', 'Coffee']]); expect(of('tin')).toEqual([]); expect(of('')).toHaveLength(2);
    expect([lowest([null, 4, 2]), highest([null, 4, 2]), lowest([null]), highest([])]).toEqual([2, 4, null, null]);
  });
  it('offers the cross only while there is something to clear', () => expect(renderToStaticMarkup(createElement(ListSearch, { query: '', ask: nothing }))).not.toContain('Clear the search'));
});
