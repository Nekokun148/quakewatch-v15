package io.github.nekokun148.quakewatch;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.util.TypedValue;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.TextView;

/** Small helpers shared by the app's screens. */
final class Screens {
  static final int TEXT = 0xffeef3fb, MUTED = 0xffa9b6c8, PANEL = 0xff101d30;
  static final String PUBLIC_SITE = "https://nekokun148.github.io/quakewatch-v15/";

  static int dp(Activity activity, float value) {
    return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, activity.getResources().getDisplayMetrics()));
  }

  static TextView text(Activity activity, String value, float size, int color) {
    TextView view = new TextView(activity);
    view.setText(value);
    view.setTextSize(size);
    view.setTextColor(color);
    return view;
  }

  /** Keeps content clear of the status bar, navigation bar, camera cutout and keyboard. */
  @SuppressWarnings("deprecation") // Only Android 10 and older use the previous calls.
  static void show(Activity activity, View root) {
    root.setBackgroundColor(0xff07111f);
    root.setOnApplyWindowInsetsListener((view, insets) -> {
      if (Build.VERSION.SDK_INT >= 30) {
        Insets space = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
        view.setPadding(space.left, space.top, space.right, space.bottom);
        return WindowInsets.CONSUMED;
      }
      view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
      return insets.consumeSystemWindowInsets();
    });
    activity.setContentView(root);
  }

  static WebView web(Activity activity) {
    WebView web = new WebView(activity);
    web.setBackgroundColor(Color.TRANSPARENT);
    WebSettings settings = web.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setMediaPlaybackRequiresUserGesture(false);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    return web;
  }

  static void external(Activity activity, Uri address) {
    if (!"https".equals(address.getScheme())) return;
    try { activity.startActivity(new Intent(Intent.ACTION_VIEW, address).addCategory(Intent.CATEGORY_BROWSABLE)); }
    catch (ActivityNotFoundException ignored) { }
  }
}
