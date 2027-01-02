/**
 * Everything a visitor who is not signed in sees: the landing page, the ways to sign in, and the page for the emailed code.
 * On a development server one signs in by naming a test account instead. The pages themselves are in `door/`.
 */
import { useEffect, useState } from 'react';
import { LiveError } from './client.ts';
import type { Client } from './client.ts';
import { timeText } from './clock.ts';
import { createAuth, supportsPasskeys } from './door/auth.ts';
import { CodePage } from './door/CodePage.tsx';
import { loadDevice } from './door/device.ts';
import { Landing } from './door/Landing.tsx';
import { DoorPage, Finger, GoogleMark, Tick, Title, useInfo, useNow, Wide } from './door/parts.tsx';
import { codeLeft, NEXT_CODE, readInfo, sayDoor, sayWhy, stayNote, TRIES, waysIn, wrongCode } from './door/rules.ts';

const NOTHING = readInfo(null);

export function SignIn({ client, said, devAlways, devAccount, remember, setRemember, onEmail, onDev }: {
  client: Client; /** Why the player is here again. It is shown on the sign-in page, which then comes first. */ said: string;
  /** Shows the test sign-in even if the server signs in by email. */ devAlways: boolean; devAccount: string;
  /** Stay signed in on this device. */ remember: boolean; setRemember: (on: boolean) => void;
  /** Signed in, in whatever way sets the cookie. */ onEmail: () => void; onDev: (account: string) => void;
}) {
  const [page, setPage] = useState<'landing' | 'signIn' | 'code'>(said ? 'signIn' : 'landing'), [device] = useState(loadDevice), auth = createAuth(client), info = useInfo(client);
  const [byEmail, setByEmail] = useState<boolean | null>(null), [asked, setAsked] = useState(0), [refusal, setRefusal] = useState(''), [notice, setNotice] = useState('');
  const [email, setEmail] = useState(''), [code, setCode] = useState(''), [sent, setSent] = useState({ to: '', at: 0 }), [wrong, setWrong] = useState(0), [marked, setMarked] = useState(false), [busy, setBusy] = useState(false);
  /** When the server takes the next code, and the next request for one. */
  const [triesFrom, setTriesFrom] = useState(0), [codesFrom, setCodesFrom] = useState(0), ticked = useNow(), /** The tick may be from before the code was sent. */ now = Math.max(ticked, sent.at);
  const unlisted = info !== null && info.methods === null;
  useEffect(() => {
    if (!unlisted) return;
    let here = true;
    client.signsInByEmail().then((yes) => { if (here) { setByEmail(yes); setRefusal(''); } }, (e) => { if (here) setRefusal(sayDoor(e)); });
    return () => { here = false; };
  }, [client, asked, unlisted]);

  const ways = waysIn(info ?? NOTHING, byEmail, { supported: supportsPasskeys(), registered: device.passkey !== null }, devAlways);
  const attempt = async (work: () => Promise<void>, hold: (until: number) => void = () => {}): Promise<void> => {
    setBusy(true); setRefusal(''); setNotice(''); setMarked(false);
    try { await work(); } catch (e) {
      const used = e instanceof LiveError && e.code === 'code_used_up', bad = used || (e instanceof LiveError && e.code === 'wrong_code'), tries = used ? TRIES : wrong + 1;
      if (e instanceof LiveError && e.retryAfter) hold(Date.now() + e.retryAfter * 1000);
      if (bad) { setWrong(tries); setMarked(true); setCode(''); }
      setRefusal(bad ? wrongCode(tries, !codeLeft(sent.at, Date.now())) : sayDoor(e, ways?.email ?? true));
    }
    setBusy(false);
  };
  const address = email.trim(), /** Another address need not wait for the one before it. */ held = Math.max(codesFrom, address === sent.to ? sent.at + NEXT_CODE : 0) - now;
  const ask = (again: boolean) => attempt(async () => { await client.signInCode(address); setSent({ to: address, at: Date.now() }); setCode(''); setWrong(0); setPage('code'); if (again) setNotice('A new code is on its way. The one before it no longer works.'); }, setCodesFrom);
  const go = (to: typeof page) => { setRefusal(''); setNotice(''); setMarked(false); setPage(to); };

  if (page === 'landing') return <Landing client={client} enter={() => setPage('signIn')} />;
  if (page === 'code') {
    return <CodePage email={sent.to} code={code} setCode={setCode} error={refusal} notice={notice} wrong={marked} shut={wrong >= TRIES || triesFrom > now} busy={busy} wait={held}
      check={() => void attempt(async () => { await client.signIn(sent.to, code, remember); onEmail(); }, setTriesFrom)} again={() => void ask(true)} back={() => go('signIn')} />;
  }
  const real = ways !== null && (ways.passkey || ways.google || ways.email);
  return (
    <DoorPage back={() => go('landing')}>
      <Title under={ways && !real ? 'This is a development server. It lets you in as a test account.' : device.known ? 'Welcome back.' : 'New here? Your first sign-in makes your account.'}>Sign in</Title>
      {said && !refusal && <p className="amber" role="alert">{sayWhy(said, ways)}</p>}
      {!ways && (refusal ? <><p className="wrong" role="alert">{refusal}</p><Wide onClick={() => setAsked(asked + 1)}>TRY AGAIN</Wide></> : <p role="status">Connecting…</p>)}
      {real && <button className="stay" role="checkbox" aria-checked={remember} onClick={() => setRemember(!remember)}><i>{remember && <Tick />}</i><span><b>Stay signed in on this device</b><small>{stayNote(remember, info?.remember ?? false)}</small></span></button>}
      {ways?.passkey && <Wide pri words disabled={busy} onClick={() => void attempt(async () => { await auth.passkeySignIn(remember); onEmail(); })}><Finger size={22} thick={1.7} />Sign in with fingerprint or face</Wide>}
      {ways?.google && <Wide words disabled={busy} onClick={() => { location.href = auth.googleAddress(remember); }}><GoogleMark />Continue with Google</Wide>}
      {ways?.email && (ways.passkey || ways.google) && <div className="or">or</div>}
      {ways?.email && <form onSubmit={(e) => { e.preventDefault(); void ask(false); }}>
        <div><label htmlFor="email">Email address</label><input id="email" type="email" inputMode="email" autoComplete="email" placeholder="name@example.com" required value={email} onChange={(e) => { setEmail(e.target.value); setRefusal(''); }} aria-describedby={refusal ? 'door-error' : undefined} /></div>
        <Wide type="submit" pri={!ways.passkey} disabled={busy || held > 0}>SEND CODE</Wide>
        {held > 0 && !refusal && <small role="status">You can ask for another code in {timeText(held)}.</small>}
        {!ways.passkey && !(held > 0) && <small>We email you a six-digit code. There is no password.</small>}
      </form>}
      {ways && refusal && <p id="door-error" className="wrong" role="alert">{refusal}</p>}
      {ways?.dev && <Developer client={client} open={!real} first={devAccount} onDev={onDev} />}
    </DoorPage>
  );
}

function Developer({ client, open, first, onDev }: { client: Client; open: boolean; first: string; onDev: (account: string) => void }) {
  const [dev, setDev] = useState(first), [offers, setOffers] = useState(false), [busy, setBusy] = useState(false), [refusal, setRefusal] = useState('');
  // A server that does not answer offers nothing: the form below still works, and says what is wrong.
  useEffect(() => { let here = true; client.offersTestCompany().then((yes) => { if (here) setOffers(yes); }, () => {}); return () => { here = false; }; }, [client]);
  const start = async (): Promise<void> => {
    setBusy(true); setRefusal('');
    try { onDev((await client.startTestCompany(first)).accountId); } catch (e) { setRefusal(sayDoor(e)); setBusy(false); }
  };
  return (
    <details className="dev" open={open}><summary>Developer sign-in</summary>
      {offers && <div className="claim"><Wide pri disabled={busy} onClick={() => void start()}>START A TEST COMPANY</Wide>
        {refusal ? <p className="wrong" role="alert">{refusal}</p> : <small>Gives you the company of this world, if nobody plays it yet.</small>}</div>}
      <form onSubmit={(e) => { e.preventDefault(); if (dev.trim()) onDev(dev.trim()); }}>
        <div><label htmlFor="dev">Test account id</label><input id="dev" autoComplete="off" spellCheck={false} required value={dev} onChange={(e) => setDev(e.target.value)} /></div>
        <small>A development server lists the ids when it starts.</small>
        <Wide type="submit">SIGN IN AS TEST ACCOUNT</Wide>
      </form>
    </details>
  );
}
