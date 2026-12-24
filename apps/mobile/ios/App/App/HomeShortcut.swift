// AUTHORED-BY Claude Opus 5.6
import Foundation
import WebKit

/// The Home Screen quick actions (`UIApplicationShortcutItems` in Info.plist). Only the action's
/// type is read, and only these types open anything: a type outside the list, or a path that is not
/// a plain path on the suite's own origin, opens nothing. Android's list is res/xml/shortcuts.xml.
enum HomeShortcut {
    static let paths = [
        "org.jeswr.suite.shortcut.document": "/docs/new",
        "org.jeswr.suite.shortcut.task": "/tasks/inbox?create=task",
        "org.jeswr.suite.shortcut.search": "/search",
        "org.jeswr.suite.shortcut.calendar": "/calendar",
    ]

    /// The page to load for an action, always at the trusted app origin, or nil.
    static func target(type: String, serverURL: URL?, localURL: URL?) -> URL? {
        paths[type].flatMap { target(path: $0, serverURL: serverURL, localURL: localURL) }
    }

    /// The page a quick action or a DeepLink names, always at the trusted app origin, or nil.
    static func target(path: String, serverURL: URL?, localURL: URL?) -> URL? {
        guard let allowed = SuiteOrigin.app(serverURL: serverURL, localURL: localURL),
              let serverURL = serverURL,
              let url = resolve(path, at: serverURL),
              SuiteOrigin.of(url) == allowed else {
            return nil
        }
        return url
    }

    /// The same rules as Android's DeepLink: the value decides only where in the suite to go, and
    /// anything that could reach another origin or a device file is refused.
    static func resolve(_ value: String, at server: URL) -> URL? {
        let parts = value.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
        let path = parts[0]
        let query = parts.count == 2 ? parts[1] : nil
        // A dot is never escaped in a real route; escaped, it could hide a dot segment.
        guard isPlain(path, extra: "/"), !path.lowercased().contains("%2e"),
              query.map({ isPlain($0, extra: "/?") }) ?? true,
              let segments = RouteResolver.requestSegments(path),
              // Capacitor's device-file prefixes and Next's assets.
              !(segments.first?.hasPrefix("_") ?? false),
              var components = URLComponents(url: server, resolvingAgainstBaseURL: false) else {
            return nil
        }
        components.percentEncodedPath = path
        components.percentEncodedQuery = query
        return components.url
    }

    /// RFC 3986 path characters, whole percent-escapes and `extra` only.
    private static func isPlain(_ value: String, extra: String) -> Bool {
        let literals = Array(("-._~!$&'()*+,;=:@%" + extra).utf8)
        return RouteResolver.decodeSegment(value) != nil && value.utf8.allSatisfy { byte in
            switch byte {
            case UInt8(ascii: "a")...UInt8(ascii: "z"), UInt8(ascii: "A")...UInt8(ascii: "Z"),
                 UInt8(ascii: "0")...UInt8(ascii: "9"):
                return true
            default:
                return literals.contains(byte)
            }
        }
    }
}

/// Starts the app at a quick action's page. Capacitor always loads its own start page first, and
/// replacing a load in flight fails it, which Capacitor answers with the offline page; so the first
/// load goes to the right place instead.
final class SuiteWebView: WKWebView {
    var startURL: URL?

    /// An iPhone has no back button: a swipe from the screen's edge goes back, as in other apps.
    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
        allowsBackForwardNavigationGestures = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("SuiteWebView is not loaded from a storyboard")
    }

    override func load(_ request: URLRequest) -> WKNavigation? {
        super.load(redirected(request))
    }

    /// The chosen page in place of the first request, and every later request as it is.
    func redirected(_ request: URLRequest) -> URLRequest {
        guard let url = startURL else { return request }
        startURL = nil
        return URLRequest(url: url)
    }
}
