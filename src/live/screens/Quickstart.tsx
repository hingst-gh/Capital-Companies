/** A founder's first days on OPS: construction with FINISH NOW, and buying ahead of the week with Source Now. Laid out as in the sandbox (`src/app/Quickstart.tsx`). */
import { useContext, useState } from 'react';
import { buildingName, productName, rules } from '../catalog.ts';
import { Changing, SettingsNote } from '../controls.tsx';
import { count, many, price, qty, usd } from '../format.ts';
import { freezeBlock } from '../frozen.ts';
import { amount, boostOn, boostText, finishLines, foundText, lackText, sourceLabel, sourceLines, startItems, underWay } from '../physical.ts';
import type { Target } from '../physical.ts';
import { preview } from '../preview.ts';
import type { Figures } from '../preview.ts';
import { SETTINGS } from '../setting.ts';
import type { OrderArgs, PlayerView } from '../types.ts';
import { Chev } from '../ui.tsx';
import { Acting, ActionWindow, Items, Window, useAsk, useFunded } from '../window.tsx';
import { AskRow } from './Goods.tsx';
import { cityOf, goodsOf, machinesWanted, marketOf, siteName } from './look.ts';
import type { Site } from './look.ts';

type Source = Figures<'sourceNow'>;
type Line = Source['lines'][number];
export interface Goal { kind: Target['kind']; id: number; feature: string | null; name: string }

// --- construction ---------------------------------------------------------------------------
/** The time something still takes, and in the first days the button that ends it. `total` is the time it takes in all, where that is known. */
export function BuildTimer({ v, goal, left, word, total, finish }: { v: PlayerView; goal: Goal; left: number; word: string; total?: number; finish: (g: Goal) => void }) {
  const q = v.me.quickStart, going = underWay(q, goal.kind, goal.id, goal.feature), done = total ? Math.round(4 * (1 - Math.min(1, left / total))) : 0;
  return (
    <div className="timer">
      <span><b>{going ? `${word} in ${left} wk` : `Ordered · ${left} wk of work`}</b>{total !== undefined && <u role="img" aria-label={`${done} of 4 steps done`}>{[0, 1, 2, 3].map((n) => <i key={n} className={n < done ? 'on' : ''} />)}</u>}
        {!going && <small className="muted" style={{ display: 'block', marginTop: 4 }}>{boostOn(q) ? 'Work starts next week. Then you can finish it at once.' : 'Work starts next week.'}</small>}</span>
      {going && boostOn(q) && <button className="btn go" aria-label={`Finish now: ${goal.name}`} onClick={(e) => { e.stopPropagation(); finish(goal); }}>FINISH NOW</button>}
    </div>
  );
}
/** The timer of a building: a new one opens, an expansion or automation reopens it. */
export function SiteTimer({ v, f, finish }: { v: PlayerView; f: Site; finish: (g: Goal) => void }) {
  const fresh = f.level === 1 && !f.automation;
  return <BuildTimer v={v} goal={{ kind: 'building', id: f.id, feature: null, name: siteName(f) }} left={f.buildTicksLeft} word={fresh ? 'Opens' : 'Reopens'} total={fresh ? rules()?.buildings.buildWeeks : undefined} finish={finish} />;
}
export function FinishWindow({ goal, onClose }: { goal: Goal; onClose: () => void }) {
  const p = useAsk(preview('finishNow', {})), args = { kind: goal.kind, id: goal.id, ...(goal.feature ? { feature: goal.feature } : {}) } as OrderArgs['finishNow'];
  const gone = p.figures !== null && p.current && !p.figures.items.some((x) => x.target.kind === goal.kind && x.target.id === goal.id && (x.target.feature ?? null) === goal.feature);
  return (
    <ActionWindow title="Finish now" cue={goal.name} onClose={onClose} answer={p} atOnce missing={gone ? (goal.kind === 'survey' ? 'That survey is no longer under way.' : 'Nothing is being built there any more.') : null} label="FINISH IT · $0" order={{ name: 'finishNow', args }}>
      <Items items={finishLines(p.figures, goal)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
export function BoostLines({ v }: { v: PlayerView }) { const t = boostText(v.me.quickStart); return t && <div className="boost">{t.head && <b>{t.head}</b>}{t.text}</div>; }

// --- source now -----------------------------------------------------------------------------
/** Buildings that run on machines, hold none and are not told to buy any: they make nothing, and nothing is bought for them. */
export const withoutMachines = (v: PlayerView): Site[] => v.me.facilities.filter((f) => f.machines && (f.machines.count ?? 0) < 0.01 && !machinesWanted(v, f) && !f.paused);
/** The line above the buildings, and the windows behind it. */
export function SourceBar({ v }: { v: PlayerView }) {
  const settings = useContext(Changing), acts = useContext(Acting), p = useAsk(preview('sourceNow', {})), x = p.figures, [open, setOpen] = useState(false), [result, setResult] = useState<Source | null>(null), q = v.me.quickStart, s = q.sourceNow;
  if (!v.me.facilities.length) return null;
  // The server's answer knows neither that it takes the player to rejoin nor when the company resumes.
  const ice = freezeBlock(v.me.company, true, { now: Date.now(), offset: acts?.s.offset ?? 0 });
  // Short of cash is no reason to keep the window shut: it offers the credit line.
  const why = ice ?? (p.current && p.refusal !== null && !((x?.cashShort ?? 0) > 0) ? (x?.lines.length === 0 && v.me.facilities.every((f) => f.buildTicksLeft > 0) ? 'Nothing to buy until a building is finished.' : p.refusal) : null);
  // One reason for each thing that is short can make a long answer, so the first sentence stands for all and equal ones are said once.
  const said = ice ? [ice] : why && [...new Set((/[.!?]$/.test(why) ? why : `${why}.`).split(/(?<=\.) (?=[A-Z])/))];
  return (<>
    <div className="srcbar">
      <div><span><b>Next buying when the week starts</b><small>{ice ? 'Nothing is bought while the company is frozen.' : x ? lackText(x) : p.error ?? '–'}</small></span><button className="btn go" disabled={!x || why !== null} onClick={() => setOpen(true)}>SOURCE NOW</button></div>
      {!s.free && !ice && <small>Costs a little extra for speed · {s.available ? <span className="good">available now</span> : <span className="amber">next use in {many(s.wait ?? 0, 'week')}</span>}</small>}
      {said && <small className="sub">{said[0]}</small>}
      {said && said.length > 1 && <details className="lim"><summary>Why</summary>{said.slice(1).map((t) => <small className="sub" key={t}>{t}</small>)}</details>}
      {withoutMachines(v).map((f) => {
        const m = f.machines!, n = Math.round(m.normal ?? 0);
        return <div className="ask" key={f.id}><span><span className="amber">{siteName(f)} has no machines on order, so it makes nothing.</span><small>{m.quote ? `${count(n)} carry a normal crew · ${usd(m.quote.cost)} each` : 'none on offer within its limits today'}</small></span><button className="btn" disabled={!settings || settings.blocked() !== null || n < 1} aria-label={`Order ${n} machines for ${siteName(f)}`} onClick={() => settings!.set(SETTINGS.machines(f.id), n)}>ORDER {count(n)}</button></div>;
      })}
    </div>
    {open && <SourceWindow v={v} onClose={() => setOpen(false)} bought={setResult} />}
    {result && <Sourced v={v} p={result} onClose={() => setResult(null)} />}
  </>);
}
const GRID = { gridTemplateColumns: 'minmax(0, 1fr) 34px 84px 70px' };
const sellerOf = (v: PlayerView, o: Line['offers'][number]): string => `${o.seller?.name ?? (o.kind === 'exchange' ? 'OpsX' : 'Import desk')}${o.city === null ? '' : ` · ${cityOf(v, o.city)}`}`;
/** One order: what is wanted and got, whom it comes from, and why it falls short. Machines are counted in machines. */
function Order({ v, line: l }: { v: PlayerView; line: Line }) {
  const f = l.facility === null ? undefined : v.me.facilities.find((x) => x.id === l.facility), each = l.facility === null ? 1 : f?.machines?.unitsEach ?? 1, many = (milli: number | null): string => qty(milli === null ? null : Math.round(milli / each));
  return (
    <div className="src">
      <div className="h"><div>{l.facility === null ? productName(l.product) : f ? siteName(f) : buildingName(l.recipe)}</div><span className={l.got !== null && l.got < (l.wanted ?? 0) ? 'amber' : ''}>{l.got === null ? 'up to' : `${many(l.got)} of`} {l.facility === null ? amount(l.wanted, l.product) : `${many(l.wanted)} machine${many(l.wanted) === '1' ? '' : 's'}`} · {l.upTo ? 'at most ' : ''}{usd(l.cost)}</span></div>
      {l.offers.map((o, n) => <div className="g" style={GRID} key={n}><span>{sellerOf(v, o)}</span><span>{count(o.quality)}</span><span>{price(o.unit === null ? null : o.unit * each)}</span><span>{price(o.freight === null ? null : o.freight * each)}</span></div>)}
      {l.short.map((x) => <p key={x.reason}>{x.text}.</p>)}
    </div>
  );
}
const Head = () => <div className="src head"><div className="g" style={GRID}><span>SELLER</span><span>Q</span><span>PRICE</span><span>FREIGHT</span></div></div>;
/** Everything that would be bought and started, before the player says yes. */
function SourceWindow({ v, onClose, bought }: { v: PlayerView; onClose: () => void; bought: (p: Source) => void }) {
  const [part, setPart] = useState(false), bare = useAsk(preview('sourceNow', {})), whole = useFunded((credit) => preview('sourceNow', credit ? { credit } : {}), (x) => ({ funds: { cashShort: x.cashShort ?? 0, creditAvailable: x.creditAvailable ?? 0, canIssueBond: false } }));
  const p = part ? bare : whole, x = p.figures, left = v.me.quickStart.welcomeLeft ?? 0, inputs = x?.lines.filter((l) => l.facility === null) ?? [], machines = x?.lines.filter((l) => l.facility !== null) ?? [], starts = x ? startItems(x) : [];
  // With some cash a part can be bought, and the server then refuses nothing.
  const some = bare.refusal === null && (bare.figures?.total ?? 0) > 0 ? { on: part, set: setPart, note: `${bare.figures!.upTo ? 'Up to ' : ''}${usd(bare.figures!.total)} now, the rest waits for the week` } : undefined;
  return (
    <ActionWindow title="Source Now" cue={left > 0 ? `${many(left, 'week')} of boost left` : undefined} atOnce onClose={onClose} answer={p} pay={{ ...whole, rate: v.me.funding.rate, part: some }} label={sourceLabel(x)} order={{ name: 'sourceNow', args: !part && whole.pay.credit > 0 ? { credit: whole.pay.credit } : {} }} done={() => { if (x) bought(x); }}>
      <div className={x && !p.current ? 'dim' : undefined}>
        {x && <p style={{ margin: '8px 0 6px' }}>{foundText(x)}</p>}
        {inputs.length > 0 && <Head />}{inputs.map((l) => <Order key={l.product + l.recipe} v={v} line={l} />)}
        {x?.atTick.map((a) => <div className="src" key={a.product}><p className="sub">{a.text}.</p></div>)}
        {machines.length > 0 && <><div className="grp split">Machines<span>price and freight of one</span></div><Head />{machines.map((l) => <Order key={l.facility} v={v} line={l} />)}</>}
        {starts.length > 0 && <><div className="grp split">Starts at once<span>unit cost: inputs only</span></div><Items items={starts} /><p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>It counts toward next week's output. Nothing extra is made.</p></>}
      </div>
      <Items items={sourceLines(x, left, part)} dim={x !== null && !p.current} />
    </ActionWindow>
  );
}
/** What came of it, as the last answer before it had it. */
function Sourced({ v, p, onClose }: { v: PlayerView; p: Source; onClose: () => void }) {
  const [pricing, setPricing] = useState<string | null>(null), bought = p.lines.filter((l) => (l.got === null ? l.offers.length > 0 : l.got > 0)), made = [...new Set(p.batches.map((b) => b.recipe as string))];
  if (pricing) return <Window title={`${productName(pricing)} · selling`} onClose={() => setPricing(null)}><SettingsNote inset /><div className="rows" style={{ margin: '0 -12px' }}><AskRow v={v} id={pricing} /></div><p className="lbl" style={{ padding: '8px 0' }}>A new price is published next week.</p></Window>;
  return (
    <Window title="Source Now" cue="done" onClose={onClose}>
      <p style={{ margin: '10px 0', fontWeight: 600 }}>{(p.total ?? 0) > 0 ? p.upTo ? `Bought for at most ${usd(p.total)}.` : `Bought for ${usd(p.total)}.` : 'Production started.'}<span className="mono muted" style={{ display: 'block', fontSize: 12, fontWeight: 400 }}>cash after it {p.upTo ? 'at least ' : ''}{usd(p.cashAfter)}{(p.creditUsed ?? 0) > 0 ? ` · ${p.upTo ? 'up to ' : ''}${usd(p.creditUsed)} from the credit line` : ''}</span></p>
      {bought.map((l) => { const f = v.me.facilities.find((x) => x.id === l.facility); return <div className="ln" key={`${l.product} ${l.recipe} ${l.facility}`}><span>{l.facility === null ? productName(l.product) : `Machines for ${f ? siteName(f) : buildingName(l.recipe)}`}</span><span>{l.got === null ? 'up to ' : ''}{l.facility === null ? amount(l.got ?? l.wanted, l.product) : qty((l.got ?? l.wanted ?? 0) / (f?.machines?.unitsEach ?? 1))} · {l.upTo ? 'at most ' : ''}{usd(l.cost)}</span></div>; })}
      {made.length > 0 && <><div className="grp">Production started</div><Items items={startItems(p)} /><p className="sub" style={{ margin: '8px 0', fontSize: 12.5 }}>It counts toward next week's output, so nothing extra is made.</p></>}
      {made.filter((id) => goodsOf(v, id)).map((id) => <button key={id} className="ctl held tap" onClick={() => setPricing(id)}><span><span className="amber">Set the selling price · {productName(id)}</span><span className="t2">going price {price(marketOf(v, id)?.price ?? null)}</span></span><Chev /></button>)}
      <button className="btn" style={{ width: '100%', margin: '10px 0 12px' }} onClick={onClose}>DONE</button>
    </Window>
  );
}
