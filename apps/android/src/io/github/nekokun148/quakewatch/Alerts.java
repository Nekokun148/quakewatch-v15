package io.github.nekokun148.quakewatch;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import java.util.LinkedHashMap;
import java.util.Map;

/** Turns received reports into Android notifications. */
final class Alerts {
  static final int RECEPTION_ID = 1;
  private static final int EEW_ID = 2, TSUNAMI_ID = 3, TEST_ID = 4, SUMMARY_ID = 5;
  private static final String GROUP = "alerts";
  private static final long ALERT_GAP = 1100;
  private static final String RECEPTION = "reception", EEW_ALARM = "eew_alarm", EEW_INFO = "eew_info", TSUNAMI = "tsunami_alarm";
  private static final long[] ALARM_VIBRATION = {0, 500, 200, 500, 200, 500, 200, 900};

  private static final class Shown {
    boolean alarm, warning;
  }

  private final Context context;
  private final NotificationManager manager;
  private final Map<String, Shown> shown = new LinkedHashMap<>();
  private String tsunamiText = "";
  private long lastAlert = -ALERT_GAP;

  Alerts(Context context) {
    this.context = context;
    manager = context.getSystemService(NotificationManager.class);
    channel(RECEPTION, "受信の状態", "画面を閉じていても受信を続けている間、表示します。", NotificationManager.IMPORTANCE_LOW, 0);
    channel(EEW_ALARM, "緊急地震速報（予想最大震度5弱以上）", "アラームの音量で鳴ります。", NotificationManager.IMPORTANCE_HIGH, R.raw.eew_chime);
    channel(EEW_INFO, "緊急地震速報（そのほか）", "通知の音量で鳴ります。取消のお知らせも含みます。", NotificationManager.IMPORTANCE_HIGH, 0);
    channel(TSUNAMI, "津波警報・大津波警報", "アラームの音量で鳴ります。", NotificationManager.IMPORTANCE_HIGH, R.raw.tsunami_tone);
  }

  private void channel(String id, String name, String description, int importance, int sound) {
    NotificationChannel channel = new NotificationChannel(id, name, importance);
    channel.setDescription(description);
    channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
    if (importance == NotificationManager.IMPORTANCE_LOW) channel.setShowBadge(false);
    else channel.enableVibration(true);
    if (sound != 0) {
      channel.setSound(new Uri.Builder().scheme(ContentResolver.SCHEME_ANDROID_RESOURCE).authority(context.getPackageName()).appendPath(String.valueOf(sound)).build(),
        new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
      channel.setVibrationPattern(ALARM_VIBRATION);
    }
    manager.createNotificationChannel(channel);
  }

  private Notification.Builder builder(String channel, String title, String text) {
    PendingIntent open = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
    return new Notification.Builder(context, channel).setSmallIcon(R.drawable.status).setColor(0xffe0442e)
      .setContentTitle(title).setContentText(text).setContentIntent(open).setVisibility(Notification.VISIBILITY_PUBLIC);
  }

  Notification reception(String text) {
    return builder(RECEPTION, "閉じていても受信中", text).setOngoing(true).setShowWhen(false).setCategory(Notification.CATEGORY_SERVICE).build();
  }

  void updateReception(String text) { manager.notify(RECEPTION_ID, reception(text)); }

  /** The first notice of an event follows the chosen intensity; its later reports, warnings and cancellation then stay with it. */
  void eew(Eew.Notice notice, int lowest) {
    Shown event = shown.get(notice.key);
    if (event == null) {
      if (notice.cancelled || !(notice.warning || notice.alarm || notice.maxScale >= lowest)) return;
      event = new Shown();
      shown.put(notice.key, event);
      if (shown.size() > 50) shown.remove(shown.keySet().iterator().next());
      alert(event, notice, true);
    } else alert(event, notice, notice.cancelled || notice.alarm || (notice.warning && !event.warning));
  }

  private void alert(Shown event, Eew.Notice notice, boolean sound) {
    event.alarm = !notice.cancelled && (event.alarm || notice.alarm);
    event.warning |= notice.warning;
    // A quiet update must not bring back a notification the user has already dismissed.
    if (!sound && !visible(notice.key)) return;
    post(notice.key, EEW_ID, sound, builder(event.alarm ? EEW_ALARM : EEW_INFO, notice.title(), notice.summary())
      .setStyle(new Notification.BigTextStyle().bigText(notice.details())).setCategory(event.alarm ? Notification.CATEGORY_ALARM : Notification.CATEGORY_EVENT)
      .setWhen(notice.time).setShowWhen(true).setAutoCancel(true));
  }

  /** Raises a new warning, and afterwards keeps a shown one truthful when it is lowered, cleared, cancelled or out of date. */
  synchronized void tsunami(Tsunami.View view, boolean alarm) {
    String details = view.details(), text = view.label + "\n" + details;
    if (!alarm && (text.equals(tsunamiText) || !visible("tsunami"))) return;
    tsunamiText = text;
    Notification.Builder builder = builder(TSUNAMI, view.label, details.isEmpty() ? "くわしくは公式発表を確認してください。" : details.replace('\n', ' '))
      .setCategory(Notification.CATEGORY_ALARM).setShowWhen(true);
    if (view.time != 0) builder.setWhen(view.time);
    if (!details.isEmpty()) builder.setStyle(new Notification.BigTextStyle().bigText(details + (view.warning ? "\n海岸や川の近くから離れ、公式発表を確認してください。" : "\n公式発表を確認してください。")));
    post("tsunami", TSUNAMI_ID, alarm, builder);
  }

  void test() {
    post("test", TEST_ID, true, builder(EEW_ALARM, "【テスト】緊急地震速報の通知", "地震は起きていません（テスト）")
      .setCategory(Notification.CATEGORY_ALARM).setAutoCancel(true).setTimeoutAfter(60000));
  }

  /**
   * Android 16 bundles two or more ungrouped notifications of an app and silences the newer one, so a tsunami warning
   * after an early warning would make no sound. An app's own group with its own summary is left alone.
   * Android also silences an alert that follows another one within a second.
   */
  private synchronized void post(String tag, int id, boolean sound, Notification.Builder builder) {
    if (sound) {
      long wait = lastAlert + ALERT_GAP - SystemClock.elapsedRealtime();
      if (wait > 0) SystemClock.sleep(wait);
      lastAlert = SystemClock.elapsedRealtime();
    }
    manager.notify(tag, id, builder.setOnlyAlertOnce(!sound).setGroup(GROUP).setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN).build());
    manager.notify(SUMMARY_ID, builder(EEW_INFO, "地震・津波のお知らせ", "タップしてアプリを開く").setGroup(GROUP).setGroupSummary(true)
      .setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN).setAutoCancel(true).build());
  }

  /** Removes the summary once every notification it belongs to is gone. */
  void tidy() {
    for (StatusBarNotification active : manager.getActiveNotifications()) if (active.getTag() != null && GROUP.equals(active.getNotification().getGroup())) return;
    manager.cancel(SUMMARY_ID);
  }

  private boolean visible(String tag) {
    for (StatusBarNotification active : manager.getActiveNotifications()) if (tag.equals(active.getTag())) return true;
    return false;
  }
}
