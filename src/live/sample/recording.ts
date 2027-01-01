/** How the answers of a server are kept for the preview with sample data. `scripts/record-sample.ts` writes them, and the client here reads them. */
type Plain = Record<string, unknown>;
/** A question of a window, whatever the order of its parts. */
export const keyOf = (body: unknown): string => JSON.stringify(body, (_, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/** An answer, or the key of one before it that it mostly repeats, with what is different. Borrowing for a building changes a few of its figures only. */
export type Kept = { is: unknown } | { like: string; but: Plain };
export function keep(answer: unknown, like: string | null, before: unknown): Kept {
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b), object = (x: unknown): x is Plain => typeof x === 'object' && x !== null && !Array.isArray(x);
  if (like === null || !object(answer) || !object(before) || !same(Object.keys(answer), Object.keys(before))) return { is: answer };
  return { like, but: Object.fromEntries(Object.entries(answer).filter(([k, x]) => !same(x, before[k]))) };
}
export function kept(all: Readonly<Record<string, Kept>>, key: string): unknown {
  const x = Object.hasOwn(all, key) ? all[key] : undefined;
  return x === undefined ? undefined : 'is' in x ? x.is : { ...(kept(all, x.like) as Plain), ...x.but };
}

const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
/** The same with every time moved by `ms`. */
export function shifted<T>(x: T, ms: number): T {
  if (typeof x === 'string') return (TIME.test(x) ? new Date(Date.parse(x) + ms).toISOString() : x) as T;
  if (Array.isArray(x)) return x.map((y) => shifted(y as unknown, ms)) as T;
  return x && typeof x === 'object' ? (Object.fromEntries(Object.entries(x).map(([k, y]) => [k, shifted(y as unknown, ms)])) as T) : x;
}
