/**
 * Machines that are ordered along with a new building. They are an order of their own that names the building, and the building has an id only once the
 * server has shown it. So the wish waits here until then, in the tab's own storage, so that loading the page again does not lose it. No React here.
 */
import { SETTINGS, waitingFor } from './setting.ts';
import type { Order, PlayerView } from './types.ts';

/** `order` is the one that builds, `had` the buildings there were when it was sent. */
export interface EquipJob { order: number; recipe: string; city: number; want: number; had: readonly number[] }
/**
 * Which of the wishes can be ordered now, for which building, and which have to be kept. A wish is kept until the server shows an order for the machines, so
 * that one which did not get through is sent again after the page is loaded anew; `sent` has those that went out already on this page. Two alike are for
 * two buildings. A wish goes with the order that builds: cancelled or rejected, nothing is left to equip.
 */
export function equipNow(jobs: readonly EquipJob[], v: PlayerView, orders: readonly Order[], sent: ReadonlySet<number> = new Set()): { ready: { order: number; id: number; want: number }[]; left: EquipJob[] } {
  const ready: { order: number; id: number; want: number }[] = [], left: EquipJob[] = [], taken = new Set<number>();
  for (const job of jobs) {
    const status = orders.find((o) => o.id === job.order)?.status;
    if (status !== 'queued' && status !== 'applied') continue;
    const f = v.me.facilities.find((x) => x.recipe === job.recipe && x.city === job.city && !job.had.includes(x.id) && !taken.has(x.id));
    if (f) taken.add(f.id);
    if (f && ((f.machineWant ?? 0) >= job.want || waitingFor(orders, SETTINGS.machines(f.id)).length)) continue;
    left.push(job);
    if (f && !sent.has(job.order)) ready.push({ order: job.order, id: f.id, want: job.want });
  }
  return { ready, left };
}

const KEY = 'capital-companies-live-equip-v1';
type Shelf = Pick<Storage, 'getItem' | 'setItem'>;
const TAB = (): Shelf | null => { try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; } };
/** By company and then by the order that builds. Also held here, for a browser that gives no storage. */
let all: Record<string, Record<string, EquipJob>> | null = null;
const read = (at: Shelf | null): NonNullable<typeof all> => { try { all = JSON.parse(at?.getItem(KEY) ?? 'null') ?? all; } catch { /* storage may be unavailable */ } return all ?? {}; };
export const loadJobs = (company: string, at = TAB()): EquipJob[] => Object.values(read(at)[company] ?? {}).sort((a, b) => a.order - b.order);
export function saveJobs(company: string, jobs: readonly EquipJob[], at = TAB()): void {
  all = { ...read(at), [company]: Object.fromEntries(jobs.map((j) => [j.order, j])) };
  try { at?.setItem(KEY, JSON.stringify(all)); } catch { /* the same */ }
}
