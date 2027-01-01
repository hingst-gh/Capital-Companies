/** What is done to one building, each in a window of its own: a level more, automation, upgrades, a new deposit, selling a machine or all of it. */
import { useState } from 'react';
import { rules, upgradeName } from '../catalog.ts';
import { count, usd } from '../format.ts';
import { automateLines, divestLines, expandLines, removeLines, searchLines, sellMachineLines, upgradeLines } from '../physical.ts';
import type { PlayerView } from '../types.ts';
import { Choice } from '../ui.tsx';
import { ActionWindow, Items, creditOf, usePriced, useWorks } from '../window.tsx';
import type { OrderArgs } from '../types.ts';
import { ChangeProduct } from './ChangeProduct.tsx';
import { siteName } from './look.ts';
import type { Site } from './look.ts';

export type SiteAct = { do: 'expand' | 'automate' | 'search' | 'sellMachine' | 'divest' | 'change' } | { do: 'add' | 'remove'; upgrade: string };
interface Props { v: PlayerView; f: Site; onClose: () => void }
type Feature = OrderArgs['addFeature']['feature'];

export function SiteWindow({ act, ...p }: Props & { act: SiteAct }) {
  switch (act.do) {
    case 'expand': return <Expand {...p} />;
    case 'automate': return <Automate {...p} />;
    case 'search': return <Search {...p} />;
    case 'sellMachine': return <SellMachine {...p} />;
    case 'change': return <ChangeProduct {...p} />;
    case 'divest': return <Divest {...p} />;
    case 'add': return <AddUpgrade {...p} id={act.upgrade} />;
    case 'remove': return <RemoveUpgrade {...p} id={act.upgrade} />;
  }
}
function Expand({ v, f, onClose }: Props) {
  const { p, m, x } = useWorks('expand', f.id, f.costs.upgrade), cost = x ? x.cost : f.costs.upgrade;
  return (
    <ActionWindow title={`Expand ${siteName(f)}`} onClose={onClose} answer={p} pay={{ ...p, rate: v.me.funding.rate }} label={`EXPAND TO L${f.level + 1} · ${usd(cost)}`} order={{ name: 'upgrade', args: { id: f.id, ...creditOf(p.pay) } }}>
      <Items items={expandLines(x, m, f, p.pay.need, v.me.company.load)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
function Automate({ v, f, onClose }: Props) {
  const { p, m, x } = useWorks('automate', f.id, f.costs.automate), cost = x ? x.cost : f.costs.automate;
  return (
    <ActionWindow title={`Automate ${siteName(f)}`} onClose={onClose} answer={p} pay={{ ...p, rate: v.me.funding.rate }} label={`AUTOMATE · ${usd(cost)}`} order={{ name: 'automate', args: { id: f.id, ...creditOf(p.pay) } }}>
      <Items items={automateLines(x, m, f, p.pay.need, v.me.company.load)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
/** With no slot free, it takes the place of one that is there. */
function AddUpgrade({ v, f, id, onClose }: Props & { id: string }) {
  const full = f.upgrades.length >= (f.upgradeSlots ?? 0), held = f.upgrades.filter((x) => !x.leaving), [out, setOut] = useState<string>(held[0]?.id ?? ''), replace = full && out ? { replace: out as Feature } : {}, cost = f.costs.features[id as Feature] ?? null;
  const p = usePriced('addFeature', { id: f.id, feature: id as Feature, ...replace }, cost);
  return (
    <ActionWindow title={upgradeName(id)} onClose={onClose} answer={p} pay={{ ...p, rate: v.me.funding.rate }} label={`${full ? 'REPLACE' : 'ADD'} · ${usd(cost)}`} order={{ name: 'addFeature', args: { id: f.id, feature: id as Feature, ...replace, ...creditOf(p.pay) } }}>
      {full && held.length > 0 && <><p className="sub" style={{ margin: '8px 0 0' }}>No slot is free, so it takes the place of another upgrade. Which one goes?</p>
        <select className="inp" style={{ width: '100%', margin: '6px 0' }} aria-label="The upgrade that goes" value={out} onChange={(e) => setOut(e.target.value)}>{held.map((x) => <option key={x.id} value={x.id}>{upgradeName(x.id)}</option>)}</select></>}
      <Items items={upgradeLines(p.figures, f, id, full ? out || null : null, p.pay.need)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
function RemoveUpgrade({ f, id, onClose }: Props & { id: string }) {
  const p = usePriced('removeFeature', { id: f.id, feature: id as Feature }, 0);
  return <ActionWindow title={`Take out ${upgradeName(id)}`} cue="cannot be undone" onClose={onClose} answer={p} danger label="TAKE IT OUT" order={{ name: 'removeFeature', args: { id: f.id, feature: id as Feature } }}><Items items={removeLines(p.figures, id)} dim={p.figures !== null && !p.current} /></ActionWindow>;
}
function Search({ v, f, onClose }: Props) {
  const p = usePriced('prospect', { id: f.id }, f.costs.search);
  return (
    <ActionWindow title="Search for a new deposit" onClose={onClose} answer={p} pay={{ ...p, rate: v.me.funding.rate }} label={`SEARCH · ${usd(f.costs.search)}`} order={{ name: 'prospect', args: { id: f.id, ...creditOf(p.pay) } }}>
      <Items items={searchLines(p.figures, f, p.pay.need, (v.market.finds as Record<string, { size: number | null; grade: number | null }>)[f.recipe])} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
function SellMachine({ f, onClose }: Props) {
  const p = usePriced('sellMachine', { id: f.id }, 0);
  return <ActionWindow title="Sell a machine" onClose={onClose} answer={p} label={`SELL IT · ${usd(f.machines?.resale ?? null)}`} order={{ name: 'sellMachine', args: { id: f.id } }}><Items items={sellMachineLines(p.figures, f)} /></ActionWindow>;
}
/** A block that came with a takeover can be sold in parts. */
function Divest({ f, onClose }: Props) {
  const [share, setShare] = useState<'10' | '50' | 'all'>('all'), block = f.count > 1, part = block && share !== 'all' ? Math.max(1, Math.round((f.count * Number(share)) / 100)) : null, args = { id: f.id, ...(part === null ? {} : { count: part }) };
  const p = usePriced('divest', args, 0), R = rules()?.buildings;
  return (
    <ActionWindow title={`Sell ${siteName(f)}`} cue={R && 'for good'} onClose={onClose} answer={p} danger label={part === null ? `SELL${f.land?.owned ? ' WITH LAND' : ''} · ${usd(f.costs.sale)}` : `SELL ${count(part)} OF ${count(f.count)}`} order={{ name: 'divest', args }}>
      {block && <Choice label="How many" value={share} set={setShare} options={[['10', '10%'], ['50', 'HALF'], ['all', 'ALL']]} />}
      <Items items={divestLines(p.figures, f, part)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
