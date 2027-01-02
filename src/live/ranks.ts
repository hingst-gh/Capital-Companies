/** What the screen works out of the leaderboards, as `GET /ranks` answers. */
import type { RankBoard, RankBoardId, RankRow, Ranks } from './types.ts';

/** The boards of companies. The server can leave other players' private ones out of them, and everybody is on the other one, `wealth`. */
const COMPANY: readonly string[] = ['largest', 'profit', 'growth', 'research'] satisfies RankBoardId[];
/** Whether a board has places for private companies of other players, as far as the rows tell. */
export const keepsOut = (b: RankBoard): boolean => COMPANY.includes(b.id) && ![...b.top, ...b.around].some((x) => !x.me && !x.listed);
const list = <T>(x: readonly T[] | null | undefined): T[] => (Array.isArray(x) ? x.filter((y) => y !== null && typeof y === 'object') : []);
/** Every company once. */
const once = (rows: RankRow[]): RankRow[] => rows.filter((x, n) => rows.findIndex((y) => y.companyId === x.companyId) === n);
/** The boards that can be drawn, whatever is missing in the answer. */
export function boardsOf(r: Partial<Ranks> | null): RankBoard[] {
  return list(r?.boards).filter((b) => typeof b.id === 'string').map((b) => {
    const top = once(list(b.top)), around = once(list(b.around));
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
/** How far we are behind the company right before us, by the figures as they were sent. Null where one of the two is not known, or nothing separates them, or less than the other figure was rounded by. */
export function behind({ top, around, mine }: RankBoard): { by: number; rank: number; rough: boolean } | null {
  const rows = top.some((x) => x.me) ? top : around, n = rows.findIndex((x) => x.me), ours = rows[n] ?? mine, above = n > 0 ? rows[n - 1] : n === 0 && rows === around ? top.find((x) => x.rank === around[0].rank - 1) : undefined;
  const by = above && typeof above.value === 'number' && typeof ours?.value === 'number' ? above.value - ours.value : 0;
  const step = above?.rough && above.value ? 10 ** (Math.floor(Math.log10(Math.abs(above.value))) - 1) : 0; // one in the second digit
  return above && by > 0 && by >= step && above.rank < ours!.rank ? { by, rank: above.rank, rough: !!above.rough } : null;
}
