/** The settings window behind the gear. */
import { useEffect, useState } from 'react';
import { version } from '../../package.json';
import { sayError } from './client.ts';
import type { Client } from './client.ts';
import { SignInSettings } from './door/SignInSettings.tsx';
import type { Account, Args } from './types.ts';
import { Choice, Setting, Window } from './ui.tsx';
import type { Prefs } from './ui.tsx';

const PAD = { margin: '0 -12px', padding: '10px 12px 4px' };

export function Settings({ client, prefs, setPrefs, account, loadAccount, dev, send, signOut, onClose }: {
  client: Client; prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; account: Account | null; loadAccount: () => Promise<void>;
  /** The test account that is playing, on a development server. */ dev: string | null;
  send: (name: string, args: Args) => Promise<void>; signOut: (everywhere: boolean) => Promise<void>; onClose: () => void;
}) {
  const [said, setSaid] = useState(''), [asking, setAsking] = useState(false), [name, setName] = useState(''), [busy, setBusy] = useState(false), [signIn, setSignIn] = useState(false);
  useEffect(() => { if (!account) loadAccount().catch((e) => setSaid(sayError(e))); }, []);
  const attempt = async (work: Promise<void>) => { setBusy(true); setSaid(''); try { await work; } catch (e) { setSaid(sayError(e)); } setBusy(false); };
  if (asking) {
    return (
      <Window title="Sign out everywhere" onClose={() => setAsking(false)} confirm={{ label: 'SIGN OUT EVERYWHERE', run: () => void attempt(signOut(true)), refusal: said || null, danger: true }}>
        <p style={{ margin: '12px 0' }}>Every phone and computer that is signed in to your account is signed out, this one too. Your company and your waiting orders stay as they are.</p>
      </Window>
    );
  }
  if (signIn) return <SignInSettings client={client} account={account} said={said} dev={dev} remember={prefs.remember} setRemember={(remember) => setPrefs({ remember })} signOut={() => void attempt(signOut(false))} signOutEverywhere={() => { setSaid(''); setAsking(true); }} back={() => setSignIn(false)} />;
  return (
    <Window title="Settings" onClose={onClose}>
      {said && <p className="amber" role="alert" style={{ margin: '10px 0 0' }}>{said}</p>}
      <div className="grp" style={PAD}>Display</div>
      <Setting label="Number size" note="$396.6k or $396,600"><Choice label="Number size" value={prefs.exact ? 'exact' : 'compact'} set={(x) => setPrefs({ exact: x === 'exact' })} options={[['compact', 'COMPACT'], ['exact', 'EXACT']]} /></Setting>
      <div className="grp" style={PAD}>Account</div>
      <Setting label="Sign-in" note={<span style={{ overflowWrap: 'anywhere' }}>{dev ?? account?.email ?? (account ? 'none' : 'loading')}</span>}><button className="btn" aria-label="Open sign-in settings" onClick={() => { setSaid(''); setSignIn(true); }}>OPEN</button></Setting>
      {dev && <>
        <div className="grp" style={PAD}>Development only</div>
        <form onSubmit={(e) => { e.preventDefault(); void attempt(send('renameCompany', { name })); }}>
          <Setting label="Send a test order" note="a new name for the company"><input className="inp" aria-label="New company name" maxLength={40} required value={name} onChange={(e) => setName(e.target.value)} /><button className="btn go" type="submit" disabled={busy}>SEND</button></Setting>
        </form>
      </>}
      <div className="grp" style={PAD}>About</div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, minHeight: 44, marginBottom: 6, fontSize: 12 }}><span>© Drenin Hingst. All rights reserved.</span><span className="mono muted">version {version}</span></div>
    </Window>
  );
}
