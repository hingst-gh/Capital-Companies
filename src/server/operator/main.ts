/**
 * The operator's commands, against the database in DATABASE_URL (as for `npm run tick`). See docs/operator-tools.md.
 *   npm run operator -- copy save <name> | copy list | copy restore <name> [--keep-players | --detach-players] | copy delete <name>
 *   npm run operator -- reset players | reset world [--seed <n>] | name <new name> | log
 * A command that changes the world only shows what it would do, until it gets `--confirm <world name>`. `--world <n>` picks another world than 1.
 */
import { parseArgs } from 'node:util';
import { openDb } from '../../db/client.ts';
import { Refused, runCommand } from './commands.ts';
import type { Command } from './commands.ts';

const USAGE = `Usage: npm run operator -- <command> [--confirm <world name>] [--world <n>]
  copy save <name>
  copy list
  copy restore <name> [--keep-players | --detach-players]
  copy delete <name>
  reset players            every player back to the join page, the economy carries on
  reset world [--seed <n>] a new world, every player back to the join page
  name <new name>          what this world is called in --confirm
  log                      what was done here
Without --confirm, a command that changes something only shows what it would do.`;
const fail = (why: string): never => { console.error(why); process.exit(1); };

function read(): { command: Command; worldId: number; confirm?: string } | string {
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, options: { confirm: { type: 'string' }, world: { type: 'string', default: '1' }, seed: { type: 'string' }, 'keep-players': { type: 'boolean' }, 'detach-players': { type: 'boolean' } } });
  } catch (e) { return (e as Error).message; }
  const { values: f, positionals: [a = '', b = '', c] } = parsed, rest = parsed.positionals.length, worldId = Number(f.world), two = `${a} ${b}`;
  if (!Number.isInteger(worldId) || worldId < 1) return '--world takes the number of a world';
  if (f['keep-players'] && f['detach-players']) return 'Choose one of --keep-players and --detach-players';
  if ((f['keep-players'] || f['detach-players']) && two !== 'copy restore') return 'Only copy restore asks what becomes of the players';
  if (f.seed !== undefined && two !== 'reset world') return 'Only reset world takes a --seed';
  const command: Command | null =
    (two === 'copy save' || two === 'copy delete') && c !== undefined && rest === 3 ? { do: two, name: c }
    : two === 'copy restore' && c !== undefined && rest === 3 ? { do: two, name: c, players: f['keep-players'] ? 'keep' : f['detach-players'] ? 'detach' : undefined }
    : (two === 'copy list' || two === 'reset players') && rest === 2 ? { do: two }
    : two === 'reset world' && rest === 2 ? { do: two, ...(f.seed === undefined ? {} : { seed: Number(f.seed) }) }
    : a === 'log' && rest === 1 ? { do: a } : a === 'name' && rest === 2 ? { do: a, name: b } : null;
  return command ? { command, worldId, confirm: f.confirm } : USAGE;
}
const asked = read();
if (typeof asked === 'string') fail(asked);
else {
  const db = await openDb(process.env.DATABASE_URL ?? fail('Set DATABASE_URL to the database the world is in.'), { max: 1 });
  try {
    const [ready] = await db.query<{ ok: boolean }>(`select to_regclass('game.world_copies') is not null as ok`);
    if (!ready.ok) throw new Refused('The database is not up to date. Run: npm run db:migrate');
    console.log((await runCommand(db, asked.command, asked)).text);
  } catch (e) { console.error(e instanceof Refused ? e.message : e); process.exitCode = 1; } finally { await db.close(); }
}
