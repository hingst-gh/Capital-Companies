/** The frame of the live game: header, week clock, one of five tabs and the navigation. Everything shown comes from the server, through the store. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Brief } from './Brief.tsx';
import { setCatalog } from './catalog.ts';
import type { Client } from './client.ts';
import { AddFingerprint, useFingerprintOffer } from './door/AddFingerprint.tsx';
import { Join } from './door/Join.tsx';
import { Landing } from './door/Landing.tsx';
import { backFromGoogle } from './door/auth.ts';
import { GOOGLE_FAILED, LINK_FAILED, LINK_MISMATCH, NOT_INVITED } from './door/rules.ts';
import { Changing } from './controls.tsx';
import { Desk, weekLines } from './Desk.tsx';
import { useDesktop, useKeys } from './desktop.ts';
import { clockText, stageOf, timeText } from './clock.ts';
import { MONTHS, gradeTone, rate, setExact } from './format.ts';
import { HelpButton, HelpLayer } from '../help/HelpLayer.tsx';
import { equipNow, loadJobs, saveJobs } from './equip.ts';
import { FrozenBanner, FrozenNotice, useFrozen } from './Frozen.tsx';
import { placeOf } from './notice.ts';
import type { Place } from './notice.ts';
import { Orders } from './Orders.tsx';
import { remember } from './orders.ts';
import { WithCompany } from './screens/Company.tsx';
import { Fin } from './screens/Fin.tsx';
import { Mkts } from './screens/Mkts.tsx';
import { Me } from './screens/Me.tsx';
import { Ops } from './screens/Ops.tsx';
import { createSender } from './preview.ts';
import { SETTINGS, createSettings, waitingValue } from './setting.ts';
import { Settings } from './Settings.tsx';
import { SignIn } from './SignIn.tsx';
import type { LiveState, Store } from './store.ts';
import type { Clock, PlayerView } from './types.ts';
import { GearIcon, Panel, loadPrefs, savePrefs } from './ui.tsx';
import type { Prefs } from './ui.tsx';
import { Acting, useNow } from './window.tsx';
import type { Acts, FundingWindow } from './window.tsx';

type Tab = 'brief' | 'ops' | 'mkts' | 'fin' | 'me';
const ACCOUNT_GONE = 'The server does not know this test account.', COOKIE_GONE = 'You were let in, but this browser did not keep the sign-in. Allow cookies for this page and try again.';

/** `firstAccount` is the test account that the build was given, `devAlways` shows the test sign-in on any server. `straightIn`: SIGN IN asks nothing, for the preview with sample data. */
export function App({ client, store, firstAccount, devAlways, straightIn = false }: { client: Client; store: Store; firstAccount: string; devAlways: boolean; straightIn?: boolean }) {
  const s = useSyncExternalStore(store.subscribe, store.get), v = s.view, settings = useMemo(() => createSettings(store), [store]), sender = useMemo(() => createSender(store.send), [store]);
  const [prefs, setAllPrefs] = useState<Prefs>(loadPrefs), [dev, setDev] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('brief'), [open, setOpen] = useState<'settings' | 'orders' | 'clock' | null>(null), [said, sayToast] = useState({ text: '' }), toast = said.text, [asked, setAsked] = useState<FundingWindow | null>(null), [at, setAt] = useState<Place | null>(null);
  // The same words twice are two messages, and the second is shown as long as the first.
  const setToast = (text: string) => sayToast({ text });
  const setPrefs = (patch: Partial<Prefs>) => setAllPrefs((p) => { const next = { ...p, ...patch }; savePrefs(next); return next; });
  setExact(prefs.exact); setCatalog(s.catalog);

  /** Starts as a test account, or as whoever the cookie says with null. */
  const enter = (account: string | null, unknown = '') => { client.actAs(account); setDev(account); setPrefs(account ? { devAccount: account, devIn: true } : { devIn: false }); setOpen(null); setTab('brief'); store.start(unknown); };
  useEffect(() => {
    const back = backFromGoogle(), account = firstAccount || (prefs.devIn && !back ? prefs.devAccount : '');
    enter(account || null, account ? ACCOUNT_GONE : back === 'ok' ? COOKIE_GONE : back === 'uninvited' ? NOT_INVITED : back ? GOOGLE_FAILED : '');
    if (back === 'failed' || back === 'mismatch') setToast(back === 'failed' ? LINK_FAILED : LINK_MISMATCH); // seen only by somebody who is signed in
    const look = () => { if (!document.hidden) store.poke(); else void settings.flush(); }, leave = () => void settings.flush();
    document.addEventListener('visibilitychange', look); window.addEventListener('online', look); window.addEventListener('pagehide', leave);
    return () => { document.removeEventListener('visibilitychange', look); window.removeEventListener('online', look); window.removeEventListener('pagehide', leave); };
  }, []);
  useEffect(() => { if (!said.text) return; const t = setTimeout(() => sayToast({ text: '' }), 4500); return () => clearTimeout(t); }, [said]);

  const signOut = async (everywhere: boolean) => { await settings.flush(); await store.signOut(everywhere); setDev(null); setPrefs({ devIn: false }); setOpen(null); };
  useEffect(() => { if (v) remember(v); }, [v]);
  // Machines ordered along with a building, and the product of a lab, wait for the server to show that building.
  const ordered = useRef(new Set<number>());
  useEffect(() => {
    if (!v || !s.fresh || settings.blocked()) return;
    const jobs = loadJobs(v.me.company.id);
    if (!jobs.length) return;
    const { ready, left } = equipNow(jobs, v, s.orders, ordered.current);
    if (left.length < jobs.length) saveJobs(v.me.company.id, left);
    for (const { order, id, want, research } of ready) { ordered.current.add(order); if (want !== undefined) settings.set(SETTINGS.machines(id), want); if (research !== undefined) settings.set(SETTINGS.research(id), research); }
  }, [s]);
  const acts: Acts = { s, ask: client.preview, send: sender, tell: setToast, toFunding: (open) => { if (open === 'auto') return go({ fin: 'FUNDING', row: 'auto' }); setAsked(open); setPrefs({ fin: 'FUNDING' }); setTab('fin'); }, equip: (job) => { if (v) saveJobs(v.me.company.id, [...loadJobs(v.me.company.id), { ...job, had: v.me.facilities.map((f) => f.id) }]); } };

  /** `trip` makes a screen that is open already start over at the new place: the desk leads there from every page. */
  const [trip, setTrip] = useState(0), go = (to: Place) => { setAt(to); setTrip((n) => n + 1); if ('fin' in to) setPrefs({ fin: to.fin }); setTab('fin' in to ? 'fin' : 'product' in to ? 'mkts' : 'me' in to ? 'me' : 'ops'); };

  const frozen = useFrozen(v), notice = frozen?.open && tab === 'brief' ? frozen : null;
  const wide = useDesktop(); useKeys(wide);
  const [offer, offered] = useFingerprintOffer(client, store, s, dev !== null);
  if (offer) return <div className="app live"><AddFingerprint client={client} email={s.account?.email ?? null} done={offered} /></div>;
  if (s.phase === 'signedOut' && straightIn) return <div className="app live"><Landing client={client} enter={() => enter(null)} /></div>;
  if (s.phase === 'signedOut') return <div className="app live"><SignIn client={client} said={s.said} devAlways={devAlways} devAccount={prefs.devAccount} remember={prefs.remember} setRemember={(remember) => setPrefs({ remember })} onEmail={() => enter(null, COOKIE_GONE)} onDev={(a) => enter(a, ACCOUNT_GONE)} /></div>;
  if (s.phase === 'noCompany' || s.phase === 'joining') {
    return (
      <div className="app live">{s.trouble && <Trouble t={s.trouble} retry={store.poke} />}
        <Join client={client} store={store} s={s} dev={dev} leave={() => void signOut(false).catch(() => setToast('You are still signed in, because the game does not answer.'))} />
      {toast && <div className="toast">{toast}</div>}</div>
    );
  }
  if (!v || !s.clock) {
    return (
      <div className="app live">{s.trouble && <Trouble t={s.trouble} retry={store.poke} />}<main className="gate">
        <h1>Operating Capital</h1><p>{s.phase === 'notReady' ? 'The world has not started yet. This page looks again by itself.' : s.trouble ? 'Waiting for the game.' : 'Connecting…'}</p>
      </main></div>
    );
  }
  const waiting = s.orders.filter((o) => o.status === 'queued').length, cfo = v.me.notices.filter((e) => e.role === 'CFO').length, all = v.me.notices.length;
  const nav: [Tab, string, number][] = [['brief', 'BRIEF', all], ['ops', 'OPS', all - cfo], ['mkts', 'MKTS', 0], ['fin', 'FIN', cfo], ['me', 'ME', 0]];
  const header = <Header v={v} settings={() => setOpen('settings')} />, clock = !notice && <div className="clock">
    <ClockLine s={s} onTap={() => setOpen(open === 'clock' ? null : 'clock')} open={open === 'clock'} />
    <button className={'btn waiting' + (s.refused.length ? ' on' : '')} onClick={() => { setToast(''); setOpen('orders'); }}>{waiting ? `${waiting} waiting` : 'Orders'}</button>
  </div>;
  const tabs = <nav className="nav" aria-label="Main" onClick={() => { if (open === 'settings') setOpen(null); }}>
    {nav.map(([key, label, n]) => <button key={key} className={tab === key ? 'on' : ''} onClick={() => { setAt(null); setTab(key); }}>{label}{n > 0 && <span className="amber" style={{ marginLeft: 4 }}>{n}</span>}</button>)}
  </nav>;
  // On a desktop the clock's panel makes way for whatever is opened in the centre, which docks in the same place.
  const aside = wide && open === 'clock' ? (e: { target: EventTarget }) => { if ((e.target as Element).closest('.body, .nav, .subnav, .six')) setOpen(null); } : undefined;
  return (
    <div className={'app live playing' + (notice ? ' still' : '')} onClickCapture={aside} onKeyDownCapture={(e) => { if (e.key === 'Enter' || e.key === ' ') aside?.(e); }}>
      {wide ? <div className="top"><b className="mark">OPCAP</b>{tabs}{header}{clock}</div> : header}
      <HelpLayer app="live" />
      {!wide && clock}
      {s.trouble && <Trouble t={s.trouble} retry={store.poke} />}
      <Changing value={settings}><Acting value={acts}>
        {notice ? <FrozenNotice v={v} s={s} client={client} store={store} facts={notice.facts} close={() => notice.setOpen(false)} />
          : tab === 'brief' ? <>{frozen && <FrozenBanner s={s} facts={frozen.facts} open={() => frozen.setOpen(true)} />}<Brief v={v} prefs={prefs} setPrefs={setPrefs} open={(e) => go(placeOf(v, e))} openSite={(site) => go({ site })} /></>
          : tab === 'mkts' ? <Mkts v={v} prefs={prefs} setPrefs={setPrefs} client={client} product={at && 'product' in at ? at.product : null} />
          : tab === 'ops' ? <Ops key={trip} v={v} prefs={prefs} setPrefs={setPrefs} start={at && 'ops' in at ? at.ops : undefined} site={at && 'site' in at ? at.site : undefined} chosen={at && 'ops' in at && 'chosen' in at ? at.chosen : undefined} />
          : tab === 'me' ? <WithCompany v={v} prefs={prefs} setPrefs={setPrefs} client={client}>{(open) => <Me v={v} notes={prefs.notes} start={at && 'me' in at ? 'WEALTH' : undefined} openCompany={open} />}</WithCompany>
          : <Fin key={trip} v={v} client={client} prefs={prefs} setPrefs={setPrefs} start={asked} started={() => setAsked(null)} row={at && 'fin' in at ? at.row : undefined} jump={go} />}
      </Acting></Changing>
      {wide && !notice && <Desk s={s} v={v} brief={tab === 'brief'} cancel={store.cancel} open={(e) => go(placeOf(v, e))} />}
      {open === 'clock' && <ClockPanel s={s} clock={s.clock} onClose={() => setOpen(null)} />}
      {toast && <div className="toast" role="status">{toast}</div>}
      {!wide && tabs}
      {open === 'orders' && <Orders s={s} v={v} cancel={store.cancel} onClose={() => setOpen(null)} />}
      {open === 'settings' && <Acting value={acts}><Settings client={client} prefs={prefs} setPrefs={setPrefs} account={s.account} loadAccount={store.loadAccount} dev={dev} company={(waitingValue(v, 'renameCompany', {}, 'name') as string | null | undefined) ?? v.me.company.name} signOut={signOut} onClose={() => setOpen(null)} /></Acting>}
    </div>
  );
}

function Header({ v, settings }: { v: PlayerView; settings: () => void }) {
  const { name, rating } = v.me.company, d = v.date;
  return <div className="hdr app-hdr"><span className="co">{name}</span><span className={'rated ' + (gradeTone(rating.grade) || 'good')} title="Credit rating">{rating.grade}</span><span className="when"><span className="contents date">{MONTHS[d.month - 1]} Y{d.year}<i>·</i>WK {d.week}</span><span className="contents season"><i>·</i>{d.seasonName.toUpperCase()}<i>·</i>{rate(v.market.baseRate)}</span><HelpButton /><button className="icon-btn sub" aria-label="Settings" onClick={settings}><GearIcon /></button></span></div>;
}
function ClockLine({ s, onTap, open }: { s: LiveState; onTap: () => void; open: boolean }) {
  const now = useNow() + s.offset, stage = stageOf(s.clock!, now);
  return <button className={'live-clock' + (stage === 'open' ? '' : ' amber')} aria-expanded={open} onClick={onTap}>{clockText(s.clock!, now)}</button>;
}
function ClockPanel({ s, clock: c, onClose }: { s: LiveState; clock: Clock; onClose: () => void }) {
  return <Panel title="The week and its orders" onClose={onClose}>{weekLines(c, useNow(), s.offset).map((t, n) => t && <p key={n} style={{ margin: '0 0 8px', fontSize: 13 }}>{t}</p>)}</Panel>;
}
/** What went wrong, and when it is tried again. */
function Trouble({ t, retry }: { t: NonNullable<LiveState['trouble']>; retry: () => void }) {
  const left = t.retryAt - useNow();
  return <div className="trouble" role="alert"><span>{t.text} {left > 0 ? `Trying again in ${timeText(left)}.` : 'Trying again…'}</span>{!t.wait && <button className="btn" onClick={retry}>TRY NOW</button>}</div>;
}
