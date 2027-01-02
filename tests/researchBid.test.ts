/** The window to bid for research, in both apps: a bid over today's cash is allowed, and the window says what is missing. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as Sandbox from '../src/app/ResearchSale.tsx';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { setCatalog } from '../src/live/catalog.ts';
import type { LiveState } from '../src/live/store.ts';
import type { PlayerView } from '../src/live/types.ts';
import { ResearchForSale, leastBid, shortBid } from '../src/research/parts.tsx';
import type { SaleLot } from '../src/research/parts.tsx';
import { catalogOf } from '../src/server/catalog.ts';
import { ORDER_TYPES } from '../src/server/orders/registry.ts';
import { orderEffect } from '../src/server/previews.ts';
import { playerView } from '../src/server/views/index.ts';

const sent = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
// Without a page no effect runs, so the question is answered here at once, by the server's own code.
const game: { s: GameState | null } = { s: null };
vi.mock('../src/live/window.tsx', async (load) => ({ ...(await load<object>()), useAsk: (ask: { body: { order: 'bidResearch'; args: never } }) => {
  const figures = sent(orderEffect(ORDER_TYPES[ask.body.order], E.cloneWorld(game.s!), ask.body.args));
  return { figures, refusal: figures.refusal, current: true, error: null, retry: () => {} };
} }));
const { Acting } = await import('../src/live/window.tsx'), Live = await import('../src/live/screens/researchSale.tsx');

let us: GameState, lot: SaleLot, cash: number;
beforeAll(() => {
  setCatalog(sent(catalogOf(E.worldOf(E.newGame(1)))) as never);
  us = E.newGame(3); for (const name of ['Ann Works', 'Gone Works']) expect(E.joinWorld(us, { name })).toEqual(expect.any(Object));
  const named = (name: string): GameState => E.humansOf(us).find((c) => E.nameOf(c) === name)!, gone = named('Gone Works');
  us.research = { M17: 0.2 }; named('Ann Works').research = { M17: 1 }; gone.research = { M17: 0.6 }; E.resettleResearch(E.worldOf(us)); E.auctionResearch(gone, true);
  us.researchLots![0].least = 100_00; lot = { ...E.researchForSale(us).lots[0], name: 'Research' }; cash = Math.floor(us.ledger.cash / 100); game.s = us;
  expect(cash).toBeGreaterThan(1_000);
});
const T = Date.now(), HOUR = 3600e3;
const apps: Record<string, (dollars: number | null) => string> = {
  sandbox: (n) => renderToStaticMarkup(createElement(Sandbox.BidWindow, { s: us, act: () => {}, x: { ...lot, bid: n === null ? null : n * 100 }, onClose: () => {} })),
  live: (n) => {
    const v = sent(playerView(us)) as PlayerView, s = { phase: 'playing', offset: 0, view: v, orders: [], refused: [], fresh: true, clock: { week: 7, status: 'open', ordersCloseAt: new Date(T + HOUR).toISOString(), resolvesAt: new Date(T + 2 * HOUR).toISOString(), serverTime: '' } } as unknown as LiveState;
    return renderToStaticMarkup(createElement(Acting, { value: { s, ask: () => new Promise(() => {}), send: () => new Promise(() => {}), tell: () => {}, toFunding: () => {} } as never }, createElement(Live.BidWindow, { v, x: { ...lot, bid: n === null ? null : n * 100 }, onClose: () => {} })));
  },
};
const button = (html: string): string => /<button[^>]*class="btn go"[^>]*>BID [^<]*/.exec(html)?.[0] ?? 'no button';

describe.each(Object.keys(apps))('a bid in the %s', (app) => {
  it('over the cash of today says in amber what is missing, and can be made', () => {
    const html = apps[app](cash + 5_000).replaceAll('&#x27;', "'"), missing = '$' + Math.ceil(((cash + 5_000) * 100 - us.ledger.cash) / 100).toLocaleString('en-US');
    expect(/<p class="amber"[^>]*>(This bid is [^<]*)/.exec(html)?.[1]).toBe(`This bid is ${missing} more than the company's cash today. It only wins if the cash is there when the auction closes.`);
    expect(button(html)).toContain('BID $'); expect(button(html)).not.toContain('disabled');
  });
  it('at or under the cash of today says nothing of it', () => {
    for (const n of [cash, cash - 500]) { const html = apps[app](n); expect(html).not.toContain('This bid is'); expect(button(html)).toContain('BID $'); expect(button(html)).not.toContain('disabled'); }
  });
});
it.each(Object.keys(apps))('the %s names the lowest bid the stepper opens at, where the lowest has cents', (app) => {
  const was = lot; lot = { ...lot, least: 57_544_28, bid: null };
  try { const html = apps[app](null); expect(html).toContain('the lowest is $57,545'); expect(html).not.toContain('57,544'); expect(button(html)).toContain('BID $57,545'); } finally { lot = was; }
});
it('the list says the same, and a lowest bid in whole dollars stays', () => {
  expect([leastBid(57_544_01), leastBid(57_544_00), leastBid(null)]).toEqual([57_545, 57_544, 0]);
  const html = renderToStaticMarkup(createElement(ResearchForSale, { offers: [], lots: [{ ...lot, least: 57_544_28, bid: null }], own: () => 0, pick: () => {}, named: true, write: { money: (c: number) => `$${c / 100}` } as never }));
  expect(html).toContain('$57545 or more');
});
it('the gap is never $0, and equal cash is enough', () => {
  const money = (c: number): string => '$' + c / 100;
  expect(shortBid(500_00, 500_00, money)).toBeNull(); expect(shortBid(500_00, 499_99, money)).toContain('This bid is $1 more');
});
