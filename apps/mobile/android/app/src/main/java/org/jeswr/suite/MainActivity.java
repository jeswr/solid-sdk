// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-5.6 Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
package org.jeswr.suite;

import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.webkit.WebView;
import android.widget.TextView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import org.json.JSONObject;

/**
 * The suite shell. Registers the local plugins and refuses to start the Capacitor bridge on a
 * WebView without WEB_MESSAGE_LISTENER (Capacitor would fall back to addJavascriptInterface, which
 * exposes the bridge to every frame) or DOCUMENT_START_SCRIPT (Capacitor would inject its bridge by
 * proxying the suite's HTML through an HttpURLConnection that follows redirects to any origin and
 * serves the result as the suite) (DESIGN D3).
 */
public class MainActivity extends BridgeActivity {

    /** A recreated activity keeps its WebView state; its original deep link was already opened. */
    private boolean restored;

    /**
     * Set as the last step of load(), once the shell is hardened. Capacitor's own load step ends
     * by calling onNewIntent before the hardening below runs, and a refused shell keeps its bridge
     * and WebView, so a deep link navigates only when this is set (sst-gths review finding 2).
     */
    private boolean ready;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        restored = savedInstanceState != null;
        registerPlugin(SuiteAuthSessionPlugin.class);
        registerPlugin(SuitePushPlugin.class);
        registerPlugin(SuiteShareIntakePlugin.class);
        registerPlugin(SuiteShareStagingPlugin.class);
        registerPlugin(SuiteFilesPlugin.class);
        registerPlugin(SuiteSecureStorePlugin.class);
        super.onCreate(savedInstanceState);
    }

    /**
     * A WebView is white until its page paints, which flashes between a dark splash and a dark page.
     * Give it the window's own colour; uiMode changes reach this activity without recreating it.
     */
    private void paintBackground() {
        if (bridge == null || bridge.getWebView() == null) return;
        bridge.getWebView().setBackgroundColor(getColor(R.color.suite_background));
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        paintBackground();
    }

    @Override
    protected void load() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
                || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            refuse();
            return;
        }
        try {
            if (config == null) config = CapConfig.loadDefault(this);
            SecureStoreMigrationStartup.prepare(this, config);
        } catch (Exception e) {
            refuse(R.string.sign_ins_not_cleared);
            return;
        }
        super.load();
        // MOBILE_DEBUG=1 writes webContentsDebuggingEnabled into capacitor.config.json and Capacitor
        // has just applied it process-wide. A release build must never honour it, whatever config
        // was bundled, so the installed app's debuggable flag decides (sst-8wx.17).
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) == 0) {
            WebView.setWebContentsDebuggingEnabled(false);
        }
        WebView webView = bridge.getWebView();
        paintBackground();
        if (usesProxyInjection()) {
            // addDocumentStartJavaScript threw and Capacitor fell back to the proxy: fail closed.
            webView.stopLoading();
            refuse();
            return;
        }
        SuiteWebViewClient client;
        try {
            // Bundled mode refuses to start without a valid route manifest (MOB-P3 E4).
            client = new SuiteWebViewClient(bridge);
        } catch (RuntimeException e) {
            webView.stopLoading();
            refuse();
            return;
        }
        bridge.setWebViewClient(client);
        webView.stopLoading();
        // Replace Capacitor's listener with the shell's own. It checks the main frame, and WebView
        // enforces these exact-origin rules, before SuiteMessageHandler.postMessage can take a
        // secure-store ticket or dispatch any plugin invocation. A failure to install it refuses.
        try {
            String appUrl = NavigationPolicy.appUrl(bridge.getServerUrl(), bridge.getLocalUrl());
            if (appUrl == null) throw new IllegalStateException("Missing suite origin");
            WebViewCompat.removeWebMessageListener(webView, "androidBridge");
            bridge.getAllowedOriginRules().clear();
            bridge.getAllowedOriginRules().add(appUrl);
            new SuiteMessageHandler(bridge, webView);
        } catch (RuntimeException e) {
            refuse();
            return;
        }
        // Capacitor's cookie and HTTP plugins install JavascriptInterfaces for every frame whatever
        // their config, and its bridge falls back to an "androidBridge" interface if registering the
        // origin-scoped web message listener throws. Remove all three and restart the first load so
        // no document sees them (DESIGN D3). Removing "androidBridge" leaves the listener (a separate
        // mechanism) in place; after a fallback it leaves the suite without a bridge: fail closed.
        for (String name : FRAME_INTERFACES) {
            webView.removeJavascriptInterface(name);
        }
        webView.stopLoading();
        // A cold org.jeswr.suite.link deep link starts at its path; DeepLink keeps the app origin.
        String start = restored || launchedFromHistory(getIntent()) ? null : deepLink(getIntent());
        webView.loadUrl(start != null ? start : bridge.getAppUrl());
        ready = true;
    }

    /** Reopening the task from Recents redelivers the original VIEW intent: do not replay it. */
    private static boolean launchedFromHistory(Intent intent) {
        return intent != null && (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
    }

    /** Warm deep links (singleTask): plugins see the intent first, then a valid link navigates. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (!ready || bridge == null || bridge.getWebView() == null) return;
        String target = deepLink(intent);
        if (target != null) openInPage(target);
    }

    /**
     * Asks the page to move itself (window.suiteOpenPath, apps/suite/src/shell/phone), which keeps
     * the app's state and its warning about unsaved work. A page without that hook is loaded afresh.
     * Only the validated path crosses, as a quoted string.
     */
    private void openInPage(String target) {
        WebView webView = bridge.getWebView();
        Uri uri = Uri.parse(target);
        String query = uri.getEncodedQuery();
        String path = uri.getEncodedPath() + (query == null ? "" : "?" + query);
        webView.evaluateJavascript(
                "!!window.suiteOpenPath && window.suiteOpenPath(" + JSONObject.quote(path) + ") === true",
                moved -> {
                    if (!"true".equals(moved)) webView.loadUrl(target);
                });
    }

    /** The same-origin URL for a VIEW intent's deep link, or null (sst-gths). */
    private String deepLink(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction()) || intent.getData() == null) return null;
        return DeepLink.target(intent.getData().toString(), NavigationPolicy.appUrl(bridge.getServerUrl(), bridge.getLocalUrl()));
    }

    /** The local server wraps streams only when it holds the proxy-injection fallback. */
    private boolean usesProxyInjection() {
        InputStream probe = new ByteArrayInputStream(new byte[0]);
        return bridge.getLocalServer().getJavaScriptInjectedStream(probe) != probe;
    }

    private void refuse() {
        refuse(R.string.webview_too_old);
    }

    private void refuse(int reason) {
        TextView message = new TextView(this);
        message.setText(reason);
        message.setGravity(Gravity.CENTER);
        message.setPadding(48, 48, 48, 48);
        setContentView(message);
    }

    private static final String[] FRAME_INTERFACES = {
        "androidBridge",
        "CapacitorCookiesAndroidInterface",
        "CapacitorHttpAndroidInterface",
    };
}
