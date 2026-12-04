# Vapor + Bind SwiftLog

This executable demonstrates installing the Bind handler before creating a
Vapor application. It starts a real HTTP server on a dynamically allocated
loopback port, requests its own `/fixture` route, then shuts down the app and
flushes the Bind client.

It is deliberately a local-only example: it requires `--fixture` with the port
of a local gateway, uses a disposable fixed ingest key, disables the persistent
queue, and does not read production ingest credentials. The Python fixture
receives actual POST requests and checks their gzip JSON payloads, including
Vapor's own route log and the route's application log, metadata, severity and
call site.

With Swift 6.2.4 or newer:

```sh
swift build --disable-automatic-resolution --product BindVaporExample -j 2
python3 verify.py "$(swift build --disable-automatic-resolution --show-bin-path)/BindVaporExample"
```

The independent example CI job uses Swift 6.2.4 because the resolved
security-patched Swift Crypto 5.x graph requires
[SE-0487](https://github.com/swiftlang/swift-evolution/blob/main/proposals/0487-extensible-enums.md),
implemented in Swift 6.2.3. The SDK core matrix remains on Swift 6.2.1.
Vapor and its transitive graph are restricted to this example package.
