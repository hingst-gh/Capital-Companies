/**
 * The world as database rows: one for what everybody shares, one for each company and one for each founder. Today's `GameState` is
 * still one object with the player as host; this file is the only place that knows how it comes apart and goes back together.
 */
import { createHash } from 'node:crypto';
import { keyOf } from '../engine/credit.ts';
import { checkSchema, upgradeSave } from '../engine/migrate.ts';
import { freezeAll, humansOf, isShared, nameOf, worldOf } from '../engine/realm.ts';
import type { World } from '../engine/realm.ts';
import { SAVE_SCHEMA } from '../engine/state.ts';
import type { GameState } from '../engine/state.ts';
import { packState } from '../engine/tick.ts';
import { keepReserves } from './accounts.ts';
import type { Db, Queryable } from './client.ts';

/** `text` is the state exactly as it is stored; `hash` is its SHA-256. */
interface Row { text: string; hash: string }
export interface CompanyRow extends Row { id: string; founderId: string | null; kind: 'human' | 'computer'; name: string }
export interface FounderRow extends Row { id: string; companyId: string }
export interface WorldRows { world: Row & { tick: number; schema: number }; companies: CompanyRow[]; founders: FounderRow[] }

type Part = Record<string, unknown>;
/** What the world row's text holds. */
interface WorldText {
  /** What the companies share, taken from the host. */
  shared: Part;
  /** The companies in the order the engine keeps them, the host first. */
  companies: string[];
  /**
   * For each company with a founder, the order its fields go back in, those of the world and the founder among them. Order is part
   * of a save: the same world must give the same bytes.
   */
  fields: Record<string, string[]>;
}

/** What belongs to the person and not to the company. Computer-run companies have a `personal` too, but nobody behind it, so it stays with them. */
const isFounders = (k: string): boolean => k === 'founder' || k === 'personal' || k === 'account' || k === 'surveyLimit';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const row = (value: unknown): Row => { const text = JSON.stringify(value); return { text, hash: sha256(text) }; };
const pick = (c: Part, keep: (k: string) => boolean): Part => Object.fromEntries(Object.entries(c).filter(([k]) => keep(k)));
/** Fields without a value are left out of a save. */
const fieldsOf = (c: Part): string[] => Object.keys(c).filter((k) => c[k] !== undefined);

/** The parsed texts of a world's rows, frozen, by company and founder, with the hashes of the texts. */
interface Parts { companies: Map<string, { part: Part; hash: string }>; founders: Map<string, { part: Part; hash: string }> }
/** Whether a part of the state is the very one that was read, and not a copy of it. What was read is frozen, so then it is also unchanged. */
const untouched = (now: Part, was: Part | undefined): boolean => {
  if (!was) return false;
  const keys = fieldsOf(now), old = Object.keys(was);
  return keys.length === old.length && keys.every((k, i) => k === old[i] && now[k] === was[k]);
};

/** Takes a world apart. The state is not changed. With `read`, a row that is still the one that was read keeps its hash and gets no text: nobody has to write it. */
export function toRows(s: GameState, read?: Parts): WorldRows {
  const host = packState(worldOf(s) as GameState);
  const text: WorldText = { shared: pick(host as unknown as Part, isShared), companies: [], fields: {} };
  const companies: CompanyRow[] = [], founders: FounderRow[] = [];
  const rowOf = (part: Part, was: { part: Part; hash: string } | undefined): Row => (was && untouched(part, was.part) ? { text: '', hash: was.hash } : row(part));
  // In the state's own order, not that of `companiesOf`: loading must give back the same list.
  for (const c of [host, ...(host.rivals ?? [])]) {
    const id = keyOf(c), part = c as unknown as Part, human = !c.ai;
    if (!id || (human && !c.founder?.id)) throw new Error(`${nameOf(c)} has no id: bring the world up to date first`);
    if (text.companies.includes(id)) throw new Error(`Two companies have the id ${id}`);
    text.companies.push(id);
    const hosts = c === host, founderId = human ? c.founder!.id : null;
    // The date is the world's. Left out, a week in which nothing happens to a company does not touch its row.
    const dated = !hosts && c.tick === host.tick && Object.keys(part)[0] === 'tick';
    const own = pick(part, (k) => k !== 'rivals' && !(hosts && isShared(k)) && !(human && isFounders(k)) && !(dated && k === 'tick'));
    companies.push({ id, founderId, kind: human ? 'human' : 'computer', name: nameOf(c), ...rowOf(own, read?.companies.get(id)) });
    if (founderId === null) continue;
    text.fields[id] = fieldsOf(part);
    founders.push({ id: founderId, companyId: id, ...rowOf(pick(part, isFounders), read?.founders.get(founderId)) });
  }
  return { world: { tick: host.tick, schema: host.schema ?? 0, ...row(text) }, companies, founders };
}

/** Puts a world back together, brought up to date and with its companies linked to it. Throws `SaveRefused` on a world from a newer version. */
export function fromRows(rows: WorldRows): GameState { return assemble(rows, (r) => JSON.parse(r.text)); }
/** `read` gives the value of a row's text. It may be frozen: the objects made here are new ones over its parts. */
function assemble(rows: WorldRows, read: (r: Row) => unknown): GameState {
  checkSchema({ schema: rows.world.schema }); // before looking at its parts: a newer shape may have others
  const { shared, companies, fields } = read(rows.world) as WorldText;
  const texts = new Map(rows.companies.map((c) => [c.id, c])), people = new Map(rows.founders.map((f) => [f.companyId, f]));
  const [host, ...others] = companies.map((id, i) => {
    const text = texts.get(id);
    if (text === undefined) throw new Error(`The row of company ${id} is missing`);
    const own = { ...(read(text) as Part) };
    if (i > 0 && !Object.hasOwn(own, 'tick')) own.tick = shared.tick;
    if (!fields[id]) return Object.hasOwn(own, 'tick') ? { tick: own.tick, ...own } : own;
    const person = people.get(id);
    if (person === undefined) throw new Error(`The founder of company ${id} is missing`);
    const all: Part = { ...(i === 0 ? shared : {}), ...own, ...(read(person) as Part) };
    return Object.fromEntries(fields[id].map((k) => [k, all[k]]));
  });
  if (Object.hasOwn(host, 'rivals')) host.rivals = others;
  return upgradeSave(host as unknown as GameState);
}

/** What the database held when a world was loaded or saved: hand it back with the next save. */
export interface SavedWorld { worldId: number; version: number; world: string; companies: Record<string, string>; founders: Record<string, string> }
/** What a save wrote: whether the world's state, and which companies and founders. `closed` are the companies that are gone. */
export interface Written { world: boolean; companies: string[]; founders: string[]; closed: string[] }

const hashes = (rows: (Row & { id: string })[]): Record<string, string> => Object.fromEntries(rows.map((r) => [r.id, r.hash]));
const savedAs = (worldId: number, version: number, rows: WorldRows): SavedWorld => ({ worldId, version, world: rows.world.hash, companies: hashes(rows.companies), founders: hashes(rows.founders) });

/** Loads a world. Inside a transaction of the caller's own, use `readWorld`. */
export function loadWorld(db: Db, worldId: number): Promise<{ state: GameState; saved: SavedWorld }> {
  return db.tx(async (q) => {
    await q.query('set transaction isolation level repeatable read, read only'); // every row from the same moment
    return readWorld(q, worldId);
  });
}
/** `loadWorld` in a transaction that is already open. The caller must see to it that nobody saves between the reads. */
export async function readWorld(q: Queryable, worldId: number): Promise<{ state: GameState; saved: SavedWorld }> {
  const rows = await rowsOf(q, worldId, []);
  return { state: fromRows(rows), saved: savedAs(worldId, rows.version, rows) };
}
/** What a program keeps of a world between two readings of it: the frozen value of each row, by the hash of its text. */
export class KeptRows { values = new Map<string, unknown>(); }
/**
 * `readWorld` for who reads the same world again and again: only the rows that are new since the last time are fetched, checked and parsed. All
 * that the state holds below the fields of its companies is frozen and shared with earlier readings, so it is for reading and for `tryOn`, and
 * not for changing. `parts` goes to `writeWorld`.
 */
export async function readKept(q: Queryable, worldId: number, kept: KeptRows): Promise<{ state: GameState; saved: SavedWorld; parts?: Parts }> {
  const had = kept.values, rows = await rowsOf(q, worldId, [...had.keys()]), values = new Map<string, unknown>();
  const read = (r: Row): unknown => { let v = values.get(r.hash); if (v === undefined) values.set(r.hash, v = had.get(r.hash) ?? freezeAll(JSON.parse(r.text))); return v; };
  let state: GameState | undefined;
  // A world from an older version is brought up to date as it is loaded, which changes its parts. It is saved whole the next time.
  if (rows.world.schema === SAVE_SCHEMA) try { state = assemble(rows, read); } catch { /* something had to be filled in: read it the plain way */ }
  if (!state) { kept.values = new Map(); return readWorld(q, worldId); }
  kept.values = values;
  const part = (r: Row): { part: Part; hash: string } => ({ part: read(r) as Part, hash: r.hash });
  return { state, saved: savedAs(worldId, rows.version, rows), parts: { companies: new Map(rows.companies.map((c) => [c.id, part(c)])), founders: new Map(rows.founders.map((f) => [f.id, part(f)])) } };
}
/** The rows of a world. Those whose hash is among `had` come without their text. */
async function rowsOf(q: Queryable, worldId: number, had: string[]): Promise<WorldRows & { version: number }> {
  const text = (t: string): string => `case when ${t}.hash = any($2::text[]) then '' else ${t}.state::text end as text, ${t}.hash`, values = [worldId, had];
  const [world] = await q.query<WorldRows['world'] & { version: number }>(`select w.tick, w.version, w.schema_no as schema, ${text('w')} from game.worlds w where w.id = $1`, values);
  if (!world) throw new Error(`There is no world ${worldId}`);
  const companies = await q.query<CompanyRow>(`select c.id, c.founder_id as "founderId", c.kind, c.name, ${text('c')} from game.companies c where c.world_id = $1 and c.status = 'active' order by c.id`, values);
  const founders = await q.query<FounderRow>(`select f.id, f.company_id as "companyId", ${text('f')} from game.founders f
    join game.companies c on c.world_id = f.world_id and c.id = f.company_id and c.status = 'active' where f.world_id = $1 order by f.id`, values);
  const known = new Set(had);
  for (const [what, r] of [['world', world], ...companies.map((c) => [`company ${c.id}`, c]), ...founders.map((f) => [`founder ${f.id}`, f])] as [string, Row][]) {
    if (!known.has(r.hash) && sha256(r.text) !== r.hash) throw new Error(`World ${worldId}: the row of ${what} does not match its hash`);
  }
  return { world, companies, founders, version: world.version };
}

/** Stores a new world. */
export const createWorld = (db: Db, worldId: number, s: GameState): Promise<{ saved: SavedWorld; written: Written }> => saveWorld(db, s, { worldId, version: 0, world: '', companies: {}, founders: {} });

/**
 * Saves a world in one transaction, writing only the rows that differ from what was loaded. The world's version goes up by one every
 * time. Throws, changing nothing, when somebody else has saved the world since. Use the `saved` it gives back for the next save.
 */
export function saveWorld(db: Db, s: GameState, loaded: SavedWorld): Promise<{ saved: SavedWorld; written: Written }> {
  return db.tx((q) => writeWorld(q, s, loaded));
}
/** `saveWorld` in a transaction that is already open. Who changes a world that people play in calls `recallAccounts` after reading it: the grant reserves go back to the accounts from here. With the `parts` of `readKept`, companies and founders nobody has touched are not worked through either. */
export async function writeWorld(q: Queryable, s: GameState, loaded: SavedWorld, parts?: Parts): Promise<{ saved: SavedWorld; written: Written }> {
  const rows = toRows(s, parts), { world } = rows, { worldId } = loaded, version = loaded.version + 1;
  const differs = (was: Record<string, string>) => (r: Row & { id: string }): boolean => !Object.hasOwn(was, r.id) || was[r.id] !== r.hash;
  const companies = rows.companies.filter(differs(loaded.companies)), founders = rows.founders.filter(differs(loaded.founders));
  const here = savedAs(worldId, version, rows), closed = Object.keys(loaded.companies).filter((id) => !Object.hasOwn(here.companies, id));
  // A founder outlives every company. Only a complete wipe of the account ends one, and puts another in the same person's hands.
  const wiped = Object.keys(loaded.founders).filter((id) => !Object.hasOwn(here.founders, id)).map((id) => {
    const c = humansOf(worldOf(s)).find((x) => x.founder?.replaces === id), next = c?.founder;
    if (!next) throw new Error(`Founder ${id} is no longer in the world: a founder outlives every company`);
    return { from: id, to: next.id, welcome: next.welcomeUntil ?? null, tick: c.account?.lastWipeTick ?? null };
  });

  const values = [worldId, world.tick, version, world.schema, world.hash === loaded.world ? null : world.text, world.hash];
  const [done] = loaded.version === 0
    ? await q.query('insert into game.worlds (id, tick, version, schema_no, state, hash) values ($1, $2, $3, $4, $5::json, $6) on conflict do nothing returning id', values)
    : await q.query('update game.worlds set tick = $2, version = $3, schema_no = $4, state = coalesce($5::json, state), hash = $6 where id = $1 and version = $3 - 1 returning id', values);
  if (!done) throw new Error(loaded.version === 0 ? `There is already a world ${worldId}` : `World ${worldId} has changed since it was loaded`);

  // Closed companies first: a new one may take over a name.
  if (closed.length) await q.query(`update game.companies set status = 'closed', version = version + 1 where world_id = $1 and id = any($2::text[])`, [worldId, closed]);
  const column = <T>(of: T[], key: keyof T): unknown[] => of.map((r) => r[key]);
  if (companies.length) {
    // Then the old names of people's companies that have a new one: the rows are written one by one, and one may get the name another is about to give up.
    await q.query(
      `update game.companies c set name = chr(1) || c.id from unnest($2::text[], $3::text[]) as r (id, name)
       where c.world_id = $1 and c.id = r.id and c.kind = 'human' and c.status = 'active' and c.name <> r.name`,
      [worldId, column(companies, 'id'), column(companies, 'name')],
    );
    await q.query(
      `insert into game.companies (world_id, id, founder_id, kind, name, state, hash)
       select $1::int, r.id, r.founder_id, r.kind, r.name, r.state::json, r.hash
       from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[]) as r (id, founder_id, kind, name, state, hash)
       on conflict (world_id, id) do update set founder_id = excluded.founder_id, kind = excluded.kind, name = excluded.name, status = 'active',
         version = companies.version + 1, state = excluded.state, hash = excluded.hash`,
      [worldId, ...(['id', 'founderId', 'kind', 'name', 'text', 'hash'] as const).map((k) => column(companies, k))],
    );
  }
  if (founders.length) {
    await q.query(
      `insert into game.founders (world_id, id, company_id, state, hash)
       select $1::int, r.id, r.company_id, r.state::json, r.hash
       from unnest($2::text[], $3::text[], $4::text[], $5::text[]) as r (id, company_id, state, hash)
       on conflict (world_id, id) do update set company_id = excluded.company_id, version = founders.version + 1, state = excluded.state, hash = excluded.hash`,
      [worldId, ...(['id', 'companyId', 'text', 'hash'] as const).map((k) => column(founders, k))],
    );
  }
  // The rows of the old founder and company stay, for the orders and records that name them.
  for (const { from, to, welcome, tick } of wiped) {
    await q.query('update game.accounts set founder_id = $3, wipe_count = wipe_count + 1, last_wipe_at = now(), last_wipe_tick = $5, welcome_until = $4, boost_used = \'{}\' where world_id = $1 and founder_id = $2', [worldId, from, to, welcome, tick]);
  }
  // After that, as a wipe draws on the reserve for the new founder.
  const wrote = new Set(founders.map((f) => f.id));
  await keepReserves(q, worldId, humansOf(worldOf(s)).filter((c) => wrote.has(c.founder!.id)));
  return { saved: here, written: { world: world.hash !== loaded.world, companies: companies.map((c) => c.id), founders: founders.map((f) => f.id), closed } };
}
