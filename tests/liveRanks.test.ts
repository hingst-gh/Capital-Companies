/** MKTS, RANKS in the live app: the boards, whose figures they show, and what stands there when there are none. */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LiveError, createClient } from '../src/live/client.ts';
import { behind, boardsOf, layOut, rowOf } from '../src/live/ranks.ts';
import type { RankBoard, RankRow, Ranks } from '../src/live/ranks.ts';
import { sampleClient } from '../src/live/sample/client.ts';
import type { Recording } from '../src/live/sample/client.ts';
import { Boards, sayRanks } from '../src/live/screens/Ranks.tsx';
import { Mkts } from '../src/live/screens/Mkts.tsx';
import type { Client } from '../src/live/client.ts';
import type { Prefs } from '../src/live/ui.tsx';

const json = (name: string) => JSON.parse(readFileSync(new URL(`../src/live/sample/data/${name}.json`, import.meta.url), 'utf8'));
const world = json('world') as Recording['world'], sample = json('ranks') as Ranks, v = world.me.view, US = v.me.company.id, NOT_YET = 'Rankings are published after the first week resolves.';
const row = (rank: number, more: Partial<RankRow> = {}): RankRow => ({ rank, companyId: `x${rank}`, name: `Company ${rank}`, listed: true, value: (1000 - rank) * 1_000_00, rough: false, weeks: 90, monthsCovered: 12, me: false, ...more });
const us = (rank: number, more: Partial<RankRow> = {}): RankRow => row(rank, { companyId: US, name: v.me.company.name, listed: false, me: true, ...more });
const rows = (from: number, to: number, mine?: RankRow): RankRow[] => Array.from({ length: to - from + 1 }, (_, n) => (mine?.rank === from + n ? mine : row(from + n)));
/** A board as the server would cut it: the first hundred, ours, and two on either side of us. */
const board = (total: number, mine: RankRow | null, more: Partial<RankBoard> = {}): RankBoard => ({ id: 'largest', unit: 'money', total, top: rows(1, Math.min(100, total), mine ?? undefined), mine, around: mine ? rows(Math.max(1, mine.rank - 2), Math.min(total, mine.rank + 2), mine) : [], ...more });
const ranks = (...boards: RankBoard[]): Ranks => ({ asOf: { week: 105, month: 2, year: 3 }, boards });
const textOf = (html: string): string => html.replace(/<[^>]*>/g, '\n').replaceAll('&#x27;', "'").replaceAll('&amp;', '&').replace(/\n+/g, '\n');
const html = (r: Ranks, more: { start?: string; all?: boolean; chosen?: string } = {}): string => {
  const out = renderToStaticMarkup(createElement(Boards, { v, ranks: r, open: () => {}, ...more }));
  expect(out).not.toMatch(/NaN|undefined|\bnull\b|Infinity|\[object/);
  return out;
};
const shown = (...a: Parameters<typeof html>): string => textOf(html(...a)), places = (text: string): number[] => [...text.slice(text.indexOf('Company\n')).matchAll(/\n#(\d+)\n/g)].map((m) => Number(m[1]));

describe('a board', () => {
  it('shows our place on every board in the strip, and one board under it', () => {
    const text = shown(ranks(board(212, us(14)), board(212, us(3), { id: 'wealth' })));
    expect(text).toContain('Largest\n#14\nof 212\nWealth\n#3\nof 212\nLargest companies\n212 companies');
    expect(text).toContain('As of the close of Feb Y3.');
    expect(shown(ranks(board(212, us(3), { id: 'wealth' })))).toContain('As of last week.');
    expect(html(ranks(board(20, us(1)), board(20, us(2), { id: 'growth' })), { start: 'growth' })).toMatch(/class="kpi on" role="tab" aria-selected="true"[^>]*><span class="lbl">Growth/);
  });
  it('with us among the first rows has no neighbours after them, and says how far the next one is', () => {
    const text = shown(ranks(board(30, us(4, { value: 900_000_00 }))));
    expect(places(text)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(text).toContain('20 MORE'); expect(text).not.toContain('Around us');
    expect(text).toContain('\n#4\nUs\n$97.0k behind #3\n$900.0k\n');
    expect(html(ranks(board(30, us(4))))).toMatch(/<tr class="tap b"[^>]*>(?:(?!<tr).)*Us/);
  });
  it('with us further down has two neighbours on either side, and opens to all that was sent', () => {
    const far = ranks(board(212, us(141))), closed = shown(far), open = shown(far, { all: true });
    expect(places(closed)).toEqual([1, 2, 3, 4, 5, 139, 140, 141, 142, 143]); expect(closed).toContain('95 MORE'); expect(closed).toContain('Around us');
    expect(places(open)).toEqual([...rows(1, 100).map((x) => x.rank), 139, 140, 141, 142, 143]);
    expect(open).toContain('SHOW FEWER'); expect(open).toContain('The list ends at #100.');
    const within = ranks(board(60, us(41)));
    expect(places(shown(within))).toEqual([1, 2, 3, 4, 5, 39, 40, 41, 42, 43]); expect(shown(within)).toContain('50 MORE');
    expect(places(shown(within, { all: true }))).toEqual(rows(1, 60).map((x) => x.rank));
    // Neighbours that are among the rows already shown do not come twice.
    expect(places(shown(ranks(board(140, us(101))), { all: true }))).toEqual(rows(1, 103).map((x) => x.rank));
  });
  it('shows the months of a young company, and a dash where it is too new to have grown', () => {
    const young = [row(1, { monthsCovered: 5 }), us(2, { monthsCovered: 1 }), row(3)];
    expect(shown(ranks(board(3, young[1], { id: 'profit', unit: 'percent', top: young.map((x) => ({ ...x, value: 0.124 })) })))).toMatch(/Company 1\n5 months\n12.4%[^]*Us\n1 month\n12.4%[^]*Company 3\n12.4%/);
    const fresh = [row(1, { value: 0.124 }), row(2, { value: -0.031 }), us(3, { value: null, monthsCovered: 2 }), row(4, { value: null, monthsCovered: 2 })];
    expect(shown(ranks(board(4, fresh[2], { id: 'growth', unit: 'percent', top: fresh })))).toMatch(/Company 1\n\+12.4%[^]*Company 2\n−3.1%[^]*Us\ntoo new\n–[^]*Company 4\ntoo new\n–/);
  });
  it('shows the place of a private company and no figure, and marks what is rounded', () => {
    const top = [row(1, { listed: false, value: null }), row(2, { rough: true, value: 40_000_000_00 }), us(3, { value: 1_234_500_00 })], text = shown(ranks(board(3, top[2], { top })));
    expect(text).toContain('#1\nCompany 1\nprivate\n–\n'); expect(text).toContain('Company 2\n~$40.0M\n'); expect(text).toContain('Us\n~$38.8M behind #2\n$1.2M\n');
    expect(text).toContain('~ means about. A private company shows its place, not its figures.');
    const exact = shown(ranks(board(3, us(3)))); expect(exact).not.toContain('~'); expect(exact).not.toContain('private');
    // Nothing is said about the distance to a company that shows no figure.
    expect(shown(ranks(board(2, us(2), { top: [top[0], us(2)] })))).not.toContain('behind');
  });
  it('that this app does not know is drawn by its name and unit, and missing parts do no harm', () => {
    const text = shown(ranks({ ...board(3, us(2)), id: 'patents', unit: 'count', top: [row(1, { value: 12 }), us(2, { value: 7 }), row(3, { value: 0 })] }));
    expect(text).toContain('Patents\n#2\nof 3\n'); expect(text).toMatch(/Company 1\n12\n[^]*Us\n5 behind #1\n7\n/);
    expect(shown({ boards: [{ id: 'toString' }] } as unknown as Ranks)).toContain('No company is ranked here yet.');
    expect(shown(ranks({ ...board(1, null), top: [{ rank: 1, companyId: 'x9' } as RankRow] }))).toContain('#1\nx9\n');
    expect(shown(ranks(board(12, null)))).toMatch(/Largest\n–\nof 12\n[^]*We are not ranked here yet\./);
    for (const none of [ranks(), {}, null, { boards: null }]) { expect(boardsOf(none as Ranks)).toEqual([]); expect(shown(none as Ranks)).toContain(NOT_YET); }
  });
});

describe('a chosen company', () => {
  it('stands next to us on every board, without what it keeps to itself', () => {
    const top = [row(1, { listed: false, value: null }), us(2, { value: 50_000_00 })], other = board(300, us(150), { id: 'growth', unit: 'percent' });
    const text = shown(ranks(board(2, top[1], { top }), { ...other, top: [], around: [us(150, { value: 0.1 })], mine: us(150, { value: 0.1 }) }), { chosen: 'x1' }), panel = text.slice(text.lastIndexOf('Board\n'));
    expect(panel).toContain('Largest\n#1\n#2 · $50.0k\nGrowth\n–\n#150 · +10.0%\n');
    expect(panel).toContain('This company is private: it shows its places, not its figures.'); expect(panel).toContain('A dash: it is not among the companies listed there.'); expect(panel).toContain('COMPANY FIGURES');
  });
  it('is found wherever it was sent', () => { const b = board(212, us(141)); expect([rowOf(b, 'x7')?.rank, rowOf(b, 'x142')?.rank, rowOf(b, 'x120'), rowOf({ ...b, around: [] }, US)?.rank]).toEqual([7, 142, null, 141]); });
});

describe('the distance to the next company', () => {
  const at = (top: RankRow[], around: RankRow[] = []) => behind({ ...board(1, null), top, around, mine: [...top, ...around].find((x) => x.me)! });
  it('goes by the row right before ours, as it was sent', () => {
    expect(at([row(1, { value: 10 }), us(2, { value: 4 })])).toEqual({ by: 6, rank: 1, rough: false });
    expect(at([us(1)])).toBeNull();
    expect(at([row(1, { value: 4 }), us(1, { value: 4 })])).toBeNull();
    // Rounding can put the one before us behind us.
    expect(at([row(1, { value: 3, rough: true }), us(2, { value: 4 })])).toBeNull();
    expect(at([row(100, { value: 9 })], [us(101, { value: 4 })])).toEqual({ by: 5, rank: 100, rough: false });
    expect(at([row(100, { value: 9 })], [us(104, { value: 4 })])).toBeNull();
  });
  it('is the same when we stand alone', () => expect(layOut({ ...board(212, null), mine: us(141) }, false).near.map((x) => x.rank)).toEqual([141]));
});

describe('asking for them', () => {
  const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(status === 304 ? null : JSON.stringify(body), { status, headers });
  it('sends the ETag it was given and keeps the answer that still holds, but not for somebody else', async () => {
    const asked: (string | undefined)[] = [], next = [answer(200, sample, { etag: '"a"' }), answer(304, null), answer(200, ranks(), { etag: '"b"' }), answer(200, ranks(), {})];
    const client = createClient({ base: 'http://x', fetch: (async (url: string, init: RequestInit) => { expect(url).toBe('http://x/ranks'); asked.push((init.headers as Record<string, string>)['if-none-match']); return next.shift()!; }) as typeof fetch });
    expect(await client.ranks()).toEqual(sample); expect(await client.ranks()).toEqual(sample); expect(await client.ranks()).toEqual(ranks());
    client.actAs('00000000-0000-4000-8000-000000000001'); await client.ranks();
    expect(asked).toEqual([undefined, '"a"', '"a"', undefined]);
  });
  it('says one calm line to a server without them, and lets anything else be tried again', async () => {
    const client = createClient({ base: 'http://x', fetch: (async () => answer(404, { error: { code: 'not_found', message: 'There is nothing here' } })) as typeof fetch });
    expect(await client.ranks().catch(sayRanks)).toEqual({ ranks: null, said: NOT_YET, again: false });
    expect(sayRanks(new LiveError('offline', 'The game cannot be reached.'))).toEqual({ ranks: null, said: 'The game cannot be reached.', again: true });
  });
  it('is a sub-tab of MKTS that says so while it waits', () => {
    const text = textOf(renderToStaticMarkup(createElement(Mkts, { v, prefs: {} as Prefs, setPrefs: () => {}, client: {} as Client, start: 'RANKS' })));
    expect(text).toContain('Loading the rankings…'); expect(text).toContain('FREIGHT\nRANKS\n');
  });
});

describe('the sample', () => {
  it('has boards of the recorded companies, with what a player may see', async () => {
    const client = sampleClient({ world, statements: json('statements'), previews: json('previews'), ranks: sample }), { boards } = await client.ranks();
    expect(boards.map((b) => b.id)).toEqual(['wealth', 'largest', 'profit', 'growth', 'research']);
    for (const b of boards) {
      expect(b.total).toBe(b.top.length); expect(b.mine?.companyId).toBe(US);
      for (const x of b.top) { const c = v.companies.find((y) => y.id === x.companyId); expect([c?.name, c?.listed]).toEqual([x.name, x.listed]); if (!x.me && !x.listed) expect(x.value).toBeNull(); }
      shown(sample, { start: b.id, all: true, chosen: 'c14' });
    }
    await client.signOut(); await expect(client.ranks()).rejects.toMatchObject({ code: 'not_signed_in' });
  });
});
