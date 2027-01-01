# Third-party notices

Operating Capital is proprietary (see `LICENSE`). It uses the third-party components below, which
stay under their own licenses. Ship this file with every copy of the game, because the built
pages (`dist/index.html`, `dist-live/live.html` and `dist-sample/sample.html`) do not carry these notices on their own.

Regenerate the dependency list before each release: `npx license-checker --summary`. Checked against
`package-lock.json` on 2027-01-01: every dependency is under a permissive license (MIT, Apache-2.0, ISC, BSD-3-Clause,
0BSD, BlueOak-1.0.0), except lightningcss (MPL-2.0), which is a build tool that is not modified
and not shipped in the game. None of them require the game's own source to be published.

## Shipped inside the game

### React 19.3.1, React DOM 19.3.1 and Scheduler 0.28.0 (MIT)

MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

### Tailwind CSS 4.3.5 (MIT)

MIT License

Copyright (c) Tailwind Labs, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Loaded by the game at run time, not bundled

### IBM Plex Sans and IBM Plex Mono

Copyright (c) IBM Corp. Licensed under the SIL Open Font License, Version 1.1
(https://openfontlicense.org). Loaded from Google Fonts. If the fonts are ever bundled with the
game, include the full OFL text and IBM's copyright notice with them.

## Used by the server, not part of the browser game

### node-postgres: pg 8.23.1 (MIT)

Copyright (c) 2010 - 2021 Brian Carlson. The database client in `src/db`, with the packages it brings along: pg-cloudflare,
pg-connection-string, pg-pool, pg-protocol, pg-types, pgpass, postgres-array, postgres-bytea, postgres-date, postgres-interval and
xtend (MIT), pg-int8 and split2 (ISC). Their license texts are in `node_modules/` after `npm install`, except that pg-types and pgpass
name MIT in their `package.json` without a separate text; a copy of the server given to anyone must keep these notices.

### Hono: hono 5.0.7 (MIT) and @hono/node-server 2.2.0 (MIT)

hono: Copyright (c) 2021 - present, Yusuke Wada and Hono contributors. @hono/node-server: Copyright (c) 2022 - present, Yusuke Wada and
Hono contributors. The HTTP server in `src/server/http`; neither brings other packages along. Their license texts are in
`node_modules/` after `npm install`; a copy of the server given to anyone must keep these notices.

### Better Auth: better-auth 1.7.32 (MIT)

Copyright (c) 2024 - present, Bereket Engida. The emailed codes and the sessions behind `src/server/http/signIn.ts`, with the packages it
brings along, all MIT: @better-auth/core, drizzle-adapter, kysely-adapter, memory-adapter, mongo-adapter, prisma-adapter and telemetry
1.7.32 (telemetry is switched off), @better-auth/utils, @better-fetch/fetch, better-call, @noble/ciphers, @noble/hashes,
@standard-schema/spec, defu, jose, nanostores, rou3, set-cookie-parser and zod. Their license texts are in `node_modules/` after
`npm install`; a copy of the server given to anyone must keep these notices.

### SimpleWebAuthn: @simplewebauthn/server 14.2.1 (MIT)

Copyright (c) 2020 Matthew Miller. Checks fingerprint and face sign-in in `src/server/http/passkeys.ts`, with the packages it brings along:
@hexagon/base64 (MIT, Copyright (c) 2021-2022 Hexagon), @levischuck/tiny-cbor (MIT, Copyright (c) 2025 Levi), @peculiar/x509,
@peculiar/utils, the @peculiar/asn1 packages, pvtsutils and pvutils (MIT, Copyright (c) Peculiar Ventures), tsyringe (MIT) and tslib (0BSD)
(both Copyright (c) Microsoft Corporation), asn1js (BSD-3-Clause, Copyright (c) 2014 GMO GlobalSign, 2015-2022 Peculiar Ventures) and
reflect-metadata (Apache-2.0, Microsoft Corporation). Their license texts are in `node_modules/` after `npm install`; a copy of the server
given to anyone must keep these notices.

### Kysely: kysely 0.29.10 (MIT)

Copyright (c) 2022 Sami Koskimäki. Connects Better Auth to the database in `src/db/client.ts`. Its license text is in `node_modules/`
after `npm install`; a copy of the server given to anyone must keep these notices.

### Node.js 22.24.0 and Debian, in the server's image

The `Dockerfile` builds on the official Node.js image for Debian 12 (bookworm, slim). An image given to anyone therefore also holds Node.js (MIT, with the
licenses of the libraries inside it) and Debian packages under their own licenses, some of them under the GPL. Their license texts have to stay in the image.

## Build and test tools, not shipped

Vite 8.4.6, vite-plugin-singlefile 2.3.4, @vitejs/plugin-react 6.4.0, @tailwindcss/vite 4.3.5 and Vitest 5.1.2 (all MIT),
TypeScript 7.1.2 (Apache-2.0), @electric-sql/pglite 0.6.4 (Apache-2.0, with PostgreSQL inside under the PostgreSQL License), and
the type packages @types/node 26.6.12, @types/pg 8.23.1, @types/react 19.3.4 and @types/react-dom 19.3.0 (all MIT), with their
dependencies. They are used to build and test, and PGlite also as the database when the server runs on one's own machine. None of
them is in the game's pages or the server's image. Their license texts are in `node_modules/` after `npm install`.

## Data sources

The shape of household spending in `src/data/households.ts` follows published tables of the
U.S. Bureau of Labor Statistics Consumer Expenditure Survey (2019). BLS data is a U.S. government
work in the public domain. BLS asks to be cited as the source, and this use does not imply BLS
endorsement. The specific numbers in the game are the author's own.

## Other games

The design documents name Capitalism Lab, Virtonomics and Sim Companies as inspirations. Those
names are trademarks of their owners. No code, text, art or data from those games is used here,
and Operating Capital is not affiliated with or endorsed by them.
