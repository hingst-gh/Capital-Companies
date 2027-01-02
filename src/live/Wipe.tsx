/** Starting over completely: the last check before the company and its founder are erased. As in the sandbox (`src/app/Settings.tsx`). */
import { useContext, useState } from 'react';
import { lifeFor, startRefused, wipeBlocked, wipeLines, wipeRefusal, wipeWait } from './consequences.ts';
import { wipeLimit, wipeMissing, wipeSteps } from './physical.ts';
import { preview } from './preview.ts';
import { Note } from './ui.tsx';
import { ActionWindow, Acting, Items, useAsk } from './window.tsx';

export function WipeWindow({ onClose, done }: { onClose: () => void; done?: () => void }) {
  const s = useContext(Acting)?.s, p = useAsk(preview('wipe', {})), x = p.figures, [typed, setTyped] = useState('');
  const waits = s?.orders.find((o) => o.name === 'wipeAccount' && o.status === 'queued'), no = waits ? startRefused(waits, s!) : null;
  // With a wipe that will go ahead the preview is already about the founder who comes next, so none of its figures are shown.
  const next = !!waits && no === null, blocked = wipeBlocked(x);
  // The order list does not say of which kind a refusal is. An order for the company there is now is refused for what the preview waits for, if it waits; for any other the server's text stands.
  const why = (waits && waits.args.life === lifeFor(x, s?.view) ? wipeWait(x) : null) ?? no?.reason;
  return (
    <ActionWindow title="Start over completely?" cue="cannot be undone" onClose={onClose} done={done} answer={p} danger missing={waits ? 'Starting over completely is already waiting for this company.' : wipeRefusal(x) ?? wipeMissing(x, typed)} label="ERASE AND START OVER" order={{ name: 'wipeAccount', args: { confirmName: typed, life: lifeFor(x, s?.view) } }}>
      {waits && <Note bad={no !== null} head={no !== null ? 'The order that waits will be refused as things stand.' : 'It is already ordered.'}>{no !== null ? `${why} You can take it back under Orders.` : `It happens when week ${waits.week} is resolved. Until orders close you can take it back under Orders.`}</Note>}
      {!next && <>
        <div className="grp">What happens, in order</div>
        {wipeSteps(x).map(([head, note], n) => <div className="nums" key={head}><b>{n + 1}</b><span>{head}<small>{note}</small></span></div>)}
        <Items items={wipeLines(x)} dim={x !== null && !p.current} />
      </>}
      <Note bad head="A normal reset keeps your skills; this does not.">{wipeLimit(x)}{!blocked && !waits && ' It happens when the week starts. Until the week closes you can still cancel it under Orders.'}</Note>
      {!blocked && !waits && <>
        <label htmlFor="wipe-name" style={{ display: 'block', margin: '10px 0 6px' }}>Type {x ? <b className="mono" style={{ fontWeight: 600 }}>{x.company}</b> : 'the name of your company'} to confirm</label>
        <input id="wipe-name" className="inp" style={{ width: '100%', marginBottom: 12 }} autoComplete="off" autoCapitalize="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
      </>}
    </ActionWindow>
  );
}
