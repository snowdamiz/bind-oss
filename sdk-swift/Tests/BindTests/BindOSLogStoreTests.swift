#if os(iOS) && targetEnvironment(simulator)
import Foundation
import OSLog
import XCTest
@testable import Bind

final class BindOSLogStoreTests: XCTestCase {
    func testOptInCurrentProcessLoggerDeliversRealFormatOnce() async throws {
        let server = try FakeBindServer()
        defer { server.stop() }
        let client = BindClient(
            configuration: BindConfiguration(
                ingestKey: "bk_synthetic_t362", service: "oslog-fixture", endpoint: server.baseURL,
                flushInterval: 1, offlineQueue: .disabled, enableLifecycleFlush: false
            ),
            environmentMonitor: BindManualEnvironmentMonitor(initial: BindUploadConditions(isOnline: true))
        )
        defer { client.stopOSLogCapture() }
        // A unique exact pair limits all store reads to this disposable fixture.
        let subsystem = "dev.bind.fixture.\(UUID().uuidString)"
        let category = "t362"
        let logger = Logger(subsystem: subsystem, category: category)
        logger.notice("fixture before opt-in")
        try await Task.sleep(nanoseconds: 200_000_000)
        XCTAssertTrue(server.requests.isEmpty)
        XCTAssertFalse(client.startOSLogCapture(subsystem: "", category: category))
        XCTAssertFalse(client.startOSLogCapture(subsystem: subsystem, category: category, interval: 1))
        let since = Date()
        XCTAssertTrue(client.startOSLogCapture(subsystem: subsystem, category: category, interval: 10))
        XCTAssertFalse(client.startOSLogCapture(subsystem: subsystem, category: category, interval: 10))

        let number: Int64 = -42
        let count: UInt64 = UInt64.max
        let amount: Double = 12.5
        let label = "synthetic"
        let privateLabel = "synthetic-private-\(UUID().uuidString)"
        let sensitiveLabel = "synthetic-sensitive-\(UUID().uuidString)"
        let defaultLabel = "synthetic-default-\(UUID().uuidString)"
        let privateNumber: Int64 = 76543210987654321
        for _ in 0..<2 {
            logger.notice("fixture \(number, privacy: .public) count \(count, privacy: .public) amount \(amount, privacy: .public) label \(label, privacy: .public)")
        }
        logger.error("fixture privacy \(privateLabel, privacy: .private) sensitive \(sensitiveLabel, privacy: .sensitive) default \(defaultLabel) private number \(privateNumber, privacy: .private) count \(number) label \(label, privacy: .public)")
        Logger(subsystem: subsystem, category: "excluded").notice("fixture wrong category")
        Logger(subsystem: subsystem + ".excluded", category: category).notice("fixture wrong subsystem")

        let delivered = await server.waitForRequests(count: 1, timeout: 20)
        XCTAssertTrue(delivered, "Current-process OSLogStore must deliver real synthetic Logger entries")
        guard delivered else { await client.shutdown(); return }
        // Read the genuine source data independently, not from the SDK's output or a mocked entry.
        let store = try OSLogStore(scope: .currentProcessIdentifier)
        let predicate = NSPredicate(format: "subsystem == %@ AND category == %@", subsystem, category)
        let source = try store.getEntries(matching: predicate).compactMap { item -> OSLogEntryLog? in
            guard let entry = item as? OSLogEntryLog, entry.processIdentifier == ProcessInfo.processInfo.processIdentifier,
                  entry.subsystem == subsystem, entry.category == category, entry.date >= since else { return nil }
            return entry
        }
        XCTAssertEqual(source.count, 3)
        let notices = source.filter { $0.level == .notice }
        XCTAssertEqual(notices.count, 2)
        let notice = try XCTUnwrap(notices.first)
        XCTAssertEqual(notice.formatString, "fixture %{public}lld count %{public}llu amount %{public}f label %{public}s")
        let privacy = try XCTUnwrap(source.first { $0.level == .error })
        XCTAssertEqual(privacy.formatString, "fixture privacy %{private}s sensitive %{sensitive}s default %s private number %{private}lld count %lld label %{public}s")
        XCTAssertEqual(privacy.components.map(\.placeholder), ["%{private}s", "%{sensitive}s", "%s", "%{private}lld", "%lld", "%{public}s", ""])

        // Two more poll deadlines (with leeway) have passed before stopping; replaying
        // the same snapshot must not enqueue anything a second time.
        try await Task.sleep(nanoseconds: 21_000_000_000)
        await client.flush()
        client.stopOSLogCapture()
        logger.notice("fixture after stop")
        try await Task.sleep(nanoseconds: 11_000_000_000)
        await client.flush()
        await client.shutdown()
        XCTAssertFalse(client.startOSLogCapture(subsystem: subsystem, category: category, interval: 10))

        let requests = server.requests
        XCTAssertEqual(requests.count, 1)
        XCTAssertTrue(requests.allSatisfy { $0.method == "POST" && $0.path == "/v1/batch" && $0.headers["content-encoding"] == "gzip" })
        let records = requests.flatMap { $0.envelope?.records ?? [] }
        XCTAssertEqual(records.count, 3, "No duplicate, pre-opt-in, excluded, or post-stop entries")
        XCTAssertTrue(records.allSatisfy { $0.callsite == nil })
        let capturedNotices = records.filter { $0.severity == .notice }
        XCTAssertEqual(capturedNotices.count, 2)
        for record in capturedNotices {
            XCTAssertEqual(record.attrs, ["oslog.format_string": notice.formatString, "oslog.subsystem": subsystem, "oslog.category": category])
            XCTAssertEqual(record.body, .string(notice.composedMessage))
            XCTAssertEqual(record.tpl, BindTemplate(
                strings: ["fixture ", " count ", " amount ", " label ", ""],
                args: [.int(number), .uint(count), .double(amount), .string(label)]
            ))
        }
        let capturedPrivacy = try XCTUnwrap(records.first { $0.severity == .error })
        XCTAssertEqual(capturedPrivacy.attrs, ["oslog.format_string": privacy.formatString, "oslog.subsystem": subsystem, "oslog.category": category])
        XCTAssertEqual(capturedPrivacy.body, .string("<redacted>"))
        XCTAssertEqual(capturedPrivacy.tpl, BindTemplate(
            strings: ["fixture privacy ", " sensitive ", " default ", " private number ", " count ", " label ", ""],
            args: [.string("<redacted>"), .string("<redacted>"), .string("<redacted>"), .string("<redacted>"), .int(number), .string(label)]
        ))
        let wire = try XCTUnwrap(requests.first?.decompressedBody)
        let json = String(decoding: wire, as: UTF8.self)
        XCTAssertFalse([privateLabel, sensitiveLabel, defaultLabel, String(privateNumber)].contains { json.contains($0) },
                       "Source-private values must never appear anywhere in the uploaded envelope")
        print("T362_WIRE records=\(records.count) requests=\(requests.count) real_format=\(notice.formatString.debugDescription) privacy_format=\(privacy.formatString.debugDescription) private_fields_redacted=true")
    }
}
#endif
