-- Joining while a week is being resolved. The request waits on the account, which keeps the name from everybody else, and the tick job
-- founds the company in the transaction that publishes the week. Who has no company and a name here is waiting, in `world_id`.
alter table game.accounts
  add column join_name     text,                            -- the name as the company will have it
  add column join_asked_at timestamptz,                     -- companies open in this order, then by account id
  add check ((join_name is null) = (join_asked_at is null)),
  add check (join_name is null or (world_id is not null and founder_id is null));
