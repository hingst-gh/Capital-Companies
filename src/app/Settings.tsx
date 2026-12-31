/** The settings window behind the gear: how numbers and notes read, the company's name, copies of the game and a new one. */
import { useRef, useState } from 'react';
import { version } from '../../package.json';
import * as E from '../engine/index.ts';
import type { GameState } from '../engine/index.ts';
import { Choice, Setting, Window, briefName, monthYear } from './kit.tsx';
import type { Act, KitPrefs, SetUi } from './kit.tsx';

const dateText = (s: GameState): string => { const d = E.dateOf(s.tick + 1); return `${monthYear(d)}, week ${d.week}`; };
const PAD = { margin: '0 -12px', padding: '10px 12px 4px' };
export function GearIcon() {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 15.2a3.2 3.2 0 100-6.4 3.2 3.2 0 000 6.4z M19.4 15a1.6 1.6 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.6 1.6 0 00-2.7 1.1V21a2 2 0 11-4 0v-.1a1.6 1.6 0 00-2.8-1.1l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.6 1.6 0 00-1.1-2.7H3a2 2 0 110-4h.1a1.6 1.6 0 001.1-2.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.6 1.6 0 002.7-1.1V3a2 2 0 114 0v.1a1.6 1.6 0 002.8 1.1l.1-.1a2 2 0 112.8 2.8l-.1.1a1.6 1.6 0 001.1 2.7h.1a2 2 0 110 4h-.1a1.6 1.6 0 00-1.5 1.1z" /></svg>;
}

export function Settings({ s, ui, setUi, act, load, newGame, onClose }: { s: GameState; ui: KitPrefs; setUi: SetUi; act: Act; load: (s: GameState) => void; newGame: () => void; onClose: () => void }) {
  const name = E.companyNameOf(s), [draft, setDraft] = useState<string | null>(null), [said, setSaid] = useState<string | null>(null), [asking, setAsking] = useState(false);
  const [read, setRead] = useState<GameState | string | null>(null), file = useRef<HTMLInputElement>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const save = () => {
    const text = E.exportSave(s);
    // Some hosts block downloads, so the copy also goes to the clipboard where that is allowed.
    try { void navigator.clipboard?.writeText(text).catch(() => {}); } catch { /* clipboard unavailable */ }
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' })), a = document.createElement('a'), d = E.dateOf(s.tick + 1);
    a.href = url; a.download = `${briefName(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'company'}-y${d.year}-m${d.month}-w${d.week}.json`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    setUi({ copySaved: dateText(s) });
  };
  const open = async (f: File | undefined) => { if (f) setRead(await f.text().then(E.importSave, () => 'This file could not be read')); if (file.current) file.current.value = ''; };
  const rename = () => { const r = E.renameCompany(s, draft ?? ''); setSaid(r); if (r === null) { setDraft(null); act(null); } };
  const Refused = ({ text }: { text: string }) => <p className="amber" role="alert" style={{ margin: '6px 0', fontSize: 12.5 }}>{text}.</p>;
  return (
    <Window title="Settings" onClose={onClose}>
      <div className="grp" style={PAD}>Display</div>
      <Setting label="Executive notes" note="one-line reads under the numbers"><button className={'switch' + (ui.notes ? ' on' : '')} role="switch" aria-checked={ui.notes} aria-label="Executive notes" onClick={() => setUi({ notes: !ui.notes })}><u /></button></Setting>
      <Setting label="Number size" note="$396.6k or $396,600"><Choice label="Number size" value={ui.exact ? 'exact' : 'compact'} set={(v) => setUi({ exact: v === 'exact' })} options={[['compact', 'COMPACT'], ['exact', 'EXACT']]} /></Setting>
      <Setting label="Color scheme"><Choice label="Color scheme" value="dark" set={() => {}} options={[['dark', 'DARK'], ['light', 'LIGHT, LATER', true]]} /></Setting>
      <div className="grp" style={PAD}>Game</div>
      {draft === null ? <Setting label="Company name" note={name}><button className="btn" onClick={() => { setDraft(name); setSaid(null); }}>RENAME</button></Setting>
        : <form onSubmit={(e) => { e.preventDefault(); rename(); }}><div className="set"><input className="inp" style={{ flex: 1, width: 0, fontFamily: 'var(--sans)' }} aria-label="Company name" autoFocus maxLength={40} value={draft} onChange={(e) => setDraft(e.target.value)} /><button className="btn" type="button" onClick={() => { setDraft(null); setSaid(null); }}>CANCEL</button><button className="btn go" type="submit">SAVE</button></div>{said && <Refused text={said} />}</form>}
      <Setting label="Your game" note={ui.copySaved ? `last copy saved ${ui.copySaved}` : 'no copy saved yet'}><button className="btn" onClick={save}>SAVE COPY</button><button className="btn" onClick={() => file.current?.click()}>LOAD COPY</button></Setting>
      <input ref={file} type="file" accept=".json,application/json" hidden aria-label="Copy of a game" onChange={(e) => void open(e.target.files?.[0])} />
      {paste === null ? <button className="lnk" style={{ minHeight: 44 }} onClick={() => setPaste('')}>Saving also puts the copy on your clipboard. Paste one here to load it.</button>
        : <form onSubmit={(e) => { e.preventDefault(); setRead(E.importSave(paste)); setPaste(null); }}><div className="set"><textarea className="inp" style={{ flex: 1, width: 0, height: 66, padding: 8 }} aria-label="Pasted copy of a game" autoFocus value={paste} onChange={(e) => setPaste(e.target.value)} /><button className="btn" type="button" onClick={() => setPaste(null)}>CANCEL</button><button className="btn go" type="submit">READ</button></div></form>}
      {typeof read === 'string' && <Refused text={read} />}
      {read !== null && typeof read !== 'string' && <Setting label={`Load ${E.companyNameOf(read)}?`} note={`${dateText(read)}. It replaces the game you are playing.`}><button className="btn" onClick={() => setRead(null)}>CANCEL</button><button className="btn go" onClick={() => load(read)}>LOAD IT</button></Setting>}
      {asking ? <Setting label="End this game for good?" note="save a copy first to keep it"><button className="btn" onClick={() => setAsking(false)}>CANCEL</button><button className="btn stop" onClick={newGame}>START NEW</button></Setting>
        : <Setting label="Start a new game" note="ends this one, and asks you to confirm"><button className="btn stop" onClick={() => setAsking(true)}>NEW GAME</button></Setting>}
      <div className="grp" style={PAD}>About</div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, minHeight: 44, marginBottom: 6, fontSize: 12 }}><span>© Drenin Hingst. All rights reserved.</span><span className="mono muted">version {version}</span></div>
    </Window>
  );
}
