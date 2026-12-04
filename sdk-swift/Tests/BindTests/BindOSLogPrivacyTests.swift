#if os(iOS) || os(macOS)
import XCTest
@testable import Bind

final class BindOSLogPrivacyTests: XCTestCase {
    func testOnlyKnownPublicPlaceholdersAreAdmitted() {
        for placeholder in ["%{public}lld", "%{public}llu", "%{public}f", "%{public}s",
                            "%{public}@", "%lld", "%llu", "%d", "%08x", "%.2f"] {
            XCTAssertTrue(BindOSLogPoller.isPublicPlaceholder(placeholder), placeholder)
        }
        for placeholder in ["%{private}s", "%{sensitive}s", "%{private}lld", "%s", "%@",
                            "%{private,mask.hash}s", "%{mask.hash}d", "%{public,private}d",
                            "%{sensitive,public}d", "%{unknown}d", "%{public}.*s",
                            "%{public}d%{private}s", "%{public}d\n", "%p", "%P", ""] {
            XCTAssertFalse(BindOSLogPoller.isPublicPlaceholder(placeholder), placeholder)
        }
    }
}
#endif
