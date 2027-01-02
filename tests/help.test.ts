/** The help over the game: its texts, how it finds its way on a page, and that it lets nothing through to the game. */
import { readFileSync, readdirSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as E from '../src/engine/index.ts';
import { EXAMPLES, Example } from '../src/help/examples.tsx';
import { MARKS, findAnchor, goTo, leaveBuilding, placeOf, tabKey } from '../src/help/find.ts';
import { guard, watchTaps } from '../src/help/guard.ts';
import { HelpButton, HelpLayer } from '../src/help/HelpLayer.tsx';
import { PAGES, WELCOME, pageOf } from '../src/help/pages/index.ts';
import { WIDE_BRIEF } from '../src/help/pages/desk.ts';
import type { HelpApp, HelpPage, HelpStep } from '../src/help/types.ts';
import { WALK, boxAt, byTabs, notYet, pagesAfter, shownSteps, stepFrom, windowFits } from '../src/help/walk.ts';
import { Brief } from '../src/live/Brief.tsx';
import type { PlayerView } from '../src/live/types.ts';
import { playerView } from '../src/server/views/index.ts';
import { dom } from './helpDom.ts';
import type { El } from './helpDom.ts';

const ROOT = new URL('..', import.meta.url).pathname, read = (path: string): string => readFileSync(ROOT + path, 'utf8');
const sources = (folder: string): string[] => readdirSync(ROOT + folder, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => `${folder}/${f}`);
const EVERY = [WELCOME, ...PAGES], APPS: HelpApp[] = ['live', 'sandbox'];
const step = (id: string, more: Partial<HelpStep> = {}): HelpStep => ({ id, title: id, what: 'What', why: 'Why', at: ['.' + id], ...more });
const pageWith = (key: string, more: Partial<HelpPage> = {}): HelpPage => ({ key, title: key, intro: 'Intro', steps: [], ...more });
/** The frame as both apps draw it: two rows of tabs around a page. */
const frame = (body: string, { tab = 'OPS', subs = ['SITES', 'PRICES'], sub = 'SITES' }: { tab?: string; subs?: string[]; sub?: string } = {}) => dom(
  `${body}${subs.length ? `<div class="subnav">${subs.map((t) => `<button class="${t === sub ? 'on' : ''}">${t}</button>`).join('')}</div>` : ''}<nav class="nav">${['BRIEF', 'OPS', 'MKTS', 'FIN', 'ME'].map((t) => `<button class="${t === tab ? 'on' : ''}">${t}<span>3</span></button>`).join('')}</nav>`);
const texts = (els: Element[] | null): string[] | null => els && els.map((e) => e.textContent ?? '');

describe('the texts', () => {
  const said = EVERY.flatMap((p) => [[p.key, p.title], [p.key, p.intro], ...p.steps.flatMap((s) => [s.title, s.what, s.why, s.missing ?? ''].map((t) => [`${p.key} ${s.id}`, t]))]);
  it('hold no digit, as what the live app carries may not give away the numbers of the game', () => { for (const [where, text] of said) expect(text, where).not.toMatch(/\d/); });
  it('hold no em-dash, and every part says something', () => {
    for (const [where, text] of said) expect(text, where).not.toMatch(/—/);
    for (const p of EVERY) { expect(p.intro.trim(), p.key).not.toBe(''); for (const s of p.steps) for (const t of [s.title, s.what, s.why, ...(s.missing === undefined ? [] : [s.missing])]) expect(t.trim(), `${p.key} ${s.id}`).not.toBe(''); }
  });
  it('have keys of their own, and places to look for', () => {
    expect(new Set(EVERY.map((p) => p.key)).size).toBe(EVERY.length);
    for (const p of EVERY) { expect(new Set(p.steps.map((s) => s.id)).size, p.key).toBe(p.steps.length); for (const s of p.steps) expect(s.at.length, `${p.key} ${s.id}`).toBeGreaterThan(0); }
  });
  it('cover every sub-tab of the live app, by the names it shows', () => {
    for (const [tab, file] of [['ops', 'Ops'], ['mkts', 'Mkts'], ['fin', 'Fin'], ['me', 'Me']]) {
      const names = [.../const TABS = \[([^\]]+)\]/.exec(read(`src/live/screens/${file}.tsx`))![1].matchAll(/'([^']+)'/g)].map((m) => `${tab}/${m[1]}`);
      expect(PAGES.filter((p) => p.key.startsWith(tab + '/')).map((p) => p.key)).toEqual(names);
    }
  });
  it('go with the marks in the screens', () => {
    for (const app of ['src/app', 'src/live']) for (const f of sources(app)) for (const [, key] of read(f).matchAll(/data-help-page="([^"]+)"/g)) expect(pageOf(key), `${f}: ${key}`).toBeDefined();
    for (const [, key] of MARKS) expect(pageOf(key), key).toBeDefined();
    for (const f of ['src/app/App.tsx', 'src/live/screens/Facility.tsx']) expect(read(f)).toContain('aria-label="Back to sites"');
    for (const f of ['src/app/Company.tsx', 'src/live/screens/Company.tsx']) expect(read(f)).toContain('className="co-head"');
    expect(read('src/live/door/SignInSettings.tsx')).toContain('className="door-set"');
    expect(read('src/live/Frozen.tsx')).toContain('className="frozen"');
  });
  it('need nothing but React', () => { for (const f of sources('src/help')) for (const [, from] of read(f).matchAll(/from '([^']+)'/g)) expect(from, f).toMatch(/^(react|\.\/[^.]|\.\.\/(types|walk|find)\.ts$)/); });
});

describe('the tour', () => {
  const steps = WELCOME.steps, drawn = (name: string) => dom(renderToStaticMarkup(createElement(Example, { name, style: {} })));
  it('has a step on every sub-tab, in the order of the walk', () => {
    const tabs = steps.flatMap((s) => (s.at[0].startsWith('tab:') ? [s.go!] : []));
    expect(tabs).toEqual(WALK.filter((k) => k.includes('/')));
    for (const s of steps) if (s.at[0].startsWith('tab:')) expect(s.at[0]).toBe(`tab:${s.go!.split('/')[1]}`);
  });
  it('keeps the steps of a chapter together, and a building comes after the list it is opened from', () => {
    const chapters = steps.map((s) => s.chapter);
    expect(chapters.filter((c, n) => c !== chapters[n - 1])).toEqual(['Start', 'BRIEF', 'OPS', 'MKTS', 'FIN', 'ME', 'Your routine']);
    expect([...new Set(steps.filter((s) => s.chapter === 'OPS').map((s) => s.go))]).toEqual(['ops', 'ops/LAND', 'ops/BUILD', 'ops/SITES', 'building', 'ops/PRICES', 'ops/STOCK', 'ops/TEAM', 'ops/COMPARE']);
    for (const s of steps) if (s.go && /[/]|^(brief|building)$/.test(s.go)) expect(pageOf(s.go), s.id).toBeDefined();
  });
  it('ends each round with the routine, in both apps', () => { for (const app of APPS) expect(shownSteps(WELCOME, app, () => true).at(-1)!.title).toBe('A visit in short'); });
  it('points into the examples it names, and every example is used', () => {
    for (const s of steps) {
      const inside = [...s.at, ...(s.show ?? [])].filter((a) => a.startsWith('help:ex-'));
      expect(inside.length > 0, s.id).toBe(s.example !== undefined);
      if (!s.example) continue;
      expect(EXAMPLES[s.example], s.id).toBeDefined();
      for (const a of inside) expect(findAnchor(drawn(s.example).children[0], [a]), `${s.id} ${a}`).not.toBeNull();
      // A place on the real page too, for who has the real thing.
      expect([...s.at, ...(s.show ?? [])].some((a) => !a.startsWith('help:ex-') && !a.startsWith('tab:')), s.id).toBe(true);
    }
    expect(Object.keys(EXAMPLES).sort()).toEqual([...new Set(steps.flatMap((s) => s.example ?? []))].sort());
  });
  it('says on each example that it is one, and no example passes for a page or a part of it', () => {
    for (const name of Object.keys(EXAMPLES)) {
      const html = renderToStaticMarkup(createElement(Example, { name, style: {} }));
      expect(html, name).toContain('EXAMPLE');
      expect(html, name).not.toMatch(/data-help-page|class="(sheet|nav|subnav|co-head)|Back to sites|—/);
      for (const [tag] of html.matchAll(/<button[^>]*>/g)) expect(tag, name).toContain('tabindex="-1"');
      const page = frame(html + '<div class="body"><div class="kpis">real</div></div>');
      expect(placeOf(page, PAGES).key).toBe('ops/SITES');
      expect(texts(findAnchor(page, ['.kpis']))).toEqual(['real']);
    }
  });
});

describe('which page is open', () => {
  it('goes by the tabs, without the number beside a name', () => {
    expect(tabKey(frame('', { sub: 'PRICES' }))).toBe('ops/PRICES');
    expect(tabKey(frame('', { tab: 'BRIEF', subs: [] }))).toBe('brief');
    expect(tabKey(frame('<div data-help-nav><button class="btn on">CITIES</button></div>', { tab: 'MKTS', subs: [] }))).toBe('mkts/CITIES');
  });
  it('knows a page that lies over a tab, and the texts for its own tabs', () => {
    expect(placeOf(frame('<div><button aria-label="Back to sites"></button></div>', { subs: [] }), PAGES).key).toBe('building');
    const over = (sub: string) => frame(`<div class="co-head"><h1>Acme</h1></div><div class="subnav"><button class="on">${sub}</button></div><div style="display:none"><div class="subnav"><button class="on">RIVALS</button></div></div>`, { tab: 'MKTS', subs: [] });
    expect(placeOf(over('SUMMARY'), PAGES)).toMatchObject({ key: 'company', window: false });
    expect(placeOf(over('INCOME'), PAGES).key).toBe('company/INCOME');
    expect(placeOf(frame('<div data-help-page="building"></div><div style="display:none"><i data-help-page="company"></i></div>'), PAGES).key).toBe('building');
  });
  it('puts an open window first, by its mark or its title', () => {
    const win = (title: string, cue = '', body = '') => placeOf(frame(`<div class="sheet"><div class="win"><div class="wh"><h2>${title}</h2><span>${cue}</span></div>${body}</div></div>`), PAGES);
    expect(win('Settings')).toMatchObject({ key: 'settings', window: true });
    expect(win('Grain · selling').key).toBe('window/selling');
    expect(win('Expand our port', 'paid at once').key).toBe('window/pay');
    expect(win('Close sea lane, A – B').key).toBe('window/close-lane');
    expect(win('Close Acme?', 'cannot be undone').key).toBe('window/close');
    expect(win('Bakery', 'Town', '<p data-help-page="window/build">x</p>').key).toBe('window/build');
    expect(win('Something new').key).toBe('window');
    // The plain sheets of the sandbox have no heading, only a label.
    expect(placeOf(frame('<div class="sheet"><div><div><span class="lbl amber">Buying · Steel</span><button>CLOSE</button></div></div></div>'), PAGES).key).toBe('window/buying');
  });
  it('reads patterns from the front, from the back and beside the title', () => {
    expect(windowFits(['Sell shares'], 'Sell shares', '')).toBe(true);
    expect(windowFits(['… · bond'], 'Acme · bond', '')).toBe(true);
    expect(windowFits(['… · bond'], 'Bond of Acme', '')).toBe(false);
    expect(windowFits(['cue:… finds'], 'Iron, Town', 'some finds')).toBe(true);
  });
});

describe('where a step is', () => {
  const page = frame('<div class="sec"><h2>Exceptions · some</h2><button>EXEC NOTES <u></u></button></div><div class="rows"><p>one</p></div><div class="tw">two</div><div class="sec"><h2>P&amp;L · month</h2></div><div class="tw">three</div><div class="grp">Display</div><div class="set">four</div><div><div class="grp">Inner</div></div><aside data-help-layer><h2>Ours</h2><button>BACK</button></aside><p data-help="x">five</p>');
  it('finds a section from its heading to the next', () => {
    expect(texts(findAnchor(page, ['sec:exceptions']))).toEqual(['Exceptions · someEXEC NOTES ', 'one', 'two']);
    expect(texts(findAnchor(page, ['sec:P&L']))).toEqual(['P&L · month', 'three']);
    expect(texts(findAnchor(page, ['sec:Display']))).toEqual(['Display', 'four']);
  });
  it('finds buttons by their text, marks, and anything by a selector, and takes the first that is there', () => {
    expect(texts(findAnchor(page, ['text:EXEC']))).toEqual(['EXEC NOTES ']);
    expect(texts(findAnchor(page, ['help:x']))).toEqual(['five']);
    expect(texts(findAnchor(frame('<button>PRICES now</button>'), ['tab:PRICES']))).toEqual(['PRICES']);
    expect(texts(findAnchor(dom('<table><thead><tr><th>Bond</th></tr></thead><tbody><tr><th>Credit line</th></tr><tr><th>Bond, long</th></tr></tbody></table>'), ['row:Bond']))).toEqual(['Bond, long']);
    expect(texts(findAnchor(page, ['.nothing', 'sec:Nothing', 'text:Nothing', 'help:nothing', '.rows > p']))).toEqual(['one']);
    expect(findAnchor(page, ['.nothing'])).toBeNull();
  });
  it('leaves out what is hidden and what the help draws', () => {
    expect(findAnchor(page, ['text:BACK', 'sec:Ours'])).toBeNull();
    expect(texts(findAnchor(dom('<div style="display:none"><b class="a">no</b></div><b class="a">yes</b>'), ['.a']))).toEqual(['yes']);
  });
  it('finds every step of BRIEF on the real page of the live app', () => {
    const s = E.upgradeSave(E.newGame(1));
    E.refreshPrices(s);
    const v = JSON.parse(JSON.stringify(playerView(s))) as PlayerView;
    const body = renderToStaticMarkup(createElement(Brief, { v, prefs: { exact: false, notes: true, devAccount: '', devIn: false, remember: false }, setPrefs: () => {} }));
    const place = placeOf(frame(body, { tab: 'BRIEF', subs: [] }), PAGES), steps = shownSteps(pageOf('brief')!, 'live', () => true).filter((x) => !WIDE_BRIEF.includes(x)); // those are on a wide screen only
    expect(place.key).toBe('brief');
    expect(steps.filter((x) => !findAnchor(place.root, x.at)).map((x) => x.id)).toEqual([]);
  });
});

describe('walking through', () => {
  const page = pageWith('ops/SITES', { steps: [step('a'), step('b'), step('c', { missing: 'Nothing here yet.' }), step('d', { only: 'live' }), step('e')] });
  it('skips what is not there, and what is for the other app', () => {
    const found = (s: HelpStep) => ['a', 'd', 'e'].includes(s.id);
    expect(shownSteps(page, 'live', found).map((s) => s.id)).toEqual(['a', 'd', 'e']);
    expect(shownSteps(page, 'sandbox', found).map((s) => s.id)).toEqual(['a', 'e']);
  });
  it('tells in the introduction what is not there yet', () => {
    expect(notYet(page, 'live', () => false)).toBe('Nothing here yet.');
    expect(notYet(page, 'live', (s) => s.id === 'c')).toBeUndefined();
    // A new player, on the pages that are about what they do not have.
    const none = (key: string) => notYet(pageOf(key)!, 'live', () => false);
    expect(none('ops/SITES')).toMatch(/^Your buildings will be listed here/);
    for (const key of ['ops/PRICES', 'ops/STOCK', 'ops/COMPARE']) expect(none(key), key).toBeDefined();
  });
  it('goes from the introduction through the steps to the end, and back', () => {
    const shown = shownSteps(page, 'sandbox', () => true), way: (string | null)[] = [];
    for (let at: string | null | 'end' = null; at !== 'end'; at = stepFrom(shown, at, 1)) way.push(at);
    expect(way).toEqual([null, 'a', 'b', 'c', 'e']);
    expect(stepFrom(shown, 'a', -1)).toBeNull();
    expect(stepFrom(shown, 'c', -1)).toBe('b');
    expect(stepFrom([], null, 1)).toBe('end');
  });
  it('leads through every page the tabs reach and a building, in the order of a round, and from no other', () => {
    for (const app of APPS) {
      const way = ['brief', ...pagesAfter(PAGES, 'brief', app).map((p) => p.key)];
      const here = (p: HelpPage): boolean => !p.only || p.only === app;
      expect(way).toEqual(WALK.filter((k) => here(pageOf(k)!)));
      expect([...way].sort()).toEqual([...PAGES.filter((p) => byTabs(p.key) && here(p)).map((p) => p.key), 'building'].sort());
      const of = (tab: string) => way.filter((k) => k.startsWith(tab) || (tab === 'ops' && k === 'building')).map((k) => k.replace(/^.*[/]/, ''));
      expect(of('ops')).toEqual(['LAND', 'BUILD', 'SITES', 'building', 'PRICES', 'STOCK', 'TEAM', 'COMPARE']);
      expect(of('mkts')).toEqual(['PRICES', 'CITIES', 'RIVALS', 'FREIGHT', ...(app === 'live' ? ['RANKS'] : [])]);
      expect(of('fin')).toEqual(['IS', 'BS', 'CF', 'TAX', 'FUNDING']);
      expect(of('me')).toEqual(['WEALTH', 'INVEST', 'SKILLS', 'RESET']);
      expect(pagesAfter(PAGES, way[way.length - 1], app)).toEqual([]);
      for (const key of ['company', 'settings', 'window/build']) expect(pagesAfter(PAGES, key, app), key).toEqual([]);
    }
    expect(pagesAfter([pageWith('brief'), pageWith('ops/LAND', { only: 'live' }), pageWith('ops/BUILD')], 'brief', 'sandbox').map((p) => p.key)).toEqual(['ops/BUILD']);
  });
  it('gets there by pressing the tab and then the sub-tab', async () => {
    const app = frame('', { tab: 'BRIEF' }), pressed: string[] = [], choose = (row: string, b: El) => { for (const x of app.querySelectorAll(row) as unknown as El[]) x.attrs.set('class', x === b ? 'on' : ''); pressed.push(b.textContent); };
    for (const row of ['.nav button', '.subnav button']) for (const b of app.querySelectorAll(row) as unknown as El[]) b.onClick = () => choose(row, b);
    expect(await goTo(app, 'ops/PRICES')).toBe(true);
    expect(pressed).toEqual(['OPS3', 'PRICES']);
    expect(await goTo(app, 'ops/PRICES')).toBe(true);
    expect(pressed).toHaveLength(2);
    expect(await goTo(app, 'nowhere')).toBe(false);
  });
  it('opens the first building from the list, past the guard, and goes back', async () => {
    const list = '<div class="body"><div class="tw"><table><tbody><tr class="tap"><th>Bakery</th></tr></tbody></table></div></div>', app = frame(list + '<div id="open" style="display:none"><button aria-label="Back to sites"></button></div>');
    const over = app.querySelector('[id="open"]') as unknown as El, row = app.querySelector('tr.tap') as unknown as El, back = app.querySelector('[aria-label="Back to sites"]') as unknown as El, to = { tapped: vi.fn(), passed: vi.fn(), close: vi.fn(), move: vi.fn() };
    /** As the page would hear it: only what the guard lets by. */
    const hear = (el: El, then: () => void) => () => { let stopped = false; guard({ type: 'click', target: el, detail: 0, preventDefault() {}, stopImmediatePropagation() { stopped = true; } } as never, to); if (!stopped) then(); };
    row.onClick = hear(row, () => over.attrs.delete('style')); back.onClick = hear(back, () => over.attrs.set('style', 'display:none'));
    row.click();
    expect(placeOf(app, PAGES).key).toBe('ops/SITES'); // a tap of the player's stays outside
    expect(await goTo(app, 'building')).toBe(true);
    expect(placeOf(app, PAGES).key).toBe('building');
    leaveBuilding(app);
    expect(placeOf(app, PAGES).key).toBe('ops/SITES');
    expect(await goTo(app, 'building', () => false)).toBe(false);
    expect(await goTo(frame('<div class="body"></div>'), 'building')).toBe(false);
  });
  it('takes the smallest box under a finger', () => {
    const boxes = [{ id: 'out', left: 0, top: 0, width: 100, height: 100 }, { id: 'in', left: 10, top: 10, width: 20, height: 20 }];
    expect(boxAt(boxes, 15, 15)?.id).toBe('in');
    expect(boxAt(boxes, 50, 50)?.id).toBe('out');
    expect(boxAt(boxes, 200, 50)).toBeNull();
  });
});

describe('while help is on', () => {
  const to = { tapped: vi.fn(), passed: vi.fn(), close: vi.fn(), move: vi.fn() };
  beforeEach(() => { for (const f of Object.values(to)) f.mockClear(); });
  const page = frame('<div class="body"><button id="buy">BUY</button><input id="amount"><select id="city"></select><a id="link" href="x">x</a></div><aside data-help-layer><button>NEXT</button></aside><button class="help-btn">?</button><div data-help-nav><button>CITIES</button></div>');
  const el = (s: string) => page.querySelector(s) as unknown as El;
  /** An event that goes first to the help and then, unless it is stopped there, to what was pressed. */
  const send = (type: string, target: El, more: object = {}) => {
    const e = { type, target, clientX: 5, clientY: 6, detail: 1, key: '', shiftKey: false, stopped: false, prevented: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...more };
    const handler = vi.fn(), heard: Record<string, (e: Event) => void> = {};
    const stop = watchTaps({ addEventListener: (t: string, f: never, how: { capture: boolean }) => { expect(how.capture).toBe(true); heard[t] = f; }, removeEventListener: (t: string) => { delete heard[t]; } } as never, to);
    heard[type]?.(e as unknown as Event);
    if (!e.stopped) handler();
    stop();
    expect(Object.keys(heard)).toEqual([]);
    return { ...e, reached: handler.mock.calls.length > 0 };
  };
  it('no press reaches the game', () => {
    for (const s of ['[id="buy"]', '[id="amount"]', '[id="city"]', '[id="link"]', '.body']) {
      for (const type of ['click', 'mousedown', 'dblclick', 'submit', 'beforeinput']) { const e = send(type, el(s)); expect([e.reached, e.prevented], `${type} on ${s}`).toEqual([false, true]); }
      // Stopped for the page, but not prevented: a finger still scrolls.
      for (const type of ['pointerdown', 'touchstart']) { const e = send(type, el(s)); expect([e.reached, e.prevented], `${type} on ${s}`).toEqual([false, false]); }
      for (const key of ['Enter', ' ']) expect(send('keydown', el(s), { key }).reached).toBe(false);
    }
    expect(send('keydown', el('[id="amount"]'), { key: 'a' }).reached).toBe(false);
    expect(to.tapped).toHaveBeenCalledWith(5, 6);
    expect(to.tapped).toHaveBeenCalledTimes(5);
  });
  it('the tabs, the help and its button still work', () => {
    for (const s of ['.nav button', '.subnav button', '[data-help-nav] button', '[data-help-layer] button', '.help-btn']) for (const [type, more] of [['click', {}], ['mousedown', {}], ['keydown', { key: 'Enter' }]] as const) {
      const e = send(type, el(s), more);
      expect([e.reached, e.prevented], `${type} on ${s}`).toEqual([true, false]);
    }
    expect(to.tapped).not.toHaveBeenCalled();
    expect(to.passed).toHaveBeenCalledTimes(5);
    guard({ type: 'click', target: el('.nav button'), detail: 0 } as never, to); // the help's own press, or the keyboard's
    expect(to.passed).toHaveBeenCalledTimes(5);
  });
  it('Escape closes the help and not the window under it, and Tab stays with the help', () => {
    expect(send('keydown', el('.body'), { key: 'Escape' }).reached).toBe(false);
    expect(to.close).toHaveBeenCalledTimes(1);
    expect(send('keydown', el('[data-help-layer] button'), { key: 'Tab', shiftKey: true }).reached).toBe(false);
    expect(to.move).toHaveBeenCalledWith(-1);
    expect(send('keydown', el('.body'), { key: 'PageDown' }).reached).toBe(true);
  });
});

describe('the offer of the tour', () => {
  const kept = new Map<string, string>();
  beforeEach(() => { kept.clear(); vi.resetModules(); vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }); return () => vi.unstubAllGlobals(); });
  /** The module as a page that has just been opened has it. */
  const opened = () => { vi.resetModules(); return import('../src/help/state.ts'); };
  it('is made until it is answered, and never again', async () => {
    let help = await opened();
    expect([help.offerAnswered(), help.helpMode()]).toEqual([false, 'off']);
    help.rememberOffer('declined');
    expect([...kept.keys()]).toEqual(['capital-companies-help-v1']);
    help = await opened();
    expect(help.offerAnswered()).toBe(true);
    kept.clear();
    help = await opened();
    help.startTour();
    expect(help.helpMode()).toBe('tour');
    expect((await opened()).offerAnswered()).toBe(true);
  });
  it('bears with storage that is broken or shut', async () => {
    kept.set('capital-companies-help-v1', '{broken');
    expect((await opened()).offerAnswered()).toBe(false);
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('shut'); }, setItem: () => { throw new Error('shut'); } });
    const help = await opened();
    help.rememberOffer('declined');
    expect(help.offerAnswered()).toBe(true);
  });
  it('is a line under the header, and help itself stays shut', () => {
    const html = renderToStaticMarkup(createElement(HelpLayer, { app: 'live' }));
    expect(html).toContain('TAKE THE TOUR');
    expect(html).toContain('NOT NOW');
    expect(html).not.toContain('help-panel');
    expect(renderToStaticMarkup(createElement(HelpButton))).toMatch(/aria-label="Help" aria-pressed="false"/);
  });
});
