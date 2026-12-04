# Bind Swift SDK

The source-only `Bind` package targets iOS 15+, macOS 12+, and Linux.

## Capture and delivery

```swift
import Bind

Bind.start(key: "your-write-only-ingest-key", service: "checkout")
Bind.log.info("order \(orderID) paid \(cents)")
```

The SDK preserves literal parts, typed values, and the Swift call site. It seals gzip
JSON batches at up to 500 records or 256 KiB compressed, or after five seconds.
`await Bind.flush()` forces a seal and attempts eligible uploads; it does not
guarantee delivery while offline or paused.

By default, sealed batches live in a private, capped cache directory (20 MiB).
The queue is namespaced by the destination and ingest key; queued records do not
move to another key or endpoint. A retry uses the same batch ID and compressed
bytes. The gateway may receive a retry after a lost acknowledgement; downstream
batch-ID deduplication is necessary for exactly-once processing.

`BindConfiguration` allows smaller batch limits, a custom cache directory, retry
settings and upload budgets. Keep one active client per cache scope; use
`await Bind.shutdown()` before replacing a client with the same scope. A client
that cannot acquire the cache uses a bounded in-memory fallback. A configured
daily byte cap counts compressed attempted bytes conservatively and resets at the
UTC day boundary. The default persistent queue also persists the budget ledger.
Low Power Mode and constrained networks pause new transfers unless overridden.

On iOS the SDK observes entry into the background and hands eligible persisted
batches to a file-based background URLSession. Forward the application's
background-session delegate callback to
`Bind.handleBackgroundSessionEvents(identifier:completionHandler:)`.
Unacknowledged batches remain eligible for replay. Normal termination or cache
purging can still lose unsealed or evicted logs; the cache is not permanent
storage. No device ID is collected automatically.

## Opt-in source expressions with `#log`

Select the separate `BindMacros` product and import it where you use the macro.
It uses the normal Bind sink and logs at info level.

```swift
import Bind
import BindMacros

let quantity = 3
let unitPrice = 4
#log("quantity \(quantity) total \(quantity * unitPrice)")
```

Like `Bind.log.info`, the macro preserves the literal parts in `tpl.strings`,
typed values in `tpl.args`, and the caller's file ID, line, and function.
Each interpolation is evaluated once, in normal Swift order. In addition, the
compiler captures the written expression at each hole, with outer trivia
removed. This example carries two string attributes:

| Attribute | Value |
| --- | --- |
| `bind.swift.interpolation.0` | `quantity` |
| `bind.swift.interpolation.1` | `quantity * unitPrice` |

The zero-based decimal suffix is the index in `tpl.args`, not JSON object
ordering. A literal with no interpolations has no expression attributes.
Raw and multiline literals and supported single-argument interpolations
(including `json:`) use normal `BindMessage` semantics. A nonliteral message
is a compile-time error; use `Bind.log.info` for a prebuilt `BindMessage`.
The macro does not infer source from a runtime value.

**Opt in only when both the written expressions and their values are safe to
send.** Expressions can themselves contain sensitive strings, internal names,
or comments. The macro adds this source text to the log attributes; it does
not read source files, walk other code, or collect source for any other capture
route. Bind's gateway scrubs attribute values before durable storage, but do
not rely on it to anonymize arbitrary source text. If source text should not
leave the app, use the normal logger instead. Disclose this additional content
as applicable to your app.

`BindMacros` uses the official Swift compiler plugin and SwiftSyntax 602.0.0,
the Swift 6.2-aligned release ([Apache 2.0 with Runtime Library Exception](https://github.com/swiftlang/swift-syntax/blob/4799286537280063c85a32f09884cfbca301b1a1/LICENSE.txt)).
SwiftPM resolves package dependencies at the package level; only the macro
product depends on the plugin. Neither `Bind` nor `BindSwiftLog` imports or
links SwiftSyntax or the plugin in the application.

## Opt-in os.Logger capture (iOS 15+ and macOS 12+)

To capture new entries from one app-owned `Logger` subsystem and category, opt in
on the client explicitly. The core SDK has no OSLog capture API on Linux.

```swift
import Bind
import OSLog

let client = Bind.start(key: "your-write-only-ingest-key", service: "checkout")
let logger = Logger(subsystem: "com.example.shop", category: "checkout")
client.startOSLogCapture(subsystem: "com.example.shop", category: "checkout")
logger.notice("paid \(cents, privacy: .public)")
// Later, when capture is no longer needed:
client.stopOSLogCapture()
```

Only one capture per client is active at a time. Both filter strings must be
nonempty and match exactly; use a dedicated category containing only logs safe
to send. The poll interval defaults to 30 seconds (an explicit 10–300 seconds is
allowed); polls are serial, begin after the interval, and only open the current
process store. Each poll re-reads that filtered store; entries predating opt-in
are not captured. The in-memory date-and-ordinal cursor skips previously seen
positions, including multiple entries at the same date. OSLogStore retention,
rotation, clock changes, inaccessible entries and low log levels can cause loss;
this is best-effort capture, not a durable or lossless tail.

Records preserve the original OSLogStore `formatString` in the existing
`oslog.format_string` attribute, with its literal components and typed public
arguments in `tpl.strings` and `tpl.args`. The exact subsystem and category are
also attributes. There is no call site. OS-returned redaction can differ
between devices and simulators and with logging configuration. Before
queueing, the SDK allows recognized public placeholders and recognized numeric
conversions with default privacy; it replaces private, sensitive, default
dynamic string/object, and unclassified arguments with `<redacted>`. For
entries with any such argument, the entire body is `<redacted>` rather than the
OS-composed message. Public-only entries retain their OS-composed body.
Unavailable public arguments remain `null` or the store's string placeholder;
unsupported byte arguments are not read. Entries with inconsistent format and
component metadata are skipped. The SDK does not recover hidden values or
redact arbitrary literal or explicitly public content. Captured records enter the same bounded queue and upload
budgets as other SDK logs.

`stopOSLogCapture()` cancels the timer and prevents further enqueues, without
purging records already captured. Shutdown, reset, or replacement of the client
also stops capture; a new opt-in starts a new cursor without backfilling. Polls
run only while the process is scheduled and do not request background execution.
The app remains responsible for selecting safe messages and disclosing data sent.

## Privacy on Apple platforms

All three library products carry the same [privacy manifest](Sources/Bind/PrivacyInfo.xcprivacy)
through their shared `Bind` target. It declares diagnostic logs and caller-supplied
performance, product interaction, purchase and user ID data for the diagnostic and
analytics uses supported by Bind. These records are declared linked to the user
rather than assumed anonymous: an app can include an account ID in the same log.
The SDK does not implement advertising tracking or use tracking domains.
No device ID or user ID is added automatically.

The SDK does not read a device ID, generate a persistent device/user identifier,
automatically capture user interactions, or install a crash reporter. It generates
a random ID per batch for retry deduplication. It sends the log timestamp, severity,
body (including literal parts and interpolation values where provided), call site,
attributes and any caller-provided trace/span IDs or edge-parsed fields, along with
service, environment, release, drop counts and the ingest key. The SwiftLog handler sends the rendered
message, metadata and any attached error. There is no dedicated user ID API:
if needed, the app can supply an ID in its log values or attributes.

The persistent queue reads metadata of its own files, including file sizes, to
validate stored batches and enforce the queue cap (`C617.1`, Apple's file timestamp
API category; see [approved reasons](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons)).
Use a cache directory inside the app or its app group container on iOS. The queue does not read file timestamps for the event clock or send filesystem
metadata; event timestamps use wall-clock time. Network and power state control
local upload eligibility, not user profiling.

The app controls what it logs. Keep secrets and unnecessary personal information
out of messages, typed values, metadata and identifiers before logging; the SDK
does not redact arbitrary caller content before uploading it. Review the actual
data, purpose and linkage in your app, including any additional categories (for
example user-generated text or crash logs) you choose to send and any other SDKs
or handlers you enable. HTTP requests expose their source IP to the receiving
infrastructure, even though the SDK does not put it in the log payload. Assess
retention and use by the configured endpoint and its infrastructure too.
Disclose those practices in your app's privacy information
and App Store privacy details as applicable. The SDK manifest is not a substitute
for the app developer's assessment of the complete app and backend, nor a guarantee
of App Store acceptance.

See Apple's [privacy manifest guidance](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files),
[data categories](https://developer.apple.com/documentation/bundleresources/describing-data-use-in-privacy-manifests),
[required-reason APIs](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api)
and [App Store privacy details](https://developer.apple.com/app-store/app-privacy-details/).

## SwiftLog backend

Select the separate `BindSwiftLog` library product for an application using
[SwiftLog](https://github.com/apple/swift-log). The `Bind` target itself
does not import or link SwiftLog or Vapor. Package resolution requires Swift 6.2
for the pinned SwiftLog dependency.

Install the handler explicitly, before creating framework loggers:

```swift
import Bind
import BindSwiftLog
import Logging

let client = Bind.start(key: "your-write-only-ingest-key", service: "checkout")
LoggingSystem.bootstrap({ label, provider in
    BindLogHandler(label: label, sink: client, metadataProvider: provider)
}, metadataProvider: nil)
let logger = Logger(label: "checkout")
logger.info("order \(42) paid", metadata: ["order-id": "42"])
// At application shutdown: await Bind.shutdown()
```

Use the same client for native Bind logging and SwiftLog; the handler does not
create its own queue or HTTP transport. The default threshold is `.info`, and
each SwiftLog logger can set its own `logLevel`. All seven SwiftLog levels map
to Bind severities, with `.critical` mapping to `.fatal`.

SwiftLog supplies a rendered message and the caller's file, function and line,
not literal parts or typed arguments. These records have no `tpl`. The handler
passes the location through unchanged (a logging wrapper must forward the
original call site if it wants to preserve it). It renders metadata values with
SwiftLog's string descriptions to fit Bind's string-valued attributes. Per-call
metadata overrides provider metadata, which overrides logger metadata.
`swift-log.label` and `swift-log.source` are reserved attributes for the actual
SwiftLog label and source. An attached SwiftLog error populates
`error.message` and `error.type`. The handler emits synchronously to the
existing bounded, non-throwing client queue.

See the [Vapor example](../examples/swift-vapor/) for a local loopback
integration fixture and its Linux CI check.

## Local verification

```sh
cd sdk-swift
swift test
swift build -c release -Xswiftc -warnings-as-errors
# Use a dedicated, already booted iOS simulator UUID:
xcodebuild -scheme Bind-Package -destination "platform=iOS Simulator,id=$SIMULATOR_UDID" \
  -parallel-testing-enabled NO -onlyUsePackageVersionsFromResolvedFile test
```

The unreachable-gateway test closes a local TCP listener, logs disposable records,
asserts actual failed requests and persisted payloads, then reopens the listener
and checks automatic retry, batch identity, byte equality, and record uniqueness.
