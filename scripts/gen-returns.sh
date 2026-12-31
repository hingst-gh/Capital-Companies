#!/bin/sh
# One calibration pass: measure every product in four parallel runs, then move each product's adjustment part of the way.
set -e
cd "$(dirname "$0")/.."
OUT=$(mktemp -d)
IDS=$(node -e "import('./src/data/recipes.ts').then(m=>console.log(m.ALL_PRODUCT_IDS.join(' ')))")
i=0; for id in $IDS; do eval "G$((i % 4))=\"\$G$((i % 4)) $id\""; i=$((i + 1)); done
node scripts/gen-returns.ts measure $G0 > "$OUT/0" & node scripts/gen-returns.ts measure $G1 > "$OUT/1" &
node scripts/gen-returns.ts measure $G2 > "$OUT/2" & node scripts/gen-returns.ts measure $G3 > "$OUT/3" & wait
cat "$OUT"/? > "$OUT/all"
node scripts/gen-returns-write.ts "$OUT/all" "${1:-0.7}"
