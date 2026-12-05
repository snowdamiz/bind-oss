#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
output=${1:?fixture output directory required}
cmp "$here/known-answers.json" "$output/manifest.json"
printf '%s  %s\n' 7522fc923ebf43177ed9b65b80e17484b3b12acc6b76694cca309f3c45152259 "$output/events.json" | sha256sum -c -
