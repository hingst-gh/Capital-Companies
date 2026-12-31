-- Sign-in by emailed code. The tables of the first part belong to the library Better Auth and are as it generates them, names included
-- (`tests/auth.test.ts` fails when it wants others). They are the only place that holds an email address: `auth."user".id` is the
-- `game.accounts.id` of the same person, and nothing in `game` says more.
create schema auth;

create table auth."user" (
  "id"            uuid primary key default gen_random_uuid(),
  "name"          text not null,          -- always empty: nobody is asked for one
  "email"         text not null unique,   -- lower-case, without spaces around it
  "emailVerified" boolean not null,
  "image"         text,
  "createdAt"     timestamptz not null default current_timestamp,
  "updatedAt"     timestamptz not null default current_timestamp,
  check ("email" = lower(btrim("email")))
);
create table auth."session" (
  "id"        uuid primary key default gen_random_uuid(),
  "expiresAt" timestamptz not null,
  "token"     text not null unique,       -- of no use alone: the cookie also carries a signature made with AUTH_SECRET
  "createdAt" timestamptz not null default current_timestamp,
  "updatedAt" timestamptz not null,
  "ipAddress" text,                       -- not recorded
  "userAgent" text,                       -- not recorded
  "userId"    uuid not null references auth."user" ("id") on delete cascade
);
-- For passwords and for signing in through other companies. The library wants the table; it stays empty.
create table auth."account" (
  "id"                    uuid primary key default gen_random_uuid(),
  "accountId"             text not null,
  "providerId"            text not null,
  "userId"                uuid not null references auth."user" ("id") on delete cascade,
  "accessToken"           text,
  "refreshToken"          text,
  "idToken"               text,
  "accessTokenExpiresAt"  timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  "scope"                 text,
  "password"              text,
  "createdAt"             timestamptz not null default current_timestamp,
  "updatedAt"             timestamptz not null
);
-- Codes that were sent. Neither the address nor the code can be read from it.
create table auth."verification" (
  "id"         uuid primary key default gen_random_uuid(),
  "identifier" text not null,
  "value"      text not null,
  "expiresAt"  timestamptz not null,
  "createdAt"  timestamptz not null default current_timestamp,
  "updatedAt"  timestamptz not null default current_timestamp
);
create index "session_userId_idx" on auth."session" ("userId");
create index "account_userId_idx" on auth."account" ("userId");
create index "verification_identifier_idx" on auth."verification" ("identifier");

-- Our own: how often a code was asked for or tried, by email address and by network address. `key` is a keyed hash of either.
create table auth.attempts (
  key   text primary key,
  n     integer not null,
  until timestamptz not null              -- counting starts again then
);
create index attempts_until on auth.attempts (until);
