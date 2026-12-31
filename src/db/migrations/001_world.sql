-- The world as rows. `state` is json, not jsonb: jsonb puts keys in an order of its own, and the engine goes through some objects in
-- key order. `hash` is the SHA-256 of the state's text; a row whose hash has not changed is not written again.
create schema game;

create table game.worlds (
  id         integer primary key,
  tick       integer not null,
  version    integer not null,            -- goes up with every save, whatever it changed
  schema_no  integer not null,            -- the save shape (SAVE_SCHEMA) the world and its companies are in
  engine_sha text,                        -- the engine that made the last week; the tick job fills it in
  state      json not null,
  hash       text not null
);

create table game.companies (
  world_id   integer not null references game.worlds on delete cascade,
  id         text not null,
  founder_id text,
  kind       text not null check (kind in ('human', 'computer')),
  name       text not null,
  status     text not null default 'active' check (status in ('active', 'closed')),
  version    integer not null default 1,  -- how often this row was written
  state      json not null,
  hash       text not null,
  primary key (world_id, id),
  check ((kind = 'human') = (founder_id is not null))
);
create unique index companies_human_name on game.companies (world_id, lower(name)) where kind = 'human' and status = 'active';

create table game.founders (
  world_id   integer not null,
  id         text not null,
  company_id text not null,
  version    integer not null default 1,
  state      json not null,
  hash       text not null,
  primary key (world_id, id),
  foreign key (world_id, company_id) references game.companies on delete cascade
);

create table game.ticks (
  world_id    integer not null references game.worlds on delete cascade,
  number      integer not null,
  status      text not null default 'open' check (status in ('open', 'closed', 'published', 'held')),
  cutoff_at   timestamptz not null,
  resolves_at timestamptz not null,
  started_at  timestamptz,
  engine_ms   integer,
  total_ms    integer,
  attempts    integer not null default 0,
  error       text,
  primary key (world_id, number),
  check (cutoff_at <= resolves_at)
);

create table game.snapshots (
  world_id   integer not null references game.worlds on delete cascade,
  tick       integer not null,
  uri        text not null,
  sha256     text not null,
  engine_sha text not null,
  primary key (world_id, tick)
);
