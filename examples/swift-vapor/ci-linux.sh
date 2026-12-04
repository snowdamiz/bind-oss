#!/usr/bin/env bash
set -euo pipefail

image=docker.io/library/swift@sha256:0d7fe11f21b21b0c5ee4100dea8b1c002ee80ef9768c8800a27ecb0fea6f7a95
repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/bind-vapor.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT

# Stage only the checked-out commit's package sources, not .git or runner credentials.
git -C "$repo" archive HEAD sdk-swift examples/swift-vapor | tar -xf - -C "$scratch"
mkdir "$scratch/home"
test "$(id -u)" -ne 0
container=(docker run --rm --platform linux/amd64
    --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges
    --mount "type=bind,source=$scratch,target=/work"
    --env HOME=/work/home --workdir /work/examples/swift-vapor)

# Network access is limited to locked package resolution and signed Ubuntu downloads.
"${container[@]}" --network bridge "$image" bash -euxo pipefail -c '
    swift --version | grep -E "^(Apple )?Swift version 6\.2\.4([[:space:]]|$)"
    sha256sum Package.resolved > /work/example-lock.sha256
    swift package --disable-dependency-cache --disable-automatic-resolution resolve
    sha256sum -c /work/example-lock.sha256

    # The official image lacks Python; extract the Ubuntu packages without installing.
    mkdir -p /work/apt/{lists/partial,cache/archives/partial,conf-empty,debs} /work/python-root
    apt_opts=(-o Dir::State::lists=/work/apt/lists -o Dir::Cache=/work/apt/cache
        -o Dir::Etc::parts=/work/apt/conf-empty -o Debug::NoLocking=1
        -o APT::Get::List-Cleanup=0 -o APT::Update::Error-Mode=any)
    apt-get "${apt_opts[@]}" update
    cd /work/apt/debs
    apt-get "${apt_opts[@]}" download python3.12-minimal libpython3.12-minimal python3.12 libpython3.12-stdlib libexpat1
    sha256sum ./*.deb
    for deb in ./*.deb; do
        dpkg-deb -x "$deb" /work/python-root
    done
'

# Compile and run the unchanged real Vapor fixture with loopback only.
"${container[@]}" --network none "$image" bash -euxo pipefail -c '
    swift --version | grep -E "^(Apple )?Swift version 6\.2\.4([[:space:]]|$)"
    id
    grep -E "^(Cap(Inh|Prm|Eff|Bnd|Amb)|NoNewPrivs):" /proc/self/status
    cat /proc/net/route
    export PYTHONHOME=/work/python-root/usr
    python=/work/python-root/usr/bin/python3.12
    "$python" --version
    swift build --disable-dependency-cache --disable-automatic-resolution --product BindVaporExample -j 2
    "$python" verify.py "$(swift build --disable-dependency-cache --disable-automatic-resolution --show-bin-path)/BindVaporExample"
    sha256sum -c /work/example-lock.sha256
'
