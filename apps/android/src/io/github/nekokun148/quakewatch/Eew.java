package io.github.nekokun148.quakewatch;

import java.text.Normalizer;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.format.ResolverStyle;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Decides which Wolfx earthquake early warnings to notify. It mirrors js/wolfx.js and js/eew.js;
 * tests/android-core.test.mjs feeds both the same reports and compares the results.
 */
final class Eew {
  static final int UNKNOWN = -1;
  static final int ALARM_SCALE = 45;
  private static final DateTimeFormatter WOLFX_TIME = DateTimeFormatter.ofPattern("uuuu/MM/dd HH:mm:ss").withResolverStyle(ResolverStyle.STRICT);
  private static final Pattern LEVEL = Pattern.compile("レベル法");
  private static final Pattern PLUM = Pattern.compile("PLUM", Pattern.CASE_INSENSITIVE);

  /** One accepted report, ready to show. Nothing here is guessed: absent source values stay marked as unknown. */
  static final class Notice {
    String key, stage, place;
    boolean cancelled, warning, levelMethod, assumed, plum, alarm;
    int maxScale;
    long time;
    List<String> strongAreas = new ArrayList<>();

    String title() { return "緊急地震速報 " + stage; }

    String summary() {
      if (cancelled) return "この緊急地震速報は取り消されました。";
      // The intensity comes first because Android cuts off the end of a folded notification.
      return "予想最大震度 " + scaleText(maxScale) + " / " + (levelMethod ? "検知地域：" : "震源：") + (place.isEmpty() ? "情報なし" : place)
        + (assumed && !levelMethod ? "（仮定）" : "");
    }

    String details() {
      if (cancelled) return summary();
      StringBuilder text = new StringBuilder(summary());
      if (levelMethod) text.append("\nレベル法による発表です。震源と発生時刻は未確定です。");
      else if (assumed) text.append("\n仮定震源要素による発表です。震源は未確定です。");
      if (plum) text.append("\nPLUM法による予想を含みます。");
      if (strongAreas.isEmpty()) return text.append("\n続報に注意してください。").toString();
      int shown = Math.min(8, strongAreas.size());
      text.append("\n強い揺れが予測される地域：").append(String.join("、", strongAreas.subList(0, shown)));
      if (strongAreas.size() > shown) text.append("、ほか").append(strongAreas.size() - shown).append("地域");
      return text.toString();
    }
  }

  private static final class Event {
    String key;
    int serial, scale;
    long time;
    boolean warned, seenLive;
  }

  private final Map<String, Event> events = new LinkedHashMap<>();
  private final Map<String, String> aliases = new LinkedHashMap<>();
  private final Set<String> received = new LinkedHashSet<>();

  /** Returns null for repeated, old, training and unmatched cancellation reports; throws when the format is not the documented one. */
  synchronized Notice receive(Map<String, Object> data, long now) {
    long issued = time(data.get("AnnouncedTime")), origin = time(data.get("OriginTime"));
    String eventId = data.get("EventID") instanceof String ? (String) data.get("EventID") : "";
    Object rawSerial = data.get("Serial");
    boolean cancelled = flag(data, "isCancel"), assumed = flag(data, "isAssumption"), warning = flag(data, "isWarn"),
      last = flag(data, "isFinal"), training = flag(data, "isTraining");
    String codeType = Normalizer.normalize(text(data.get("CodeType")), Normalizer.Form.NFKC);
    boolean levelMethod = codeType.contains("最大予測震度のみ") || LEVEL.matcher(text(Json.at(data, "Accuracy", "Epicenter"))).find();
    Object status = Json.at(data, "Issue", "Status");
    boolean knownStatus = "通常".equals(status) || "訓練".equals(status) || "試験".equals(status) || (cancelled && "取り消し".equals(status));
    if (issued == 0 || eventId.isEmpty() || !(rawSerial instanceof Double) || !whole((Double) rawSerial) || !knownStatus
        || (!cancelled && ((origin == 0 && !levelMethod) || !(data.get("Hypocenter") instanceof String)
          || !(data.get("MaxIntensity") instanceof String) || scale(data.get("MaxIntensity")) == null))) throw new IllegalArgumentException("Wolfx schema");
    training = training || "訓練".equals(status) || "試験".equals(status);
    if (now - issued > 120000 || issued - now > 10000) return null;

    String kind = training ? "training" : "normal";
    boolean unmatchedCancel = cancelled && !received.contains(eventId + "/" + kind);
    if (!cancelled) { received.add(eventId + "/" + kind); trim(received, 50); }

    Notice notice = new Notice();
    notice.place = cancelled ? "" : text(data.get("Hypocenter"));
    notice.cancelled = cancelled;
    notice.warning = warning;
    notice.levelMethod = levelMethod;
    notice.assumed = assumed;
    notice.time = issued;
    notice.maxScale = UNKNOWN;
    if (!cancelled) {
      notice.maxScale = scale(data.get("MaxIntensity"));
      List<Object> areas = Json.list(data.get("WarnArea"));
      if (areas != null) for (Object area : areas) addArea(notice, area);
    }
    int serial = ((Double) rawSerial).intValue();
    notice.stage = cancelled ? "取消" : (warning ? "警報" : "予報") + (last ? "・最終報" : "・第" + serial + "報");

    if (cancelled || levelMethod) origin = 0;
    String alias = eventId + "/" + kind;
    String eventKey = aliases.get(alias);
    if (eventKey == null) eventKey = origin != 0 ? "origin/" + origin + "/" + kind : alias;
    aliases.put(alias, eventKey);
    trim(aliases.keySet(), 100);
    Event old = events.get(eventKey);
    String key = serial + "/" + issued + "/" + cancelled + "/" + last + "/" + warning + "/" + notice.maxScale;
    if (old != null && (old.key.equals(key) || serial < old.serial || issued < old.time)) return null;
    boolean live = !training && !cancelled;
    boolean escalation = old == null || notice.maxScale > old.scale || (warning && !old.warned);
    Event event = new Event();
    event.key = key;
    event.serial = serial;
    event.time = issued;
    event.scale = notice.maxScale;
    event.warned = warning;
    event.seenLive = live || (old != null && old.seenLive);
    events.put(eventKey, event);
    trim(events.keySet(), 50);
    if (training || unmatchedCancel) return null;
    notice.key = eventKey;
    notice.alarm = live && escalation && notice.maxScale >= ALARM_SCALE;
    return notice;
  }

  private static void addArea(Notice notice, Object area) {
    Object name = Json.at(area, "Chiiki");
    Integer upper = scale(Json.at(area, "Shindo1")), lower = scale(Json.at(area, "Shindo2"));
    if (!(name instanceof String) || upper == null) return;
    int value = upper > 0 ? upper : lower != null && lower > 0 ? lower : UNKNOWN;
    if (value > notice.maxScale) notice.maxScale = value;
    if (PLUM.matcher(text(Json.at(area, "Arrive"))).find()) notice.plum = true;
    if (upper >= 30 && !((String) name).isEmpty() && !notice.strongAreas.contains(name)) notice.strongAreas.add((String) name);
  }

  static Integer scale(Object value) {
    if (value instanceof Double && (Double) value == Math.rint((Double) value)) value = String.valueOf(((Double) value).intValue());
    if (!(value instanceof String)) return null;
    switch ((String) value) {
      case "0": return 0;
      case "1": return 10;
      case "2": return 20;
      case "3": return 30;
      case "4": return 40;
      case "5弱": return 45;
      case "5強": return 50;
      case "6弱": return 55;
      case "6強": return 60;
      case "7": return 70;
      case "不明": return UNKNOWN;
      default: return null;
    }
  }

  static String scaleText(int scale) {
    switch (scale) {
      case 0: return "0";
      case 10: return "1";
      case 20: return "2";
      case 30: return "3";
      case 40: return "4";
      case 45: return "5弱";
      case 50: return "5強";
      case 55: return "6弱";
      case 60: return "6強";
      case 70: return "7";
      default: return "不明";
    }
  }

  /** Wolfx times are Japan time without an offset; other values need one. 0 means "not given". */
  static long time(Object value) {
    if (!(value instanceof String)) return 0;
    String text = ((String) value).trim();
    try {
      if (text.length() == 19 && text.charAt(4) == '/') return LocalDateTime.parse(text, WOLFX_TIME).toInstant(ZoneOffset.ofHours(9)).toEpochMilli();
      return OffsetDateTime.parse(text).toInstant().toEpochMilli();
    } catch (DateTimeParseException error) { return 0; }
  }

  static String text(Object value) { return value instanceof String ? ((String) value).trim() : ""; }

  private static boolean flag(Map<String, Object> data, String key) {
    Object value = data.get(key);
    if (!(value instanceof Boolean)) throw new IllegalArgumentException("Wolfx schema");
    return (Boolean) value;
  }

  private static boolean whole(double value) { return value >= 1 && value <= Integer.MAX_VALUE && value == Math.rint(value); }

  private static void trim(Set<String> values, int limit) {
    Iterator<String> oldest = values.iterator();
    while (values.size() > limit) { oldest.next(); oldest.remove(); }
  }
}
