-- Who signs in, apart from who they play. An account keeps its id for good; the founder it plays can be replaced (a complete wipe gives
-- it a new one), so nothing here is keyed by founder. How a person proves who they are is not kept here either.
-- The link to the company is the founder's own `company_id`. A copy of it here could go stale, and a foreign key on it would need a unique key on
-- founders that has `company_id` in it: the tick job's upsert then locks founders against new orders, and the two can deadlock.
create table game.accounts (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),   -- the day they joined; a wipe does not change it
  world_id      integer,
  founder_id    text,                                 -- null before they join a world, and between a wipe and a new start
  last_wipe_at  timestamptz,
  wipe_count    integer not null default 0 check (wipe_count >= 0),
  welcome_until integer,                              -- the tick the newcomer's boost ends at
  boost_used    json not null default '{}',
  last_seen_at  timestamptz,                          -- to freeze the company of a player who stays away; accurate to a few minutes
  unique (world_id, founder_id),                      -- no two people play one founder
  foreign key (world_id, founder_id) references game.founders on delete set null (founder_id),
  check (founder_id is null or world_id is not null),
  check ((wipe_count = 0) = (last_wipe_at is null))
);
