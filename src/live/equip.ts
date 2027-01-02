/**
 * What is ordered along with a new building: its machines, and the product a lab researches. Those are orders of their own that name the building, and the building has an id only once the
 * server has shown it. So the wish waits here until then, in the tab's own storage, so that loading the page again does not lose it. No React here.
 */
import { SETTINGS, waitingFor } from './setting.ts';
import type { Order, PlayerView } from './types.ts';

/** `order` is the one that builds, `had` the buildings there were when it was sent. `want` is 0 when no machines go with it. */
export interface EquipJob { order: number; recipe: string; city: number; want: number; /** For a lab: the product to research. */ research?: string; had: readonly number[] }
/** What can be ordered now. Only what is there has to be. */
export interface Equip { order: number; id: number; want?: number; research?: string }
/**
 * Which of the wishes can be ordered now, for which building, and which have to be kept. A wish is kept until the server shows an order for each part of it, so
 * that one which did not get through is sent again after the page is loaded anew; `sent` has those that went out already on this page. Two alike are for
 * two buildings. A wish goes with the order that builds: cancelled or rejected, nothing is left to equip.
 */
export function equipNow(jobs: readonly EquipJob[], v: PlayerView, orders: readonly Order[], sent: ReadonlySet<number> = new Set()): { ready: Equip[]; left: EquipJob[] } {
  const ready: Equip[] = [], left: EquipJob[] = [], taken = new Set<number>();
  for (const job of jobs) {
    const status = orders.find((o) => o.id === job.order)?.status;
    if (status !== 'queued' && status !== 'applied') continue;
    const f = v.me.facilities.find((x) => x.recipe === job.recipe && x.city === job.city && !job.had.includes(x.id) && !taken.has(x.id));
    if (f) taken.add(f.id);
    const machines = !f || ((f.machineWant ?? 0) < job.want && !waitingFor(orders, SETTINGS.machines(f.id)).length), research = job.research !== undefined && (!f || (!f.lab?.product && !waitingFor(orders, SETTINGS.research(f.id)).length));
    if (!machines && !research) continue;
    left.push(job);
    if (f && !sent.has(job.order)) ready.push({ order: job.order, id: f.id, ...(machines ? { want: job.want } : {}), ...(research ? { research: job.research } : {}) });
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
