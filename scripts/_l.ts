import { K } from '../src/data/constants.ts';
import { RECIPES } from '../src/data/recipes.ts';
import { tunedRecipes } from '../src/data/balance.ts';
const T = tunedRecipes() as any, R = RECIPES as any;
const load = (ids: string[]) => { const n: any = {}, tiers = new Set(), dom = new Set(); let w = 0, f = 0;
  for (const r of ids) { f += K.cuPerSite * (n[r] ? K.cuSiteRepeat : 1); n[r] = 1; w += K.cuPerFte * T[r].fteTenths / 10; tiers.add(R[r].tier); dom.add(R[r].domain); }
  const k = tiers.size - 1, v = K.cuPerExtraKind * k + K.cuPerExtraRecipe * (Object.keys(n).length - 1 - k);
  const t = (w + f + v) * (1 + K.cuSectorPenalty * (dom.size - 1));
  return `${t.toFixed(1)} = ${(100 * t / K.cuCap).toFixed(0)}% of cap`; };
const rep = (r: string, k: number) => Array(k).fill(r);
for (const [name, ids] of Object.entries({
  'five cafes': rep('F18', 5), 'five supermarkets': rep('C3', 5), 'five grain farms': rep('F1', 5), 'five food packaging plants': rep('F15', 5), 'five garment factories': rep('M18', 5),
  'three cafes + two restaurants (same kind)': ['F18', 'F18', 'F18', 'F19', 'F19'],
  'food plant + supermarket': ['F15', 'C3'], 'garment factory + clothing store': ['M18', 'C4'], 'two food plants + two supermarkets': ['F15', 'F15', 'C3', 'C3'],
  'farm + food plant + supermarket': ['F5', 'F15', 'C3'], 'farm + mill + food plant + supermarket': ['F1', 'F10', 'F15', 'C3'],
  'two supermarkets': rep('C3', 2), 'one supermarket': ['C3'] })) console.log(name.padEnd(44), load(ids));
let fit = 0, all = 0; for (const r of Object.keys(T)) { all++; if ((K.cuPerSite + K.cuPerFte * T[r].fteTenths / 10) <= K.cuCap) fit++; } console.log('single buildings that fit alone', fit, 'of', all);
