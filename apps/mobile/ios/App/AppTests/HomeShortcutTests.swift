// AUTHORED-BY Claude Opus 5.6
import Foundation
import WebKit
import XCTest
@testable import App

final class HomeShortcutTests: XCTestCase {
    private let remote = URL(string: "https://suite.example")
    private let local = URL(string: "capacitor://localhost")

    func testOpensOnlyTheListedActionsAtTheAppOrigin() throws {
        let types = try XCTUnwrap(Bundle.main.object(forInfoDictionaryKey: "UIApplicationShortcutItems") as? [[String: Any]])
            .compactMap { $0["UIApplicationShortcutItemType"] as? String }
        XCTAssertEqual(Set(types), Set(HomeShortcut.paths.keys))
        XCTAssertEqual(types.count, HomeShortcut.paths.count)
        for (type, path) in HomeShortcut.paths {
            XCTAssertEqual(HomeShortcut.target(type: type, serverURL: remote, localURL: local)?.absoluteString,
                           "https://suite.example" + path)
            XCTAssertEqual(HomeShortcut.target(type: type, serverURL: local, localURL: local)?.absoluteString,
                           "capacitor://localhost" + path)
        }
        for type in ["", "/docs/new", "org.jeswr.suite.shortcut.other", "https://evil.example/"] {
            XCTAssertNil(HomeShortcut.target(type: type, serverURL: remote, localURL: local), type)
        }
        let task = "org.jeswr.suite.shortcut.task"
        XCTAssertNil(HomeShortcut.target(type: task, serverURL: nil, localURL: local))
        XCTAssertNil(HomeShortcut.target(type: task, serverURL: URL(string: "file:///tmp"), localURL: local))
    }

    /// Notifications, search results and an open item had no way back but the tab bar.
    func testASwipeFromTheEdgeGoesBack() {
        let view = SuiteWebView(frame: .zero, configuration: WKWebViewConfiguration())
        XCTAssertTrue(view.allowsBackForwardNavigationGestures)
    }

    /// The deep-link vectors Android runs, as paths: iOS must refuse everything Android refuses.
    func testRefusesEveryPathAndroidRefuses() throws {
        let file = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("test/vectors/deep-links.json")
        let vectors = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        let server = try XCTUnwrap(remote)
        let prefix = "org.jeswr.suite.link://open/"
        var checked = 0
        for item in try XCTUnwrap(vectors["cases"] as? [[Any]]) {
            guard let link = item[0] as? String, link.hasPrefix(prefix), item[1] is NSNull else { continue }
            let path = "/" + link.dropFirst(prefix.count)
            XCTAssertNil(HomeShortcut.resolve(path, at: server), path)
            checked += 1
        }
        XCTAssertGreaterThan(checked, 20)
    }

    func testTheFirstLoadGoesToTheChosenPageAndLaterLoadsAreUnchanged() throws {
        let view = SuiteWebView(frame: .zero, configuration: WKWebViewConfiguration())
        let chosen = try XCTUnwrap(URL(string: "https://suite.example/tasks/"))
        let start = URLRequest(url: try XCTUnwrap(remote))
        view.startURL = chosen
        XCTAssertEqual(view.redirected(start).url, chosen)
        XCTAssertNil(view.startURL)
        XCTAssertEqual(view.redirected(start), start)
        // The web view's own loads go through it.
        view.startURL = URL(string: "about:blank")
        _ = view.load(URLRequest(url: try XCTUnwrap(URL(string: "about:blank"))))
        XCTAssertNil(view.startURL)
    }
}
