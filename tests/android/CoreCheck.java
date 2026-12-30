package io.github.nekokun148.quakewatch;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/** Runs the app's receiving rules on this computer for tests/android-core.test.mjs. One JSON request per line, one answer per line. */
final class CoreCheck {
  public static void main(String[] arguments) throws Exception {
    PrintStream out = new PrintStream(System.out, true, "UTF-8");
    if (arguments.length > 0) { connect(arguments, out); return; }
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    Eew eew = new Eew();
    Tsunami tsunami = new Tsunami();
    for (String line = in.readLine(); line != null; line = in.readLine()) {
      String answer;
      try {
        Map<String, Object> request = Json.object(Json.parse(line));
        Object kind = request.get("kind");
        long now = request.get("now") instanceof Double ? ((Double) request.get("now")).longValue() : 0;
        if ("reset".equals(kind)) { eew = new Eew(); tsunami = new Tsunami(); answer = "\"reset\""; }
        else if ("json".equals(kind)) answer = parses((String) request.get("text")) ? "true" : "false";
        else if ("eew".equals(kind)) answer = eew(eew.receive(Json.object(request.get("data")), now));
        else if ("view".equals(kind)) answer = quote(tsunami.view(now).label);
        else answer = tsunami(tsunami.receive(Json.object(request.get("data")), now));
      } catch (IllegalArgumentException error) { answer = "\"error\""; }
      out.println(answer);
    }
  }

  private static boolean parses(String text) {
    try { Json.parse(text); return true; } catch (IllegalArgumentException error) { return false; }
  }

  private static String eew(Eew.Notice notice) {
    if (notice == null) return "null";
    return "{\"stage\":" + quote(notice.stage) + ",\"place\":" + quote(notice.place) + ",\"maxScale\":" + notice.maxScale + ",\"alarm\":" + notice.alarm
      + ",\"cancelled\":" + notice.cancelled + ",\"plum\":" + notice.plum + ",\"strong\":" + notice.strongAreas.size()
      + ",\"key\":" + quote(notice.key) + ",\"title\":" + quote(notice.title()) + ",\"details\":" + quote(notice.details()) + "}";
  }

  private static String tsunami(Tsunami.Notice notice) {
    if (notice == null) return "null";
    return "{\"alarm\":" + notice.alarm + ",\"label\":" + quote(notice.view.label) + ",\"verified\":" + notice.view.verified
      + ",\"warning\":" + notice.view.warning + ",\"details\":" + quote(notice.view.details()) + "}";
  }

  /** CoreCheck <address> <type> <query> <seconds>: prints what one real or test connection reports. */
  private static void connect(String[] arguments, PrintStream out) throws Exception {
    Feed feed = new Feed("check", arguments[0], arguments[1], arguments[2], new Feed.Listener() {
      @Override public void onWork(long milliseconds) { }
      @Override public long clock() { return System.nanoTime() / 1000000; }
      @Override public void onState(Feed source, Feed.State state) { out.println("{\"state\":" + quote(state.name()) + "}"); }
      @Override public void onReport(Map<String, Object> data, long now) { out.println("{\"report\":" + quote(String.valueOf(data.get("type"))) + "}"); }
    });
    feed.start();
    Thread.sleep(Long.parseLong(arguments[3]) * 1000);
    feed.stop();
    Thread.sleep(300);
    System.exit(0);
  }

  private static String quote(String value) {
    StringBuilder text = new StringBuilder("\"");
    for (char c : value.toCharArray()) {
      if (c == '"' || c == '\\') text.append('\\').append(c);
      else if (c < ' ') text.append(String.format("\\u%04x", (int) c));
      else text.append(c);
    }
    return text.append('"').toString();
  }
}
