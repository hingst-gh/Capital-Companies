/** Our earlier closed periods, which only a wide page shows: asked for when a statement is opened there, and kept until the next week is published. */
import { useEffect, useState } from 'react';
import type { Client } from './client.ts';
import type { PastStatements, PlayerView, Statement } from './types.ts';

type Report = PastStatements['report'];
interface Books { /** Whose they are, and of which week. */ of: string; got: Partial<Record<Report, Statement[]>>; asked: Partial<Record<Report, Promise<void>>> }
const kept = new WeakMap<Client, Books>(), NONE: Statement[] = [];
const nameOf = (v: PlayerView): string => `${v.me.company.id}:${v.tick}`;

/** What is known of the periods before the current one, newest first. Nothing until they have come. */
export function pastKnown(client: Client, v: PlayerView, report: Report): Statement[] {
  const books = kept.get(client), now = v.me.money.statements[report].current;
  // The server may have closed another month since this view was made.
  return books?.of === nameOf(v) && now ? (books.got[report] ?? NONE).filter((st) => st.toTick < now.toTick) : NONE;
}
/** Asks for them once a week. A failure is not said: the page has what it had, and asks again when it is next opened. */
export function askPast(client: Client, v: PlayerView, report: Report): Promise<void> {
  const of = nameOf(v), had = kept.get(client), books: Books = had?.of === of ? had : { of, got: {}, asked: {} };
  if (books !== had) kept.set(client, books);
  return (books.asked[report] ??= client.pastStatements(report).then(({ past }) => { books.got[report] = past; }, () => { delete books.asked[report]; }));
}
/** The same for a screen. Without `wanted` nothing is asked. */
export function usePast(client: Client | undefined, v: PlayerView, report: Report, wanted: boolean): Statement[] {
  const [, draw] = useState(0), of = nameOf(v), on = wanted && !!v.me.money.statements[report].current;
  useEffect(() => {
    if (!client || !on) return;
    let gone = false;
    void askPast(client, v, report).then(() => { if (!gone) draw((n) => n + 1); });
    return () => { gone = true; };
  }, [client, of, report, on]);
  return client && on ? pastKnown(client, v, report) : NONE;
}
