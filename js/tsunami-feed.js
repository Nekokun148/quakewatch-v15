import { tsunamiSnapshot, tsunamiView, hazardTime } from './hazards.js';
export const TSUNAMI_API = 'https://api.wolfx.jp/jma_tsunami.json';
export const TSUNAMI_SOCKET = 'wss://ws-api.wolfx.jp/jma_tsunami';
const PUSH_WAIT = 75000; // Wolfx sends the current report every minute, and trusts each one for about two.
export function createTsunamiFeed({ environment = window, fetcher = fetch, background = false, onData = () => {}, onStatus = () => {} } = {}) {
  let enabled = false, socket = null, retry, watch, polling, checking, request, busy = false;
  let generation = 0, failures = 0, lastRequest = -Infinity, pushed = -Infinity, last = null, lastPublished = '', statusKey = '', retryAfter = 0;
  const now = () => environment.Date?.now() ?? Date.now();
  const paused = () => !background && Boolean(environment.document?.hidden);
  function status(phase, text) {
    if (statusKey === phase + text) return;
    statusKey = phase + text; onStatus(phase, text);
  }
  function emit() {
    const view = tsunamiView(last, now()), key = JSON.stringify(view);
    if (key !== lastPublished) { lastPublished = key; onData(view); }
  }
  function accept(data) {
    const incoming = tsunamiSnapshot(data);
    const before = hazardTime(last?.report?.time), after = hazardTime(incoming.report?.time);
    if (before && after && after < before) return;
    if (before === after && last?.report?.id === incoming.report?.id
        && last?.report?.status === incoming.report?.status && last?.status === incoming.status
        && last?.trusted && incoming.trusted && incoming.validUntil < last.validUntil) return;
    last = incoming; emit(); status('ready', 'Wolfx経由の津波情報を受信（原情報：気象庁）');
  }
  async function poll() {
    if (!enabled || busy || paused() || now() < retryAfter || now() - lastRequest < 30000) return;
    busy = true; lastRequest = now(); const run = generation;
    const controller = new AbortController(); request = controller;
    let abort;
    const stopped = new Promise((_, reject) => {
      abort = () => reject(new Error('Tsunami timeout'));
      controller.signal.addEventListener('abort', abort, { once: true });
    });
    const deadline = environment.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await Promise.race([fetcher(TSUNAMI_API, { cache: 'no-store', signal: controller.signal }), stopped]);
      if (!response.ok) {
        if (response.status === 429 || response.status === 503) {
          const value = response.headers?.get('Retry-After');
          const until = value && /^\d+$/.test(value) ? now() + Number(value) * 1000 : Date.parse(value);
          if (Number.isFinite(until)) retryAfter = Math.max(retryAfter, until);
        }
        throw new Error('Tsunami download');
      }
      const data = await Promise.race([response.json(), stopped]);
      if (enabled && run === generation) accept(data);
    } catch {
      if (enabled && run === generation) status('error', '津波情報の確認に失敗・再試行中（解除を意味しません）');
    } finally {
      environment.clearTimeout(deadline); controller.signal.removeEventListener('abort', abort);
      if (run === generation) { busy = false; request = null; }
    }
  }
  function closeSocket() {
    environment.clearTimeout(retry); environment.clearTimeout(watch);
    const old = socket; socket = null; pushed = -Infinity; try { old?.close(); } catch {}
  }
  function connect() {
    if (!enabled || socket || paused()) return;
    let ws;
    const current = () => enabled && socket === ws;
    function fail() {
      if (!current()) return;
      closeSocket();
      status('retry', '津波情報の再接続待ち・HTTPでも確認中');
      retry = environment.setTimeout(connect, Math.min(60000, 5000 * 2 ** Math.min(failures++, 4)));
      void poll();
    }
    const deadline = ms => { environment.clearTimeout(watch); watch = environment.setTimeout(fail, ms); };
    try { ws = new environment.WebSocket(TSUNAMI_SOCKET); socket = ws; } catch { socket = ws; fail(); return; }
    deadline(10000);
    ws.onopen = () => { if (current()) { try { ws.send('query_jmatsunami'); } catch { fail(); } } };
    ws.onmessage = event => {
      if (!current() || typeof event.data !== 'string' || event.data.length > 256000) return;
      let data;
      try {
        data = JSON.parse(event.data);
        if (data?.type === 'heartbeat') {
          const stamp = typeof data.timestamp === 'string' && /^\d+$/.test(data.timestamp) ? Number(data.timestamp) : data.timestamp;
          if (!Number.isSafeInteger(stamp) || Math.abs(now() - stamp) > 90000) return;
          failures = 0; deadline(90000);
          return;
        }
        if (data?.type !== 'jma_tsunami') return;
        accept(data); pushed = now(); failures = 0; deadline(90000);
      } catch { status('error', '津波情報の形式を確認できません・公式発表も確認してください'); }
    };
    ws.onerror = fail; ws.onclose = fail;
  }
  function visibility() {
    emit();
    if (paused()) closeSocket();
    else { connect(); void poll(); }
  }
  return {
    poll,
    start() {
      if (enabled) return;
      enabled = true; generation++; failures = 0;
      emit(); void poll(); connect();
      // Pushed reports are enough while they keep arriving; otherwise ask over HTTP.
      polling = environment.setInterval(() => { if (now() - pushed > PUSH_WAIT) void poll(); }, 30000);
      checking = environment.setInterval(emit, 1000);
      environment.document?.addEventListener('visibilitychange', visibility);
    },
    stop() {
      enabled = false; generation++;
      closeSocket(); environment.clearInterval(polling); environment.clearInterval(checking);
      request?.abort(); request = null; busy = false;
      environment.document?.removeEventListener('visibilitychange', visibility);
    }
  };
}
