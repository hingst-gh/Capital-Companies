/** Land that companies offer each other goes by an offer id: an order that waits can only buy the offer it was given for. */
import { describe, expect, it } from 'vitest';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { applyOrder } from '../src/server/orders/registry.ts';
import { playerView } from '../src/server/views/index.ts';

const PRICE = 50_000_00;
/** The first two computer-run companies each have land for sale, in plots with the same number of their own. */
function market(): { s: GameState; a: GameState; b: GameState } {
  const s = E.newGame(1, { personalCash: 20_000_000_00, injection: 10_000_000_00 });
  E.advance(s, 2);
  const [a, b] = s.rivals!;
  for (const c of [a, b]) {
    expect(E.buyPlot(c, 0, 'outskirts', 5)).toBeNull();
    c.plots!.at(-1)!.id = 7;
    expect(E.askForPlot(c, 7, PRICE)).toBeNull();
  }
  return { s, a, b };
}
const offer = (c: GameState): string => c.plots!.at(-1)!.offerId!;
const buy = (s: GameState, id: unknown): string | null => applyOrder(s, { type: 'buyOffer', args: { id } });

describe('an offer of land', () => {
  it('is bought by its id, whoever sells it and wherever they stand in the list', () => {
    const { s, a, b } = market(), id = offer(b), had = b.plots!.length;
    expect(id).not.toBe(offer(a));
    s.rivals!.reverse();
    expect(buy(s, id)).toBeNull();
    expect(b.plots!.length).toBe(had - 1);
    expect(s.plots!.at(-1)).toMatchObject({ from: E.keyOf(b), paid: PRICE });
    expect(s.plots!.at(-1)!.offerId).toBeUndefined();
    E.assertIds(s);
  });

  it('is another one once its price has changed, and gone once it is sold or withdrawn', () => {
    const { s, a, b } = market(), first = offer(a);
    expect(E.askForPlot(a, 7, PRICE)).toBeNull();
    expect(offer(a)).toBe(first); // the same price is the same offer
    expect(E.askForPlot(a, 7, 2 * PRICE)).toBeNull();
    const second = offer(a);
    expect(second).not.toBe(first);
    const before = E.cloneWorld(s);
    expect(buy(s, first)).toBe('No longer for sale');
    expect(s).toEqual(before);
    expect(E.askForPlot(a, 7, null)).toBeNull();
    expect(buy(s, second)).toBe('No longer for sale');
    expect(E.askForPlot(a, 7, PRICE)).toBeNull();
    expect([first, second]).not.toContain(offer(a)); // no number is used again, even at the first price
    const theirs = offer(b);
    expect(buy(s, theirs)).toBeNull();
    expect(buy(s, theirs)).toBe('No longer for sale');
  });

  it('stands in the public list by its id, without its seller', () => {
    const { s, a, b } = market(), { offers } = playerView(s).land;
    expect(offers.map((o) => o.id).sort()).toEqual([offer(a), offer(b)].sort());
    const text = JSON.stringify(offers);
    for (const c of [a, b]) { expect(text).not.toContain(E.nameOf(c)); expect(text).not.toContain(`"${E.keyOf(c)}"`); }
    expect(offers.flatMap((o) => Object.keys(o))).not.toContain('seller');
  });

  it('cannot be anything but an id', () => {
    const { s } = market();
    for (const id of [0, 1, null, 'c2', '', {}]) expect(buy(s, id)).toEqual(expect.any(String));
  });
});
