/**
 * Shows whether a change that should not alter the game did. Usage: node scripts/parity.ts [weeks] [--financial]
 * A manager bot plays a full realm on three seeds; each prints one hash of everything a save holds, whatever order it is stored in.
 * Run it on the branch and on its merge base and compare. Do not write the hashes down in the repository: every balance change moves them.
 *
 * `--financial` hashes the numbers alone, for a change to what companies are called in the books: names and keys do not count, nor do the
 * counters that hand them out, sales by month and month ends kept for longer. It also plays the old saves of the tests for 50 weeks, and a realm in which companies are bought, sold and wound up.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { advance, companiesOf, equity, packState, runBot, strategies, upgradeSave } from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { busyRealm } from './busyRealm.ts';

const args = process.argv.slice(2), financial = args.includes('--financial'), ticks = Number(args.find((a) => !a.startsWith('--')) ?? 200);
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const sorted = (_: string, v: unknown): unknown => (typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);

/** Numbers that say nothing about money or goods: the shape of the save and the counters behind ids. */
const COUNTERS = new Set(['schema', 'nextCompanyId', 'nextFounderId', 'nextLandOfferId']);
/** Records under these names are filed by company: their entries are taken in the order they were made, without the key. */
const BY_COMPANY = new Set(['shares', 'by', 'companies']);
function numbers(v: unknown, path = '', name = ''): string[] {
  if (typeof v === 'number') return [`${path}=${v}`];
  if (typeof v !== 'object' || v === null) return [];
  const entries = Array.isArray(v) || BY_COMPANY.has(name) ? Object.values(v).map((x, i) => [String(i), x] as const) : Object.entries(v).filter(([k]) => !COUNTERS.has(k)).sort(([a], [b]) => (a < b ? -1 : 1));
  return entries.flatMap(([k, x]) => numbers(x, `${path}.${k}`, k));
}
/** Lines of the books that later versions opened: one that stands at zero is the same as none. */
const LATER_LINES = ['execPay', 'hiring', 'severance'];
/** A save without what is only kept for reading: sales and purchases by month, and more month ends of computer-run companies than 13 and the start of their books. */
function bare(s: GameState): GameState {
  const p = JSON.parse(JSON.stringify(packState(s))) as GameState;
  delete p.monthTraded;
  for (const c of [p, ...(p.rivals ?? [])] as (GameState & { monthSales?: unknown; monthBought?: unknown })[]) {
    delete c.monthSales; delete c.monthBought;
    for (const l of [c.ledger, ...c.history.map((h) => h.ledger)] as unknown as Record<string, number>[]) for (const a of LATER_LINES) if (l[a] === 0) delete l[a];
    for (const h of c.history as { sales?: unknown; bought?: unknown }[]) { delete h.sales; delete h.bought; }
    if (c.ai && c.history.length > 14) c.history.splice(1, c.history.length - 14);
  }
  return p;
}
function show(what: string, s: GameState): void {
  if (!financial) { console.log(`${what}: ${sha(JSON.stringify(packState(s), sorted))}`); return; }
  const all = numbers(bare(s)), sum = (of: (c: GameState) => number): number => companiesOf(s).reduce((a, c) => a + of(c), 0);
  console.log(`${what}: cash ${sum((c) => c.ledger.cash)}, equity ${sum((c) => equity(c.ledger))}, prices ${Object.values(s.market.price).reduce((a, p) => a + p, 0)}, ${all.length} numbers: ${sha(all.join('\n'))}`);
}

for (const seed of [1, 2, 3]) {
  const { state } = runBot('Manager', strategies.manager(true), ticks, { seed });
  show(`seed ${seed}, week ${state.tick}, ${state.facilities.length} buildings, ${companiesOf(state).length - 1} other companies`, state);
}
if (financial) {
  const dir = new URL('../tests/fixtures/saves/', import.meta.url);
  // Only the shapes every branch can read.
  for (const file of readdirSync(dir).filter((f) => /^v[0-6]-/.test(f))) {
    const old = JSON.parse(gunzipSync(readFileSync(new URL(file, dir))).toString()) as GameState;
    for (const c of [old, ...(old.rivals ?? [])]) if (!c.ai) c.stockBySales = true; // nobody is there to set its stock targets
    const s = upgradeSave(old);
    advance(s, 50);
    show(`${file} and 50 weeks`, s);
  }
  const { s, done } = busyRealm();
  show(`busy realm, week ${s.tick}, ${Object.entries(done).map(([k, n]) => `${n} ${k}`).join(', ')}`, s);
}
