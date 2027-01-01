/** What a carrier can build under MKTS, FREIGHT: sea and air lanes, ports and airfields. As in the sandbox (`src/app/Freight.tsx`). */
import { useState } from 'react';
import { districtName, rules } from '../catalog.ts';
import { usd } from '../format.ts';
import { row } from '../consequences.ts';
import { closeLines, laneLines, terminalLines } from '../physical.ts';
import type { Tenure } from '../physical.ts';
import { effect, preview } from '../preview.ts';
import type { PlayerView } from '../types.ts';
import { Choice } from '../ui.tsx';
import { ActionWindow, Items, Stepper, creditOf, following, useAsk, useFunded, useMoney, usePriced, leftAfter } from '../window.tsx';
import { cityOf } from './look.ts';

interface Base { v: PlayerView; onClose: () => void }
type Mode = 'sea' | 'air';
type Terminal = PlayerView['me']['freight']['terminals'][number];
type Lane = PlayerView['me']['freight']['lanes'][number];
export const ownLane = (v: PlayerView, mode: Mode, a: number, b: number): Lane | undefined => v.me.freight.lanes.find((l) => l.mode === mode && l.a === Math.min(a, b) && l.b === Math.max(a, b));
const word = (kind: Terminal['kind']): string => (kind === 'port' ? 'port' : 'airfield');

export function LaneWindow({ v, mode, a, b, onClose }: Base & { mode: Mode; a: number; b: number }) {
  const args = { mode, a, b }, level = ownLane(v, mode, a, b)?.level ?? 0, p = useFunded((credit) => preview('lane', { ...args, ...(credit ? { credit } : {}) }), (x) => ({ funds: x })), m = useMoney('openLane', args, p), x = p.figures;
  return (
    <ActionWindow title={`${mode === 'sea' ? 'Sea' : 'Air'} lane, ${cityOf(v, a)} – ${cityOf(v, b)}`} onClose={onClose} answer={p} pay={{ ...leftAfter(p, m), rate: v.me.funding.rate }} label={`${level ? 'ADD A LEVEL' : 'OPEN LANE'}${x ? ` · ${usd(x.cost)}` : ''}`} order={{ name: 'openLane', args: { ...args, ...creditOf(p.pay) } }}>
      <Items items={laneLines(x, m.figures, mode, level, p.pay.need)} dim={x !== null && !p.current} />
    </ActionWindow>
  );
}
export function CloseLaneWindow({ v, lane: l, onClose }: Base & { lane: Lane }) {
  const p = useAsk(effect('closeLane', { id: l.id }));
  return <ActionWindow title={`Close ${l.mode === 'sea' ? 'sea' : 'air'} lane`} cue="cannot be undone" onClose={onClose} answer={p} danger label="CLOSE THE LANE" order={{ name: 'closeLane', args: { id: l.id } }}><Items items={[row('Between', `${cityOf(v, l.a)} – ${cityOf(v, l.b)}`), ...closeLines(p.figures, 'lane', null)]} /></ActionWindow>;
}
/** A new port or airfield in a city, or more levels on ours. The price of both comes from one preview, and what the order does to the money from the order itself. */
export function TerminalWindow({ v, kind, city, onClose, close }: Base & { kind: Terminal['kind']; city: number; /** Opens the window that sells ours. */ close: () => void }) {
  const own = v.me.freight.terminals.find((t) => t.kind === kind && t.city === city), [levels, setLevels] = useState(1), [tenure, setTenure] = useState<Tenure>(own?.tenure ?? 'buy'), R = rules(), first = own ? { id: own.id, levels, tenure } : { kind, city, levels, tenure };
  const quote = useAsk(preview('terminal', { kind, city, levels, tenure })), x = quote.figures, cost = x && quote.current ? x.cost : null, p = usePriced(own ? 'expandTerminal' : 'openTerminal', first as never, cost), name = word(kind), district = R?.freight.terminals.find((t) => t.kind === kind)?.district, total = own ? own.level + (own.adding?.levels ?? 0) : 0;
  const order = own ? { name: 'expandTerminal' as const, args: { id: own.id, levels, tenure, ...creditOf(p.pay) } } : { name: 'openTerminal' as const, args: { kind, city, levels, tenure, ...creditOf(p.pay) } };
  return (
    <ActionWindow title={`${own ? 'Our' : 'New'} ${name}, ${cityOf(v, city)}`} cue={own ? `level ${own.level}${own.adding ? `, +${own.adding.levels} in ${own.adding.ticksLeft} wk` : ''}` : undefined} onClose={onClose} answer={following(quote, p)} pay={{ ...p, rate: v.me.funding.rate }}
      missing={own?.adding ? 'It can be expanded again once the levels under way are open.' : null} label={`${own ? `EXPAND TO L${total + levels}` : `BUILD ${name.toUpperCase()}`}${x ? ` · ${usd(x.cost)}` : ''}`} order={order}>
      <Stepper label="Levels to build" value={levels} set={setLevels} step={1} min={1} typed={false} width={44} />
      {R?.land.buy !== false && R?.land.rent !== false && <Choice label="Buy or rent the land" value={tenure} set={setTenure} options={[['buy', 'BUY LAND'], ['rent', 'RENT LAND']]} />}
      <Items items={terminalLines(x, p.figures, { level: total, levels, tenure, district: district ? districtName(district) : '', credit: p.pay.need })} dim={x !== null && !quote.current} />
      {own && <button className="btn stop" style={{ width: '100%', margin: '10px 0' }} onClick={close}>CLOSE IT · GET {usd(own.saleValue)}</button>}
    </ActionWindow>
  );
}
export function CloseTerminalWindow({ v, terminal: t, onClose }: Base & { terminal: Terminal }) {
  const p = useAsk(effect('closeTerminal', { id: t.id }));
  return <ActionWindow title={`Close our ${word(t.kind)}, ${cityOf(v, t.city)}`} cue="cannot be undone" onClose={onClose} answer={p} danger label={`CLOSE IT · GET ${usd(t.saleValue)}`} order={{ name: 'closeTerminal', args: { id: t.id } }}><Items items={closeLines(p.figures, 'terminal', t.saleValue)} /></ActionWindow>;
}
