// swift-tools-version: 6.2

import PackageDescription

let package = Package(
    name: "ShopSwift",
    platforms: [.macOS(.v13), .iOS(.v15)],
    products: [
        .executable(name: "ShopServer", targets: ["ShopServer"]),
        .executable(name: "ShopApp", targets: ["ShopApp"]),
    ],
    dependencies: [
        .package(path: "../../sdk-swift"),
        .package(url: "https://github.com/apple/swift-log.git", exact: "1.16.2"),
        .package(url: "https://github.com/vapor/vapor.git", exact: "4.122.4"),
    ],
    targets: [
        .executableTarget(
            name: "ShopServer",
            dependencies: [
                .product(name: "Bind", package: "sdk-swift"),
                .product(name: "BindSwiftLog", package: "sdk-swift"),
                .product(name: "Logging", package: "swift-log"),
                .product(name: "Vapor", package: "vapor"),
            ]
        ),
        .executableTarget(name: "ShopApp", dependencies: [.product(name: "Bind", package: "sdk-swift")]),
    ]
)
