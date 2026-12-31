/** Small helpers shared by the goal checks, the detectors and the report. */
import { RECIPES } from '../data/recipes.ts';
import type { FounderRow, OpsEvent, OpsEventOf, TickRecord } from './record.ts';

/** Middle value; NaN for nothing. */
export function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const a = [...xs].sort((x, y) => x - y), m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
/** The last item that passes, for a library target without `findLast`. */
export function lastOf<T>(xs: T[], test: (x: T) => boolean): T | undefined {
  for (let i = xs.length - 1; i >= 0; i--) if (test(xs[i])) return xs[i];
  return undefined;
}
export function percentile(xs: number[], p: number): number {
  if (!xs.length) return NaN;
  const a = [...xs].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.ceil(p * a.length) - 1))];
}
export const skillSum = (f: FounderRow): number => f.skills.workforce + f.skills.footprint + f.skills.vertical;
export function eventsOf<T extends OpsEvent['kind']>(records: TickRecord[], kind: T): OpsEventOf<T>[] {
  const out: OpsEventOf<T>[] = [];
  for (const r of records) for (const e of r.events) if (e.kind === kind) out.push(e as OpsEventOf<T>);
  return out;
}
/** Every founder's rows through the records, oldest first. */
export function founderSeries(records: TickRecord[]): Map<string, { tick: number; row: FounderRow }[]> {
  const out = new Map<string, { tick: number; row: FounderRow }[]>();
  for (const r of records) for (const row of r.founders) {
    const a = out.get(row.id);
    if (a) a.push({ tick: r.tick, row }); else out.set(row.id, [{ tick: r.tick, row }]);
  }
  return out;
}
/** Whether each company seen is run by a person, by its latest row. */
export function humanness(records: TickRecord[]): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const r of records) for (const c of r.companies) out.set(c.key, c.human);
  return out;
}

export const pct = (x: number, digits = 1): string => `${(x * 100).toFixed(digits)}%`;
export const usd = (cents: number): string => `${cents < 0 ? '-' : ''}$${Math.round(Math.abs(cents) / 100).toLocaleString('en-US')}`;
export const productName = (id: string): string => (Object.hasOwn(RECIPES, id) ? RECIPES[id as keyof typeof RECIPES].name : id);
/**
 * Names in a report can be chosen by players, and the report is read by an assistant: they are cut short and lose
 * anything that could pass for formatting or a new line.
 */
export const plain = (name: string): string => {
  const t = name.replace(/[^\p{L}\p{N} &.,'():_-]+/gu, ' ').trim();
  return t.length > 40 ? `${t.slice(0, 39)}…` : t || '(no name)';
};
