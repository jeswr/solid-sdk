// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
package org.jeswr.suite.e2e.sharesender;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.json.JSONObject;

/** External test viewer. Only the stand-alone sender APK contains this activity. */
public final class PdfViewerActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        String receipt = "{}";
        try {
            receipt = inspect(getIntent()).toString();
        } catch (Exception ignored) {
            // Never print the URI or received bytes. An empty receipt fails the host assertion.
        }
        try (FileOutputStream file = openFileOutput("pdf-receipt.json", MODE_PRIVATE)) {
            file.write(receipt.getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
            // Missing evidence is also a failure.
        }
        finish();
    }

    private JSONObject inspect(Intent intent) throws Exception {
        Uri uri = intent.getData();
        int read = Intent.FLAG_GRANT_READ_URI_PERMISSION;
        int write = Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        int grants = read | write | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION;
        if (!Intent.ACTION_VIEW.equals(intent.getAction()) || !"application/pdf".equals(intent.getType())
                || (intent.getFlags() & grants) != read || uri == null
                || !"content".equals(uri.getScheme()) || !"org.jeswr.suite.fileprovider".equals(uri.getAuthority())
                || uri.getQuery() != null || uri.getFragment() != null
                || !uri.getEncodedPath().matches("/pdf_preview/[0-9a-f-]{36}/mob07-preview\\.pdf")
                || checkUriPermission(uri, Process.myPid(), Process.myUid(), read) != PackageManager.PERMISSION_GRANTED
                || checkUriPermission(uri, Process.myPid(), Process.myUid(), write) == PackageManager.PERMISSION_GRANTED)
            throw new IllegalArgumentException();

        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        int size = 0;
        try (InputStream stream = getContentResolver().openInputStream(uri)) {
            byte[] bytes = new byte[4096];
            for (int count; (count = stream.read(bytes)) != -1;) {
                size += count;
                if (count == 0 || size > 65536) throw new IllegalArgumentException();
                digest.update(bytes, 0, count);
            }
        }
        try (ParcelFileDescriptor fd = getContentResolver().openFileDescriptor(uri, "r");
             PdfRenderer renderer = new PdfRenderer(fd);
             PdfRenderer.Page page = renderer.openPage(0)) {
            if (renderer.getPageCount() != 1 || page.getWidth() <= 0) throw new IllegalArgumentException();
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : digest.digest()) hex.append(String.format("%02x", b & 0xff));
        return new JSONObject().put("viewer", "ACTION_VIEW").put("size", size).put("sha256", hex.toString());
    }
}
