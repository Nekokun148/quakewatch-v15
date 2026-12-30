import test from 'node:test';
import assert from 'node:assert/strict';
import { createStrongMotionController, FRAME_DELAY, MONITOR_INTERVAL } from '../js/strong-motion.js';
import { createStrongMotionProxy, sourceTime, frameSource } from '../scripts/strong-motion-proxy.mjs';

const now = Date.parse('2026-10-07T21:20:00+09:00');
const snapshot = { timestamp: '20261007212000', observedAt: '2026-10-07T21:20:00+09:00', image: 'frame?metric=intensity&time=20261007212000' };
const flush = () => new Promise(resolve => setImmediate(resolve));
function harness(fetcher) {
  const intervals = [], frames = [], states = [], calls = [], timers = new Map();
  let timerId = 0;
  const environment = {
    location: { href: 'http://localhost/quakewatch-v15/' }, document: { hidden: false }, Date: { now: () => now },
    Image: class { naturalWidth = 352; naturalHeight = 400; set src(value) { if (value) queueMicrotask(() => this.onload?.()); } },
    setInterval(fn, ms) { intervals.push({ fn, ms }); return intervals.length; }, clearInterval() {},
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; }, clearTimeout(id) { timers.delete(id); }
  };
  const controller = createStrongMotionController({ apiBase: 'api/strong-motion/', environment,
    fetcher: async (...args) => { calls.push(args); return fetcher ? fetcher(...args) : { ok: true, json: async () => snapshot }; },
    onFrame: data => frames.push(data), onStatus: (phase, text) => states.push({ phase, text })
  });
  return { controller, intervals, frames, states, calls, environment, timers };
}

test('explicit maintenance pauses for a minute and automatically recovers with a fresh image', async () => {
  let clock = now, maintenance = true;
  const h = harness(async () => maintenance
    ? new Response(JSON.stringify({ maintenance: true }), {
      status: 503, headers: { 'Content-Type': 'application/json' }
    })
    : { ok: true, json: async () => ({ ...snapshot, observedAt: new Date(clock).toISOString() }) });
  h.environment.Date.now = () => clock;
  h.controller.start('intensity');
  await flush();
  assert.equal(h.states.at(-1).phase, 'maintenance');
  assert.match(h.states.at(-1).text, /メンテナンス中/);
  await h.controller.tick();
  assert.equal(h.calls.length, 1);
  clock += 60000;
  maintenance = false;
  await h.controller.tick();
  assert.equal(h.states.at(-1).phase, 'live');
  assert.equal(h.frames.length, 1);
  h.controller.stop();
});

test('current official maintenance notice explains a 502 but expires the next day', async () => {
  let clock = Date.parse('2026-11-19T18:00:00+09:00');
  const h = harness(async () => ({ ok: false, status: 502 }));
  h.environment.Date.now = () => clock;
  h.controller.start('intensity');
  await flush();
  assert.equal(h.states.at(-1).phase, 'maintenance');
  assert.match(h.states.at(-1).text, /防災科研11\/19発表/);
  clock = Date.parse('2026-11-20T00:00:01+09:00');
  await h.controller.tick();
  assert.equal(h.states.at(-1).phase, 'error');
  assert.match(h.states.at(-1).text, /HTTP 502/);
  h.controller.stop();
});

test('an unconfirmed 503 outside the announcement date remains a communication error', async () => {
  const h = harness(async () => new Response(JSON.stringify({ error: 'unavailable' }), {
    status: 503, headers: { 'Content-Type': 'application/json' }
  }));
  h.controller.start('intensity');
  await flush();
  assert.equal(h.states.at(-1).phase, 'error');
  assert.match(h.states.at(-1).text, /HTTP 503/);
  h.controller.stop();
});

test('stale images during announced maintenance are not labelled as updating live', async () => {
  const h = harness();
  h.environment.Date.now = () => Date.parse('2026-11-19T18:00:00+09:00');
  h.controller.start('intensity');
  await flush();
  assert.equal(h.states.at(-1).phase, 'maintenance');
  h.controller.stop();
});

test('decoded image reaches the map callback and failed rendering retries the same timestamp', async () => {
  const h = harness();
  let clock = now;
  h.environment.Date.now = () => clock;
  h.controller.start('intensity'); await flush();
  assert.equal(h.frames[0].image.naturalWidth, 352);
  assert.equal(h.frames[0].image.crossOrigin, 'anonymous');
  h.controller.stop();
  let attempts = 0;
  const controller = createStrongMotionController({ apiBase: 'api/strong-motion/', environment: h.environment,
    fetcher: async () => ({ ok: true, json: async () => snapshot }),
    onFrame: () => { if (++attempts === 1) throw new Error('Rendering failed'); }
  });
  controller.start('intensity'); await flush();
  await controller.tick();
  assert.equal(attempts, 1);
  clock += 2000;
  await controller.tick();
  assert.equal(attempts, 2);
  controller.stop();
});

test('strong monitor ticks every 1000ms, uses source time, and keeps paths project-relative', async () => {
  const h = harness(); h.controller.start('intensity'); await flush();
  assert.equal(MONITOR_INTERVAL, 1000);
  assert.equal(h.intervals[0].ms, 1000);
  assert.equal(h.calls[0][1].cache, 'no-store');
  assert.equal(h.frames[0].observedAt, '2026-10-07T21:19:59+09:00');
  assert.match(h.frames[0].url, /\/quakewatch-v15\/api\/strong-motion\/frame\?/);
  assert.equal(h.states.at(-1).phase, 'live');
  await h.controller.tick();
  assert.equal(h.frames.length, 1);
});

test('the previous second is requested because the newest image is not published yet', async () => {
  for (const [time, observedAt, expected, label] of [
    ['20261007212000', '2026-10-07T21:20:00+09:00', '20261007211959', '2026-10-07T21:19:59+09:00'],
    ['20270101000000', '2027-01-01T00:00:00+09:00', '20261231235959', '2026-12-31T23:59:59+09:00']
  ]) {
    // Like the source, only frames older than the announced time exist.
    const h = harness(async () => ({ ok: true, json: async () => ({ timestamp: time, observedAt, image: `frame?metric=intensity&time=${time}` }) }));
    h.environment.Date.now = () => Date.parse(observedAt);
    h.environment.Image = class { naturalWidth = 352; naturalHeight = 400;
      set src(value) { if (value) queueMicrotask(() => value.includes(time) ? this.onerror?.() : this.onload?.()); } };
    h.controller.start('intensity'); await flush();
    assert.equal(h.states.at(-1).phase, 'live'); assert.equal(h.frames.length, 1);
    assert.equal(new URL(h.frames[0].url).searchParams.get('time'), expected);
    assert.equal(h.frames[0].timestamp, expected); assert.equal(h.frames[0].observedAt, label);
    assert.equal(Date.parse(observedAt) - Date.parse(label), FRAME_DELAY);
    h.controller.stop();
  }
});

test('switching acceleration requests that metric and stopping the controller ends updates', async () => {
  const h = harness(); h.controller.start('acceleration'); await flush();
  assert.match(h.calls[0][0], /metric=acceleration/);
  assert.equal(h.frames[0].metric, 'acceleration');
  h.controller.stop(); await h.controller.tick();
  assert.equal(h.calls.length, 1);
});

test('new observations update the frame callback without navigation or rebuilding the controller', async () => {
  let current = snapshot;
  const h = harness(async () => ({ ok: true, json: async () => current }));
  for (const method of ['reload', 'assign', 'replace']) {
    h.environment.location[method] = () => assert.fail('Live polling must not navigate the page');
  }
  h.controller.start('intensity'); await flush();
  current = { timestamp: '20261007212001', observedAt: '2026-10-07T21:20:01+09:00', image: 'frame?metric=intensity&time=20261007212001' };
  await h.controller.tick();
  assert.equal(h.frames.length, 2);
  assert.equal(h.frames[1].timestamp, snapshot.timestamp);
  assert.equal(h.frames[1].observedAt, snapshot.observedAt);
  assert.equal(h.intervals.length, 1);
  assert.equal(h.environment.location.href, 'http://localhost/quakewatch-v15/');
  await h.controller.tick();
  assert.equal(h.frames.length, 2);
});

test('background documents and overlapping polls do not flood the source', async () => {
  let release;
  const h = harness(() => new Promise(resolve => { release = resolve; }));
  h.controller.start('intensity');
  await h.controller.tick(); assert.equal(h.calls.length, 1);
  release({ ok: true, json: async () => snapshot }); await flush();
  h.environment.document.hidden = true; await h.controller.tick();
  assert.equal(h.calls.length, 1);
});

test('returning to a visible tab resumes the monitor immediately without duplicating its timer', async () => {
  const h = harness();
  const handlers = {};
  h.environment.document.addEventListener = (type, fn) => { handlers[type] = fn; };
  const controller = createStrongMotionController({ apiBase: 'api/strong-motion/', environment: h.environment,
    fetcher: async (...args) => { h.calls.push(args); return { ok: true, json: async () => snapshot }; } });
  h.environment.document.hidden = true;
  controller.start('intensity'); await flush();
  assert.equal(h.calls.length, 0);
  h.environment.document.hidden = false;
  handlers.visibilitychange(); await flush();
  assert.equal(h.calls.length, 1);
  assert.equal(h.intervals.length, 1);
  controller.stop(); handlers.visibilitychange(); await flush();
  assert.equal(h.calls.length, 1);
});

test('an image from before the page was hidden is not still called live when the page returns', async () => {
  const h = harness(), handlers = {}, statuses = [];
  let clock = Date.parse(snapshot.observedAt), release;
  h.environment.Date = { now: () => clock };
  h.environment.document.addEventListener = (type, fn) => { handlers[type] = fn; };
  const answer = { ok: true, json: async () => snapshot }, queue = [() => answer, () => answer, () => new Promise(resolve => { release = resolve; })];
  const controller = createStrongMotionController({ apiBase: 'api/strong-motion/', environment: h.environment,
    fetcher: async () => queue.shift()(), onStatus: (phase, text) => statuses.push([phase, text]) });
  controller.start('intensity'); await flush(); await flush();
  assert.equal(statuses.at(-1)[0], 'live');
  h.environment.document.hidden = true; handlers.visibilitychange(); clock += 3000;
  h.environment.document.hidden = false; handlers.visibilitychange(); await flush();
  assert.equal(statuses.at(-1)[0], 'live', 'a quick look at another tab changes nothing');
  h.environment.document.hidden = true; handlers.visibilitychange(); clock += 540000;
  h.environment.document.hidden = false; handlers.visibilitychange();
  assert.deepEqual(statuses.at(-1), ['loading', '最新の観測画像を取得中']);
  await flush(); release(answer); await flush();
  assert.equal(statuses.at(-1)[0], 'delayed');
  controller.stop();
});

test('visible-tab resume and manual ticks never bypass relay rate limits', async () => {
  const h = harness(), handlers = {};
  h.environment.document.addEventListener = (type, fn) => { handlers[type] = fn; };
  let requests = 0;
  const controller = createStrongMotionController({ apiBase: 'api/strong-motion/', environment: h.environment,
    fetcher: async () => { requests++; return { ok: false, status: 429, headers: new Headers({ 'Retry-After': '90' }) }; } });
  controller.start('intensity'); await flush();
  handlers.visibilitychange(); await controller.tick(); await flush();
  assert.equal(requests, 1);
  controller.stop();
});

test('missing static-host API pauses immediate retries and makes its limitation explicit', async () => {
  const h = harness(async () => ({ ok: false, status: 404 }));
  h.controller.start('intensity'); await flush(); await h.controller.tick();
  assert.equal(h.states.at(-1).phase, 'unavailable'); assert.equal(h.calls.length, 1);
});

test('missing monitor relay automatically recovers after 30 seconds without a reload or user action', async () => {
  let clock = now, available = false;
  const h = harness(async () => available ? { ok: true, json: async () => snapshot } : { ok: false, status: 404 });
  h.environment.Date.now = () => clock;
  h.controller.start('intensity'); await flush();
  for (let i = 0; i < 29; i++) { clock += 1000; await h.controller.tick(); }
  assert.equal(h.calls.length, 1); assert.equal(h.frames.length, 0);
  available = true; clock += 1000; await h.controller.tick();
  assert.equal(h.calls.length, 2); assert.equal(h.frames.length, 1);
  assert.equal(h.intervals.length, 1); h.controller.stop();
});

test('monitor rate-limit cooldown is respected before automatic retry', async () => {
  let clock = now;
  const h = harness(async () => ({ ok: false, status: 429, headers: new Headers({ 'Retry-After': '90' }) }));
  h.environment.Date.now = () => clock;
  h.controller.start('intensity'); await flush();
  clock += 89999; await h.controller.tick(); assert.equal(h.calls.length, 1);
  clock++; await h.controller.tick(); assert.equal(h.calls.length, 2); h.controller.stop();
});

test('an old 404 cannot stop or delay a replacement monitor metric', async () => {
  let release;
  const h = harness(url => url.includes('intensity') ? new Promise(resolve => { release = resolve; }) : { ok: true, json: async () => snapshot });
  h.controller.start('intensity'); h.controller.start('acceleration'); await flush();
  release({ ok: false, status: 404 }); await flush();
  assert.equal(h.states.at(-1).phase, 'live'); assert.equal(h.frames.at(-1).metric, 'acceleration');
  await h.controller.tick(); assert.equal(h.calls.length, 3); h.controller.stop();
});

test('production app starts integrated monitoring without audio or location actions and reconnect preserves DMDATA', async () => {
  const { readFile } = await import('node:fs/promises');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const startup = app.indexOf("selectMonitorMetric(savedSettings?.metric || 'intensity');");
  assert.ok(startup > 0 && startup < app.indexOf('if (autoLocation)'));
  const { default: vm } = await import('node:vm');
  let reconnect, ticks = 0, starts = 0, stops = 0;
  const context = vm.createContext({
    $: () => ({ addEventListener(_type, callback) { reconnect = callback; } }),
    dmdataActive: false, sharedActive: false, wolfxActive: false,
    wolfxFeed: { stop() { stops++; } }, yditsFeed: { stop() { stops++; } },
    resumeWolfx() { starts++; }, strongMotion: { tick() { ticks++; } }
  });
  const start = app.indexOf("$('reconnect').addEventListener");
  vm.runInContext(app.slice(start, app.indexOf('\n});', start)+4), context);
  reconnect(); assert.equal(ticks, 1); assert.equal(starts, 1); assert.equal(stops, 2);
  context.dmdataActive = true;
  reconnect(); assert.equal(ticks, 2); assert.equal(starts, 1); assert.equal(stops, 2);
  context.dmdataActive = false; context.sharedActive = true;
  reconnect(); assert.equal(ticks, 3); assert.equal(starts, 1); assert.equal(stops, 2);
});
test('stale frames show delayed status instead of being labelled live', async () => {
  const h = harness(async () => ({ ok: true, json: async () => ({ ...snapshot, observedAt: '2026-10-07T21:19:00+09:00' }) }));
  h.controller.start('intensity'); await flush();
  assert.equal(h.states.at(-1).phase, 'delayed');
});

test('invalid image origin is rejected and fetch failures never publish a new frame', async () => {
  const h = harness(async () => ({ ok: true, json: async () => ({ ...snapshot, image: 'https://invalid.example/frame' }) }));
  h.controller.start('intensity'); await flush();
  assert.equal(h.frames.length, 0); assert.equal(h.states.at(-1).phase, 'error');
  assert.match(h.states.at(-1).text, /応答形式/);
});

test('monitor failures distinguish metadata HTTP, image loading and rendering without raw errors', async () => {
  const http = harness(async () => ({ ok: false, status: 502 }));
  http.controller.start('intensity'); await flush();
  assert.match(http.states.at(-1).text, /時刻情報.*HTTP 502/);
  const image = harness();
  image.environment.Image = class { set src(value) { if (value) queueMicrotask(() => this.onerror?.()); } };
  image.controller.start('intensity'); await flush();
  assert.match(image.states.at(-1).text, /観測画像を読み込めません/);
  const states = [];
  const rendering = createStrongMotionController({ apiBase: 'api/strong-motion/', environment: harness().environment,
    fetcher: async () => ({ ok: true, json: async () => snapshot }),
    onFrame() { throw new Error('private rendering details'); }, onStatus: (phase, text) => states.push({ phase, text }) });
  rendering.start('intensity'); await flush();
  assert.match(states.at(-1).text, /観測点を描画できません/);
  assert.doesNotMatch(states.at(-1).text, /private rendering/);
  http.controller.stop(); image.controller.stop(); rendering.stop();
});

test('monitor metadata timeout is visible rather than a generic image failure', async () => {
  const h = harness((_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  }));
  h.controller.start('intensity');
  [...h.timers.values()][0](); await flush();
  assert.match(h.states.at(-1).text, /10秒以内/);
  assert.equal(h.frames.length, 0);
  h.controller.stop();
});

test('repeated failures back off without repeating the same notice and recover automatically', async () => {
  let clock = now, broken = true;
  const h = harness(async () => broken ? { ok: false, status: 502 } : {
    ok: true, json: async () => ({ ...snapshot, observedAt: new Date(clock).toISOString() }) });
  h.environment.Date.now = () => clock;
  h.controller.start('intensity'); await flush();
  for (const delay of [2000, 4000, 8000, 16000, 30000]) {
    const count = h.calls.length;
    clock += delay - 1; await h.controller.tick(); assert.equal(h.calls.length, count);
    clock++; await h.controller.tick(); assert.equal(h.calls.length, count + 1);
  }
  assert.equal(h.states.filter(s => s.phase === 'error').length, 1);
  assert.match(h.states.at(-1).text, /HTTP 502/);
  broken = false; clock += 30000; await h.controller.tick();
  assert.equal(h.states.at(-1).phase, 'live'); assert.equal(h.frames.length, 1);
  broken = true; clock += 1000; await h.controller.tick();
  const count = h.calls.length;
  clock += 1999; await h.controller.tick(); assert.equal(h.calls.length, count);
  clock++; await h.controller.tick(); assert.equal(h.calls.length, count + 1);
  h.controller.stop();
});

test('a fetcher ignoring abort cannot keep the monitor permanently busy after its deadline', async () => {
  let requests = 0, clock = now;
  const h = harness(() => ++requests === 1 ? new Promise(() => {}) : { ok: true, json: async () => snapshot });
  h.environment.Date.now = () => clock;
  h.controller.start('intensity');
  [...h.timers.values()][0](); await flush();
  assert.match(h.states.at(-1).text, /10秒以内/);
  assert.equal(h.timers.size, 0);
  await h.controller.tick(); assert.equal(requests, 1);
  clock += 2000; await h.controller.tick();
  assert.equal(requests, 2); assert.equal(h.frames.length, 1);
  h.controller.stop();
});

test('image timeout cancels the unfinished download and the next successful frame is rendered', async () => {
  let clock = now;
  const h = harness(), images = [], scheduled = [];
  h.environment.Date.now = () => clock;
  h.environment.Image = class {
    naturalWidth = 352; naturalHeight = 400;
    constructor() { images.push(this); }
    set src(value) { this.source = value; }
  };
  const schedule = h.environment.setTimeout;
  h.environment.setTimeout = (fn, delay) => { scheduled.push({ fn, delay }); return schedule(fn, delay); };
  h.controller.start('intensity'); await flush();
  assert.ok(images[0].source.includes('/frame?'));
  scheduled.find(item => item.delay === 6000).fn(); await flush();
  assert.equal(images[0].source, '');
  assert.equal(images[0].onload, null); assert.equal(images[0].onerror, null);
  assert.equal(h.states.at(-1).phase, 'error'); assert.equal(h.timers.size, 0);
  clock += 2000;
  const retry = h.controller.tick(); await flush();
  images[1].onload(); await retry;
  assert.equal(h.states.at(-1).phase, 'live'); assert.equal(h.frames.length, 1);
  h.controller.stop();
});

test('stopping ignores a late image or HTTP response', async () => {
  let release;
  const h = harness(() => new Promise(resolve => { release = resolve; }));
  h.controller.start('intensity'); h.controller.stop();
  release({ ok: true, json: async () => snapshot }); await flush();
  assert.equal(h.frames.length, 0);
});

test('known metric URLs use the official unmodified GIF and reject arbitrary source paths', () => {
  assert.deepEqual(sourceTime('2026/10/07 21:20:00'), { timestamp: snapshot.timestamp, observedAt: snapshot.observedAt });
  assert.match(frameSource('intensity', snapshot.timestamp), /jma_s\/20261007\/20261007212000.jma_s.gif$/);
  assert.match(frameSource('acceleration', snapshot.timestamp), /acmap_s\/20261007\/20261007212000.acmap_s.gif$/);
  assert.throws(() => frameSource('constructor', snapshot.timestamp));
  assert.throws(() => frameSource('intensity', '../secret'));
  assert.throws(() => sourceTime('invalid'));
});

function proxyHarness(fetcher) {
  const proxy = createStrongMotionProxy({ fetcher, now: () => now });
  return async (path, method = 'GET') => {
    const response = { status: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, writeHead(status, headers = {}) { this.status = status; Object.assign(this.headers, headers); return this; }, end(body) { this.body = body; } };
    const handled = await proxy({ method }, response, new URL('http://localhost/quakewatch-v15/api/strong-motion/' + path), '/quakewatch-v15/');
    return { ...response, handled };
  };
}

test('proxy returns only public frame metadata and throttles simultaneous timestamp requests', async () => {
  let calls = 0;
  const get = proxyHarness(async () => { calls++; return { ok: true, json: async () => ({ latest_time: '2026/10/07 21:20:00', result: { status: 'success' }, security: { ignored: true } }) }; });
  const result = await get('latest?metric=intensity');
  assert.equal(result.status, 200); assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal(JSON.parse(result.body).timestamp, snapshot.timestamp);
  assert.ok(!result.body.includes('security'));
  await get('latest?metric=acceleration'); assert.equal(calls, 1);
});

test('proxy rejects unknown assets, non-GET methods, and upstream HTML/errors', async () => {
  const get = proxyHarness(async () => ({ ok: false }));
  assert.equal((await get('asset?kind=constructor')).status, 400);
  assert.equal((await get('latest?metric=constructor')).status, 400);
  assert.equal((await get('latest?metric=intensity', 'POST')).status, 405);
  assert.equal((await get('latest?metric=intensity')).status, 502);
});

test('proxy forwards image bytes without modifying them or querying user-provided hosts', async () => {
  const bytes = new Uint8Array([71, 73, 70, 56, 57, 97, 96, 1, 144, 1]);
  const calls = [];
  const get = proxyHarness(async url => { calls.push(url); return { ok: true, headers: new Headers({ 'content-type': 'image/gif' }), arrayBuffer: async () => bytes.buffer }; });
  const response = await get('frame?metric=intensity&time=20261007212000');
  assert.deepEqual(response.body, bytes); assert.equal(response.headers['Content-Type'], 'image/gif');
  assert.equal(new URL(calls[0]).hostname, 'www.kmoni.bosai.go.jp');
});
