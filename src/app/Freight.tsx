/**
 * Freight screen (MKTS > FREIGHT): what the realm paid to move goods last week, who carried it, the sea and air
 * lanes between cities, ports and airfields, and the controls for a player who runs a carrier.
 */
import { Fragment, useState } from 'react';
import { K } from '../data/constants.ts';
import { RECIPES } from '../data/recipes.ts';
import { TRANSPORT } from '../data/transport.ts';
import type { LaneMode, TerminalKind } from '../data/transport.ts';
import * as E from '../engine/index.ts';
import type { GameState, Tenure, Terminal } from '../engine/index.ts';
import { TenureToggle, cash, terminalUse } from './Land.tsx';
import { BuildTimer } from './Quickstart.tsx';
import { AskFirst, useSpend } from './kit.tsx';

const usd = (c: number) => (c < 0 ? '−$' : '$') + Math.abs(Math.round(c / 100)).toLocaleString();
const kusd = (c: number) => { const d = Math.abs(c) / 100; return (c < 0 ? '−$' : '$') + (d >= 1e6 ? (d / 1e6).toFixed(2) + 'M' : d >= 1e4 ? Math.round(d / 1e3) + 'k' : Math.round(d).toLocaleString()); };
const pct = (x: number) => (Number.isFinite(x) ? (Math.round(x * 100) + '%').replace('-', '−') : 'n/a');
const MODE: Record<LaneMode, string> = { sea: 'Sea', air: 'Air' };

const TERMINAL_KINDS: TerminalKind[] = ['port', 'airport'];
/** A terminal's last week after every cost of its own, in cents. */
const weekOf = (t: Terminal) => (t.last ? t.last.fee - t.last.upkeep - t.last.wages - t.last.depreciation - t.last.propertyTax - t.last.rent : 0);

/** Ports and airfields as buildings: ours, how full every city's are, and the quote for a new one or for more levels. */
function Terminals({ s, act }: { s: GameState; act: (r: string | null) => void }) {
  const [pick, setPick] = useState<{ kind: TerminalKind; city: number } | null>(null);
  const [levels, setLevels] = useState(1), [closing, setClosing] = useState(false);
  const [lease, setLease] = useState<Tenure>(E.defaultTenure());
  const cities = s.cities ?? [], mine = E.terminalsOf(s), index = s.haul?.index || 1;
  const own = pick ? mine.find((t) => t.kind === pick.kind && t.city === pick.city) : undefined;
  const q = pick ? E.terminalQuote(s, pick.kind, pick.city, levels, lease) : null;
  const open = (kind: TerminalKind, city: number) => {
    const t = mine.find((x) => x.kind === kind && x.city === city);
    setPick({ kind, city }); setClosing(false); setLevels(1); setLease(t ? E.terminalTenure(t) : E.defaultTenure());
  };
  const spend = useSpend(s, act);
  const word = (k: TerminalKind) => (k === 'port' ? 'port' : 'airfield');
  return (
    <>
      <div className="sec"><h2>Our ports and airfields</h2><span>{mine.length || 'none'}</span></div>
      {mine.length > 0 && (
        <div className="tw"><table className="t">
          <thead><tr><th scope="col">Terminal</th><th scope="col">Crew</th><th scope="col">Use</th><th scope="col">Week</th></tr></thead>
          <tbody>{mine.map((t) => {
            const room = E.roomOfTerminal(t) * index, net = weekOf(t);
            return (
              <Fragment key={t.id}><tr className={'tap' + (own === t ? ' sel' : '')} onClick={() => open(t.kind, t.city)}>
                <th scope="row"><b>{E.TERMINAL_NAME[t.kind]}, {cities[t.city]?.name}</b><br /><span className="tag muted">level {t.level}{t.adding ? ` · +${t.adding.levels} in ${t.adding.ticksLeft} wk` : ''}</span></th>
                <td>{E.terminalStaff(t).toFixed(1)} of {E.terminalCrew(t)}</td><td>{t.level > 0 ? pct((t.last?.fee ?? 0) / Math.max(1, room)) : '—'}</td><td className={net < 0 ? 'bad' : 'good'}>{t.last ? cash(net) : '—'}</td>
              </tr>
              {t.adding && t.adding.ticksLeft > 0 && <tr className="under"><td colSpan={4} style={{ paddingTop: 8 }}><BuildTimer s={s} act={act} target={{ kind: 'terminal', id: t.id }} left={t.adding.ticksLeft} word="Opens" total={K.buildTicks} /></td></tr>}</Fragment>
            );
          })}</tbody>
        </table></div>
      )}
      <p className="sub pad" style={{ margin: 0 }}>Ports load sea freight and airfields load air freight, for a fee. Companies' own work first; the city's takes what is left, up to its room. When all are full, the rest goes by truck.</p>
      <div className="tw"><table className="t">
        <thead><tr><th scope="col">City</th><th scope="col">City's room</th><th scope="col">Companies'</th><th scope="col" /></tr></thead>
        <tbody>{cities.flatMap((c) => TERMINAL_KINDS.filter((kind) => E.publicTerminalRoom(s, kind, c.id) > 0).map((kind) => {
          const u = terminalUse(s, kind, c.id), full = u.public / u.publicRoom, on = pick?.kind === kind && pick.city === c.id;
          return (
            <tr key={`${kind}:${c.id}`}><th scope="row">{c.name}<br /><span className="tag muted">{word(kind)}</span></th>
              <td>{cash(u.publicRoom)}/wk<br /><span className={full > 0.9 ? 'bad' : 'muted'} style={{ fontSize: 11 }}>{pct(full)} full</span></td>
              <td>{u.companyRoom > 0 ? <>{cash(u.companyRoom)}/wk<br /><span className="muted" style={{ fontSize: 11 }}>{pct(u.company / u.companyRoom)} full</span></> : '–'}</td>
              <td><button className={'btn sm' + (on ? ' on' : '')} onClick={() => open(kind, c.id)}>{mine.some((t) => t.kind === kind && t.city === c.id) ? 'OURS' : 'QUOTE'}</button></td></tr>
          );
        }))}</tbody>
      </table></div>
      {pick && q && (
        <div className="pad">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><b>{own ? 'Expand our' : 'New'} {word(pick.kind)}, {cities[pick.city]?.name}</b><TenureToggle value={lease} set={setLease} /></div>
          <div className="ctl" style={{ padding: '7px 0' }}><span><span className="t1">Levels to build</span><span className="t2">one handles {cash(TRANSPORT.terminals[pick.kind].capacityCents)} a week</span></span>
            <button className="step" aria-label="Fewer levels" disabled={levels <= 1} onClick={() => setLevels(levels - 1)}>−</button><span className="v">{levels}</span>
            <button className="step" aria-label="More levels" onClick={() => setLevels(levels + 1)}>+</button></div>
          {q.error ? <p className="bad">{q.error}</p> : <>
            <div className="kv"><span>Works</span><span>{usd(q.works)}</span></div>
            <div className="kv"><span>Land, {q.landUnits} units of {TRANSPORT.terminals[pick.kind].district}</span><span>{lease === 'buy' ? usd(q.land) : `${usd(q.rent)} a week`}</span></div>
            <div className="kv"><span>Handling the city's lanes bring</span><span>{cash(q.traffic)}/wk</span></div>
            <div className="kv"><span>Room already there or being built</span><span>{cash(q.companyRoom + q.publicRoom)}/wk</span></div>
            <div className="kv"><span>Expected use of the new levels</span><span>{pct(q.use)}</span></div>
            <div className="kv"><span>Fees · crew of {q.crew} · other costs</span><span>{usd(q.fee)} · {usd(-q.wages)} · {usd(-(q.upkeep + q.depreciation + q.propertyTax + q.rent + q.overhead))}</span></div>
            <div className="kv" style={{ fontWeight: 600 }}><span>Profit after tax, a week · return a year</span><span className={q.afterTax < 0 ? 'bad' : 'good'}>{usd(q.afterTax)} · {pct(q.roic)}</span></div>
          </>}
          <div className="acts" style={{ padding: '10px 0 0' }}>
            <button className="btn pri" disabled={!!q.error || !!own?.adding} onClick={() => spend({ title: `${own ? 'Expand our' : 'Build a'} ${word(pick.kind)}`.replace('a airfield', 'an airfield'), label: own ? 'EXPAND' : 'BUILD', cost: () => E.terminalQuote(s, pick.kind, pick.city, levels, lease).cost, run: (credit) => (own ? E.expandTerminal(s, own.id, levels, lease, { credit }) : E.openTerminal(s, pick.kind, pick.city, { levels, tenure: lease, credit })) })}>{own ? `EXPAND TO L${E.terminalLevels(own) + levels}` : `BUILD ${word(pick.kind).toUpperCase()}`} · {usd(q.cost)} · {K.buildTicks} WK</button>
            {own && <button className="btn" onClick={() => setClosing(true)}>CLOSE · GET {usd(E.terminalSaleValue(s, own))}</button>}
          </div>
          {own?.adding && <p className="sub" style={{ margin: '6px 0 0' }}>It can be expanded again once the levels under way are open.</p>}
        </div>
      )}
      {closing && own && (
        <AskFirst s={s} act={act} title={`Close our ${word(own.kind)}, ${cities[own.city]?.name}`} label={(pays) => `CLOSE IT · GET ${usd(pays)}`} order={(x) => E.closeTerminal(x, own.id)} onClose={() => setClosing(false)} done={() => { setClosing(false); setPick(null); }}>
          <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>The works are sold at a discount, and {own.land?.owned ? 'the land goes back to the city' : 'the lease of the land ends'}. Its crew leaves. It happens at once and cannot be taken back.</p>
        </AskFirst>
      )}
    </>
  );
}

export function Freight({ s, act }: { s: GameState; act: (r: string | null) => void }) {
  const [pick, setPick] = useState<{ mode: LaneMode; a: number; b: number } | null>(null);
  const spend = useSpend(s, act), [closing, setClosing] = useState<number | null>(null);
  const book = s.haul;
  const w = book?.last;
  // The cities' own handling fees are booked with the public carrier; here they are shown apart.
  const cityFees = w?.cityTerminals ?? 0;
  const cities = s.cities ?? [];
  const name = (i: number) => cities[i]?.name ?? '';
  const depots = s.facilities.filter((f) => f.recipe === E.FREIGHT && f.buildTicksLeft === 0 && !f.paused);
  const mine = E.lanesOf(s), lane = mine.find((l) => l.id === closing);
  const ask = depots.length ? E.carrierAsk(s) : null;
  const pairs: [number, number][] = [];
  for (let a = 0; a < cities.length; a++) for (let b = a + 1; b < cities.length; b++) pairs.push([a, b]);
  const q = pick ? E.laneQuote(s, pick.mode, pick.a, pick.b) : null;
  const hasDepotAt = pick ? depots.some((f) => (f.city ?? 0) === pick.a || (f.city ?? 0) === pick.b) : false;
  return (
    <>
      <div className="sec"><h2>Freight</h2><span>{book ? `price level ${book.index.toFixed(2)} × base` : 'starts next week'}</span></div>
      {w && (
        <div className="kpis" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          <div className="kpi"><span className="lbl">Paid last week</span><b>{kusd(w.paid)}</b><i>all shippers</i></div>
          <div className="kpi"><span className="lbl">Company trucks</span><b>{pct(w.paid ? w.carriers / w.paid : 0)}</b><i>{kusd(w.carriers)}</i></div>
          <div className="kpi"><span className="lbl">Public carrier</span><b>{pct(w.paid ? (w.public - cityFees) / w.paid : 0)}</b><i>{kusd(w.public - cityFees)} by truck</i></div>
          <div className="kpi"><span className="lbl">Sea, air lanes</span><b>{pct(w.paid ? w.lanes / w.paid : 0)}</b><i>{kusd(w.lanes)}</i></div>
          <div className="kpi"><span className="lbl">Company ports</span><b>{pct(w.paid ? (w.terminals ?? 0) / w.paid : 0)}</b><i>{kusd(w.terminals ?? 0)} handling</i></div>
          <div className="kpi"><span className="lbl">City ports</span><b>{pct(w.paid ? cityFees / w.paid : 0)}</b><i>{kusd(cityFees)} handling</i></div>
        </div>
      )}
      <p className="sub pad">Goods moving between cities pay freight to whoever carries them. Carriers are companies with a {RECIPES[E.FREIGHT].facilityName}; the cheapest for its quality gets the work first. What they cannot carry goes with the public carrier at {pct(TRANSPORT.publicPremium - 1)} over the base rate. Loading at ports and airfields is paid on its own, and both count as ports above. Each week's price level is what carriers really charged the week before. Nothing arrives later by any mode: sea, air and truck differ only in cost and in the cities they link.</p>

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
          <div className="acts"><button className="btn pri" disabled={!hasDepotAt} onClick={() => spend({ title: `${MODE[pick.mode]} lane, ${name(pick.a)} – ${name(pick.b)}`, label: 'PAY', cost: () => E.laneQuote(s, pick.mode, pick.a, pick.b).cost, run: (credit) => E.openLane(s, pick.mode, pick.a, pick.b, { credit }) })}>{mine.some((l) => l.mode === pick.mode && l.a === pick.a && l.b === pick.b) ? '+ ADD A LEVEL' : 'OPEN LANE'} · {usd(q.cost)}</button></div>
          {!hasDepotAt && <p className="sub" style={{ margin: '6px 0 0' }}>Needs one of our depots in {name(pick.a)} or {name(pick.b)}.</p>}
        </div>
      )}

      <Terminals s={s} act={act} />

      <div className="sec"><h2>Sea and air lanes</h2><span>{book?.lanes.length ?? 0} in the realm</span></div>
      {book?.lanes.length ? (
        <div className="tw"><table className="t">
          <thead><tr><th scope="col">Lane</th><th scope="col">Room/wk</th><th scope="col">Fees last wk</th></tr></thead>
          <tbody>{book.lanes.map((l) => {
            const ours = l.owner === E.ownerKey(s);
            return <tr key={l.id}><th scope="row">{MODE[l.mode]} · {name(l.a)} – {name(l.b)}<br /><span className="tag muted">{ours ? 'ours' : E.nameOfId(E.worldOf(s), l.owner)} · level {l.level}</span></th><td>{kusd(l.level * TRANSPORT.lanes[l.mode].capacityCents)}</td>
              <td>{ours ? <>{kusd(s.laneFees?.[l.id] ?? 0)} <button className="btn sm" onClick={() => setClosing(l.id)}>CLOSE</button></> : <span className="muted">n/a</span>}</td></tr>;
          })}</tbody>
        </table></div>
      ) : <p className="sub pad">No carrier has opened a sea or air lane yet, so everything moves by truck.</p>}
      {lane && (
        <AskFirst s={s} act={act} title={`Close ${lane.mode} lane, ${name(lane.a)} – ${name(lane.b)}`} label={(pays) => `CLOSE THE LANE · GET ${usd(pays)}`} order={(x) => E.closeLane(x, lane.id)} onClose={() => setClosing(null)}>
          <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>What can be sold of the lane is sold, all its levels at once. Goods on this route go by truck again, or with another carrier. It happens at once and cannot be taken back.</p>
        </AskFirst>
      )}
    </>
  );
}
