package io.github.nekokun148.quakewatch;

import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ResultReceiver;

/** What an open screen knows about ReceiverService, which runs in its own process. Empty text means nothing is received. */
final class Reception extends ResultReceiver {
  private final Runnable changed;
  String text = "";

  Reception(Runnable changed) {
    super(new Handler(Looper.getMainLooper()));
    this.changed = changed;
  }

  @Override protected void onReceiveResult(int code, Bundle state) {
    text = state.getString("text", "");
    changed.run();
  }
}
