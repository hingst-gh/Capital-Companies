-- What was drawn from the reserve an account's restart grants come from: cents it lacked and cents drawn lately, at a tick of its world
-- (`GrantRecord` in `src/engine/grants.ts`). It belongs to the person, so it stays when they wipe, when the operator empties the world and when they
-- join again as another founder. Null: nothing was drawn, or nothing is written down here yet and the world's own record counts.
alter table game.accounts add column grant_reserve jsonb check (jsonb_typeof(grant_reserve) = 'object');
-- The server forgot the records until now. Who has a grant in their company drew at least that, in the week the company was started.
update game.accounts a
  set grant_reserve = coalesce((f.state->'account'->'grants')::jsonb,
    jsonb_build_object('missing', f.state->'founder'->'run'->'grant', 'recent', f.state->'founder'->'run'->'grant', 'tick', f.state->'founder'->'run'->'startTick'))
  from game.founders f
  where f.world_id = a.world_id and f.id = a.founder_id and (f.state->'account'->'grants' is not null or (f.state->'founder'->'run'->>'grant')::bigint > 0);
