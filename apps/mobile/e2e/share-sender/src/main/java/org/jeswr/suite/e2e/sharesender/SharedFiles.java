// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
package org.jeswr.suite.e2e.sharesender;

import android.content.Context;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Properties;
import java.util.regex.Pattern;

/** The one directory this app shares from, and the only file names it accepts. */
final class SharedFiles {

    static final String AUTHORITY = "org.jeswr.suite.e2e.sharesender.files";
    static final int MAX_BYTES = 64 * 1024;
    static final int MAX_DISPLAY = 255;
    private static final Pattern NAME = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,99}\\.(?:pdf|html|svg)");
    private static final Pattern MIME = Pattern.compile("[a-z0-9][a-z0-9.+-]*/[a-z0-9][a-z0-9.+-]*");

    private SharedFiles() {}

    static boolean validName(String name) {
        return name != null && NAME.matcher(name).matches() && !name.contains("..");
    }

    static boolean validMime(String mime) {
        return mime != null && MIME.matcher(mime).matches();
    }

    static File directory(Context context) {
        return new File(context.getCacheDir(), "shared");
    }

    static File file(Context context, String name) {
        if (!validName(name)) throw new IllegalArgumentException("invalid name");
        return new File(directory(context), name);
    }

    /**
     * The MIME type and display name the provider reports for a file. MOB-07b sends a hostile,
     * traversal-bearing display name this way. The sidecar's own name never passes validName,
     * so the provider never serves it.
     */
    static void writeMeta(Context context, String name, String mime, String display) throws IOException {
        Properties meta = new Properties();
        meta.setProperty("mime", mime);
        meta.setProperty("display", display);
        try (OutputStream out = new FileOutputStream(new File(directory(context), name + ".meta"))) {
            meta.store(out, null);
        }
    }

    static Properties readMeta(Context context, String name) {
        Properties meta = new Properties();
        try (InputStream in = new FileInputStream(new File(directory(context), name + ".meta"))) {
            meta.load(in);
        } catch (IOException e) {
            // No sidecar: a plain PDF named after its file.
        }
        return meta;
    }
}
