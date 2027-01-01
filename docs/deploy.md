# Putting the server on a host

How to run the server on Google Cloud: a Cloud Run service for the HTTP server, a Cloud Run job for the weekly tick, and a small Cloud SQL
PostgreSQL. **Nothing of this has been set up or tried in the cloud yet.** The image was built and run with Docker on one machine, against a
PostgreSQL 16 there. Words in `<angle brackets>` are placeholders. This repository is public: real names, addresses and keys never go in it.

- [Not built yet](#not-built-yet) · [The image](#the-image) · [Settings](#settings) · [Sending email](#sending-email) · [Database](#database)
- [First start](#first-start) · [Service](#the-service) · [Tick job](#the-tick-job) · [Operator](#operators-commands) · [Load test](#load-test) · [Known limits](#known-limits)

## Not built yet

- **The account for sending email.** The code is there (Resend), but there is no account, domain or key yet, and no email has really been sent. Until the settings are there, the server
  **refuses to start** with `NODE_ENV=production`, which the image sets. See [Sending email](#sending-email). The tick job, the migrations and the operator's commands do not need it.
- **Hosting the page** (`npm run build:live` makes one file) at `<game address>`. The image holds the server only.
- **Keeping the copies from before each week.** The tick job writes them to `SNAPSHOT_DIR`, and a container forgets its files when it ends. Mount a bucket
  there, or rely on the database's own backups and `copy save` (`docs/operator-tools.md`).
- Alerts, backups and a domain. They are set in the cloud console.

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

It runs as the user `node`, who can write to `/tmp` only. It has the packages under `dependencies` and no development packages, tests or browser code. `src/ops`
is in it because the operator's `compare` uses it. `tests/deploy.test.ts` fails when the server starts to import a folder that the Dockerfile does not copy.
A `pglite:` address does not work in it.

## Settings

Environment variables. `.env.example` explains each. Keep the secrets in Secret Manager and give them to Cloud Run from there.

| Name | Server | Tick job | Migrations, operator | Secret |
| --- | --- | --- | --- | --- |
| `DATABASE_URL` | yes | yes | yes | **yes**, it holds the password |
| `WORLD_ID` (1) | if not 1 | no: `--world <n>` | operator: `--world <n>` | |
| `DB_CONNECTIONS` (5) | 8 | always 2 | always 1 | |
| `ALLOWED_ORIGIN` | `https://<game address>` | | | |
| `API_ADDRESS` | `https://<server address>`, for Google sign-in | | | |
| `TRUSTED_PROXIES` | 1; 2 behind a load balancer of your own | | | |
| `AUTH_SECRET` | yes: `openssl rand -base64 32` | | | **yes** |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | both or neither | | | the second: **yes** |
| `EMAIL_API_KEY`, `EMAIL_FROM` | both, see [Sending email](#sending-email) | | | the first: **yes** |
| `EMAIL_PROVIDER` (`resend`) | if not Resend | | | |
| `PASSKEY_RP_ID`, `COOKIE_DOMAIN` | choose before launch, see `.env.example` | | | |
| `SNAPSHOT_DIR` | | `/tmp/snapshots` in the image | | |

`NODE_ENV`, `HOST` and `PORT` are right in the image (Cloud Run sets `PORT` itself). `ENGINE_SHA` comes from the build. Never set `DEV_SIGN_IN`.

With Cloud SQL's socket the address is

```
postgres://<user>:<password>@/<database>?host=/cloudsql/<project>:<region>:<instance>
```

Special characters in the password have to be percent-encoded. A Postgres with a socket was tried in this form; Cloud SQL itself was not.

## Sending email

Sign-in codes go out through [Resend](https://resend.com).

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
| An email cannot be sent | The player is told to try again, and the code does not count toward their limit. The log has `The email was not sent` with Resend's status: 401 is a wrong key, 403 often a domain that is not confirmed, 429 too many a second or the plan's quota |
| Time | 10 seconds at most, with one more try after a fault of the network or of Resend (5xx). Resend sends one email at most for both |

**Switching the email sender.** Write one function of the type `EmailSender` in `src/server/http/email.ts`, next to `resendSender`, and name it in `PROVIDERS` there. Confirm
the domain with the new service, whose DNS records can stand beside the old ones (an SPF record on the same name has to be merged into one). Then set `EMAIL_PROVIDER`, `EMAIL_API_KEY` and,
if it changes, `EMAIL_FROM`, and start a new version of the service. Accounts and sessions are not touched. Keep the old account until the new one has sent a code.

## Database

PostgreSQL 16, the smallest shared size (about 0.6 GB, 25 connections). Turn on daily backups. Connections, at most:

| Who | Connections |
| --- | --- |
| Server | 8, and 8 more for a moment while a new version replaces the old |
| Tick job | 2, twice that if two run at once |
| Operator or migration | 1 |

That is 21 of 25, and Postgres keeps 3 back for its own administrator. So do not raise `DB_CONNECTIONS` without a larger database, and do not run two servers.

## First start

1. Make the database, a user and the secrets.
2. Run the migrations as a one-off job with the image, and again before each new version that has new files in `src/db/migrations`. Running them twice does no harm.
3. Make the world, once: run the tick job with `--new --now`.
4. Create the service, then the job and its schedule.

For a new version: migrations, then the tick job's image, then the service, and not in the quarter of an hour before a week ends.

## The service

| Setting | Value | Why |
| --- | --- | --- |
| CPU, memory | 1 CPU, 1 GB | 100 players ran in 512 MB with little to spare (up to 420 MB). More players need more of both |
| Instances | least 1, most 1 | How often somebody may ask is counted in the process, and so is the world that is kept ready. Two would also need twice the connections |
| Requests at once | 250 | One player's page sends up to three together, and there is no second instance to take the rest |
| Timeout | 30 s | The page gives up after 15 |
| Startup probe | `GET /ready` | 200 when the database answers, 503 when not |
| Liveness probe | `GET /health` | 200 while the process answers. It does not ask the database, so an outage there does not restart the server |
| Who may call it | everybody | The server does its own sign-in |

Neither address needs a sign-in or counts toward a limit, and they say `ok` or `not ready`. They do not end in `z`, because
Cloud Run keeps some such paths for itself.

**Stopping.** On SIGTERM the server takes no new connections, finishes what is under way for up to 8 seconds, closes the database connections and exits with 0. Cloud
Run allows 10.

## The tick job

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

| Outcome | Exit code | What the host does |
| --- | --- | --- |
| Published, not due, or another run has done it | 0 | Nothing |
| Held: the engine cannot resolve the week | 0 | Nothing. Trying again at once would end the same. Last week stands, orders keep coming in, and the next run tries again |
| Anything else, such as no database or a crash | 1 | Tries again, up to 3 times. The week is one transaction, so a failed run leaves nothing behind |

**Because a held week ends with 0, make an alert** on the log text `is HELD`, and one on failed runs of the job.

Two jobs at once are harmless: one resolves the week, the other waits for the world's lock and finds it done (`tests/tickjob.test.ts`).

## Operator's commands

Run the image as a one-off job with the command, or from your own machine through the Cloud SQL proxy with `DATABASE_URL` set. `docs/operator-tools.md` has them all.

## Load test

`npm run load:test` plays many people at once against the real server and tick job, on your own machine. It makes a database of its own and drops it. For a Postgres
about as small as the one in the cloud:

```
initdb -D /tmp/small -A trust -U game
pg_ctl -D /tmp/small -o "-p 5544 -c max_connections=25 -c shared_buffers=128MB" start
LOAD_DATABASE_URL=postgres://game@127.0.0.1:5544/postgres npm run load:test -- --players 100 --weeks 8 --out result.json
```

Results with 100 players, 112 companies and 529 buildings (2027-01-01, Node 22.24, a 4-core machine; everybody is on at once, so this is a worst case):

| | Heap of 512 MB, 20 connections, 8 weeks of 2 minutes | In the image with 1 CPU, 512 MB and 8 connections, 2 weeks of 10 minutes |
| --- | --- | --- |
| Requests, failed | 26,778, none (49 trades refused between cutoff and publish) | 19,854, none |
| While the week is open, p50 / p95 | 1.5 s / 5.7 s (the server had more to do than one CPU can) | 6 ms / 0.4 s |
| Last three seconds before the cutoff, p95 | 8.4 s | 10.6 s |
| After publishing, p95 | 6.4 s | 13.0 s; the last player had their page after 29 s |
| Week resolved in | 1.3 to 4.4 s | 0.6 to 1.0 s |
| Connections in use | 22 with the tick job's | 9 |

- The first column was run again on the finished version: 28,770 requests, none failed, p95 4.5 s while open and 6.2 s after publishing, weeks resolved in 1.0 to 3.8 s, memory up to 407 MB.
- The weeks are far shorter than six hours and have no half minute between the cutoff and the new week, in which the real server catches up.
- One player's visit with its share of the two rushes takes 1.6 to 1.8 seconds of CPU, 175 for all a week. Spread over six hours that is under 1% of a CPU; it is the minute after a week is published that counts.
- **300 players on at once are too many for one CPU**: at a visit each within five minutes most requests took longer than the 15 seconds the page waits, and at most 29 of the 300 had their new page a minute after the cutoff. Memory reached 609 MB. No week was lost.
- A shared CPU of the cloud database cannot be imitated here. The database used 11 to 18 seconds of CPU a week, and the tick job 1 to 2.
- The database grew by 1.1 to 1.5 MB a week, mostly orders and rows that Postgres has yet to clear away. Orders are never deleted. At four weeks a day that is about 2.2 GB a year at most.

## Known limits

**What "100 players on at once" means.** In the load test every player is signed in and busy, and all of them come back within seconds of the cutoff and of the new week. In
real play people look in a few times a day, each for some minutes. If everybody spent ten minutes in the game in each six-hour week, one in 36 would be on at
an average moment: 100 at once would be some 3,600 players. That is a bound for the quiet hours only: **the number that matters is how many wait for the new week at the hour it is published**, and that can be a large part of
the players. The size of the world also counts by itself: 300 companies are slower to load than 100, however few are looking.

| | 100 on at once | 300 on at once |
| --- | --- | --- |
| Failed or too slow | none | most requests over 15 s |
| Everybody has the new page after the cutoff | 12 to 20 s; 29 s on the small container | not within a minute: 17 and 29 of 300 had it |
| Server CPU a week | about 175 s | about 450 to 467 s |
| Memory | up to 420 MB | 609 MB |
| Size of `GET /me`, before packing | 196 KB | 247 KB |
| Database growth a week | 1.1 to 1.5 MB | 3.55 MB |

Two costs make up most of this. Neither is fixed.

| | Copying the world | Each trade rewrites the world |
| --- | --- | --- |
| What happens | Previews, orders and each player's page work on a copy of the world, as the engine writes into what it is given. About 60% of the server's CPU (95 of 162 s in a profile): 16 to 38 ms a copy at 100 players, and more as the world grows | An immediate order (shares, bonds, Source Now) loads the whole world, works the order out, compares every company and writes those that changed, one trade at a time. Afterwards the world has to be loaded again and every player's page is out of date |
| Starts to matter at | About 100 on at once, in the rush after a new week. At 300 one CPU is not enough | By the same estimate about 100 on at once if they all trade. It grows with the trades and with the size of the world, so three times the players cost more than three times as much. Not measured by itself |
| What a fix takes | Engine functions that only read must stop filling in settings, so that they need no copy; or a copy that is made part by part when something is written. It is a large change, as it touches many of the engine's reading functions | Load and write only the companies a trade touches, with a lock for each, and mark only what changed as out of date. Shares and bonds first, as they touch two or three. A change to how the world is stored, so with care |
| Until then | More CPU helps one program only up to one core for this work, so a faster core, not more cores. Spreading the page's first request after a new week over some seconds should help; it has not been tried | The same. Each player's trades are already limited (`src/server/http/limits.ts`) |

The player numbers at which they start to matter are read from two sizes, 100 and 300; nothing between was measured.
