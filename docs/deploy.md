# Putting the server on a host

This guide is for whoever will put the game server, its weekly tick job and its database online. It describes code that exists and has been run on one machine only, and a plan for
running it on Google Cloud. **Nothing has been created in the cloud yet, and the game is not live.**

**The steps to set up the cloud project and to deploy are in [`docs/cloud-setup.md`](cloud-setup.md)**, with the scripts in `scripts/cloud` and the deployment in `.github/workflows/deploy.yml`. This guide says what they have to do, and why.

Words in `<angle brackets>` are placeholders. This repository is public, so apart from the public address of the game, real names, addresses and keys never go in it.

- [Decisions and plans](#decisions-and-plans) · [Not done yet](#not-done-yet) · [The image](#the-image) · [Settings](#settings) · [Sending email](#sending-email) · [Database](#database)
- [First start](#first-start) · [Service](#the-service) · [Tick job](#the-tick-job) · [Operator](#operators-commands) · [Load test](#load-test) · [Known limits](#known-limits)

## Decisions and plans

These are choices for later. None of them has been carried out.

- **Host (decided):** Google Cloud. Cloud Run is to run the server and the tick job, and Cloud SQL is to hold the PostgreSQL database.
- **Public address of the game (decided):** `operatingcapital.app`. That is the `<game address>` below. The game is not served there yet. The address of the server itself is not chosen. It has to be a host under the
  same domain, or browsers will not send the sign-in cookie.
- **Email (decided):** Resend is to send the sign-in codes at first. No account is open yet. The code keeps the sender swappable, see [Sending email](#sending-email).
- **No instance that is always warm (decided):** to start with, Cloud Run may stop the server while nobody uses it. The first visitor after a quiet time then waits for it to start. How long that takes has not been measured.
- **Before scaling up (planned):** compare a dedicated server with Cloud Run.

## Not done yet

- **The account for sending email.** The code for Resend is written, but there is no account, confirmed domain or key, and no email has really been sent. Until `EMAIL_API_KEY` and `EMAIL_FROM` are set, the server
  **refuses to start** with `NODE_ENV=production`, which the image sets. The tick job, the migrations and the operator's commands do not need them.
- **Hosting the page.** `VITE_API=https://<server address> npm run build:live` makes the live app as one file, `dist-live/live.html`. Where it will be hosted is not settled.
  For a test, the image has the page in it and the server gives it out at its own address with `SERVE_GAME=1` (`docs/cloud-setup.md`, "Testing at the server's own address").
- **Keeping the copies from before each week.** The tick job writes them to `SNAPSHOT_DIR`, and a container forgets its files when it ends. Mount a bucket
  there, or rely on the database's own backups and `copy save` (`docs/operator-tools.md`).
- **Alerts and connecting the domain.** They are set up at the host, and nothing in this repository does it. The clicks for the alert on a failed week are in `docs/cloud-setup.md`. Daily database backups and a budget alert come with `scripts/cloud/create-test-stack.sh`, which the owner ran on 2027-01-01.

## The image

```
docker build --build-arg ENGINE_SHA=$(git rev-parse HEAD) -t <image address> .
docker push <image address>
```

One image, four commands. Without one it runs the server.

| What | Command |
| --- | --- |
| HTTP server | (none) |
| Tick job | `node src/server/tick/main.ts` |
| Migrations | `node scripts/db-migrate.ts` |
| Operator | `node src/server/operator/main.ts <command>` |

It runs as the user `node`, and keeps the copies from before each week in `/tmp/snapshots` unless told otherwise. It has the packages under `dependencies` and no development packages, tests or source of the browser code. A separate stage of the build
makes the game's page, and only that finished file, `dist-live/live.html`, gets into the image. It is used with `SERVE_GAME=1` only. `src/ops`
is in it because the operator's `compare` uses it. `tests/deploy.test.ts` fails when the server starts to import a folder that the Dockerfile does not copy.
A `pglite:` address does not work in it.

## Settings

Environment variables. `.env.example` explains those a person sets. The plan is to keep the secrets in Google's Secret Manager and give them to Cloud Run from there. A number in brackets is what the program uses when the variable is not set.

| Name | Server | Tick job | Migrations, operator | Secret |
| --- | --- | --- | --- | --- |
| `DATABASE_URL` | yes | yes | yes | **yes**, it holds the password |
| `WORLD_ID` (1) | if not 1 | no: `--world <n>` | operator: `--world <n>` | |
| `DB_CONNECTIONS` (5) | 8 | always 2 | always 1 | |
| `ALLOWED_ORIGIN` | `https://<game address>`, needed in production | | | |
| `API_ADDRESS` | `https://<server address>`, needed for Google sign-in | | | |
| `TRUSTED_PROXIES` (0) | 1; 2 behind a load balancer of your own | | | |
| `AUTH_SECRET` | yes, at least 32 characters: `openssl rand -base64 32` | | | **yes** |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | both, or there is no Google sign-in | | | the second: **yes** |
| `EMAIL_API_KEY`, `EMAIL_FROM` | both, see [Sending email](#sending-email) | | | the first: **yes** |
| `EMAIL_PROVIDER` (`resend`) | if not Resend | | | |
| `PASSKEY_RP_ID`, `COOKIE_DOMAIN` | choose before launch, see `.env.example` | | | |
| `SERVE_GAME` | `1` only for a test: the server gives out the game's page at `/`, and `ALLOWED_ORIGIN` is its own address | | | |
| `EMAIL_SIGN_IN` (`on`) | `off` for no sign-in by emailed code. Google sign-in is then needed, and `EMAIL_API_KEY` and `EMAIL_FROM` are not | | | |
| `ALLOWED_EMAILS` | the only addresses that may sign in, with commas or line breaks between them. Empty: everybody may | | | **yes**, it holds people's addresses |
| `WORLD_SEED` | the number a new world's map is made from, 1 to 4294967295. Only for the run that makes the world. Empty or `unset`: the world's number. See [The seed of the map](#the-seed-of-the-map) | | | **yes** |
| `WORLD_DICE` | the number the dice of a new world start from, in the same range and for the same run. Empty or `unset`: the seed of the map | | | **yes** |
| `LIMIT_SIGN_IN` | `1`: the server does not start when `ALLOWED_EMAILS` is empty | | | |
| `SNAPSHOT_DIR` (`snapshots`) | | `/tmp/snapshots` in the image | | |

`NODE_ENV`, `HOST` and `PORT` are right in the image (Cloud Run sets `PORT` itself). `ENGINE_SHA` comes from the build and is written beside each
week. Never set `DEV_SIGN_IN`: it is for one's own machine, and the server refuses to start with it in production. The load test has a variable of its own, `LOAD_DATABASE_URL`.

With Cloud SQL's socket the address is

```
postgres://<user>:<password>@/<database>?host=/cloudsql/<project>:<region>:<instance>
```

Special characters in the password have to be percent-encoded. Cloud SQL itself has not been tried.

## Sending email

`src/server/http/email.ts` sends the sign-in codes through [Resend](https://resend.com), by a plain web request and without a package of theirs. Resend is the only sender built in, and the one used when `EMAIL_PROVIDER` is empty.
Outside production no email is sent: the code is written to the server's log instead. The steps below are still to be done. What they say about Resend's own site comes from Resend and cannot be checked from this repository.

1. Make an account at Resend, under an address that belongs to the game and not to a person.
2. Under Domains, add `<sending domain>`. Resend advises a subdomain, such as `mail.<your domain>`. Leave the tracking of opens and clicks off.
3. Copy the DNS records it shows to wherever the domain's DNS is kept, exactly as they are. They are for SPF and DKIM: TXT and MX or CNAME. Switch off proxying for a CNAME. Resend usually confirms the domain
   within 15 minutes, and it can take 72 hours. Then add a DMARC record too, which helps against emails landing in spam.
4. Under API keys, make a key that may only send (`sending_access`), for that domain only. Resend does not show it again.
5. Put the key in Secret Manager as `<email key secret>` and give it to the service as `EMAIL_API_KEY`. Set `EMAIL_FROM` to an address on `<sending domain>`, alone or with a name as in `Game <game@example.com>`. Players see it.
6. Start the service and ask for a code with an address of your own.

| | |
| --- | --- |
| The server does not start | A setting is missing, `EMAIL_FROM` is no address, or `EMAIL_PROVIDER` is unknown. The log says which. The key and the domain themselves are only tried when the first code is sent |
| An email cannot be sent | The player is told to try again, and the code does not count toward the limit of their email address. It still counts toward that of their network address. The log has `The email was not sent` with Resend's status: 401 is a wrong key, 403 often a domain that is not confirmed, 429 too many a second or the plan's quota |
| Time | 10 seconds at most, with one more try after a fault of the network or of Resend (5xx). Resend sends one email at most for both |

**Switching the email sender.** Write one function of the type `EmailSender` in `src/server/http/email.ts`, next to `resendSender`, and name it in `PROVIDERS` there. Confirm
the domain with the new service, whose DNS records can stand beside the old ones (an SPF record on the same name has to be merged into one). Then set `EMAIL_PROVIDER`, `EMAIL_API_KEY` and,
if it changes, `EMAIL_FROM`, and start a new version of the service. Accounts and sessions are not touched. Keep the old account until the new one has sent a code.

## Database

The plan is PostgreSQL 16 in the smallest shared size (about 0.6 GB, 25 connections), with daily backups turned on.

There are 14 migrations, `src/db/migrations/001_world.sql` to `014_order_lives.sql`. `node scripts/db-migrate.ts` (on one's own machine `npm run db:migrate`) runs those the database has not had, all of them or none, and notes them in
`public.schema_migrations`. A file that was changed after it ran is refused. The game's tables are in the schema `game`, and those for signing in are in `auth`.

Connections, at most:

| Who | Connections |
| --- | --- |
| Server | 8, and 8 more for a moment while a new version replaces the old |
| Tick job | 2, twice that if two run at once |
| Operator or migration | 1 |

That is 21 of 25, and Postgres keeps 3 back for its own administrator. So do not raise `DB_CONNECTIONS` without a larger database, and do not run two servers.

## First start

1. Make the database, a user and the secrets.
2. Run the migrations as a one-off job with the image, and again before each new version that has new files in `src/db/migrations`. Running them twice does no harm. The server compares
   `public.schema_migrations` with the files it comes with: it does not start when one of them has not run, or when one has run that it does not know, and says which. The operator's commands do the same.
   The tick job refuses only when one has not run, so that the old job can resolve a week between the migrations of a new version and its own image.
3. Make the world, once: run the tick job with `--new --now`. It makes world 1 and resolves its first week at once. The server does not start without a world. The deployment from GitHub runs it with `--new` alone: the first
   week then ends with the timetable, and doing it twice by mistake ends no week early.
4. Create the service, then the job and its schedule.

For a new version: migrations, then the tick job's image, then the service, and not in the quarter of an hour before a week ends.

## The service

These are the planned settings. None has been tried on Cloud Run.

| Setting | Value | Why |
| --- | --- | --- |
| CPU, memory | 1 CPU, 1 GB | 100 players use about 0.3 GB and 300 up to 0.5 GB. 300 who come within minutes need all of the CPU |
| Instances | least 0, most 1 | None is kept warm to start with (a decision, see above). Not more than one, because the process itself counts how often somebody asks and keeps the world ready. Two would also need twice the connections |
| Requests at once | 250 | One player's page sends several together, and there is no second instance to take the rest |
| Timeout | 30 s | The page gives up after 15 |
| Startup probe | `GET /ready` | 200 when the database answers and has had exactly the migrations of this version, 503 when not. Not for the liveness probe: once the migrations of a new version have run, the old one says it is not ready while it still serves players |
| Liveness probe | `GET /health` | 200 while the process answers. It does not ask the database, so an outage there does not restart the server |
| Who may call it | everybody | The server does its own sign-in |

Neither address needs a sign-in or counts toward a limit, and they say `ok` or `not ready`, with the migration that is missing or unknown if that is why. They do not end in `z`, because
Cloud Run keeps some such paths for itself.

**Stopping.** On SIGTERM the server takes no new connections, finishes what is under way for up to 8 seconds, closes the database connections and exits with 0. Whatever
is unfinished by then is cut off. Cloud Run allows 10 seconds in all.

## The tick job

The program exists. The job and its schedule at the host are planned settings.

| Setting | Value |
| --- | --- |
| Command | `node src/server/tick/main.ts` |
| CPU, memory | 1 CPU, 512 MB |
| Tasks, at once | 1, 1 |
| Retries | 3 |
| Timeout | 30 minutes |
| Schedule (Cloud Scheduler, time zone UTC) | `50 5,11,17,23 * * *` |

Weeks end at 0, 6, 12 and 18 o'clock UTC. Orders close 30 seconds before, or more when weeks take long to resolve. The job starts ten minutes early, waits
for the cutoff, resolves the week and publishes it on the hour. Started more than 15 minutes early it finds nothing due and ends; started late, it resolves the week at once.

The program takes these options:

| Option | What it does |
| --- | --- |
| `--now` | Resolves the open week at once, without waiting for its times |
| `--new` | Brings the database up to date and makes the world if there is none |
| `--grow <weeks>` | With `--new`: plays the new world this many weeks forward without players before it is stored, from 0 (as without it) to 200. Ignored, with a line that says so, when there is a world already. See below |
| `--world <n>` | Another world than 1 |
| `--watch <seconds>` | Resolves a week every so many seconds until stopped. For one's own machine |

| Outcome | Exit code | What the host is to do |
| --- | --- | --- |
| Published, not due, or another run has done it | 0 | Nothing |
| Held: the engine cannot resolve the week | 20 | Shows a failed run. Its retries end the same and do no harm. Last week stands, orders keep coming in, and the next scheduled run tries again |
| Anything else, such as no database or a crash | 1 | Tries again, up to 3 times. The week is one transaction, so a failed run leaves nothing behind |

**A held week is a failed run**, also when the week was held before the run started, until a run publishes it. The game stands still meanwhile, so have yourself told by email:
"Being told when a week fails" in `docs/cloud-setup.md`. The job says `Week <n> is HELD` and the reason on one line of stderr. What to do then is in "When a week is held" in `docs/operator-tools.md`.

A retry of a held week works the week out again from last week's world. It leaves the world, the orders and the copies as they were, and only counts the try and notes its time (`attempts` and
`started_at` in `game.ticks`). If the database cannot be reached, the log begins with `The database cannot be reached:` and the reason, before the technical details.

A deployment with **Make the world** ticked runs this job too, so it stops there when a week is held and stays held. Without the tick it goes through, which is how a mended version gets in.

**A world that is not empty on its first day.** In a new world few computer-run companies have goods to offer at first. `--new --grow 60` lets them play 60 weeks alone before anybody can join. It takes about 4 seconds on a development machine, and
200 weeks about 11; expect longer on Cloud Run. The weeks are the same as the tick job would have published without players, but are worked out in memory: the world is stored once, at week 60, and the first open week is
week 61, with the usual times. There are no rows, copies or records of the weeks before, so the operator's report begins with week 61. Players see the calendar where it stands then: week 61 is the first week of the fourth month
of year 2. The company that nobody plays does nothing in those weeks and keeps its money and its name.

Two jobs at once are harmless: one resolves the week, the other waits for the world's lock and finds it done (`tests/tickjob.test.ts`).

### The seed of the map

`--new` makes the world from the number in `WORLD_SEED`. Without it the world's number is the seed, and the job warns that the map is then public knowledge. A value that is no seed is refused without being shown. When there is a world, nobody looks at it.
`WORLD_DICE` is where the dice of the world start: what players find when they survey or dig. The cities do not depend on it. It is set when the world is made, before any weeks of `--grow`. Each company that joins gets dice of its own from it and its id.
Without it the dice start from the seed, as they did before there was a `WORLD_DICE`. A bad value is refused the same way. The same two numbers and the same `--grow` give the same world. The deployment gives the secrets `world-seed` and `world-dice` to
the job for the run that makes the world and takes them away afterwards. The server never gets them.

- **Where it is kept:** the seed is stored nowhere when there is a `WORLD_DICE`, so keep it in `world-seed`: `rebalance` and `reset economy` need it. The generator of the world's first company holds the number of the dice (or the seed, without one), and each player's
  company its own, so those are in the database, in the copies from before each week, and in saved copies. Treat those as secret. No player is sent any of it, and no log or operator's command prints it.
- **What it does not protect from:** players see the names and places of the cities, which follow from the seed. With the public code, a program can try all seeds in an hour or two on one machine, or much faster if it is written for that. So the
  seed keeps the map from being known before the world opens, and not for good. The dice do not follow from the seed when there is a `WORLD_DICE`. But each company's dice are only 32 bits: with a few finds of their own, a player can try all of them and
  then know what their next surveys will find. From those dice and their company's id they can try all numbers of `WORLD_DICE` in the same way, and then know everybody's. Mending that needs wider dice in the engine and in the save, before the public launch (`TASKS.md`).

## Operator's commands

Run the image as a one-off job with the command, or from your own machine through the Cloud SQL proxy with `DATABASE_URL` set. `docs/operator-tools.md` has them all.

## Load test

`npm run load:test` plays many people at once against the real server and tick job, on your own machine. It makes a database of its own and drops it. For a Postgres
about as small as the one planned for the cloud:

```
initdb -D /tmp/small -A trust -U game
pg_ctl -D /tmp/small -o "-p 5544 -c max_connections=25 -c shared_buffers=128MB" start
LOAD_DATABASE_URL=postgres://game@127.0.0.1:5544/postgres npm run load:test -- --players 100 --weeks 8 --out result.json
```

| Option | What it sets | Without it |
| --- | --- | --- |
| `--players` | How many play | 100 |
| `--weeks` | How many weeks | 8 |
| `--seconds` | How long each week is open for orders | 120 |
| `--arrive` | Seconds over which players come back after a week | 0, all are waiting |
| `--connections` | The server's `DB_CONNECTIONS` | 20 |
| `--memory` | Heap limit of the server and the tick job in MB, or `none` | 512 |
| `--mature` | Weeks that test bots play first | 60 |
| `--server` | A command that starts the server in another way, such as in a container | Node on this machine |
| `--out` | A file for the full result | no file |

To time the engine alone, without a server or a database, run `node scripts/bench-tick.ts [weeks] [--people <n>]`.

With `--arrive 180 --seconds 300` the players come back spread over three minutes after a week is published and play on at once, as they do in real play. Without it all of them are
waiting when it is published. Everybody then makes a visit of about ten steps and two or three trades within five minutes instead of six hours, and sends one more order in the last three seconds.

Results (measured once, on 2027-01-01, with Node 22.24, a 4-core machine and a Postgres with 25 connections, never in the cloud). `First page` is how long a player waits for the page of the new week, from asking for the clock to having the
page. Before is the version in which every request copied the whole world.

| | First page p50 / p95 / p99 | Failed requests | Week resolved in | Server memory | Server CPU a week |
| --- | --- | --- | --- | --- | --- |
| **Heap of 512 MB, 20 connections** | | | | | |
| 100, all at once: before | 2.3 / 10.2 / 11.0 s | 0 | 0.9 to 3.0 s | 378 MB | 181 s |
| 100, all at once: now | 0.4 / 0.8 / 0.9 s | 0 | 0.6 to 0.7 s | 251 MB | 46 s |
| 100 over 180 s: before | 0.11 / 0.35 / 0.62 s | 0 | 2.4 to 6.4 s | 354 MB | 186 s |
| 100 over 180 s: now | 0.03 / 0.07 / 0.08 s | 0 | 0.6 s | 280 MB | 48 s |
| 300, all at once: before | most had no page after a minute | 12,057 of 15,974 | 2.3 to 4.1 s | 609 MB | 630 s |
| 300, all at once: now | 3.2 / 9.1 / 9.6 s | 0 | 3.3 to 3.6 s | 476 MB | 193 s |
| 300 over 180 s: before | 12 / 25 / 30 s, and 127 gave up | 11,190 of 14,831 | 3.0 to 5.9 s | 606 MB | 624 s |
| 300 over 180 s: now | 0.03 / 0.17 / 0.24 s | 0 | 3.3 to 3.7 s | 364 MB | 186 s |
| **The image with 1 CPU, 512 MB, 8 connections** | | | | | |
| 100, all at once: before | 4.9 / 10.3 / 13.4 s | 30 of 8,184 | 0.7 to 1.0 s | 269 MB | about 300 s |
| 100, all at once: now | 1.4 / 2.0 / 2.0 s | 0 | 0.7 to 0.9 s | 203 MB | about 60 s |
| 100 over 180 s: before | 1.0 / 5.6 / 7.6 s, and 26 gave up | 52 of 8,637 | 0.9 to 1.2 s | 271 MB | about 295 s |
| 100 over 180 s: now | 0.03 / 0.11 / 0.16 s | 0 | 0.8 s | 185 MB | about 59 s |
| 300, all at once: now | 4.1 / 10.6 / 12.4 s | 0 | 1.6 to 1.9 s | 293 MB | about 280 s, all there is |
| 300 over 180 s: before | nobody had a page within the 15 s the app waits | 13,005 of 13,423 | 2.9 to 3.3 s | 321 MB | all there is |
| 300 over 180 s: now | 0.8 / 4.3 / 6.3 s | 0 | 1.6 s | 252 MB | about 278 s, nearly all there is |

- Each line is two weeks, the first two three weeks. The CPU and memory of the image are those of its container, its start among them.
- The machine had other work in the last two minutes of "300 over 180 s: before" on the image. The same case with the larger limits failed as well.
- A shared CPU of the cloud database cannot be imitated here. The database used 11 to 14 seconds of CPU a week with 100 players and 36 to 42 with 300, and the tick job 1 to 2.
- The database grew by 1.1 to 1.5 MB a week with 100 players over eight weeks. Two weeks say little: there it was up to 10 MB with 300, mostly old versions of rows that Postgres has yet to clear away. Players' orders stay on record from week to week, so the table of orders only grows.

## Known limits

The times here come from the load test above, on one machine.

**What "100 players on at once" means.** Real players look in a few times a day, each for some minutes, and many of them right after a week is published. So the number that matters is **how many come
in the minutes after the hour**, and the lines with 180 seconds are nearest to that. The size of the world also counts by itself: 300 companies are slower to load than 100, however few are looking.

| People who come back within three minutes and play on | On the small server with 1 CPU |
| --- | --- |
| 100 | Easy: pages in a tenth of a second, a fifth of the CPU in use |
| 300 | It works and nothing fails, but it is the limit: one in twenty waits more than 4 seconds for the first page, and the last orders before a cutoff take up to 10 |
| More than 300 | Not measured. Give the server a faster core first. More cores do not help much, as one program does this work on one of them |

What was costly and is not any more:

- **Copies of the world.** The published world is frozen in memory. Requests work on a copy that has only the player's own company and the world's common part to itself and shares all other companies (`tryOn` in
  `src/engine/realm.ts`). A write to another company throws, and the work is then done again on a full copy. Of the orders a player can give, those that change others need that, such as Source Now when another company sells.
- **Trades.** A trade reads, checks and writes only the rows that are new or change. At 100 players it takes about 33 ms.

What remains:

- **A trade in shares or bonds still rewrites the world's common row** (0.4 MB at 100 players, 1.1 MB at 300), because the book of shares with its past prices is in it. At 300 a trade takes about 65 to 75 ms, one at a time, so
  about 14 a second at most. Past prices in rows of their own would take most of that away. That changes how a world is stored and needs a migration.
- **After each trade every player's page is out of date.** It is made again when that player next asks: about 12 ms at 100 players and 17 at 300, packing included, and the part all share 15 and 37 ms once.
- **All orders in the last seconds.** They are taken in time, but the answers queue up (p95 0.8 s with 100 on the small container, 8 to 10 s with 300), and so do the first pages when everybody waits for the new week.
