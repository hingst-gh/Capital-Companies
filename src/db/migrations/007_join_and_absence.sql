-- Joining a world, the limit on wipes, and staying away. Ticks rather than times: the rules count weeks of the game, and after an outage the
-- two differ.
alter table game.accounts
  add column joined_at      timestamptz,                    -- when they founded their first company here; a wipe does not change it
  add column last_wipe_tick integer,                        -- the world's tick when they last wiped everything; the next wipe is counted from it
  add column last_seen_tick integer,                        -- the world's tick when they were last here
  add column away           boolean not null default false; -- away for long, with a company that cannot be frozen and goes on without them
