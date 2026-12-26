import test from 'node:test';
import assert from 'node:assert/strict';
import { createVoicevoxEnvironment, createVoicevoxPreference, voicevoxVoices, voicevoxBase, voicevoxPort } from '../js/voicevox.js';
import { createSpeechController } from '../js/speech.js';

const speakers = [{ name: 'Test speaker', styles: [{ id: 2, name: 'Normal', type: 'talk' }, { id: 3, name: 'Singing', type: 'sing' }] }];
const VOICEVOX_BASE = 'http://127.0.0.1:50021';
const flush = () => new Promise(resolve => setImmediate(resolve));

function harness(fetcher, saved = {}) {
  const requests = [], audio = [], nativePlayed = [], revoked = [], statuses = [], connections = [], fallbacks = [];
  const timers = new Map();
  const storage = new Map(Object.entries(saved));
  let id = 0;
  const browserVoice = { voiceURI: 'browser-ja', name: 'Browser Japanese', lang: 'ja-JP', localService: true };
  const native = { getVoices: () => [browserVoice], addEventListener() {}, cancel() {}, resume() {}, speak: value => nativePlayed.push(value) };
  class Audio {
    constructor(url) { this.src = url; this.pauses = 0; audio.push(this); }
    async play() { this.played = true; }
    pause() { this.pauses++; }
    removeAttribute() { this.src = ''; }
  }
  const environment = {
    Audio, URL: { createObjectURL: () => 'blob:test', revokeObjectURL: url => revoked.push(url) },
    speechSynthesis: native, SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    setTimeout: callback => { timers.set(++id, callback); return id; }, clearTimeout: id => timers.delete(id),
    fetch: async (url, options) => {
      requests.push({ url, options });
      if (fetcher) return fetcher(url, options);
      if (url.endsWith('/speakers')) return { ok: true, json: async () => speakers };
      if (url.includes('/audio_query')) return { ok: true, json: async () => ({ accent_phrases: [] }) };
      return { ok: true, blob: async () => new Blob(['mock wav'], { type: 'audio/wav' }) };
    }
  };
  const adapter = createVoicevoxEnvironment({ environment, onStatus: value => connections.push(value), onFallback: info => fallbacks.push(info) });
  const controller = createSpeechController({ environment: adapter.environment, onStatus: value => statuses.push(value) });
  return { adapter, controller, environment, requests, audio, nativePlayed, revoked, statuses, connections, fallbacks, timers, storage };
}

test('only returned talk styles are exposed and malformed styles are rejected', () => {
  assert.deepEqual(voicevoxVoices(speakers).map(voice => voice.voiceURI), ['voicevox:2']);
  assert.match(voicevoxVoices(speakers)[0].name, /^VOICEVOX: Test speaker/);
  assert.deepEqual(voicevoxVoices([{ name: 'Bad', styles: [{ id: -1, name: 'Bad' }, { id: '2', name: 'Bad' }] }]), []);
  assert.throws(() => voicevoxVoices(null));
});

test('streaming talk styles remain valid for ordinary query and synthesis, unlike song or unknown styles', async () => {
  const current = [{ name: 'Current engine', styles: [
    { id: 2, name: 'Normal', type: 'streaming_talk' }, { id: 5, name: 'Legacy' },
    { id: 7, name: 'Song', type: 'sing' }, { id: 8, name: 'Teacher', type: 'singing_teacher' },
    { id: 9, name: 'Decoder', type: 'frame_decode' }, { id: 10, name: 'Unknown', type: 'other' }
  ] }];
  assert.deepEqual(voicevoxVoices(current).map(voice => voice.voiceURI), ['voicevox:2', 'voicevox:5']);
  const h = harness((url) => url.endsWith('/speakers') ? { ok: true, json: async () => current }
    : url.includes('/audio_query') ? { ok: true, json: async () => ({ accent_phrases: [] }) }
      : { ok: true, blob: async () => new Blob(['mock wav'], { type: 'audio/wav' }) });
  assert.equal(await h.adapter.connect(), true);
  assert.equal(h.controller.setVoice('voicevox:2'), true);
  assert.equal(h.audio.length + h.nativePlayed.length, 0);
  h.controller.enable(); h.controller.say('Mock streaming talk compatibility.');
  await flush();
  assert.match(h.requests[1].url, /\/audio_query\?/);
  assert.equal(h.requests[2].url, VOICEVOX_BASE + '/synthesis?speaker=2');
  assert.equal(h.audio.length, 1);
  assert.equal(h.nativePlayed.length, 0);
  h.audio[0].onended();
});

test('an engine response with no supported voices is not reported as a startup or permission failure', async () => {
  const h = harness(() => ({ ok: true, json: async () => [
    { name: 'Song only', styles: [{ id: 3, name: 'Song', type: 'sing' }] }
  ] }));
  assert.equal(await h.adapter.connect(), false);
  assert.match(h.connections.at(-1).message, /応答.*読み上げ.*話者/);
  assert.doesNotMatch(h.connections.at(-1).message, /未起動|接続許可/);
  assert.equal(h.audio.length + h.nativePlayed.length, 0);
});

test('connecting and selecting a local voice cannot enable or play speech', async () => {
  const h = harness();
  const first = h.adapter.connect();
  const second = h.adapter.connect();
  assert.equal(await first, true);
  assert.equal(await second, true);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].url, VOICEVOX_BASE + '/speakers');
  assert.equal(h.controller.setVoice('voicevox:2'), true);
  assert.equal(h.storage.get('qwSpeechVoice'), 'voicevox:2');
  assert.equal(h.statuses.at(-1).enabled, false);
  assert.equal(h.controller.say('No playback'), false);
  assert.equal(h.audio.length, 0);
  assert.equal(h.nativePlayed.length, 0);
});

test('VOICEVOX follows query/synthesis order and releases audio after completion', async () => {
  const h = harness();
  await h.adapter.connect();
  h.controller.setVoice('voicevox:2');
  h.controller.enable();
  h.controller.say('Mock speech.');
  await flush();
  assert.equal(h.requests.length, 3);
  const query = new URL(h.requests[1].url);
  assert.equal(query.origin, VOICEVOX_BASE);
  assert.equal(query.searchParams.get('text'), 'Mock speech.');
  assert.equal(query.searchParams.get('speaker'), '2');
  assert.equal(h.requests[2].url, VOICEVOX_BASE + '/synthesis?speaker=2');
  assert.equal(h.requests[2].options.method, 'POST');
  assert.equal(JSON.parse(h.requests[2].options.body).volumeScale, 1);
  assert.equal(h.statuses.at(-1).started, 1);
  h.audio[0].onended();
  assert.equal(h.statuses.at(-1).completed, 1);
  assert.deepEqual(h.revoked, ['blob:test']);
  assert.equal(h.audio[0].pauses, 1);
});

test('OFF aborts in-flight synthesis and ignores its late result', async () => {
  let release;
  const h = harness(url => url.endsWith('/speakers')
    ? { ok: true, json: async () => speakers }
    : new Promise(resolve => { release = resolve; }));
  await h.adapter.connect();
  h.controller.setVoice('voicevox:2');
  h.controller.enable();
  h.controller.say('Pending');
  h.controller.disable();
  assert.equal(h.requests[1].options.signal.aborted, true);
  release({ ok: true, json: async () => ({ accent_phrases: [] }) });
  await flush();
  assert.equal(h.requests.length, 2);
  assert.equal(h.audio.length, 0);
  assert.equal(h.statuses.at(-1).phase, 'off');
});

test('alarm hold stops VOICEVOX, keeps new speech queued, and ignores a stale end callback', async () => {
  const h = harness();
  await h.adapter.connect();
  h.controller.setVoice('voicevox:2');
  h.controller.enable();
  h.controller.say('Before alarm');
  await flush();
  const oldEnd = h.audio[0].onended;
  h.controller.hold();
  h.controller.say('After alarm');
  await flush();
  assert.equal(h.audio.length, 1);
  oldEnd();
  assert.equal(h.statuses.at(-1).completed, 0);
  h.controller.release();
  await flush();
  assert.equal(h.audio.length, 2);
  assert.equal(h.statuses.at(-1).enabled, true);
});

test('failed local discovery retries and preserves browser speech', async () => {
  let fail = true;
  const h = harness(() => { if (fail) throw new Error('Connection refused'); return { ok: true, json: async () => speakers }; });
  assert.equal(await h.adapter.connect(), false);
  h.controller.enable();
  h.controller.say('Browser fallback');
  assert.equal(h.nativePlayed.length, 1);
  h.nativePlayed[0].onstart();
  h.nativePlayed[0].onend();
  assert.equal(h.statuses.at(-1).completed, 1);
  fail = false;
  assert.equal(await h.adapter.connect(), true);
});

test('local synthesis failure reports an error and never starts audio', async () => {
  const h = harness(url => url.endsWith('/speakers') ? { ok: true, json: async () => speakers } : { ok: false });
  await h.adapter.connect();
  h.controller.setVoice('voicevox:2');
  h.controller.enable();
  h.controller.say('Rejected');
  await flush();
  assert.equal(h.statuses.at(-1).phase, 'error');
  assert.equal(h.statuses.at(-1).enabled, false);
  assert.equal(h.audio.length, 0);
});

test('unavailable local storage does not prevent controller creation', () => {
  const h = harness();
  Object.defineProperty(h.environment, 'localStorage', { get() { throw new Error('Denied'); } });
  const adapter = createVoicevoxEnvironment({ environment: h.environment });
  assert.doesNotThrow(() => createSpeechController({ environment: adapter.environment }));
});

function preference(h, { local = false } = {}) {
  if (local) h.storage.set('qwPreferVoicevox', 'true');
  const values = [];
  const control = createVoicevoxPreference({ voicevox: h.adapter, speech: h.controller, environment: h.environment,
    isEnabled: () => h.statuses.at(-1).enabled, onPreference: value => values.push(value) });
  return { control, values };
}

test('new users default to browser speech and never require a local client, even on activation', async () => {
  const h = harness(), p = preference(h);
  assert.deepEqual(p.values, [false]);
  assert.equal(await p.control.prepare(), false);
  h.controller.enable();
  assert.equal(await p.control.prepare(), false);
  assert.equal(h.requests.length, 0);
  assert.equal(h.audio.length, 0);
  assert.equal(h.nativePlayed.length, 0);
  assert.equal(h.statuses.at(-1).enabled, true);
  h.controller.say('No local client required');
  assert.equal(h.requests.length, 0);
  assert.equal(h.nativePlayed.length, 1);
});

test('activation discovers the same-device engine once and selects an available voice without playback', async () => {
  const h = harness(), p = preference(h, { local: true });
  assert.equal(await p.control.prepare(), false);
  assert.equal(h.requests.length, 0);
  h.controller.enable();
  assert.deepEqual(await Promise.all([p.control.prepare(), p.control.prepare()]), [true, true]);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].url, 'http://127.0.0.1:50021/speakers');
  assert.equal(h.requests[0].options.credentials, 'omit');
  assert.equal(h.requests[0].options.referrerPolicy, 'no-referrer');
  assert.equal(h.statuses.at(-1).voice, 'VOICEVOX: Test speaker（Normal）');
  assert.equal(h.storage.get('qwSpeechVoice'), 'voicevox:2');
  assert.equal(await p.control.prepare(), false);
  assert.equal(h.requests.length, 1);
  assert.equal(h.audio.length, 0);
  assert.equal(h.nativePlayed.length, 0);
});

test('browser opt-out survives reload and a later discovery cannot overwrite it', async () => {
  let release;
  const h = harness(() => new Promise(resolve => { release = resolve; }));
  const p = preference(h, { local: true });
  h.controller.enable();
  const pending = p.control.prepare();
  await flush();
  p.control.setPreferred(false);
  release({ ok: true, json: async () => speakers });
  assert.equal(await pending, false);
  assert.equal(h.storage.get('qwPreferVoicevox'), 'false');
  assert.equal(h.statuses.at(-1).voice, 'Browser Japanese');
  const reloaded = preference(h);
  assert.deepEqual(reloaded.values, [false]);
  assert.equal(await reloaded.control.prepare(), false);
  assert.equal(h.requests.length, 1);
});

test('existing explicit browser choice is preserved and saved VOICEVOX style is restored only on activation', async () => {
  const h = harness();
  h.storage.set('qwSpeechVoice', 'browser-ja');
  const browser = preference(h);
  assert.deepEqual(browser.values, [false]);
  h.controller.enable();
  assert.equal(await browser.control.prepare(), false);
  assert.equal(h.requests.length, 0);
  const saved = harness(() => ({ ok: true, json: async () => [{ name: 'Saved', styles: [
    { id: 2, name: 'First' }, { id: 7, name: 'Chosen' }
  ] }] }));
  saved.storage.set('qwSpeechVoice', 'voicevox:7');
  const vox = preference(saved);
  assert.equal(saved.requests.length, 0);
  saved.controller.enable();
  assert.equal(await vox.control.prepare(), true);
  assert.equal(saved.statuses.at(-1).preferredVoice, 'voicevox:7');
});

test('OFF invalidates pending auto-selection; explicit reconnect remains silent while OFF', async () => {
  let release;
  const h = harness(() => new Promise(resolve => { release = resolve; }));
  const p = preference(h, { local: true });
  h.controller.enable();
  const pending = p.control.prepare();
  await flush();
  p.control.cancelPending();
  h.controller.disable();
  release({ ok: true, json: async () => speakers });
  assert.equal(await pending, false);
  assert.equal(h.statuses.at(-1).preferredVoice, '');
  assert.equal(h.statuses.at(-1).enabled, false);
  const explicit = p.control.connect();
  await flush();
  release({ ok: true, json: async () => speakers });
  assert.equal(await explicit, true);
  assert.equal(h.statuses.at(-1).enabled, false);
  assert.equal(h.audio.length, 0);
  assert.equal(h.nativePlayed.length, 0);
});

test('failed auto-discovery leaves browser speech usable without repeating network attempts', async () => {
  const h = harness(() => { throw new TypeError('Blocked local network or CORS'); });
  const p = preference(h, { local: true });
  h.controller.enable();
  assert.equal(await p.control.prepare(), false);
  assert.equal(await p.control.prepare(), false);
  h.controller.say('Fallback after discovery');
  assert.equal(h.requests.filter(request => request.url.endsWith('/speakers')).length, 1);
  assert.equal(h.nativePlayed.length, 1);
  assert.equal(h.nativePlayed[0].voice.voiceURI, 'browser-ja');
  assert.equal(h.statuses.at(-1).enabled, true);
  assert.equal(h.fallbacks.at(-1).reason, 'discovery');
  assert.match(h.fallbacks.at(-1).message, /VOICEVOXを起動して/);
});

test('only a valid port number is accepted and the host always stays on this device', () => {
  assert.equal(voicevoxBase(), VOICEVOX_BASE);
  assert.equal(voicevoxPort('50121'), 50121); assert.equal(voicevoxPort(' 1 '), 1); assert.equal(voicevoxPort(65535), 65535);
  for (const value of ['', null, undefined, '0', '65536', '-1', '50021.5', '5e4', '50021/x', '50021@evil.test', 'evil.test:80']) {
    assert.equal(voicevoxPort(value), null, String(value));
  }
  for (const saved of ['evil.test:80', '0', '']) assert.equal(harness(null, { qwVoicevoxPort: saved }).adapter.port, 50021);
});

test('a changed port is saved, drops the old engine voices and is used for every request', async () => {
  const h = harness();
  assert.equal(h.adapter.port, 50021); assert.equal(h.storage.has('qwVoicevoxPort'), false);
  await h.adapter.connect();
  const local = () => h.adapter.environment.speechSynthesis.getVoices().filter(voice => voice.voiceURI.startsWith('voicevox:')).length;
  assert.equal(local(), 1);
  assert.equal(h.adapter.setPort('abc'), false); assert.equal(h.adapter.setPort('50021'), true); assert.equal(local(), 1);
  assert.equal(h.adapter.setPort('50121'), true);
  assert.equal(local(), 0); assert.equal(h.storage.get('qwVoicevoxPort'), '50121');
  assert.match(h.connections.at(-1).message, /ポート50121.*未接続/);
  assert.equal(h.requests.length, 1, 'changing the port alone must not connect');

  const pending = h.adapter.connect();
  assert.equal(h.adapter.setPort('50122'), false, 'the port is fixed while connecting');
  assert.equal(await pending, true);
  assert.match(h.connections.at(-1).message, /ポート50121/);
  h.controller.setVoice('voicevox:2'); h.controller.enable(); h.controller.say('模擬文。'); await flush();
  assert.deepEqual(h.requests.slice(1).map(request => new URL(request.url).origin), Array(3).fill('http://127.0.0.1:50121'));
  h.audio[0].onended();

  const restored = harness(null, { qwVoicevoxPort: '50121' });
  assert.equal(restored.adapter.port, 50121); assert.equal(restored.requests.length, 0);
});

test('connection failures name the next step: start the app, allow the browser, or fix engine CORS', async () => {
  const failWith = async (state, engineRunning = false, hostname = 'nekokun148.github.io') => {
    const h = harness((url, options) => {
      if (engineRunning && options.mode === 'no-cors') return { type: 'opaque' };
      throw new TypeError('Failed to fetch');
    });
    h.environment.location = { hostname };
    if (state) h.environment.navigator = { permissions: { query: async ({ name }) => {
      if (name !== 'loopback-network') throw new TypeError('Unknown permission');
      return { state };
    } } };
    assert.equal(await h.adapter.connect(), false);
    assert.equal(h.connections.at(-1).phase, 'error'); assert.equal(h.timers.size, 0);
    return { message: h.connections.at(-1).message, probes: h.requests.filter(request => request.options.mode === 'no-cors').length };
  };
  assert.match((await failWith('')).message, /ポート50021.*VOICEVOXを起動してから/);
  assert.match((await failWith('granted')).message, /VOICEVOXを起動してから/);
  assert.match((await failWith('granted', true)).message, /起動していますが.*CORS設定/);
  assert.match((await failWith('denied', false, '127.0.0.1')).message, /VOICEVOXを起動してから/);
  const denied = await failWith('denied', true), prompt = await failWith('prompt', true);
  assert.match(denied.message, /ブラウザが.*許可していません.*サイト設定/); assert.equal(denied.probes, 0);
  assert.match(prompt.message, /許可が未選択/); assert.equal(prompt.probes, 0);
});

test('an unanswered browser permission prompt gets a minute instead of the normal five seconds', async () => {
  for (const [state, expected] of [['prompt', 60000], ['granted', 5000]]) {
    let release;
    const h = harness(() => new Promise(resolve => { release = resolve; })), delays = [];
    h.environment.navigator = { permissions: { query: async () => ({ state }) } };
    const schedule = h.environment.setTimeout;
    h.environment.setTimeout = (callback, delay) => { delays.push(delay); return schedule(callback, delay); };
    const pending = h.adapter.connect(); await flush();
    assert.deepEqual(delays, [expected]);
    assert.equal(/「許可」/.test(h.connections.at(-1).message), state === 'prompt');
    release({ ok: true, json: async () => speakers });
    assert.equal(await pending, true); assert.equal(h.connections.at(-1).phase, 'ready');
  }
});

test('local query and synthesis failures expose their stage and HTTP code, not private response bodies', async () => {
  for (const stage of ['query', 'synthesis']) {
    const h = harness(url => url.endsWith('/speakers') ? { ok: true, json: async () => speakers }
      : url.includes('/audio_query') && stage === 'synthesis' ? { ok: true, json: async () => ({}) }
        : { ok: false, status: 503, text: async () => 'private server detail' });
    await h.adapter.connect(); h.adapter.setBrowserFallback(true);
    h.controller.setVoice('voicevox:2'); h.controller.enable(); h.controller.say('模擬文。'); await flush();
    assert.equal(h.nativePlayed.length, 1);
    assert.equal(h.fallbacks.at(-1).reason, stage);
    assert.match(h.fallbacks.at(-1).message, /HTTP 503/);
    assert.doesNotMatch(h.fallbacks.at(-1).message, /private server/);
  }
});

test('discovery timeout completes even if fetch ignores abort and ignores its late voices', async () => {
  let release;
  const h = harness(() => new Promise(resolve => { release = resolve; }));
  const pending = h.adapter.connect();
  await flush();
  [...h.timers.values()][0]();
  assert.equal(await pending, false);
  assert.equal(h.requests[0].options.signal.aborted, true);
  release({ ok: true, json: async () => speakers });
  await flush();
  assert.ok(h.adapter.environment.speechSynthesis.getVoices().every(voice => !voice.voiceURI.startsWith('voicevox:')));
  assert.equal(h.connections.at(-1).phase, 'error');
  assert.equal(h.timers.size, 0);
});

test('automatic synthesis failure reads the same bulletin once with browser speech and stays enabled', async () => {
  const h = harness(url => url.endsWith('/speakers') ? { ok: true, json: async () => speakers } : { ok: false });
  const p = preference(h, { local: true });
  h.controller.enable();
  assert.equal(await p.control.prepare(), true);
  h.controller.say('Current bulletin');
  await flush();
  assert.equal(h.audio.length, 0);
  assert.equal(h.nativePlayed.length, 1);
  assert.equal(h.nativePlayed[0].text, 'Current bulletin');
  assert.equal(h.nativePlayed[0].voice.voiceURI, 'browser-ja');
  assert.equal(h.connections.at(-1).phase, 'fallback');
  h.nativePlayed[0].onstart(); h.nativePlayed[0].onend();
  assert.equal(h.statuses.at(-1).completed, 1);
  assert.equal(h.statuses.at(-1).enabled, true);
  h.controller.say('Next bulletin');
  assert.equal(h.nativePlayed.length, 2);
  assert.equal(h.requests.length, 2);
});

test('autoplay denial remains visible and is never bypassed by browser fallback', async () => {
  const h = harness(), p = preference(h, { local: true });
  h.environment.Audio.prototype.play = async () => { throw new DOMException('Blocked', 'NotAllowedError'); };
  h.controller.enable();
  await p.control.prepare();
  h.controller.say('Blocked audio');
  await flush();
  assert.equal(h.nativePlayed.length, 0);
  assert.equal(h.statuses.at(-1).enabled, false);
  assert.equal(h.statuses.at(-1).phase, 'error');
  assert.match(h.statuses.at(-1).error, /開始できません/);
  assert.deepEqual(h.revoked, ['blob:test']);
});

test('preference still works with blocked storage and voice selection does not enable playback', async () => {
  const h = harness();
  Object.defineProperty(h.environment, 'localStorage', { get() { throw new Error('Denied'); } });
  const p = preference(h);
  await p.control.connect();
  assert.equal(p.control.selectVoice('browser-ja'), true);
  assert.equal(h.statuses.at(-1).voice, 'Browser Japanese');
  assert.equal(p.control.selectVoice('voicevox:9999'), false);
  assert.equal(h.statuses.at(-1).enabled, false);
  assert.equal(h.nativePlayed.length, 0);
  assert.equal(h.audio.length, 0);
});
