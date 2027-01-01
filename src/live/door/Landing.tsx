/** The first page a visitor sees. Every figure on it comes from the server; one the server does not give is left out. */
import { useEffect, useState } from 'react';
import { LiveError } from '../client.ts';
import type { Client } from '../client.ts';
import { clockOffset } from '../clock.ts';
import type { Clock } from '../types.ts';
import { askInfo, useNow, Wide } from './parts.tsx';
import { useDesktop } from '../desktop.ts';
import { MONTHS, MONTH_WEEKS, YEAR_WEEKS } from '../format.ts';
import { readInfo, weekGone, worldCells, yearWeek } from './rules.ts';
import type { Info } from './rules.ts';

const DO = [['BUILD', 'Put up buildings, hire employees, set prices.'], ['BORROW', 'Draw on a credit line, or issue bonds.'], ['LIST', 'Sell shares in your company on the market.'], ['INVEST', 'Buy shares and bonds of other companies.']];
const TIME = [['6 hours', '1 week in the game'], ['12 days', '1 year']];
const AGAIN_MS = 60_000;
interface World { info: Info; clock: Clock | null; /** The server's clock less this device's. */ offset: number }

/** The world's figures, asked for again every minute while there are any and somebody looks. */
function useWorld(client: Client): World {
  const [world, setWorld] = useState<World>({ info: readInfo(null), clock: null, offset: 0 });
  useEffect(() => {
    let here = true, clockShut = false, nothing = false;
    const ask = async () => {
      if (document.hidden || nothing) return;
      let askedAt = Date.now(), unheard = false;
      const info = await askInfo(client);
      let clock = info.clock, heardAt = Date.now();
      if (!clock && !clockShut) {
        askedAt = Date.now();
        try { clock = await client.clock(); heardAt = Date.now(); } catch (e) { if (e instanceof LiveError && e.code === 'not_signed_in') clockShut = true; else unheard = true; }
      }
      if (!here) return;
      setWorld({ info, clock, offset: clock ? clockOffset(clock.serverTime, askedAt, heardAt) : 0 });
      // A server that answers and gives no figures is not asked every minute.
      nothing = !unheard && worldCells(info, clock, 0).length === 0;
    };
    void ask();
    const t = setInterval(() => void ask(), AGAIN_MS);
    return () => { here = false; clearInterval(t); };
  }, [client]);
  return world;
}

export function Landing({ client, enter }: { client: Client; enter: () => void }) {
  const { info, clock, offset } = useWorld(client), now = useNow() + offset, cells = worldCells(info, clock, now), gone = clock && weekGone(clock, now);
  if (useDesktop()) return <Front info={info} clock={clock} cells={cells} gone={gone} enter={enter} />;
  return (
    <>
      <main className="land">
        <div className="name"><h1>Operating<br />Capital</h1><p>A business and finance game played by everyone in one shared world.</p></div>
        {cells.length > 0 && <section aria-label="The world now">
          <div className="world-now"><div><b>THE WORLD NOW</b>{gone && <span>{gone.text}</span>}</div>{gone?.share != null && <div className="bar" aria-hidden="true"><div style={{ width: `${gone.share * 100}%` }} /></div>}</div>
          <div className="kpis strip" style={{ gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))` }}>{cells.map((c) => <div key={c.label} className="kpi"><span className="lbl">{c.label}</span><b>{c.value}</b><i>{c.sub ?? '\u00a0'}</i></div>)}</div>
        </section>}
        <div className="band"><h2>What you do</h2></div>
        {DO.map(([what, text]) => <div key={what} className="do"><b>{what}</b><span>{text}</span></div>)}
        <div className="gap" />
        <div className="band"><h2>How time passes</h2><span>the same for everyone</span></div>
        {TIME.map(([real, game]) => <div key={real} className="pace"><span>{real}</span><span>{game}</span></div>)}
      </main>
      <footer className="land-foot"><p>New here? The same button starts your account.</p><Wide pri onClick={enter}>SIGN IN</Wide><small>© Drenin Hingst. All rights reserved.</small></footer>
    </>
  );
}

/** The same page on a desktop: the name and the way in at the left, the world at the right, and the year along the foot. */
function Front({ info, clock, cells, gone, enter }: { info: Info; clock: Clock | null; cells: ReturnType<typeof worldCells>; gone: ReturnType<typeof weekGone>; enter: () => void }) {
  const week = yearWeek(info, clock);
  return (
    <div className="front">
      <header><b>OPCAP</b><button className="btn go" onClick={enter}>SIGN IN</button></header>
      <main>
        <section className="hero"><h1>Operating<br />Capital</h1><p>A business and finance game played by everyone in one shared world.</p><button className="btn go big" onClick={enter}>SIGN IN</button><p className="new">New here? The same button starts your account.</p></section>
        <div className="world">
          {cells.length > 0 && <section aria-label="The world now"><div className="now"><div><h2>The world now</h2>{gone && <span>{gone.text}</span>}</div>{gone?.share != null && <div className="bar" aria-hidden="true"><i style={{ width: `${gone.share * 100}%` }} /></div>}</div>
            <div className="cells">{cells.map((c) => <div key={c.label}><span className="lbl">{c.label}</span><b>{c.value}</b><i>{c.label === 'Date' && week !== null ? `week ${week} of ${YEAR_WEEKS}` : c.sub ?? '\u00a0'}</i></div>)}</div></section>}
          <section><h2>What you do</h2><dl>{DO.map(([what, text]) => <div key={what}><dt>{what}</dt><dd>{text}</dd></div>)}</dl></section>
        </div>
      </main>
      <section className="time">
        <div><h2>How time passes</h2><span>the same for everyone</span>{TIME.map(([real, game]) => <p key={real}><b>{real}</b> {game}</p>)}</div>
        {week !== null && <div className="year" role="img" aria-label={`Year ${info.date!.year}, week ${week} of ${YEAR_WEEKS}`}>
          {MONTHS.map((m, n) => <div key={m}><span className={Math.ceil(week / MONTH_WEEKS) === n + 1 ? 'amber' : ''}>{m}</span><u>{[1, 2, 3, 4].map((x) => { const at = n * MONTH_WEEKS + x; return <i key={x} className={at < week ? 'past' : at === week ? 'now' : ''} />; })}</u></div>)}
          <p>One block is 1 week in the game, 6 hours of yours.</p><p className="amber">Y{info.date!.year} · week {week} of {YEAR_WEEKS}</p>
        </div>}
      </section>
      <footer>© Drenin Hingst. All rights reserved.</footer>
    </div>
  );
}
