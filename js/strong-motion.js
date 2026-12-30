export const MONITOR_INTERVAL = 1000;
// The source announces a time up to about one second before that image exists,
// so request the previous second instead of failing on the newest one.
export const FRAME_DELAY = 1000;
const METRICS = ['intensity', 'acceleration'];
// NIED's 2026-11-19 announcement has no stated end time.
// Use this notice only on its publication date, rather than treating old news as current.
const MAINTENANCE_NOTICE_START = Date.parse('2026-11-19T00:00:00+09:00');
const MAINTENANCE_NOTICE_END = Date.parse('2026-11-20T00:00:00+09:00');

function publishedFrame(data, image) {
  if (image.searchParams.get('time') !== data.timestamp) return { ...data, url: image.href };
  const [year, month, day, hour, minute, second] = data.timestamp.match(/^\d{4}|\d{2}/g).map(Number);
  const jst = value => new Date(value).toISOString().slice(0, 19);
  const timestamp = jst(Date.UTC(year, month - 1, day, hour, minute, second) - FRAME_DELAY).replace(/\D/g, '');
  image.searchParams.set('time', timestamp);
  return { url: image.href, timestamp, observedAt: jst(Date.parse(data.observedAt) + 32400000 - FRAME_DELAY) + '+09:00' };
}

export function createStrongMotionController({
  apiBase, environment = window, fetcher = fetch,
  onFrame = () => {}, onStatus: notify = () => {}
}) {
  const base = new URL(apiBase, environment.location.href);
  if (!/^https?:$/.test(base.protocol) || base.username || base.password) throw new Error('Invalid monitor API');
  let metric = 'intensity';
  let timer;
  let request;
  let generation = 0;
  let enabled = false;
  let busy = false;
  let lastStamp = '', shownAt = 0;
  let retryAt = 0;
  let failures = 0, lastStatus = '', suspended = null;
  const onStatus = (phase, text) => {
    const key = `${phase}/${text}`;
    if (key === lastStatus) return;
    lastStatus = key;
    notify(phase, text);
  };
  const now = () => environment.Date?.now() ?? Date.now();
  const hasCurrentMaintenanceNotice = () => now() >= MAINTENANCE_NOTICE_START && now() < MAINTENANCE_NOTICE_END;
  function reportMaintenance(announced = false) {
    retryAt = now() + 60000;
    onStatus('maintenance', announced
      ? 'メンテナンス中（防災科研11/19発表）・60秒後に自動再接続'
      : 'メンテナンス中・60秒後に自動再接続');
  }

  function loadImage(url, signal) {
    return new Promise((resolve, reject) => {
      const img = new environment.Image();
      let finished = false;
      const cancel = () => finish(new Error('Aborted'));
      const timeout = environment.setTimeout(() => finish(new Error('Image timeout')), 6000);
      function finish(error) {
        if (finished) return;
        finished = true;
        environment.clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
        img.onload = img.onerror = null;
        if (error) { img.src = ''; reject(error); }
        else resolve(img);
      }
      img.onload = () => finish(img.naturalWidth > 1 && img.naturalHeight > 1 ? null : new Error('No observation image'));
      img.onerror = () => finish(new Error('Image unavailable'));
      signal.addEventListener('abort', cancel, { once: true });
      img.crossOrigin = 'anonymous';
      if (signal.aborted) cancel();
      else img.src = url;
    });
  }

  async function tick() {
    if (!enabled || busy || environment.document?.hidden || now() < retryAt) return;
    busy = true;
    const episode = generation;
    request = new AbortController();
    const currentRequest = request;
    let stage = 'metadata', httpStatus = 0;
    const deadline = environment.setTimeout(() => currentRequest.abort(), 10000);
    let cancelPending;
    const aborted = new Promise((_, reject) => {
      cancelPending = () => reject(new Error('Monitor request aborted'));
      currentRequest.signal.addEventListener('abort', cancelPending, { once: true });
    });
    try {
      const url = new URL('latest', base);
      url.searchParams.set('metric', metric);
      const response = await Promise.race([fetcher(url.href, { cache: 'no-store', signal: currentRequest.signal }), aborted]);
      if (episode !== generation || currentRequest.signal.aborted) return;
      if (response.status === 404) {
        retryAt = now() + 30000;
        onStatus('unavailable', '強震モニタ中継APIがありません・30秒後に自動再接続');
        return;
      }
      if (response.status === 429) {
        const seconds = Number(response.headers?.get('Retry-After'));
        retryAt = now() + Math.max(60000, Number.isFinite(seconds) ? Math.min(seconds * 1000, 3600000) : 0);
        onStatus('error', '強震モニタ中継の回数制限・自動再接続待ち');
        return;
      }
      httpStatus = response.status;
      if (response.status === 503 && response.headers?.get('Content-Type')?.includes('application/json')) {
        const error = await Promise.race([response.json(), aborted]);
        if (episode !== generation || currentRequest.signal.aborted) return;
        if (error?.maintenance === true) { reportMaintenance(); return; }
      }
      if (!response.ok) throw new Error('Source unavailable');
      stage = 'format';
      const data = await Promise.race([response.json(), aborted]);
      if (episode !== generation || currentRequest.signal.aborted) return;
      if (data?.maintenance === true) { reportMaintenance(); return; }
      if (!/^20\d{12}$/.test(data.timestamp || '') || !Number.isFinite(Date.parse(data.observedAt))) throw new Error('Invalid observation');
      const image = new URL(data.image, base);
      if (image.origin !== base.origin || !image.pathname.startsWith(base.pathname)) throw new Error('Invalid frame origin');
      const frame = publishedFrame(data, image);
      const stamp = metric + '/' + frame.timestamp;
      if (stamp !== lastStamp) {
        stage = 'image';
        const decodedImage = await loadImage(frame.url, currentRequest.signal);
        if (episode !== generation || currentRequest.signal.aborted) return;
        stage = 'render';
        await Promise.race([onFrame({ metric, url: frame.url, image: decodedImage, timestamp: frame.timestamp,
          observedAt: frame.observedAt, signal: currentRequest.signal }), aborted]);
        if (episode !== generation || currentRequest.signal.aborted) return;
        lastStamp = stamp;
        shownAt = Date.parse(frame.observedAt);
      }
      if (episode === generation) {
        failures = 0;
        retryAt = 0;
        const age = Math.abs((environment.Date?.now() ?? Date.now()) - Date.parse(frame.observedAt));
        if (age > 5000 && hasCurrentMaintenanceNotice()) {
          reportMaintenance(true);
          return;
        }
        onStatus(age > 5000 ? 'delayed' : 'live', age > 5000 ? '画像の配信が遅れています' : '1秒間隔で更新中');
      }
    } catch {
      if (episode === generation) {
        if (stage === 'metadata' && [502, 503].includes(httpStatus) && hasCurrentMaintenanceNotice()) {
          reportMaintenance(true);
          return;
        }
        retryAt = now() + Math.min(30000, 2000 * 2 ** Math.min(failures++, 4));
        const reason = currentRequest.signal.aborted ? '強震モニタの受信が10秒以内に完了しませんでした'
          : stage === 'metadata' ? '強震モニタ中継の時刻情報を取得できません'
          : stage === 'format' ? '強震モニタ中継の応答形式を確認できません'
          : stage === 'image' ? '観測画像を読み込めません（配信元・通信・接続許可等は未特定）'
          : '観測点を描画できません（地図・地点対応表等を確認）';
        const status = stage === 'metadata' && Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599
          ? `（HTTP ${httpStatus}）` : '';
        onStatus('error', reason + status + '・自動再接続待ち（最大30秒間隔）');
      }
    } finally {
      environment.clearTimeout(deadline);
      currentRequest.signal.removeEventListener('abort', cancelPending);
      if (episode === generation) { busy = false; request = null; }
    }
  }

  function stop() {
    enabled = false;
    generation++;
    environment.clearInterval(timer);
    request?.abort();
    request = null;
    busy = false;
  }

  function start(value) {
    if (!METRICS.includes(value)) throw new Error('Invalid metric');
    stop();
    metric = value;
    if (suspended) { suspended(value); return; }
    lastStamp = '';
    retryAt = 0;
    failures = 0;
    lastStatus = '';
    enabled = true;
    onStatus('loading', '公式観測画像を取得中');
    timer = environment.setInterval(tick, MONITOR_INTERVAL);
    tick();
  }

  // A replay stops the live images; choosing another metric meanwhile must not restart them.
  function suspend(onMetric) { stop(); suspended = onMetric; }
  function resume() { suspended = null; }
  function past(value, time, signal) {
    const observedAt = new Date(time + 32400000).toISOString().slice(0, 19), url = new URL('frame', base);
    url.searchParams.set('metric', value);
    url.searchParams.set('time', observedAt.replace(/\D/g, ''));
    return loadImage(url.href, signal).then(image => ({ metric: value, image, observedAt: observedAt + '+09:00' }));
  }

  environment.document?.addEventListener?.('visibilitychange', () => {
    if (environment.document.hidden) return;
    // Images pause while the page is hidden, so the one on screen may be minutes old.
    if (enabled && shownAt && now() - shownAt > 5000) onStatus('loading', '最新の観測画像を取得中');
    void tick();
  });
  return { start, stop, tick, suspend, resume, past, asset: kind => new URL(`asset?kind=${encodeURIComponent(kind)}`, base).href };
}
