/** The desk: what fills the right column of the desktop layout while no panel is docked there. The week, the orders that wait, what needs the player and the cash, all from what the page already holds. */
import { useState } from 'react';
import type { ReactNode } from 'react';
import { sayError } from './client.ts';
import { stageOf, timeText } from './clock.ts';
import { startText } from './consequences.ts';
import { weekGone } from './door/rules.ts';
import { bare, timeOfDay, usd } from './format.ts';
import type { Notice } from './notice.ts';
import { orderText, resultText } from './orders.ts';
import type { LiveState } from './store.ts';
import type { Clock, Order, PlayerView } from './types.ts';
import { Badge, Chev } from './ui.tsx';
import { useNow } from './window.tsx';

/** What can be said of the week: when its orders close, when it is resolved, and when shares can be traded. `here` is this device's time, and the server's clock is `offset` ahead of it. */
export function weekLines(c: Clock, here: number, offset: number): ReactNode[] {
  const stage = stageOf(c, here + offset), at = (time: string): string => timeOfDay(Date.parse(time) - offset, here);
  return stage === 'held' ? ['A problem came up while the week was resolved, so the figures of the week before still stand.', 'Orders that wait are kept. Settings can be changed, and shares and bonds traded, once the week is published.'] : [
    stage === 'open' ? (c.ordersCloseAt ? <>Orders for week {c.week} close at <b>{at(c.ordersCloseAt)}</b>. An order sent after that applies the following week.</> : <>Orders for week {c.week} are open.</>) : <>Orders for week {c.week} have closed. An order sent now applies the following week.</>,
    c.resolvesAt && <>The week is resolved at <b>{at(c.resolvesAt)}</b>, and the new figures follow shortly after.</>,
    stage === 'open' ? 'Share and bond trades happen at once. They pause from the close until the week is published.' : 'Share and bond trades are paused until the week is published.',
  ];
}

/** How many settled orders the desk shows. */
const PAST = 6;
/** The orders that are done with: those of the last week, or without any the last ones there were. */
export function doneWith(orders: Order[], week: number): { title: string; list: Order[] } {
  const past = orders.filter((o) => o.status !== 'queued' && o.status !== 'replaced'), last = past.filter((o) => o.week === week - 1);
  return { title: last.length ? `Done with · week ${week - 1}` : 'Done with', list: (last.length ? last : past).slice(-PAST).reverse() };
}

export function Desk({ s, v, brief, cancel, open }: { s: LiveState; v: PlayerView; /** The Brief is open, which lists what needs the player itself. */ brief: boolean; cancel: (id: number) => Promise<void>; /** Goes to the place a line is about, as the Brief does. */ open?: (e: Notice) => void }) {
  const [busy, setBusy] = useState<number | null>(null), [said, setSaid] = useState<{ id: number; text: string } | null>(null);
  const back = async (id: number) => { setBusy(id); setSaid(null); try { await cancel(id); } catch (e) { setSaid({ id, text: sayError(e) }); } setBusy(null); };
  const week = s.clock!.week, waiting = s.orders.filter((o) => o.status === 'queued'), done = doneWith(s.orders, week), { notices, money: { cash, cashLastWeek: wk, tax } } = v.me;
  const due = tax.due ?? 0, refusal = (id: number) => s.refused.find((r) => r.id === id)?.reason;
  return (
    <aside className="desk" aria-label="Your desk">
      <Week s={s} />
      <section className="waits"><h2>Waiting orders · {waiting.length}</h2>
        {waiting.length === 0 && <p>Nothing is waiting. What you order is carried out when the week is resolved.</p>}
        {waiting.map((o) => {
          const text = orderText(o.name, o.args, v), no = refusal(o.id), start = startText(o, s, v);
          return <div className="order" key={o.id}>
            <span>{text}{o.week > week && <small>applies in week {o.week}</small>}{start && <small>{start}</small>}{no && <small className="amber">Would be refused as things stand: {no}</small>}{said?.id === o.id && <small className="amber" role="alert">{said.text}</small>}</span>
            <button className="lnk cancel" disabled={busy !== null} aria-label={`Cancel: ${text}`} onClick={() => void back(o.id)}>CANCEL</button>
          </div>;
        })}
      </section>
      {!brief ? <section className="needs"><h2>Needs you · {notices.length}</h2>
        {notices.length === 0 && <p>Nothing needs you.</p>}
        {notices.map((e, n) => <button className="order" key={n} onClick={() => open?.(e)}><Badge role={e.role} /><span>{e.text}</span>
          <em className={e.level === 'bad' ? 'bad' : e.level === 'warn' ? 'amber' : ''}>{e.amount !== undefined ? bare(e.amount) + (e.perWeek ? '/w' : '') : e.level === 'info' ? 'watch' : ''}</em><Chev /></button>)}
      </section>
      : done.list.length > 0 && <section className="past"><h2>{done.title}</h2>
        {done.list.map((o) => <div className="order" key={o.id}><span>{orderText(o.name, o.args, v)}<small className={o.status === 'rejected' ? 'amber' : ''}>{resultText(o)}</small></span></div>)}
      </section>}
      <section className="cash"><h2>Cash</h2><b>{usd(cash)}</b>
        {wk !== null && <><span>since last week</span><em className={wk < 0 ? 'bad' : 'good'}>{bare(wk, true)}</em></>}
        {due > 0 && <><span>left once the tax is paid</span><em className={cash < due ? 'bad' : ''}>{bare(cash - due)}</em></>}
      </section>
    </aside>
  );
}
/** The countdown, which alone is drawn again every second. */
function Week({ s }: { s: LiveState }) {
  const here = useNow(), c = s.clock!, now = here + s.offset, stage = stageOf(c, now), gone = weekGone(c, now), to = stage === 'open' ? c.ordersCloseAt : stage === 'closed' ? c.resolvesAt : null;
  return (
    <section className="week"><h2>Week {c.week}</h2>
      {to ? <div className="left">{timeText(Date.parse(to) - now)}<small>{stage === 'open' ? 'left for orders' : 'until the week resolves'}</small></div>
        : <div className="left said">{stage === 'held' ? 'The game is paused while a problem is fixed' : stage === 'open' ? 'Taking orders' : 'Resolving the week…'}</div>}
      {gone?.share != null && <div className="bar" aria-hidden="true"><i style={{ width: `${Math.min(1, gone.share) * 100}%` }} /></div>}
      {weekLines(c, here, s.offset).slice(0, 2).map((t, n) => t && <p key={n}>{t}</p>)}
    </section>
  );
}
