// AUTHORED-BY Claude Fable 5.2
package org.jeswr.suite.e2e.sharesender;

import android.content.Context;
import java.io.File;
import java.util.regex.Pattern;

/** The one directory this app shares from, and the only file names it accepts. */
final class SharedFiles {

    static final String AUTHORITY = "org.jeswr.suite.e2e.sharesender.files";
    static final int MAX_BYTES = 64 * 1024;
    private static final Pattern NAME = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,99}\\.pdf");

    private SharedFiles() {}

    static boolean validName(String name) {
        return name != null && NAME.matcher(name).matches() && !name.contains("..");
    }

    static File directory(Context context) {
        return new File(context.getCacheDir(), "shared");
    }

    static File file(Context context, String name) {
        if (!validName(name)) throw new IllegalArgumentException("invalid name");
        return new File(directory(context), name);
    }
}
