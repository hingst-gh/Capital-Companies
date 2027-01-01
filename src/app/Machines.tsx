/** Selling machines out of a building, and the machines the company has on the market. */
import { useMemo, useState } from 'react';
import { K } from '../data/constants.ts';
import { RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import * as E from '../engine/index.ts';
import type { Facility, GameState } from '../engine/index.ts';
import { AskFirst, Ln, Sec, Stepper, Window, money, pct, usd, useSpend } from './kit.tsx';

type Act = (r: string | null) => void;
/** A number of machines: whole, unless it is a part of one. */
const some = (n: number): string => (Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1));
const machines = (n: number): string => `${some(n)} machine${some(n) === '1' ? '' : 's'}`;
const cityName = (s: GameState, id: number): string => s.cities?.find((c) => c.id === id)?.name ?? '';

/** How many, and then one of two ways to sell them: for the full market price once a buyer takes them, or for less at once. Either is one tap. */
export function SellMachines({ s, f, act, onClose }: { s: GameState; f: Facility; act: Act; onClose: () => void }) {
  const most = E.machinesToSell(f), [n, setN] = useState(1), count = Math.min(n, most), sale = E.machineSale(s, f, count);
  const refused = useMemo(() => E.listMachines(E.cloneWorld(s), f.id, count), [s, s.tick, f, count, most]);
  const go = (r: string | null) => { act(r); if (r === null) onClose(); };
  return (
    <Window title="Sell machines" onClose={onClose} foot={<>
      {refused && <p className="amber" role="alert">{refused}.</p>}
      <div className="even">
        <button className="btn pri" disabled={refused !== null} onClick={() => go(E.listMachines(s, f.id, count))}>LIST ON THE MARKET<b>{usd(sale.market)}</b><small>sells when a buyer takes it</small></button>
        <button className="btn pri" disabled={most < 1 || !!f.retool} onClick={() => go(E.sellMachine(s, f.id, count))}>SELL NOW<b>{usd(sale.dealer)}</b><small>{pct(K.machineTradeInFee, 0)} less, paid at once</small></button>
      </div></>}>
      <Stepper label="How many" note="the most worn go first" value={count} set={setN} step={1} min={1} max={most} />
      <Ln label="Their quality">Q{sale.quality.toFixed(0)}</Ln>
      <Ln label="On the books, after depreciation">{usd(sale.book)}</Ln>
      <Ln label="Left in the building">{machines(Math.max(0, E.machineCount(f) - sale.n))}</Ln>
      <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>They leave the building at once either way, and it is set to hold that many fewer. Hours of the crew without a machine are lost. Listed machines do not wear, and you can take them back.</p>
    </Window>
  );
}

/** What is asked about one of our offers: selling it at once, or taking it back. */
export interface ListedAsk { id: number; take: boolean }
/** Our machines on the market. `product`: only those a building can use. Nothing at all while there are none. */
export function ListedMachines({ s, product, ask }: { s: GameState; product?: ProductId; ask: (a: ListedAsk) => void }) {
  const all = E.usedOffers(s).filter((x) => product === undefined || x.product === product);
  if (!all.length) return null;
  return (
    <div data-listed>
      <Sec title="Listed machines" right={`value ${money(all.reduce((a, x) => a + x.book, 0)).slice(1)}`} />
      <div className="rows">{all.map((x) => (
        <div className="listed" key={x.id}>
          <div><span><span className="t1">{machines(x.machines)} · {RECIPES[x.product].name} · Q{x.quality.toFixed(0)}</span><span className="t2">in {cityName(s, x.city)} · listed {x.weeks} wk</span></span><span className="v">{usd(x.ask)}<small>asked</small></span></div>
          <div className="even"><button className="btn" disabled={!x.into.length} onClick={() => ask({ id: x.id, take: true })}>TAKE BACK{!x.into.length && <small>no building has room</small>}</button><button className="btn" onClick={() => ask({ id: x.id, take: false })}>SELL NOW · {usd(x.dealer)}</button></div>
        </div>))}
      </div>
    </div>
  );
}
export function ListedWindow({ s, act, ask, onClose }: { s: GameState; act: Act; ask: ListedAsk; onClose: () => void }) {
  const x = E.usedOffers(s).find((y) => y.id === ask.id), spend = useSpend(s, act);
  if (!x) return null;
  const what = `${machines(x.machines)} at Q${x.quality.toFixed(0)}`;
  if (!ask.take) return (
    <AskFirst s={s} act={act} title="Sell listed machines" pays="A dealer pays" label={(pays) => `SELL NOW · ${usd(pays)}`} order={(w) => E.sellListedNow(w, x.id)} onClose={onClose}>
      <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>{what}, listed for {x.weeks} wk at {usd(x.ask)}. That is {pct(K.machineTradeInFee, 0)} less than the price asked. Left on the market, they sell when a buyer takes them.</p>
    </AskFirst>
  );
  return (
    <Window title="Take machines back" cue={what} onClose={onClose}>
      <p className="sub" style={{ margin: '8px 0', fontSize: 12.5 }}>Which building gets them? One machine can be more or less than one in another building.</p>
      {x.into.map((o) => { const f = s.facilities.find((y) => y.id === o.id)!, name = `${RECIPES[f.recipe].facilityName} L${f.level}`; return (
        <button key={o.id} className="opt" onClick={() => { onClose(); spend({ title: 'Carry the machines back', label: 'TAKE BACK', cost: () => o.freight, run: (credit) => E.unlistMachines(s, x.id, f.id, { credit }) }); }}>
          <span>{name} · {cityName(s, f.city ?? 0)}<small>{RECIPES[f.recipe].name} · adds {machines(o.machines)}{o.all ? '' : ', the rest stays listed'} · {o.freight > 0 ? `freight ${usd(o.freight)}` : 'no freight'}</small></span></button>); })}
      {!x.into.length && <p className="amber">None of our buildings that run on {RECIPES[x.product].name} has room.</p>}
    </Window>
  );
}
