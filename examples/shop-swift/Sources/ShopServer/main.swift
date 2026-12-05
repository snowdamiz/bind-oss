import Bind
import BindSwiftLog
import Foundation
import Logging
import Vapor

enum Release: String {
    case v1, v2
}

enum Stage: String, CaseIterable, Sendable {
    case signup, browse, checkout, payment

    var previous: Stage? {
        switch self {
        case .signup: nil
        case .browse: .signup
        case .checkout: .browse
        case .payment: .checkout
        }
    }
}

struct ShopEvent: Content, Sendable {
    let id: String
    let day: String
    let visitor: String
    let sku: String
    let cents: Int
    let fail: Bool
    let latency_ms: Int

    var metadata: Logger.Metadata {
        ["event_id": .string(id), "day": .string(day), "visitor": .string(visitor), "sku": .string(sku)]
    }
}

actor Funnel {
    private var visitors: [String: Stage] = [:]

    func advance(_ visitor: String, to stage: Stage) -> Bool {
        guard visitors[visitor] == stage.previous else { return false }
        visitors[visitor] = stage
        return true
    }
}

enum DemoError: Error {
    case usage
    case noAddress
    case syntheticDecline
}

func paidV1(_ e: ShopEvent, logger: Logger) {
    logger.info("order \(e.id) paid \(e.cents) cents", metadata: e.metadata.merging([
        "event": "shop.payment", "cents": .stringConvertible(e.cents), "latency_ms": .stringConvertible(e.latency_ms)
    ]) { _, new in new })
}

func paidV2(_ e: ShopEvent, logger: Logger) {
    let dollars = Double(e.cents) / 100
    logger.info("payment accepted for order \(e.id): \(dollars) dollars", metadata: e.metadata.merging([
        "event": "shop.payment", "dollars": .stringConvertible(dollars), "latency_ms": .stringConvertible(e.latency_ms)
    ]) { _, new in new })
}

let arguments = CommandLine.arguments
guard arguments.count == 3, let release = Release(rawValue: arguments[1]),
      let port = UInt16(arguments[2]), port > 0 else {
    throw DemoError.usage
}
let environment = ProcessInfo.processInfo.environment
let endpoint: URL
let key: String
let env: String
if environment["SHOP_INGEST_ENDPOINT"] != nil || environment["SHOP_INGEST_KEY"] != nil {
    guard let raw = environment["SHOP_INGEST_ENDPOINT"], let url = URL(string: raw), url.scheme == "https",
          let configuredKey = environment["SHOP_INGEST_KEY"], !configuredKey.isEmpty else {
        throw DemoError.usage
    }
    endpoint = url
    key = configuredKey
    env = "staging"
} else {
    endpoint = URL(string: "http://127.0.0.1:\(port)")!
    key = "shop-local-demo"
    env = "fixture"
}

let client = BindClient(configuration: BindConfiguration(
    ingestKey: key, service: "shop-swift", env: env, release: release.rawValue,
    endpoint: endpoint, offlineQueue: .disabled, enableLifecycleFlush: false
))
LoggingSystem.bootstrap({ label, provider in
    BindLogHandler(label: label, sink: client, metadataProvider: provider)
}, metadataProvider: nil)

func serve() async throws {
    let app = try await Application.make(Environment(name: "fixture", arguments: ["ShopServer"]))
    let funnel = Funnel()
    do {
        for stage in Stage.allCases {
            app.post(PathComponent.constant(stage.rawValue)) { request async throws -> Response in
                let e = try request.content.decode(ShopEvent.self)
                guard e.cents > 0, e.cents <= 100000, e.latency_ms >= 0, e.latency_ms <= 1000 else {
                    return Response(status: .badRequest)
                }
                guard await funnel.advance(e.visitor, to: stage) else {
                    return Response(status: .conflict)
                }
                let logger = request.logger
                switch stage {
                case .signup:
                    logger.info("shop.signup", metadata: e.metadata)
                case .browse:
                    logger.info("shop.browse", metadata: e.metadata)
                case .checkout:
                    logger.info("shop.checkout", metadata: e.metadata.merging(["cents": .stringConvertible(e.cents)]) { _, new in new })
                case .payment:
                    try await Task.sleep(for: .milliseconds(e.latency_ms))
                    do {
                        if e.fail { throw DemoError.syntheticDecline }
                        switch release {
                        case .v1: paidV1(e, logger: logger)
                        case .v2: paidV2(e, logger: logger)
                        }
                    } catch DemoError.syntheticDecline {
                        logger.error("shop.payment.failed", metadata: e.metadata.merging([
                            "message": "synthetic payment declined", "latency_ms": .stringConvertible(e.latency_ms)
                        ]) { _, new in new })
                        return Response(status: .paymentRequired, body: .init(string: "declined"))
                    }
                }
                return Response(status: .ok, body: .init(string: "ok"))
            }
        }
        try await app.asyncBoot()
        let server = app.http.server.shared
        try await server.start(address: .hostname("127.0.0.1", port: 0))
        guard let actualPort = server.localAddress?.port else { throw DemoError.noAddress }
        FileHandle.standardOutput.write(Data("SHOP_PORT=\(actualPort)\n".utf8))
        // The local driver holds stdin open, then closes it to request a graceful flush.
        await Task.detached { _ = readLine() }.value
        await server.shutdown()
    } catch {
        try await app.asyncShutdown()
        throw error
    }
    try await app.asyncShutdown()
}

do {
    try await serve()
} catch {
    await client.shutdown()
    throw error
}
await client.shutdown()
