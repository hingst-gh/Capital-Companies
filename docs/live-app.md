# The live web app

The repository has two browser apps. The sandbox (`src/app`, `npm run dev`) runs the whole game in the page. The live app (`src/live`) holds no
game at all: it shows what the server sends and sends the player's orders back. They share one stylesheet, `src/app/app.css`.

## Running it on your own machine

```
cp .env.example .env          # DEV_SIGN_IN=1 and ALLOWED_ORIGIN=http://localhost:5173 are what the live app needs
npm run tick -- --new --now   # makes the database and a world, and runs its first week
npm run server                # prints a line "x-dev-account: <id>" for the company
npm run dev:live              # http://localhost:5173
```

Open http://localhost:5173 (the server allows that address and no other, so `127.0.0.1:5173` does not work) and press SIGN IN and paste the account id under
"Developer sign-in". The page remembers it. `npm run build:live` writes `dist-live/live.html`, one file, and `npm run preview:live` serves it at the same address. The
sandbox uses port 5173 too, so only one of them can run.

**Running a week.** A `pglite:` folder opens in one process at a time. Stop the server, run `npm run tick -- --now`, and start the server again; the
page finds the new week by itself. With a Postgres in `DATABASE_URL`, `npm run tick -- --watch 60` beside the server runs a week a minute.

**A world with something in it.** The test company of a new world owns nothing. To look at full screens, give `createWorld` (`src/db/worldRows.ts`)
another world than `newGame`, then `openFirstTick` as `src/server/tick/main.ts` does, and run weeks with `npm run tick -- --watch 1`. Two that do:
`runBot('Manager', strategies.manager(true), 104, { seed: 2 }).state` has five buildings among computer-run companies, and `fresh({ args: () => [] })` of
`tests/orderCases.ts` has eight kinds of building, land, a find, bonds both ways, a share holding and a takeover loan. That file uses Vitest's `expect`,
so make the world in a throwaway test. What does not last (a course, a survey, automatic bond buying) is quickest sent to `POST /orders`.

**Signing in by email.** Leave `DEV_SIGN_IN` empty, set `AUTH_SECRET`, and start the page with `VITE_API=http://localhost:8787 npm run dev:live`. The
name has to be `localhost` for both: to a browser `127.0.0.1` is another site, and the sign-in cookie is not sent there. The code is in the
server's log. A new account has no company and there is no way to found one yet. To go on, hand it the test company:

```sql
-- the founder's old test account first, as a founder has one account
update game.accounts set world_id = null, founder_id = null where founder_id = 'f1';
update game.accounts set world_id = 1, founder_id = 'f1' where id = (select id from auth."user" where email = 'you@example.com');
```

## Landing and sign-in

A visitor who is not signed in gets `SignIn.tsx`: the landing page, the sign-in page and the page for the code. Its parts are in `src/live/door/`:
`rules.ts` decides what shows and what it says (tested in `tests/liveDoor.test.ts`), `auth.ts` has every route and browser call but the emailed code,
`device.ts` is what this browser remembers, `door.css` the look. The page "Sign-in" of the settings is `door/SignInSettings.tsx`.

The pages show only what the server offers. `GET /info`, asked without signing in, is to answer with any of

```
{ clock, date: { month, year }, baseRate: 0.0425, companies: 41, signIn: { methods: ["email", "google", "passkey"], remember: true } }
```

where `clock` is what `GET /clock` gives. What is missing is left out of the page. **Waiting on the server:**

- `GET /info` itself. `GET /clock` answers only who is signed in, so until `/info` carries the clock the landing page has no THE WORLD NOW at all.
- `remember` in the body of `POST /sign-in` is sent already and ignored: every session lasts 30 days. Until `signIn.remember` is true, the line under
  "Stay signed in" says that one stays signed in either way. The choice counts from the next sign-in, as no route changes a running session.
- Fingerprint or face sign-in and Google. They stay hidden until `methods` lists them. The routes and bodies are at the top of `door/auth.ts`.
- `google` in `GET /account` (an address, or null for not linked) shows the Google row in the settings. There is no route to unlink yet, so no button.
- Google's mark is an empty square. Google's branding rules for the button apply before launch.

## Settings of the build

| Variable | Meaning |
|---|---|
| `VITE_API` | Address of the server. Without it `http://127.0.0.1:8787` |
| `VITE_DEV_ACCOUNT` | Test account to sign in as at once |
| `VITE_DEV_SIGN_IN` | `1` shows the test sign-in even when the server signs in by email. Otherwise it shows only when the server has no sign-in routes |

They end up in the page, where anybody can read them: never put a secret in one.

## The rule about the bundle

Nothing from `src/engine`, `src/data`, `src/server` or `src/db` may be in the live app. Players would read the tuning out of it, and it would show
numbers the server did not send. `vite.live.config.ts` stops the build, and the page in development, when such a file is loaded, also by way of
another file (`src/app/kit.tsx` loads the engine, so its pieces are copied to `src/live/ui.tsx` and `format.ts`). `tests/liveBundle.test.ts` builds
the app and looks for names out of the tuning. `import type` is free, and only `src/live/types.ts` uses it on the server's files.

Names of products and buildings are an exception for now: the view has ids only, so `src/live/names.ts` holds a copy of the names, and a test
compares it with the catalog. It goes when the server sends one. The same file holds a few
lists the screens cannot do without: units of products, names of grades and climates, which buildings are stores and which products cannot be
stored. `tests/liveOpsMe.test.ts` compares those.

## How it works

- `client.ts` is the one way to the server. It answers with plain data or throws a `LiveError` with a sentence for the player.
- `store.ts` keeps the clock, the view and the orders up to date. It asks for the clock about every 20 seconds, more often near the cutoff, and not
  while the page is hidden. It asks for the view when the week changes or the player has sent something.
- `clock.ts` turns the clock into words by the server's time, not the phone's. `orders.ts` does the same for orders.

- `screens/` has one file for each tab, and others for the larger parts of a tab: the company page, FUNDING, a building, land and goods. FIN, MKTS and the
  company page take their tables and number formats from `figures.tsx`, OPS, ME and FUNDING theirs from `ui.tsx` and `format.ts`, and `glossary.ts` the
  notes on statement lines. The company page asks for `GET /companies/:id/statements`; while the server has no such route it says so.

## Moving a screen over

1. Take its layout from `src/app`, and its figures from `PlayerView` (`src/server/views`). What the view lacks is added there first, by the rules in
   `src/server/views/rules.ts`. It is not worked out in the page.
2. Write it as a component of `{ v }` in `screens/`, as `Fin.tsx` is, and mount it in `App.tsx`.
3. A change the player makes is `store.send(name, args)` with a name from `src/server/orders/registry.ts`. The view that follows has the order carried
   out already, and `refused` says if it would fail. Give it its words in `orders.ts`; a test fails when an order has none.
4. Run `npm run typecheck`, `npm run build:live` and `npx vitest run tests/live.test.ts tests/liveDoor.test.ts tests/liveBundle.test.ts`.
