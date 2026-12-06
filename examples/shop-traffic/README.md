# Replay the shop demos

The local driver sends ordinary synthetic events through real [Node](../shop-node/README.md) and [Swift](../shop-swift/README.md) applications. It starts a disposable receiver on loopback and supplies the fixed synthetic key `shop-local-demo`. It does not need a Bind account, real ingest key, or staging endpoint.

Run the commands from the root of a clean committed checkout. Each output directory must be new. The scripts fail on a build error or any original delivery assertion. They do not retry or substitute a simulated delivery.

## Replay both Node releases

Install Node 20.20.2 or 22.23.5, npm, Python 3, Git, and Bash on Linux. Use the official Node runtime for each version. Run the command separately for each installed version:

```bash
bash examples/shop-traffic/ci-node.sh 20.20.2 /tmp/shop-node20
# After selecting Node 22.23.5:
bash examples/shop-traffic/ci-node.sh 22.23.5 /tmp/shop-node22
```

The script builds the local SDK and the demo from their npm locks. The original driver starts both SDK and official OTLP entry points for v1 and v2. It asserts the HTTP responses, third-party logs, exception records, fields, and release-specific statements. It checks SDK templates and callsites when present. Both lanes must pass.

## Replay the Swift Linux server

Use Linux amd64 with Docker, Bash, Git, Python 3, and official Node 20.20.2. The script uses the same pinned official Swift 6.2.4 container image as the existing Vapor example. The image supplies CPython 3.12.3 through its existing library.

```bash
bash examples/shop-traffic/ci-linux.sh /tmp/shop-swift-linux
```

The script copies the committed sources and the selected Node executable into disposable scratch. It resolves the 30 locked dependencies, then builds and runs the original Swift v1 and v2 fixture in a nonroot container with only loopback networking. It checks the actual checkout revisions and compares the generated manifest with the committed reference.

## Replay the iOS app

Use an isolated macOS runner with Xcode 26.2, the iOS 26.2 simulator runtime, an iPhone 17 simulator device type, Python 3, and official Node 20.20.2. The following preference changes Xcode settings for the current account. Run it only on an ephemeral or otherwise dedicated test account.

```bash
export DEVELOPER_DIR=/Applications/Xcode_26.2.app/Contents/Developer
defaults write com.apple.dt.Xcode IDEPackageEnablePrebuilts -bool NO
bash examples/shop-traffic/ci-ios.sh /tmp/shop-ios /tmp/shop-ios-failure
```

The script builds the locked shared `ShopApp` scheme, creates a dedicated simulator, installs the app, and runs both releases with the original local driver. The app emits four direct or wrapped records and one opt-in public OSLog record per release. All five must reach the receiver. App completion alone is insufficient.

On fixture failure, the script keeps the fixture's failure exit. It attempts to retain only the app's synthetic process, receiver, and captured wire files and a bounded read of the dedicated simulator's exact synthetic OSLog event. The script then deletes the dedicated simulator. It does not query the host's global logs, instrument the SDK, or change the original poll or wait durations.

## Check the output

The Node and Linux fixtures write `events.json` and `manifest.json` independently of Bind. They also write per-lane and per-release response files, process and receiver logs, raw received wire bodies in base64, decoded envelopes, and receiver error arrays. The iOS fixture writes its captured envelopes and logs but does not contribute to the network-funnel manifest.

[known-answers.json](known-answers.json) is the exact reference manifest for the seeded network funnel. The seed is 1931. The driver schedules HTTP events at 0.12-second intervals and uses four synthetic UTC days, not the receiver's timestamps. Release v2 changes payment wording and reports dollars rather than cents. It also requests 80 ms rather than 5 ms of payment delay and injects a burst of synthetic declines.

The reference expects 34 successful orders, 75,866 USD cents of revenue, 10 declines, and conversion of 34 out of 64 signups. These are combined planned Node and Swift network-funnel totals counted once per service. Do not add the SDK and OTLP runs together. The iOS checkout is separate.

- Event list SHA-256: `7522fc923ebf43177ed9b65b80e17484b3b12acc6b76694cca309f3c45152259`
- Manifest SHA-256: `2ed3404c8b1976eabb956d518802e3ae5aa55177dde021ce9ff72eb85ee13673`

## Qualification status

Pre-publication component evidence applies to the unchanged demo source in staged tree `273dc199638c493c03174a2afd84c407ad171bd2` on OSS base `2a02fa4aefbc3a8954ec968f9beb2866a22d76a1`.

| Actual prior component run | v1 requests / records | v2 requests / records | Result |
| --- | ---: | ---: | --- |
| Node 20.20.2 SDK | 50 / 133 | 55 / 145 | Pass |
| Node 20.20.2 official OTLP | 50 / 133 | 55 / 145 | Pass |
| Node 22.23.5 SDK | 50 / 133 | 55 / 145 | Pass |
| Node 22.23.5 official OTLP | 50 / 133 | 55 / 145 | Pass |
| Linux amd64 Swift 6.2.4 Vapor | 56 / 113 | 52 / 105 | Pass |
| Uninstrumented iOS, local Xcode 26.6 and iOS 26.5 | 4 of 5 records | Not run | Hold |

The Linux run received four gzip envelopes with no receiver errors. The separately instrumented iOS diagnostic received the missing fifth record, but its observations could have changed timing. The original failure's cause is unresolved. Neither result qualifies Xcode 26.2 or iOS 26.2.

The [hosted demo workflow](../../.github/workflows/shop-demo-qualification.yml) extracts the README snippets from the original demo source and compiles the containing modules as part of the real builds. It requires both Node versions, the Linux Vapor fixture, and the pinned iOS fixture. It has no active schedule or staging configuration. Hosted qualification of this source is pending independent review and a real run.

T1.9.1's named acceptance requires both demo apps to send logs to staging on a schedule. Local loopback captures and the reference manifest do not satisfy that check. Staging access, credentials, schedule activation, and acceptance remain separate work.
