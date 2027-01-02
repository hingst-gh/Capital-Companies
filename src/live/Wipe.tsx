/** Starting over completely: the last check before the company and its founder are erased. As in the sandbox (`src/app/Settings.tsx`). */
import { useContext, useState } from 'react';
import { wipeLines } from './consequences.ts';
import { wipeLimit, wipeMissing, wipeSteps } from './physical.ts';
import { preview } from './preview.ts';
import { Note } from './ui.tsx';
import { ActionWindow, Acting, Items, useAsk } from './window.tsx';

export function WipeWindow({ onClose, done }: { onClose: () => void; done?: () => void }) {
  const p = useAsk(preview('wipe', {})), x = p.figures, [typed, setTyped] = useState('');
  // The server's refusal would be about the next one, as its figures are already those after the wipe that waits.
  const waits = useContext(Acting)?.s.orders.some((o) => o.name === 'wipeAccount' && o.status === 'queued') ?? false;
  return (
    <ActionWindow title="Start over completely?" cue="cannot be undone" onClose={onClose} done={done} answer={p} danger missing={waits ? 'Starting over completely is already waiting for this company.' : wipeMissing(x, typed)} label="ERASE AND START OVER" order={{ name: 'wipeAccount', args: { confirmName: typed } }}>
      <div className="grp">What happens, in order</div>
      {wipeSteps(x).map(([head, note], n) => <div className="nums" key={head}><b>{n + 1}</b><span>{head}<small>{note}</small></span></div>)}
      <Items items={wipeLines(x)} dim={x !== null && !p.current} />
      <Note bad head="A normal reset keeps your skills; this does not.">{wipeLimit(x, waits)} It happens when the week starts. Until the week closes you can still cancel it under Orders.</Note>
      <label htmlFor="wipe-name" style={{ display: 'block', margin: '10px 0 6px' }}>Type {x ? <b className="mono" style={{ fontWeight: 600 }}>{x.company}</b> : 'the name of your company'} to confirm</label>
      <input id="wipe-name" className="inp" style={{ width: '100%', marginBottom: 12 }} autoComplete="off" autoCapitalize="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
    </ActionWindow>
  );
}
