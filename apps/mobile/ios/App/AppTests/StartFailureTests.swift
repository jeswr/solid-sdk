// AUTHORED-BY Claude Opus 5.6
import UIKit
import XCTest
@testable import App

final class StartFailureTests: XCTestCase {
    private struct Wiper: SecureStoreKeyWiping {
        let wiped: () throws -> Void
        func wipe() throws { try wiped() }
    }

    /// The app used to close at every launch while the clean-up of old sign-ins failed.
    @MainActor
    func testTryingAgainOrClearingStartsTheSuiteOnlyOnceTheCleanUpWorks() {
        var failing = true
        var clearing = true
        var cleared = 0
        var started = 0
        let screen = StartFailureController(
            prepare: { if failing { throw SecureStoreFailure.failed } },
            clear: {
                if clearing { throw SecureStoreFailure.failed }
                cleared += 1
                failing = false
            },
            started: { started += 1 })
        screen.loadViewIfNeeded()
        XCTAssertTrue(screen.status.isHidden)

        screen.retryButton.sendActions(for: .touchUpInside)
        XCTAssertFalse(screen.status.isHidden)
        XCTAssertEqual(started, 0)
        XCTAssertEqual(cleared, 0)

        screen.clearButton.sendActions(for: .touchUpInside)
        XCTAssertEqual(started, 0)

        clearing = false
        screen.clearButton.sendActions(for: .touchUpInside)
        XCTAssertEqual(cleared, 1)
        XCTAssertEqual(started, 1)
    }

    @MainActor
    func testComingBackToTheAppTriesAgain() {
        var failing = true
        var started = 0
        let screen = StartFailureController(prepare: { if failing { throw SecureStoreFailure.failed } },
                                            clear: {}, started: { started += 1 })
        screen.loadViewIfNeeded()
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        XCTAssertEqual(started, 0)
        failing = false
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        XCTAssertEqual(started, 1)
    }

    func testClearingRemovesEverySavedSignInAndAFailureIsFinishedLater() throws {
        let fm = FileManager.default
        let support = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? fm.removeItem(at: support) }
        let store = support.appendingPathComponent("securestore", isDirectory: true)
        try fm.createDirectory(at: store, withIntermediateDirectories: true)
        try Data([1]).write(to: store.appendingPathComponent("a.bin"))
        try Data([1]).write(to: support.appendingPathComponent("other.bin"))
        let marker = support.appendingPathComponent("securestore-installed.bin")
        try Data([1]).write(to: marker)

        let failing = SecureStoreInstallation(support: support, keys: Wiper { throw SecureStoreFailure.failed })
        XCTAssertThrowsError(try failing.reset())
        // Without the marker, the store's own next opening wipes again before it reads anything.
        XCTAssertFalse(fm.fileExists(atPath: marker.path))

        var wipes = 0
        try SecureStoreInstallation(support: support, keys: Wiper { wipes += 1 }).reset()
        XCTAssertEqual(wipes, 1)
        XCTAssertFalse(fm.fileExists(atPath: store.path))
        XCTAssertTrue(fm.fileExists(atPath: marker.path))
        XCTAssertTrue(fm.fileExists(atPath: support.appendingPathComponent("other.bin").path))
    }
}
