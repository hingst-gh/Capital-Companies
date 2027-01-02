/** What the OPS screens look up in the player's view, and the periods their figures are over. */
import { MONTH_WEEKS, MONTHS, QUARTER_WEEKS, YEAR_WEEKS, pct } from '../format.ts';
import { buildingName as buildingOf, productName, productOf as productIn, rules, storable } from '../catalog.ts';
import { belowLine } from '../../stores/parts.tsx';
import type { Beside, Line, Supply } from '../../stores/parts.tsx';
import { retoolText } from '../../switching/parts.tsx';
import { SETTINGS, chosen, waitingValue } from '../setting.ts';
import type { PlayerView } from '../types.ts';

export type Site = PlayerView['me']['facilities'][number];
export type Goods = PlayerView['me']['products'][string];
export type Period = keyof Site['results'];
export type Offer = PlayerView['me']['buying'][number]['inputs'][number]['offers'][number];

export { buildingName as buildingOf, isLab, isStore, userName, optional, productName as productOf, storable } from '../catalog.ts';
/** The buttons that narrow a list to one industry. None reads like a tab of the game. */
export const INDUSTRIES: [string, string][] = [
  ['ENERGY_UTILITIES', 'ENERGY'], ['FOOD_BEV_HOSPITALITY', 'FOOD'], ['MANUFACTURING_LOGISTICS', 'MFG'], ['TECH_SOFTWARE', 'TECH'], ['REAL_ESTATE_CONSTRUCTION', 'REAL EST'], ['MEDIA_CREATIVE_RETAIL', 'RETAIL'], ['FINANCIAL_SERVICES', 'FINANCE'],
];
export const cityOf = (v: PlayerView, id: number): string => v.cities.find((c) => c.id === id)?.name ?? '';
export const goodsOf = (v: PlayerView, id: string): Goods | undefined => v.me.products[id];
/** What the market as a whole says of a product. */
export const marketOf = (v: PlayerView, id: string) => (v.market.products as Partial<Record<string, PlayerView['market']['products'][keyof PlayerView['market']['products']]>>)[id];
/** Whether a product has a quality. A catalog from before it said so lacks the field, and then only power has none. */
export const graded = (id: string): boolean => productIn(id)?.graded ?? id !== 'E3';
/** How many machines a building is set to hold, with the change that waits. */
export const machinesWanted = (v: PlayerView, f: Site): number | undefined => (waitingValue(v, 'setMachineWant', { id: f.id }, 'want') as number | null | undefined) ?? f.machineWant;
/** The standing order for bonds of others, with the change that waits. A new one has spent nothing yet. */
export function standingOrder(v: PlayerView): PlayerView['me']['funding']['bondOrder'] {
  const to = waitingValue(v, 'setBondOrder', {}, 'order'), now = v.me.funding.bondOrder;
  return to === undefined ? now : to === null ? null : { ...(to as unknown as NonNullable<typeof now>), spent: 0 };
}
/** "Steel Mill L2", and for a block from a takeover how many there are. */
export const siteName = (f: Site): string => `${buildingOf(f.recipe)} L${f.level}${f.count > 1 ? ` × ${f.count.toLocaleString('en-US')}` : ''}`;
/** What the building is there for: its product, or what a lab researches. */
export const workOf = (f: Site): string => (!f.lab ? productName(f.recipe) : f.lab.product === null ? 'Research' : `Research · ${productName(f.lab.product)}`);
/** A lab's results are only costs, so they are no loss to warn of. */
export const loses = (f: Site, contribution: number): boolean => contribution < 0 && !f.lab;
export const running = (f: Site): boolean => f.buildTicksLeft === 0 && !f.paused && !f.retool;

const WEEKS: Record<Period, number> = { month: MONTH_WEEKS, quarter: QUARTER_WEEKS, year: YEAR_WEEKS };
/** What the results of a building are over: the last closed period, or everything so far before one has closed. */
export function periodLabel(v: PlayerView, period: Period): string {
  const end = Math.floor(v.tick / MONTH_WEEKS) * MONTH_WEEKS;
  if (end < WEEKS[period]) return 'to date';
  const month = end / MONTH_WEEKS - 1, year = `Y${Math.floor(month / 12) + 1}`;
  return period === 'month' ? `${MONTHS[month % 12]} ${year}` : period === 'quarter' ? `Q${Math.floor((month % 12) / 3) + 1} ${year}` : year;
}
/** Some of its machines are so worn that they will soon break. */
export const failing = (f: Site): boolean => { const worn = rules()?.buildings.machineWarnQuality; return worn !== undefined && !!f.machines?.groups.some((m) => m.n > 0 && m.q < worn); };
/** The state of a building's machines, or of a farm's soil. */
export function condition(f: Site): string {
  if (f.machines) return (f.machines.count ?? 0) > 0 ? `Q${Math.round(f.machines.quality ?? 0)}` : 'none';
  return f.ground?.soil == null ? '—' : `soil ${pct(f.ground.soil, 0)}`;
}
export function siteTag(f: Site): { text: string; tone: string } | null {
  if (f.buildTicksLeft > 0) return { text: `building ${f.buildTicksLeft}w`, tone: 'amber' };
  if (f.retool) return { text: retoolText(productName(f.retool.to), f.retool.left), tone: 'amber' };
  if (f.paused) return { text: 'paused', tone: 'muted' };
  if (f.lastNote.startsWith('Short')) return { text: 'input short', tone: 'bad' };
  if (f.lastNote.startsWith('Limited')) return { text: 'weak demand', tone: 'amber' };
  if (f.lab && f.lab.product === null) return { text: 'nothing to research', tone: 'amber' };
  if (failing(f)) return { text: 'machine failing', tone: 'bad' };
  if (f.lab) return null; // it earns nothing by itself
  return f.results.month.contribution < 0 ? { text: 'losing money', tone: 'bad' } : null;
}
/** The clearance lines of our stores, with what each has to sell off now. */
export const linesOf = (v: PlayerView): Line[] => v.me.facilities.flatMap((f) => { const x = f.prestige?.clearance; return x?.below ? [{ store: f.recipe, below: x.below, goods: x.goods.filter((g) => g.quality !== null).map((g) => g.product) }] : []; });
/** What is said of a good that a store of ours sells off. `store`: in stores of that kind. */
export const onClearance = (v: PlayerView, good: string, store?: string): string | null => belowLine(linesOf(v).filter((l) => !store || l.store === store), good);
/** The household goods on the shelves of a store: what it buys to sell on, apart from what it runs on. */
export const shelfOf = (store: string): readonly string[] => productIn(store)?.building.sells ?? [];
/** Where the goods of a store can come from today: the offers it buys from, which the buying list has with their quality, and what we make ourselves. Empty where the view does not say. */
export function shelfSupply(v: PlayerView, store: string): Supply[] {
  const inputs = v.me.buying.find((b) => b.building === store)?.inputs ?? [], top = (all: (number | null)[]): number | null => all.reduce<number | null>((a, q) => (q !== null && (a === null || q > a) ? q : a), null);
  return shelfOf(store).flatMap((product) => {
    const i = inputs.find((x) => x.product === product);
    if (!i) return [];
    const most = i.maxPrice ?? null, within = i.offers.filter((o) => most === null || (o.unit ?? 0) + (o.freight ?? 0) <= most);
    return [{ product, best: top(within.map((o) => o.quality)), dear: top(i.offers.map((o) => o.quality)), made: top(v.me.facilities.filter((f) => f.recipe === product && f.buildTicksLeft === 0 && !f.paused && !f.retool).map((f) => f.lastQuality ?? null)) }];
  });
}
/** Our other stores of this kind and their lines, with the changes that wait. The level tells two in one city apart. A building at work has no `prestige`, so its line stands by itself. */
export const storesBeside = (v: PlayerView, f: Site): Beside[] => v.me.facilities.filter((x) => x.id !== f.id && x.recipe === f.recipe).map((x, _, all) => {
  const line = chosen(v, SETTINGS.clearance(x.id));
  return { at: `${buildingOf(x.recipe)}${[f, ...all].some((y) => y.id !== x.id && y.city === x.city) ? ` L${x.level}` : ''}, ${cityOf(v, x.city)}`, line: (line === undefined ? x.clearBelow : line) ?? null };
});
export const sellerOf = (o: Offer): string => o.seller?.name ?? (o.kind === 'exchange' ? 'OpsX' : o.kind === 'import' ? 'Import desk' : 'A company');
