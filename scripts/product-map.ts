/**
 * Draws every product of the game as one interactive page: the building type tree, the production chains, and what stands out in them.
 *
 *   node scripts/product-map.ts [outDir]      (npm run map:products)
 *
 * Everything is read from the game's own data and engine, so the page follows the recipes when they change. It only reads. The result
 * holds tuning numbers and this repository is public, so it goes to a folder git ignores (.preview-shots/product-map): never commit it.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCostCents, tunedRecipes, usesMachines } from '../src/data/balance.ts';
import { GOVERNMENT_BASKET } from '../src/data/government.ts';
import { isConsumerProduct } from '../src/data/households.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../src/data/recipes.ts';
import type { IndustryDomain, ProductId } from '../src/data/recipes.ts';
import { isStore, merchOf, storesFor } from '../src/data/retail.ts';
import { CHEMICALS, isCrop, isExtraction, madeByComputers, newWorld, productTree, usesComputers } from '../src/engine/index.ts';
import { GROUPS, SPLITS } from './product-map/proposals.ts';

// --- what kind of input it is ---------------------------------------------------------------------
type Kind = 'ingredient' | 'running' | 'overhead';
type EdgeKind = Kind | 'stocks';
/** Power, water and fuel run the place, unless the product is listed here: then they are what is sold or turned into the product. */
const RUNNING: Partial<Record<ProductId, readonly ProductId[]>> = {
  E3: ['E6', 'T11', 'M28'],
  E4: ['F17'],
  E5: ['E6', 'M28'],
};
/** Office supplies and software run the office of whatever buys them. */
const OVERHEAD: readonly ProductId[] = ['M14', 'T13'];
const kindOf = (input: ProductId, product: ProductId): Kind =>
  OVERHEAD.includes(input) ? 'overhead' : RUNNING[input] && !RUNNING[input].includes(product) ? 'running' : 'ingredient';

const INDUSTRY: Record<IndustryDomain, string> = {
  ENERGY_UTILITIES: 'Energy and utilities',
  FOOD_BEV_HOSPITALITY: 'Food, drink and hospitality',
  MANUFACTURING_LOGISTICS: 'Manufacturing and logistics',
  TECH_SOFTWARE: 'Tech and software',
  REAL_ESTATE_CONSTRUCTION: 'Real estate and construction',
  MEDIA_CREATIVE_RETAIL: 'Media and retail',
  FINANCIAL_SERVICES: 'Financial services',
};
/** What a new world opens with decides who makes what. */
const SEED = 1;

// --- small helpers --------------------------------------------------------------------------------
const round3 = (x: number): number => Number(x.toPrecision(3));
const nameOf = (id: ProductId): string => RECIPES[id].name;
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
function byName(name: string): ProductId {
  const id = ALL_PRODUCT_IDS.find((x) => RECIPES[x].name === name);
  if (!id) throw new Error(`proposals.ts names "${name}", and no product is called that`);
  return id;
}
/** A sentence in pieces: plain text, or a product to click on. */
type Piece = string | { p: ProductId };
type Sentence = Piece[];
const P = (p: ProductId): Piece => ({ p });
const join2 = (xs: Piece[], sep = ', '): Sentence => xs.flatMap((x, i) => (i ? [sep, x] : [x]));
const say = (x: Sentence): string => x.map((y) => (typeof y === 'string' ? y : nameOf(y.p))).join('');

// --- edges ----------------------------------------------------------------------------------------
interface Edge {
  from: ProductId; to: ProductId; kind: EdgeKind; qty: number | null; optional: boolean;
  /** Not in the catalog recipe: the engine adds it (fuel for farms and mines). */
  engineAdded?: boolean;
  /** Optional in the catalog, required by the engine. */
  engineRequires?: boolean;
  /** Left out of the chain order because it would close a circle. */
  broken?: boolean;
}
const tuned = tunedRecipes();
const edges: Edge[] = [];
for (const to of ALL_PRODUCT_IDS) {
  for (const i of tuned[to].inputs) {
    const raw = RECIPES[to].inputs.find((x) => x.productId === i.productId && !x.isEquipmentWear);
    edges.push({
      from: i.productId, to, kind: kindOf(i.productId, to), qty: round3(i.qty), optional: i.optional,
      ...(raw ? {} : { engineAdded: true }), ...(raw?.optional && !i.optional ? { engineRequires: true } : {}),
    });
  }
  if (isStore(to)) for (const from of merchOf(to)) edges.push({ from, to, kind: 'stocks', qty: null, optional: false });
}
/** Catalog inputs that reach neither the engine's recipe nor the machine rules. */
const dropped = ALL_PRODUCT_IDS.flatMap((to) => RECIPES[to].inputs
  .filter((x) => !x.isEquipmentWear && !tuned[to].inputs.some((i) => i.productId === x.productId)).map((x) => ({ from: x.productId, to })));
/** Goods a store lists in the catalog and does not stock in the game. */
const notStocked = ALL_PRODUCT_IDS.filter(isStore).flatMap((to) => (RECIPES[to].merchandisedGoods ?? []).filter((g) => !merchOf(to).includes(g)).map((from) => ({ from, to })));

// --- substitutes ----------------------------------------------------------------------------------
/** The engine's recipe (`TunedInput`) has no field for a substitute. Should it get one, this turns true by itself. */
const usedByEngine = Object.values(tuned).some((t) => t.inputs.some((i) => 'substitute' in i));
const substitutes = ALL_PRODUCT_IDS.flatMap((to) => RECIPES[to].inputs.filter((i) => i.substitute).map((i) => ({
  to, instead: i.productId, productId: i.substitute!.productId, usedByEngine, machine: !!i.isEquipmentWear,
})));

// --- what the chains do not show: machines, soil and services any company buys ----------------------
const otherUses: Partial<Record<ProductId, string[]>> = {};
const note = (id: ProductId, text: string): void => { (otherUses[id] ??= []).push(text); };
for (const m of ALL_PRODUCT_IDS) {
  const n = ALL_PRODUCT_IDS.filter((id) => usesMachines(id) && RECIPES[id].maintenanceOemId === m).length;
  if (n) note(m, `Machines for ${plural(n, 'product')}`);
}
note(CHEMICALS, `Soil care on farms, for ${plural(ALL_PRODUCT_IDS.filter(isCrop).length, 'crop')}`);
note('M28', 'Carries goods between cities for every company');
note('C1', 'Advertising for any company that sells goods to households');
note('T13', `Extra software seats in offices, for ${plural(ALL_PRODUCT_IDS.filter((id) => usesComputers(id)).length, 'product')}`);

// --- the chain: ingredients and what stores stock ---------------------------------------------------
const inChain = (e: Edge): boolean => (e.kind === 'ingredient' || e.kind === 'stocks') && !e.broken;
// Breaks circles first: walking up the inputs in catalog order, an input that is still being walked closes one.
{
  const state = new Map<ProductId, 'open' | 'done'>();
  const walk = (id: ProductId): void => {
    state.set(id, 'open');
    for (const e of edges) {
      if (e.to !== id || !inChain(e)) continue;
      if (state.get(e.from) === 'open') e.broken = true;
      else if (!state.has(e.from)) walk(e.from);
    }
    state.set(id, 'done');
  };
  for (const id of ALL_PRODUCT_IDS) if (!state.has(id)) walk(id);
}
const chainIn = (id: ProductId): Edge[] => edges.filter((e) => e.to === id && inChain(e));
const chainOut = (id: ProductId): Edge[] => edges.filter((e) => e.from === id && inChain(e));
const pathMemo = new Map<ProductId, ProductId[]>();
/** The longest way from something raw to this product, both ends included. */
function longestPath(id: ProductId): ProductId[] {
  const known = pathMemo.get(id);
  if (known) return known;
  let best: ProductId[] = [];
  for (const e of chainIn(id)) { if (e.optional) continue; // a step is counted only where the product cannot be made without it
    const p = longestPath(e.from); if (p.length > best.length) best = p; }
  const path = [...best, id];
  pathMemo.set(id, path);
  return path;
}
function closure(id: ProductId, next: (id: ProductId) => ProductId[]): Set<ProductId> {
  const seen = new Set<ProductId>(), todo = next(id);
  while (todo.length) { const x = todo.pop()!; if (!seen.has(x)) { seen.add(x); todo.push(...next(x)); } }
  return seen;
}

// --- made, run or resold ---------------------------------------------------------------------------
/** A good can be stored. A store resells goods others make. A utility is capacity with no quality of its own, used as it is made. A service is the rest. */
type Form = 'good' | 'store' | 'service' | 'utility';
function formOf(id: ProductId): Form {
  const def = RECIPES[id];
  if (isStore(id)) return 'store';
  if (def.storable) return 'good';
  return def.tier === 'TIER_A_UTILITY' && def.qualityModel === 'QUALITYLESS_CAPACITY' ? 'utility' : 'service';
}
/** What a product that is no good sells, in a few words. */
function sellsOf(id: ProductId): string | null {
  const form = formOf(id);
  if (form === 'good') return null;
  return form === 'store' ? `Resells: ${merchOf(id).map(nameOf).join(', ')}` : `Sells a ${form}, per ${RECIPES[id].unitLabel}`;
}

// --- products -------------------------------------------------------------------------------------
const world = newWorld(SEED);
const tree = productTree();
const products = ALL_PRODUCT_IDS.map((id) => {
  const def = RECIPES[id];
  const type = tree.find((t) => t.specializations.some((s) => s.products.some((p) => p.product === id)))!;
  const spec = type.specializations.find((s) => s.products.some((p) => p.product === id))!;
  // A store sells no good of its own: the household is its customer all the same.
  const household = isConsumerProduct(id) || isStore(id), government = GOVERNMENT_BASKET[id] !== undefined;
  const users = edges.filter((e) => e.from === id), other = otherUses[id] ?? [], stores = storesFor(id);
  const outlets = users.length + Number(household) + Number(government) + other.length;
  return {
    id, name: def.name, domain: def.domain, tier: def.tier, facilityName: def.facilityName, unit: def.unitLabel,
    form: formOf(id), sells: sellsOf(id),
    buildingType: type.type, specialization: spec.specialization,
    madeByComputers: madeByComputers(world, id), store: isStore(id), household, government, stores, otherUses: other,
    depth: longestPath(id).length - 1, chainLength: longestPath(id).length, longestPath: longestPath(id),
    upstream: closure(id, (x) => chainIn(x).map((e) => e.from)).size, downstream: closure(id, (x) => chainOut(x).map((e) => e.to)).size,
    deadEnd: outlets === 0, govOnly: government && outlets === 1, singleUse: outlets === 1 && users.length === 1,
  };
});
type Product = (typeof products)[number];
const of = (id: ProductId): Product => products.find((p) => p.id === id)!;

// --- findings ------------------------------------------------------------------------------------
interface Finding { id: string; title: string; about: string; items: Sentence[]; none: string; /** Shown in place of the number of items. */ count?: number }
const count = (id: ProductId, kind: EdgeKind): number => edges.filter((e) => e.from === id && e.kind === kind).length;
const top = (by: (p: Product) => number): Product[] => [...products].sort((a, b) => by(b) - by(a)).slice(0, 8);
const unmade = products.filter((p) => !p.madeByComputers);
const notGoods = products.filter((p) => p.form !== 'good');
const findings: Finding[] = [
  { id: 'dead', title: 'Dead ends', about: 'Nobody in the game world buys these. Only the outside market does.', none: 'Every product has a buyer.',
    items: products.filter((p) => p.deadEnd).map((p) => [P(p.id), ' is used by no product, household, government or building.']) },
  { id: 'gov', title: 'Government only', about: 'The government is the only buyer in the game world.', none: 'No product depends on the government alone.',
    items: products.filter((p) => p.govOnly).map((p) => [P(p.id), ' is bought by the government and by nobody else.']) },
  { id: 'single', title: 'Single use', about: 'Exactly one buyer in total, so its market stands or falls with that one.', none: 'No product has a single buyer.',
    items: products.filter((p) => p.singleUse).map((p) => [P(p.id), ' goes only into ', P(edges.find((e) => e.from === p.id)!.to), '.']) },
  { id: 'long', title: 'Longest chains', about: 'The most steps in a row, from raw material to product. Others may tie with the last ones here.', none: '',
    items: top((p) => p.chainLength).map((p) => [P(p.id), ` takes ${p.chainLength} steps: `, ...join2(p.longestPath.map(P), ' > '), '.']) },
  { id: 'hubs', title: 'Hubs', about: 'The products that go into the most others. Running and office inputs are counted apart.', none: '',
    items: [
      ...top((p) => chainOut(p.id).length).map((p): Sentence => [P(p.id), ` goes into ${plural(chainOut(p.id).length, 'product')} directly.`]),
      ...(['E3', 'E4', 'E5'] as ProductId[]).map((id): Sentence => [P(id), ` also runs the place for ${plural(count(id, 'running'), 'product')}.`]),
      ...OVERHEAD.map((id): Sentence => [P(id), ` is an office cost of ${plural(count(id, 'overhead'), 'product')}.`]),
    ] },
  { id: 'unmade', title: 'No computer-run maker', about: `${unmade.length} products that no computer-run company makes as a new world opens.`, none: 'Computer-run companies make everything.', count: unmade.length,
    items: tree.flatMap((t): Sentence[] => { const x = unmade.filter((p) => p.buildingType === t.type); return x.length ? [[`${t.name}: `, ...join2(x.map((p) => P(p.id))), '.']] : []; }) },
  { id: 'work', title: 'Made from work alone', about: 'No ingredient at all, and not a mine or a farm.', none: 'None.',
    items: products.filter((p) => !chainIn(p.id).length && !isExtraction(p.id) && !isCrop(p.id)).map((p) => [P(p.id), ' needs only people and running or office inputs: ', ...join2(edges.filter((e) => e.to === p.id).map((e) => P(e.from))), '.']) },
  { id: 'choice', title: 'Optional inputs and substitutes', about: 'Where a recipe leaves a choice.', none: 'No recipe leaves a choice.',
    items: [
      ...edges.filter((e) => e.optional).map((e): Sentence => [P(e.to), ' can be made without ', P(e.from), '.']),
      ...edges.filter((e) => e.engineRequires).map((e): Sentence => [P(e.to), ' must have ', P(e.from), '. The catalog calls it optional, the engine does not.']),
      ...substitutes.map((s): Sentence => [P(s.to), ' lists ', P(s.productId), ' in place of ', P(s.instead), s.machine ? ' as its machines' : '', s.usedByEngine ? '.' : '. The engine does not use this substitute.']),
    ] },
  { id: 'forms', title: 'Services and stores', about: 'What each kind of building runs or resells. None of it can be stored.', none: 'Every product is a good that can be stored.', count: notGoods.length,
    items: tree.flatMap((t): Sentence[] => {
      const here = notGoods.filter((p) => p.buildingType === t.type), goods = products.filter((p) => p.buildingType === t.type).length - here.length;
      if (!here.length) return [];
      return [[`${t.name}: `, ...here.flatMap((p, i): Sentence => [i ? ', ' : '', P(p.id), ` (${p.form})`]), goods ? `. It also makes ${plural(goods, 'good')} that can be stored.` : '. It makes no goods that can be stored.']];
    }) },
  { id: 'types', title: 'Building types', about: 'How many products each kind of building can make.', none: '',
    items: [...tree].map((t) => ({ t, ids: products.filter((p) => p.buildingType === t.type).map((p) => p.id) })).sort((a, b) => b.ids.length - a.ids.length)
      .map(({ t, ids }): Sentence => (ids.length === 1 ? [`${t.name} makes only `, P(ids[0]), '.'] : [`${t.name} makes ${ids.length} products.`])) },
];

// --- proposals -----------------------------------------------------------------------------------
const ingredients = (id: ProductId): ProductId[] => chainIn(id).map((e) => e.from);
const groups = GROUPS.map((g) => {
  const members = g.members.map(byName);
  const shared = ingredients(members[0]).filter((x) => members.every((m) => ingredients(m).includes(x)));
  return {
    name: g.name, members, reason: g.reason,
    sameType: new Set(members.map((m) => of(m).buildingType)).size === 1,
    sameCost: new Set(members.map((m) => buildCostCents(m))).size === 1,
    notMade: members.filter((m) => !of(m).madeByComputers),
    shared, differ: members.map((m) => ({ id: m, only: ingredients(m).filter((x) => !shared.includes(x)) })),
  };
});
const splits = SPLITS.map((x) => ({ product: byName(x.product), variants: x.variants, reason: x.reason }));

// --- write it out ----------------------------------------------------------------------------------
const data = {
  seed: SEED,
  counts: {
    products: products.length, types: tree.length, specializations: new Set(tree.flatMap((t) => t.specializations.map((x) => x.specialization))).size,
    ingredientEdges: edges.filter((e) => e.kind === 'ingredient').length, stockEdges: edges.filter((e) => e.kind === 'stocks').length,
  },
  start: ALL_PRODUCT_IDS.find((id) => nameOf(id) === 'Economy Cars') ?? [...products].sort((a, b) => b.upstream - a.upstream)[0].id,
  industries: Object.entries(INDUSTRY).map(([id, name]) => ({ id, name })),
  tree, products, edges, substitutes, dropped, notStocked, brokenEdges: edges.filter((e) => e.broken), findings, proposals: { groups, splits },
};
const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.argv[2] ?? join(here, '../.preview-shots/product-map'));
const MARK = '/*__DATA__*/null';
const template = readFileSync(join(here, 'product-map/template.html'), 'utf8');
if (template.split(MARK).length !== 2) throw new Error(`template.html must hold ${MARK} exactly once`);
mkdirSync(outDir, { recursive: true });
// "<" is written as an escape so that no text in the data can end the script element.
writeFileSync(join(outDir, 'index.html'), template.replace(MARK, () => JSON.stringify(data).replaceAll('<', '\\u003c')));
writeFileSync(join(outDir, 'data.json'), JSON.stringify(data, null, 1));

console.log(`${data.counts.products} products, ${data.counts.types} building types, ${data.counts.specializations} specializations, ${data.counts.ingredientEdges} ingredient edges, ${data.counts.stockEdges} stock edges`);
findings.forEach((f, i) => {
  console.log(`\n${i + 1}. ${f.title} (${f.count ?? f.items.length})`);
  if (!f.items.length) console.log(`   ${f.none}`);
  for (const x of f.items) console.log(`   ${say(x)}`);
});
console.log('\nProducts by form');
for (const form of ['good', 'store', 'service', 'utility'] as Form[]) {
  const here = products.filter((p) => p.form === form);
  console.log(`   ${form} (${here.length}): ${here.map((p) => p.name).join(', ') || 'none'}`);
}
for (const p of notGoods) console.log(`   ${p.name}: ${p.sells}`);
console.log('\nProposals, not approved');
for (const g of groups) console.log(`   ${g.name}: same building type ${g.sameType ? 'yes' : 'NO'}, same building cost ${g.sameCost ? 'yes' : 'NO'}, no computer-run maker: ${g.notMade.map(nameOf).join(', ') || 'none'}, shared inputs: ${g.shared.map(nameOf).join(', ') || 'none'}; differ: ${g.differ.map((d) => `${nameOf(d.id)} (${d.only.map(nameOf).join(', ') || 'nothing more'})`).join('; ')}`);
const pairs = (xs: { from: ProductId; to: ProductId }[]): string => xs.map((e) => `${nameOf(e.from)} > ${nameOf(e.to)}`).join('; ') || 'none';
console.log(`\nCircles broken: ${pairs(data.brokenEdges)}`);
console.log(`Inputs the engine adds: ${pairs(edges.filter((e) => e.engineAdded))}`);
console.log(`Catalog inputs the engine drops: ${pairs(dropped)}`);
console.log(`Catalog goods stores do not stock: ${pairs(notStocked)}`);
console.log(`\nWrote ${join(outDir, 'index.html')}`);
