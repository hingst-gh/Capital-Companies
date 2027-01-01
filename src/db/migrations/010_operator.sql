-- For the operator's commands (`src/server/operator`), which run from a command line and never over HTTP.
-- A name to confirm a command with, so that one meant for a test world cannot hit another. Without one, a world is called `world-<id>`.
alter table game.worlds add column name text check (name ~ '^[a-z0-9][a-z0-9-]{1,39}$');

-- Whole worlds as they were. They do not refer to `game.worlds`, so that they outlive the world they are of. There is nothing about sign-in in them
-- but the ids of accounts beside the companies they had.
create table game.world_copies (
  world_id   integer not null,
  name       text not null,
  saved_at   timestamptz not null,
  reason     text not null,               -- the command that made it: `copy save`, or the one that was about to change the world
  tick       integer not null,
  schema_no  integer not null,            -- the save shape it is in; `migrate.ts` upgrades it when it is restored
  engine_sha text,
  world_hash text not null,               -- SHA-256 of the world as the engine saves it, brought up to date by the engine that made the copy
  text_bytes bigint not null,             -- its size before it was packed
  sha256     text not null,               -- of the text inside `data`
  data       bytea not null,              -- gzip of JSON
  primary key (world_id, name)
);

create table game.operator_log (
  id        bigint generated always as identity primary key,
  at        timestamptz not null,
  world_id  integer not null,
  command   text not null,
  tick      integer not null,             -- the world's tick before the command
  copy_name text,                         -- the copy that undoes it
  summary   text not null
);
