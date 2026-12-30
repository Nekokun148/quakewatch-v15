package io.github.nekokun148.quakewatch;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Small strict JSON reader: objects, arrays, String, Double, Boolean and null, as JavaScript would see them. */
final class Json {
  private static final int MAX_DEPTH = 40;
  private final String text;
  private int at;

  private Json(String text) { this.text = text; }

  static Object parse(String text) {
    Json reader = new Json(text);
    Object value = reader.value(0);
    reader.space();
    if (reader.at != text.length()) throw reader.bad();
    return value;
  }

  @SuppressWarnings("unchecked")
  static Map<String, Object> object(Object value) {
    return value instanceof Map ? (Map<String, Object>) value : null;
  }

  @SuppressWarnings("unchecked")
  static List<Object> list(Object value) {
    return value instanceof List ? (List<Object>) value : null;
  }

  static Object at(Object value, String... keys) {
    for (String key : keys) {
      Map<String, Object> map = object(value);
      if (map == null) return null;
      value = map.get(key);
    }
    return value;
  }

  private Object value(int depth) {
    if (depth > MAX_DEPTH) throw bad();
    space();
    char c = peek();
    if (c == '{') return map(depth);
    if (c == '[') return array(depth);
    if (c == '"') return string();
    if (c == '-' || (c >= '0' && c <= '9')) return number();
    if (word("true")) return Boolean.TRUE;
    if (word("false")) return Boolean.FALSE;
    if (word("null")) return null;
    throw bad();
  }

  private Map<String, Object> map(int depth) {
    Map<String, Object> result = new LinkedHashMap<>();
    at++;
    space();
    if (peek() == '}') { at++; return result; }
    while (true) {
      space();
      if (peek() != '"') throw bad();
      String key = string();
      space();
      if (next() != ':') throw bad();
      result.put(key, value(depth + 1));
      space();
      char c = next();
      if (c == '}') return result;
      if (c != ',') throw bad();
    }
  }

  private List<Object> array(int depth) {
    List<Object> result = new ArrayList<>();
    at++;
    space();
    if (peek() == ']') { at++; return result; }
    while (true) {
      result.add(value(depth + 1));
      space();
      char c = next();
      if (c == ']') return result;
      if (c != ',') throw bad();
    }
  }

  private String string() {
    StringBuilder result = new StringBuilder();
    at++;
    while (true) {
      char c = next();
      if (c == '"') return result.toString();
      if (c < ' ') throw bad();
      if (c != '\\') { result.append(c); continue; }
      c = next();
      switch (c) {
        case '"': case '\\': case '/': result.append(c); break;
        case 'b': result.append('\b'); break;
        case 'f': result.append('\f'); break;
        case 'n': result.append('\n'); break;
        case 'r': result.append('\r'); break;
        case 't': result.append('\t'); break;
        case 'u':
          int code = 0;
          for (int i = 0; i < 4; i++) {
            int digit = Character.digit(next(), 16);
            if (digit < 0) throw bad();
            code = code * 16 + digit;
          }
          result.append((char) code);
          break;
        default: throw bad();
      }
    }
  }

  private Double number() {
    int start = at;
    if (peek() == '-') at++;
    if (at < text.length() && text.charAt(at) == '0') at++; else digits();
    if (at < text.length() && text.charAt(at) == '.') { at++; digits(); }
    if (at < text.length() && (text.charAt(at) == 'e' || text.charAt(at) == 'E')) {
      at++;
      if (at < text.length() && (text.charAt(at) == '+' || text.charAt(at) == '-')) at++;
      digits();
    }
    return Double.valueOf(text.substring(start, at));
  }

  private void digits() {
    int start = at;
    while (at < text.length() && text.charAt(at) >= '0' && text.charAt(at) <= '9') at++;
    if (at == start) throw bad();
  }

  private boolean word(String word) {
    if (!text.startsWith(word, at)) return false;
    at += word.length();
    return true;
  }

  private void space() {
    while (at < text.length() && " \t\r\n".indexOf(text.charAt(at)) >= 0) at++;
  }

  private char peek() {
    if (at >= text.length()) throw bad();
    return text.charAt(at);
  }

  private char next() {
    char c = peek();
    at++;
    return c;
  }

  private IllegalArgumentException bad() { return new IllegalArgumentException("JSON at " + at); }
}
