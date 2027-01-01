/** The settings window behind the gear. */
import { useEffect, useState } from 'react';
import { version } from '../../package.json';
import { sayError } from './client.ts';
import type { Client } from './client.ts';
import { createAuth } from './door/auth.ts';
import { SignInSettings } from './door/SignInSettings.tsx';
import { startTour } from '../help/state.ts';
import type { Account } from './types.ts';
import { Choice, Setting } from './ui.tsx';
import { Window, useGive } from './window.tsx';
import { WipeWindow } from './Wipe.tsx';
import type { Prefs } from './ui.tsx';

const PAD = { margin: '0 -12px', padding: '10px 12px 4px' };

export function Settings({ client, prefs, setPrefs, account, loadAccount, dev, company, signOut, onClose }: {
  client: Client; prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; account: Account | null; loadAccount: () => Promise<void>;
  /** The test account that is playing, on a development server. */ dev: string | null;
  /** What the company is called, with a new name that waits. */ company: string; signOut: (everywhere: boolean) => Promise<void>; onClose: () => void;
}) {
  const [said, setSaid] = useState(''), [asking, setAsking] = useState<'everywhere' | 'unlink' | 'wipe' | null>(null), [name, setName] = useState(company), rename = useGive(), [signIn, setSignIn] = useState(false);
  useEffect(() => { if (!account) loadAccount().catch((e) => setSaid(sayError(e))); }, []);
  const attempt = async (work: Promise<void>) => { setSaid(''); try { await work; } catch (e) { setSaid(sayError(e)); } };
  const stopAsking = () => { setSaid(''); setAsking(null); }, ask = (what: typeof asking) => { setSaid(''); setAsking(what); };
  /** Should only the second part fail, Google is unlinked all the same, so the window is closed by then. */
  const unlink = async () => { await createAuth(client).unlinkGoogle(); setAsking(null); await loadAccount(); };
  if (asking === 'unlink') {
    return (
      <Window title="Unlink Google" onClose={stopAsking} confirm={{ label: 'UNLINK GOOGLE', run: () => void attempt(unlink()), refusal: said || null, danger: true }}>
        <p style={{ margin: '12px 0', overflowWrap: 'anywhere' }}>This removes the link to your Google account. You can still sign in with a code we email to {account?.email ?? 'you'}. Signing in with Google again links it again.</p>
      </Window>
    );
  }
  if (asking === 'wipe') return <WipeWindow onClose={stopAsking} done={onClose} />;
  if (asking) {
    return (
      <Window title="Sign out everywhere" onClose={stopAsking} confirm={{ label: 'SIGN OUT EVERYWHERE', run: () => void attempt(signOut(true)), refusal: said || null, danger: true }}>
        <p style={{ margin: '12px 0' }}>Every phone and computer that is signed in to your account is signed out, this one too. Your company and your waiting orders stay as they are.</p>
      </Window>
    );
  }
  if (signIn) return <SignInSettings client={client} account={account} said={said} dev={dev} remember={prefs.remember} setRemember={(remember) => setPrefs({ remember })} signOut={() => void attempt(signOut(false))} signOutEverywhere={() => ask('everywhere')} unlinkGoogle={() => ask('unlink')} back={() => setSignIn(false)} />;
  return (
    <Window title="Settings" onClose={onClose}>
      {said && <p className="amber" role="alert" style={{ margin: '10px 0 0' }}>{said}</p>}
      <div className="grp" style={PAD}>Display</div>
      <Setting label="Executive notes" note="one-line reads under the numbers"><button className={'switch' + (prefs.notes ? ' on' : '')} role="switch" aria-checked={prefs.notes} aria-label="Executive notes" onClick={() => setPrefs({ notes: !prefs.notes })}><u /></button></Setting>
      <Setting label="Number size" note="$396.6k or $396,600"><Choice label="Number size" value={prefs.exact ? 'exact' : 'compact'} set={(x) => setPrefs({ exact: x === 'exact' })} options={[['compact', 'COMPACT'], ['exact', 'EXACT']]} /></Setting>
      <Setting label="Tour of the game" note="shows what every part is for"><button className="btn" onClick={() => { onClose(); startTour(); }}>START</button></Setting>
      <div className="grp" style={PAD}>Account</div>
      <Setting label="Sign-in" note={<span style={{ overflowWrap: 'anywhere' }}>{dev ?? account?.email ?? (account ? 'none' : 'loading')}</span>}><button className="btn" aria-label="Open sign-in settings" onClick={() => { setSaid(''); setSignIn(true); }}>OPEN</button></Setting>
      <form onSubmit={(e) => { e.preventDefault(); rename.give({ name: 'renameCompany', args: { name: name.trim() } }); }}>
        <Setting label="Company name" note="counts from next week"><input className="inp" style={{ width: 130 }} aria-label="Company name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /><button className="btn" type="submit" disabled={rename.off || name.trim() === '' || name.trim() === company}>RENAME</button></Setting>
      </form>
      <Setting label="Start over completely" note="erases the company and the founder inside this world"><button className="btn stop" onClick={() => ask('wipe')}>ERASE ALL</button></Setting>
      <div className="grp" style={PAD}>About</div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, minHeight: 44, marginBottom: 6, fontSize: 12 }}><span>© Drenin Hingst. All rights reserved.</span><span className="mono muted">version {version}</span></div>
    </Window>
  );
}
