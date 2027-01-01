/**
 * Help over the game: boxes around what can be tapped, a panel under them that says what each is for, and the tour. It only explains. While it is on,
 * no tap reaches the game (`guard.ts`). Both apps mount it once, right after the header, and it finds out by itself what is on the screen (`find.ts`).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BUILDING, EXAMPLE, WAYS, bring, findAnchor, firstBuilding, goTo, isVisible, leaveBuilding, placeOf, seen } from './find.ts';
import { Example } from './examples.tsx';
import { watchTaps } from './guard.ts';
import './help.css';
import { PAGES, WELCOME, pageOf } from './pages/index.ts';
import { closeHelp, helpMode, openHelp, rememberOffer, startTour, useHelpMode, useOfferAnswered } from './state.ts';
import type { Anchor, HelpApp, HelpPage, HelpStep, TourStep, When } from './types.ts';
import { boxAt, notYet, pagesAfter, shownSteps, stepFrom } from './walk.ts';
import type { Box } from './walk.ts';

/** What was on the screen when it was looked at last. */
interface Scene {
  key: string; window: boolean; found: string[];
  /** `also` is the second box of a step of the tour. */
  boxes: (Box & { id: string; also?: true })[];
  /** What the tour has drawn over the page, and where. */
  example: (Box & { name: string }) | null;
  /** Whether the list of buildings is open and has one to go to. */
  building: boolean;
}
const EMPTY: Scene = { key: '', window: false, found: [], boxes: [], example: null, building: false };
const WHEN: Record<When, string> = { setup: 'To set up', visit: 'Each visit', sometimes: 'Now and then' };
const unknownPage = (key: string): HelpPage => ({ key, title: key.replace('/', ' · ').toUpperCase(), intro: 'This page has no help yet.', steps: [] });
const pageFor = (key: string): { key: string; title: string; intro: string; steps: (HelpStep & Partial<TourStep>)[] } => (helpMode() === 'tour' ? WELCOME : pageOf(key) ?? pageOf(key.split('/')[0]) ?? unknownPage(key));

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
  /** Whether the building that is open was opened by the help, which then closes it again. */
  const opened = useRef(false);
  const tour = useRef(helpMode() === 'tour').current, page = pageFor(scene.key), isFound = (s: HelpStep) => scene.found.includes(s.id), shown = shownSteps(page, app, (s) => tour || isFound(s));
  const step = (chosen?.page === page.key && shown.find((s) => s.id === chosen.id)) || null, at = step ? shown.indexOf(step) : -1;

  /** The example this step draws over the page that is open, or null: the player has the real thing, or the page of the step is not open yet. */
  const exampleFor = (s: typeof step, place: { key: string; root: ParentNode }): Scene['example'] => {
    if (!s?.example) return null;
    const noBuilding = s.go === BUILDING && place.key === 'ops/SITES' && !firstBuilding(place.root);
    if (!noBuilding && (place.key !== s.go || findAnchor(place.root, s.real ?? s.at))) return null;
    const body = findAnchor(place.root, ['.body']), all = body && seen(body), from = s.from && findAnchor(place.root, s.from), top = all && Math.max(all.top, (from && seen(from)?.top) ?? 0);
    return all && { name: s.example, left: all.left, width: all.width, top: top!, height: all.top + all.height - top! };
  };
  /** Where a place is: in the example first, if there is one. */
  const find = (root: ParentNode, where: Anchor[], example: Scene['example']): Element[] | null => {
    const drawn = example && frame().querySelector(EXAMPLE);
    return (drawn?.getAttribute('data-help-example') === example?.name && drawn && findAnchor(drawn, where)) || findAnchor(root, where);
  };
  /** In the tour a tab chooses its step too. What is on the pages counts for the chosen step alone, as other pages have the same places. */
  const counts = (s: HelpStep & Partial<TourStep>, key: string): boolean => !tour || s.id === step?.id || s.at[0].startsWith('.nav') || (s.at[0].startsWith('tab:') && s.go?.split('/')[0] === key.split('/')[0]);

  /** Looks at the screen again. Nothing is drawn anew when it is as it was. */
  const look = () => {
    const place = placeOf(frame(), PAGES), found: string[] = [], boxes: Scene['boxes'] = [], example = exampleFor(step, place);
    for (const s of pageFor(place.key).steps) {
      const els = (!s.only || s.only === app) && counts(s, place.key) ? find(place.root, s.at, example) : null, box = els && seen(els);
      if (els) found.push(s.id);
      if (box) boxes.push({ id: s.id, ...box });
    }
    const also = step?.show && find(place.root, step.show, example), second = also && seen(also);
    if (second) boxes.push({ id: step.id, also: true, ...second });
    const next: Scene = { key: place.key, window: place.window, found, boxes, example, building: place.key === 'ops/SITES' && !!firstBuilding(place.root) };
    setScene((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  };
  const show = (s: NonNullable<typeof step>): void => {
    const place = placeOf(frame(), PAGES), example = exampleFor(s, place);
    for (const where of [s.at, s.show]) { const els = where && find(place.root, where, example); if (els) bring(els); }
    look();
  };
  const travel = async (key: string, still?: () => boolean): Promise<boolean> => {
    if (key === BUILDING && placeOf(frame(), PAGES).key !== BUILDING) opened.current = true;
    return goTo(frame(), key, still);
  };
  /** One press at a time, as going to another page takes a moment. */
  const go = async (way: () => Promise<unknown>) => { if (going.current) return; going.current = true; try { await way(); } finally { going.current = false; } };
  const choose = (s: HelpStep | undefined) => setChosen(s ? { page: page.key, id: s.id } : null);

  // What the listeners on the page call, always the latest.
  const now = useRef({ look, show, tapped: (_x: number, _y: number) => {}, passed: (_x: number, _y: number) => {} });
  const tapped = (x: number, y: number) => { const b = boxAt(scene.boxes, x, y); if (b) choose(shown.find((s) => s.id === b.id)); };
  now.current = { look, show, tapped, passed: (x, y) => { if (tour) tapped(x, y); } };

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
  // React hears no press while it takes the layer away, so this waits until it has.
  useEffect(() => { const el = frame(); return () => { if (opened.current) leaveBuilding(el); }; }, []);
  // The page makes room for the panel, a window by standing higher.
  useLayoutEffect(() => { frame().setAttribute('data-help-on', scene.window ? 'window' : 'page'); look(); }, [scene.window]);
  useEffect(() => {
    if (!step) return;
    let here = true;
    const to = step.go;
    // `now` has the looks of after the way there.
    void (async () => { if (to) await travel(to, () => here); if (here) now.current.show(step); })();
    return () => { here = false; };
  }, [step?.id, page.key]);
  // An example can be pointed at once it is drawn.
  useLayoutEffect(() => { if (step && scene.example) show(step); }, [scene.example?.name]);

  const say = app === 'live' && matchMedia('(min-width: 1024px)').matches ? clicks : (text: string) => text;
  // The page of a building has no tab, and is passed over while there is no building.
  const next = stepFrom(shown, step?.id ?? null, 1), after = tour || scene.window ? [] : pagesAfter(PAGES, page.key, app).filter((p) => p.key !== BUILDING || scene.building), ends = next === 'end';
  const forward = () => go(async () => {
    if (!ends) return choose(shown.find((s) => s.id === next));
    if (tour) { await travel('brief'); return openHelp(); }
    for (const p of after) if (await travel(p.key)) break;
    setChosen(null); look();
  });
  const missed = step && !isFound(step), waits = tour || step ? undefined : notYet(page as HelpPage, app, isFound);
  // The tour counts within its chapter.
  const among = step?.chapter ? shown.filter((s) => s.chapter === step.chapter) : shown;
  return (
    <>
      {scene.example && <Example key={scene.example.name} name={scene.example.name} say={say} style={{ left: scene.example.left, top: scene.example.top, width: scene.example.width, height: scene.example.height }} />}
      {scene.boxes.map((b) => {
        const n = among.findIndex((s) => s.id === b.id), on = b.id === step?.id;
        // The places of the tour lie within each other, so only the one it speaks of is drawn.
        return n < 0 || (tour && !on) ? null : <div key={b.id + (b.also ? ' also' : '')} data-help-layer aria-hidden="true" className={'help-box' + (on ? ' on' : step ? ' dim' : '')} style={{ left: b.left, top: b.top, width: b.width, height: b.height }}>{!b.also && <b>{n + 1}</b>}</div>;
      })}
      <aside className="panel dock help-panel" data-help-layer role="region" aria-label={`Help: ${page.title}`} data-page={page.key} data-step={step?.id} tabIndex={-1} ref={panel}>
        <div className="dh"><h2>{tour ? `Tour${step?.chapter ? ` · ${step.chapter}` : ''}` : `Help · ${page.title}`}</h2>{step && <span>{among.indexOf(step) + 1} of {among.length}</span>}{!step && !tour && !scene.window && <button className="btn sm" onClick={startTour}>TOUR</button>}</div>
        <div className="help-text" aria-live="polite">
          {step ? <>
            <b>{step.title}{step.when && <span className={'tag ' + (step.when === 'visit' ? 'amber' : 'muted')}>{WHEN[step.when]}</span>}</b>
            <p>{say(missed ? step.missing ?? step.what : step.what)}</p>
            <p><span className="lbl amber">Why</span> {say(step.why)}</p>
          </> : <>
            <p>{say(page.intro)}</p>
            {waits && <p>{say(waits)}</p>}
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
