package io.github.nekokun148.quakewatch;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Continues receiving after a restart (also before the first unlock) and after an app update. */
public final class BootReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context context, Intent intent) {
    String action = intent.getAction();
    if (Intent.ACTION_LOCKED_BOOT_COMPLETED.equals(action) || Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
      if (new Options(context).receive()) ReceiverService.apply(context, null);
    }
  }
}
