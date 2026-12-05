# Swift shop demo

The shop has two targets. [ShopServer](Sources/ShopServer/main.swift) is a Vapor server that uses the Bind swift-log handler. [ShopApp](Sources/ShopApp/ShopApp.swift) is a SwiftUI app that logs a single synthetic checkout using Bind and an opt-in OSLog capture.

The iOS wrapper preserves the caller's file, line, and function through default arguments:

<!-- source: shop-swift/Sources/ShopApp/ShopApp.swift -->
```swift
enum ShopWrapper {
    static func info(
        _ message: BindMessage,
        file: String = #fileID,
        line: UInt = #line,
        function: String = #function
    ) {
        Bind.log.info(message, file: file, line: line, function: function)
    }
}
```

The Linux server installs the Bind handler into swift-log:

<!-- source: shop-swift/Sources/ShopServer/main.swift -->
```swift
LoggingSystem.bootstrap({ label, provider in
    BindLogHandler(label: label, sink: client, metadataProvider: provider)
}, metadataProvider: nil)
```

These excerpts come from the compiled app and server. The iOS app uses the shared `ShopApp` Xcode scheme, its own locked package resolution, and the `dev.bind.example.shop` bundle identifier.

See [traffic instructions](../shop-traffic/README.md) for the Linux server and the dedicated iOS simulator checks. The iOS fixture requires a real captured OSLog record as well as the direct and wrapped logs. The prior uninstrumented local run failed that check. Do not treat app completion or the presence of an OSLog entry in the simulator log as delivery to Bind.
