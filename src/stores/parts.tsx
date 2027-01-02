/**
 * Store standard, prestige and clearance, as both apps draw them. Like `src/stock` this folder may import React and its sister folders and nothing
 * else: the sandbox hands in what the engine says, the live app what the server sends. Nothing here may say where a store's prestige is heading.
 */
import { Trend } from '../research/parts.tsx';

export interface PrestigeWeek { tick: number | null; now: number; standard: number | null }
/** A building that sells to households. `room`: how much further above the going price its customers go along than at a usual store, as a part of the usual limit. */
export interface Standing { kind: 'store' | 'service' | 'direct'; now: number; standard: number | null; lowest: string | null; room: number; history: readonly PrestigeWeek[] }
/** A good a store sells off, or did last week. `quality`: null once there is none left to sell off. Units in thousandths, money in cents. `price`: what a unit went for on average. */
export interface ClearedGood { product: string; quality: number | null; units: number | null; revenue: number | null; price: number | null }

const whole = (x: number): string => `${Math.round(x * 100)}%`;
/** What a store's prestige does to its prices, in words. */
export const roomWords = (room: number): string => (room >= 0.005 ? `shoppers accept prices up to ${whole(room)} further above the going price than at a usual store`
  : room <= -0.005 ? `shoppers turn away from high prices sooner than at a usual store: the most they accept above the going price is ${whole(-room)} less` : 'shoppers accept prices as far above the going price as at a usual store');
/** What held the standard where it was. */
export const standardWords = (x: Standing, name: (id: string) => string): string => {
  if (x.standard === null) return x.kind === 'store' ? 'Nothing stood on its shelves last week, so it had no standard. Prestige fades in such weeks.' : 'Nothing was sold last week, so there was no standard. Prestige fades in such weeks.';
  if (x.kind !== 'store') return 'The standard is the quality of what was sold last week.';
  return x.lowest ? `${name(x.lowest)} had the lowest quality on the shelves, and that is the standard of the whole store.` : 'The lowest quality on the shelves is the standard of the whole store.';
};
/** Standard and prestige of a building, with the weeks behind them. */
export function PrestigeFigures({ x, name }: { x: Standing; name: (id: string) => string }) {
  const weeks = x.history, last = weeks.length - 1, std = weeks.flatMap((w) => (w.standard === null ? [] : [Math.round(w.standard)])), now = weeks.map((w) => Math.round(w.now)), over = `last ${weeks.length} weeks`;
  return (
    <div data-help="prestige-figures">
      <div className="kpis rs-two">{[['Standard', x.standard === null ? '–' : String(Math.round(x.standard)), 'of 100, last week'], ['Prestige', String(Math.round(x.now)), 'of 100']].map(([label, value, sub]) => <div className="kpi" key={label}><span className="lbl">{label}</span><b>{value}</b><i>{sub}</i></div>)}</div>
      {last > 0 && <div className="rs-past">
        <Trend label={`Prestige · ${weeks.length} wk`} said={`Prestige over the ${over}: from ${now[0]} to ${now[last]} of 100`} data={now} color={now[last] >= now[0] ? 'var(--good)' : 'var(--bad)'} />
        {std.length > 1 && <Trend label="Standard" said={`Standard over the ${over}: from ${std[0]} to ${std[std.length - 1]} of 100`} data={std} color="var(--sub)" />}
      </div>}
      <p className="pad sub" style={{ margin: 0, fontSize: 12 }}>{standardWords(x, name)}{x.kind !== 'service' && ` At this prestige ${roomWords(x.room)}.`}</p>
    </div>
  );
}

/** How each app writes a price and a number of units. */
export interface Writes { price: (cents: number) => string; units: (milli: number) => string }
/** What stands under the clearance setting. */
export const clearanceNotes = ['goods under this quality leave the shelves and are sold off at a marked-down price', 'it goes for all there is of a good, and the stores of this kind buy nothing under it'];
/** What a store sells off now and what last week's clearance brought. */
export function ClearanceGoods({ goods, name, write: w }: { goods: readonly ClearedGood[]; name: (id: string) => string; write: Writes }) {
  if (!goods.length) return <p className="pad muted" style={{ margin: 0, fontSize: 12 }}>Nothing is on clearance, and nothing was last week.</p>;
  return (
    <div className="tw" data-help="clearance-goods"><table className="t">
      <thead><tr><th scope="col">On clearance</th><th scope="col">Q</th><th scope="col">Sold, wk</th><th scope="col">Went for</th></tr></thead>
      <tbody>{goods.map((g) => <tr key={g.product}><th scope="row">{name(g.product)}</th><td>{g.quality === null ? <span className="muted">gone</span> : g.quality.toFixed(1)}</td><td>{w.units(g.units ?? 0)}</td><td>{g.price === null ? '–' : w.price(g.price)}</td></tr>)}</tbody>
    </table></div>
  );
}
/** Where a good for the shelves can come from: the best quality a supplier offers at a price our limits allow, the best at any price, and the quality we make ourselves. Null where there is none. */
export interface Supply { product: string; best: number | null; dear: number | null; made: number | null }
/** Another store of ours of the same kind: its building and city, and the line it will have. */
export interface Beside { at: string; line: number | null }
/** "at A", "at A and at B", "at A, at B and 2 more". `first` stands before them. */
const places = (stores: readonly Beside[], first: readonly string[] = []): string => {
  const more = stores.length - 2, all = [...first, ...stores.slice(0, 2).map((x) => `at ${x.at}`), ...(more > 0 ? [`${more} more`] : [])];
  return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`;
};
/**
 * What the clearance line would leave a store without, as it buys nothing under that line. Stores of a kind buy by the highest line among them, so that one is
 * judged: this store's own `line`, or a higher one of the stores `beside` it. Null while every good can still be had, or while it is not the line that keeps it away.
 */
export function emptyWords(line: number | null | undefined, goods: readonly Supply[], beside: readonly Beside[] = []): string | null {
  const own = line ?? 0, top = Math.max(own, ...beside.map((x) => x.line ?? 0));
  if (!top) return null;
  const has = (q: number | null): boolean => q !== null && q >= top, gone = goods.filter((g) => !has(g.best) && !has(g.made)), n = gone.length;
  if (!gone.some((g) => g.best !== null)) return null;
  const at = `at Q${top} or better${gone.some((g) => has(g.dear)) ? ' within our price limits' : ''}`;
  const none = n === goods.length ? `No supplier offers any of this store's goods ${at}.` : `${n} of ${goods.length} goods ${n === 1 ? 'has' : 'have'} no supplier ${at}.`;
  if (top > own) return `The line of Q${top} ${places(beside.filter((x) => x.line === top))} decides what stores of this kind buy. ${none}`;
  return `${none} ${n === goods.length ? 'The shelves' : n === 1 ? 'That shelf' : 'Those shelves'} would stay empty${beside.length ? ` ${places(beside, ['here'])}` : ''}.`;
}
/** The same as a line under the clearance setting. */
export const EmptyShelves = ({ line, goods, beside }: { line: number | null | undefined; goods: readonly Supply[]; beside?: readonly Beside[] }) => { const text = emptyWords(line, goods, beside); return text && <span className="t2" role="status"><span className="amber" data-help="clearance-empty">{text}</span></span>; };
/** A store that sells goods of less than `below` off, and which goods it has to sell off now, as the lists of goods need to know it. */
export interface Line { store: string; below: number; goods: readonly string[] }
/** Said of a good that at least one of our stores sells off. Null when none does. */
export function belowLine(lines: readonly Line[], good: string): string | null {
  const all = lines.filter((l) => l.goods.includes(good));
  return all.length ? `on clearance: under quality ${Math.max(...all.map((l) => l.below))}` : null;
}
/** Said where the lowest quality to buy is set, while a clearance line stands over it. */
export const floorWords = (floor: number, own: number | null | undefined): string | null => (floor > (own ?? 0) ? `a store's clearance line holds it at ${floor} or better` : null);

// --- the stores of a city -------------------------------------------------------------------------
export interface Front { store: string; /** Its company, or null where that is not public. */ company: string | null; ours?: boolean; standard: number | null; prestige: number | null }
/** Every store in a city, as its shoppers know it: the best known first within each kind. */
export function StoreList({ rows, name, hidden }: { rows: readonly Front[]; name: (store: string) => string; /** Some lines have no name. */ hidden?: boolean }) {
  const kinds = [...new Set(rows.map((r) => r.store))];
  return (
    <section aria-label="Stores">
      <div className="lbl" style={{ marginTop: 10 }}>Stores · standard and prestige</div>
      {!rows.length ? <p className="muted" style={{ margin: '4px 0 0', fontSize: 12 }}>No store is open here.</p> : <div className="tw"><table className="t">
        <thead><tr><th scope="col">Store</th><th scope="col">Standard</th><th scope="col">Prestige</th></tr></thead>
        <tbody>{kinds.flatMap((k) => rows.filter((r) => r.store === k).map((r, n) => <tr key={`${k} ${n}`} className={r.ours ? 'sel' : ''}><th scope="row">{r.company ?? 'Private company'}<span className="tag muted" style={{ display: 'block' }}>{name(r.store)}</span></th><td>{r.standard === null ? '–' : Math.round(r.standard)}</td><td>{Math.round(r.prestige ?? 0)}</td></tr>))}</tbody>
      </table></div>}
      {hidden && <p className="muted" style={{ margin: '4px 0 0', fontSize: 11.5 }}>Whose stores they are is not told for private companies, ours included if it is one.</p>}
    </section>
  );
}
