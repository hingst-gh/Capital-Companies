// Watches the computer-run store chains over many years with no player: node scripts/store-chains.ts <seed> [years]
import * as E from '../src/engine/index.ts';
import { isStore } from '../src/data/retail.ts';
const seed = Number(process.argv[2]), years = Number(process.argv[3] ?? 30);
const s: any = E.newGame(seed, {});
const t0 = Date.now();
for (let t = 0; t < years * 48; t++) { E.advanceTick(s);
  if (s.tick % 96 === 0) { const rows = s.rivals.map((c: any, i: number) => ({ i, name: c.name ?? c.archetype ?? i, stores: c.facilities.filter((f: any) => isStore(f.recipe)).reduce((a: number, f: any) => a + (f.count ?? 1), 0), cash: Math.round(c.ledger.cash / 1e8), od: Math.round((c.ledger.overdraft ?? 0) / 1e8), eq: Math.round(E.equity(c.ledger) / 1e8), inv: Math.round(c.ledger.inventory / 1e8) })).filter((r: any) => r.stores > 0 || String(r.name).match(/retail|store|chain/i));
    console.log('y', s.tick / 48, rows.map((r: any) => `${r.name}: sites ${r.stores} cash ${r.cash}M od ${r.od}M eq ${r.eq}M inv ${r.inv}M`).join(' | '), 'sec', Math.round((Date.now() - t0) / 1000)); } }
