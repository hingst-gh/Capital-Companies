/** Players with books written by hand, for the tests of the leaderboards. */
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

/** In the middle of the month after the first year. */
const TICK = 50;
/** A world without computer-run companies, and the companies of the players named, in that order. Nobody has closed a month yet: see `books`. */
export function players(...names: string[]): [GameState, ...GameState[]] {
  const w = E.newGame(7, { rivals: false });
  E.renameCompany(w, names[0]);
  for (const name of names.slice(1)) { const r = E.joinWorld(w, { name }); if (typeof r === 'string') throw new Error(r); }
  for (const c of E.companiesOf(w)) c.tick = TICK;
  E.linkRealm(w);
  const all = names.map((name) => E.humansOf(w).find((c) => E.nameOf(c) === name)!);
  for (const c of all) books(c, []);
  return [w, ...all];
}
/** Writes a company's last closed months, oldest first: what it sold, its net profit, and its equity at the month's end. Its books begin with the first. */
export function books(c: GameState, months: { sales: number; profit: number; equity: number }[]): void {
  const start = { ...c.history[0] }, end = Math.floor(TICK / 4) * 4, l = Object.fromEntries(Object.keys(start.ledger).map((k) => [k, 0])) as unknown as GameState['ledger'];
  const close = (tick: number) => ({ ...start, tick, ledger: { ...l } });
  c.history = [close(end - 4 * months.length)];
  months.forEach((m, n) => {
    l.revenue -= m.sales; l.wages += m.sales - m.profit; l.cash += m.profit;
    const more = m.equity - E.equity(l); l.cash += more; l.paidIn -= more;
    c.history.push(close(end - 4 * (months.length - 1 - n)));
  });
}
