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
storage. No device ID is collected by this SDK.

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
xcodebuild -scheme Bind -destination "platform=iOS Simulator,id=$SIMULATOR_UDID" \
  -parallel-testing-enabled NO \
  -only-testing:BindTests/BindOfflineLifecycleBudgetTests test
```

The unreachable-gateway test closes a local TCP listener, logs disposable records,
asserts actual failed requests and persisted payloads, then reopens the listener
and checks automatic retry, batch identity, byte equality, and record uniqueness.
