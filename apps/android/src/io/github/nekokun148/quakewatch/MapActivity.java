package io.github.nekokun148.quakewatch;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/** Shows the public map page only while it is open. */
public final class MapActivity extends Activity {
  private WebView web;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    FrameLayout root = new FrameLayout(this);
    web = Screens.web(this);
    web.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        Uri address = request.getUrl();
        if (address.toString().startsWith(Screens.PUBLIC_SITE)) return false;
        Screens.external(MapActivity.this, address);
        return true;
      }
      @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        finish();
        return true;
      }
    });
    root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    Screens.show(this, root);
    web.loadUrl(Screens.PUBLIC_SITE + "?view=map");
  }

  @Override protected void onStop() {
    super.onStop();
    if (!isChangingConfigurations()) finish();
  }

  @Override protected void onDestroy() {
    ((ViewGroup) web.getParent()).removeView(web);
    web.destroy();
    super.onDestroy();
  }
}
