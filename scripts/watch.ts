/**
 * The economy and exploit report on a game run here.
 * Usage: npm run watch:report -- [--seed N] [--ticks N] [--bot founder|none] [--save path.json] [--json]
 *   --save  a copy made in the game's settings (exportSave); it runs on from there. Without it a new game starts.
 *   --bot   who plays: 'founder' (the default for a new game) or 'none' (the default for a save, so the player's own settings are measured)
 * Environment: WATCH_RULES, a JSON object of rule names and numbers that replace the placeholders in src/ops/rules.ts.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { rideCap, strategies } from '../src/engine/bots.ts';
import { normalMachines } from '../src/engine/company.ts';
import { importSave } from '../src/engine/migrate.ts';
import { newGame } from '../src/engine/state.ts';
import { advanceTick } from '../src/engine/tick.ts';
import { recordTick } from '../src/ops/record.ts';
import { buildReport, reportJson, reportText } from '../src/ops/report.ts';
import { loadRules } from '../src/ops/rules.ts';

function fail(why: string): never { console.error(why); process.exit(1); }
const { values: args } = parseArgs({ options: { seed: { type: 'string' }, ticks: { type: 'string' }, bot: { type: 'string' }, save: { type: 'string' }, json: { type: 'boolean' } } });
const whole = (name: string, text: string | undefined, usual: number): number => (text === undefined ? usual : /^[1-9]\d*$/.test(text) ? Number(text) : fail(`--${name} must be a whole number of 1 or more`));
const ticks = whole('ticks', args.ticks, 240), seed = whole('seed', args.seed, 1), player = args.bot ?? (args.save ? 'none' : 'founder');
if (player !== 'founder' && player !== 'none') fail('--bot must be founder or none');
const rules = loadRules(process.env.WATCH_RULES);

const loaded = args.save ? importSave(readFileSync(args.save, 'utf8')) : newGame(seed, { stockBySales: player === 'founder' });
const s = typeof loaded === 'string' ? fail(loaded) : loaded;
const bot = player === 'founder' ? rideCap(strategies.founder(() => true), false) : null;
const records = [recordTick(s)];
for (let i = 0; i < ticks; i++) {
  if (bot) {
    bot(s);
    for (const f of s.facilities) if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, normalMachines(f.recipe, f.level));
  }
  const from = performance.now();
  advanceTick(s);
  records.push(recordTick(s, records.at(-1), performance.now() - from));
}
const report = buildReport(records, rules);
console.log(args.json ? reportJson(report) : reportText(report));
