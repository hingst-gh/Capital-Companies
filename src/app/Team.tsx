/** OPS > TEAM: the company's executives. */
import { useState } from 'react';
import * as E from '../engine/index.ts';
import type { GameState } from '../engine/index.ts';
import { PlanLines, SeatTable, TeamTable, WORDS, levelText } from '../team/parts.tsx';
import type { Role, Show } from '../team/parts.tsx';
import { Choice, Ln, Window, money, pct, usd } from './kit.tsx';
import type { Act } from './kit.tsx';

const SHOW: Show = { usd, money, pct };
export function Team({ s, act }: { s: GameState; act: Act }) {
  const v = E.execView(s), [open, setOpen] = useState<Role | null>(null), seat = v.seats.find((r) => r.role === open);
  return (
    <>
      <div className="sec"><h2>Executives</h2><span>{v.pay ? `${usd(v.pay)} a week` : 'clerks in every seat'}</span></div>
      <TeamTable seats={v.seats} show={SHOW} cash={s.ledger.cash} open={setOpen} />
      <p className="sub pad">{WORDS.hint}</p>
      {seat && <SeatWindow key={seat.role} s={s} act={act} seat={seat} onClose={() => setOpen(null)} />}
    </>
  );
}
function SeatWindow({ s, act, seat: r, onClose }: { s: GameState; act: Act; seat: E.ExecRow; onClose: () => void }) {
  const [side, setSide] = useState<'up' | 'down'>('up'), up = side === 'up' || r.level === 0, to = r.level + (up ? 1 : -1), plan = E.execPreview(s, r.role, to);
  return (
    <Window title={r.title} cue={levelText(r.level)} onClose={onClose} confirm={{ label: up ? `${r.level === 0 ? 'HIRE' : 'RAISE TO LEVEL ' + to} · ${usd(plan.cost)}` : to === 0 ? 'LET THEM GO' : `LOWER TO LEVEL ${to}`, danger: !up, refusal: plan.refusal, run: () => { const no = E.setExecLevel(s, r.role, to); act(no); if (no === null) onClose(); } }}>
      {r.level > 0 && <div style={{ padding: '7px 0 2px' }}><Choice label="Level" value={side} set={setSide} options={[['up', 'ONE LEVEL UP'], ['down', 'ONE LEVEL DOWN']]} /></div>}
      {r.level === 0 && <p className="sub" style={{ fontSize: 12.5, margin: '8px 0 4px' }}>{WORDS.clerk}</p>}
      <SeatTable seat={r} up={up || r.level === 0} show={SHOW} />
      <PlanLines plan={plan} up={up} show={SHOW} line={(label, value, tone) => <Ln label={label} tone={tone}>{value}</Ln>} />
      <p className="sub" style={{ fontSize: 12.5, margin: '8px 0 0' }}>{up ? WORDS.raise : WORDS.lower} {up && WORDS.reset}</p>
    </Window>
  );
}
