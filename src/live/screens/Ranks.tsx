/** MKTS, RANKS: the players' companies side by side, one board at a time. Places only: nothing is won with them. */
import { useEffect, useState } from 'react';
import { LiveError, sayError } from '../client.ts';
import type { Client } from '../client.ts';
import { useDesktop, useTap } from '../desktop.ts';
import { clean, count, money, pct } from '../format.ts';
import { MONTH, Row, Screen, Table, Title, YEAR_MONTHS, many, monthYear } from '../figures.tsx';
import type { Cell } from '../figures.tsx';
import { behind, boardsOf, keepsOut, layOut, rowOf } from '../ranks.ts';
import type { PlayerView, RankBoard, RankRow, Ranks as Answer } from '../types.ts';
import { Chev, Panel } from '../ui.tsx';
import { NONE, shortIndustry } from './Company.tsx';
import type { OpenCompany } from './Company.tsx';

/** What a board is called, what its figure is, and what that means. `weekly`: as of the last finished week, and not the last closed month. */
interface About { name: string; title: string; figure: string; what: string; weekly?: boolean; /** A young company has fewer months than the board covers. */ months?: boolean; /** A change, with its sign. */ change?: boolean }
const BOARDS: Record<string, About> = {
  wealth: { name: 'Wealth', title: 'Personal wealth', figure: 'Wealth', what: "The founder's own cash and investments, without the stake in their own company.", weekly: true },
  largest: { name: 'Largest', title: 'Largest companies', figure: 'Sales', what: 'Sales of the last 12 closed months.', months: true },
  profit: { name: 'Return', title: 'Return on equity', figure: 'Return', what: 'Net profit of the last 12 closed months, over average equity.', months: true },
  growth: { name: 'Growth', title: 'Fastest growing', figure: 'Growth', what: 'Sales of the last 3 closed months against the 3 before.', change: true },
  research: { name: 'Research', title: 'Research leaders', figure: 'Products', what: 'Products the company leads in research.', weekly: true },
};
const about = (id: string): About => { const name = id.charAt(0).toUpperCase() + id.slice(1); return Object.hasOwn(BOARDS, id) ? BOARDS[id] : { name, title: name, figure: 'Figure', what: '' }; };
const NOT_YET = 'Rankings are published after the first week resolves.', known = (x: number | null | undefined): x is number => typeof x === 'number' && Number.isFinite(x);

/** About so much money: two digits that count, as the server rounds it, and no decimal after them. */
const roughly = (cents: number): string => '~' + money(Number(cents.toPrecision(2))).replace(/(\d\d)\.0(?=[kMB])/, '$1');
/** A figure in the unit of its board. */
function figure(b: RankBoard, x: RankRow): string | null {
  if (!known(x.value)) return null;
  if (x.rough && b.unit === 'money') return roughly(x.value);
  const text = b.unit === 'money' ? money(x.value) : b.unit === 'percent' ? pct(x.value, 1, about(b.id).change) : count(x.value);
  return x.rough ? '~' + clean(text) : text;
}
/** The small line under a name: what has to be known to read the row. */
function under(b: RankBoard, x: RankRow): string | undefined {
  const a = about(b.id), months = x.monthsCovered, gap = x.me ? behind(b) : null, closed = !x.me && !x.listed && !known(x.value);
  const by = gap && (b.unit === 'money' ? (gap.rough ? roughly(gap.by) : money(gap.by)) : b.unit === 'percent' ? `${(gap.by * 100).toFixed(1)} pt` : count(gap.by));
  return [closed && 'private', !closed && a.change && !known(x.value) && 'too new', a.months && known(months) && months < YEAR_MONTHS && many(months, 'month'),
    // Less than what is shown would read as nothing.
    gap && !/^~?(\$0|0\.0 pt)$/.test(by!) && `${by} behind #${gap.rank}`].filter(Boolean).join(' · ') || undefined;
}
const asOf = (r: Answer, weekly: boolean | undefined): string => {
  const d = r.closed;
  return weekly ? 'As of last week.' : known(d?.month) && known(d?.year) && d.month >= 1 && d.month <= YEAR_MONTHS && d.year >= 1 ? `As of the close of ${monthYear(((d.year - 1) * YEAR_MONTHS + d.month) * MONTH)}.` : '';
};

interface Got { ranks: Answer | null; said: string; again: boolean }
/** What to say when there is no answer. A server without the route, or without a world yet, has simply published none. */
export function sayRanks(e: unknown): Got { return e instanceof LiveError && (e.code === 'not_found' || e.code === 'world_not_ready') ? { ranks: null, said: NOT_YET, again: false } : { ranks: null, said: sayError(e), again: true }; }
/** Asks for the boards when the sub-tab opens, and again when a new week is published. */
export function Ranks({ v, client, open }: { v: PlayerView; client: Client; open: OpenCompany }) {
  const [got, setGot] = useState<Got>({ ranks: null, said: '', again: false }), [tries, setTries] = useState(0);
  useEffect(() => {
    let gone = false;
    setGot((g) => ({ ...g, said: '', again: false }));
    client.ranks().then((ranks) => { if (!gone) setGot({ ranks, said: '', again: false }); }, (e: unknown) => { if (!gone) setGot(sayRanks(e)); });
    return () => { gone = true; };
  }, [client, v.tick, tries]);
  if (got.ranks) return <Boards v={v} ranks={got.ranks} open={open} />;
  return <Screen><Title text="Ranks" /><p className="pad sub" role="status">{got.said || 'Loading the rankings…'}{got.again && <button className="btn" style={{ display: 'block', marginTop: 10 }} onClick={() => setTries(tries + 1)}>TRY AGAIN</button>}</p></Screen>;
}

/** `start`, `all` and `chosen`: what is open from the start. */
export function Boards({ v, ranks, open, start, all: whole = false, chosen = null }: { v: PlayerView; ranks: Answer; open: OpenCompany; start?: string; all?: boolean; chosen?: string | null }) {
  const [id, setId] = useState(start), [all, setAll] = useState(whole), [sel, setSel] = useState(chosen), wide = useDesktop(), tap = useTap();
  const boards = boardsOf(ranks), b = boards.find((x) => x.id === id) ?? boards[0];
  if (!b) return <Screen><Title text="Ranks" /><p className="pad sub" role="status">{NOT_YET}</p></Screen>;
  const a = about(b.id), { first, more, near } = layOut(b, all), shown = [...first, ...near], rival = sel === null ? null : boards.map((x) => rowOf(x, sel)).find((x) => x) ?? null;
  const rough = shown.some((x) => x.rough), hidden = shown.some((x) => !x.me && !x.listed && !known(x.value)), cols = (names: boolean): [string, number][] => (wide ? [['Company', 54], ['Industry', 24], [a.figure, 22]] as [string, number][] : [['Company', 70], [a.figure, 30]] as [string, number][]).map(([name, w]) => [names ? name : '', w]);
  const row = (x: RankRow) => {
    const text = figure(b, x), industry = v.companies.find((c) => c.id === x.companyId)?.industry, sub = under(b, x);
    const worth: Cell = text === null ? NONE : { text, tone: b.unit !== 'percent' ? '' : x.value! < 0 ? 'bad' : a.change && x.value! > 0 ? 'good' : '' };
    return <Row key={x.companyId} bold={x.me} sel={sel === x.companyId} tap={() => (x.me ? open(x.companyId, 'RANKS') : setSel(x.companyId))}
      head={{ text: <span className="ranked"><span className="mono muted">#{x.rank}</span><span>{x.me ? 'Us' : x.name || x.companyId}{sub && <small>{sub}</small>}</span></span> }} cells={[...(wide ? [industry ? shortIndustry(industry) : NONE] : []), worth]} />;
  };
  return (
    <>
      <div className="kpis strip" role="tablist" aria-label="Board" style={{ gridTemplateColumns: `repeat(${boards.length > 5 ? Math.ceil(boards.length / 2) : Math.max(boards.length, 2)}, minmax(0, 1fr))` }}>
        {boards.map((x) => <button key={x.id} className={'kpi' + (x === b ? ' on' : '')} role="tab" aria-selected={x === b} onClick={() => { setId(x.id); setAll(false); }}>
          <span className="lbl">{about(x.id).name}</span><b>{x.mine ? `#${x.mine.rank}` : '–'}</b><i>of {count(x.total)}</i>
        </button>)}
      </div>
      <Screen chosen={sel} dock={rival && <RivalPanel boards={boards} rival={rival} open={open} onClose={() => setSel(null)} />}>
        <Title text={a.title} right={b.total === 1 ? '1 company' : `${count(b.total)} companies`} />
        <p className="sub pad" style={{ paddingTop: 0 }}>{a.what && `${a.what} ${asOf(ranks, a.weekly)}`}</p>
        {!first.length ? <p className="sub pad">No company is ranked here yet.</p> : <Table cols={cols(true)}>{first.map(row)}</Table>}
        {more > 0 && <button className="more" aria-expanded={false} onClick={() => setAll(true)}>{more} MORE<Chev dir="d" /></button>}
        {all && b.top.length > layOut(b, false).first.length && <button className="more" aria-expanded onClick={() => setAll(false)}>SHOW FEWER<Chev dir="u" /></button>}
        {near.length > 0 && <><div className="lbl pad">Around us</div><Table cols={cols(false)}>{near.map(row)}</Table></>}
        {!b.mine && first.length > 0 && <p className="sub pad">{v.me.company.frozen ? 'We are not ranked while our company is frozen.' : 'We are not ranked here yet.'}</p>}
        {all && b.total > b.top.length && <p className="sub pad">The list ends at #{b.top.at(-1)?.rank}.</p>}
        {(keepsOut(b) || shown.some((x) => !x.me)) && <p className="sub pad">{[rough && '~ means about.', hidden && 'A private company shows its place, not its figures.', keepsOut(b) && 'Private companies publish nothing, so those of other players are not ranked here.',
          shown.some((x) => !x.me) && `${tap} a company to see its places next to ours.`].filter(Boolean).join(' ')}</p>}
      </Screen>
    </>
  );
}

/** One company on every board, next to ours. */
function RivalPanel({ boards, rival, open, onClose }: { boards: RankBoard[]; rival: RankRow; open: OpenCompany; onClose: () => void }) {
  const cell = (b: RankBoard, x: RankRow | null): Cell | string => { const text = x && figure(b, x); return !x ? NONE : text ? `#${x.rank} · ${text}` : `#${x.rank}`; }, rows = boards.map((b) => ({ b, them: rowOf(b, rival.companyId) })), /** Private, and only on the board that has nothing to do with its books. */ out = !rival.listed && rows.every(({ b, them }) => !them || b.id === 'wealth');
  const notes = [rows.some(({ them }) => them?.rough) && '~ means about.', rows.some(({ them }) => them && !them.listed && !known(them.value)) && 'This company is private: it shows its places, not its figures.',
    out ? "This company is private and publishes nothing, so only its founder's wealth is ranked." : rows.some(({ b, them }) => !them || !b.mine) && 'A dash: not ranked there, or too far down to be shown.'].filter(Boolean);
  return (
    <Panel tall title={rival.name || rival.companyId} onClose={onClose}>
      <Table low cols={[['Board', 24], ['Them', 38], ['Us', 38]]}>{rows.map(({ b, them }) => <Row key={b.id} head={about(b.id).name} cells={[cell(b, them), cell(b, b.mine)]} />)}</Table>
      {notes.length > 0 && <p className="sub" style={{ marginTop: 8 }}>{notes.join(' ')}</p>}
      <button className="more way-in" onClick={() => open(rival.companyId, 'RANKS')}>COMPANY FIGURES<Chev /></button>
    </Panel>
  );
}
