/**
 * Freight screen (MKTS > FREIGHT): what the realm paid to move goods last week, who carried it, the sea and air
 * lanes between cities, and the controls for a player who runs a carrier.
 */
import { useState } from 'react';
import { RECIPES } from '../data/recipes.ts';
import { TRANSPORT } from '../data/transport.ts';
import type { LaneMode } from '../data/transport.ts';
import * as E from '../engine/index.ts';
import type { GameState } from '../engine/index.ts';

const usd = (c: number) => (c < 0 ? '−$' : '$') + Math.abs(Math.round(c / 100)).toLocaleString();
const kusd = (c: number) => { const d = Math.abs(c) / 100; return (c < 0 ? '−$' : '$') + (d >= 1e6 ? (d / 1e6).toFixed(2) + 'M' : d >= 1e4 ? Math.round(d / 1e3) + 'k' : Math.round(d).toLocaleString()); };
const pct = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) + '%' : 'n/a');
const MODE: Record<LaneMode, string> = { sea: 'Sea', air: 'Air' };

export function Freight({ s, act }: { s: GameState; act: (r: string | null) => void }) {
  const [pick, setPick] = useState<{ mode: LaneMode; a: number; b: number } | null>(null);
  const book = s.haul;
  const w = book?.last;
  const cities = s.cities ?? [];
  const name = (i: number) => cities[i]?.name ?? '';
  const depots = s.facilities.filter((f) => f.recipe === E.FREIGHT && f.buildTicksLeft === 0 && !f.paused);
  const mine = E.lanesOf(s);
  const ask = depots.length ? E.carrierAsk(s) : null;
  const pairs: [number, number][] = [];
  for (let a = 0; a < cities.length; a++) for (let b = a + 1; b < cities.length; b++) pairs.push([a, b]);
  const q = pick ? E.laneQuote(s, pick.mode, pick.a, pick.b) : null;
  const hasDepotAt = pick ? depots.some((f) => (f.city ?? 0) === pick.a || (f.city ?? 0) === pick.b) : false;
  return (
    <>
      <div className="sec"><h2>Freight</h2><span>{book ? `price level ${book.index.toFixed(2)} × base` : 'starts next week'}</span></div>
      {w && (
        <div className="kpis">
          <div className="kpi"><span className="lbl">Paid last week</span><b>{kusd(w.paid)}</b><i>all shippers</i></div>
          <div className="kpi"><span className="lbl">Company carriers</span><b>{pct(w.paid ? w.carriers / w.paid : 0)}</b><i>{kusd(w.carriers)} by truck</i></div>
          <div className="kpi"><span className="lbl">Sea and air lanes</span><b>{pct(w.paid ? w.lanes / w.paid : 0)}</b><i>{kusd(w.lanes)}</i></div>
          <div className="kpi"><span className="lbl">Public carrier</span><b>{pct(w.paid ? w.public / w.paid : 0)}</b><i>{kusd(w.public)} leaves</i></div>
        </div>
      )}
      <p className="sub pad">Goods moving between cities pay freight to whoever carries them. Carriers are companies with a {RECIPES[E.FREIGHT].facilityName}; the cheapest for its quality gets the work first. What they cannot carry goes with the public carrier at {pct(TRANSPORT.publicPremium - 1)} over the base rate. Each week's price level is what carriers really charged the week before. Nothing arrives later by any mode: sea, air and truck differ only in cost and in the cities they link.</p>

      <div className="sec"><h2>Our carrier</h2><span>{depots.length ? `${depots.length} depot${depots.length > 1 ? 's' : ''}` : 'no depot'}</span></div>
      {ask ? (
        <div className="pad">
          <div className="kv"><span>Our price for a unit of capacity</span><span>{usd(ask.ask)}</span></div>
          <div className="kv"><span>Public carrier's price</span><span>{usd(E.publicRate())}</span></div>
          <div className="kv"><span>Land freight we can expect this week</span><span>{((s.haulPlan ?? 0) / 1000).toFixed(1)} units</span></div>
          <div className="kv"><span>Land freight we carried last week</span><span>{((s.hauled ?? 0) / 1000).toFixed(1)} units</span></div>
          {ask.score > E.publicRate() && <p className="sub bad" style={{ margin: '6px 0 0' }}>We ask more than the public carrier, so shippers do not use us. Lower the price under OPS &gt; PRICES.</p>}
        </div>
      ) : <p className="sub pad">Build a {RECIPES[E.FREIGHT].facilityName} under OPS &gt; BUILD to carry freight. A depot in a city also lets us open sea and air lanes from there.</p>}

      <div className="sec"><h2>Routes between cities</h2><span>last week, at base rate</span></div>
      <div className="tw"><table className="t">
        <thead><tr><th scope="col">Cities</th><th scope="col">Truck</th><th scope="col">Sea</th><th scope="col">Air</th></tr></thead>
        <tbody>{pairs.map(([a, b]) => {
          const traffic = book?.lastPair?.[E.pairKey(a, b)]?.[0] ?? 0;
          const cell = (mode: LaneMode) => {
            const lq = E.laneQuote(s, mode, a, b);
            if (lq.error) return <td className="muted">{mode === 'sea' && !(E.isCoastal(cities[a]) && E.isCoastal(cities[b])) ? 'inland' : 'too short'}</td>;
            return <td><button className={'btn sm' + (pick && pick.mode === mode && pick.a === a && pick.b === b ? ' on' : '')} onClick={() => setPick({ mode, a, b })}>{lq.room > 0 ? `${pct(Math.min(1, lq.room / Math.max(1, lq.traffic)))} served` : 'none'}</button></td>;
          };
          return <tr key={`${a}:${b}`}><th scope="row">{name(a)} – {name(b)}<br /><span className="tag muted">{Math.round(E.laneQuote(s, 'air', a, b).km)} km{E.isCoastal(cities[a]) ? '' : ` · ${name(a)} inland`}{E.isCoastal(cities[b]) ? '' : ` · ${name(b)} inland`}</span></th><td>{usd(traffic)}</td>{cell('sea')}{cell('air')}</tr>;
        })}</tbody>
      </table></div>
      {pick && q && !q.error && (
        <div className="pad">
          <div className="kv"><span><b>{MODE[pick.mode]} lane, {name(pick.a)} – {name(pick.b)}</b></span><span>{Math.round(q.km)} km</span></div>
          <div className="kv"><span>Price against a truck over the same distance</span><span>{pct(q.priceRatio)}</span></div>
          <div className="kv"><span>Fees this lane's traffic would pay a week</span><span>{usd(q.traffic)}</span></div>
          <div className="kv"><span>Room all carriers have on it</span><span>{usd(q.room)} a week</span></div>
          <div className="kv"><span>One level carries</span><span>{usd(q.capacity)} a week</span></div>
          <div className="kv"><span>One level costs</span><span>{usd(q.cost)}</span></div>
          <p className="sub" style={{ margin: '6px 0' }}>{pick.mode === 'sea' ? 'Sea is cheap per km with heavy port handling, so it pays on long hauls and for bulk goods.' : 'Air charges by size alone, so it pays for small goods and not for bulk.'} {pct(TRANSPORT.lanes[pick.mode].runningShare)} of a lane's fees go on running it. While lanes are too small for all the traffic, shippers pay a price between truck and lane.</p>
          <div className="acts"><button className="btn pri" disabled={!hasDepotAt} onClick={() => act(E.openLane(s, pick.mode, pick.a, pick.b))}>{mine.some((l) => l.mode === pick.mode && l.a === pick.a && l.b === pick.b) ? '+ ADD A LEVEL' : 'OPEN LANE'} · {usd(q.cost)}</button></div>
          {!hasDepotAt && <p className="sub" style={{ margin: '6px 0 0' }}>Needs one of our depots in {name(pick.a)} or {name(pick.b)}.</p>}
        </div>
      )}

      <div className="sec"><h2>Sea and air lanes</h2><span>{book?.lanes.length ?? 0} in the realm</span></div>
      {book?.lanes.length ? (
        <div className="tw"><table className="t">
          <thead><tr><th scope="col">Lane</th><th scope="col">Room/wk</th><th scope="col">Fees last wk</th></tr></thead>
          <tbody>{book.lanes.map((l) => {
            const ours = l.owner === E.ownerKey(s);
            return <tr key={l.id}><th scope="row">{MODE[l.mode]} · {name(l.a)} – {name(l.b)}<br /><span className="tag muted">{ours ? 'ours' : l.owner} · level {l.level}</span></th><td>{kusd(l.level * TRANSPORT.lanes[l.mode].capacityCents)}</td>
              <td>{ours ? <>{kusd(s.laneFees?.[l.id] ?? 0)} <button className="btn sm" onClick={() => act(E.closeLane(s, l.id))}>CLOSE</button></> : <span className="muted">n/a</span>}</td></tr>;
          })}</tbody>
        </table></div>
      ) : <p className="sub pad">No carrier has opened a sea or air lane yet, so everything moves by truck.</p>}
    </>
  );
}
