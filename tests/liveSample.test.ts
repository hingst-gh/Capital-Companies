/** The preview with sample data: the live app's store on a recording, with nothing sent anywhere. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LiveError } from '../src/live/client.ts';
import { stageOf } from '../src/live/clock.ts';
import { NO_FIGURES, ONLY, sampleClient } from '../src/live/sample/client.ts';
import type { Recording } from '../src/live/sample/client.ts';
import { keep, kept, keyOf, shifted } from '../src/live/sample/recording.ts';
import type { Kept } from '../src/live/sample/recording.ts';
import { createStore } from '../src/live/store.ts';

const text = (name: string): string => readFileSync(new URL(`../src/live/sample/data/${name}.json`, import.meta.url), 'utf8');
const recording: Recording = { world: JSON.parse(text('world')), statements: JSON.parse(text('statements')), previews: JSON.parse(text('previews')), ranks: JSON.parse(text('ranks')) };
const HOUR = 3_600_000, settled = (): Promise<void> => new Promise((go) => setTimeout(go, 0));
const fails = async (work: Promise<unknown>): Promise<LiveError> => { try { await work; } catch (e) { expect(e).toBeInstanceOf(LiveError); return e as LiveError; } throw new Error('it went through'); };

describe('the recording', () => {
  it('finds an answer however the question is put together, and puts a shortened one back together', () => {
    const a = { preview: 'build', args: { city: 1, recipe: 'F1' } }, b = { args: { credit: 5, recipe: 'F1', city: 1 }, preview: 'build' };
    expect(keyOf(a)).toBe(keyOf({ args: { recipe: 'F1', credit: undefined, city: 1 }, preview: 'build' }));
    const bare = { refusal: 'short', cost: 7, cities: [1, 2] }, paid = { refusal: null, cost: 7, cities: [1, 2] }, all: Record<string, Kept> = { [keyOf(a)]: keep(bare, null, null), [keyOf(b)]: keep(paid, keyOf(a), bare) };
    expect(all[keyOf(b)]).toEqual({ like: keyOf(a), but: { refusal: null } });
    expect(kept(all, keyOf(b))).toEqual(paid);
    expect(kept(all, 'toString')).toBeUndefined();
    expect(keep([1], keyOf(a), bare)).toEqual({ is: [1] });
  });
  it('moves times and nothing else', () => expect(shifted({ at: '2027-01-01T06:00:00.000Z', n: 3, name: '2027', list: [null, '2027-01-01T06:00:00Z'] }, HOUR)).toEqual({ at: '2027-01-01T07:00:00.000Z', n: 3, name: '2027', list: [null, '2027-01-01T07:00:00.000Z'] }));
  it('holds no address of anybody, and an answer to every line it refers to', () => {
    for (const name of ['world', 'statements', 'previews', 'ranks']) expect(text(name).replaceAll('player@example.com', '')).not.toMatch(/[\w.+-]+@[\w-]+\.\w+|[0-9a-f]{8}-1111-/i);
    for (const key of Object.keys(recording.previews)) expect(kept(recording.previews, key), key).toBeDefined();
    for (const c of recording.world.me.view.companies) if (c.listed) expect(recording.statements[c.id], c.id).toBeDefined();
  });
});

describe('the client of the preview', () => {
  it('always has hours left in the week', async () => {
    let now = Date.parse('2030-05-05T12:00:00Z');
    const client = sampleClient(recording, () => now);
    for (let n = 0; n < 40; n++, now += 0.7 * HOUR) {
      const c = await client.clock();
      expect(stageOf(c, now)).toBe('open');
      expect(Date.parse(c.ordersCloseAt!) - now).toBeGreaterThan(0.9 * HOUR);
      expect(c.week).toBe(recording.world.clock.week);
    }
  });
  it('plays the sample company, sends nothing, and lets one out and straight back in', async () => {
    const client = sampleClient(recording), store = createStore(client, { now: Date.now, later: () => () => {}, hidden: () => false });
    store.start(); await settled();
    const s = store.get();
    expect([s.phase, s.trouble, s.view?.me.company.name, s.orders.length]).toEqual(['playing', null, recording.world.me.view.me.company.name, recording.world.orders.length]);
    expect((await fails(store.send('borrow', { amount: 100 }))).message).toBe(ONLY);
    expect((await fails(store.cancel(3))).message).toBe(ONLY);
    expect((await fails(client.request('POST', '/join', { name: 'x' }))).message).toBe(ONLY);
    await settled();
    expect([store.get().phase, store.get().trouble, store.get().orders]).toEqual(['playing', null, s.orders]);
    await store.loadAccount();
    expect(store.get().account?.email).toBe('player@example.com');
    await store.signOut();
    expect(store.get().phase).toBe('signedOut');
    expect((await fails(client.clock())).code).toBe('not_signed_in');
    client.actAs(null); store.start(); await settled();
    expect(store.get().phase).toBe('playing');
    store.stop();
  });
  it('has our earlier periods, which go on from the current ones', async () => {
    const client = sampleClient(recording), { statements } = recording.world.me.view.me.money;
    for (const [report, most] of [['month', 12], ['quarter', 8], ['year', 2]] as const) {
      const { report: named, past } = await client.pastStatements(report);
      expect([named, past.length]).toEqual([report, most]); expect(past[0]).toEqual(statements[report].prior); expect(past.map((x) => x.toTick)).toEqual(past.map((x) => x.toTick).sort((a, b) => b - a));
    }
    await client.signOut(); expect((await fails(client.pastStatements('month'))).code).toBe('not_signed_in');
  });
  it('answers the questions that were recorded, and refuses the others without asking for another try', async () => {
    const client = sampleClient(recording), { result } = await client.preview({ args: { amount: 100, kind: 'borrow' }, preview: 'debt' });
    expect(result).toMatchObject({ kind: 'borrow', refusal: null });
    const no = await fails(client.preview({ preview: 'debt', args: { kind: 'borrow', amount: 12_345 } }));
    expect([no.code, no.message]).toEqual(['preview_failed', NO_FIGURES]);
  });
});
