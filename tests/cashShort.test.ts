/** A new building that the cash left cannot keep running: the figures, the warning in the build window of both apps, and the note on the BRIEF with the place it leads to. */
import { createElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { Exception, GameState } from '../src/engine/index.ts';
import { Brief as SandboxBrief, RunningCash as SandboxCash } from '../src/app/App.tsx';
import { Brief } from '../src/live/Brief.tsx';
import { setCatalog } from '../src/live/catalog.ts';
import { placeOf } from '../src/live/notice.ts';
import { RunningCash } from '../src/live/screens/Build.tsx';
import type { PlayerView, PreviewResults } from '../src/live/types.ts';
import { Acting } from '../src/live/window.tsx';
import { loadPrefs } from '../src/live/ui.tsx';
import { catalogOf } from '../src/server/catalog.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import { playerView } from '../src/server/views/index.ts';
import { CashShort, cashShortWords } from '../src/stock/CashShort.tsx';

const MILL: ProductId = 'M4', CAFE: ProductId = 'F18', SHOP: ProductId = 'C3', site = { tenure: 'rent' as const };
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T, nothing = (): void => {};
const draw = (x: ReactNode): string => renderToStaticMarkup(x).replace(/<!-- -->/g, '').replaceAll('&#x27;', "'").replaceAll('&amp;', '&');
const usd = (c: number): string => '$' + Math.round(c / 100).toLocaleString('en-US');
const setCash = (s: GameState, cash: number): void => { const d = cash - s.ledger.cash; E.post(s.ledger, { cash: d, paidIn: -d }, s.cf, 'financing'); };
const start = (autoCredit?: number): GameState => E.newGame(1, { autoCredit });
const estimate = (s: GameState, id: ProductId) => E.estimate(s, id, 1, 100, true, 0, 0, undefined, site);
/** The company right after the build, left with this much cash. */
function built(s: GameState, id: ProductId, cash: number): GameState { const x = E.trialWorld(s); expect(E.build(x, id, 0, site)).toBeNull(); setCash(x, cash); return x; }
/** The company with what it takes to be left with this much after the build. */
function leaves(s: GameState, id: ProductId, cash: number): GameState { setCash(s, E.nextBuildCost(s, id, 0, site) + cash); return s; }
const ask = (s: GameState, id: ProductId, more: object = {}) => plain(runPreview(PREVIEWS.build, E.cloneWorld(s), { recipe: id, city: 0, ...site, ...more })) as Extract<PreviewResults['build'], { payNow: unknown }>;

describe('the cash a build leaves', () => {
  it('is held against machines, inputs and wages of the first weeks', () => {
    const s = start(0), e = estimate(s, MILL), x = E.openingCash(built(s, MILL, 12_400_00), e);
    expect(x).toMatchObject({ weeks: K.stockOpeningWeeks, cashLeft: 12_400_00, credit: 0, machines: Math.round(e.machines), cost: Math.round((e.materials + e.wages) * x.weeks) });
    expect(x.short).toBe(x.machines + x.cost - 12_400_00);
    // To the cent: enough, and one cent less.
    expect(E.openingCash(built(s, MILL, x.machines + x.cost), e).short).toBe(0); expect(E.openingCash(built(s, MILL, x.machines + x.cost - 1), e).short).toBe(1);
  });
  it('counts the goods a store opens with, and a service by the customers it has found', () => {
    const s = start(0), of = (id: ProductId) => ({ e: estimate(s, id), x: E.openingCash(built(s, id, 0), estimate(s, id)) }), shop = of(SHOP), cafe = of(CAFE);
    expect(shop.x.cost).toBe(Math.round((shop.e.materials + shop.e.wages) * shop.x.weeks + shop.e.stock!));
    expect(cafe.e.opening).toBeDefined(); expect(cafe.x.cost).toBeGreaterThan(cafe.e.wages * cafe.x.weeks); expect(cafe.x.cost).toBeLessThan((cafe.e.materials + cafe.e.wages) * cafe.x.weeks);
  });
  it('counts credit only as far as the player lets automations use it', () => {
    const x = built(start(0), MILL, 0), e = estimate(start(0), MILL), at = (allowed: number | null) => { expect(E.setAutoCredit(x, allowed)).toBeNull(); return E.openingCash(x, e); }, none = at(0), line = E.creditAvailable(x);
    expect(line).toBeGreaterThan(5000_00); expect(none.credit).toBe(0);
    expect(at(5000_00)).toMatchObject({ credit: 5000_00, short: none.short - 5000_00 });
    expect(at(1e13).credit).toBe(line); expect(at(null).credit).toBe(line);
  });
});

describe('the build window', () => {
  beforeAll(() => setCatalog(plain(catalogOf(E.worldOf(E.newGame(1))))));
  const live = (x: unknown, id: ProductId): string => draw(createElement(RunningCash, { answer: x as never, recipe: id }));
  const sandbox = (s: GameState, id: ProductId): string => draw(createElement(SandboxCash, { s, id, city: 0, site, e: estimate(s, id) }));
  it('gets the figures with the preview, in whole cents, and changes nothing', () => {
    const s = leaves(start(0), MILL, 12_400_00), before = JSON.stringify(E.packState(s)), v = ask(s, MILL).firstWeeks!;
    expect(v).toEqual(E.openingCash(built(s, MILL, 12_400_00), estimate(s, MILL))); expect(v.short).toBeGreaterThan(0);
    for (const n of Object.values(v)) expect(Number.isSafeInteger(n)).toBe(true);
    expect(JSON.stringify(E.packState(s))).toBe(before);
  });
  it('gives no figures while the build would be refused, and counts the credit that pays for it as used', () => {
    const s = built(start(0), SHOP, 0); leaves(s, MILL, -1000_00); const poor = ask(s, MILL);
    expect(poor.refusal).not.toBeNull(); expect(poor.firstWeeks).toBeNull();
    const agreed = ask(s, MILL, { credit: poor.cashShort }); expect(agreed.refusal).toBeNull(); expect(agreed.firstWeeks).toMatchObject({ cashLeft: 0, credit: 0 });
  });
  it('warns in both apps, in the same words', () => {
    const s = leaves(start(0), MILL, 12_400_00), x = ask(s, MILL).firstWeeks!, html = live(ask(s, MILL), MILL);
    expect(html).toContain(`<b>About ${usd(x.short!)} short of the cash to run it.</b> After this build the company has $12,400. Its machines cost about ${usd(x.machines!)}, and the first ${x.weeks} weeks of inputs and wages here about ${usd(x.cost!)}, so it could stand idle for lack of cash.`);
    expect(html).toContain('You can start with a cheaper building, let automations use more credit, or put in cash of your own.');
    expect(html).toContain('CREDIT FOR AUTOMATIONS</button>'); expect(html).toContain('PUT CASH IN</button>'); expect(html).not.toMatch(/NaN|undefined|null/);
    expect(sandbox(s, MILL)).toBe(html);
  });
  it('says what credit it counted, leaves machines out where there are none, and names the goods of a store', () => {
    const x = { weeks: 4, cashLeft: 12_400_00, credit: 0, machines: 0, cost: 31_000_00, short: 18_600_00 };
    expect(cashShortWords(x, usd)!.text).toContain('After this build the company has $12,400. The first 4 weeks of inputs and wages here cost about $31,000, so');
    expect(cashShortWords({ ...x, credit: 5000_00 }, usd)!.text).toContain('has $12,400, and automations may use $5,000 of credit.'); expect(cashShortWords(x, usd, true)!.text).toContain('weeks of goods, inputs and wages');
  });
  it('shows nothing when the cash is enough, when the build is refused, or when the server sends no figures', () => {
    const s = leaves(start(0), MILL, 900_000_00), x = ask(s, MILL); expect(x.firstWeeks!.short).toBe(0);
    expect(live(x, MILL)).toBe(''); expect(sandbox(s, MILL)).toBe('');
    const { firstWeeks: _, ...old } = ask(leaves(start(0), MILL, 0), MILL); expect(live(old, MILL)).toBe(''); expect(live(null, MILL)).toBe(''); expect(live({ firstWeeks: null }, MILL)).toBe('');
    expect(sandbox(leaves(start(0), MILL, -1), MILL)).toBe('');
  });
  it('leads to the limit on credit for automations and to putting cash in', () => {
    const x = ask(leaves(start(0), MILL, 0), MILL);
    // The page is drawn once to get the warning with its two ways, and both are pressed.
    const went: unknown[] = [], shown: ReactElement<Parameters<typeof CashShort>[0]>[] = [], Probe = () => { const el = RunningCash({ answer: x as never, recipe: MILL }); shown.push(el); return el; };
    draw(createElement(Acting, { value: { toFunding: (to: unknown) => { went.push(to); } } as never }, createElement(Probe)));
    shown[0].props.toCredit!(); shown[0].props.toDeposit!(); expect(went).toEqual(['auto', 'deposit']);
  });
});

describe('the note on the BRIEF', () => {
  /** A building that opens next week, with its machines on order. */
  const opening = (id: ProductId, cash: number, autoCredit?: number): GameState => {
    const s = start(autoCredit); E.advance(s, 3); expect(E.build(s, id, 0, site)).toBeNull();
    const f = s.facilities[0]; f.buildTicksLeft = 1; if (E.usesMachines(id)) expect(E.setMachineWant(s, f.id, E.normalMachines(id, 1))).toBeNull();
    setCash(s, cash); return s;
  };
  const note = (s: GameState): Exception | undefined => s.exceptions.find((x) => /^(Buying cut|Out of cash and credit)/.test(x.text));
  const sent = (s: GameState): PlayerView => plain(playerView(s)) as PlayerView;
  it('names the building that stood idle, the cause and the ways out, and comes first', () => {
    for (const id of [MILL, CAFE, SHOP]) {
      const s = opening(id, 3000_00, 0); E.advanceTick(s);
      const x = note(s)!, name = RECIPES[id].facilityName;
      expect(s.facilities[0].lastUtil).toBeLessThan(0.01); expect(s.exceptions[0]).toBe(x); expect(x.level).toBe('bad');
      expect(x.text).toMatch(/^Buying cut · \$[\d,]+ short of cash · /); expect(x.text.endsWith(`${name} stood idle`)).toBe(true);
      expect(x.note).toContain(`${name} could not buy all it needs, because cash ran out. Credit for automations is set to $0, so they spend cash only.`);
      expect(x.note).toContain('Let automations use some of it, put in cash of your own, or run a smaller crew so that less is bought.');
      E.assertBalanced(s.ledger);
    }
  });
  it('leads to the limit in both apps', () => {
    const s = opening(MILL, 3000_00, 0); E.advanceTick(s);
    const v = sent(s), x = v.me.notices.find((n) => n.text.startsWith('Buying cut'))!;
    expect(placeOf(v, x)).toEqual({ fin: 'FUNDING', row: 'auto' });
    const sandbox = draw(createElement(SandboxBrief, { s, ui: { notes: true, report: 4, versus: 'prior', fin: 'IS', ops: 'SITES', cmpReport: 4, cmpSites: [] }, setUi: nothing, open: nothing, go: nothing }));
    for (const html of [draw(createElement(Brief, { v, prefs: { ...loadPrefs(), notes: true }, setPrefs: nothing, open: nothing })), sandbox]) { expect(html).toContain(x.text); expect(html).toContain('Set the credit automations may use'); }
  });
  it('says that the credit line is used up where no limit is in the way, and leads to FUNDING', () => {
    const s = opening(MILL, 0); expect(E.borrow(s, E.creditAvailable(s))).toBeNull(); setCash(s, 0); E.advanceTick(s);
    const x = note(s)!; expect(x.text).toBe(`Out of cash and credit · ${RECIPES[MILL].facilityName} stood idle`); expect(x.note).toContain('Nothing is left on the credit line either.'); expect(x.amount).toBeGreaterThan(0);
    const v = sent(s); expect(placeOf(v, v.me.notices.find((n) => n.text === x.text)!)).toEqual({ fin: 'FUNDING' });
  });
  it('is not there when cash or the allowed credit pays for everything', () => {
    for (const [cash, allowed] of [[900_000_00, 0], [900_000_00, undefined]] as const) { const s = opening(MILL, cash, allowed); E.advanceTick(s); expect(note(s)).toBeUndefined(); }
    const s = opening(CAFE, 3000_00); E.advanceTick(s); expect(note(s)).toBeUndefined();
  });
  it('comes out the same every time', () => {
    const run = (): unknown => { const s = opening(MILL, 3000_00, 0); E.advanceTick(s); return s.exceptions; };
    expect(run()).toEqual(run());
  });
});
