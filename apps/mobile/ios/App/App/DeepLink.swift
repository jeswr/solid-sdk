// AUTHORED-BY Claude Opus 5.6
import Foundation

/// Custom-scheme links: `org.jeswr.suite.link://open/<suite path>[?query]` opens that page of the
/// suite. The same links as Android's DeepLink.java; both run test/vectors/deep-links.json.
///
/// Any app or web page can send one, so a link only ever picks a path. HomeShortcut.target puts it
/// at the app's own origin and refuses what could leave it. The sign-in scheme (`org.jeswr.suite`)
/// is a different one and is never registered: ASWebAuthenticationSession keeps it to itself.
enum DeepLink {
    static let scheme = "org.jeswr.suite.link"
    private static let start = scheme + "://"
    private static let host = "open"
    private static let maxLength = 2048

    /// The path and query of a link, or nil when it is not a link to the suite. Reads the text
    /// itself: URL would repair some of the links that must be refused.
    static func path(_ link: String) -> String? {
        guard link.utf8.count <= maxLength, link.utf8.allSatisfy({ $0 > 0x20 && $0 < 0x7f }),
              link.prefix(start.count).lowercased() == start else { return nil }
        let rest = link.dropFirst(start.count)
        // Exactly "open": no user name, no port, no other host.
        guard rest.hasPrefix(host) else { return nil }
        let path = String(rest.dropFirst(host.count))
        if path.isEmpty { return "/" }
        if path.hasPrefix("?") { return "/" + path }
        return path.hasPrefix("/") ? path : nil
    }
}
