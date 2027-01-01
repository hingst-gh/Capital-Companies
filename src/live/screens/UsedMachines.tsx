/** Selling machines out of a building, and the machines the company has on the market. Laid out as in the sandbox (`src/app/Machines.tsx`). */
import { useState } from 'react';
import { rules } from '../catalog.ts';
import { clean, count, money, pct, usd } from '../format.ts';
import { machinesText, sellListedLines, sellOffer, takeBackLines } from '../physical.ts';
import type { PlayerView } from '../types.ts';
import { Ln, TightSec } from '../ui.tsx';
import { ActionWindow, Items, Stepper, Window, creditOf, useGive, usePriced } from '../window.tsx';
import { cityOf, productOf, siteName } from './look.ts';
import type { Site } from './look.ts';

/** How many, and then one of two ways to sell them: for the full market price once a buyer takes them, or for less at once. Either is one tap. */
export function SellMachines({ f, onClose }: { f: Site; onClose: () => void }) {
  const m = f.machines, most = Math.ceil((m?.count ?? 0) - 0.01), [n, setN] = useState(1), many = Math.max(1, Math.min(n, most)), sale = sellOffer(m?.groups ?? [], many), fee = rules()?.buildings.tradeInFee, { off, give } = useGive();
  const shut = off || most < 1 || !!f.retool, send = (name: 'listMachines' | 'sellMachine') => { give({ name, args: { id: f.id, count: many } }); onClose(); };
  return (
    <Window title="Sell machines" onClose={onClose}>
      <Stepper label="How many" note="the most worn go first" value={many} set={setN} step={1} min={1} max={most} />
      <Ln label="Their quality">Q{count(sale.quality)}</Ln>
      <Ln label="Left in the building">{machinesText(Math.max(0, (m?.count ?? 0) - sale.n))}</Ln>
      <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>They leave the building at the week's close either way, and it is set to hold that many fewer. Hours of the crew without a machine are lost. Listed machines do not wear, and you can take them back.</p>
      <div className="even" style={{ margin: '10px 0' }}>
        <button className="btn pri" disabled={shut || f.count > 1 || f.buildTicksLeft > 0} onClick={() => send('listMachines')}>LIST ON THE MARKET<b>{usd(sale.ask)}</b><small>sells when a buyer takes it</small></button>
        <button className="btn pri" disabled={shut} onClick={() => send('sellMachine')}>SELL NOW<b>{usd(sale.tradeIn)}</b><small>{fee ? `${clean(pct(fee))} less, ` : ''}paid at once</small></button>
      </div>
    </Window>
  );
}

export interface ListedAsk { listing: number; take: boolean }
/** Our machines on the market. `product`: only those a building can use. Nothing at all while there are none. */
export function ListedMachines({ v, product, ask }: { v: PlayerView; product?: string; ask: (a: ListedAsk) => void }) {
  const all = (v.me.usedMachines ?? []).filter((x) => product === undefined || x.product === product);
  return all.length > 0 && (
    <div data-listed>
      <TightSec title="Listed machines" right={`value ${money(all.reduce((a, x) => a + (x.book ?? 0), 0))}`} />
      <div className="rows">{all.map((x) => (
        <div className="listed" key={x.id}>
          <div><span><span className="t1">{machinesText(x.machines)} · {productOf(x.product)} · Q{count(x.quality)}</span><span className="t2">in {cityOf(v, x.city)} · listed {x.weeks} wk</span></span><span className="v">{usd(x.ask)}<small>asked</small></span></div>
          <div className="even"><button className="btn" disabled={!x.into.length} onClick={() => ask({ listing: x.id, take: true })}>TAKE BACK{!x.into.length && <small>no building has room</small>}</button><button className="btn" onClick={() => ask({ listing: x.id, take: false })}>SELL NOW · {usd(x.tradeIn)}</button></div>
        </div>))}
      </div>
    </div>
  );
}
type Listing = PlayerView['me']['usedMachines'][number];
export function ListedWindow({ v, ask, onClose }: { v: PlayerView; ask: ListedAsk; onClose: () => void }) {
  const x = (v.me.usedMachines ?? []).find((y) => y.id === ask.listing);
  return !x ? null : ask.take ? <TakeBack v={v} x={x} onClose={onClose} /> : <SellListed x={x} onClose={onClose} />;
}
function SellListed({ x, onClose }: { x: Listing; onClose: () => void }) {
  const p = usePriced('sellListedNow', { listing: x.id }, 0);
  return <ActionWindow title="Sell listed machines" onClose={onClose} answer={p} danger label={`SELL NOW · ${usd(x.tradeIn)}`} order={{ name: 'sellListedNow', args: { listing: x.id } }}><Items items={sellListedLines(p.figures, x)} dim={p.figures !== null && !p.current} /></ActionWindow>;
}
function TakeBack({ v, x, onClose }: { v: PlayerView; x: Listing; onClose: () => void }) {
  const [to, setTo] = useState(x.into[0]?.id ?? 0), o = x.into.find((y) => y.id === to) ?? x.into[0], args = { listing: x.id, id: o?.id ?? 0 }, p = usePriced('unlistMachines', args, o?.freight ?? 0);
  return (
    <ActionWindow title="Take machines back" cue={`${machinesText(x.machines)} at Q${count(x.quality)}`} onClose={onClose} answer={p} missing={o ? null : 'No building of ours has room'} pay={{ ...p, rate: v.me.funding.rate }} label="TAKE BACK" order={{ name: 'unlistMachines', args: { ...args, ...creditOf(p.pay) } }}>
      <p className="sub" style={{ margin: '8px 0', fontSize: 12.5 }}>Which building gets them? One machine can be more or less than one in another building.</p>
      {x.into.map((y) => { const f = v.me.facilities.find((z) => z.id === y.id); return f && (
        <button key={y.id} type="button" className={'opt' + (y.id === o.id ? ' on' : '')} role="radio" aria-checked={y.id === o.id} onClick={() => setTo(y.id)}><i aria-hidden="true" />
          <span>{siteName(f)} · {cityOf(v, f.city)}<small>{productOf(f.recipe)} · adds {machinesText(y.machines)}{y.all ? '' : ', the rest stays listed'} · {(y.freight ?? 0) > 0 ? `freight ${usd(y.freight)}` : 'no freight'}</small></span></button>); })}
      {o && <Items items={takeBackLines(p.figures, o, p.pay.need)} dim={p.figures !== null && !p.current} />}
    </ActionWindow>
  );
}
