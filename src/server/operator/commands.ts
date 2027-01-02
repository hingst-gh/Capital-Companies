/**
 * What the operator can do to a world, for playtests: keep and put back copies, send every player back to the join page, begin anew. Only
 * `main.ts` beside this file calls it, from a command line. Nothing that answers HTTP may import this folder (`tests/operator.test.ts`).
 *
 * A command that changes a world shows what it would do and stops. With `confirm`, the world's name, it does it: in one transaction that
 * holds the lock the tick job takes, after keeping a copy that undoes it, and only if the world that comes out is sound.
 */
import { fillReserves, recallAccounts } from '../../db/accounts.ts';
import type { Db, Queryable } from '../../db/client.ts';
import { K } from '../../data/constants.ts';
import { KEEP_WEEKS, lastRecords } from '../../db/records.ts';
import { lockNames, WORLD_LOCK } from '../../db/ticks.ts';
import { readWorld, writeWorld } from '../../db/worldRows.ts';
import { assertCapitalConserved } from '../../engine/capital.ts';
import { assertSound } from '../../engine/guard.ts';
import { cloneWorld, companiesOf, humansOf } from '../../engine/realm.ts';
import type { GameState } from '../../engine/state.ts';
import { RECIPES } from '../../data/recipes.ts';
import type { ProductId } from '../../data/recipes.ts';
import { buildReport, reportJson, reportText } from '../../ops/report.ts';
import { loadRules } from '../../ops/rules.ts';
import { dropRebalance, emptyPlan, planRebalance, rebalanceOf, rebalanceStep, seedOf, startRebalance } from '../tick/rebalance.ts';
import type { RebalancePlan } from '../tick/rebalance.ts';
import { carryReserves, clearWorld, copyInfo, detachPlayers, listCopies, lookAtCopy, openTimes, openWeek, restoreCopy, saveCopy, worldHash, worldOfCopy } from './copies.ts';
import type { CopyInfo } from './copies.ts';
import { restartEconomy } from './economy.ts';
import { listedFinds, playersHold, removePlayers } from './players.ts';
import { settingOf, tryOut } from './trial.ts';
import { BAD_DICE, BAD_SEED, grownWorld, growRefusal } from '../starter.ts';

/** The command was not carried out, and nothing has changed. The message is for the operator. */
export class Refused extends Error {}
export type Command =
  | { do: 'copy save' | 'copy delete'; name: string } | { do: 'copy list' | 'log' }
  | { do: 'copy restore'; name: string; /** What becomes of today's players. Left out, both answers are shown and nothing is done. */ players?: 'keep' | 'detach' }
  | { do: 'reset players' } | { do: 'reset world'; seed?: number; /** The seed is the secret one of `WORLD_SEED`. */ secret?: boolean; /** Where the dice start: the secret number of `WORLD_DICE`. */ dice?: number; /** Weeks the new world is played forward without players. */ grow?: number } | { do: 'name'; name: string }
  | { do: 'rebalance'; /** Weeks to spread it over. */ over?: number; seed?: number; /** Weeks the report looks ahead. */ weeks?: number; all?: boolean } | { do: 'rebalance stop' }
  | { do: 'reset economy'; seed?: number; weeks?: number; all?: boolean }
  | { do: 'report'; /** The last weeks to look at. All that are kept, if left out. */ weeks?: number; /** As data, with everything in it. */ json?: boolean; /** The private thresholds (`WATCH_RULES`), as text. */ rules?: string }
  | { do: 'compare'; /** A copy to start from. Without one, the world as it is now. */ name?: string; weeks?: number; with?: 'rebalance' | 'reset economy'; over?: number; seed?: number; set?: string[]; all?: boolean };
export interface Options { worldId: number; /** The name of the world that is to change. Without it, nothing changes. */ confirm?: string; now?: () => Date; /** The seed in `WORLD_SEED`, tried when the seed of a world is looked for. It may be that of another world. */ mapSeed?: number }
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
interface Plan { lines: string[]; apply: (q: Queryable) => Promise<string[]>; /** For a dry run alone: who gains and who loses. It takes a while, so it is made once the database is let go. */ report?: () => string; /** There is nothing to do. */ nothing?: boolean }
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
  if (confirm === undefined) {
    const { name, lines, report, nothing, closed } = await db.tx(async (q) => {
      await q.query('set transaction isolation level repeatable read, read only'); // the database itself sees to it that nothing changes
      const name = await nameOfWorld(q, worldId), p = await plan(q, now()), [closed] = await q.query(`select 1 from game.ticks where world_id = $1 and status = 'closed'`, [worldId]);
      return { name, closed, ...p };
    });
    return { done: false, text: [`${command}, world "${name}": this is what it would do. Nothing has changed.`, ...lines, ...(closed ? [BUSY + '.'] : []), ...(report ? ['', report(), ''] : []), ...(nothing ? [] : [`To do it: add --confirm ${name}`])].join('\n') };
  }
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
          `Players: ${many(hold.companies, 'company', 'companies')} of people and their founders go (${hold.frozen} frozen, ${hold.listed} listed). ${many(playing, 'account')} go to the join page as if new, with no wipe counted; sign-ins stay, and so does what each has drawn from their grant reserve. ${many(waiting, 'person', 'people')} who wait for a company still get it, under the name they asked for.`,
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
          await carryReserves(r, worldId);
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

function resetWorld(worldId: number, { seed: given, secret = false, dice, grow = 0 }: Extract<Command, { do: 'reset world' }>): Change {
  const seed = given ?? worldId;
  // What is said here is printed and kept in the log, so the seed itself is never in it.
  const from = secret ? 'the secret seed in WORLD_SEED' : given !== undefined ? 'the seed that was given' : "the world's number as its seed, so its map is public knowledge (WORLD_SEED keeps it secret)";
  if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff) throw new Refused(secret ? BAD_SEED : '--seed takes a whole number from 1 to 4294967295');
  if (dice !== undefined && (!Number.isInteger(dice) || dice < 1 || dice > 0xffffffff)) throw new Refused(BAD_DICE);
  const refused = growRefusal(grow);
  if (refused !== null) throw new Refused(refused);
  const fresh = grownWorld(seed, grow, dice ?? null); // before the world's lock is taken, as it can take a while
  return {
    plan: async (q, at) => {
      const { state } = await readWorld(q, worldId), { playing, waiting } = await accountsIn(q, worldId), orders = await ordersWaiting(q, worldId);
      return {
        lines: [
          `Goes: everything in the world, ${worldLine(state)}, with ${many(orders, 'waiting order')} and the record of past ones.`, `Comes: a new world from today's settings and ${from}${dice === undefined ? '' : ', with its dice from the secret number in WORLD_DICE'}${grow ? `, played ${many(grow, 'week')} forward without players` : ''}: ${worldLine(fresh)}.`,
          `${many(playing + waiting, 'account')} go to the join page as if new (${waiting} of them waited for a company and have to ask again). Sign-ins, sessions and passkeys stay. Every account starts with a full grant reserve.`, `The week that is open now keeps its times and becomes week ${fresh.tick + 1}.`,
        ],
        apply: async (r) => {
          const times = await openTimes(r, worldId, at);
          await detachPlayers(r, worldId, 'drop');
          await fillReserves(r, worldId);
          const version = await clearWorld(r, worldId);
          await writeWorld(r, fresh, { worldId, version, world: '', companies: {}, founders: {} });
          await r.query('update game.worlds set engine_sha = null where id = $1', [worldId]);
          await openWeek(r, worldId, fresh.tick + 1, times);
          return [];
        },
      };
    },
  };
}

const WEEKS = 12;
function whole(what: string, n: number, least: number, most: number): number {
  if (!Number.isInteger(n) || n < least || n > most) throw new Refused(`${what} takes a whole number from ${least} to ${most}`);
  return n;
}
/** The seed of the world's map: what was given, or else found out. Without a `WORLD_DICE` the dice of the first company stand at the seed until it searches for land, which the one nobody plays never does. With one, only `WORLD_SEED` tells it. Logs from before the seed was left out of them say it too. */
async function seedFor(q: Queryable, worldId: number, w: GameState, given?: number, hint?: number): Promise<number | null> {
  if (given !== undefined) { if (seedOf(w, [given]) !== given) throw new Refused(`This world was not made from the seed that was given: its cities lie elsewhere`); return given; }
  const logs = await q.query<{ summary: string }>(`select summary from game.operator_log where world_id = $1 and command = 'reset world' order by id desc`, [worldId]);
  return seedOf(w, [...logs.flatMap((l) => { const m = /today's settings, seed (\d+)/.exec(l.summary); return m ? [Number(m[1])] : []; }), ...(hint === undefined ? [] : [hint]), w.rng, worldId]);
}
const signed = (n: number, digits = 1): string => `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
const names = (ids: string[]): string => ids.map((id) => RECIPES[id as ProductId].name).join(', ');
function planLines(w: GameState, p: RebalancePlan): string[] {
  const out: string[] = [];
  if (p.people) out.push(`People: ${p.people.map((f, i) => `${['general', 'skilled', 'degreed'][i]} ${signed(100 * (f - 1))}`).join(', ')}, and jobs at other employers with them.`);
  if (p.jobs) { const n = total(p.jobs.flat()); out.push(`Jobs at other employers: ${n > 0 ? '+' : ''}${n.toLocaleString('en-US')} on ${total(w.otherJobs!.flat()).toLocaleString('en-US')}.`); }
  p.cities?.forEach((to, i) => {
    const c = w.cities![i], parts = Object.entries(to.districts).map(([id, d]) => { const has = c.districts?.[id as 'downtown']; return `${id} ${has ? `${has.area.toLocaleString('en-US')} > ` : 'new, '}${d.area.toLocaleString('en-US')} units at ${has ? `${usd(has.base)} > ` : ''}${usd(d.base)}`; });
    if (to.wageIndex !== undefined) parts.unshift(`wage index ${c.wageIndex} > ${to.wageIndex}`);
    if (parts.length) out.push(`${c.name}: ${parts.join('; ')}.`);
  });
  if (p.ground) out.push(`Ground, size against today: ${Object.entries(p.ground).map(([id, f]) => `${names([id])} ${signed(100 * (f! - 1))}`).join(', ')}.`);
  if (p.sites) out.push(`Sites of computer-run companies: ${Object.entries(p.sites).map(([id, s]) => `${names([id])} ${s!.from.toLocaleString('en-US')} > ${s!.to.toLocaleString('en-US')}`).join(', ')}. The investors pay for new ones.`);
  if (p.asks) out.push(`What computer-run companies ask is worked out again for ${p.asks.length} products: ${names(p.asks)}.`);
  if (p.pressure) out.push(`Held at last week's price for now, and let go over about ten weeks: ${names(Object.keys(p.pressure))}.`);
  return out;
}
/** Why what a new world opens with is left out. `tried`: there is a seed in `WORLD_SEED`, and it did not fit. */
const noSeed = (tried: boolean): string => `${tried ? 'The number in WORLD_SEED is not the seed of this world\'s map, and the seed was not found otherwise' : 'The seed of this world was not found'}, so what a new world opens with could not be looked at. Give it with --seed, or have it in WORLD_SEED.`;
function rebalance({ worldId, mapSeed }: Options, { over = 4, seed, weeks = Math.max(WEEKS, over), all }: Extract<Command, { do: 'rebalance' }>): Change {
  whole('--over', over, 1, 52); whole('--weeks', weeks, 1, 104);
  return {
    plan: async (q) => {
      const { state } = await readWorld(q, worldId), running = await rebalanceOf(q, worldId);
      if (running) throw new Refused(`A rebalance is under way: ${running.done} of ${running.weeks} steps are done. Wait for it, or end it with "rebalance stop"`);
      const from = await seedFor(q, worldId, state, seed, mapSeed), plan = planRebalance(state, from), note = from === null ? [noSeed(mapSeed !== undefined)] : [];
      if (emptyPlan(plan)) return { lines: ['Nothing to do: what this world has saved is what today\'s settings give.', ...note], nothing: true, apply: () => { throw new Refused('There is nothing to rebalance. Nothing has changed'); } };
      const trial = cloneWorld(state);
      for (let k = 1; k <= over; k++) { rebalanceStep(trial, plan, k, over); assertSound(trial); }
      return {
        lines: [...planLines(state, plan), ...note, `In ${many(over, 'step')}, each just before a week is resolved, from week ${state.tick + 1}. The world itself is as it was until then.`, 'Players keep everything. Buildings keep the value in the books that was paid for them, and land, loans and bonds their terms.'],
        report: () => tryOut(state, { weeks, all, with: { do: 'rebalance', over, seed: from, plan } }),
        apply: async (r) => { await startRebalance(r, worldId, plan, over); return []; },
      };
    },
  };
}
const stopRebalance = (worldId: number): Change => ({
  plan: async (q) => {
    const r = await rebalanceOf(q, worldId);
    if (!r) throw new Refused('No rebalance is under way');
    return { lines: [`The rebalance ends after ${r.done} of ${many(r.weeks, 'step')}. What those changed stays.`], apply: async (x) => { await dropRebalance(x, worldId); return []; } };
  },
});

function resetEconomy({ worldId, mapSeed }: Options, { seed, weeks = WEEKS, all }: Extract<Command, { do: 'reset economy' }>): Change {
  whole('--weeks', weeks, 1, 104);
  return {
    plan: async (q) => {
      const { state, saved } = await readWorld(q, worldId), from = await seedFor(q, worldId, state, seed, mapSeed), before = cloneWorld(state), running = await rebalanceOf(q, worldId), hold = playersHold(state), orders = await ordersWaiting(q, worldId);
      const o = restartEconomy(state, from), { paid } = o;
      assertSound(state);
      return {
        lines: [
          `Goes: ${many(o.gone, 'computer-run company', 'computer-run companies')} with buildings, stock, shares and bonds, ${many(o.lanes, 'freight lane')} and ${many(o.terminals, 'port or airfield', 'ports and airfields')}.`, `Comes: ${many(o.come, 'new one')}, sized for what players do not make themselves, with ${usd(o.started)} from the investors.`,
          `Shares and bonds of the old ones are paid at their last price: ${usd(paid.founders)} to founders, ${usd(paid.companies)} to players' companies, ${usd(paid.government)} to the government for founders who went away, ${usd(paid.outside)} to people outside. The investors bring this money in and book it as a loss, with ${usd(o.writtenOff)} they had paid for their own.`,
          `Cash of the old ones: ${usd(o.lenders)} to lenders, ${usd(o.taxes)} in taxes, ${usd(o.left)} out of the game with the investors.${o.poolTopUp ? ` The investors bring their cash up to what a new world has: ${usd(o.poolTopUp)}.` : ''}`,
          `Prices, wages and freight start as in a new world. ${from === null ? noSeed(mapSeed !== undefined) + ' People stay where they are.' : `${o.moved.toLocaleString('en-US')} people move so that cities are as they opened; ${Math.round(before.popExtra ?? 0).toLocaleString('en-US')} who came for players' companies stay.`}`,
          `Players keep their ${many(hold.companies, 'company', 'companies')} (${hold.frozen} frozen, which stay so), cash, ${many(hold.buildings, 'building')}, land, finds, skills, debts and lanes. What investors, the government and people outside hold in them stays, and so do ${usd(hold.absenceLoans)} lent while players were away.`,
          `${many(orders, 'order')} that wait stay. One that buys or sells shares or bonds of an old company is refused when its week comes.`, 'How hard the ground was worked, and finds on the public list, stay: players\' mines depend on them.',
          ...(running ? [`The rebalance that is under way ends after ${running.done} of ${many(running.weeks, 'step')}: new companies and prices are of today's settings already.`] : []),
        ],
        report: () => tryOut(before, { weeks, all, with: { do: 'reset economy', seed: from } }),
        apply: async (r) => { await dropRebalance(r, worldId); await recallAccounts(r, worldId, state); await writeWorld(r, state, saved); return []; },
      };
    },
  };
}

/** The health and exploit report on the weeks that are on record. Changes nothing. */
async function report(db: Db, worldId: number, { weeks = KEEP_WEEKS, json, rules }: Extract<Command, { do: 'report' }>): Promise<Outcome> {
  whole('--weeks', weeks, 1, KEEP_WEEKS);
  await nameOfWorld(db, worldId);
  const records = await lastRecords(db, worldId, weeks);
  if (!records.length) throw new Refused('No week of this world is on record yet. Each one is, once it has been resolved');
  const made = buildReport(records, loadRules(rules));
  return { done: false, text: json ? reportJson(made) : reportText(made) };
}

/** Runs the world, or a copy, twice in memory. Changes nothing, and needs no confirmation. */
async function compare(db: Db, { worldId, mapSeed }: Options, c: Extract<Command, { do: 'compare' }>): Promise<Outcome> {
  const over = whole('--over', c.over ?? 4, 1, 52), weeks = whole('--weeks', c.weeks ?? Math.max(WEEKS, c.with === 'rebalance' ? over : 0), 1, 104), settings = (c.set ?? []).map((text) => { const s = settingOf(text); if (typeof s === 'string') throw new Refused(s); return s; });
  if (!c.with && !settings.length) throw new Refused('Say what to compare: --with rebalance, --with reset-economy, or --set K.<name>=<number>');
  const { w, seed, running, name } = await db.tx(async (q) => {
    await q.query('set transaction isolation level repeatable read, read only');
    const name = await nameOfWorld(q, worldId);
    if (c.name !== undefined) await needCopy(q, worldId, c.name);
    const w = c.name === undefined ? (await readWorld(q, worldId)).state : await worldOfCopy(q, worldId, c.name);
    return { w, name, seed: c.with ? await seedFor(q, worldId, w, c.seed, mapSeed) : null, running: c.name === undefined && await rebalanceOf(q, worldId) };
  });
  return { done: false, text: [
    `Compared from ${c.name === undefined ? `world "${name}"` : `copy "${c.name}"`}, ${worldLine(w)}. Nothing is written.`, ...settings.map((s) => `With ${s.text}.`),
    ...(c.with ? [`With ${c.with}${c.with === 'rebalance' ? ` over ${many(over, 'week')}` : ''}.`] : []), ...(c.with && seed === null ? [noSeed(mapSeed !== undefined)] : []), ...(running ? ['A rebalance is under way in this world. Neither run takes its steps.'] : []), '',
    tryOut(w, { weeks, all: c.all, settings, with: c.with === 'rebalance' ? { do: c.with, over, seed } : c.with && { do: c.with, seed } }),
  ].join('\n') };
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
    case 'reset world': return change(db, c.do, resetWorld(worldId, c), o);
    case 'reset economy': return change(db, c.do, resetEconomy(o, c), o);
    case 'rebalance': return change(db, c.do, rebalance(o, c), o);
    case 'rebalance stop': return change(db, c.do, stopRebalance(worldId), o);
    case 'report': return report(db, worldId, c);
    case 'compare': return compare(db, o, c);
    case 'name': {
      if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(c.name)) throw new Refused('A world is named with 2 to 40 small letters, digits and hyphens');
      return change(db, c.do, { keepsWorld: true, plan: async (q) => ({
        lines: [`The world "${await nameOfWorld(q, worldId)}" is called "${c.name}" from now on. Players never see it.`],
        apply: async (r) => { await r.query('update game.worlds set name = $2 where id = $1', [worldId, c.name]); return []; },
      }) }, o);
    }
  }
}
