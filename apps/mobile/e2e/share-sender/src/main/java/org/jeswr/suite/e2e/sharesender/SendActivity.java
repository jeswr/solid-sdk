// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
package org.jeswr.suite.e2e.sharesender;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * Shares one PDF with the suite the way a files app does: a content:// URI from this app's own
 * provider, with a read grant that travels on the intent. It finishes straight away, so the suite
 * reads the file after the sender's activity is gone.
 *
 * <p>Started by the MOB-07 driver:
 * {@code am start -n org.jeswr.suite.e2e.sharesender/.SendActivity --es name <file.pdf> --es base64 <bytes>},
 * optionally with {@code --es mime}, {@code --es display}, {@code --es grant false} and
 * {@code --es text} (MOB-07b hostile shares).
 */
public final class SendActivity extends Activity {

    // At most 23 characters: older Android versions reject a longer log tag.
    private static final String TAG = "SuiteShareSender";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (savedInstanceState == null) {
            try {
                send(getIntent());
                Log.i(TAG, "share started");
            } catch (Exception e) {
                // The class name only: the driver's log is public.
                Log.e(TAG, "share failed: " + e.getClass().getSimpleName());
            }
        }
        // Theme.NoDisplay requires finish() before onResume.
        finish();
    }

    private void send(Intent request) throws IOException {
        String name = request.getStringExtra("name");
        String encoded = request.getStringExtra("base64");
        if (!SharedFiles.validName(name) || encoded == null || encoded.length() > SharedFiles.MAX_BYTES * 2) {
            throw new IllegalArgumentException("invalid request");
        }
        byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
        if (bytes.length == 0 || bytes.length > SharedFiles.MAX_BYTES) {
            throw new IllegalArgumentException("invalid size");
        }
        File file = SharedFiles.file(this, name);
        File directory = file.getParentFile();
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("no share directory");
        // MOB-07b options: another MIME type, a hostile display name, no grant, a text sentinel.
        String mime = request.getStringExtra("mime");
        if (mime == null) mime = "application/pdf";
        String display = request.getStringExtra("display");
        if (display == null) display = name;
        if (!SharedFiles.validMime(mime) || display.isEmpty() || display.length() > SharedFiles.MAX_DISPLAY) {
            throw new IllegalArgumentException("invalid options");
        }
        boolean grant = !"false".equals(request.getStringExtra("grant"));
        String text = request.getStringExtra("text");
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        }
        SharedFiles.writeMeta(this, name, mime, display);
        Uri uri = new Uri.Builder().scheme("content").authority(SharedFiles.AUTHORITY).appendPath(name).build();
        Intent share = new Intent(Intent.ACTION_SEND)
            .setType(mime)
            .putExtra(Intent.EXTRA_STREAM, uri)
            .setClassName("org.jeswr.suite", "org.jeswr.suite.ShareReceiverActivity");
        if (text != null) share.putExtra(Intent.EXTRA_TEXT, text);
        if (grant) {
            share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            // The grant covers the intent's data and ClipData, not its extras.
            share.setClipData(ClipData.newRawUri(name, uri));
        } else {
            // startActivity copies a SEND intent's EXTRA_STREAM into ClipData and adds a read grant
            // whenever the intent has no ClipData of its own. A ClipData without the URI stops that.
            share.setClipData(ClipData.newPlainText("", ""));
        }
        // Without a grant the suite must fail to read this non-exported provider and refuse the
        // whole share, text included (another app's content:// it was never given).
        startActivity(share);
    }
}
