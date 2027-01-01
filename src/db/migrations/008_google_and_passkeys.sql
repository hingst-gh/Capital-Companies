-- Signing in with Google or a passkey (a fingerprint, a face or the device's PIN), and choosing whether to stay signed in.
-- Like all of `auth`, this is about who signs in. Nothing of it is in `game`.

-- Chosen at sign-in. Without it the session ends after a day without a visit, whatever cookie the browser sends.
alter table auth."session" add column "remember" boolean not null default true;

-- A link to Google is a row of the library's table: "accountId" is the id Google gives a person for good, and nothing else Google says is
-- kept. A Google account belongs to one person, and a person has one.
create unique index "account_provider_idx" on auth."account" ("providerId", "accountId");
create unique index "account_user_provider_idx" on auth."account" ("userId", "providerId");

create table auth.passkeys (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth."user" ("id") on delete cascade,
  credential_id text not null unique,     -- made up by the device; base64url
  public_key    text not null,            -- COSE, base64url. The private key never leaves the device
  counter       bigint not null,          -- how often the device says it has signed. Stays 0 on devices that do not count
  transports    text[] not null default '{}',
  added_at      timestamptz not null,
  used_at       timestamptz               -- null until it has been signed in with
);
create index passkeys_user on auth.passkeys (user_id);

-- What was begun and has yet to come back: a challenge for a passkey, or a visit to Google. Each row is taken out once, when it is used.
create table auth.pending (
  key   text primary key,                 -- a keyed hash of what the browser or the session holds
  value json not null,
  until timestamptz not null
);
create index pending_until on auth.pending (until);
