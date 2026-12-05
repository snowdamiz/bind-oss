#!/usr/bin/env bash
set -euo pipefail

image=docker.io/library/swift@sha256:0d7fe11f21b21b0c5ee4100dea8b1c002ee80ef9768c8800a27ecb0fea6f7a95
repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
output=${1:?new fixture output directory required}
test ! -e "$output"
test "$(uname -m)" = x86_64
test "$(uname -s)" = Linux
test "$(id -u)" -ne 0
node=$(command -v node)
test "$("$node" --version)" = v20.20.2
git -C "$repo" diff --exit-code HEAD -- sdk-swift examples/shop-node examples/shop-swift examples/shop-traffic
python3 -B "$repo/examples/shop-traffic/check-snippets.py"
scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/bind-shop-linux.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT

# Only the checked-out commit and selected receiver executable enter the container.
git -C "$repo" archive HEAD sdk-swift examples/shop-swift examples/shop-traffic | tar -xf - -C "$scratch"
mkdir "$scratch/home"
cp -L "$node" "$scratch/node"
container=(docker run --rm --platform linux/amd64
    --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges
    --memory 4g --cpus 2 --mount "type=bind,source=$scratch,target=/work"
    --env HOME=/work/home --workdir /work/examples/shop-swift)

# Resolve the exact locked package graph. No fixture or build runs on this network.
"${container[@]}" --network bridge "$image" bash -euxo pipefail -c '
    swift --version | grep -E "^Swift version 6\.2\.4([[:space:]]|$)"
    sha256sum Package.resolved > /work/shop-lock.sha256
    swift package --scratch-path /work/build --disable-dependency-cache --disable-automatic-resolution resolve
    sha256sum -c /work/shop-lock.sha256
'

# Compile and run the actual fixture with loopback only.
# The commands in the single-quoted script expand inside the container.
# shellcheck disable=SC2016
"${container[@]}" --network none "$image" bash -euxo pipefail -c '
    swift --version | grep -E "^Swift version 6\.2\.4([[:space:]]|$)"
    test "$(uname -m)" = x86_64
    id
    grep -E "^(Cap(Inh|Prm|Eff|Bnd|Amb)|NoNewPrivs):" /proc/self/status
    cat /proc/net/route
    test "$(/work/node --version)" = v20.20.2
    # The pinned image has CPython headers, library, and stdlib but no python3 command.
    clang -I/usr/include/python3.12 /work/examples/shop-traffic/image-python.c -lpython3.12 -o /work/python3
    export PYTHONHOME=/usr PYTHONDONTWRITEBYTECODE=1
    /work/python3 -VV
    test "$(/work/python3 -c "import platform; print(platform.python_version())")" = 3.12.3
    /work/python3 /work/examples/shop-traffic/check-swift-pins.py Package.resolved /work/build/checkouts
    swift build --scratch-path /work/build --disable-dependency-cache --disable-automatic-resolution --product ShopServer -j 2
    sha256sum -c /work/shop-lock.sha256
    /work/python3 /work/examples/shop-traffic/run-local.py --lane swift --node /work/node --swift /work/build/debug/ShopServer --output /work/fixture
    bash /work/examples/shop-traffic/check-manifest.sh /work/fixture
    sha256sum -c /work/shop-lock.sha256
    /work/python3 /work/examples/shop-traffic/check-swift-pins.py Package.resolved /work/build/checkouts
'
cp -R "$scratch/fixture" "$output"
