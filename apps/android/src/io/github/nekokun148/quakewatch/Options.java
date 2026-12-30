package io.github.nekokun148.quakewatch;

import android.content.Context;
import android.content.SharedPreferences;

/** The app's own switches. Written at once because the receiving process reads the file when it starts. They live in device storage that is readable right after a restart, before the first unlock. */
final class Options {
  /** Lowest predicted intensity that is notified; Eew.UNKNOWN also includes reports without an intensity. Warnings always pass. */
  static final int DEFAULT_SCALE = 30;
  private final SharedPreferences values;

  Options(Context context) {
    values = context.createDeviceProtectedStorageContext().getSharedPreferences("options", Context.MODE_PRIVATE);
  }

  boolean asked() { return values.contains("receive"); }
  boolean receive() { return values.getBoolean("receive", false); }
  void receive(boolean on) { values.edit().putBoolean("receive", on).commit(); }
  int scale() { return values.getInt("scale", DEFAULT_SCALE); }
  void scale(int lowest) { values.edit().putInt("scale", lowest).commit(); }
}
