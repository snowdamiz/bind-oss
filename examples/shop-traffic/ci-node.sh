#!/usr/bin/env bash
set -euo pipefail
repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
cd "$repo"
expected=${1:?expected Node version required}
output=${2:?new fixture output directory required}
case "$expected" in
    20.20.2|22.23.5) ;;
    *) echo "Unsupported qualification Node version: $expected" >&2; exit 1 ;;
esac
node=$(command -v node)
test "$("$node" --version)" = "v$expected"
test ! -e "$output"
python3 -B examples/shop-traffic/check-snippets.py
npm --prefix sdk-node ci --ignore-scripts --no-audit --no-fund
npm --prefix sdk-node run build
npm --prefix examples/shop-node ci --ignore-scripts --no-audit --no-fund --engine-strict
npm --prefix examples/shop-node run build
python3 -B examples/shop-traffic/run-local.py --lane node --node "$node" --output "$output"
bash examples/shop-traffic/check-manifest.sh "$output"
git diff --exit-code HEAD -- sdk-node examples/shop-node examples/shop-traffic
