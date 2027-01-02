/**
 * The leaderboards. `fullRanks` works all of them out from a published world, once for everybody. What it gives holds the figures of private
 * companies too and stays on the server. `ranksFor` cuts out of it what one player may see, by the switches in `rules.ts`.
 *
 * Only companies that players run are ranked. Those of the computer, those no account plays, and those frozen while their player is away are on no board and in no count.
 */
import * as E from '../../engine/index.ts';
import type { GameState, World } from '../../engine/index.ts';
import type { RankBoard, RankBoardId, RankRow, Ranks } from '../../shared/api.ts';
import { isUnplayed } from './played.ts';
import type { Played } from './played.ts';
import { RANKS } from './rules.ts';
import { booksEnd } from './shares.ts';
import { closedMonths, TICKS } from './statements.ts';

/** The most rows of a board that are sent from its top, and how many on either side of a player who is further down. */
const TOP = 100, NEAR = 2;
const YEAR = TICKS.year / TICKS.month, QUARTER = TICKS.quarter / TICKS.month;
/** The boards, in the order they are sent in. The help finds them by their place in it. */
const UNITS: Record<RankBoardId, RankBoard['unit']> = { wealth: 'money', largest: 'money', profit: 'percent', growth: 'percent', research: 'count' };
const BOARDS = Object.keys(UNITS) as RankBoardId[];

interface Entry { companyId: string; name: string; listed: boolean; weeks: number; value: number; monthsCovered: number | null }
/** Every board with every company on it, in order. Not to be sent. */
export interface FullRanks { asOf: Ranks['asOf']; closed: Ranks['closed']; boards: { id: RankBoardId; rows: Entry[] }[] }

const sum = (xs: readonly number[]): number => xs.reduce((a, x) => a + x, 0);
/** A company's figure on each board it is on. The books are read from the same month closes as its statements, and never from the running month. */
function figuresOf(c: GameState): Partial<Record<RankBoardId, number>> & { months: number } {
  const months = closedMonths(c, booksEnd(c), YEAR), sales = months.map((m) => m.revenue ?? 0), out: ReturnType<typeof figuresOf> = { months: months.length };
  // As on the founder's wealth screen, without the row of their own company.
  out.wealth = c.personal.cash + E.portfolioWorth(c);
  if (months.length) {
    out.largest = sum(sales);
    const equity = sum(months.map((m) => m.equity ?? 0)) / months.length;
    if (equity > 0) out.profit = sum(months.map((m) => m.netIncome ?? 0)) / equity; // on no or negative equity a return means nothing
  }
  if (months.length >= 2 * QUARTER) {
    const before = sum(sales.slice(-2 * QUARTER, -QUARTER));
    if (before > 0) out.growth = sum(sales.slice(-QUARTER)) / before - 1;
  }
  // The highest level among the companies that count is always 1 (`settleResearch`), so whoever is at 1 leads, alone or with others.
  const leads = Object.values(c.research ?? {}).filter((level) => level >= 1).length;
  if (leads) out.research = leads;
  return out;
}
/** `played`: the companies accounts play. The server always gives it. */
export function fullRanks(world: World, played?: Played): FullRanks {
  const { week, month, year } = E.dateOf(world.tick), asOf = { week, month, year }, end = booksEnd(world), last = E.dateOf(end), closed = end > 0 ? { month: last.month, year: last.year } : null;
  if (world.tick === 0) return { asOf, closed, boards: [] }; // no week has finished
  // The engine's reading functions may fill in settings that are missing. They do it on a copy.
  // A world is made with its first company and keeps at least one (`newGame`), so there is always a host; an empty one has nobody to rank.
  const first = E.companiesOf(world)[0];
  if (!first) return { asOf, closed, boards: [] };
  return E.tryOn(first, (host) => {
    const all = E.humansOf(E.worldOf(host)).filter((c) => !c.frozen && !isUnplayed(c, played)).map((c) => ({ figures: figuresOf(c), who: { companyId: E.keyOf(c), name: E.nameOf(c), listed: E.isPublic(c), weeks: E.weeksOnBooks(c) + E.restWeeks(c) } }));
    const boards = BOARDS.map((id) => ({
      id, rows: all.flatMap(({ who, figures }): Entry[] => {
        const value = figures[id], part = (id === 'largest' || id === 'profit') && figures.months < YEAR;
        return value === undefined || !Number.isFinite(value) ? [] : [{ ...who, value: value + 0, monthsCovered: part ? figures.months : null }];
      }).sort((a, b) => b.value - a.value || (a.companyId < b.companyId ? -1 : 1)),
    }));
    return { asOf, closed, boards };
  });
}

const twoDigits = (x: number): number => Math.round(Number(x.toPrecision(2)));
/**
 * The boards as one player sees them; `companyId` is null for somebody without a company.
 *
 * Companies hidden from the asker are taken out first, and only then are the rest numbered and counted. A rank is therefore a place among those the asker may see,
 * and neither a gap in the ranks nor the total tells that there are others, how many or where. The owner of a private company is placed the same way, among
 * the listed ones and themselves. So two players can have different ranks for one company, which tells them no more than that the asker stands before it.
 */
export function ranksFor(full: FullRanks, companyId: string | null): Ranks {
  return { asOf: { ...full.asOf }, closed: full.closed && { ...full.closed }, boards: full.boards.map(({ id, rows: all }) => {
    const shown = all.filter((x) => x.companyId === companyId || x.listed || id === 'wealth' || RANKS[id] !== 'hidden'), rows: RankRow[] = [];
    shown.forEach((x, n) => {
      const me = x.companyId === companyId, rank = n > 0 && shown[n - 1].value === x.value ? rows[n - 1].rank : n + 1;
      const rough = !me && id === 'wealth' && RANKS.wealth === 'rounded', exact = me || (id !== 'wealth' && x.listed), value = exact ? x.value : rough ? twoDigits(x.value) : null;
      rows.push({ rank, companyId: x.companyId, name: x.name, listed: x.listed, value, rough, weeks: x.weeks, monthsCovered: value === null ? null : x.monthsCovered, me });
    });
    const at = rows.findIndex((r) => r.me);
    return { id, unit: UNITS[id], total: rows.length, top: rows.slice(0, TOP), mine: rows[at] ?? null, around: at >= TOP ? rows.slice(at - NEAR, at + NEAR + 1) : [] };
  }) };
}
