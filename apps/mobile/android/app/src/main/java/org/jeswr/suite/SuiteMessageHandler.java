// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
package org.jeswr.suite;

import android.webkit.WebView;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.MessageHandler;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.PluginResult;
import org.json.JSONException;

/**
 * Capacitor's bridge with its WebMessage listener replaced by one that knows which document is
 * speaking. WebView gives every document its own reply proxy, so the first message from a new one
 * is the exact boundary for secure-store reads: the page callbacks are posted separately and may
 * run after a new page has already asked for its saved sign-in (sst-5rq8).
 */
final class SuiteMessageHandler extends MessageHandler {
    private final Bridge bridge;
    /** The document replies go to; the last one that sent a message, as in Capacitor. */
    private volatile JavaScriptReplyProxy document;

    /** Throws when the listener cannot be installed; the activity then refuses to start. */
    SuiteMessageHandler(Bridge bridge, WebView webView) {
        // No Cordova plugins are used by this shell; their messages are refused below.
        super(bridge, webView, null);
        this.bridge = bridge;
        // The superclass has registered its own listener, which hides the speaking document.
        WebViewCompat.removeWebMessageListener(webView, "androidBridge");
        WebViewCompat.addWebMessageListener(webView, "androidBridge", bridge.getAllowedOriginRules(),
            (view, message, sourceOrigin, isMainFrame, replyProxy) -> {
                if (!isMainFrame) return; // Plugins are for the main frame only.
                String json = message.getData();
                if (json == null) return;
                if (replyProxy != document) {
                    // Cancel the outgoing document's reads before its replacement can be answered.
                    SuiteSecureStorePlugin store = secureStore(bridge.getPlugin("SuiteSecureStore"));
                    if (store != null) store.mainFrameDocument();
                    document = replyProxy;
                }
                postMessage(json);
            });
    }

    private static SuiteSecureStorePlugin secureStore(PluginHandle handle) {
        return handle != null && handle.getInstance() instanceof SuiteSecureStorePlugin
            ? (SuiteSecureStorePlugin) handle.getInstance() : null;
    }

    @Override public void postMessage(String json) {
        // The listener above calls this synchronously on the UI thread, after its isMainFrame
        // check and WebView's allowed-origin rules. MainActivity narrows those rules to the exact
        // suite origin and removes any JavascriptInterface fallback before loading.
        // Do not post admission to taskHandler: a new document could overtake it there.
        try {
            JSObject message = new JSObject(json);
            String type = message.getString("type");
            if ("cordova".equals(type) || "js.error".equals(type)) return;
            PluginHandle handle = bridge.getPlugin(message.getString("pluginId"));
            if (handle == null) return;
            SuiteSecureStorePlugin store = secureStore(handle);
            if (store != null && "get".equals(message.getString("methodName"))) {
                JSObject options = message.getJSObject("options", new JSObject());
                // Use the same getString (null default) as MessageHandler's PluginCall creation.
                store.admitRead(message.getString("callbackId"), options.opt("key"));
            }
            super.postMessage(json);
        } catch (JSONException ignored) { /* Malformed messages never reach the bridge. */ }
    }

    /** Capacitor 8.5.3's reply, sent to {@link #document}: its own proxy field is private. */
    @Override public void sendResponseMessage(PluginCall call, PluginResult success, PluginResult error) {
        if (PluginCall.CALLBACK_ID_DANGLING.equals(call.getCallbackId())) {
            super.sendResponseMessage(call, success, error); // A restored result, not a page's reply.
            return;
        }
        try {
            PluginResult reply = new PluginResult();
            reply.put("save", call.isKeptAlive());
            reply.put("callbackId", call.getCallbackId());
            reply.put("pluginId", call.getPluginId());
            reply.put("methodName", call.getMethodName());
            reply.put("success", error == null);
            if (error != null) reply.put("error", error);
            else if (success != null) reply.put("data", success);
            JavaScriptReplyProxy target = document;
            if (target != null) target.postMessage(reply.toString());
        } catch (RuntimeException e) {
            Logger.error("Bridge reply failed", e);
        }
        if (!call.isKeptAlive()) call.release(bridge);
    }
}
