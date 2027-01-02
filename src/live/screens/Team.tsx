/** OPS > TEAM: the company's executives. Laid out as in the sandbox (`src/app/Team.tsx`). */
import { useContext, useState } from 'react';
import { money, pct, usd } from '../format.ts';
import { preview } from '../preview.ts';
import type { PlayerView } from '../types.ts';
import { PlanLines, SeatTable, TeamTable, WORDS, levelText } from '../../team/parts.tsx';
import type { Role, Show } from '../../team/parts.tsx';
import { Choice, Ln, Note, Sec } from '../ui.tsx';
import { Acting, ActionWindow, useAsk } from '../window.tsx';

type Held = PlayerView['me']['execs']['seats'][number];
const SHOW: Show = { usd, money, pct };
export function Team({ v, chosen }: { v: PlayerView; /** A seat whose window is open. */ chosen?: string }) {
  const { seats, pay } = v.me.execs, [open, setOpen] = useState<string | null>(chosen ?? null), seat = seats.find((r) => r.role === open), orders = useContext(Acting)?.s.orders ?? [];
  /** The level that the last waiting order for a seat asks for. */
  const waiting = (role: Role): number | null => { const o = orders.filter((x) => x.status === 'queued' && x.name === 'setExecLevel' && (x.args as { role?: unknown }).role === role).at(-1), to = o && Number((o.args as { level?: unknown }).level); return to === undefined || !Number.isFinite(to) ? null : to; };
  return (
    <>
      <Sec title="Executives" right={pay ? `${usd(pay)} a week` : 'clerks in every seat'} />
      <TeamTable seats={seats} show={SHOW} cash={v.me.money.cash} open={setOpen} waiting={waiting} />
      <p className="sub pad">{WORDS.hint}</p>
      {seat && <SeatWindow key={seat.role} seat={seat} ordered={waiting(seat.role)} onClose={() => setOpen(null)} />}
    </>
  );
}
function SeatWindow({ seat: r, ordered, onClose }: { seat: Held; ordered: number | null; onClose: () => void }) {
  const level = ordered ?? r.level, [side, setSide] = useState<'up' | 'down'>('up'), up = side === 'up' || level === 0, to = level + (up ? 1 : -1), args = { role: r.role, level: to };
  const p = useAsk(preview('executive', args)), plan = p.figures;
  return (
    <ActionWindow title={r.title} cue={levelText(r.level)} onClose={onClose} answer={p} order={{ name: 'setExecLevel', args }} danger={!up} label={up ? `${level === 0 ? 'HIRE' : 'RAISE TO LEVEL ' + to}${plan ? ` · ${usd(plan.cost)}` : ''}` : to === 0 ? 'LET THEM GO' : `LOWER TO LEVEL ${to}`}>
      {ordered !== null && <Note head={`Ordered: ${levelText(ordered)}.`}>It happens when the week is resolved. Until orders close you can take it back under Orders.</Note>}
      {level > 0 && <div style={{ padding: '7px 0 2px' }}><Choice label="Level" value={side} set={setSide} options={[['up', 'ONE LEVEL UP'], ['down', 'ONE LEVEL DOWN']]} /></div>}
      {r.level === 0 && <p className="sub" style={{ fontSize: 12.5, margin: '8px 0 4px' }}>{WORDS.clerk}</p>}
      <SeatTable seat={r} up={up || r.level === 0} show={SHOW} />
      {plan && <div className={p.current ? undefined : 'dim'}><PlanLines plan={plan} up={up} show={SHOW} line={(label, value, tone) => <Ln label={label} tone={tone}>{value}</Ln>} /></div>}
      <p className="sub" style={{ fontSize: 12.5, margin: '8px 0 0' }}>{up ? WORDS.raise : WORDS.lower} {up && WORDS.reset}</p>
    </ActionWindow>
  );
}
