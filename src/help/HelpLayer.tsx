/**
 * Help over the game: boxes around what can be tapped, a panel under them that says what each is for, and the tour. It only explains. While it is on,
 * no tap reaches the game (`guard.ts`). Both apps mount it once, right after the header, and it finds out by itself what is on the screen (`find.ts`).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { WAYS, bring, findAnchor, goTo, isVisible, placeOf, seen } from './find.ts';
import { watchTaps } from './guard.ts';
import './help.css';
import { PAGES, WELCOME, pageOf } from './pages/index.ts';
import { closeHelp, helpMode, openHelp, rememberOffer, startTour, useHelpMode, useOfferAnswered } from './state.ts';
import type { HelpApp, HelpPage, HelpStep } from './types.ts';
import { boxAt, pagesAfter, shownSteps, stepFrom } from './walk.ts';
import type { Box } from './walk.ts';

/** What was on the screen when it was looked at last. */
interface Scene { key: string; window: boolean; found: string[]; boxes: (Box & { id: string })[] }
const EMPTY: Scene = { key: '', window: false, found: [], boxes: [] };
const unknownPage = (key: string): HelpPage => ({ key, title: key.replace('/', ' · ').toUpperCase(), intro: 'This page has no help yet.', steps: [] });
const pageFor = (key: string): HelpPage => (helpMode() === 'tour' ? WELCOME : pageOf(key) ?? pageOf(key.split('/')[0]) ?? unknownPage(key));

/** The texts say "tap". In the live app's layout for wide screens the same is done with a mouse. */
const clicks = (text: string): string => text.replace(/\b([Tt])ap(s|ping|ped)?\b/g, (_, t: string, end: string = '') => (t === 'T' ? 'Click' : 'click') + end.replace('p', ''));

/** The "?" beside the gear. It stays in reach while a window is open. */
export function HelpButton() {
  const on = useHelpMode() !== 'off';
  return <button className={'icon-btn help-btn' + (on ? ' on' : '')} aria-label="Help" aria-pressed={on} onClick={() => (on ? closeHelp() : openHelp())}>?</button>;
}

export function HelpLayer({ app }: { app: HelpApp }) {
  const mode = useHelpMode(), answered = useOfferAnswered(), mark = useRef<HTMLElement>(null);
  useEffect(() => closeHelp, []);
  return (
    <>
      <i data-help-layer hidden ref={mark} />
      {mode === 'off' && !answered && (
        <div className="help-offer" data-help-layer><span>New here?</span><button className="btn pri" onClick={startTour}>TAKE THE TOUR</button><button className="btn" onClick={() => rememberOffer('declined')}>NOT NOW</button></div>
      )}
      {mode !== 'off' && <Help key={mode} app={app} frame={() => mark.current!.parentElement!} />}
    </>
  );
}

function Help({ app, frame }: { app: HelpApp; frame: () => HTMLElement }) {
  const [scene, setScene] = useState(EMPTY), [chosen, setChosen] = useState<{ page: string; id: string } | null>(null), panel = useRef<HTMLElement>(null), going = useRef(false);
  const tour = helpMode() === 'tour', page = pageFor(scene.key), shown = shownSteps(page, app, (s) => scene.found.includes(s.id));
  const step = (chosen?.page === page.key && shown.find((s) => s.id === chosen.id)) || null, at = step ? shown.indexOf(step) : -1;

  /** Looks at the screen again. Nothing is drawn anew when it is as it was. */
  const look = () => {
    const place = placeOf(frame(), PAGES), found: string[] = [], boxes: Scene['boxes'] = [];
    for (const s of pageFor(place.key).steps) {
      const els = !s.only || s.only === app ? findAnchor(place.root, s.at) : null, box = els && seen(els);
      if (els) found.push(s.id);
      if (box) boxes.push({ id: s.id, ...box });
    }
    const next: Scene = { key: place.key, window: place.window, found, boxes };
    setScene((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  };
  const show = (s: HelpStep): void => {
    const els = findAnchor(placeOf(frame(), PAGES).root, s.at);
    if (els) bring(els);
    look();
  };
  /** One press at a time, as going to another page takes a moment. */
  const go = async (way: () => Promise<unknown>) => { if (going.current) return; going.current = true; try { await way(); } finally { going.current = false; } };
  const choose = (s: HelpStep | undefined) => setChosen(s ? { page: page.key, id: s.id } : null);

  // What the listeners on the page call, always the latest.
  const now = useRef({ look, tapped: (_x: number, _y: number) => {}, passed: (_x: number, _y: number) => {} });
  const tapped = (x: number, y: number) => { const b = boxAt(scene.boxes, x, y); if (b) choose(shown.find((s) => s.id === b.id)); };
  now.current = { look, tapped, passed: (x, y) => { if (tour) tapped(x, y); } };

  useLayoutEffect(() => {
    const el = frame();
    look();
    let asked = 0;
    const soon = () => { asked ||= requestAnimationFrame(() => { asked = 0; now.current.look(); }); };
    const changes = new MutationObserver(soon), sizes = new ResizeObserver(() => { el.style.setProperty('--help-h', `${panel.current?.offsetHeight ?? 0}px`); soon(); });
    changes.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'open', 'hidden'] }); sizes.observe(panel.current!);
    window.addEventListener('scroll', soon, true); window.addEventListener('resize', soon);
    const move = (by: 1 | -1) => {
      const open = el.hasAttribute('data-help-on') && el.getAttribute('data-help-on') === 'window';
      const ways = [...panel.current!.querySelectorAll<HTMLElement>('button:enabled'), ...[...el.querySelectorAll<HTMLButtonElement>(open ? '.help-btn' : WAYS)].filter((b) => isVisible(b) && !b.disabled)];
      const i = ways.indexOf(document.activeElement as HTMLElement);
      ways[i < 0 ? (by > 0 ? 0 : ways.length - 1) : (i + by + ways.length) % ways.length]?.focus();
    };
    const free = watchTaps(window, { tapped: (x, y) => now.current.tapped(x, y), passed: (x, y) => now.current.passed(x, y), close: closeHelp, move });
    const before = document.activeElement as HTMLElement | null;
    panel.current!.focus({ preventScroll: true });
    return () => {
      free(); changes.disconnect(); sizes.disconnect(); cancelAnimationFrame(asked);
      window.removeEventListener('scroll', soon, true); window.removeEventListener('resize', soon);
      el.removeAttribute('data-help-on'); el.style.removeProperty('--help-h');
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  // The page makes room for the panel, a window by standing higher.
  useLayoutEffect(() => { frame().setAttribute('data-help-on', scene.window ? 'window' : 'page'); look(); }, [scene.window]);
  useEffect(() => {
    if (!step) return;
    let here = true;
    const to = step.go;
    void (async () => { if (to) await goTo(frame(), to); if (here) show(step); })();
    return () => { here = false; };
  }, [step?.id, page.key]);

  const say = app === 'live' && matchMedia('(min-width: 1024px)').matches ? clicks : (text: string) => text;
  const next = stepFrom(shown, step?.id ?? null, 1), after = tour || scene.window ? [] : pagesAfter(PAGES, page.key, app), ends = next === 'end';
  const forward = () => go(async () => {
    if (!ends) return choose(shown.find((s) => s.id === next));
    if (tour) { await goTo(frame(), 'brief'); return openHelp(); }
    for (const p of after) if (await goTo(frame(), p.key)) break;
    setChosen(null); look();
  });
  const box = step && scene.boxes.find((b) => b.id === step.id), missed = step && !scene.found.includes(step.id);
  return (
    <>
      {scene.boxes.map((b) => {
        const n = shown.findIndex((s) => s.id === b.id);
        // The places of the tour lie within each other, so only the one it speaks of is drawn.
        return n < 0 || (tour && b !== box) ? null : <div key={b.id} data-help-layer aria-hidden="true" className={'help-box' + (b === box ? ' on' : step ? ' dim' : '')} style={{ left: b.left, top: b.top, width: b.width, height: b.height }}><b>{n + 1}</b></div>;
      })}
      <aside className="panel dock help-panel" data-help-layer role="region" aria-label={`Help: ${page.title}`} data-page={page.key} data-step={step?.id} tabIndex={-1} ref={panel}>
        <div className="dh"><h2>Help · {page.title}</h2>{step && <span>{at + 1} of {shown.length}</span>}{!step && !tour && !scene.window && <button className="btn sm" onClick={startTour}>TOUR</button>}</div>
        <div className="help-text" aria-live="polite">
          {step ? <>
            <b>{step.title}</b>
            <p>{say(missed ? step.missing ?? step.what : step.what)}</p>
            <p><span className="lbl amber">Why</span> {say(step.why)}</p>
          </> : <>
            <p>{say(page.intro)}</p>
            <p className="muted">{say(tour ? 'Press NEXT to go from place to place. Nothing changes in your game meanwhile.' : shown.length ? 'Tap a box, or press NEXT. Nothing you tap changes your game while help is on.' : page.steps.length ? 'There is nothing to point at here now.' : 'CLOSE takes you back to it.')}</p>
          </>}
        </div>
        <div className="df">
          <button className="btn" disabled={!step} onClick={() => choose(shown[at - 1])}>BACK</button>
          {!ends ? <button className="btn go" onClick={() => void forward()}>NEXT</button>
            : tour ? <button className="btn go" onClick={() => void forward()}>START WITH BRIEF</button>
            : after.length > 0 && <button className="btn go" onClick={() => void forward()}>NEXT PAGE: {after[0].title}</button>}
          <button className="btn" onClick={closeHelp}>CLOSE</button>
        </div>
      </aside>
    </>
  );
}
