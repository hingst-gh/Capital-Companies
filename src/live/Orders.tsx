/** The player's orders: those that wait for the week, which can be taken back, and what became of the last ones. */
import { useState } from 'react';
import { sayError } from './client.ts';
import { startRefused, startText } from './consequences.ts';
import { orderText, resultText } from './orders.ts';
import type { LiveState } from './store.ts';
import type { PlayerView } from './types.ts';
import { Window } from './window.tsx';

/** How many settled orders are shown. */
const PAST = 8;
const PAD = { margin: '0 -12px', padding: '10px 12px 4px' };

export function Orders({ s, v, cancel, onClose }: { s: LiveState; v: PlayerView; cancel: (id: number) => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState<number | null>(null), [said, setSaid] = useState<{ id: number; text: string } | null>(null);
  const waiting = s.orders.filter((o) => o.status === 'queued'), past = s.orders.filter((o) => o.status !== 'queued' && o.status !== 'replaced').slice(-PAST).reverse(), week = s.clock!.week;
  const text = (id: number, name: string): string => orderText(name, s.orders.find((o) => o.id === id)?.args ?? {}, v);
  const back = async (id: number) => { setBusy(id); setSaid(null); try { await cancel(id); } catch (e) { setSaid({ id, text: sayError(e) }); } setBusy(null); };
  return (
    <Window title="Your orders" cue={`week ${week}`} onClose={onClose}>
      {s.refused.length > 0 && <>
        <div className="grp" style={PAD}>Would be refused as things stand</div>
        {s.refused.map((r) => <div className="order" key={r.id}><span className="amber">{text(r.id, r.name)}<small className="amber">{r.reason}</small></span></div>)}
      </>}
      <div className="grp" style={PAD}>Waiting for the week</div>
      {waiting.length === 0 && <p className="sub" style={{ margin: '10px 0 14px' }}>Nothing is waiting. What you order is carried out when the week is resolved.</p>}
      {waiting.map((o) => { const start = startText(o, s, v), no = startRefused(o, s); return (
        <div className="order" key={o.id}>
          <span>{orderText(o.name, o.args, v)}{o.week > week && <small>applies in week {o.week}</small>}{start && <small>{start}</small>}{no && <small className="amber">It will be refused as things stand. {no.reason}</small>}{said?.id === o.id && <small className="amber" role="alert">{said.text}</small>}</span>
          <button className="btn" disabled={busy !== null} aria-label={`Cancel: ${orderText(o.name, o.args, v)}`} onClick={() => void back(o.id)}>CANCEL</button>
        </div>
      ); })}
      {past.length > 0 && <>
        <div className="grp" style={PAD}>Done with</div>
        {past.map((o) => <div className="order" key={o.id}><span>{orderText(o.name, o.args, v)}<small className={o.status === 'rejected' ? 'amber' : ''}>{resultText(o)}</small></span></div>)}
      </>}
    </Window>
  );
}
