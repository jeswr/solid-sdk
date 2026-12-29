// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
#if DEBUG && targetEnvironment(simulator) && SUITE_REAL_E2E
import Capacitor
import CryptoKit
import QuickLook
import UIKit
import WebKit

/// Opt-in XCUITest build only. Use the normal scheme handler, bridge guards, session and plugins.
/// There is no inbound test bridge. The probe source is a fixed, non-routable bundle resource.
final class RealSuiteController: MainViewController {
    private var offlineRules: WKContentRuleList?
    private let phase = ProcessInfo.processInfo.environment["SUITE_PHASE"] ?? ""

    static func install(in window: UIWindow) {
        let controller = RealSuiteController()
        guard ["offline", "online", "share", "empty"].contains(controller.phase) else {
            fatalError("Missing real suite test phase")
        }
        guard controller.phase == "offline" else {
            window.rootViewController = controller
            return
        }
        // Simulator has no per-device airplane switch. Block network resources in WebKit before
        // the very first page loads, leaving the app's capacitor:// bundle available.
        window.rootViewController = UIViewController()
        let rules = #"""
            [
              {"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}},
              {"trigger":{"url-filter":"^wss?://"},"action":{"type":"block"}}
            ]
            """#
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "suite-offline", encodedContentRuleList: rules
        ) { list, _ in
            guard let list else { fatalError("Could not disable WebView networking") }
            controller.offlineRules = list
            window.rootViewController = controller
        }
    }

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        guard let bridge, let webView,
              SuiteOrigin.isBundled(serverURL: bridge.config.serverURL, localURL: bridge.config.localURL),
              let source = try? String(contentsOf: bridge.config.appLocation.appendingPathComponent("ios-real-probe.js"),
                                       encoding: .utf8) else {
            fatalError("Missing real suite test export")
        }
        let content = webView.configuration.userContentController
        if let offlineRules { content.add(offlineRules) }
        let refused: Int
        do {
            refused = phase == "share" ? try stageShare() : 0
        } catch {
            fatalError("Failed to stage or reject a share")
        }
        content.addUserScript(WKUserScript(source: "(\(source))('\(phase)', \(refused)); void 0;",
                                           injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if phase == "online" { observeQuickLook(until: ProcessInfo.processInfo.systemUptime + 420) }
    }

    /// A resolved pdfOpen is insufficient. Inspect Quick Look's actual displayed item before
    /// allowing the WebView probe to dismiss it through the existing pdfClear method.
    private func observeQuickLook(until deadline: TimeInterval) {
        guard let viewer = presentedViewController as? QLPreviewController,
              !viewer.isBeingPresented, viewer.viewIfLoaded?.window != nil,
              let file = viewer.currentPreviewItem?.previewItemURL else {
            if ProcessInfo.processInfo.systemUptime < deadline {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
                    self?.observeQuickLook(until: deadline)
                }
            }
            return
        }
        guard file.isFileURL, file.lastPathComponent == "mob07-preview.pdf",
              let root = try? PdfPreviewStore.defaultRoot(),
              file.deletingLastPathComponent().deletingLastPathComponent().resolvingSymlinksInPath().path
                == root.resolvingSymlinksInPath().path,
              let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > 0, size <= 65536,
              let bytes = try? Data(contentsOf: file), bytes.count == size else { return }
        let hash = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
        // Clear via the real plugin now, even if the covered WebView's timers are suspended.
        webView?.evaluateJavaScript("""
            window.Capacitor.nativePromise("SuiteFiles", "pdfClear", {}).then(() => {
                window.__suiteQuickLook = { viewer: "QLPreviewController", size: \(size), sha256: "\(hash)" };
            }); void 0;
            """, completionHandler: nil)
    }

    /// Use the same App Group and atomic publisher as the extension. Each refused batch starts
    /// with a sentinel so accepting just its well-formed prefix also fails the test.
    private func stageShare() throws -> Int {
        guard let store = ShareStore.shared(), store.pending().isEmpty else { throw ShareStore.Failure.notFound }
        let fm = FileManager.default
        let file = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        var bytes = Data(repeating: 0x61, count: 512 * 1024)
        bytes.append(Data("tail".utf8))
        try bytes.write(to: file)
        defer { try? fm.removeItem(at: file) }
        let invalid: [ShareStore.Incoming] = [
            .url(file.absoluteString, title: nil),
            .url("https://user@example.org/", title: nil),
            .file(name: "missing", mimeType: nil) { copy in try copy(file.appendingPathExtension("missing")) }
        ]
        var refused = 0
        for item in invalid {
            do {
                _ = try store.store([.text("refused"), item])
            } catch {
                refused += 1
            }
            guard store.pending().isEmpty else { throw ShareStore.Failure.rejected("partial share") }
        }
        let batch = try store.store([
            .file(name: "../../probe.html", mimeType: "text/html") { copy in try copy(file) }
        ])
        let files = try fm.contentsOfDirectory(atPath: store.root.appendingPathComponent(batch.id).path)
        guard Set(files) == [".writing", "batch.json", "item-0"], store.pending().map(\.id) == [batch.id] else {
            throw ShareStore.Failure.rejected("unexpected staged files")
        }
        return refused
    }
}
#endif
