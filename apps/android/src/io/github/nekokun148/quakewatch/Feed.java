package io.github.nekokun148.quakewatch;

import java.io.IOException;
import java.net.URI;
import java.util.Map;

/** Keeps one Wolfx WebSocket connected: heartbeat checks, a 90-second watchdog and growing retry delays, as js/wolfx.js does. */
final class Feed {
  enum State { CONNECTING, LIVE, RETRY, CLOCK, STOPPED }

  interface Listener {
    /** Called before each connection attempt or received message, so the phone can stay awake for the given time. */
    void onWork(long milliseconds);
    /** Milliseconds that also advance while the phone sleeps. */
    long clock();
    void onState(Feed feed, State state);
    void onReport(Map<String, Object> data, long now);
  }

  private static final int FIRST_ANSWER = 10000, SILENCE = 90000;
  final String name;
  private final URI address;
  private final String type, query;
  private final Listener listener;
  private Thread thread;
  private WebSocket socket;
  private boolean waiting, soon;
  private int failures;
  private volatile State state = State.STOPPED;
  private volatile long answered;

  Feed(String name, String address, String type, String query, Listener listener) {
    this.name = name;
    this.address = URI.create(address);
    this.type = type;
    this.query = query;
    this.listener = listener;
  }

  State state() { return state; }

  synchronized void start() {
    if (thread != null) return;
    failures = 0;
    thread = new Thread(this::run, "feed-" + name);
    thread.start();
  }

  synchronized void stop() {
    thread = null;
    closeSocket();
    notifyAll();
    report(State.STOPPED);
  }

  /** Connects again at once, for example after the network changed. */
  synchronized void reconnect() {
    failures = 0;
    soon = true;
    closeSocket();
    notifyAll();
  }

  /** For the regular check: ends a retry pause, or replaces a connection that went quiet while the phone slept. */
  synchronized void check() {
    if (waiting) notifyAll();
    else if (state == State.LIVE && listener.clock() - answered > SILENCE) reconnect();
  }

  private synchronized boolean active() { return thread == Thread.currentThread(); }

  private void closeSocket() {
    WebSocket old = socket;
    socket = null;
    if (old != null) old.abort();
  }

  private void run() {
    while (active()) {
      listener.onWork(30000);
      if (state != State.CLOCK) report(State.CONNECTING);
      try { receive(); } catch (IOException | RuntimeException error) { /* the retry below handles every failure */ }
      synchronized (this) {
        if (!active()) return;
        closeSocket();
        long delay = Math.min(60000, 5000L << Math.min(failures++, 4));
        if (state != State.CLOCK) report(State.RETRY);
        // Phones may sleep through a pause, so stay awake for the first tries and leave long outages to the regular check.
        if (failures <= 8) listener.onWork(delay + 5000);
        waiting = true;
        try { if (!soon) wait(delay); } catch (InterruptedException stopped) { return; } finally { waiting = soon = false; }
      }
    }
  }

  private void receive() throws IOException {
    try (WebSocket current = WebSocket.connect(address, FIRST_ANSWER)) {
      synchronized (this) {
        if (!active()) return;
        socket = current;
      }
      receive(current);
    }
  }

  private void receive(WebSocket current) throws IOException {
    current.send(query);
    long deadline = listener.clock() + FIRST_ANSWER;
    while (true) {
      long left = deadline - listener.clock();
      if (left <= 0) throw new IOException("No heartbeat");
      current.timeout((int) left);
      String message = current.read();
      if (message == null) continue;
      listener.onWork(3000);
      Map<String, Object> data;
      try { data = Json.object(Json.parse(message)); } catch (IllegalArgumentException error) { continue; }
      if (data == null) continue;
      long now = System.currentTimeMillis();
      Object kind = data.get("type");
      if ("heartbeat".equals(kind) || "pong".equals(kind)) {
        Long stamp = stamp(data.get("timestamp"));
        if (stamp == null) continue;
        // Freshness is judged by this phone's clock, so a wrong clock must not look like a working connection.
        if (Math.abs(now - stamp) > SILENCE) { report(State.CLOCK); continue; }
        deadline = listener.clock() + SILENCE;
        live();
        if ("heartbeat".equals(kind)) current.send("ping");
      } else if (type.equals(kind)) {
        try { listener.onReport(data, now); } catch (IllegalArgumentException undocumented) { continue; }
        deadline = listener.clock() + SILENCE;
        live();
      }
    }
  }

  private void live() {
    answered = listener.clock();
    synchronized (this) { failures = 0; soon = false; }
    report(State.LIVE);
  }

  private synchronized void report(State next) {
    if (state == next || (next != State.STOPPED && !active())) return;
    state = next;
    listener.onState(this, next);
  }

  private static Long stamp(Object value) {
    if (value instanceof String && ((String) value).matches("[0-9]{1,15}")) return Long.valueOf((String) value);
    if (value instanceof Double && (Double) value == Math.rint((Double) value)) return ((Double) value).longValue();
    return null;
  }
}
