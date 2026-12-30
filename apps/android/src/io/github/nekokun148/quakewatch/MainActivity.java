package io.github.nekokun148.quakewatch;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewRenderProcess;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;

/** Shows the bundled light view. The page only exists while it is on screen; closed-app receiving belongs to ReceiverService. */
public final class MainActivity extends Activity {
  private static final String HOST = "appassets.androidplatform.net", START = "https://" + HOST + "/index.html?app=1", CHIME = "/audio/eew-chime.wav";
  private final Reception reception = new Reception(this::refresh);
  private LinearLayout root;
  private TextView status;
  private WebView web;
  private boolean visible;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    LinearLayout bar = new LinearLayout(this);
    bar.setGravity(Gravity.CENTER_VERTICAL);
    bar.setBackgroundColor(Screens.PANEL);
    bar.setPadding(Screens.dp(this, 14), Screens.dp(this, 4), Screens.dp(this, 6), Screens.dp(this, 4));
    status = Screens.text(this, "", 13, Screens.MUTED);
    bar.addView(status, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
    Button options = new Button(this, null, android.R.attr.borderlessButtonStyle);
    options.setText("通知の設定");
    options.setTextColor(0xffffcf3f);
    options.setOnClickListener(view -> startActivity(new Intent(this, OptionsActivity.class)));
    bar.addView(options);
    root.addView(bar);
    Screens.show(this, root);
    if (!new Options(this).asked()) askToReceive();
  }

  private void askToReceive() {
    new AlertDialog.Builder(this).setTitle("アプリを閉じていても通知しますか？")
      .setMessage("緊急地震速報と津波警報を受け取るため、受信を続けます。その間は「受信中」の通知を表示し、電池と通信を少し使います。\n\nあとから「通知の設定」で変えられます。")
      .setPositiveButton("通知する", (dialog, which) -> OptionsActivity.receive(this, reception, true))
      .setNegativeButton("あとで", (dialog, which) -> new Options(this).receive(false))
      .show();
  }

  @Override protected void onStart() {
    super.onStart();
    if (new Options(this).receive()) ReceiverService.apply(this, reception);
    else reception.text = "";
    refresh();
    new Alerts(this).tidy();
    visible = true;
    if (web == null) {
      web = Screens.web(this);
      web.setWebViewClient(new Page());
      root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
    }
    web.loadUrl(START);
  }

  @Override protected void onStop() {
    visible = false;
    if (web != null) web.loadUrl("about:blank");
    super.onStop();
  }

  /** Once none of the app's screens is visible, ends the page's own process: it would keep about 100 MB even without a page. */
  @Override public void onTrimMemory(int level) {
    super.onTrimMemory(level);
    if (level < TRIM_MEMORY_UI_HIDDEN || web == null || Build.VERSION.SDK_INT < 29) return;
    visible = false; // Android reports this shortly before onStop.
    WebViewRenderProcess renderer = web.getWebViewRenderProcess();
    if (renderer != null) renderer.terminate();
  }

  @Override protected void onDestroy() {
    removePage();
    super.onDestroy();
  }

  private void removePage() {
    if (web == null) return;
    root.removeView(web);
    web.destroy();
    web = null;
  }

  private void refresh() {
    status.setText(new Options(this).receive() ? "閉じている間の通知：ON\n" + reception.text : "閉じている間の通知：OFF");
  }

  @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
    super.onRequestPermissionsResult(request, permissions, results);
    refresh();
  }

  static void askForNotifications(Activity activity) {
    if (Build.VERSION.SDK_INT >= 33) activity.requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 1);
  }

  private final class Page extends WebViewClient {
    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
      if (!HOST.equals(request.getUrl().getHost())) return null;
      String path = request.getUrl().getPath();
      try {
        InputStream file = CHIME.equals(path) ? getResources().openRawResource(R.raw.eew_chime)
          : getAssets().open("web/" + (path == null ? "" : path.substring(1)));
        return new WebResourceResponse(type(path), "utf-8", 200, "OK", Collections.singletonMap("Cache-Control", "no-store"), file);
      } catch (IOException missing) {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
      }
    }

    @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
      Uri address = request.getUrl();
      if (HOST.equals(address.getHost())) return false;
      if (Screens.PUBLIC_SITE.equals(address.toString())) startActivity(new Intent(MainActivity.this, MapActivity.class));
      else Screens.external(MainActivity.this, address);
      return true;
    }

    @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
      removePage();
      if (visible) recreate();
      return true;
    }
  }

  private static String type(String path) {
    if (path.endsWith(".html")) return "text/html";
    if (path.endsWith(".js")) return "text/javascript";
    if (path.endsWith(".css")) return "text/css";
    if (path.endsWith(".svg")) return "image/svg+xml";
    if (path.endsWith(".wav")) return "audio/wav";
    return "application/json";
  }
}
