/**
 * Shows whether a change that should not alter the game did. Usage: node scripts/parity.ts [weeks]
 * A manager bot plays a full realm on three seeds; each prints one hash of everything a save holds, whatever order it is stored in.
 * Run it on the branch and on its merge base and compare. Do not write the hashes down in the repository: every balance change moves them.
 */
import { createHash } from 'node:crypto';
import { packState, runBot, strategies } from '../src/engine/index.ts';

const ticks = Number(process.argv[2] ?? 200);
const sorted = (_: string, v: unknown): unknown => (typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);

for (const seed of [1, 2, 3]) {
  const { state } = runBot('Manager', strategies.manager(true), ticks, { seed });
  console.log(`seed ${seed}, week ${state.tick}, ${state.facilities.length} buildings, ${state.rivals?.length ?? 0} other companies: ${createHash('sha256').update(JSON.stringify(packState(state), sorted)).digest('hex')}`);
}
