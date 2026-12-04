import Bind
import BindSwiftLog
import Logging
import XCTest

final class BindLogHandlerTests: XCTestCase {
    func testLevelsAndThreshold() {
        let sink = BindMemorySink()
        var logger = Logger(label: "levels") { BindLogHandler(label: $0, sink: sink) }

        logger.debug("filtered")
        logger.info("default info")
        logger.logLevel = .trace
        for level in Logger.Level.allCases {
            logger.log(level: level, "level \(level)")
        }

        XCTAssertEqual(sink.records.map(\.severity.rawValue), [9, 1, 5, 9, 10, 13, 17, 21])
        XCTAssertEqual(sink.records.map(\.body), [
            .string("default info"), .string("level trace"), .string("level debug"),
            .string("level info"), .string("level notice"), .string("level warning"),
            .string("level error"), .string("level critical"),
        ])
        XCTAssertTrue(sink.records.allSatisfy { $0.tpl == nil })
    }

    func testMetadataPrecedenceValueSemanticsAndCallsite() {
        let sink = BindMemorySink()
        var logger = Logger(label: "test.logger") { label in
            BindLogHandler(label: label, sink: sink, metadataProvider: .init {
                ["fromProvider": "yes", "providerWins": "provider", "collision": "provider"]
            })
        }
        logger[metadataKey: "collision"] = "logger"
        logger[metadataKey: "providerWins"] = "base"
        logger[metadataKey: "loggerOnly"] = "original"
        logger[metadataKey: "removed"] = "old"
        logger[metadataKey: "removed"] = nil

        var child = logger
        child.logLevel = .error
        child[metadataKey: "loggerOnly"] = "child"
        child.info("filtered child")
        let expectedLine = UInt(#line) + 1
        logger.info("order \(42)", metadata: [
            "collision": "call", "callOnly": .stringConvertible(7),
            "array": ["a", "b"], "dictionary": ["key": "value"],
            "swift-log.source": "not-the-source", "swift-log.label": "not-the-label",
        ], source: "orders")
        child.error("child", source: "child.module", file: "Wrapper/Original.swift",
                    function: "submit()", line: 123)
        logger.info("original")

        let records = sink.records
        XCTAssertEqual(records.count, 3)
        guard records.count == 3 else { return }
        XCTAssertEqual(records[0].body, .string("order 42"))
        XCTAssertNil(records[0].tpl)
        XCTAssertEqual(records[0].callsite, BindCallsite(file: #fileID, line: expectedLine, function: #function))
        XCTAssertEqual(records[0].attrs, [
            "collision": "call", "providerWins": "provider", "fromProvider": "yes",
            "loggerOnly": "original", "callOnly": "7", "array": "[\"a\", \"b\"]",
            "dictionary": "[\"key\": \"value\"]", "swift-log.source": "orders",
            "swift-log.label": "test.logger",
        ])
        XCTAssertEqual(records[1].callsite, BindCallsite(file: "Wrapper/Original.swift", line: 123, function: "submit()"))
        XCTAssertEqual(records[1].attrs?["swift-log.source"], "child.module")
        XCTAssertEqual(records[1].attrs?["loggerOnly"], "child")
        XCTAssertEqual(records[2].attrs?["loggerOnly"], "original")
        XCTAssertEqual(records[2].attrs?["swift-log.source"], "BindSwiftLogTests")
        XCTAssertEqual(records[2].attrs?["collision"], "provider")
        XCTAssertNil(records[2].attrs?["callOnly"])
        XCTAssertNil(records[2].attrs?["removed"])
    }

    func testAttachedErrorIsMetadataNotASecondRecord() {
        struct FixtureError: Error, CustomStringConvertible {
            let description = "fixture error"
        }

        let sink = BindMemorySink()
        let logger = Logger(label: "errors") { BindLogHandler(label: $0, sink: sink) }
        logger.error("operation failed", error: FixtureError(), metadata: ["attempt": "2"])

        XCTAssertEqual(sink.records.count, 1)
        guard let record = sink.records.first else { return }
        XCTAssertEqual(record.body, .string("operation failed"))
        XCTAssertEqual(record.severity, .error)
        XCTAssertNil(record.tpl)
        XCTAssertEqual(record.attrs?["attempt"], "2")
        XCTAssertEqual(record.attrs?["error.message"], "fixture error")
        XCTAssertEqual(record.attrs?["error.type"], String(reflecting: FixtureError.self))
    }

}
