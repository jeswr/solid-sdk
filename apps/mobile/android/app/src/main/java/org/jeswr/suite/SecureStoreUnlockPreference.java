// AUTHORED-BY Claude Opus 5.5
package org.jeswr.suite;

import android.app.Activity;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import java.io.File;
import java.io.IOException;
import java.util.concurrent.Executor;

/**
 * sst-72th: the unlock preference, kept natively and out of the WebView's reach. While it is on
 * and the device supports user presence, the plugin gates every write whatever the page asks
 * for. Turning it off needs the device owner to authenticate, so no page script can silently
 * downgrade the store. The preference is a marker file in the app's no-backup directory (on when
 * present). Read and written on the plugin's serial queue only.
 */
final class SecureStoreUnlockPreference {
    private final File file;

    SecureStoreUnlockPreference(File directory) { this.file = new File(directory, "securestore-unlock"); }

    boolean enabled() { return file.isFile(); }

    void set(boolean enabled) throws SecureStoreException {
        try {
            if (enabled) {
                if (!file.isFile() && !file.createNewFile() && !file.isFile()) throw new IOException("not created");
            } else if (file.exists() && !file.delete()) {
                throw new IOException("not deleted");
            }
        } catch (IOException | SecurityException e) {
            throw new SecureStoreException("failed");
        }
    }

    /** Framework device-owner check for turning the preference off: biometrics or the device credential. */
    static void confirm(Activity activity, Executor main, boolean foreground, SecureStoreOperations.Callback callback) {
        if (Build.VERSION.SDK_INT < 30) { callback.failure("unavailable"); return; }
        if (!foreground || activity == null || activity.isFinishing() || activity.isDestroyed()) {
            callback.failure("background");
            return;
        }
        BiometricPrompt prompt = new BiometricPrompt.Builder(activity)
            .setTitle(activity.getString(R.string.secure_store_unlock_off))
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
            .build();
        prompt.authenticate(new CancellationSignal(), main, new BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                callback.success(null);
            }
            @Override public void onAuthenticationError(int errorCode, CharSequence ignored) {
                callback.failure(SecureStorePrompt.code(errorCode));
            }
        });
    }
}
