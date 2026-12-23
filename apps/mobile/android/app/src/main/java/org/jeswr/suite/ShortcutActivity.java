// AUTHORED-BY Claude Opus 5.6
package org.jeswr.suite;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

/**
 * Opens a launcher shortcut (res/xml/shortcuts.xml) in MainActivity. Android adds
 * FLAG_ACTIVITY_CLEAR_TASK to every static shortcut, so one aimed at MainActivity would destroy the
 * running app and whatever was unsaved in it. This activity has a task of its own to be cleared,
 * and starts MainActivity (singleTask) with an ordinary deep link, which MainActivity checks again.
 * It is not exported: only the launcher, through the system, and this app can start it.
 */
public final class ShortcutActivity extends Activity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String link = getIntent() == null ? null : getIntent().getDataString();
        if (DeepLink.path(link) != null) {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(link), this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
        // Theme.NoDisplay requires this before onResume.
        finish();
    }
}
