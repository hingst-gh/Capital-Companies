# One image for everything that runs on a host: the HTTP server (the default), the tick job, the migrations and the operator's commands.
#   docker build --build-arg ENGINE_SHA=$(git rev-parse HEAD) -t operating-capital .
#   docker run ... operating-capital                                      the server
#   docker run ... operating-capital node src/server/tick/main.ts         the week that is due
#   docker run ... operating-capital node scripts/db-migrate.ts           bring the database up to date
#   docker run ... operating-capital node src/server/operator/main.ts ... an operator's command
# docs/deploy.md says what each needs. Node runs the TypeScript as it is, so of the server nothing is built. The version is the one the tests run with; raise both
# together (22.18 is the least that runs TypeScript without a switch).
FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS packages
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --omit=optional --omit=peer --ignore-scripts --no-audit --no-fund

# The game's page as one file, for a test at the server's own address (SERVE_GAME=1). Nothing else of this stage gets into the image.
FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS page
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json vite.live.config.ts live.html ./
COPY src/app/app.css ./src/app/
COPY src/help ./src/help
COPY src/research ./src/research
COPY src/stores ./src/stores
COPY src/stock ./src/stock
COPY src/switching ./src/switching
COPY src/team ./src/team
COPY src/live ./src/live
RUN VITE_API=/ npm run build:live

FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
# npm is not needed to run anything here
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=packages /app/node_modules ./node_modules
COPY package.json LICENSE THIRD-PARTY-NOTICES.md ./
COPY scripts/db-migrate.ts ./scripts/
COPY src/data ./src/data
COPY src/engine ./src/engine
COPY src/ops ./src/ops
COPY src/db ./src/db
COPY src/server ./src/server
COPY --from=page /app/dist-live/live.html ./dist-live/live.html
# The version of the game, written beside every week it makes
ARG ENGINE_SHA=unknown
# In production nobody signs in by a header. The copy of the world from before each week goes to the one place this user may write, which a
# container forgets: mount a disk or a bucket there to keep them
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 SNAPSHOT_DIR=/tmp/snapshots ENGINE_SHA=$ENGINE_SHA
USER node
EXPOSE 8080
CMD ["node", "src/server/http/main.ts"]
