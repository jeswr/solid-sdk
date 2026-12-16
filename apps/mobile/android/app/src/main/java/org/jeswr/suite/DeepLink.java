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

    private static final String PCHAR = "(?:[A-Za-z0-9\\-._~!$&'()*+,;=:@]|%[0-9A-Fa-f]{2})";
    private static final Pattern PATH = Pattern.compile("(?:/" + PCHAR + "*)+");
    private static final Pattern QUERY = Pattern.compile("(?:" + PCHAR + "|[/?])*");
    /** Encoded '/', '\', NUL and '.' (a dot segment once decoded), as RouteResolver refuses. */
    private static final Pattern ENCODED_FORBIDDEN = Pattern.compile("%2f|%5c|%00|%2e", Pattern.CASE_INSENSITIVE);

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
        if (path == null || !PATH.matcher(path).matches() || path.startsWith("//")) return null;
        if (ENCODED_FORBIDDEN.matcher(path).find()) return null;
        for (String segment : path.split("/", -1)) {
            if (segment.equals(".") || segment.equals("..")) return null;
        }
        if (query != null && !QUERY.matcher(query).matches()) return null;
        return query == null ? path : path + "?" + query;
    }
}
