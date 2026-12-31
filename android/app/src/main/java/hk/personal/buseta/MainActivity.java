package hk.personal.buseta;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebSettings;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private String pendingSharedText = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ApkUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        // Disable pinch-to-zoom and zoom controls inside the Android WebView
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebSettings webSettings = getBridge().getWebView().getSettings();
            webSettings.setSupportZoom(false);
            webSettings.setBuiltInZoomControls(false);
            webSettings.setDisplayZoomControls(false);
        }

        extractShareIntent(getIntent());
        if (pendingSharedText != null) {
            dispatchSharedTextWithDelay(pendingSharedText, 1200);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        extractShareIntent(intent);
        if (pendingSharedText != null) {
            dispatchSharedTextWithDelay(pendingSharedText, 300);
        }
    }

    private void extractShareIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        String type = intent.getType();
        if (Intent.ACTION_SEND.equals(action) && type != null && type.startsWith("text/")) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            StringBuilder sb = new StringBuilder();
            if (subject != null && !subject.isEmpty()) sb.append(subject).append(" ");
            if (text != null && !text.isEmpty()) sb.append(text);
            String combined = sb.toString().trim();
            if (!combined.isEmpty()) {
                pendingSharedText = combined;
            }
        }
    }

    private void dispatchSharedTextWithDelay(final String text, long delayMs) {
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (getBridge() != null && getBridge().getWebView() != null) {
                String escaped = JSONObject.quote(text);
                String js = "window.__HKBUS_SHARED_TEXT__=" + escaped + ";"
                    + "window.dispatchEvent(new CustomEvent('hkbus-shared-text',{detail:" + escaped + "}));";
                getBridge().getWebView().evaluateJavascript(js, null);
            }
        }, delayMs);
    }
}
