package io.github.nekokun148.quakewatch;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.ResultReceiver;
import android.os.SystemClock;
import android.util.Log;
import java.util.Map;

/**
 * Receives while the app is closed. Android stops ordinary background work, so this is a foreground service with
 * its own notification. It uses no page or map: two WebSocket connections that send one short message a minute.
 */
public final class ReceiverService extends Service implements Feed.Listener {
  private static final String TAG = "QuakeWatch", CHECK = "check";
  private static final long CHECK_EVERY = 10 * 60000;

  private final Handler main = new Handler(Looper.getMainLooper());
  private final Eew eew = new Eew();
  private final Tsunami tsunami = new Tsunami();
  private Alerts alerts;
  private volatile int scale;
  private String status = "";
  private ResultReceiver screen;
  private Feed eewFeed, tsunamiFeed;
  private PowerManager.WakeLock wake;
  private ConnectivityManager.NetworkCallback networks;
  private Network network;
  private boolean online = true, foreground;
  private long awakeUntil;

  /**
   * Starts or stops receiving to match the saved choices, and tells a running service about them because it lives in another process.
   * An open screen passes itself along to be told the state.
   */
  static void apply(Context context, ResultReceiver screen) {
    Options options = new Options(context);
    Intent intent = new Intent(context, ReceiverService.class).putExtra("scale", options.scale());
    if (screen != null) intent.putExtra("screen", screen);
    if (!options.receive()) { context.stopService(intent); return; }
    try { context.startForegroundService(intent); }
    catch (IllegalStateException refused) { Log.w(TAG, "Android refused to start receiving", refused); }
  }

  @Override public void onCreate() {
    super.onCreate();
    scale = new Options(this).scale();
    alerts = new Alerts(this);
    wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "QuakeWatch:receive");
    wake.setReferenceCounted(false);
    eewFeed = new Feed("eew", getString(R.string.feed_eew), "jma_eew", "query_jmaeew", this);
    tsunamiFeed = new Feed("tsunami", getString(R.string.feed_tsunami), "jma_tsunami", "query_jmatsunami", this);
  }

  @Override @SuppressWarnings("deprecation") // The typed call needs Android 13.
  public int onStartCommand(Intent intent, int flags, int startId) {
    if (intent != null) {
      scale = intent.getIntExtra("scale", scale);
      if (intent.hasExtra("screen")) screen = intent.getParcelableExtra("screen");
    }
    if (!foreground) {
      String text = "接続しています";
      try {
        if (Build.VERSION.SDK_INT >= 34) startForeground(Alerts.RECEPTION_ID, alerts.reception(text), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(Alerts.RECEPTION_ID, alerts.reception(text));
      } catch (IllegalStateException refused) {
        Log.w(TAG, "Android refused to keep receiving", refused);
        stopSelf();
        return START_NOT_STICKY;
      }
      foreground = true;
      status = text;
      watchNetworks();
      eewFeed.start();
      tsunamiFeed.start();
    } else if (intent != null && CHECK.equals(intent.getAction())) {
      onWork(20000);
      eewFeed.check();
      tsunamiFeed.check();
      alerts.tsunami(tsunami.view(System.currentTimeMillis()), false);
      alerts.tidy();
    }
    tellScreen();
    scheduleCheck();
    return START_STICKY;
  }

  /** Wakes a sleeping phone now and then to notice a connection that died silently. */
  private void scheduleCheck() {
    getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + CHECK_EVERY, checkIntent());
  }

  private PendingIntent checkIntent() {
    return PendingIntent.getForegroundService(this, 0, new Intent(this, ReceiverService.class).setAction(CHECK), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }

  private void watchNetworks() {
    ConnectivityManager manager = getSystemService(ConnectivityManager.class);
    online = manager.getActiveNetwork() != null;
    network = manager.getActiveNetwork();
    networks = new ConnectivityManager.NetworkCallback() {
      @Override public void onAvailable(Network next) {
        main.post(() -> {
          boolean changed = !online || !next.equals(network);
          online = true;
          network = next;
          if (changed) { eewFeed.reconnect(); tsunamiFeed.reconnect(); }
          refresh();
        });
      }
      @Override public void onLost(Network lost) { main.post(() -> { online = false; refresh(); }); }
    };
    manager.registerDefaultNetworkCallback(networks);
  }

  @Override public synchronized void onWork(long milliseconds) {
    // A new time limit replaces the old one, so never shorten what the other connection still needs.
    awakeUntil = Math.max(awakeUntil, clock() + milliseconds);
    wake.acquire(awakeUntil - clock());
  }
  @Override public long clock() { return SystemClock.elapsedRealtime(); }
  @Override public void onState(Feed feed, Feed.State state) { main.post(this::refresh); }

  @Override public void onReport(Map<String, Object> data, long now) {
    if ("jma_eew".equals(data.get("type"))) {
      Eew.Notice notice = eew.receive(data, now);
      if (notice != null) alerts.eew(notice, scale);
    } else {
      Tsunami.Notice notice = tsunami.receive(data, now);
      if (notice != null) alerts.tsunami(notice.view, notice.alarm);
    }
  }

  private void refresh() {
    if (!foreground) return;
    Feed.State first = eewFeed.state(), second = tsunamiFeed.state();
    String text;
    if (!online) text = "圏外です。つながり次第、受信を再開します";
    else if (first == Feed.State.CLOCK || second == Feed.State.CLOCK) text = "端末の時刻がずれているため受信できません";
    else if (first == Feed.State.LIVE && second == Feed.State.LIVE) text = "緊急地震速報と津波警報を待っています";
    else if (first == Feed.State.LIVE) text = "緊急地震速報は受信中・津波情報に接続しています";
    else if (second == Feed.State.LIVE) text = "津波情報は受信中・緊急地震速報に接続しています";
    else text = "接続しています";
    if (text.equals(status)) return;
    status = text;
    tellScreen();
    alerts.updateReception(text);
  }

  private void tellScreen() {
    if (screen == null) return;
    Bundle state = new Bundle();
    state.putString("text", status);
    screen.send(0, state);
  }

  @Override public void onDestroy() {
    foreground = false;
    getSystemService(AlarmManager.class).cancel(checkIntent());
    if (networks != null) getSystemService(ConnectivityManager.class).unregisterNetworkCallback(networks);
    eewFeed.stop();
    tsunamiFeed.stop();
    if (wake.isHeld()) wake.release();
    status = "";
    tellScreen();
    super.onDestroy();
  }

  @Override public IBinder onBind(Intent intent) { return null; }
}
