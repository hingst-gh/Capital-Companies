/**
 * What the operator can do to a world, for playtests: keep and put back copies, send every player back to the join page, begin anew. Only
 * `main.ts` beside this file calls it, from a command line. Nothing that answers HTTP may import this folder (`tests/operator.test.ts`).
 *
 * A command that changes a world shows what it would do and stops. With `confirm`, the world's name, it does it: in one transaction that
 * holds the lock the tick job takes, after keeping a copy that undoes it, and only if the world that comes out is sound.
 */
import type { Db, Queryable } from '../../db/client.ts';
import { K } from '../../data/constants.ts';
import { lockNames, WORLD_LOCK } from '../../db/ticks.ts';
import { readWorld, writeWorld } from '../../db/worldRows.ts';
import { assertCapitalConserved } from '../../engine/capital.ts';
import { assertSound } from '../../engine/guard.ts';
import { companiesOf, humansOf } from '../../engine/realm.ts';
import type { GameState } from '../../engine/state.ts';
import { newWorld } from '../../engine/world.ts';
import { clearWorld, copyInfo, detachPlayers, listCopies, lookAtCopy, openTimes, openWeek, restoreCopy, saveCopy, worldHash } from './copies.ts';
import type { CopyInfo } from './copies.ts';
import { listedFinds, playersHold, removePlayers } from './players.ts';

/** The command was not carried out, and nothing has changed. The message is for the operator. */
export class Refused extends Error {}
export type Command =
  | { do: 'copy save' | 'copy delete'; name: string } | { do: 'copy list' | 'log' }
  | { do: 'copy restore'; name: string; /** What becomes of today's players. Left out, both answers are shown and nothing is done. */ players?: 'keep' | 'detach' }
  | { do: 'reset players' } | { do: 'reset world'; seed?: number } | { do: 'name'; name: string };
export interface Options { worldId: number; /** The name of the world that is to change. Without it, nothing changes. */ confirm?: string; now?: () => Date }
export interface Outcome { /** Whether anything was changed. */ done: boolean; text: string; /** The copy that undoes it. */ copy?: string; /** The world's hash afterwards. */ hash?: string }

const usd = (cents: number): string => `${cents < 0 ? '-' : ''}$${Math.round(Math.abs(cents) / 100).toLocaleString('en-US')}`;
const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
const total = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const size = (bytes: number): string => (bytes < 1e5 ? `${(bytes / 1e3).toFixed(1)} kB` : `${(bytes / 1e6).toFixed(2)} MB`);
const worldLine = (w: GameState): string => `week ${w.tick}, ${many(companiesOf(w).length, 'company', 'companies')} (${humansOf(w).length} of people), ${usd(total(companiesOf(w).map((c) => c.ledger.cash)))} at companies, ${usd(total(humansOf(w).map((c) => c.personal.cash)))} with founders`;

async function nameOfWorld(q: Queryable, worldId: number): Promise<string> {
  const [w] = await q.query<{ name: string }>(`select coalesce(name, 'world-' || id) as name from game.worlds where id = $1`, [worldId]);
  if (!w) throw new Refused(`There is no world ${worldId}`);
  return w.name;
}
/** How long a week can be closed with nobody at work on it before the tick job must have died. */
const BROKEN_OFF_MS = 10 * 60_000;
const BUSY = 'A week is being resolved. Try again when it is published';
/**
 * Takes the world for this transaction, or refuses when the tick job has it or is about to. The rows of the weeks come first, as with trades
 * (`betweenWeeks`): a trade that is under way is waited for, and the next ones and the tick job wait for this.
 */
async function takeWorld(q: Queryable, worldId: number, at: Date): Promise<void> {
  const weeks = await q.query<{ status: string; startedAt: Date | null }>(`select status, started_at as "startedAt" from game.ticks where world_id = $1 and status <> 'published' order by number for update`, [worldId]);
  if (weeks.some((t) => t.status === 'closed' && +at - +(t.startedAt ?? 0) < BROKEN_OFF_MS)) throw new Refused(BUSY);
  const [{ mine }] = await q.query<{ mine: boolean }>('select pg_try_advisory_xact_lock($1::int, $2::int) as mine', [WORLD_LOCK, worldId]);
  if (!mine) throw new Refused(BUSY);
  await lockNames(q, worldId);
  await q.query('select 1 from game.accounts where world_id = $1 order by id for update', [worldId]);
}

/** What a command would do. `lines` say so; `apply` does it and adds what there is to say afterwards. Both are made from the same reading of the world. */
interface Plan { lines: string[]; apply: (q: Queryable) => Promise<string[]> }
interface Change {
  plan: (q: Queryable, at: Date) => Promise<Plan>;
  /** The world stays as it is, so there is nothing to undo. */
  keepsWorld?: boolean;
}

async function freeCopyName(q: Queryable, worldId: number, command: string, at: Date): Promise<string> {
  const stem = `auto-${at.toISOString().slice(0, 19).replace(/[-:]/g, '').toLowerCase()}-before-${command.replaceAll(' ', '-')}`;
  for (let n = 1; ; n++) { const name = n === 1 ? stem : `${stem}-${n}`; if (!(await copyInfo(q, worldId, name))) return name; }
}
const log = (q: Queryable, worldId: number, at: Date, command: string, tick: number, copy: string | null, lines: string[]): Promise<unknown> =>
  q.query('insert into game.operator_log (at, world_id, command, tick, copy_name, summary) values ($1, $2, $3, $4, $5, $6)', [at, worldId, command, tick, copy, lines.join('\n')]);

async function change(db: Db, command: string, { plan, keepsWorld = false }: Change, { worldId, confirm, now = () => new Date() }: Options): Promise<Outcome> {
  if (confirm === undefined) return db.tx(async (q) => {
    await q.query('set transaction isolation level repeatable read, read only'); // the database itself sees to it that nothing changes
    const name = await nameOfWorld(q, worldId), { lines } = await plan(q, now());
    const [closed] = await q.query(`select 1 from game.ticks where world_id = $1 and status = 'closed'`, [worldId]);
    return { done: false, text: [`${command}, world "${name}": this is what it would do. Nothing has changed.`, ...lines, ...(closed ? [BUSY + '.'] : []), `To do it: add --confirm ${name}`].join('\n') };
  });
  return db.tx(async (q) => {
    const name = await nameOfWorld(q, worldId), at = now();
    if (confirm !== name) throw new Refused(`This world is called "${name}", not "${confirm}". Nothing has changed`);
    await takeWorld(q, worldId, at);
    const [{ tick }] = await q.query<{ tick: number }>('select tick from game.worlds where id = $1', [worldId]);
    const { lines, apply } = await plan(q, at);
    let copy: CopyInfo | undefined;
    if (!keepsWorld) copy = await saveCopy(q, worldId, await freeCopyName(q, worldId, command, at), command, at);
    const said = [...lines, ...await apply(q)];
    // From the rows, as the next week will read it.
    const { state } = await readWorld(q, worldId), hash = worldHash(state);
    assertSound(state);
    assertCapitalConserved(state);
    said.push(`The world is sound: every book balances, and bonds, shares and the investors' money agree to the cent. Now: ${worldLine(state)}. Hash ${hash.slice(0, 16)}.`);
    await log(q, worldId, at, command, tick, copy?.name ?? null, said);
    if (copy) said.push(`Kept before it: copy "${copy.name}", ${size(copy.bytes)}. To undo: copy restore ${copy.name} --keep-players`);
    return { done: true, text: [`${command}, world "${name}": done.`, ...said].join('\n'), ...(copy ? { copy: copy.name } : {}), hash };
  });
}

// --- the commands ------------------------------------------------------------------------------
const COPY_NAME = /^[a-z0-9][a-z0-9._-]{0,59}$/;
function goodName(name: string): string {
  if (!COPY_NAME.test(name)) throw new Refused('A copy is named with small letters, digits, dots, hyphens and underscores, 60 at most');
  if (name.startsWith('auto-')) throw new Refused('Names that begin with auto- are for the copies made before a change');
  return name;
}
const copyLine = (c: CopyInfo): string => `${c.name}: week ${c.tick}, saved ${c.savedAt.toISOString().slice(0, 16)}Z for "${c.reason}", save number ${c.schema}, ${size(c.bytes)} (${size(c.textBytes)} unpacked), engine ${c.engineSha?.slice(0, 7) ?? 'unknown'}, hash ${c.worldHash.slice(0, 16)}`;
async function needCopy(q: Queryable, worldId: number, name: string): Promise<CopyInfo> {
  const c = await copyInfo(q, worldId, name);
  if (!c) throw new Refused(`There is no copy called "${name}"`);
  return c;
}
interface Accounts { playing: number; waiting: number }
async function accountsIn(q: Queryable, worldId: number): Promise<Accounts> {
  return (await q.query<Accounts>('select count(founder_id)::int as playing, count(join_name)::int as waiting from game.accounts where world_id = $1', [worldId]))[0];
}
const ordersWaiting = async (q: Queryable, worldId: number): Promise<number> => (await q.query<{ n: number }>(`select count(*)::int as n from game.orders where world_id = $1 and status = 'queued'`, [worldId]))[0].n;

function restore(name: string, players: 'keep' | 'detach' | undefined, confirmed: boolean, worldId: number): Change {
  return {
    plan: async (q, at) => {
      const c = await needCopy(q, worldId, name), { ties, ...look } = await lookAtCopy(q, worldId, name), { state } = await readWorld(q, worldId), waiting = await ordersWaiting(q, worldId);
      if (confirmed && !players) throw new Refused('Say what becomes of the players: --keep-players or --detach-players. Without --confirm this command shows what each does');
      const keep = `--keep-players: ${many(ties.back.length, 'account')} get back the company they had in the copy${ties.waiting.length ? `, ${ties.waiting.length} go on waiting for one` : ''}; ${ties.out} who play now and had none in it go to the join page; ${many(ties.nobodys, 'company', 'companies')} of people in the copy have no account today and run on by themselves. ${many(look.waitingOrders, 'waiting order')} come back.`;
      const detach = `--detach-players: everybody goes to the join page. The ${many(look.players, 'company', 'companies')} of people in the copy stay in the world with nobody behind them and keep their names: "reset players" afterwards clears them out. Its ${many(look.waitingOrders, 'waiting order')} are cancelled.`;
      return {
        lines: [
          `Goes: the world as it is, ${worldLine(state)}, with ${many(waiting, 'waiting order')}.`, `Comes: ${copyLine(c)}; ${many(look.companies, 'company', 'companies')}, ${look.players} of people.`,
          'The week that is open now keeps its times and becomes the week after the copy. Sign-ins, sessions and passkeys stay as they are today.', ...(players === 'keep' ? [keep] : players === 'detach' ? [detach] : ['What about the players? Choose one:', keep, detach]),
        ],
        apply: async (r) => { await restoreCopy(r, worldId, name, players!, at); return []; },
      };
    },
  };
}

function resetPlayers(worldId: number): Change {
  return {
    plan: async (q) => {
      const { state, saved } = await readWorld(q, worldId), hold = playersHold(state), finds = listedFinds(state), { playing, waiting } = await accountsIn(q, worldId), orders = await ordersWaiting(q, worldId);
      const [{ rejoins }] = await q.query<{ rejoins: number }>(`select count(*)::int as rejoins from game.orders where world_id = $1 and status = 'queued' and source = 'system' and type = 'wakeCompany'`, [worldId]);
      const gone = removePlayers(state), { sharesHeld: s, bondsHeld: b } = hold;
      assertSound(state);
      return {
        lines: [
          `Players: ${many(hold.companies, 'company', 'companies')} of people and their founders go (${hold.frozen} frozen, ${hold.listed} listed). ${many(playing, 'account')} go to the join page as if new, with no wipe counted; sign-ins stay. ${many(waiting, 'person', 'people')} who wait for a company still get it, under the name they asked for.`,
          `Money: founders' own ${usd(hold.personalCash)} and companies' ${usd(hold.companyCash)}. Debts of ${usd(hold.debts)} are paid in the usual order from what each company fetches, and lenders lose the rest. ${usd(gone.personalMoney)} leaves the game with the founders.`,
          `Buildings: ${many(hold.buildings, 'building')} (${usd(hold.buildingsBook)} in the books) and stock of ${usd(hold.stock)} are sold off and gone. Nobody else could run them: a computer-run company builds its own where there is custom.`,
          `Land: ${hold.landUnits.toLocaleString('en-US')} units go back to the cities, ${many(hold.plots, 'empty plot')} among them; the cities pay ${usd(gone.landBuybacks)}. Land prices follow over the next weeks.`,
          `Mines and finds: ${many(hold.mines, 'building')} on a deposit go with what is left in it (${hold.minesNearlyEmpty} nearly empty), and ${many(hold.finds, 'find')} on plots and ${many(hold.surveys, 'survey')} are lost, as in a wipe: handing them out would give the first who join a start nobody else has. ${many(finds, 'find')} on the public list stay. How hard the ground was worked lately stays too.`,
          `Shares of players' companies: investors hold ${usd(s.investors)}, the government ${usd(s.government)}, other players ${usd(s.otherPlayers)} (investors after the handover), people outside ${usd(s.outside)}, at the last price. Each is paid their part of what is left of the company, and its listing ends. The government, which holds them for founders who went away, is paid like the others.`,
          `Bonds of players' companies: investors hold ${usd(b.investors)}, the government ${usd(b.government)}, founders ${usd(b.founders)}, companies ${usd(b.companies)}. They are paid before shareholders, as far as it goes. For its shares and bonds together the government gets ${usd(gone.govPaid)}.`,
          `What players hold of computer-run companies: shares worth ${usd(hold.sharesOfComputers)} and bonds worth ${usd(hold.bondsOfComputers)} of founders, and ${usd(hold.companyBondsOfComputers)} of bonds of their companies. Founders' securities pass to the investors for nothing, so that their cash is not spent on money that leaves the game; the companies' bonds are sold to them. In all their cash moves by ${usd(gone.poolCash)}, and they book ${usd(gone.poolIncome)}.`,
          `Freight: ${many(hold.lanes, 'lane')} and ${many(hold.terminals, 'port or airfield', 'ports and airfields')} close. Freight goes by the public carrier until a computer-run carrier fills the gap, which it looks at every quarter.`,
          `Government: ${usd(gone.taxes)} of tax comes in. Of ${usd(hold.absenceLoans)} lent while players were away, ${usd(gone.absenceRepaid)} comes back and ${usd(gone.absenceLost)} is written off: a loan is paid after the bank and before taxes, bondholders and shareholders. Of computer-run companies it holds shares worth ${usd(hold.govOfComputers.shares)} and bonds of ${usd(hold.govOfComputers.bonds)}. It keeps both: it goes on selling the shares to the investors week by week, and the bonds run until they are paid back.`,
          `Orders: ${orders} that wait are cancelled, ${rejoins} of them from players of frozen companies who asked to rejoin. Those carried out stay on record, and so do takeovers, closed bonds and the names of the companies that are gone: no ranking is kept anywhere else.`,
          `Stays: computer-run companies, cities, prices, wages, the calendar. ${many(hold.people, 'person', 'people')} who came for these companies leave, ${Math.round(100 * K.popMaxWeeklyChange)}% of the realm a week at most.`,
          `The world's first place for a person stands empty, as in a new world (${gone.seat}).`,
        ],
        apply: async (r) => {
          await detachPlayers(r, worldId, 'keep');
          await r.query(`update game.orders set status = 'cancelled' where world_id = $1 and status = 'queued'`, [worldId]);
          // `writeWorld` takes a founder who is missing for a mistake, or for a wipe of their account. These are neither.
          const here = new Set(humansOf(state).map((c) => c.founder!.id));
          await writeWorld(r, state, { ...saved, founders: Object.fromEntries(Object.entries(saved.founders).filter(([id]) => here.has(id))) });
          return [];
        },
      };
    },
  };
}

function resetWorld(worldId: number, seed = worldId): Change {
  if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff) throw new Refused('--seed takes a whole number from 1 to 4294967295');
  return {
    plan: async (q, at) => {
      const { state } = await readWorld(q, worldId), { playing, waiting } = await accountsIn(q, worldId), orders = await ordersWaiting(q, worldId), fresh = newWorld(seed);
      return {
        lines: [
          `Goes: everything in the world, ${worldLine(state)}, with ${many(orders, 'waiting order')} and the record of past ones.`, `Comes: a new world from today's settings, seed ${seed}: ${worldLine(fresh)}.`,
          `${many(playing + waiting, 'account')} go to the join page as if new (${waiting} of them waited for a company and have to ask again). Sign-ins, sessions and passkeys stay.`, 'The week that is open now keeps its times and becomes week 1.',
        ],
        apply: async (r) => {
          const times = await openTimes(r, worldId, at);
          await detachPlayers(r, worldId, 'drop');
          const version = await clearWorld(r, worldId);
          await writeWorld(r, fresh, { worldId, version, world: '', companies: {}, founders: {} });
          await r.query('update game.worlds set engine_sha = null where id = $1', [worldId]);
          await openWeek(r, worldId, 1, times);
          return [];
        },
      };
    },
  };
}

/** Carries out a command, or shows what it would do. Throws `Refused` when it may not. */
export async function runCommand(db: Db, c: Command, o: Options): Promise<Outcome> {
  const { worldId, now = () => new Date() } = o;
  switch (c.do) {
    case 'copy list': {
      const copies = await listCopies(db, worldId);
      return { done: false, text: copies.length ? [...copies.map(copyLine), `${many(copies.length, 'copy', 'copies')}, ${size(total(copies.map((x) => x.bytes)))} in all`].join('\n') : 'No copies' };
    }
    case 'log': {
      const rows = await db.query<{ at: Date; command: string; tick: number; copy: string | null; summary: string }>('select at, command, tick, copy_name as copy, summary from game.operator_log where world_id = $1 order by id', [worldId]);
      return { done: false, text: rows.map((r) => `${r.at.toISOString().slice(0, 19)}Z ${r.command}, week ${r.tick}${r.copy ? `, undone by ${r.copy}` : ''}\n  ${r.summary.replaceAll('\n', '\n  ')}`).join('\n') || 'Nothing yet' };
    }
    // Takes nothing away, so it does it at once.
    case 'copy save': {
      goodName(c.name);
      return db.tx(async (q) => {
        const at = now(), name = await nameOfWorld(q, worldId);
        if (o.confirm !== undefined && o.confirm !== name) throw new Refused(`This world is called "${name}", not "${o.confirm}". Nothing has changed`);
        await takeWorld(q, worldId, at);
        if (await copyInfo(q, worldId, c.name)) throw new Refused(`There is a copy called "${c.name}" already`);
        const copy = await saveCopy(q, worldId, c.name, c.do, at);
        await log(q, worldId, at, c.do, copy.tick, copy.name, [copyLine(copy)]);
        return { done: true, text: `Saved ${copyLine(copy)}`, copy: copy.name, hash: copy.worldHash };
      });
    }
    case 'copy delete': return change(db, c.do, { keepsWorld: true, plan: async (q) => ({
      lines: [`Goes, for good: ${copyLine(await needCopy(q, worldId, c.name))}. The world is not touched.`],
      apply: async (r) => { await r.query('delete from game.world_copies where world_id = $1 and name = $2', [worldId, c.name]); return []; },
    }) }, o);
    case 'copy restore': return change(db, c.do, restore(c.name, c.players, o.confirm !== undefined, worldId), o);
    case 'reset players': return change(db, c.do, resetPlayers(worldId), o);
    case 'reset world': return change(db, c.do, resetWorld(worldId, c.seed), o);
    case 'name': {
      if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(c.name)) throw new Refused('A world is named with 2 to 40 small letters, digits and hyphens');
      return change(db, c.do, { keepsWorld: true, plan: async (q) => ({
        lines: [`The world "${await nameOfWorld(q, worldId)}" is called "${c.name}" from now on. Players never see it.`],
        apply: async (r) => { await r.query('update game.worlds set name = $2 where id = $1', [worldId, c.name]); return []; },
      }) }, o);
    }
  }
}
