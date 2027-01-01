# Capital Companies

A mobile-first business and corporate finance simulation. The design lives in `docs/PRD.md`; the
architecture rules live in `CLAUDE.md`.

This repository currently holds **slice 1**: a single-company sandbox with a headless engine.

```
npm install
npm run dev        # sandbox UI with the playtest clock bar
npm test           # invariant, determinism and balance tests
npm run typecheck
npm run playtest   # headless balance report: 96 recipes alone, then growth strategies
npm run build      # one self-contained dist/index.html
npm run dev:live   # the live app, which needs the server: docs/live-app.md
```

- `src/data/recipes.ts` is the designer's 91-item catalog, unmodified, plus five products made for the government (M30 to M32, T15, T16).
- `src/data/constants.ts` holds every tuning value. `src/data/balance.ts` derives the recipes the
  engine runs (scaled input quantities, capacity, crew size, market depth) from the two.
- `src/engine` is pure TypeScript with no DOM imports. Money is integer cents; the ledger is
  double-entry and checked after every tick.
- `src/app` is a plain functional UI. Visual design is being explored separately.

See `TASKS.md` for what is built and what comes next.

## License

Proprietary. Copyright (c) 2026 Drenin Hingst. All rights reserved. No use, copying or distribution
without written permission. See `LICENSE`, `THIRD-PARTY-NOTICES.md` and `docs/LICENSING.md`.
