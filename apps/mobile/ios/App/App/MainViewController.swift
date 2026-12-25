// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-5.6 Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import Capacitor
import UIKit
import WebKit

/// The suite shell: registers the local plugins and puts the bridge behind the origin guard.
class MainViewController: CAPBridgeViewController {
    private var bridgeGuard: BridgeOriginGuard?
    // WKWebView.uiDelegate is weak, so the controller keeps the guard alive.
    private var uiGuard: UIDelegateOriginGuard?
    // WKWebView.navigationDelegate is weak too; retain the forwarding proxy alongside KVO.
    private var navigationGuard: SecureStoreNavigationGuard?
    private var navigationObserver: SecureStoreNavigationObserver?
    /// The page a quick action or link launched the app at, set before the view loads.
    private var launchPath: String?
    /// A page chosen while another is loading waits for that load to end.
    private var openWait: NSKeyValueObservation?
    /// Whether sign-ins left by an earlier version are gone. No page loads before that.
    private var prepared = false

    /// Clears sign-ins left by an earlier version, before the view loads. SceneDelegate shows
    /// StartFailureController when this throws.
    func prepare() throws {
        guard !prepared else { return }
        let config = InstanceConfiguration(with: instanceDescriptor(), isDebug: false)
        if SuiteOrigin.isBundled(serverURL: config.serverURL, localURL: config.localURL) {
            try Self.migrate(config.appLocation)
        }
        prepared = true
    }

    /// Removes every saved sign-in; the person chose to start over.
    static func clearSignIns() throws {
        try SecureStoreInstallation(support: support(), keys: SecureStoreKeychainWiper()).reset()
    }

    private static func support() throws -> URL {
        try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                    appropriateFor: nil, create: true)
    }

    /// Bundled mode (MOB-P3 E4): SuiteSchemeHandler takes over the local scheme, wrapping
    /// Capacitor's handler for device files. It refuses to start without a valid route manifest.
    override open func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let base = super.webViewConfiguration(for: instanceConfiguration)
        guard SuiteOrigin.isBundled(serverURL: instanceConfiguration.serverURL,
                                    localURL: instanceConfiguration.localURL) else {
            return base
        }
        let root = instanceConfiguration.appLocation
        // Stop before CapacitorBridge is constructed; never include plan or storage details.
        guard prepared || (try? Self.migrate(root)) != nil else { fatalError("Secure store migration failed") }
        guard let data = try? Data(contentsOf: root.appendingPathComponent("route-manifest.json")),
              let resolver = try? RouteResolver(manifest: data) else {
            fatalError("Bundled mode needs public/route-manifest.json")
        }
        let config = SuiteBundledWebViewConfiguration.adopting(base)
        config.wrapLocalHandler = { capacitor in
            SuiteSchemeHandler(capacitor: capacitor, resolver: resolver, root: root)
        }
        return config
    }

    private static func migrate(_ root: URL) throws {
        let info = try Data(contentsOf: root.appendingPathComponent("build-info.json"))
        guard info.count <= 65536 else { throw SecureStoreFailure.invalid }
        try SecureStoreMigration(support: support(), keys: SecureStoreMigrationKeychain()).run(info)
    }

    override open func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        return SuiteWebView(frame: frame, configuration: configuration)
    }

    /// Opens a Home Screen quick action, at launch or while running. HomeShortcut holds the list.
    @discardableResult
    func open(shortcut type: String) -> Bool {
        guard let path = HomeShortcut.paths[type] else { return false }
        return open(path: path)
    }

    /// Opens an `org.jeswr.suite.link` link, at launch or while running. Anything else is ignored.
    @discardableResult
    func open(link: URL) -> Bool {
        guard let path = DeepLink.path(link.absoluteString) else { return false }
        return open(path: path)
    }

    private func open(path: String) -> Bool {
        guard isViewLoaded, let webView = webView else {
            launchPath = path
            return true
        }
        guard let target = HomeShortcut.target(path: path, serverURL: bridge?.config.serverURL,
                                               localURL: bridge?.config.localURL) else { return false }
        openWait = nil
        guard webView.isLoading else {
            openInPage(target)
            return true
        }
        openWait = webView.observe(\.isLoading, options: [.new]) { [weak self] _, change in
            guard change.newValue == false else { return }
            DispatchQueue.main.async {
                guard let self = self, self.openWait != nil else { return }
                self.openWait = nil
                self.openInPage(target)
            }
        }
        return true
    }

    /// Asks the page to move itself (window.suiteOpenPath, apps/suite/src/shell/phone), which keeps
    /// the app's state and its warning about unsaved work. A page without that hook is loaded
    /// afresh. The path crosses as an argument, never as script text.
    private func openInPage(_ target: URL) {
        guard let webView = webView else { return }
        let parts = URLComponents(url: target, resolvingAgainstBaseURL: false)
        let path = (parts?.percentEncodedPath ?? "/") + (parts?.percentEncodedQuery.map { "?" + $0 } ?? "")
        webView.callAsyncJavaScript("return !!window.suiteOpenPath && window.suiteOpenPath(path) === true;",
                                    arguments: ["path": path], in: nil, in: .page) { [weak webView] result in
            if case .success(let moved) = result, moved as? Bool == true { return }
            _ = webView?.load(URLRequest(url: target))
        }
    }

    override open func capacitorDidLoad() {
        // The launch screen's colour, light or dark, until the first page paints.
        webView?.backgroundColor = UIColor(named: "SuiteBackground")
        webView?.scrollView.backgroundColor = UIColor(named: "SuiteBackground")
        // The protocol hides the delegation handler; the concrete bridge exposes it.
        guard let bridge = bridge as? CapacitorBridge else {
            fatalError("Capacitor bridge is not a CapacitorBridge")
        }
        #if !DEBUG
        // MOBILE_DEBUG=1 writes webContentsDebuggingEnabled into capacitor.config.json and the
        // bridge has already applied it. A Release build is never inspectable, whatever config was
        // bundled (sst-8wx.17).
        if #available(iOS 16.4, *) {
            webView?.isInspectable = false
        }
        #endif
        bridge.registerPluginInstance(SuiteNavigationPlugin())
        bridge.registerPluginInstance(SuiteAuthSessionPlugin())
        bridge.registerPluginInstance(SuitePushPlugin())
        bridge.registerPluginInstance(SuiteShareIntakePlugin())
        bridge.registerPluginInstance(SuiteShareStagingPlugin())
        bridge.registerPluginInstance(SuiteFilesPlugin())
        let secureStore = SuiteSecureStorePlugin()
        bridge.registerPluginInstance(secureStore)
        // Takes over the "Share" name from @capacitor/share so only staged files can be shared.
        bridge.registerPluginInstance(SuiteSharePlugin())
        guard let allowed = SuiteOrigin.app(serverURL: bridge.config.serverURL, localURL: bridge.config.localURL) else {
            fatalError("server.url must be the https suite origin, or unset for bundled mode")
        }
        let handler = bridge.webViewDelegationHandler
        let controller = handler.contentController
        controller.removeScriptMessageHandler(forName: "bridge")
        let wrapper = BridgeOriginGuard(inner: handler, allowed: allowed, admitted: { [weak secureStore] body in
            secureStore?.admitRead(body)
        }) { [weak bridge] name in
            bridge?.plugin(withName: name) != nil
        }
        controller.add(wrapper, name: "bridge")
        bridgeGuard = wrapper
        let ui = UIDelegateOriginGuard(inner: handler, allowed: allowed)
        bridge.webView?.uiDelegate = ui
        uiGuard = ui
        if let path = launchPath {
            launchPath = nil
            (webView as? SuiteWebView)?.startURL = HomeShortcut.target(
                path: path, serverURL: bridge.config.serverURL, localURL: bridge.config.localURL)
        }
        if let webView = bridge.webView {
            let navigation = SecureStoreNavigationGuard(inner: handler) { [weak secureStore] in
                secureStore?.navigationCommitted()
            }
            webView.navigationDelegate = navigation
            navigationGuard = navigation
            navigationObserver = SecureStoreNavigationObserver(webView: webView) { [weak secureStore] in
                secureStore?.navigationChanged()
            }
        }
    }
}
