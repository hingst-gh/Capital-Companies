/** Closing the company and starting over completely name the company they are for (`life`), so that a page from before a takeover or a restart cannot end the next one. Both windows are drawn with the server's real answers. */
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { lifeMark } from '../src/db/orders.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { LiveError, sayError, sentence } from '../src/live/client.ts';
import type { LiveState } from '../src/live/store.ts';
import type { Order, PlayerView } from '../src/live/types.ts';
import { NO_LIFE, ORDER_TYPES, readArgs } from '../src/server/orders/registry.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import { playerView } from '../src/server/views/index.ts';

/** What the windows were given, and what the server answers them. */
const seen = vi.hoisted(() => ({ props: null as unknown as { order: { name: string; args: Record<string, unknown> }; missing?: string | null }, answer: {} as object }));
vi.mock('../src/live/window.tsx', async (load) => ({ ...(await load<object>()), useAsk: () => seen.answer, ActionWindow: (props: typeof seen.props & { children: ReactNode }) => { seen.props = props; return props.children; } }));
const { Acting, movedText } = await import('../src/live/window.tsx'), { WipeWindow } = await import('../src/live/Wipe.tsx'), { CloseWindow } = await import('../src/live/screens/Me.tsx');

const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
let s: GameState, v: PlayerView;
beforeEach(() => { s = E.newGame(1, { rivals: false }); v = plain(playerView(s)); });
const answer = (figures: unknown, more: object = {}) => ({ figures, refusal: null, current: true, error: null, retry: () => {}, ...more });
const asked = (c: GameState, name: 'reset' | 'wipe') => plain(runPreview(PREVIEWS[name], E.cloneWorld(c), {})) as { life: string };
/** The same player with another company: one was closed meanwhile. */
const later = (): GameState => { const x = E.cloneWorld(s); expect(E.resetCompany(x)).toBeNull(); return x; };
const text = (html: string): string => html.replace(/<[^>]*>/g, '|').replace(/\|+/g, '|');
const wipe = (figures: unknown, o: Partial<LiveState> = {}): string => {
  seen.answer = answer(figures);
  return text(renderToStaticMarkup(createElement(Acting, { value: { s: { view: v, orders: [], refused: [], fresh: true, ...o } as unknown as LiveState } as never }, createElement(WipeWindow, { onClose: () => {} }))));
};
const close = (figures: unknown): void => { renderToStaticMarkup(createElement(CloseWindow, { v, plan: { give: 0, weights: { workforce: 1, footprint: 1, vertical: 1 } }, p: answer(figures) as never, onClose: () => {}, done: () => {} })); };

describe('the company an order is for', () => {
  for (const [name, draw, ask] of [['resetCompany', close, 'reset'], ['wipeAccount', wipe, 'wipe']] as const) it(`goes with every ${name}, from the figures the window shows`, () => {
    draw(asked(s, ask)); expect(seen.props.order.name).toBe(name); expect(seen.props.order.args.life).toBe(lifeMark(s)); expect(readArgs(ORDER_TYPES[name], plain(seen.props.order.args))).toMatchObject({ life: lifeMark(s) });
    // The figures decide, also when the page knows of another company.
    const next = later(); expect(lifeMark(next)).not.toBe(lifeMark(s)); draw(asked(next, ask)); expect(seen.props.order.args.life).toBe(lifeMark(next));
    // Before there are any, and from a server that leaves it out of them, it is the company of the page.
    draw(null); expect(seen.props.order.args.life).toBe(v.me.company.life); draw({ ...asked(s, ask), life: undefined }); expect(seen.props.order.args.life).toBe(lifeMark(s));
  });
  it('cannot change under an open window', () => {
    expect(movedText('c1-0', 'c1-0', null)).toBeNull(); expect(movedText(undefined, 'c1-0', null)).toBeNull(); expect(movedText(undefined, undefined, 'Not sent.')).toBeNull(); expect(movedText('c1-0', 'c1-0', 'Not sent.')).toBeNull();
    expect(movedText('c1-0', 'c1-1', null)).toMatch(/^Your company is not the one it was/); expect(movedText('c1-0', 'c1-1', 'Not sent. This order was for another company, not the one you have now.')).toBe('Not sent. This order was for another company, not the one you have now. Press CANCEL to look at it.');
  });
});
describe('the erase window', () => {
  const waits = (): Partial<LiveState> => ({ orders: [{ id: 5, name: 'wipeAccount', args: {}, status: 'queued', week: 3 } as unknown as Order] });
  /** Everything was lost twice, so the reserve is empty. */
  const ruined = (): GameState => { const lose = (x: GameState) => { E.post(x.ledger, { disposal: x.ledger.cash, cash: -x.ledger.cash }, x.cf, 'operating'); x.personal.cash = 0; }, x = E.cloneWorld(s); lose(x); expect(E.resetCompany(x)).toBeNull(); lose(x); return x; };
  it('asks for the name only while it can be done', () => {
    expect(wipe(asked(s, 'wipe'))).toContain('to confirm'); const no = wipe(asked(ruined(), 'wipe')); expect(no).not.toContain('to confirm'); expect(no).toContain('Missing today|'); expect(no).toContain('On that day, not today'); expect(no).not.toMatch(/NaN|undefined|null|can still cancel|\bweeks? (left|in)\b/); expect(seen.props.missing).toMatch(/^Not possible yet: the full start is covered in about \d+ days\.$/);
  });
  it('shows nothing of the next founder while a wipe waits that will go ahead', () => {
    const html = wipe(asked(s, 'wipe'), waits()); expect(html).toContain('It is already ordered.| It happens when week 3 is resolved.'); expect(html).not.toMatch(/What happens, in order|to confirm|Government grant/); expect(seen.props.missing).toContain('already waiting');
  });
  it('says why one that waits will be refused, with the figures of today', () => {
    const late = { ...asked(ruined(), 'wipe'), refusal: 'Starting over completely is already waiting for this company', refusalKind: 'waiting' }, no = (args: object, figures: object = late) => wipe(figures, { orders: [{ ...waits().orders![0], args }] as never, refused: [{ id: 5, name: 'wipeAccount', reason: 'In 60 weeks' }] as never });
    // For the company there is now, the waits of the preview say it in days. What they do not explain keeps the server's words.
    const html = no({ life: late.life }); expect(html).toMatch(/The order that waits will be refused as things stand\.\| Not possible yet: the full start is covered in about \d+ days\. You can take it back under Orders\./); expect(html).not.toContain('60 weeks'); expect(html).toContain('Missing today|'); expect(seen.props.missing).toContain('already waiting');
    expect(no({ life: 'another' })).toContain('| In 60 weeks. You can take it back'); expect(no({ life: lifeMark(s) }, asked(s, 'wipe'))).toContain('| In 60 weeks. You can take it back');
  });
  it('says plainly what the server says of an order without its company', () => {
    expect(readArgs(ORDER_TYPES.wipeAccount, { confirmName: 'Us' })).toBe(NO_LIFE); expect(readArgs(ORDER_TYPES.resetCompany, {})).toBe(NO_LIFE);
    expect(sayError(new LiveError('bad_arguments', sentence(NO_LIFE)))).toBe(`${NO_LIFE}.`);
  });
});
