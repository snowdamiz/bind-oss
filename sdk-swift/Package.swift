// swift-tools-version: 6.0

import PackageDescription
import CompilerPluginSupport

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
        .library(name: "BindMacros", targets: ["BindMacros"]),
    ],
    dependencies: [
        .package(url: "https://github.com/apple/swift-log.git", exact: "1.16.2"),
        .package(url: "https://github.com/swiftlang/swift-syntax.git", exact: "602.0.0"),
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
        .macro(
            name: "BindMacroPlugin",
            dependencies: [
                .product(name: "SwiftCompilerPlugin", package: "swift-syntax"),
                .product(name: "SwiftSyntax", package: "swift-syntax"),
                .product(name: "SwiftSyntaxBuilder", package: "swift-syntax"),
                .product(name: "SwiftSyntaxMacros", package: "swift-syntax"),
            ]
        ),
        .target(name: "BindMacros", dependencies: ["Bind", "BindMacroPlugin"]),
        .testTarget(name: "BindMacrosTests", dependencies: ["Bind", "BindMacros"]),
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
