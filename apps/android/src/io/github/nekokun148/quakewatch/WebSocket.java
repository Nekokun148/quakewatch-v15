package io.github.nekokun148.quakewatch;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Locale;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/** Minimal blocking WebSocket client (RFC 6455) for text messages. Android has none built in. */
final class WebSocket implements Closeable {
  private static final int MAX_MESSAGE = 1000000;
  private static final SecureRandom RANDOM = new SecureRandom();
  private final Socket plain, socket;
  private final InputStream in;
  private final OutputStream out;

  private WebSocket(Socket plain, Socket socket) throws IOException {
    this.plain = plain;
    this.socket = socket;
    in = new BufferedInputStream(socket.getInputStream());
    out = socket.getOutputStream();
  }

  static WebSocket connect(URI address, int timeout) throws IOException {
    boolean secure = "wss".equals(address.getScheme());
    int port = address.getPort() > 0 ? address.getPort() : secure ? 443 : 80;
    Socket plain = new Socket();
    try {
      plain.connect(new InetSocketAddress(address.getHost(), port), timeout);
      plain.setSoTimeout(timeout);
      plain.setKeepAlive(true);
      WebSocket result = new WebSocket(plain, secure ? encrypt(plain, address.getHost(), port) : plain);
      result.handshake(address);
      return result;
    } catch (IOException | RuntimeException error) {
      try { plain.close(); } catch (IOException ignored) { }
      throw error;
    }
  }

  private static Socket encrypt(Socket plain, String host, int port) throws IOException {
    SSLSocket secure = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(plain, host, port, true);
    SSLParameters parameters = secure.getSSLParameters();
    parameters.setEndpointIdentificationAlgorithm("HTTPS");
    secure.setSSLParameters(parameters);
    secure.startHandshake();
    return secure;
  }

  private void handshake(URI address) throws IOException {
    byte[] nonce = new byte[16];
    RANDOM.nextBytes(nonce);
    String key = Base64.getEncoder().encodeToString(nonce);
    String host = address.getHost() + (address.getPort() > 0 ? ":" + address.getPort() : "");
    String path = address.getRawPath() == null || address.getRawPath().isEmpty() ? "/" : address.getRawPath();
    out.write(("GET " + path + " HTTP/1.1\r\nHost: " + host + "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
      + "Sec-WebSocket-Key: " + key + "\r\nSec-WebSocket-Version: 13\r\nUser-Agent: QuakeWatch-Android\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
    out.flush();
    if (!line().startsWith("HTTP/1.1 101")) throw new IOException("WebSocket refused");
    boolean accepted = false;
    for (int count = 0; ; count++) {
      String header = line();
      if (header.isEmpty()) break;
      if (count > 100) throw new IOException("WebSocket headers");
      int colon = header.indexOf(':');
      if (colon > 0 && header.substring(0, colon).trim().toLowerCase(Locale.ROOT).equals("sec-websocket-accept")) {
        accepted = header.substring(colon + 1).trim().equals(accept(key));
      }
    }
    if (!accepted) throw new IOException("WebSocket handshake");
  }

  static String accept(String key) {
    try {
      byte[] hash = MessageDigest.getInstance("SHA-1").digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII));
      return Base64.getEncoder().encodeToString(hash);
    } catch (NoSuchAlgorithmException error) { throw new IllegalStateException(error); }
  }

  private String line() throws IOException {
    ByteArrayOutputStream line = new ByteArrayOutputStream();
    for (int b = in.read(); b != '\n'; b = in.read()) {
      if (b < 0) throw new EOFException();
      if (line.size() > 8192) throw new IOException("WebSocket header");
      if (b != '\r') line.write(b);
    }
    return new String(line.toByteArray(), StandardCharsets.ISO_8859_1);
  }

  void timeout(int milliseconds) throws IOException { socket.setSoTimeout(Math.max(1, milliseconds)); }

  /** Waits for the next text message. Returns null after answering a ping, so the caller can check its own deadline. */
  String read() throws IOException {
    ByteArrayOutputStream message = new ByteArrayOutputStream();
    boolean started = false;
    while (true) {
      int first = octet(), second = octet(), opcode = first & 0x0f;
      if ((first & 0x70) != 0 || (second & 0x80) != 0) throw new IOException("WebSocket frame");
      long length = second & 0x7f;
      if (length == 126) length = octet() << 8 | octet();
      else if (length == 127) {
        length = 0;
        for (int i = 0; i < 8; i++) length = length << 8 | octet();
      }
      if (length < 0 || length + message.size() > MAX_MESSAGE) throw new IOException("WebSocket size");
      byte[] data = new byte[(int) length];
      for (int done = 0; done < data.length; ) {
        int count = in.read(data, done, data.length - done);
        if (count < 0) throw new EOFException();
        done += count;
      }
      if (opcode == 8) throw new EOFException("WebSocket closed");
      if (opcode == 9) { write(10, data); if (!started) return null; continue; }
      if (opcode == 10) { if (!started) return null; continue; }
      if (opcode != (started ? 0 : 1)) throw new IOException("WebSocket opcode");
      message.write(data);
      if ((first & 0x80) == 0) { started = true; continue; }
      try {
        return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(message.toByteArray())).toString();
      } catch (CharacterCodingException error) { throw new IOException("WebSocket text", error); }
    }
  }

  void send(String text) throws IOException { write(1, text.getBytes(StandardCharsets.UTF_8)); }

  private synchronized void write(int opcode, byte[] data) throws IOException {
    if (data.length > 125) throw new IOException("WebSocket message");
    byte[] mask = new byte[4], frame = new byte[6 + data.length];
    RANDOM.nextBytes(mask);
    frame[0] = (byte) (0x80 | opcode);
    frame[1] = (byte) (0x80 | data.length);
    System.arraycopy(mask, 0, frame, 2, 4);
    for (int i = 0; i < data.length; i++) frame[6 + i] = (byte) (data[i] ^ mask[i % 4]);
    out.write(frame);
    out.flush();
  }

  private int octet() throws IOException {
    int value = in.read();
    if (value < 0) throw new EOFException();
    return value;
  }

  /** Ends a waiting read from any thread. Closing an encrypted socket sends data, which Android forbids on the main thread. */
  void abort() {
    try { plain.close(); } catch (IOException ignored) { }
  }

  /** Only for the thread that reads. */
  @Override public void close() throws IOException { socket.close(); }
}
