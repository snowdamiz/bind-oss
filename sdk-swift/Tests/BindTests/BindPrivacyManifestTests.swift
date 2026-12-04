import Foundation
import XCTest
@testable import Bind

final class BindPrivacyManifestTests: XCTestCase {
    private struct Manifest: Decodable, Equatable {
        let NSPrivacyTracking: Bool
        let NSPrivacyTrackingDomains: [String]
        let NSPrivacyCollectedDataTypes: [Collected]
        let NSPrivacyAccessedAPITypes: [Accessed]
    }

    private struct Collected: Decodable, Equatable {
        let NSPrivacyCollectedDataType: String
        let NSPrivacyCollectedDataTypeLinked: Bool
        let NSPrivacyCollectedDataTypeTracking: Bool
        let NSPrivacyCollectedDataTypePurposes: [String]
    }

    private struct Accessed: Decodable, Equatable {
        let NSPrivacyAccessedAPIType: String
        let NSPrivacyAccessedAPITypeReasons: [String]
    }

    func testManifestInBuiltBindResourceBundle() throws {
        // Bundle.module is generated for the Bind target, not the test target.
        let url = try XCTUnwrap(Bundle.module.url(forResource: "PrivacyInfo", withExtension: "xcprivacy"))
        let data = try Data(contentsOf: url)
        let manifest = try PropertyListDecoder().decode(Manifest.self, from: data)
        XCTAssertEqual(manifest, Manifest(
            NSPrivacyTracking: false,
            NSPrivacyTrackingDomains: [],
            NSPrivacyCollectedDataTypes: [
                collected("OtherDiagnosticData", ["AppFunctionality"]),
                collected("PerformanceData", ["AppFunctionality"]),
                collected("ProductInteraction", ["Analytics"]),
                collected("PurchaseHistory", ["Analytics"]),
                collected("UserID", ["AppFunctionality", "Analytics"]),
            ],
            NSPrivacyAccessedAPITypes: [
                Accessed(
                    NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryFileTimestamp",
                    NSPrivacyAccessedAPITypeReasons: ["C617.1"]
                ),
            ]
        ))
        print("T174_PRIVACY bundle=\(url.path)")
    }

    private func collected(_ type: String, _ purposes: [String]) -> Collected {
        Collected(
            NSPrivacyCollectedDataType: "NSPrivacyCollectedDataType" + type,
            NSPrivacyCollectedDataTypeLinked: true,
            NSPrivacyCollectedDataTypeTracking: false,
            NSPrivacyCollectedDataTypePurposes: purposes.map { "NSPrivacyCollectedDataTypePurpose" + $0 }
        )
    }
}
