/** Starting over completely: the last check before the company and its founder are erased. As in the sandbox (`src/app/Settings.tsx`). */
import { useState } from 'react';
import { many, usd } from './format.ts';
import { wipeLimit, wipeMissing, wipeSteps } from './physical.ts';
import { preview } from './preview.ts';
import { Ln, Note } from './ui.tsx';
import { ActionWindow, useAsk } from './window.tsx';

export function WipeWindow({ onClose, done }: { onClose: () => void; done?: () => void }) {
  const p = useAsk(preview('wipe', {})), x = p.figures, [typed, setTyped] = useState('');
  return (
    <ActionWindow title="Start over completely?" cue="cannot be undone" onClose={onClose} done={done} answer={p} danger missing={wipeMissing(x, typed)} label="ERASE AND START OVER" order={{ name: 'wipeAccount', args: { confirmName: typed } }}>
      <div className="grp">What happens, in order</div>
      {wipeSteps(x).map(([head, note], n) => <div className="nums" key={head}><b>{n + 1}</b><span>{head}<small>{note}</small></span></div>)}
      <Ln label="Leaves the game with you, in all">{x ? usd(x.discarded) : '–'}</Ln>
      {x?.reserve && x.reserve.fullInAfter > 0 && <Ln label="Left in your grant reserve">{usd(x.reserve.after)}, full again in {many(x.reserve.fullInAfter, 'week')}</Ln>}
      <Note bad head="A normal reset keeps your skills; this does not.">{wipeLimit(x)} It happens when the week starts. Until the week closes you can still cancel it under Orders.</Note>
      <label htmlFor="wipe-name" style={{ display: 'block', margin: '10px 0 6px' }}>Type {x ? <b className="mono" style={{ fontWeight: 600 }}>{x.company}</b> : 'the name of your company'} to confirm</label>
      <input id="wipe-name" className="inp" style={{ width: '100%', marginBottom: 12 }} autoComplete="off" autoCapitalize="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
    </ActionWindow>
  );
}
