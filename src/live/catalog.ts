/**
 * What things are called and the rules that are the same for everybody, as the server's catalog has them. The app hands it over before it draws
 * (`setCatalog`). Until then, and for anything the catalog does not know, a thing is called by its id and no rule is stated.
 */
import type { Catalog } from './types.ts';

export type CatalogProduct = Catalog['products'][number];
export type Rules = Catalog['rules'];
interface Named { id: string; name: string }

let now: Catalog | null = null, products = new Map<string, CatalogProduct>(), users = new Map<string, string[]>();
export function setCatalog(c: Catalog | null): void {
  if (c === now) return;
  now = c; products = new Map(c?.products.map((p) => [p.id, p])); users = new Map();
  for (const p of c?.products ?? []) for (const i of p.inputs) users.set(i.product, [...(users.get(i.product) ?? []), p.id]);
}
const nameIn = (list: readonly Named[] | undefined, id: string): string => list?.find((x) => x.id === id)?.name ?? id;

export const productOf = (id: string): CatalogProduct | undefined => products.get(id);
/** Every product id, in the order of the catalog. */
export const productIds = (): string[] => [...products.keys()];
export const productName = (id: string): string => products.get(id)?.name ?? id;
export const buildingName = (id: string): string => products.get(id)?.building.name ?? id;
/** What one of a product is counted in. */
export const unitOf = (id: string): string => products.get(id)?.unitLabel ?? 'unit';
/** False for what is used the moment it is made, so that none is ever in stock. */
export const storable = (id: string): boolean => products.get(id)?.storable ?? true;
/** A store sells what others make. */
export const isStore = (id: string): boolean => products.get(id)?.building.store ?? false;
/** A lab researches another product and makes nothing to sell. */
export const isLab = (id: string): boolean => products.get(id)?.building.lab ?? false;
/** The name of what buys an input: a product, or for a lab the building, as its research is no good. */
export const userName = (id: string): string => (isLab(id) ? buildingName(id) : productName(id));
/** Every product a lab can work on. */
export const researchable = (): string[] => [...products.values()].filter((p) => p.researchable).map((p) => p.id);
/** An input the building can do without, which it buys only when told to. */
export const optional = (building: string, input: string): boolean => products.get(building)?.inputs.find((i) => i.product === input)?.optional ?? false;
/** The products that take this one as an input. */
export const usedIn = (id: string): readonly string[] => users.get(id) ?? [];

export const industryOf = (product: string): string => products.get(product)?.industry ?? '';
export const industryName = (id: string): string => nameIn(now?.industries, id);
export const climateName = (id: string): string => nameIn(now?.climates, id);
export const districtName = (id: string): string => nameIn(now?.districts, id);
/** What an upgrade adds to the price of each expansion of a building that makes this, as a part of 1. */
export const addedShare = (id: string, recipe: string): number | null => { const u = upgradeOf(id); return u ? (u.addedFor as Record<string, number> | undefined)?.[recipe] ?? u.addedToExpansion : null; };
export const upgradeOf = (id: string): Catalog['features'][number] | undefined => now?.features.find((f) => f.id === id);
export const upgradeName = (id: string): string => nameIn(now?.features, id);
/** From best to worst. A standing order for bonds names its lowest rating by the place in this list. */
export const gradeAt = (place: number): string => now?.grades[place] ?? String(place);
/** Where a rating stands in the list of them, 0 for the best. */
export const gradePlace = (name: string): number => (now?.grades as readonly string[] | undefined)?.indexOf(name) ?? -1;
export const laborTier = (place: number): string => now?.laborTiers[place] ?? String(place);
/** The public rules, or null until the catalog is here. A text that needs one is then left out. */
export const rules = (): Rules | null => now?.rules ?? null;
