/** The pieces that the landing page and the sign-in pages are put together from. */
import { useEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { Client } from '../client.ts';
import { createAuth } from './auth.ts';
import './door.css';
import { readInfo } from './rules.ts';
import type { Info } from './rules.ts';

/** This device's time, once a second. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
}
/** What the server told last, for a page that opens later. */
let heard: Info | null = null, asking: Promise<Info> | null = null;
/** What the server tells about itself. A server without that route, or one that cannot be reached, tells nothing, and the pages do without. */
export function askInfo(client: Client): Promise<Info> {
  return (asking ??= createAuth(client).info().then((info) => (heard = info), () => heard ?? readInfo(null)).finally(() => { asking = null; }));
}
export function useInfo(client: Client): Info | null {
  const [info, setInfo] = useState(heard);
  useEffect(() => { let here = true; void askInfo(client).then((i) => { if (here) setInfo(i); }); return () => { here = false; }; }, [client]);
  return info;
}

const line = { 'aria-hidden': true, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
export const Chevron = () => <svg {...line} width="18" height="18" strokeWidth="1.8"><path d="M15 6l-6 6 6 6" /></svg>;
export const Tick = () => <svg {...line} width="16" height="16" strokeWidth="2.8"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
export const Finger = ({ size, thick }: { size: number; thick: number }) => <svg {...line} width={size} height={size} strokeWidth={thick}><path d="M5 8.5A8 8 0 0 1 19 8.5 M3.8 13.5c.2-.8.2-1.5.2-2 M20 11.5c.1 2.5 0 4.5-.6 6.5 M7 19c.7-2 1-4.2 1-7a4 4 0 0 1 8 0c0 3.5-.3 6-1.2 8.5 M12 12c0 3.8-.5 6.5-1.8 9" /></svg>;
/** STUB. An empty place for Google's mark. Google's branding rules say how its button must look, mark included: apply them before launch. */
export const GoogleMark = () => <span className="g-mark" aria-hidden="true" />;

/** The wide button. `words` sets it in the reading font, for a sentence instead of a command. */
export function Wide({ pri, words, className, ...rest }: { pri?: boolean; words?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={['wide', pri && 'pri', words && 'words', className].filter(Boolean).join(' ')} {...rest} />;
}
/** A page with the way back at its top. */
export function DoorPage({ back, tall, children }: { back: () => void; tall?: boolean; children: ReactNode }) {
  return <><header className="door-top"><button onClick={back} aria-label="Capital Companies, back"><Chevron />CAPITAL COMPANIES</button></header><main className={'door' + (tall ? ' tall' : '')}>{children}</main></>;
}
/** The title of a page. It takes the focus, so that a screen reader starts here when the page changes; `quiet` when something else takes it. */
export function Title({ quiet, children, under }: { quiet?: boolean; children: ReactNode; under: ReactNode }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (!quiet) h.current?.focus(); }, []);
  return <div><h1 ref={h} tabIndex={-1}>{children}</h1><p>{under}</p></div>;
}
