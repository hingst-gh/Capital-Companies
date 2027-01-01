/** Who is playing. By a code sent to an email address, or, on a development server, by naming a test account. */
import { useEffect, useState } from 'react';
import { LiveError, sayError } from './client.ts';
import type { Client } from './client.ts';
import { timeText } from './clock.ts';

/** The server makes a code worthless after this many wrong tries, and says so with `code_used_up`. */
const TRIES = 5;
/** Seconds between two codes. The server allows five an hour. */
const NEXT_CODE = 30;

export function SignIn({ client, said, devAlways, devAccount, onEmail, onDev }: { client: Client; said: string; /** Shows the test sign-in even if the server signs in by email. */ devAlways: boolean; devAccount: string; onEmail: () => void; onDev: (account: string) => void }) {
  const [byEmail, setByEmail] = useState<boolean | null>(null), [asked, setAsked] = useState(0), [refusal, setRefusal] = useState('');
  const [email, setEmail] = useState(''), [code, setCode] = useState<string | null>(null), [wrong, setWrong] = useState(0), [busy, setBusy] = useState(false);
  const [dev, setDev] = useState(devAccount);
  /** When the server takes the next code, and the next request for one. */
  const [triesFrom, setTriesFrom] = useState(0), [codesFrom, setCodesFrom] = useState(0), [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    let here = true;
    client.signsInByEmail().then((yes) => { if (here) { setByEmail(yes); setRefusal(''); } }, (e) => { if (here) setRefusal(sayError(e)); });
    return () => { here = false; };
  }, [client, asked]);

  const attempt = async (work: () => Promise<void>, hold: (until: number) => void): Promise<void> => {
    setBusy(true); setRefusal('');
    try { await work(); } catch (e) {
      setRefusal(sayError(e));
      if (e instanceof LiveError && e.retryAfter) hold(Date.now() + e.retryAfter * 1000);
      if (e instanceof LiveError && e.code === 'wrong_code') setWrong((n) => n + 1);
      if (e instanceof LiveError && e.code === 'code_used_up') setWrong(TRIES);
    }
    setBusy(false); setNow(Date.now());
  };
  const ask = () => attempt(async () => { await client.signInCode(email); setCode(''); setWrong(0); setCodesFrom(Date.now() + NEXT_CODE * 1000); }, setCodesFrom);
  const enter = () => attempt(async () => { await client.signIn(email, code!); onEmail(); }, setTriesFrom);
  const spent = wrong >= TRIES, held = codesFrom - now;
  return (
    <main className="gate">
      <h1>Capital Companies</h1>
      {said && <p className="amber" role="alert">{said}</p>}
      {byEmail === null && <>
        <p>{refusal || 'Connecting…'}</p>
        {refusal && <button className="btn" onClick={() => setAsked(asked + 1)}>TRY AGAIN</button>}
      </>}
      {byEmail && code === null && <form onSubmit={(e) => { e.preventDefault(); void ask(); }}>
        <p>Sign in with your email address. We send you a six-digit code, so there is no password.</p>
        <label htmlFor="email">Email address</label>
        <input id="email" className="inp" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        {refusal && <p className="refused" role="alert">{refusal}</p>}
        <button className="btn go" type="submit" disabled={busy || codesFrom > now}>SEND CODE</button>
      </form>}
      {byEmail && code !== null && <form onSubmit={(e) => { e.preventDefault(); void enter(); }}>
        <p>We sent a code to {email}. It works for 10 minutes.</p>
        <label htmlFor="code">Six-digit code</label>
        <input id="code" className="inp" inputMode="numeric" autoComplete="one-time-code" autoFocus required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
        {refusal && <p className="refused" role="alert">{spent ? 'That was the last try for this code. Ask for a new one.' : refusal}</p>}
        <button className="btn go" type="submit" disabled={busy || spent || triesFrom > now || code.length < 6}>SIGN IN</button>
        <button className="btn" type="button" disabled={busy || held > 0} onClick={() => void ask()}>{held > 0 ? `NEW CODE IN ${timeText(held).toUpperCase()}` : 'SEND A NEW CODE'}</button>
        <button className="btn" type="button" onClick={() => { setCode(null); setRefusal(''); }}>USE ANOTHER ADDRESS</button>
      </form>}
      {(byEmail === false || devAlways) && <section><form onSubmit={(e) => { e.preventDefault(); if (dev.trim()) onDev(dev.trim()); }}>
        <p>{byEmail === false ? 'This is a development server. ' : 'For development: '}It lets you in as any test account. It lists their ids when it starts.</p>
        <label htmlFor="dev">Test account id</label>
        <input id="dev" className="inp" autoComplete="off" spellCheck={false} style={{ fontSize: 13 }} required value={dev} onChange={(e) => setDev(e.target.value)} />
        <button className="btn go" type="submit">SIGN IN AS TEST ACCOUNT</button>
      </form></section>}
    </main>
  );
}
