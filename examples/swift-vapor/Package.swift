// swift-tools-version: 6.2

import PackageDescription

let package = Package(
    name: "BindVaporExample",
    platforms: [.macOS(.v13)],
    dependencies: [
        .package(path: "../../sdk-swift"),
        .package(url: "https://github.com/apple/swift-log.git", exact: "1.16.2"),
        .package(url: "https://github.com/vapor/vapor.git", exact: "4.122.4"),
    ],
    targets: [
        .executableTarget(
            name: "BindVaporExample",
            dependencies: [
                .product(name: "Bind", package: "sdk-swift"),
                .product(name: "BindSwiftLog", package: "sdk-swift"),
                .product(name: "Logging", package: "swift-log"),
                .product(name: "Vapor", package: "vapor"),
            ]
        ),
    ]
)
