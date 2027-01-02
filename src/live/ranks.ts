/**
 * The leaderboards, as `GET /ranks` answers, and what the screen works out of them. The server ranks players' companies only and sends no figures
 * of another player's private company.
 */
// The types move to `src/shared/api.ts` when the server serves the route.
export type RankBoardId = 'wealth' | 'largest' | 'profit' | 'growth' | 'research';
/** `value`: cents, a fraction or a count, by the board's unit; null where it is private or cannot be worked out yet. `rough`: it is rounded. */
export interface RankRow { rank: number; companyId: string; name: string; listed: boolean; value: number | null; rough: boolean; weeks: number; monthsCovered: number | null; me: boolean }
export interface RankBoard { /** One of `RankBoardId`, or one this app does not know yet. */ id: RankBoardId | (string & {}); unit: 'money' | 'percent' | 'count'; /** How many are ranked. */ total: number; /** The first of them. */ top: RankRow[]; mine: RankRow | null; /** The rows next to ours, ours included. */ around: RankRow[] }
/** `month` and `year` name the last closed month, `month` from 1. */
export interface Ranks { asOf: { week: number; month: number; year: number }; boards: RankBoard[] }

const list = <T>(x: readonly T[] | null | undefined): T[] => (Array.isArray(x) ? x.filter((y) => y !== null && typeof y === 'object') : []);
/** The boards that can be drawn, whatever is missing in the answer. */
export function boardsOf(r: Partial<Ranks> | null): RankBoard[] {
  return list(r?.boards).filter((b) => typeof b.id === 'string').map((b) => {
    const top = list(b.top), around = list(b.around);
    return { ...b, top, around, mine: b.mine ?? [...top, ...around].find((x) => x.me) ?? null, total: Number.isFinite(b.total) ? b.total : top.length };
  });
}
/** A company's row on a board, if it is among those sent. */
export const rowOf = (b: RankBoard, companyId: string): RankRow | null => [...b.top, ...b.around].find((x) => x.companyId === companyId) ?? (b.mine?.companyId === companyId ? b.mine : null);

const /** Rows before the list is opened, with our place among them or not. */ FIRST = 10, FEW = 5, /** Neighbours on either side. */ NEAR = 2;
/** What stands on the board: the first rows, how many more were sent, and our neighbours where we are not among the first. */
export function layOut({ top, around, mine }: RankBoard, all: boolean): { first: RankRow[]; more: number; near: RankRow[] } {
  const ours = (rows: RankRow[]): number => rows.findIndex((x) => x.me), at = ours(top), first = all ? top : top.slice(0, !mine || (at >= 0 && at < FIRST) || top.length <= FIRST ? FIRST : FEW);
  const from = at >= 0 ? top : around.length ? around : mine ? [mine] : [], n = ours(from), near = ours(first) >= 0 || n < 0 ? [] : from.slice(Math.max(0, n - NEAR), n + NEAR + 1).filter((x) => !first.some((y) => y.companyId === x.companyId));
  return { first, near, more: top.filter((x) => ![...first, ...near].some((y) => y.companyId === x.companyId)).length };
}
/** How far we are behind the company right before us, by the figures as they were sent. Null where one of the two is not known, or nothing separates them. */
export function behind({ top, around, mine }: RankBoard): { by: number; rank: number; rough: boolean } | null {
  const rows = top.some((x) => x.me) ? top : around, n = rows.findIndex((x) => x.me), ours = rows[n] ?? mine, above = n > 0 ? rows[n - 1] : n === 0 && rows === around ? top.find((x) => x.rank === around[0].rank - 1) : undefined;
  const by = above && typeof above.value === 'number' && typeof ours?.value === 'number' ? above.value - ours.value : 0;
  return above && by > 0 && above.rank < ours!.rank ? { by, rank: above.rank, rough: !!above.rough } : null;
}
