import { createCloudVoicevox, cloudFallbackDetails, CLOUD_VOICE_PREFIX } from './cloud-voicevox.js';

export const VOICEVOX_PORT = 50021;
const PORT_STORAGE_KEY = 'qwVoicevoxPort';

// Only the port is configurable: speech text must never leave this device here.
export const voicevoxBase = (port = VOICEVOX_PORT) => `http://127.0.0.1:${port}`;

export function voicevoxPort(value) {
  const port = /^\d{1,5}$/.test(String(value ?? '').trim()) ? Number(value) : 0;
  return port >= 1 && port <= 65535 ? port : null;
}

export function voicevoxVoices(speakers) {
  if (!Array.isArray(speakers)) throw new Error('Invalid speaker list');
  return speakers.flatMap(speaker => {
    if (typeof speaker.name !== 'string' || !Array.isArray(speaker.styles)) return [];
    return speaker.styles.filter(style => Number.isInteger(style.id) && style.id >= 0
      && typeof style.name === 'string' && (!style.type || style.type === 'talk' || style.type === 'streaming_talk'))
      .map(style => ({ voiceURI: `voicevox:${style.id}`, name: `VOICEVOX: ${speaker.name}（${style.name}）`,
        lang: 'ja-JP', localService: true, default: false }));
  });
}

export function createVoicevoxEnvironment({ environment = window, onStatus = () => {}, onCloudStatus = () => {}, onFallback = () => {} } = {}) {
  const native = environment.speechSynthesis;
  const browserSupported = Boolean(native && environment.SpeechSynthesisUtterance);
  const localSupported = Boolean(environment.fetch && environment.Audio && environment.URL?.createObjectURL);
  const listeners = new Set();
  let voices = [];
  let connecting = null;
  let serial = 0;
  let active = null;
  let browserFallback = false;
  let port = VOICEVOX_PORT;
  try { port = voicevoxPort(environment.localStorage?.getItem(PORT_STORAGE_KEY)) ?? port; } catch {}
  const notify = () => listeners.forEach(listener => listener());
  const fetcher = environment.fetch?.bind(environment);
  const cloud = createCloudVoicevox({ environment, onStatus(info) {
    notify(); onCloudStatus(info);
    if (info.phase === 'fallback' && !active?.utterance.voice?.voiceURI?.startsWith(CLOUD_VOICE_PREFIX)) {
      onFallback(cloudFallbackDetails(info));
    }
  } });

  // Chromium asks the user before a public site may reach this device.
  // A page served from this device needs no permission, whatever its state says.
  async function loopbackPermission() {
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(environment.location?.hostname || '')) return '';
    for (const name of ['loopback-network', 'local-network-access']) {
      try { return (await environment.navigator.permissions.query({ name })).state; } catch {}
    }
    return '';
  }

  async function connectionFailure() {
    const permission = await loopbackPermission();
    if (permission === 'denied') return 'ブラウザがこのPCへの接続を許可していません。アドレスバー左のサイト設定でローカルネットワーク（このPC）への接続を許可し、「このPCへ接続」を押してください。';
    if (permission === 'prompt') return 'VOICEVOXが起動していないか、ブラウザの接続許可が未選択です。VOICEVOXを起動して「このPCへ接続」を押し、確認画面が出たら「許可」を選んでください。';
    const controller = new AbortController();
    const timer = environment.setTimeout(() => controller.abort(), 3000);
    try {
      // An opaque reply only proves that an engine is listening.
      await fetcher(`${voicevoxBase(port)}/version`, { mode: 'no-cors', signal: controller.signal,
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      return 'VOICEVOXは起動していますが、このサイトからの接続が許可されていません。VOICEVOXエンジンのCORS設定を確認してください。';
    } catch {
      return `VOICEVOXに接続できません（ポート${port}）。ポート番号を確認し、VOICEVOXを起動してから「このPCへ接続」を押してください。`;
    } finally { environment.clearTimeout(timer); }
  }

  function setPort(value) {
    const next = voicevoxPort(value);
    if (next === null || connecting) return false;
    if (next === port) return true;
    port = next;
    try { environment.localStorage?.setItem(PORT_STORAGE_KEY, String(port)); } catch {}
    // Voices belong to the engine on the previous port.
    voices = [];
    notify();
    onStatus({ phase: 'idle', message: `ポート${port}に変更・未接続。「このPCへ接続」を押してください` });
    return true;
  }

  async function connect() {
    if (connecting) return connecting;
    if (!localSupported) {
      onStatus({ phase: 'error', message: 'このブラウザではVOICEVOXを利用できません' });
      return false;
    }
    onStatus({ phase: 'connecting', message: 'VOICEVOXへ接続中（この端末）' });
    const controller = new AbortController();
    let timer, stage = 'connection';
    connecting = Promise.resolve().then(async () => {
      // Leave time to answer the browser's own permission prompt.
      const prompting = await loopbackPermission() === 'prompt';
      if (prompting) onStatus({ phase: 'connecting', message: 'VOICEVOXへ接続中。ブラウザの確認画面が出たら「許可」を選んでください' });
      const timeout = new Promise((_, reject) => {
        timer = environment.setTimeout(() => { controller.abort(); reject(new Error('Discovery timeout')); }, prompting ? 60000 : 5000);
      });
      try {
        const next = await Promise.race([Promise.resolve().then(async () => {
          const response = await fetcher(`${voicevoxBase(port)}/speakers`, {
            signal: controller.signal, cache: 'no-store', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer'
          });
          if (!response.ok) throw new Error('speakers');
          stage = 'format';
          const found = voicevoxVoices(await response.json());
          stage = 'voices';
          if (!found.length) throw new Error('No talk styles');
          return found;
        }), timeout]);
        if (controller.signal.aborted) throw new Error('Discovery cancelled');
        voices = next;
        notify();
        onStatus({ phase: 'ready', message: `VOICEVOX接続済み・${voices.length}音声（この端末・ポート${port}）` });
        return true;
      } catch {
        voices = [];
        notify();
        const message = controller.signal.aborted ? `PC内VOICEVOXの接続確認が${prompting ? 60 : 5}秒以内に完了しませんでした。`
          : stage === 'voices' ? 'VOICEVOXは応答しましたが、読み上げ用の話者がありません（対応形式を確認）。'
          : stage === 'format' ? 'VOICEVOXの話者一覧の形式を確認できませんでした。'
          : await connectionFailure();
        onStatus({ phase: 'error', message: message
          + (browserSupported ? ' ブラウザ標準を使用' : ' ブラウザ標準も未対応') });
        if (browserSupported && browserFallback) onFallback({ source: 'local', reason: 'discovery', message });
        return false;
      } finally {
        environment.clearTimeout(timer);
        connecting = null;
      }
    });
    return connecting;
  }

  function dispose(record) {
    record.controller?.abort();
    if (record.audio) {
      record.audio.onended = null;
      record.audio.onerror = null;
      record.audio.pause();
      record.audio.removeAttribute('src');
      record.audio = null;
    }
    if (record.url) { environment.URL.revokeObjectURL(record.url); record.url = null; }
  }

  function cancel() {
    serial++;
    const old = active;
    active = null;
    if (old) dispose(old);
    native?.cancel();
  }

  function settle(record, error) {
    if (active !== record || record.serial !== serial) return;
    active = null;
    dispose(record);
    if (error) record.utterance.onerror?.({ error });
    else record.utterance.onend?.();
  }

  function speakBrowser(record) {
    if (!browserSupported) { settle(record, 'synthesis-unavailable'); return; }
    const utterance = record.utterance;
    const nativeUtterance = new environment.SpeechSynthesisUtterance(utterance.text);
    for (const key of ['lang', 'rate', 'pitch', 'volume']) nativeUtterance[key] = utterance[key];
    if (utterance.voice?.voiceURI?.startsWith('voicevox:') || utterance.voice?.voiceURI?.startsWith(CLOUD_VOICE_PREFIX)) {
      const japanese = native.getVoices().filter(voice => /^ja(?:[-_]|$)/i.test(voice.lang));
      nativeUtterance.voice = japanese.find(voice => voice.localService && voice.default)
        || japanese.find(voice => voice.localService) || japanese.find(voice => voice.default) || japanese[0] || null;
    } else if (utterance.voice) nativeUtterance.voice = utterance.voice;
    nativeUtterance.onstart = () => { if (active === record) utterance.onstart?.(); };
    nativeUtterance.onend = () => settle(record);
    nativeUtterance.onerror = event => settle(record, event.error);
    try { native.speak(nativeUtterance); } catch { settle(record, 'synthesis-unavailable'); }
  }

  async function speakLocal(record) {
    const utterance = record.utterance;
    const speaker = Number(utterance.voice.voiceURI.slice('voicevox:'.length));
    if (!Number.isInteger(speaker) || speaker < 0) { settle(record, 'voice-unavailable'); return; }
    const controller = new AbortController();
    record.controller = controller;
    const options = { method: 'POST', signal: controller.signal, cache: 'no-store', redirect: 'error',
      credentials: 'omit', referrerPolicy: 'no-referrer' };
    const base = voicevoxBase(port);
    let stage = 'query', httpStatus = 0;
    try {
      const queryUrl = new URL(`${base}/audio_query`);
      queryUrl.searchParams.set('text', utterance.text);
      queryUrl.searchParams.set('speaker', String(speaker));
      const queryResponse = await fetcher(queryUrl.href, options);
      httpStatus = queryResponse.status;
      if (!queryResponse.ok) throw new Error('audio_query');
      const query = await queryResponse.json();
      if (active !== record) return;
      query.speedScale = utterance.rate;
      query.volumeScale = Math.max(0, Math.min(1, utterance.volume));
      stage = 'synthesis'; httpStatus = 0;
      const response = await fetcher(`${base}/synthesis?speaker=${speaker}`, {
        ...options, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query)
      });
      httpStatus = response.status;
      if (!response.ok) throw new Error('synthesis');
      stage = 'audio';
      const blob = await response.blob();
      if (active !== record) return;
      if (!blob.size || !/^(audio\/|application\/octet-stream)/i.test(blob.type)) throw new Error('audio');
      record.url = environment.URL.createObjectURL(blob);
      const audio = new environment.Audio(record.url);
      record.audio = audio;
      audio.onended = () => settle(record);
      audio.onerror = () => settle(record, 'audio-hardware');
      stage = 'playback';
      await audio.play();
      if (active === record) { onFallback(null); utterance.onstart?.(); }
    } catch (error) {
      if (active !== record) return;
      if (browserFallback && browserSupported && error.name !== 'NotAllowedError') {
        dispose(record);
        voices = [];
        notify();
        const message = ({ query: 'PC内VOICEVOXの音声クエリを取得できませんでした。',
          synthesis: 'PC内VOICEVOXの音声合成に失敗しました。', audio: 'PC内VOICEVOXから有効な音声データを取得できませんでした。',
          playback: 'PC内VOICEVOX音声を再生できませんでした。' })[stage]
          + (Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599 ? `（HTTP ${httpStatus}）` : '');
        onStatus({ phase: 'fallback', message: message + ' ブラウザ標準で読み上げを継続' });
        onFallback({ source: 'local', reason: stage, message });
        speakBrowser(record);
      } else settle(record, error.name === 'NotAllowedError' ? 'not-allowed' : 'network');
    }
  }

  async function speakCloud(record) {
    const controller = new AbortController();
    record.controller = controller;
    function failed(error) {
      if (active !== record || record.fallback) return;
      record.fallback = true;
      dispose(record);
      if (error.name === 'NotAllowedError') { settle(record, 'not-allowed'); return; }
      const details = cloudFallbackDetails(error);
      if (!error.cloudReported) onCloudStatus({ phase: 'fallback',
        message: details.message + '・ブラウザ標準で継続', enabled: cloud.enabled, reason: details.reason });
      onFallback(details);
      speakBrowser(record);
    }
    try {
      const blob = await cloud.synthesize(record.utterance, controller.signal);
      if (active !== record) return;
      record.url = environment.URL.createObjectURL(blob);
      const audio = new environment.Audio(record.url);
      record.audio = audio;
      audio.onended = () => settle(record);
      audio.onerror = () => {
        if (record.started) settle(record, 'audio-hardware');
        else failed(new Error('Cloud audio unavailable'));
      };
      await audio.play();
      if (active === record && record.audio === audio) {
        record.started = true;
        onFallback(null);
        record.utterance.onstart?.();
      }
    } catch (error) { failed(error); }
  }

  class Utterance {
    constructor(text) {
      this.text = String(text);
      this.lang = 'ja-JP';
      this.rate = 1;
      this.pitch = 1;
      this.volume = 1;
      this.voice = null;
    }
  }

  const synth = {
    get paused() { return native?.paused || false; },
    getVoices: () => [...(native?.getVoices() || []), ...voices, ...cloud.getVoices()],
    addEventListener(type, listener) { if (type === 'voiceschanged') listeners.add(listener); },
    resume() { native?.resume(); },
    cancel,
    speak(utterance) {
      cancel();
      const record = { utterance, serial };
      active = record;
      if (utterance.voice?.voiceURI?.startsWith(CLOUD_VOICE_PREFIX)) {
        void speakCloud(record);
        return;
      }
      if (utterance.voice?.voiceURI?.startsWith('voicevox:')) {
        void speakLocal(record);
        return;
      }
      speakBrowser(record);
    }
  };
  native?.addEventListener('voiceschanged', notify);
  let storage;
  try { storage = environment.localStorage; } catch {}
  const adapted = {
    speechSynthesis: browserSupported || localSupported ? synth : null,
    SpeechSynthesisUtterance: Utterance,
    localStorage: storage,
    setTimeout: environment.setTimeout.bind(environment),
    clearTimeout: environment.clearTimeout.bind(environment)
  };
  onStatus({ phase: 'off', message: 'VOICEVOX未接続（この端末）' });
  return { environment: adapted, connect, setPort, get port() { return port; }, cloud, setBrowserFallback(value) { browserFallback = Boolean(value); } };
}

export function createVoicevoxPreference({ voicevox, speech, environment = window,
  isEnabled = () => false, onPreference = () => {} }) {
  const storageKey = 'qwPreferVoicevox';
  let preferred = false, revision = 0, attempted = false, pending = null;
  try {
    const saved = environment.localStorage?.getItem(storageKey);
    const savedVoice = environment.localStorage?.getItem('qwSpeechVoice');
    if (saved === 'true' || saved === 'false') preferred = saved === 'true';
    else if (savedVoice?.startsWith('voicevox:')) preferred = true;
  } catch {}
  const report = () => { voicevox.setBrowserFallback(preferred); onPreference(preferred); };
  function setPreferred(value, { resetVoice = true } = {}) {
    revision++;
    attempted = false;
    preferred = Boolean(value);
    try { environment.localStorage?.setItem(storageKey, String(preferred)); } catch {}
    if (!preferred && resetVoice) speech.setVoice('');
    report();
  }
  function prepare({ force = false, allowWhileOff = false } = {}) {
    if (!preferred || (!allowWhileOff && !isEnabled())) return Promise.resolve(false);
    if (pending?.revision === revision) return pending.promise;
    if (attempted && !force) return Promise.resolve(false);
    attempted = true;
    const current = revision;
    const promise = voicevox.connect().then(ready => {
      if (!ready || !preferred || current !== revision || (!allowWhileOff && !isEnabled())) return false;
      const voices = voicevox.environment.speechSynthesis.getVoices().filter(voice => voice.voiceURI?.startsWith('voicevox:'));
      let saved;
      try { saved = environment.localStorage?.getItem('qwSpeechVoice'); } catch {}
      const voice = voices.find(item => item.voiceURI === saved) || voices[0];
      return Boolean(voice && speech.setVoice(voice.voiceURI));
    }).finally(() => { if (pending?.promise === promise) pending = null; });
    pending = { revision: current, promise };
    return promise;
  }
  report();
  return { prepare, setPreferred,
    selectVoice(id) {
      if (!speech.setVoice(id)) return false;
      setPreferred(id.startsWith('voicevox:'), { resetVoice: false });
      return true;
    },
    connect() { setPreferred(true); return prepare({ force: true, allowWhileOff: true }); },
    cancelPending() { revision++; attempted = false; }
  };
}
