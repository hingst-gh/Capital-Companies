/**
 * Machines that are ordered along with a new building. They are an order of their own that names the building, and the building has an id only once the
 * server has shown it. So the wish waits here until then. No React here.
 */
import type { PlayerView } from './types.ts';

/** `had`: the buildings there were when it was ordered. */
export interface EquipJob { recipe: string; city: number; want: number; had: readonly number[] }
/** Which of the wishes can be ordered now, for which building, and which go on waiting. Two alike are for two buildings. */
export function equipNow(jobs: readonly EquipJob[], v: PlayerView): { ready: { id: number; want: number }[]; waiting: EquipJob[] } {
  const ready: { id: number; want: number }[] = [], waiting: EquipJob[] = [], taken = new Set<number>();
  for (const job of jobs) {
    const f = v.me.facilities.find((x) => x.recipe === job.recipe && x.city === job.city && !job.had.includes(x.id) && !taken.has(x.id));
    if (!f) { waiting.push(job); continue; }
    taken.add(f.id);
    if ((f.machineWant ?? 0) < job.want) ready.push({ id: f.id, want: job.want });
  }
  return { ready, waiting };
}
