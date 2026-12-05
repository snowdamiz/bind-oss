#if os(iOS)
import Bind
import Foundation
import OSLog
import SwiftUI

private let subsystem = "dev.bind.example.shop"
private let category = "synthetic-checkout"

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

@main
struct ShopApp: App {
    @State private var release = "v1"
    @State private var status = "Ready for local synthetic checkout"
    @State private var running = false

    var body: some Scene {
        WindowGroup {
            VStack(spacing: 20) {
                Text(status)
                Picker("Release", selection: $release) {
                    Text("v1 — cents").tag("v1")
                    Text("v2 — dollars").tag("v2")
                }.pickerStyle(.segmented)
                Button("Run synthetic checkout") {
                    Task { await run() }
                }.disabled(running)
            }.padding()
            .task {
                if ProcessInfo.processInfo.environment["SHOP_AUTO_RUN"] == "1" && !running {
                    release = ProcessInfo.processInfo.environment["SHOP_RELEASE"] == "v2" ? "v2" : "v1"
                    await run()
                }
            }
        }
    }

    @MainActor
    private func run() async {
        running = true
        status = "Running synthetic checkout"
        defer { running = false }
        let environment = ProcessInfo.processInfo.environment
        let port = environment["SHOP_GATEWAY_PORT"].flatMap(UInt16.init) ?? 8787
        let endpoint = URL(string: "http://127.0.0.1:\(port)")!
        let client = Bind.start(configuration: BindConfiguration(
            ingestKey: "shop-local-demo", service: "shop-ios", env: "fixture", release: release,
            endpoint: endpoint, offlineQueue: .disabled, enableLifecycleFlush: false
        ))
        let oslog = Logger(subsystem: subsystem, category: category)
        guard client.startOSLogCapture(subsystem: subsystem, category: category, interval: 10) else {
            status = "OSLog capture unavailable"
            await Bind.shutdown()
            return
        }

        let order = "ios-demo-order"
        let cents = 1299
        Bind.log.info("signup \(order)")
        ShopWrapper.info("browse \(order) sku demo-mug")
        Bind.log.info("checkout \(order)")
        oslog.notice("shop OSLog checkout \(cents, privacy: .public) cents")
        if release == "v1" {
            Bind.log.info("order \(order) paid \(cents) cents")
        } else {
            Bind.log.info("payment accepted for order \(order): \(Double(cents) / 100) dollars")
        }

        // Apple stores notice messages best-effort; wait for the opted-in poller.
        try? await Task.sleep(nanoseconds: 12_000_000_000)
        client.stopOSLogCapture()
        await Bind.shutdown()
        status = "Synthetic checkout finished"
        if environment["SHOP_AUTO_RUN"] == "1" {
            FileHandle.standardOutput.write(Data("SHOP_IOS_COMPLETE=\(release)\n".utf8))
        }
    }
}
#else
@main
enum ShopApp {
    static func main() {
        print("Build ShopApp.xcodeproj for an iOS device or simulator.")
    }
}
#endif
