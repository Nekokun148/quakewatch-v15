package io.github.nekokun148.quakewatch;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

/** Settings for receiving while the app is closed. */
@SuppressLint("UseSwitchCompatOrMaterialCode")
public final class OptionsActivity extends Activity {
  private static final int[] SCALES = {Eew.UNKNOWN, 30, 40, 45};
  private static final String[] SCALE_NAMES = {"すべて（震度不明を含む）", "予想最大震度3以上", "予想最大震度4以上", "予想最大震度5弱以上"};
  private final Reception reception = new Reception(this::refresh);
  private LinearLayout list;
  private Switch receive;
  private TextView status, blocked, battery;
  private Button allow, exempt;

  static void receive(Activity activity, Reception reception, boolean on) {
    new Options(activity).receive(on);
    ReceiverService.apply(activity, reception);
    if (on && !activity.getSystemService(NotificationManager.class).areNotificationsEnabled()) MainActivity.askForNotifications(activity);
  }

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    Options options = new Options(this);
    list = new LinearLayout(this);
    list.setOrientation(LinearLayout.VERTICAL);
    list.setPadding(Screens.dp(this, 20), Screens.dp(this, 20), Screens.dp(this, 20), Screens.dp(this, 32));
    add(Screens.text(this, "通知の設定", 24, Screens.TEXT), 0);

    receive = new Switch(this);
    receive.setText("アプリを閉じていても通知する");
    receive.setTextSize(17);
    receive.setTextColor(Screens.TEXT);
    receive.setMinHeight(Screens.dp(this, 48));
    receive.setOnClickListener(view -> { receive(this, reception, receive.isChecked()); refresh(); });
    add(receive, 20);
    status = add(Screens.text(this, "", 14, Screens.MUTED), 2);
    blocked = add(Screens.text(this, "通知が許可されていないため、速報が来ても表示されません。", 14, 0xffff9d2e), 10);
    allow = button("通知を許可する", view -> open(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())));

    add(Screens.text(this, "緊急地震速報を通知する強さ", 17, Screens.TEXT), 24);
    RadioGroup scales = new RadioGroup(this);
    for (int i = 0; i < SCALES.length; i++) {
      RadioButton choice = new RadioButton(this);
      choice.setId(i + 1);
      choice.setText(SCALE_NAMES[i]);
      choice.setTextSize(15);
      choice.setTextColor(Screens.TEXT);
      choice.setMinHeight(Screens.dp(this, 48));
      scales.addView(choice);
      if (SCALES[i] == options.scale()) scales.check(i + 1);
    }
    scales.setOnCheckedChangeListener((group, id) -> { options.scale(SCALES[id - 1]); ReceiverService.apply(this, reception); });
    add(scales, 4);
    add(Screens.text(this, "全国の最大の予想震度で判断します（今いる場所の震度ではありません）。警報と津波警報・大津波警報は、この設定に関係なく通知します。", 13, Screens.MUTED), 4);

    add(Screens.text(this, "音と動作", 17, Screens.TEXT), 24);
    button("通知のテスト（音が鳴ります）", view -> new Alerts(this).test());
    button("通知音・バイブを変える", view -> open(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())));
    battery = add(Screens.text(this, "", 13, Screens.MUTED), 12);
    exempt = button("電池の最適化から外す", view -> open(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))));

    add(Screens.text(this, "予想最大震度5弱以上の緊急地震速報と津波警報は、アラームの音量で鳴ります。\n\n情報はWolfxを経由して受信します（原情報：気象庁）。通信の状態や端末の設定によって、届かないことや遅れることがあります。"
      + "このアプリだけに頼らず、携帯電話会社の緊急速報やテレビ・ラジオも使ってください。端末の設定で「強制停止」すると、次にアプリを開くまで受信できません。", 13, Screens.MUTED), 24);
    button("このアプリについて・ライセンス", view -> about());

    ScrollView scroll = new ScrollView(this);
    scroll.addView(list);
    LinearLayout root = new LinearLayout(this);
    root.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    Screens.show(this, root);
  }

  private void about() {
    TextView text = Screens.text(this, "", 13, Screens.TEXT);
    try {
      text.setText("QuakeWatch for Android " + getPackageManager().getPackageInfo(getPackageName(), 0).versionName + "\n" + Screens.PUBLIC_SITE
        + "\n\n" + asset("ABOUT.md") + "\n――――――――――\nTHIRD_PARTY_NOTICES.md\n\n" + asset("THIRD_PARTY_NOTICES.md"));
    } catch (IOException | PackageManager.NameNotFoundException impossible) { throw new IllegalStateException(impossible); }
    text.setTextIsSelectable(true);
    int space = Screens.dp(this, 20);
    text.setPadding(space, space, space, space);
    ScrollView scroll = new ScrollView(this);
    scroll.addView(text);
    new AlertDialog.Builder(this).setTitle("このアプリについて").setView(scroll).setPositiveButton("閉じる", null).show();
  }

  private String asset(String name) throws IOException {
    try (InputStream in = getAssets().open("web/" + name)) {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] part = new byte[8192];
      for (int read; (read = in.read(part)) > 0; ) out.write(part, 0, read);
      return out.toString("UTF-8").replace("\r", "");
    }
  }

  private <T extends View> T add(T view, int space) {
    LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    layout.topMargin = Screens.dp(this, space);
    list.addView(view, layout);
    return view;
  }

  private Button button(String text, View.OnClickListener action) {
    Button button = new Button(this);
    button.setText(text);
    button.setAllCaps(false);
    button.setOnClickListener(action);
    return add(button, 8);
  }

  private void open(Intent intent) {
    try { startActivity(intent); } catch (ActivityNotFoundException unavailable) { startActivity(new Intent(Settings.ACTION_SETTINGS)); }
  }

  @Override protected void onResume() {
    super.onResume();
    if (new Options(this).receive()) ReceiverService.apply(this, reception);
    refresh();
  }

  private void refresh() {
    boolean on = new Options(this).receive(), notify = getSystemService(NotificationManager.class).areNotificationsEnabled();
    boolean free = getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName());
    receive.setChecked(on);
    status.setText(!on ? "OFF：アプリを開いている間だけ受信します。" : reception.text.isEmpty() ? "受信を始めています。" : reception.text);
    blocked.setVisibility(notify ? View.GONE : View.VISIBLE);
    allow.setVisibility(notify ? View.GONE : View.VISIBLE);
    battery.setText(free ? "電池の最適化：対象外（受信が止まりにくい設定です）" : "長く使わないときに、Androidが受信を止めることがあります。電池の最適化から外すと止まりにくくなります。");
    exempt.setVisibility(free ? View.GONE : View.VISIBLE);
  }
}
