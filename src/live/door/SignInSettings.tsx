/** The page "Sign-in" of the settings: who is signed in, by what, and where. */
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Client } from '../client.ts';
import type { Account } from '../types.ts';
import { canAddPasskey, createAuth } from './auth.ts';
import type { Passkey } from './auth.ts';
import { loadDevice, saveDevice } from './device.ts';
import { Chevron, useInfo, useNow } from './parts.tsx';
import { googleRow, keyNote, sayAdd, sayDoor } from './rules.ts';

const Row = ({ name, note, children }: { name: string; note: ReactNode; children?: ReactNode }) => <div className="row"><span><b>{name}</b><small>{note}</small></span>{children}</div>;

export function SignInSettings({ client, account, said, dev, remember, setRemember, signOut, signOutEverywhere, unlinkGoogle, back }: {
  client: Client; account: Account | null; /** What went wrong. */ said: string; /** The test account that is playing, on a development server. */ dev: string | null;
  remember: boolean; setRemember: (on: boolean) => void; signOut: () => void; /** Asks first. */ signOutEverywhere: () => void; /** Asks first. */ unlinkGoogle: () => void; back: () => void;
}) {
  const info = useInfo(client), auth = createAuth(client), now = useNow(), on = !dev && !!info?.methods?.includes('passkey');
  const [keys, setKeys] = useState<Passkey[] | null>(null), [able, setAble] = useState(false), [mine, setMine] = useState(() => loadDevice().passkey), [refusal, setRefusal] = useState(''), [busy, setBusy] = useState(false);
  const attempt = async (work: () => Promise<void>, say = sayDoor) => { setBusy(true); setRefusal(''); try { await work(); setKeys(await auth.passkeys()); } catch (e) { setRefusal(say(e)); } setBusy(false); };
  const hold = (id: string | null) => { saveDevice({ passkey: id }); setMine(id); };
  useEffect(() => { if (on) { void attempt(async () => {}); void canAddPasskey().then(setAble); } }, [on]);
  const google = dev ? null : googleRow(account, !!info?.methods?.includes('google'));
  const here = keys?.find((k) => k.id === mine), sorted = keys && [...(here ? [here] : []), ...keys.filter((k) => k !== here)], trouble = refusal || said;
  return (
    <div className="door-set">
      <div className="bar-top"><button onClick={back} aria-label="Back to Settings"><Chevron /></button><h1>Sign-in</h1></div>
      <main>
        {trouble && <p className="wrong" role="alert">{trouble}</p>}
        <h2>ACCOUNT</h2>
        <Row name={dev ? 'Test account' : 'Email'} note={dev ?? account?.email ?? (account ? 'none' : 'loading')} />
        {google && <Row name="Google" note={google.note}>{google.act && <button disabled={busy} aria-label={google.act === 'LINK' ? 'Link Google' : 'Unlink Google'} onClick={() => { if (google.act === 'LINK') location.href = auth.googleAddress(remember); else unlinkGoogle(); }}>{google.act}</button>}</Row>}
        {on && <>
          <h2>FINGERPRINT OR FACE SIGN-IN</h2>
          {sorted?.map((k) => <Row key={k.id} name={k === here ? 'This device' : 'Another device'} note={keyNote(k, now)}><button disabled={busy} aria-label={`Remove ${k === here ? 'this device' : `another device, ${keyNote(k, now)}`}`} onClick={() => void attempt(async () => { await auth.removePasskey(k.id); if (k === here) hold(null); })}>REMOVE</button></Row>)}
          {sorted && !here && (able ? <Row name="This device" note="not added"><button disabled={busy} onClick={() => void attempt(async () => hold((await auth.addPasskey()).id), sayAdd)}>ADD</button></Row> : sorted.length === 0 && <Row name="None" note="this device cannot read a fingerprint or face" />)}
        </>}
        <h2>THIS DEVICE</h2>
        {!dev && <Row name="Stay signed in" note={remember ? 'until 30 days pass without a visit' : info?.remember ? 'from your next sign-in, until the browser closes' : 'for now, until you sign out'}><button className={'switch' + (remember ? ' on' : '')} role="switch" aria-checked={remember} aria-label="Stay signed in on this device" onClick={() => setRemember(!remember)}><u /></button></Row>}
        <Row name="Sign out" note="your company keeps running while you are away"><button disabled={busy} onClick={signOut}>SIGN OUT</button></Row>
        {!dev && <><h2>ALL DEVICES</h2><Row name="Sign out everywhere" note="this device too, and asks you to confirm"><button className="stop" disabled={busy} onClick={signOutEverywhere}>SIGN OUT EVERYWHERE</button></Row></>}
      </main>
    </div>
  );
}
