// AUTHORED-BY GPT-5.6 Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import Foundation
import XCTest

/// A thrown error fails the test after the diagnostic attachment is recorded.
private struct FixtureFailure: Error, CustomStringConvertible {
    let message: String
    var description: String { message }
}

final class FixtureTests: XCTestCase {
    /// Extra facts for the e2e-debug attachment, such as what happened around the foreign tap.
    private var debugContext = ""

    override func setUpWithError() throws {
        try super.setUpWithError()
        continueAfterFailure = false
    }

    // The fixture is ordinary remote content in the real app's WKWebView. Only accessibility
    // is used here: the application has no test-only JavaScript or launch-argument hooks.
    private func readResult(_ app: XCUIApplication, page: String, done: Bool, step: String,
                            timeout: TimeInterval = 45) throws -> (String, [String: Any]) {
        // WKWebView exposes aria-label as the accessibility label; the HTML id is not an identifier.
        let element = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier == %@ OR label == %@", "e2e-result", "e2e-result"))
            .firstMatch
        func foreground() -> Bool {
            // The foreign link queues UIApplication.open. An earlier activate() can finish
            // before Safari opens, so regain the foreground during polling as well.
            let state = app.state
            if state == .runningBackground || state == .runningBackgroundSuspended { app.activate() }
            // A terminated app must reach diagnostics; activate() would relaunch it and hide a crash.
            return state == .runningForeground
        }
        let present = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            foreground() && element.exists
        }, object: element)
        guard XCTWaiter.wait(for: [present], timeout: timeout) == .completed else {
            attachDebug(app, page: page, done: done, step: step, reason: "Missing fixture result element")
            throw FixtureFailure(message: "Missing fixture result element")
        }
        // The textarea's accessibility value can be cut short for a long result, while WebKit also
        // exposes the same text as a static-text label, so either source may carry the full JSON.
        let texts = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "{\"page\":"))
        var lastValueLength = -1
        func parse(_ text: String?) -> (String, [String: Any])? {
            guard let text, let json = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
                  json["page"] as? String == page, json["done"] as? Bool == done else { return nil }
            return (text, json)
        }
        func current() -> (String, [String: Any])? {
            guard foreground(), element.exists else { return nil }
            let value = element.value as? String
            lastValueLength = value?.count ?? -1
            if let result = parse(value) { return result }
            return texts.allElementsBoundByIndex.lazy.compactMap { text in
                text.exists ? parse(text.label) : nil
            }.first
        }
        let ready = NSPredicate { _, _ in current() != nil }
        let expectation = XCTNSPredicateExpectation(predicate: ready, object: element)
        // The fixture finishes about 2 s after it appears; this budget covers slow accessibility only.
        guard XCTWaiter.wait(for: [expectation], timeout: 60) == .completed, let result = current() else {
            // The element may have vanished or its WebContent process may be unreachable. Only
            // cached values belong here: querying value/debugDescription can abort XCTest before
            // the attachment is written (continueAfterFailure is false).
            attachDebug(app, page: page, done: done, step: step,
                        reason: "Fixture did not finish; last observed value length \(lastValueLength)")
            throw FixtureFailure(message: "Fixture did not finish at \(step): page=\(page), done=\(done)")
        }
        return result
    }

    /// Diagnostics only: the host prints e2e-debug attachments on failure and never treats them as evidence.
    private func attachDebug(_ app: XCUIApplication, page: String, done: Bool, step: String, reason: String) {
        let hasWebView = app.webViews.count > 0
        let safariState = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari").state
        let attachment = XCTAttachment(string: "step=\(step), page=\(page), done=\(done), hasWebView=\(hasWebView), appState=\(app.state), safariState=\(safariState)\n\(debugContext)\n\(reason)\n\n\(app.debugDescription)")
        attachment.name = "e2e-debug.txt"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func attach(_ text: String, name: String) {
        let attachment = XCTAttachment(data: Data(text.utf8), uniformTypeIdentifier: "public.json")
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testFixtureAndForeignNavigation() throws {
        let app = XCUIApplication(bundleIdentifier: "org.jeswr.suite")
        app.launch()
        defer { app.terminate() }
        // A cold simulator can take 45 s or more before the app is idle and WebKit exposes the page
        // (main run 45774465275 missed a 30 s window), so the first read waits longer.
        let (fixture, _) = try readResult(app, page: "index", done: true, step: "initial fixture", timeout: 120)
        attach(fixture, name: "e2e-result.json")

        let navigation = app.webViews.links["Test foreign navigation"]
        XCTAssertTrue(navigation.waitForExistence(timeout: 10))
        let foreign = app.webViews.links["Attempt foreign navigation"]
        // The index result can still grow after done=true (late bridge responses), which may move
        // the small link while XCUITest synthesizes the tap, so WebKit drops it. The link is a
        // same-origin navigation to a fixed page, so re-tapping until that page appears is safe.
        for _ in 0..<3 where !foreign.exists {
            if navigation.exists { navigation.tap() }
            _ = foreign.waitForExistence(timeout: 10)
        }
        let (_, before) = try readResult(app, page: "navigation", done: false, step: "before foreign navigation")
        XCTAssertTrue(foreign.waitForExistence(timeout: 10))
        foreign.tap()
        // SuiteNavigationPlugin may open Safari; bring the same application back to observe the
        // bounded refusal window, then check that the same WebView document survived.
        // UIApplication.open is queued, and on a loaded simulator Safari can take the foreground
        // after an immediate activate(), so let Safari arrive first when it does open. readResult
        // still re-activates while polling; no assertion is made about Safari itself.
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        // 30 s: a fresh simulator's first Safari launch can still be running at 15 s, and an
        // activate() during it timed out the app launch (sst-3090; the workflow also warms Safari).
        let safariForeground = safari.wait(for: .runningForeground, timeout: 30)
        var appForeground = false
        for _ in 0..<3 where !appForeground {
            app.activate()
            appForeground = app.wait(for: .runningForeground, timeout: 10)
        }
        debugContext = "safariReachedForeground=\(safariForeground), appForegroundAfterActivate=\(appForeground)"
        let (_, after) = try readResult(app, page: "navigation", done: true, step: "after foreign navigation")
        XCUIDevice.shared.press(.home)
        app.activate()
        let (_, reactivated) = try readResult(app, page: "navigation", done: true, step: "after reactivation")
        let evidence: [String: Any] = ["before": before, "after": after, "reactivated": reactivated]
        let data = try JSONSerialization.data(withJSONObject: evidence, options: [.sortedKeys])
        attach(try XCTUnwrap(String(data: data, encoding: .utf8)), name: "e2e-navigation.json")
        XCTAssertEqual(after["documentId"] as? String, before["documentId"] as? String)
        XCTAssertEqual(reactivated["documentId"] as? String, before["documentId"] as? String)
        XCTAssertEqual(after["origin"] as? String, before["origin"] as? String)
        XCTAssertEqual(reactivated["href"] as? String, before["href"] as? String)
        // The host applies all platform-specific checks.ts verdicts to both attachments.
    }

    /// MOB-P3c / MOB-07b: a bundled build (e2e/ios-bundled.mjs) serves its fixture export through
    /// SuiteSchemeHandler at capacitor://localhost; no fixture server runs. The page probes the
    /// startup features, its build-time CSP and hostile device files, then publishes the result.
    /// A hostile navigation that succeeded would replace the page, so the result would never finish.
    func testBundledOrigin() throws {
        let app = XCUIApplication(bundleIdentifier: "org.jeswr.suite")
        app.launch()
        defer { app.terminate() }
        let (result, json) = try readResult(app, page: "bundled", done: true, step: "bundled probes", timeout: 180)
        attach(result, name: "e2e-bundled.json")
        // The host applies the bundled-checks.ts verdicts; only the origin is asserted here.
        XCTAssertNil(json["error"])
        // WKWebView reports the root of a non-special scheme without a trailing slash.
        let href = json["href"] as? String ?? ""
        XCTAssertTrue(href == "capacitor://localhost" || href.hasPrefix("capacitor://localhost/"), href)
    }

    #if DEBUG && targetEnvironment(simulator) && SUITE_REAL_E2E
    // AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
    /// The real-suite driver runs only this method, on a fresh simulator with no Safari cookies.
    func testRealSuite() throws {
        let app = XCUIApplication(bundleIdentifier: "org.jeswr.suite")
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        defer { app.terminate() }
        var evidence: [String: Any] = [:]
        for phase in ["offline", "online", "share", "empty"] {
            app.launchEnvironment["SUITE_PHASE"] = phase
            app.launch()
            if phase == "online" {
                try signInToLoopbackCSS(app)
                evidence["browser"] = ["passwordSubmitted": true, "consentSubmitted": true]
            }
            let (_, result) = try readResult(app, page: phase, done: true, step: phase, timeout: 240)
            evidence[phase] = result
            app.terminate()
            XCTAssertTrue(app.wait(for: .notRunning, timeout: 20))
            if result["failed"] as? Bool == true { break }
        }
        let data = try JSONSerialization.data(withJSONObject: evidence, options: [.sortedKeys])
        attach(String(decoding: data, as: UTF8.self), name: "ios-real.json")
    }

    private func signInToLoopbackCSS(_ app: XCUIApplication) throws {
        // xcodebuild strips TEST_RUNNER_ when forwarding this path to the test runner.
        let path = try XCTUnwrap(ProcessInfo.processInfo.environment["SUITE_INPUT"])
        let data = try Data(contentsOf: URL(fileURLWithPath: path))
        let account = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: String])
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let safari = XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")
        let consent = NSPredicate(format: "label CONTAINS %@", "127.0.0.1")
        var browser: XCUIApplication?
        var continued = false
        let login = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            if !continued {
                for owner in [app, system] {
                    let alert = owner.alerts.firstMatch
                    if alert.exists && (consent.evaluate(with: alert) ||
                        alert.staticTexts.matching(consent).firstMatch.exists) && alert.buttons["Continue"].exists {
                        alert.buttons["Continue"].tap()
                        continued = true
                        break
                    }
                }
            }
            for owner in [app, safari] where owner.state != .notRunning {
                if owner.webViews.textFields["Email"].exists && owner.webViews.secureTextFields["Password"].exists {
                    browser = owner
                    return true
                }
            }
            return false
        }, object: app)
        guard XCTWaiter.wait(for: [login], timeout: 120) == .completed, let browser else {
            throw FixtureFailure(message: "Missing system browser CSS form")
        }
        let email = browser.webViews.textFields["Email"]
        email.tap()
        email.typeText(try XCTUnwrap(account["email"]))
        let password = browser.webViews.secureTextFields["Password"]
        password.tap()
        password.typeText(try XCTUnwrap(account["password"]))
        for label in ["Log in", "Authorize"] {
            let button = browser.webViews.buttons[label].firstMatch
            let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                // A new simulator may offer to save the disposable password.
                for owner in [browser, system] where owner.alerts.buttons["Not Now"].exists {
                    owner.alerts.buttons["Not Now"].firstMatch.tap()
                }
                return button.exists && button.isEnabled
            }, object: button)
            guard XCTWaiter.wait(for: [ready], timeout: 60) == .completed else {
                throw FixtureFailure(message: "Missing enabled CSS button: \(label)")
            }
            button.tap()
        }
    }
    #endif
}
