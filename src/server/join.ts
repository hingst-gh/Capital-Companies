/** How an account comes to play a company. */
import type { Db } from '../db/client.ts';

export type Joined = { ok: true; companyId: string } | { ok: false; code: 'already_playing' | 'no_free_company'; error: string };

/**
 * SEAM: real joining goes here. `joinWorld` will found a new company for the account; until a world can hold more than one person, this gives
 * the account the person's company that is there, if nobody plays it yet. Only the development route `POST /dev/claim` calls it.
 * Asked again by an account that has its company, it changes nothing and says which one that is.
 */
export function joinAccount(db: Db, worldId: number, accountId: string): Promise<Joined> {
  return db.tx(async (q) => {
    const [account] = await q.query<{ worldId: number | null; founderId: string | null }>('select world_id as "worldId", founder_id as "founderId" from game.accounts where id = $1::uuid for update', [accountId]);
    if (!account) throw new Error(`There is no account ${accountId}`);
    if (account.founderId !== null && account.worldId !== worldId) return { ok: false, code: 'already_playing', error: 'You play in another world already' };
    const [mine] = await q.query<{ companyId: string | null }>('select company_id as "companyId" from game.founders where world_id = $1 and id = $2', [worldId, account.founderId]);
    if (mine?.companyId) return { ok: true, companyId: mine.companyId };
    // Two accounts asking at once: the lock on the founder's row makes the second wait, and it then finds the founder taken.
    const [free] = await q.query<{ id: string; companyId: string }>(
      `select f.id, f.company_id as "companyId" from game.founders f join game.companies c on c.world_id = f.world_id and c.id = f.company_id and c.kind = 'human' and c.status = 'active'
       where f.world_id = $1 order by f.id limit 1 for update of f`, [worldId]);
    const [theirs] = free ? await q.query('select 1 from game.accounts where world_id = $1 and founder_id = $2', [worldId, free.id]) : [];
    if (!free || theirs) return { ok: false, code: 'no_free_company', error: 'Somebody plays the company of this world already' };
    await q.query('update game.accounts set world_id = $2, founder_id = $3 where id = $1::uuid', [accountId, worldId, free.id]);
    return { ok: true, companyId: free.companyId };
  });
}
