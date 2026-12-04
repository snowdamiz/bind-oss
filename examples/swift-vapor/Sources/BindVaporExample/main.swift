import Bind
import BindSwiftLog
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import Logging
import Vapor

enum FixtureError: Error {
    case usage
    case missingAddress
    case unexpectedResponse
}

// Explicit local-only fixture: no environment credentials or default ingest endpoint.
let arguments = CommandLine.arguments
guard arguments.count == 3, arguments[1] == "--fixture",
      let gatewayPort = UInt16(arguments[2]), gatewayPort > 0
else {
    print("Usage: BindVaporExample --fixture <loopback-gateway-port>")
    throw FixtureError.usage
}

let client = BindClient(configuration: BindConfiguration(
    ingestKey: "bind-vapor-fixture",
    service: "vapor-example",
    env: "fixture",
    release: "local",
    endpoint: URL(string: "http://127.0.0.1:\(gatewayPort)")!,
    offlineQueue: .disabled,
    enableLifecycleFlush: false
))

LoggingSystem.bootstrap({ label, provider in
    BindLogHandler(label: label, sink: client, metadataProvider: provider)
}, metadataProvider: nil)

func order(_ request: Request) -> String {
    var logger = request.logger
    logger[metadataKey: "component"] = "checkout"
    logger[metadataKey: "collision"] = "logger"
    logger.debug("fixture filtered")
    logger.notice("order \(42) paid", metadata: ["collision": "call", "amount": "1999"],
                  source: "fixture.checkout")
    return "ok"
}

func exerciseVapor() async throws {
    let app = try await Application.make(Environment(name: "fixture", arguments: ["BindVaporExample"]))
    do {
        app.get("fixture", use: order)
        try await app.asyncBoot()

        let server = app.http.server.shared
        try await server.start(address: .hostname("127.0.0.1", port: 0))
        do {
            guard let port = server.localAddress?.port else { throw FixtureError.missingAddress }
            var request = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/fixture")!)
            request.setValue("fixture-request", forHTTPHeaderField: "X-Request-ID")
            request.timeoutInterval = 5
            let (data, response) = try await URLSession.shared.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200,
                  String(decoding: data, as: UTF8.self) == "ok"
            else {
                throw FixtureError.unexpectedResponse
            }
        } catch {
            await server.shutdown()
            throw error
        }
        await server.shutdown()
    } catch {
        try await app.asyncShutdown()
        throw error
    }
    try await app.asyncShutdown()
}

do {
    try await exerciseVapor()
} catch {
    await client.shutdown()
    throw error
}
await client.shutdown()
