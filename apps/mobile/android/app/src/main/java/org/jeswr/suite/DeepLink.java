// AUTHORED-BY Claude Opus 5.5
package org.jeswr.suite;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Custom-scheme deep links (sst-gths): {@code org.jeswr.suite.link://open/<suite path>[?query]}
 * opens that path at the app's own origin. Claimed HTTPS App Links wait for the production domain
 * (MOB-P5); the scheme differs from the sign-in redirect scheme ({@code org.jeswr.suite}) so the
 * two filters never match the same link.
 *
 * <p>Any app or web page can send such a link, so the link only ever picks a path: the origin is
 * always the app's own, and anything that could change it (authority tricks, a leading
 * {@code //}, backslashes, dot segments, encoded separators) refuses the whole link. Pure
 * {@code java.net.URI}, so plain JVM tests run the shared vectors in
 * {@code apps/mobile/test/vectors/deep-links.json}.
 */
public final class DeepLink {

    public static final String SCHEME = "org.jeswr.suite.link";
    public static final String HOST = "open";
    static final int MAX_LENGTH = 2048;

    /** RFC 3986 unreserved and sub-delims plus ':' and '@' (pchar without percent-encoding). */
    private static final String PCHAR_LITERALS = "-._~!$&'()*+,;=:@";
    /** Encoded '/', '\', NUL and '.' (a dot segment once decoded), as RouteResolver refuses. */
    private static final Pattern ENCODED_FORBIDDEN = Pattern.compile("%2f|%5c|%00|%2e", Pattern.CASE_INSENSITIVE);
    /**
     * A first segment that decodes to a leading '_': Capacitor's device-file and HTTP-interceptor
     * prefixes ({@code _capacitor_file_}, {@code _capacitor_content_},
     * {@code _capacitor_http_interceptor_}) and Next's {@code _next} assets. In remote mode the
     * first two would load another app's content provider as a document at the suite origin. No
     * suite route starts with '_', so the whole reserved range is refused, in any case.
     */
    private static final Pattern RESERVED_FIRST_SEGMENT = Pattern.compile("^/(?:_|%5f)", Pattern.CASE_INSENSITIVE);

    private DeepLink() {}

    /**
     * The same-origin URL to load for {@code link}, or null when it is not a valid deep link.
     * {@code appUrl} is the trusted app URL (NavigationPolicy.appUrl).
     */
    public static String target(String link, String appUrl) {
        String path = path(link);
        String origin = NavigationPolicy.origin(appUrl);
        if (path == null || origin == null) return null;
        String url;
        try {
            URI app = new URI(appUrl);
            url = app.getScheme().toLowerCase(Locale.ROOT) + "://" + app.getRawAuthority() + path;
        } catch (URISyntaxException e) {
            return null;
        }
        // Belt and braces: whatever the path, the result stays at the app origin.
        return origin.equals(NavigationPolicy.origin(url)) ? url : null;
    }

    /** The validated path and query ({@code /drive/my/?x=1}) of a deep link, or null. */
    public static String path(String link) {
        if (link == null || link.isEmpty() || link.length() > MAX_LENGTH) return null;
        for (int i = 0; i < link.length(); i++) {
            char c = link.charAt(i);
            if (c <= 0x20 || c >= 0x7f || c == '\\') return null;
        }
        URI uri;
        try {
            uri = new URI(link);
        } catch (URISyntaxException e) {
            return null;
        }
        if (uri.getScheme() == null || !SCHEME.equalsIgnoreCase(uri.getScheme())) return null;
        // Exactly the "open" authority: no user info, no port, no other host.
        if (!HOST.equals(uri.getRawAuthority()) || uri.getRawFragment() != null) return null;
        String path = uri.getRawPath();
        String query = uri.getRawQuery();
        // org.jeswr.suite.link://open opens the app's start page.
        if ("".equals(path)) path = "/";
        if (path == null || !path.startsWith("/") || !pchars(path, "/") || path.startsWith("//")) return null;
        if (ENCODED_FORBIDDEN.matcher(path).find()) return null;
        if (RESERVED_FIRST_SEGMENT.matcher(path).find()) return null;
        for (String segment : path.split("/", -1)) {
            if (segment.equals(".") || segment.equals("..")) return null;
        }
        if (query != null && !pchars(query, "/?")) return null;
        return query == null ? path : path + "?" + query;
    }

    /**
     * Every character is a pchar, a valid percent-escape or one of {@code extra}. A loop rather than
     * a regex: java.util.regex recurses per repetition of an alternation, so a 2048-character link
     * overflowed the default JVM test-thread stack.
     */
    private static boolean pchars(String value, String extra) {
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c == '%') {
                if (i + 2 >= value.length() || !isHex(value.charAt(i + 1)) || !isHex(value.charAt(i + 2))) return false;
                i += 2;
            } else if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')
                    || PCHAR_LITERALS.indexOf(c) >= 0 || extra.indexOf(c) >= 0)) {
                return false;
            }
        }
        return true;
    }

    private static boolean isHex(char c) {
        return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
    }
}
