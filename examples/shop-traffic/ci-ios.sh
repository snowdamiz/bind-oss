#!/usr/bin/env bash
set -euo pipefail
repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
cd "$repo"
output=${1:?new fixture output directory required}
evidence=${2:?new failure evidence directory required}
test ! -e "$output"
test ! -e "$evidence"
test "${DEVELOPER_DIR:?select pinned Xcode}" = /Applications/Xcode_26.2.app/Contents/Developer
version=$(xcodebuild -version)
printf '%s\n' "$version"
test "${version%%$'\n'*}" = 'Xcode 26.2'
xcrun swift --version
node=$(command -v node)
test "$("$node" --version)" = v20.20.2
python3 -B examples/shop-traffic/check-snippets.py

project=examples/shop-swift/ShopApp.xcodeproj
lock="$project/project.xcworkspace/xcshareddata/swiftpm/Package.resolved"
cmp sdk-swift/Package.resolved "$lock"
scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/bind-shop-ios.XXXXXXXX")
simulator=
cleanup() {
    local result=$? deleted=0
    trap - EXIT
    if [[ -n "$simulator" ]]; then
        xcrun simctl shutdown "$simulator" || true
        xcrun simctl delete "$simulator" || deleted=$?
    fi
    rm -rf -- "$scratch" || deleted=$?
    if (( result != 0 )); then
        exit "$result"
    fi
    exit "$deleted"
}
trap cleanup EXIT

xcodebuild -project "$project" -scheme ShopApp -configuration Debug \
    -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath "$scratch/DerivedData" -clonedSourcePackagesDirPath "$scratch/SourcePackages" \
    -onlyUsePackageVersionsFromResolvedFile -disableAutomaticPackageResolution \
    -jobs 2 CODE_SIGNING_ALLOWED=NO build
git diff --exit-code HEAD -- sdk-swift examples/shop-swift

simulator=$(xcrun simctl create Bind-Shop-CI com.apple.CoreSimulator.SimDeviceType.iPhone-17 com.apple.CoreSimulator.SimRuntime.iOS-26-2)
xcrun simctl boot "$simulator"
xcrun simctl bootstatus "$simulator" -b

# Run the original two-release fixture once. It terminates the app and closes
# the receiver before checking the actual records. Do not observe OSLog until
# it has returned nonzero, and never retry, change the poll, or change the app.
if python3 -B examples/shop-traffic/run-ios.py --node "$node" --simulator "$simulator" \
    --app "$scratch/DerivedData/Build/Products/Debug-iphonesimulator/ShopApp.app" --output "$output"; then
    git diff --exit-code HEAD -- sdk-swift examples/shop-swift examples/shop-traffic
else
    result=$?
    echo "Original iOS fixture exited $result; retaining owned failure evidence" >&2
    if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
        printf 'fixture_failed=true\n' >> "$GITHUB_OUTPUT" || true
    fi
    python3 -B examples/shop-traffic/retain-ios-failure.py "$simulator" "$output" "$evidence" ||
        echo 'Failure evidence collection incomplete' >&2
    exit "$result"
fi
