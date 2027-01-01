/** The moment between founding a company and going in, when a week is being resolved. It ends by itself. */
import { useEffect, useRef, useState } from 'react';
import { STEP_MS, stepAt, STEPS } from './join.ts';
import { DoorPage } from './parts.tsx';
import './join.css';

export function SettingUp({ name, back }: { name: string; back: () => void }) {
  const [from] = useState(Date.now), [at, setAt] = useState(0), h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h.current?.focus(); }, []);
  useEffect(() => {
    if (at === STEPS.length - 1) return;
    const t = setTimeout(() => setAt(stepAt(Date.now() - from)), Math.max(50, (at + 1) * STEP_MS - (Date.now() - from)));
    return () => clearTimeout(t);
  });
  return (
    <DoorPage back={back}>
      <div className="setting-up"><p>SETTING UP</p><h1 ref={h} tabIndex={-1}>{name}</h1></div>
      <ul className="steps">{STEPS.map((text, n) => { const how = n < at ? 'done' : n === at ? 'now' : 'later'; return <li key={text} className={how}><i aria-hidden="true">{{ done: '✓', now: '●', later: '○' }[how]}</i>{text}</li>; })}</ul>
      <p className="sr-only" role="status">{STEPS[at]}</p>
      <p className="soon">You go in as soon as this is done.</p>
    </DoorPage>
  );
}
