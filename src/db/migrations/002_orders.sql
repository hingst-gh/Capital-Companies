-- What players have ordered. `args` is json for the same reason as `state`: the text stays as it was written.
create table game.orders (
  seq          bigint generated always as identity primary key,   -- within a company, the order in which orders arrived
  world_id     integer not null references game.worlds on delete cascade,
  founder_id   text not null,
  company_id   text not null,
  client_id    uuid not null,             -- made up by the player's device, so that sending twice orders once
  for_tick     integer not null,          -- the week the order is carried out in
  type         text not null,
  args         json not null,
  source       text not null default 'player' check (source in ('player', 'system')),
  status       text not null default 'queued' check (status in ('queued', 'applied', 'rejected', 'cancelled')),
  reason       text,                      -- why it was rejected, for the player to read
  received_at  timestamptz not null default clock_timestamp(),
  applied_tick integer,
  unique (founder_id, client_id),
  foreign key (world_id, founder_id) references game.founders on delete cascade,
  foreign key (world_id, company_id) references game.companies on delete cascade,
  check ((status = 'rejected') = (reason is not null)),
  check ((status = 'applied') = (applied_tick is not null))
);
create index orders_by_week on game.orders (world_id, for_tick, status, seq);
create index orders_waiting on game.orders (world_id, company_id, seq) where status = 'queued';
