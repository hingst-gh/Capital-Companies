/** Whole worlds kept in the database (`game.world_copies`), and putting one back. Nothing here looks at who signs in, or how. */
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { keepReserves, moveReserves, recallAccounts } from '../../db/accounts.ts';
import type { Queryable } from '../../db/client.ts';
import { dropRecords } from '../../db/records.ts';
import { fromRows, readWorld, writeWorld } from '../../db/worldRows.ts';
import { humansOf } from '../../engine/realm.ts';
import { SAVE_SCHEMA } from '../../engine/state.ts';
import type { GameState } from '../../engine/state.ts';
import { packState } from '../../engine/tick.ts';
import { rebalanceOf, startRebalance } from '../tick/rebalance.ts';
import type { Running } from '../tick/rebalance.ts';
import { MIN_LEAD_MS, nextTimes, WEEK_MS } from '../tick/run.ts';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
/** One number for all a world holds. */
export const worldHash = (w: GameState): string => sha256(JSON.stringify(packState(w)));

/** The newest orders that were dealt with and are kept in a copy, for each founder: as many as a player can look at (`ordersOf`). Those that wait, and those whose makings others can refer to, are all kept. */
const PAST_ORDERS = 100;
const FORMAT = 1;
/** Every value is what the database gives as text, so that nothing is rounded on the way. */
type Row = Record<string, string | number | boolean | null>;
interface Packed { format: number; world: { tick: number; schema: number; text: string; hash: string; engineSha: string | null }; companies: Row[]; founders: Row[]; ticks: Row[]; orders: Row[]; accounts: Row[]; /** The rebalance that was under way. */ rebalance?: Running }

/** The columns of each table as they go into a copy, with the type they come back as. */
const COLUMNS = {
  companies: { id: 'text', founder_id: 'text', kind: 'text', name: 'text', status: 'text', version: 'int', state: 'json', hash: 'text' },
  founders: { id: 'text', company_id: 'text', version: 'int', state: 'json', hash: 'text' },
  ticks: { number: 'int', status: 'text', cutoff_at: 'timestamptz', resolves_at: 'timestamptz', started_at: 'timestamptz', engine_ms: 'int', total_ms: 'int', attempts: 'int', error: 'text' },
  orders: {
    seq: 'bigint', founder_id: 'text', company_id: 'text', client_id: 'uuid', for_tick: 'int', type: 'text', args: 'json', source: 'text', status: 'text', reason: 'text',
    received_at: 'timestamptz', applied_tick: 'int', replace_key: 'text', replaced_by: 'bigint', created: 'json', life: 'int',
  },
  /** Only what ties an account to this world. An account is known by its id alone. */
  accounts: {
    id: 'uuid', founder_id: 'text', joined_at: 'timestamptz', welcome_until: 'int', wipe_count: 'int', last_wipe_at: 'timestamptz', last_wipe_tick: 'int', boost_used: 'json', grant_reserve: 'jsonb',
    last_seen_at: 'timestamptz', last_seen_tick: 'int', away: 'boolean', join_name: 'text', join_asked_at: 'timestamptz',
  },
} as const;
type Table = keyof typeof COLUMNS;
const read = (q: Queryable, table: Table, worldId: number, rest: string): Promise<Row[]> =>
  q.query(`select ${Object.keys(COLUMNS[table]).map((c) => `t.${c}::text as ${c}`).join(', ')} from game.${table} t where t.world_id = $1 ${rest}`, [worldId]);
async function put(q: Queryable, table: Exclude<Table, 'accounts'>, worldId: number, rows: Row[]): Promise<void> {
  if (!rows.length) return;
  const cols = Object.entries(COLUMNS[table]);
  await q.query(
    `insert into game.${table} (world_id, ${cols.map(([c]) => c).join(', ')}) ${table === 'orders' ? 'overriding system value' : ''}
     select $1::int, ${cols.map(([c, type]) => `r.${c}::${type}`).join(', ')} from unnest(${cols.map((_, i) => `$${i + 2}::text[]`).join(', ')}) as r (${cols.map(([c]) => c).join(', ')})`,
    [worldId, ...cols.map(([c]) => rows.map((r) => r[c] ?? null))]);
}

export interface CopyInfo { name: string; savedAt: Date; reason: string; tick: number; schema: number; engineSha: string | null; worldHash: string; /** Unpacked, and in the database. */ textBytes: number; bytes: number }
const INFO = `name, saved_at as "savedAt", reason, tick, schema_no as schema, engine_sha as "engineSha", world_hash as "worldHash", text_bytes::float8 as "textBytes", length(data)::float8 as bytes`;
export const listCopies = (q: Queryable, worldId: number): Promise<CopyInfo[]> => q.query(`select ${INFO} from game.world_copies where world_id = $1 order by saved_at, name`, [worldId]);
export async function copyInfo(q: Queryable, worldId: number, name: string): Promise<CopyInfo | undefined> {
  return (await q.query<CopyInfo>(`select ${INFO} from game.world_copies where world_id = $1 and name = $2`, [worldId, name]))[0];
}

/** Keeps the world as it is now. The caller holds the world's lock. */
export async function saveCopy(q: Queryable, worldId: number, name: string, reason: string, at: Date): Promise<CopyInfo> {
  const { state } = await readWorld(q, worldId);
  const [world] = await q.query<Packed['world']>('select tick, schema_no as schema, state::text as text, hash, engine_sha as "engineSha" from game.worlds where id = $1', [worldId]);
  const packed: Packed = {
    format: FORMAT, world, companies: await read(q, 'companies', worldId, 'order by id'), founders: await read(q, 'founders', worldId, 'order by id'), ticks: await read(q, 'ticks', worldId, `and status = 'published' order by number`),
    orders: await read(q, 'orders', worldId, `and (status = 'queued' or created is not null or seq in (select seq from (select seq, row_number() over (partition by founder_id order by seq desc) as n from game.orders where world_id = $1 and status <> 'queued') x where n <= ${PAST_ORDERS})) order by seq`),
    accounts: await read(q, 'accounts', worldId, 'order by id'),
  };
  const rebalance = await rebalanceOf(q, worldId);
  if (rebalance) packed.rebalance = rebalance;
  const text = JSON.stringify(packed), data = gzipSync(text);
  await q.query(
    `insert into game.world_copies (world_id, name, saved_at, reason, tick, schema_no, engine_sha, world_hash, text_bytes, sha256, data) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [worldId, name, at, reason, world.tick, world.schema, world.engineSha, worldHash(state), Buffer.byteLength(text), sha256(text), data]);
  return (await copyInfo(q, worldId, name))!;
}

async function unpack(q: Queryable, worldId: number, name: string): Promise<Packed> {
  const [r] = await q.query<{ data: Uint8Array; sha256: string }>('select data, sha256 from game.world_copies where world_id = $1 and name = $2', [worldId, name]);
  if (!r) throw new Error(`There is no copy called ${name}`);
  const text = gunzipSync(r.data).toString();
  if (sha256(text) !== r.sha256) throw new Error(`The copy ${name} is damaged: its text does not match its hash`);
  const packed = JSON.parse(text) as Packed;
  if (packed.format !== FORMAT) throw new Error(`The copy ${name} was made by another version of this command`);
  return packed;
}

/** The world in a copy, brought up to date. Nothing is put back. */
export async function worldOfCopy(q: Queryable, worldId: number, name: string): Promise<GameState> {
  const p = await unpack(q, worldId, name), active = p.companies.filter((c) => c.status === 'active'), ids = new Set(active.map((c) => c.id));
  const part = (r: Row): { id: string; text: string; hash: string } => ({ id: r.id as string, text: r.state as string, hash: r.hash as string });
  return fromRows({
    world: p.world, companies: active.map((c) => ({ ...part(c), founderId: c.founder_id as string | null, kind: c.kind as 'human' | 'computer', name: c.name as string })),
    founders: p.founders.filter((f) => ids.has(f.company_id)).map((f) => ({ ...part(f), companyId: f.company_id as string })),
  });
}

/** What today's accounts have in common with a copy. */
export interface Ties {
  /** Accounts that had a company in the copy and can have it back, and those that waited for one. */
  back: string[]; waiting: string[];
  /** Accounts with a company, or waiting for one, now and nothing in the copy: they go to the join page. */
  out: number;
  /** Players' companies in the copy that nobody who signs in today had. The world's first one does not count when nobody played it. */
  nobodys: number;
}
export interface Look { ties: Ties; companies: number; players: number; waitingOrders: number }
async function tiesOf(q: Queryable, worldId: number, p: Packed): Promise<Ties> {
  const now = await q.query<{ id: string; world: number | null; linked: boolean }>('select id::text as id, world_id as world, founder_id is not null or join_name is not null as linked from game.accounts');
  const here = new Map(now.filter((a) => a.world === null || a.world === worldId).map((a) => [a.id, a.linked]));
  const back = p.accounts.filter((a) => a.founder_id !== null && here.has(a.id as string)).map((a) => a.id as string), waiting = p.accounts.filter((a) => a.join_name !== null && here.has(a.id as string)).map((a) => a.id as string);
  const kept = new Set([...back, ...waiting]), had = new Set(p.accounts.map((a) => a.founder_id)), played = new Set(p.accounts.filter((a) => kept.has(a.id as string)).map((a) => a.founder_id));
  const first = (JSON.parse(p.world.text) as { companies: string[] }).companies[0];
  return { back, waiting, out: [...here].filter(([id, linked]) => linked && !kept.has(id)).length, nobodys: p.companies.filter((c) => c.kind === 'human' && c.status === 'active' && !played.has(c.founder_id) && (c.id !== first || had.has(c.founder_id))).length };
}
export async function lookAtCopy(q: Queryable, worldId: number, name: string): Promise<Look> {
  const p = await unpack(q, worldId, name), active = p.companies.filter((c) => c.status === 'active');
  return { ties: await tiesOf(q, worldId, p), companies: active.length, players: active.filter((c) => c.kind === 'human').length, waitingOrders: p.orders.filter((o) => o.status === 'queued').length };
}

/**
 * Before players are taken out of a world: writes down for each account what is drawn from its grant reserve, as the world and the accounts have it
 * together. An account keeps that wherever it plays next. With `to`, the world is about to go to that tick, and the reserves go with it.
 */
export async function carryReserves(q: Queryable, worldId: number, to?: number): Promise<void> {
  const { state } = await readWorld(q, worldId);
  await recallAccounts(q, worldId, state);
  await keepReserves(q, worldId, humansOf(state));
  if (to !== undefined && to !== state.tick) await moveReserves(q, worldId, state.tick, to);
}
/** Ties nobody to this world any more: each account is as one that has just been made, and its player sees the join page. Only its grant reserve stays as it is (`carryReserves` comes first). With `waiting: 'keep'`, those who wait for a company go on waiting. */
export async function detachPlayers(q: Queryable, worldId: number, waiting: 'keep' | 'drop'): Promise<void> {
  await q.query(
    `update game.accounts set world_id = null, founder_id = null, joined_at = null, welcome_until = null, boost_used = '{}', wipe_count = 0, last_wipe_at = null, last_wipe_tick = null,
       last_seen_tick = null, away = false, join_name = null, join_asked_at = null where world_id = $1 ${waiting === 'keep' ? 'and join_name is null' : ''}`, [worldId]);
}
/** The times of the week that is open now go to the week a changed world continues with, so that the timetable stands. A week that was held or broken off has none to give. */
export async function openTimes(q: Queryable, worldId: number, at: Date): Promise<{ cutoffAt: Date; resolvesAt: Date }> {
  const [t] = await q.query<{ status: string; cutoffAt: Date | null; resolvesAt: Date | null }>(
    `select status, cutoff_at as "cutoffAt", resolves_at as "resolvesAt" from game.ticks where world_id = $1 and status <> 'published' order by number limit 1`, [worldId]);
  return t?.status === 'open' && t.cutoffAt && t.resolvesAt ? { cutoffAt: t.cutoffAt, resolvesAt: t.resolvesAt } : nextTimes(at, t?.resolvesAt ?? new Date(0), WEEK_MS, MIN_LEAD_MS);
}
/** Empties a world down to its own row, which keeps its version: whoever has read the world sees that it has changed. */
export async function clearWorld(q: Queryable, worldId: number): Promise<number> {
  for (const table of ['orders', 'founders', 'companies', 'ticks', 'snapshots', 'rebalances']) await q.query(`delete from game.${table} where world_id = $1`, [worldId]);
  await dropRecords(q, worldId);
  return (await q.query<{ version: number }>('select version from game.worlds where id = $1', [worldId]))[0].version;
}
export async function openWeek(q: Queryable, worldId: number, number: number, times: { cutoffAt: Date; resolvesAt: Date }): Promise<void> {
  await q.query('insert into game.ticks (world_id, number, cutoff_at, resolves_at) values ($1, $2, $3, $4)', [worldId, number, times.cutoffAt, times.resolvesAt]);
}

/** Puts a copy in the place of the world. `keep` gives today's accounts the companies they had in it; otherwise everybody goes to the join page and orders that wait are cancelled. */
export async function restoreCopy(q: Queryable, worldId: number, name: string, players: 'keep' | 'detach', at: Date): Promise<Ties> {
  const p = await unpack(q, worldId, name), info = (await copyInfo(q, worldId, name))!, ties = await tiesOf(q, worldId, p), times = await openTimes(q, worldId, at);
  await carryReserves(q, worldId, p.world.tick);
  await detachPlayers(q, worldId, 'drop');
  // The files of the weeks that are played again are written over, so what was known of them goes too; those of earlier weeks stay.
  const version = await clearWorld(q, worldId);
  await q.query('update game.worlds set tick = $2, version = $3, schema_no = $4, state = $5::json, hash = $6, engine_sha = $7 where id = $1', [worldId, p.world.tick, version + 1, p.world.schema, p.world.text, p.world.hash, p.world.engineSha]);
  for (const table of ['companies', 'founders', 'ticks'] as const) await put(q, table, worldId, p[table]);
  // Nobody is there to take an order back, and the company's player has not asked for anything.
  await put(q, 'orders', worldId, players === 'keep' ? p.orders : p.orders.map((o) => (o.status === 'queued' ? { ...o, status: 'cancelled' } : o)));
  await openWeek(q, worldId, p.world.tick + 1, times);
  if (p.rebalance) await startRebalance(q, worldId, p.rebalance.plan, p.rebalance.weeks, p.rebalance.done);
  if (players === 'keep') {
    const kept = new Set([...ties.back, ...ties.waiting]), rows = p.accounts.filter((a) => kept.has(a.id as string)), cols = Object.entries(COLUMNS.accounts).filter(([c]) => c !== 'id');
    // A copy from before there was a column leaves what the account has now. When somebody was last here is true whatever the world is. The week they were last here is one of this world.
    for (const a of rows) { const had = cols.filter(([c]) => a[c] !== undefined); await q.query(
      `update game.accounts set world_id = $2, ${had.map(([c, type], i) => `${c} = ${c === 'last_seen_at' ? `greatest(last_seen_at, $${i + 3}::text::${type})` : `$${i + 3}::text::${type}`}`).join(', ')} where id = $1::uuid`,
      [a.id, worldId, ...had.map(([c]) => a[c])]); }
  }
  // An older save is brought up to date here, and written so.
  const { state, saved } = await readWorld(q, worldId);
  if (p.world.schema !== SAVE_SCHEMA) { await recallAccounts(q, worldId, state); await writeWorld(q, state, saved); }
  else if (worldHash(state) !== info.worldHash) throw new Error(`The copy ${name} gives another world than the one it was made of`);
  if (players === 'keep' && ties.back.some((id) => !humansOf(state).some((c) => c.founder!.id === p.accounts.find((a) => a.id === id)!.founder_id))) throw new Error('An account would play a company that is not there');
  return ties;
}
