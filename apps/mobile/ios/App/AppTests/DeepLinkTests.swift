// AUTHORED-BY Claude Opus 5.6
import Foundation
import XCTest
@testable import App

final class DeepLinkTests: XCTestCase {
    private let local = URL(string: "capacitor://localhost")

    /// The vectors Android runs: every link opens the same page here, or nothing.
    func testOpensAndRefusesWhatAndroidDoes() throws {
        let file = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("test/vectors/deep-links.json")
        let vectors = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        let cases = try XCTUnwrap(vectors["cases"] as? [[Any]])
        XCTAssertGreaterThan(cases.count, 30)
        for item in cases {
            let link = try XCTUnwrap(item[0] as? String)
            let target = DeepLink.path(link).flatMap {
                HomeShortcut.target(path: $0, serverURL: local, localURL: local)
            }
            XCTAssertEqual(target?.absoluteString, (item[1] as? String).map { "capacitor://localhost" + $0 }, link)
        }
        XCTAssertNil(DeepLink.path("org.jeswr.suite.link://open/" + String(repeating: "a", count: 2048)))
        XCTAssertEqual(DeepLink.path("org.jeswr.suite.link://open?x=1"), "/?x=1")
        XCTAssertNil(DeepLink.path("org.jeswr.suite.link://opened/drive"))
    }

    func testOnlyTheLinkSchemeIsRegistered() throws {
        let types = try XCTUnwrap(Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]])
        XCTAssertEqual(types.compactMap { $0["CFBundleURLSchemes"] as? [String] }, [[DeepLink.scheme]])
    }
}
