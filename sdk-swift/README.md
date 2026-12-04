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
