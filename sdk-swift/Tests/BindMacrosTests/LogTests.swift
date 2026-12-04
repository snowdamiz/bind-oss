import Bind
import BindMacros
import Foundation
import XCTest

final class LogTests: XCTestCase {
    override func tearDown() {
        Bind.reset()
        super.tearDown()
    }

    func testCompiledMacroPreservesTypedValuesSourceOrderAndWire() throws {
        let sink = BindMemorySink()
        Bind.setSink(sink)
        var evaluations: [Int] = []
        func next(_ number: Int) -> Int {
            evaluations.append(number)
            return number * 2
        }
        let label = "sample"
        let expectedFile = #fileID
        let expectedFunction = #function
        let expectedLine = UInt(#line) + 1
        #log("name=\(label) values=\(next(3))\(next(4)) decimal=\(1.25) flag=\(true)")

        XCTAssertEqual(evaluations, [3, 4])
        XCTAssertEqual(sink.records.count, 1)
        let record = try XCTUnwrap(sink.records.first)
        let expectedAttrs = [
            "bind.swift.interpolation.0": "label",
            "bind.swift.interpolation.1": "next(3)",
            "bind.swift.interpolation.2": "next(4)",
            "bind.swift.interpolation.3": "1.25",
            "bind.swift.interpolation.4": "true",
        ]
        let template = BindTemplate(
            strings: ["name=", " values=", "", " decimal=", " flag=", ""],
            args: [.string("sample"), .int(6), .int(8), .double(1.25), .bool(true)]
        )
        XCTAssertEqual(record.attrs, expectedAttrs)
        XCTAssertEqual(record.tpl, template)
        XCTAssertEqual(record.body, .string("name=sample values=68 decimal=1.25 flag=true"))
        XCTAssertEqual(record.severity, .info)
        XCTAssertEqual(record.callsite, BindCallsite(file: expectedFile, line: expectedLine, function: expectedFunction))

        let envelope = BindBatchEnvelope(service: "synthetic", env: "test", release: "0", records: [record])
        let bytes = try envelope.encodeJSON(sortedKeys: true)
        let decoded = try JSONDecoder().decode(BindBatchEnvelope.self, from: bytes)
        XCTAssertEqual(decoded, envelope)
        let raw = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        let records = try XCTUnwrap(raw["records"] as? [[String: Any]])
        let encoded = try XCTUnwrap(records.first)
        XCTAssertEqual(Set(encoded.keys), ["ts", "severity", "body", "tpl", "callsite", "attrs"])
        XCTAssertEqual(encoded["attrs"] as? [String: String], expectedAttrs)
        let wireTemplate = try XCTUnwrap(encoded["tpl"] as? [String: Any])
        XCTAssertEqual(wireTemplate["strings"] as? [String], template.strings)
        XCTAssertEqual(wireTemplate["args"] as? [NSObject], ["sample" as NSString, NSNumber(value: 6), NSNumber(value: 8), NSNumber(value: 1.25), NSNumber(value: true)])
        let wireCallsite = try XCTUnwrap(encoded["callsite"] as? [String: Any])
        XCTAssertEqual(wireCallsite["file"] as? String, expectedFile)
        XCTAssertEqual(wireCallsite["line"] as? UInt, expectedLine)
        XCTAssertEqual(wireCallsite["function"] as? String, expectedFunction)
    }

    func testRawMultilineEscapedAndLabeledInterpolations() throws {
        let sink = BindMemorySink()
        Bind.setSink(sink)
        let number = 7
        let payload = ["count": number]
        let rawLine = UInt(#line) + 1
        #log(#"literal \(notAnExpression) quoted="example" actual=\#(number + 1)"#)
        let multilineLine = UInt(#line) + 1
        #log("""
            first \(number)
            second \("quoted \\" + "text")
            third \(json: payload)
            """)
        #log("escaped \\(notAnExpression) newline\n tab\t \(number)")
        #log("literal only")
        Bind.log.info("direct \(number)")
        #log("nested=\("sample \(number)")")

        let records = sink.records
        XCTAssertEqual(records.count, 6)
        XCTAssertEqual(records[0].tpl, BindTemplate(
            strings: [#"literal \(notAnExpression) quoted="example" actual="#, ""],
            args: [.int(8)]
        ))
        XCTAssertEqual(records[0].attrs, ["bind.swift.interpolation.0": "number + 1"])
        XCTAssertEqual(records[0].callsite?.line, rawLine)
        XCTAssertEqual(records[1].tpl, BindTemplate(
            strings: ["first ", "\nsecond ", "\nthird ", ""],
            args: [.int(7), .string("quoted \\text"), .object(["count": .int(7)])]
        ))
        XCTAssertEqual(records[1].attrs, [
            "bind.swift.interpolation.0": "number",
            "bind.swift.interpolation.1": #""quoted \\" + "text""#,
            "bind.swift.interpolation.2": "payload",
        ])
        XCTAssertEqual(records[1].callsite?.line, multilineLine)
        XCTAssertEqual(records[2].tpl, BindTemplate(strings: ["escaped \\(notAnExpression) newline\n tab\t ", ""], args: [.int(7)]))
        XCTAssertEqual(records[2].attrs, ["bind.swift.interpolation.0": "number"])
        XCTAssertNil(records[3].attrs)
        XCTAssertEqual(records[3].tpl, BindTemplate(strings: ["literal only"], args: []))
        XCTAssertNil(records[4].attrs)
        XCTAssertEqual(records[4].tpl, BindTemplate(strings: ["direct ", ""], args: [.int(7)]))
        XCTAssertEqual(records[5].tpl, BindTemplate(strings: ["nested=", ""], args: [.string("sample 7")]))
        XCTAssertEqual(records[5].attrs, ["bind.swift.interpolation.0": #""sample \(number)""#])
    }
}
