// swift-tools-version: 6.0

import PackageDescription

let package = Package(
    name: "Bind",
    platforms: [
        .iOS(.v15),
        .macOS(.v12),
    ],
    products: [
        .library(
            name: "Bind",
            targets: ["Bind"]
        ),
        .library(name: "BindSwiftLog", targets: ["BindSwiftLog"]),
    ],
    dependencies: [
        .package(url: "https://github.com/apple/swift-log.git", exact: "1.16.2"),
    ],
    targets: [
        .target(
            name: "Bind",
            dependencies: [],
            resources: [.process("PrivacyInfo.xcprivacy")]
        ),
        .target(
            name: "BindSwiftLog",
            dependencies: ["Bind", .product(name: "Logging", package: "swift-log")]
        ),
        .testTarget(
            name: "BindSwiftLogTests",
            dependencies: ["BindSwiftLog", "Bind", .product(name: "Logging", package: "swift-log")]
        ),
        .testTarget(
            name: "BindTests",
            dependencies: ["Bind"]
        ),
    ]
)
