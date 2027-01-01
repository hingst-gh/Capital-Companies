-- For the operator's report (`npm run operator -- report`). No player's request ever reads these tables.
-- What players dealt at once, between two weeks, as the engine wrote it down (`src/engine/deals.ts`). Kept until the record of its week takes it over.
create table game.deals (
  id       bigint generated always as identity primary key,
  world_id integer not null references game.worlds (id) on delete cascade,
  week     integer not null,              -- the week it belongs to
  deal     json not null
);
create index on game.deals (world_id, week);

-- One record of the world for each week (`src/ops/record.ts`), with every deal between players in it. The tick job writes it in the week's own transaction.
create table game.week_records (
  world_id integer not null references game.worlds (id) on delete cascade,
  tick     integer not null,
  record   json not null,
  primary key (world_id, tick)
);
