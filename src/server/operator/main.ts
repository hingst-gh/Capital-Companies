/**
 * The operator's commands, against the database in DATABASE_URL (as for `npm run tick`). See docs/operator-tools.md.
 *   npm run operator -- copy save <name> | copy list | copy restore <name> [--keep-players | --detach-players] | copy delete <name>
 *   npm run operator -- reset players | reset economy | reset world [--seed <n>] [--grow <weeks>] | rebalance [--over <n>] | rebalance stop
 *   npm run operator -- compare [<copy>] [--with rebalance | --with reset-economy] [--set K.<name>=<number>] | report [--weeks <n>] [--json] | name <new name> | log
 * WORLD_SEED is the secret seed `reset world` takes when there is no --seed, and WORLD_DICE the secret number its dice start from. The commands that look for
 * the seed of a world try WORLD_SEED too. Neither is ever printed.
 * A command that changes the world only shows what it would do, until it gets `--confirm <world name>`. `--world <n>` picks another world than 1.
 */
import { parseArgs } from 'node:util';
import { openDb } from '../../db/client.ts';
import { migrationRefusal } from '../../db/migrate.ts';
import { Refused, runCommand } from './commands.ts';
import type { Command } from './commands.ts';
import { worldSecrets } from '../starter.ts';

const USAGE = `Usage: npm run operator -- <command> [--confirm <world name>] [--world <n>]
  copy save <name>
  copy list
  copy restore <name> [--keep-players | --detach-players]
  copy delete <name>
  reset players            every player back to the join page, the economy carries on
  reset world [--seed <n>] [--grow <weeks>]
                           a new world, every player back to the join page; --grow plays it forward without players first.
                           Without --seed, the secret one in WORLD_SEED is taken, if it is set. Its dice start from WORLD_DICE, if that is set
  reset economy            new computer-run companies, prices and wages; players keep what they have
  rebalance [--over <n>]   bring saved numbers in line with today's settings, over n weeks (4)
  rebalance stop
  compare [<copy>] [--with rebalance [--over <n>] | --with reset-economy] [--set K.<name>=<number>]...
                           who gains and who loses, tried in memory on a copy or on the world as it is
  report [--weeks <n>]     the health and exploit report on the last n weeks on record (480); --json gives it as data.
                           WATCH_RULES: a JSON object of thresholds that replace the placeholders in src/ops/rules.ts
  name <new name>          what this world is called in --confirm
  log                      what was done here
For compare, rebalance and reset economy: [--weeks <n>] to look ahead (12), [--all] to list everybody, [--seed <n>] if the world's is not found.
Without --confirm, a command that changes something only shows what it would do.`;
const fail = (why: string): never => { console.error(why); process.exit(1); };

function read(): { command: Command; worldId: number; confirm?: string; mapSeed?: number } | string {
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, options: { confirm: { type: 'string' }, world: { type: 'string', default: '1' }, seed: { type: 'string' }, grow: { type: 'string' }, over: { type: 'string' }, weeks: { type: 'string' }, all: { type: 'boolean' }, json: { type: 'boolean' }, with: { type: 'string' }, set: { type: 'string', multiple: true }, 'keep-players': { type: 'boolean' }, 'detach-players': { type: 'boolean' } } });
  } catch (e) { return (e as Error).message; }
  const { values: f, positionals: [a = '', b = '', c] } = parsed, rest = parsed.positionals.length, worldId = Number(f.world), two = `${a} ${b}`;
  if (!Number.isInteger(worldId) || worldId < 1) return '--world takes the number of a world';
  if (f['keep-players'] && f['detach-players']) return 'Choose one of --keep-players and --detach-players';
  if ((f['keep-players'] || f['detach-players']) && two !== 'copy restore') return 'Only copy restore asks what becomes of the players';
  const shows = a === 'compare' || two === 'reset economy' || (a === 'rebalance' && rest === 1), number = (s: string | undefined): number | undefined => (s === undefined ? undefined : Number(s));
  if (f.seed !== undefined && two !== 'reset world' && !shows) return 'Only reset world, reset economy, rebalance and compare take a --seed';
  if (f.grow !== undefined && two !== 'reset world') return 'Only reset world takes --grow';
  if ((f.weeks !== undefined && !shows && a !== 'report') || (f.all && !shows)) return 'Only compare, rebalance and reset economy take --weeks and --all, and report takes --weeks';
  if (f.json && a !== 'report') return 'Only report takes --json';
  if ((f.with !== undefined || f.set) && a !== 'compare') return 'Only compare takes --with and --set';
  if (f.with !== undefined && f.with !== 'rebalance' && f.with !== 'reset-economy') return '--with takes rebalance or reset-economy';
  if (f.over !== undefined && !(a === 'rebalance' && rest === 1) && f.with !== 'rebalance') return 'Only rebalance takes --over';
  // Each command looks only at what it takes: --seed goes before WORLD_SEED, and only a new world has dice to start.
  const secrets = worldSecrets({ ...(f.seed === undefined ? { WORLD_SEED: process.env.WORLD_SEED } : {}), ...(two === 'reset world' ? { WORLD_DICE: process.env.WORLD_DICE } : {}) }), { seed: secret, dice } = typeof secrets === 'string' ? { seed: null, dice: null } : secrets;
  if (typeof secrets === 'string' && (two === 'reset world' || shows)) return secrets;
  const look = { seed: number(f.seed), weeks: number(f.weeks), all: f.all };
  const command: Command | null =
    (two === 'copy save' || two === 'copy delete') && c !== undefined && rest === 3 ? { do: two, name: c }
    : two === 'copy restore' && c !== undefined && rest === 3 ? { do: two, name: c, players: f['keep-players'] ? 'keep' : f['detach-players'] ? 'detach' : undefined }
    : (two === 'copy list' || two === 'reset players') && rest === 2 ? { do: two }
    : two === 'reset world' && rest === 2 ? { do: two, ...(f.seed !== undefined ? { seed: Number(f.seed) } : secret !== null ? { seed: secret, secret: true } : {}), ...(dice === null ? {} : { dice }), ...(f.grow === undefined ? {} : { grow: /^\d+$/.test(f.grow) ? Number(f.grow) : NaN }) }
    : two === 'reset economy' && rest === 2 ? { do: two, ...look }
    : a === 'rebalance' && rest === 1 ? { do: a, over: number(f.over), ...look } : two === 'rebalance stop' && rest === 2 ? { do: two }
    : a === 'compare' && rest <= 2 ? { do: a, name: rest === 2 ? b : undefined, over: number(f.over), with: f.with === 'reset-economy' ? 'reset economy' : f.with as 'rebalance' | undefined, set: f.set, ...look }
    : a === 'report' && rest === 1 ? { do: a, weeks: number(f.weeks), json: f.json, rules: process.env.WATCH_RULES }
    : a === 'log' && rest === 1 ? { do: a } : a === 'name' && rest === 2 ? { do: a, name: b } : null;
  return command ? { command, worldId, confirm: f.confirm, ...(secret === null ? {} : { mapSeed: secret }) } : USAGE;
}
const asked = read();
if (typeof asked === 'string') fail(asked);
else {
  const db = await openDb(process.env.DATABASE_URL ?? fail('Set DATABASE_URL to the database the world is in.'), { max: 1 });
  try {
    const refused = await migrationRefusal(db);
    if (refused) throw new Refused(refused);
    console.log((await runCommand(db, asked.command, asked)).text);
  } catch (e) { console.error(e instanceof Refused ? e.message : e); process.exitCode = 1; } finally { await db.close(); }
}
