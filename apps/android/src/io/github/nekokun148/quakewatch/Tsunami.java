package io.github.nekokun148.quakewatch;

import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Follows tsunami warnings from Wolfx. It mirrors js/hazards.js, js/tsunami-feed.js and js/tsunami-alarm.js;
 * tests/android-core.test.mjs compares both. An expired or missing report never means "cleared".
 */
final class Tsunami {
  static final class Area {
    String code, name, level;
    int rank;
  }

  static final class View {
    String label;
    boolean verified, warning;
    List<Area> areas = new ArrayList<>();
    long time;

    String details() {
      StringBuilder text = new StringBuilder();
      String level = null;
      int shown = 0, total = 0;
      for (Area area : areas) if (area.rank >= 1) total++;
      for (Area area : areas) {
        if (area.rank < 1 || shown == 12) continue;
        if (area.level.equals(level)) text.append("、");
        else text.append(text.length() == 0 ? "" : "\n").append(levelLabel(area.level)).append("：");
        text.append(area.name);
        level = area.level;
        shown++;
      }
      if (total > shown) text.append("、ほか").append(total - shown).append("区域");
      return text.toString();
    }
  }

  /** What changed for the notification: "alarm" is only true for a new or raised warning in a live report. */
  static final class Notice {
    View view;
    boolean alarm;
  }

  private static final class Snapshot {
    String status, reportId, reportStatus;
    boolean trusted, training;
    long validUntil, reportTime, reportValidUntil;
    List<String> eventIds = new ArrayList<>();
    List<Area> areas = new ArrayList<>();
  }

  private Snapshot last;
  private Map<String, Integer> previous = new HashMap<>();
  private List<String> eventIds = new ArrayList<>();
  private long lastTime;
  private final Set<String> seen = new LinkedHashSet<>();

  /** Returns null when an older copy arrived; throws when the format is not the documented one. */
  synchronized Notice receive(Map<String, Object> data, long now) {
    Snapshot incoming = snapshot(data);
    if (last != null && last.reportTime != 0 && incoming.reportTime != 0) {
      if (incoming.reportTime < last.reportTime) return null;
      if (incoming.reportTime == last.reportTime && incoming.reportId.equals(last.reportId) && incoming.reportStatus.equals(last.reportStatus)
          && incoming.status.equals(last.status) && last.trusted && incoming.trusted && incoming.validUntil < last.validUntil) return null;
    }
    last = incoming;
    Notice notice = new Notice();
    notice.view = view(now);
    notice.alarm = raised(incoming, notice.view, now);
    return notice;
  }

  synchronized View view(long now) {
    View view = new View();
    view.label = "津波情報を取得中";
    if (last == null) return view;
    boolean expired = last.status.equals("expired") || (last.validUntil != 0 && last.validUntil <= now)
      || (last.reportValidUntil != 0 && last.reportValidUntil <= now);
    boolean cancelled = "cancelled".equals(last.reportStatus);
    view.time = last.reportTime;
    view.verified = !expired && last.trusted && last.validUntil > now && last.reportId != null && last.reportTime <= now + 10000
      && !cancelled && !last.status.equals("unknown") && !last.status.equals("uninitialized");
    if (!view.verified) {
      view.label = cancelled ? "津波情報の取消・現況を確認してください"
        : expired ? "津波情報の期限切れ・現況未確認（解除ではありません）" : "津波の発表状況を確認できません";
      return view;
    }
    boolean listed = last.status.equals("active") || last.status.equals("forecast_only");
    view.label = listed ? levelLabel(last.areas.get(0).level)
      : last.status.equals("cleared") ? "津波警報・注意報 解除（公式発表）" : "津波なし（公式発表）";
    view.areas = last.areas;
    view.warning = last.status.equals("active") && !last.training && last.areas.get(0).rank >= 3;
    return view;
  }

  private boolean raised(Snapshot snapshot, View view, long now) {
    if ("cancelled".equals(snapshot.reportStatus) && !snapshot.training && snapshot.reportTime >= lastTime) {
      previous = new HashMap<>();
      eventIds = new ArrayList<>();
      lastTime = snapshot.reportTime;
      return false;
    }
    if (!view.verified || snapshot.training || snapshot.reportTime < lastTime) return false;
    StringBuilder signature = new StringBuilder(snapshot.reportId + "\n" + snapshot.reportTime + "\n" + snapshot.status);
    for (Area area : snapshot.areas) signature.append("\n").append(area.code).append("/").append(area.level);
    if (!seen.add(signature.toString())) return false;
    if (seen.size() > 100) { Iterator<String> oldest = seen.iterator(); oldest.next(); oldest.remove(); }
    boolean addedEvent = !snapshot.eventIds.isEmpty() && !eventIds.isEmpty() && !eventIds.containsAll(snapshot.eventIds);
    boolean increased = false;
    Map<String, Integer> ranks = new HashMap<>();
    for (Area area : snapshot.areas) {
      Integer before = previous.get(area.code);
      if (area.rank >= 3 && (addedEvent || area.rank > (before == null ? 0 : before))) increased = true;
      ranks.put(area.code, area.rank);
    }
    previous = ranks;
    eventIds = snapshot.eventIds;
    lastTime = snapshot.reportTime;
    return increased && view.warning && now - snapshot.reportTime >= -10000 && now - snapshot.reportTime <= 120000;
  }

  private static Snapshot snapshot(Map<String, Object> data) {
    Snapshot result = new Snapshot();
    Object status = data.get("status"), trusted = data.get("trusted");
    List<Object> areas = Json.list(data.get("areas"));
    if (!(status instanceof String) || !(trusted instanceof Boolean) || areas == null || areas.size() > 200) throw bad();
    switch ((String) status) {
      case "uninitialized": case "unknown": case "active": case "forecast_only": case "cleared": case "expired": case "none_reported": break;
      default: throw bad();
    }
    result.status = (String) status;
    result.trusted = (Boolean) trusted;
    result.validUntil = time(data.get("validUntil"));
    Object rawReport = data.get("report");
    if (rawReport != null) report(result, Json.object(rawReport));
    boolean needsReport = result.status.equals("active") || result.status.equals("forecast_only")
      || result.status.equals("cleared") || result.status.equals("none_reported");
    if (needsReport && result.reportId == null) throw bad();
    Set<String> codes = new HashSet<>();
    for (Object raw : areas) {
      Area area = new Area();
      Object code = Json.at(raw, "code"), name = Json.at(raw, "name"), level = Json.at(raw, "level");
      if (!(code instanceof String) || !((String) code).matches("[0-9]{3,6}") || !(name instanceof String) || ((String) name).isEmpty()
          || !(level instanceof String) || levelLabel((String) level) == null || !codes.add((String) code)) throw bad();
      area.code = (String) code;
      area.name = limit((String) name, 160);
      area.level = (String) level;
      area.rank = rank(area.level);
      result.areas.add(area);
    }
    result.areas.sort((a, b) -> a.rank != b.rank ? b.rank - a.rank : a.code.compareTo(b.code));
    int highest = result.areas.isEmpty() ? 0 : result.areas.get(0).rank;
    if ((result.status.equals("active") && highest < 2) || (result.status.equals("forecast_only") && highest != 1)
        || ((result.status.equals("cleared") || result.status.equals("none_reported")) && highest > 0)) throw bad();
    Object control = Json.at(data, "Control", "Status");
    result.training = Boolean.TRUE.equals(data.get("test")) || Boolean.TRUE.equals(data.get("isTraining"))
      || Boolean.TRUE.equals(Json.at(rawReport, "isTraining")) || "訓練".equals(control) || "試験".equals(control);
    return result;
  }

  private static void report(Snapshot result, Map<String, Object> raw) {
    if (raw == null) throw bad();
    Object id = raw.get("id"), status = raw.get("status"), product = raw.get("product");
    result.reportTime = time(raw.get("time"));
    result.reportValidUntil = time(raw.get("validUntil"));
    if (result.reportTime == 0 || (raw.get("validUntil") != null && result.reportValidUntil == 0)
        || !("VTSE41".equals(product) || "VTSE42".equals(product))
        || !("issued".equals(status) || "corrected".equals(status) || "cancelled".equals(status))
        || !(id instanceof String) || ((String) id).isEmpty()) throw bad();
    result.reportId = limit((String) id, 256);
    result.reportStatus = (String) status;
    List<Object> ids = Json.list(raw.get("eventIds"));
    if (ids != null) for (Object value : ids) {
      if (value instanceof String && ((String) value).length() <= 256 && !result.eventIds.contains(value) && result.eventIds.size() < 100) result.eventIds.add((String) value);
    }
  }

  static String levelLabel(String level) {
    switch (level) {
      case "major_warning": return "大津波警報";
      case "warning": return "津波警報";
      case "advisory": return "津波注意報";
      case "forecast": return "津波予報";
      case "cleared": return "解除";
      case "none": return "津波なし";
      default: return null;
    }
  }

  private static int rank(String level) {
    switch (level) {
      case "major_warning": return 4;
      case "warning": return 3;
      case "advisory": return 2;
      case "forecast": return 1;
      default: return 0;
    }
  }

  /** Only times with an offset count; 0 means "not given". */
  private static long time(Object value) {
    if (!(value instanceof String)) return 0;
    try { return OffsetDateTime.parse((String) value).toInstant().toEpochMilli(); } catch (DateTimeParseException error) { return 0; }
  }

  private static String limit(String value, int length) { return value.length() > length ? value.substring(0, length) : value; }

  private static IllegalArgumentException bad() { return new IllegalArgumentException("Tsunami schema"); }
}
