-- A rebalance that is under way (`src/server/tick/rebalance.ts`): what it changes, and how much of it is done. The operator's command writes
-- it, and the tick job takes one step before each week, in the week's own transaction. The row goes with the last step.
create table game.rebalances (
  world_id   integer primary key references game.worlds (id) on delete cascade,
  plan       json not null,
  weeks      integer not null check (weeks between 1 and 52),
  done       integer not null default 0 check (done >= 0 and done < weeks)
);
