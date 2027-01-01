/** What an account without a company sees: the page that names and founds one, and the wait for it when there is one. */
import { useEffect, useRef, useState } from 'react';
import type { Client } from '../client.ts';
import type { LiveState, Store } from '../store.ts';
import { joinRefusal, NAME_HINT, nameProblem, startFacts } from './join.ts';
import { DoorPage, Title, useNow, Wide } from './parts.tsx';
import { SettingUp } from './SettingUp.tsx';
import './join.css';

/** `dev` is the test account that is signed in, if it is one. `leave` signs out, which leads to the landing page. */
export function Join({ client, store, s, dev, leave }: { client: Client; store: Store; s: LiveState; dev: string | null; leave: () => void }) {
  const [name, setName] = useState(s.joining?.name ?? ''), [wrong, setWrong] = useState<{ text: string; name: boolean } | null>(null), [busy, setBusy] = useState(false), [info, setInfo] = useState<unknown>(null);
  const field = useRef<HTMLInputElement>(null), waited = useRef(false), f = startFacts(info, s.clock, useNow() + s.offset);
  useEffect(() => { let here = true; client.request('GET', '/info').then((i) => { if (here) setInfo(i); }, () => { /* the facts stay dashes */ }); return () => { here = false; }; }, [client]);
  useEffect(() => {
    if (s.joining) { waited.current = true; setName(s.joining.name); return; }
    if (!waited.current) return;
    waited.current = false; setBusy(false);
    setWrong({ text: 'Your company was not founded. Try again, or use another name.', name: false });
  }, [s.joining]);

  /** When it goes well the button stays off: the store asks for the company, and this page goes. */
  const attempt = async (work: () => Promise<unknown>): Promise<void> => {
    setBusy(true); setWrong(null);
    try { await work(); } catch (e) {
      const no = joinRefusal(e);
      if (no) { setWrong(no); setBusy(false); if (no.name) field.current?.focus(); }
    }
  };
  const join = (): void => {
    const text = nameProblem(name);
    if (text) { setWrong({ text, name: true }); field.current?.focus(); } else void attempt(() => store.join(name.trim()));
  };
  if (s.joining) return <SettingUp name={s.joining.name} back={leave} />;
  return (
    <DoorPage back={leave}>
      <Title quiet under="It joins one world shared by every player.">Name your company</Title>
      <form className="join" noValidate onSubmit={(e) => { e.preventDefault(); if (!busy) join(); }}>
        <div><label htmlFor="name">Company name</label>
          <input id="name" ref={field} type="text" autoComplete="organization" autoFocus value={name} aria-invalid={wrong?.name || undefined} aria-describedby="name-note" onChange={(e) => { setName(e.target.value); setWrong(null); }} />
          {wrong ? <p id="name-note" className="wrong" role="alert">{wrong.text}</p> : <p id="name-note" className="hint">{NAME_HINT}</p>}</div>
        <ul>
          <li>You start with <b>{f.ownCash}</b> of your own money. <b>{f.forCourses}</b> of it is kept back for courses.</li>
          <li>The company is private, and you own all of it.</li>
          <li>You start in <b>{f.week}</b>.</li>
        </ul>
        <Wide type="submit" pri disabled={busy}>JOIN THE WORLD</Wide>
      </form>
      {dev && <Wide className="dev-claim" disabled={busy} onClick={() => void attempt(async () => { await client.startTestCompany(dev); store.poke(); })}>DEVELOPMENT: TAKE THE TEST COMPANY</Wide>}
    </DoorPage>
  );
}
