/** What the OPS screens look up in the player's view, and the periods their figures are over. */
import { MONTH_WEEKS, MONTHS, QUARTER_WEEKS, YEAR_WEEKS, pct } from '../format.ts';
import { CATALOG, SERVICES, STORES } from '../names.ts';
import type { PlayerView } from '../types.ts';

export type Site = PlayerView['me']['facilities'][number];
export type Goods = PlayerView['me']['products'][string];
export type Period = keyof Site['results'];
export type Offer = PlayerView['me']['buying'][number]['inputs'][number]['offers'][number];

export const productOf = (id: string): string => CATALOG[id]?.[0] ?? id;
export const buildingOf = (id: string): string => CATALOG[id]?.[1] ?? id;
export const cityOf = (v: PlayerView, id: number): string => v.cities.find((c) => c.id === id)?.name ?? '';
export const goodsOf = (v: PlayerView, id: string): Goods | undefined => v.me.products[id];
/** What the market as a whole says of a product. */
export const marketOf = (v: PlayerView, id: string) => (v.market.products as Partial<Record<string, PlayerView['market']['products'][keyof PlayerView['market']['products']]>>)[id];
export const storable = (id: string): boolean => !SERVICES.includes(id);
export const isStore = (id: string): boolean => STORES.includes(id);
/** Power is the one thing without a quality. */
export const graded = (id: string): boolean => id !== 'E3';
/** An input the building can do without, which it buys only when told to: farm chemicals, and water for a power plant. */
export const optional = (building: string, input: string): boolean => input === 'M9' || (building === 'E3' && input === 'E4');
/** "Steel Mill L2", and for a block from a takeover how many there are. */
export const siteName = (f: Site): string => `${buildingOf(f.recipe)} L${f.level}${f.count > 1 ? ` × ${f.count.toLocaleString('en-US')}` : ''}`;
export const running = (f: Site): boolean => f.buildTicksLeft === 0 && !f.paused;

const WEEKS: Record<Period, number> = { month: MONTH_WEEKS, quarter: QUARTER_WEEKS, year: YEAR_WEEKS };
/** What the results of a building are over: the last closed period, or everything so far before one has closed. */
export function periodLabel(v: PlayerView, period: Period): string {
  const end = Math.floor(v.tick / MONTH_WEEKS) * MONTH_WEEKS;
  if (end < WEEKS[period]) return 'to date';
  const month = end / MONTH_WEEKS - 1, year = `Y${Math.floor(month / 12) + 1}`;
  return period === 'month' ? `${MONTHS[month % 12]} ${year}` : period === 'quarter' ? `Q${Math.floor((month % 12) / 3) + 1} ${year}` : year;
}
/** The server says which machines are near their end in a notice, and nowhere else. */
export const failing = (v: PlayerView, f: Site): boolean => v.me.notices.some((n) => n.facilityId === f.id && /machines? near the end of/.test(n.text));
/** The state of a building's machines, or of a farm's soil. */
export function condition(f: Site): string {
  if (f.machines) return (f.machines.count ?? 0) > 0 ? `Q${Math.round(f.machines.quality ?? 0)}` : 'none';
  return f.ground?.soil == null ? '—' : `soil ${pct(f.ground.soil, 0)}`;
}
export function siteTag(v: PlayerView, f: Site): { text: string; tone: string } | null {
  if (f.buildTicksLeft > 0) return { text: `building ${f.buildTicksLeft}w`, tone: 'amber' };
  if (f.paused) return { text: 'paused', tone: 'muted' };
  if (f.lastNote.startsWith('Short')) return { text: 'input short', tone: 'bad' };
  if (f.lastNote.startsWith('Limited')) return { text: 'weak demand', tone: 'amber' };
  if (failing(v, f)) return { text: 'machine failing', tone: 'bad' };
  return f.results.month.contribution < 0 ? { text: 'losing money', tone: 'bad' } : null;
}
/** The household goods on the shelves of a store: what it buys to sell on, apart from what it runs on. */
export const shelfOf = (v: PlayerView, store: string): string[] => (v.me.buying.find((b) => b.building === store)?.inputs ?? []).map((i) => i.product as string).filter((id) => storable(id) && marketOf(v, id)?.shelfPrice != null);
export const sellerOf = (o: Offer): string => o.seller?.name ?? (o.kind === 'exchange' ? 'Exchange' : o.kind === 'import' ? 'Import desk' : 'A company');
