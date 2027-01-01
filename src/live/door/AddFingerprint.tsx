/** The page that offers fingerprint or face sign-in, once for each account on each browser. */
import { useEffect, useState } from 'react';
import type { Client } from '../client.ts';
import type { LiveState, Store } from '../store.ts';
import { canAddPasskey, createAuth } from './auth.ts';
import { loadDevice, saveDevice } from './device.ts';
import { askInfo, DoorPage, Finger, Title, Wide } from './parts.tsx';
import { sayDoor } from './rules.ts';

/** Whether to ask now, and what to call when it was answered. It also remembers that somebody has signed in here. `dev` is a test account, which has no sign-in. */
export function useFingerprintOffer(client: Client, store: Store, s: LiveState, dev: boolean): [show: boolean, done: () => void] {
  const [able, setAble] = useState(false), [answered, setAnswered] = useState(false), inside = !dev && (s.phase === 'playing' || s.phase === 'noCompany');
  useEffect(() => {
    setAble(false); setAnswered(false);
    if (!inside) return;
    let here = true;
    saveDevice({ known: true });
    void (async () => {
      if (loadDevice().passkey || !(await canAddPasskey()) || !(await askInfo(client)).methods?.includes('passkey')) return;
      await store.loadAccount();
      if (here) setAble(true);
    })().catch(() => { /* asked another time */ });
    return () => { here = false; };
  }, [inside]);
  const who = s.account?.joinedAt;
  return [inside && able && !answered && !!who && !loadDevice().asked.includes(who), () => { if (who) saveDevice({ asked: [...loadDevice().asked, who] }); setAnswered(true); }];
}

export function AddFingerprint({ client, email, done }: { client: Client; email: string | null; done: () => void }) {
  const [refusal, setRefusal] = useState(''), [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true); setRefusal('');
    try { const { id } = await createAuth(client).addPasskey(); saveDevice({ passkey: id }); done(); } catch (e) { setRefusal(sayAdd(e)); setBusy(false); }
  };
  return (
    <DoorPage back={done} tall>
      {email && <p className="signed-in">You are signed in as {email}.</p>}
      <div className="finger"><Finger size={56} thick={1.1} /></div>
      <Title under="One touch instead of an emailed code. Your face or the device PIN works too, if that is how you unlock it.">Use your fingerprint<br />next time?</Title>
      <ul>
        <li><b>Your fingerprint stays on this device</b><span>The game never receives it.</span></li>
        <li><b>For this device</b><span>Your phone may share this sign-in with your other devices through its own password manager. On any other device, sign in by email or Google once and add one there.</span></li>
      </ul>
      <div className="fill" />
      {refusal && <p className="wrong" role="alert">{refusal}</p>}
      <div className="two"><Wide pri disabled={busy} onClick={() => void add()}>ADD FINGERPRINT SIGN-IN</Wide><Wide disabled={busy} onClick={done}>NOT NOW</Wide></div>
      <p className="once">We ask only once. You can add it later in Settings.</p>
    </DoorPage>
  );
}
/** The player is signed in already here, so the advice to use an email address instead does not fit. */
export const sayAdd = (e: unknown): string => (e instanceof DOMException && e.name !== 'InvalidStateError' ? 'It was not added. You can try again.' : sayDoor(e));
