import { readFileSync, writeFileSync } from 'node:fs';
import { K } from '../src/data/constants.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { RIVAL_RETURN_ADJ } from '../src/data/rivalReturns.ts';
import { isLab } from '../src/data/recipes.ts';
import { isStore } from '../src/data/retail.ts';

const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { id: string; ret?: number; built?: number; error?: string });
const step = Number(process.argv[3] ?? 0.7);
const next: Record<string, number> = { ...RIVAL_RETURN_ADJ };
const seen: number[] = [];
for (const r of rows) {
  // A product the bot could not build or run alone tells us nothing, and a lab earns nothing.
  // Freight capacity (M28) is priced against the public carrier's fixed rate, so its carriers are left alone.
  // A store format the bot cannot run at a profit (it sites stores by wages, not shoppers) says nothing about store prices.
  if (r.ret === undefined || !r.built || isLab(r.id as ProductId) || (isStore(r.id) && r.ret < -0.1) || r.id === 'M28' || !Number.isFinite(r.ret)) { delete next[r.id]; continue; }
  seen.push(r.ret);
  const move = Math.max(-0.04, Math.min(0.04, step * (K.playerTargetReturn - r.ret)));
  const v = Math.max(K.aiTargetReturnRange[0] - K.aiTargetReturn, Math.min(K.aiTargetReturnRange[1] - K.aiTargetReturn, (next[r.id] ?? 0) + move));
  next[r.id] = Math.round(v * 1000) / 1000;
}
seen.sort((a, b) => a - b);
const pct = (x: number) => (x * 100).toFixed(1) + '%';
console.log(`measured ${seen.length}: median ${pct(seen[Math.floor(seen.length / 2)])}, range ${pct(seen[0])} to ${pct(seen[seen.length - 1])}, within 2 points of target ${seen.filter((x) => Math.abs(x - K.playerTargetReturn) <= 0.02).length}`);
console.log(rows.filter((r) => r.ret !== undefined).map((r) => `${r.id} ${(r.ret! * 100).toFixed(0)}`).join('  '));
const head = readFileSync('src/data/rivalReturns.ts', 'utf8').split('export const')[0];
const body = Object.keys(next).sort().filter((k) => next[k] !== 0).map((k) => `  ${k}: ${next[k]},`).join('\n');
writeFileSync('src/data/rivalReturns.ts', `${head}export const RIVAL_RETURN_ADJ: Record<string, number> = {\n${body}\n};\n`);
