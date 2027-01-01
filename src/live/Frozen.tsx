/** The notice of a company that was frozen while its player was away, and the line that stays on the Brief after it. Only the button ends a freeze. */
import { useState } from 'react';
import { sayError } from './client.ts';
import type { Client } from './client.ts';
import { stageOf } from './clock.ts';
import { useInfo, useNow, Wide } from './door/parts.tsx';
import { clean, rate, usd } from './format.ts';
import { debtName, frozenBanner, frozenIntro, frozenRows, readFrozen, rejoinNote, soldNote } from './frozen.ts';
import type { Frozen as Facts, Rejoining, Sale } from './frozen.ts';
import type { LiveState, Store } from './store.ts';
import type { PlayerView } from './types.ts';
import { Chev, Ln } from './ui.tsx';
import { Window } from './window.tsx';
import './frozen.css';

const KEY = 'capital-companies-live-frozen-seen';
const seen = (): string | null => { try { return sessionStorage.getItem(KEY); } catch { return null; } };
const see = (key: string | null): void => { try { if (key === null) sessionStorage.removeItem(KEY); else sessionStorage.setItem(KEY, key); } catch { /* storage may be unavailable */ } };

/** The facts when the company is frozen, and whether the notice stands open: until it is closed once in a session, and again when asked for. Never where there is no way to rejoin. */
export function useFrozen(v: PlayerView | null): { facts: Facts; open: boolean; setOpen: (open: boolean) => void } | null {
  const facts = readFrozen(v?.me.company), key = facts && `${v!.me.company.id}:${facts.sinceWeek ?? ''}`, [closed, setClosed] = useState(seen);
  return facts && { facts, open: facts.mode !== 'old' && closed !== key, setOpen: (open) => { const now = open ? null : key; see(now); setClosed(now); } };
}

export function FrozenNotice({ v, s, client, store, facts, close }: { v: PlayerView; s: LiveState; client: Client; store: Store; facts: Facts; close: () => void }) {
  const now = useNow() + s.offset, [list, setList] = useState<'debts' | 'sold' | null>(null), [busy, setBusy] = useState(false), [refusal, setRefusal] = useState('');
  /** What the button brought, until the view says it too. */
  const [answer, setAnswer] = useState<Rejoining | null>(null), f: Facts = { ...facts, rejoining: facts.rejoining ?? answer };
  const stage = stageOf(s.clock!, now), rows = frozenRows(f, v.tick + 1, { own: v.me.founder.wealth.ownCash, company: v.me.money.cash }, useInfo(client)?.freezeAfterDays ?? null, stage);
  const rejoin = async (): Promise<void> => { setBusy(true); setRefusal(''); try { setAnswer(await store.rejoin()); } catch (e) { setRefusal(sayError(e)); } setBusy(false); };
  return (
    <>
      <main className="frozen">
        <div className="told"><b>Frozen</b><h1>Your company stands still.</h1><p>{/* The time stays on one line. */ frozenIntro(f, now, stage).replace(/(\d+) ([hms])\b ?(?=\d)/g, '$1\u00a0$2\u00a0').replace(/(\d) ([hms])\b/g, '$1\u00a0$2')}</p></div>
        <h2>While you were away</h2>
        {rows.map((r) => {
          const inside = <><span><b>{r.title}{r.opens && <Chev />}</b>{r.note && <small>{r.note}</small>}</span>{r.value && <em>{r.value}</em>}</>;
          return r.opens ? <button key={r.id} className="fact" aria-haspopup="dialog" onClick={() => setList(r.opens!)}>{inside}</button> : <div key={r.id} className="fact">{inside}</div>;
        })}
      </main>
      <footer className="frozen-foot">
        {refusal && <p className="bad" role="alert">{refusal}</p>}
        {f.rejoining ? <Wide pri onClick={close}>CONTINUE TO THE GAME</Wide> : <>
          <Wide pri disabled={busy} onClick={() => void rejoin()}>REJOIN THE WORLD</Wide><p>{rejoinNote(stage, f.loan !== null)}</p>
          <button className="look" onClick={close}>Look around first</button></>}
      </footer>
      {list === 'debts' && <Window title="Debts paid off" cue={usd(f.debts.total)} onClose={() => setList(null)}>
        {f.debts.items.map((d, n) => <Ln key={n} label={<>{debtName(d.kind)}{d.rate !== null && <small className="muted"> {clean(rate(d.rate))} a year</small>}</>}>{usd(d.amount)}</Ln>)}
        <Ln kind="b" label="Paid to your lenders">{usd(f.debts.total)}</Ln><div className="gap" />
      </Window>}
      {list === 'sold' && <Window title="Investments sold" cue={usd(f.sold.personal.total + f.sold.company.total)} onClose={() => setList(null)}>
        <Sales title="Yours" sale={f.sold.personal} /><Sales title="The company's" sale={f.sold.company} /><div className="gap" />
      </Window>}
    </>
  );
}
function Sales({ title, sale }: { title: string; sale: Sale }) {
  if (!sale.total) return null;
  return <><Ln kind="b" label={title}>{usd(sale.total)}</Ln>{sale.items.map((i, n) => <Ln key={n} kind="s" label={<>{i.name}<small className="muted"> {soldNote(i)}</small></>}>{usd(i.proceeds)}</Ln>)}</>;
}
/** Above the Brief, until the company goes on. */
export function FrozenBanner({ s, facts, open }: { s: LiveState; facts: Facts; open: () => void }) {
  const now = useNow() + s.offset;
  return <div className="banner frozen-line"><span>{frozenBanner(facts, now, stageOf(s.clock!, now))}</span>{facts.mode === 'frozen' && <button className="btn pri" onClick={open}>REJOIN</button>}</div>;
}
