import { scheduleTsunamiTone } from './tsunami-alarm.js';
export function createAlarmController({ environment = window, onStatus = () => {}, soundUrl = null } = {}) {
  const Context = environment.AudioContext || environment.webkitAudioContext;
  const supported = typeof Context === 'function';
  let context, active, enabled = false, played = 0, phase = supported ? 'off' : 'unsupported', error = '';
  let generation = 0, activeKind = 'eew';
  let buffer = null, loadController = null;
  let assetPhase = soundUrl ? 'unloaded' : 'none', assetWarning = '';
  const report = () => onStatus({ supported, enabled, phase, played, error, assetPhase, assetWarning,
    playingKind: active ? activeKind : null, source: active && activeKind === 'tsunami' ? 'tone' : buffer ? 'file' : 'tone',
    duration: active && activeKind === 'tsunami' ? 4 : buffer?.duration || 0 });

  async function loadSound(episode) {
    loadController?.abort();
    const controller = new AbortController();
    loadController = controller;
    assetPhase = 'loading';
    assetWarning = '';
    report();
    let timer;
    try {
      const loading = (async () => {
        const response = await environment.fetch(soundUrl, { signal: controller.signal, redirect: 'error' });
        if (!response.ok) throw new Error('Alarm asset unavailable');
        const bytes = await response.arrayBuffer();
        if (!bytes.byteLength || bytes.byteLength > 2000000) throw new Error('Invalid alarm asset');
        const decoded = await context.decodeAudioData(bytes);
        if (!Number.isFinite(decoded.duration) || decoded.duration <= 0 || decoded.duration > 30) throw new Error('Invalid alarm duration');
        return decoded;
      })();
      const timeout = new Promise((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('Alarm loading cancelled')), { once: true });
        timer = environment.setTimeout(() => {
          controller.abort();
          reject(new Error('Alarm loading timeout'));
        }, 5000);
      });
      const decoded = await Promise.race([loading, timeout]);
      if (episode !== generation || controller.signal.aborted) return;
      buffer = decoded;
      assetPhase = 'ready';
    } catch {
      if (episode !== generation) return;
      assetPhase = 'error';
      assetWarning = '警報音ファイルを読み込めません。既存の警報音を使用します。';
    } finally {
      environment.clearTimeout(timer);
      if (loadController === controller) loadController = null;
      if (episode === generation) report();
    }
  }

  function stop() {
    if (active) {
      const old = active;
      active = null;
      try { old.stop(); } catch {}
    }
    phase = enabled ? 'armed' : supported ? 'off' : 'unsupported';
    report();
  }

  async function enable() {
    if (!supported) return false;
    const episode = ++generation;
    try {
      context ||= new Context();
      await context.resume();
      if (episode !== generation) return false;
      enabled = context.state === 'running';
      if (!enabled) throw new Error('Audio blocked');
      error = '';
      phase = active ? 'playing' : 'armed';
      report();
      if (soundUrl && !buffer) await loadSound(episode);
      return episode === generation && enabled;
    } catch {
      if (episode !== generation) return false;
      enabled = false;
      phase = 'error';
      error = '警報音を開始できません。警報音テストで再試行できます。';
      report();
      return false;
    }
  }

  function disable() {
    generation++;
    loadController?.abort();
    loadController = null;
    if (assetPhase === 'loading') assetPhase = buffer ? 'ready' : 'unloaded';
    enabled = false;
    stop();
  }

  function play({ onComplete = () => {}, kind = 'eew' } = {}) {
    if (!enabled || context?.state !== 'running') return false;
    stop();
    const useFile = kind !== 'tsunami' && Boolean(buffer);
    let tone, gain, duration = 3.2;
    try {
      tone = useFile ? context.createBufferSource() : context.createOscillator();
      gain = context.createGain();
      const start = context.currentTime + 0.02;
      tone.connect(gain);
      gain.connect(context.destination);
      if (useFile) {
        tone.buffer = buffer;
        tone.loop = false;
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(0.20, start + Math.min(0.01, buffer.duration / 4));
        gain.gain.setValueAtTime(0.20, start + Math.max(buffer.duration / 2, buffer.duration - 0.02));
        gain.gain.linearRampToValueAtTime(0, start + buffer.duration);
      } else if (kind === 'tsunami') {
        duration = scheduleTsunamiTone(tone, gain, start);
      } else {
        tone.type = 'square';
        // Alternating high/low pulses with brief gaps and smooth attack/release.
        for (let group = 0; group < 4; group++) {
          for (let pulse = 0; pulse < 4; pulse++) {
            const at = start + group * 0.8 + pulse * 0.16;
            tone.frequency.setValueAtTime(pulse % 2 === 0 ? 1320 : 880, at);
            gain.gain.setValueAtTime(0, at);
            gain.gain.linearRampToValueAtTime(0.10, at + 0.008);
            gain.gain.setValueAtTime(0.10, at + 0.075);
            gain.gain.linearRampToValueAtTime(0, at + 0.13);
          }
        }
      }
      active = tone; activeKind = kind;
      tone.onended = () => {
        tone.disconnect(); gain.disconnect();
        if (active === tone) {
          active = null;
          phase = enabled ? 'armed' : 'off';
          report();
          onComplete();
        }
      };
      tone.start(start);
      if (!useFile) tone.stop(start + duration);
      played++;
      phase = 'playing';
      report();
      return true;
    } catch {
      stop();
      try { tone?.disconnect(); } catch {}
      try { gain?.disconnect(); } catch {}
      if (useFile) {
        buffer = null;
        assetPhase = 'error';
        assetWarning = '警報音ファイルを再生できません。既存の警報音を使用します。';
        return play({ onComplete, kind });
      }
      enabled = false;
      phase = 'error';
      error = '警報音の再生に失敗しました。';
      report();
      return false;
    }
  }
  report();
  return { enable, disable, play, stop };
}

export function createAlarmAnnouncer({ alarm, speech }) {
  let pending = null, deferredText = '', pendingSignal = null, playingSignal = false;
  function finishSpeech() {
    const latest = pending; pending = null;
    if (latest !== null) speech.say(`緊急地震速報です。強い揺れに警戒してください。${latest}`,
      { interrupt: true, combineOpeningSentences: true });
    else if (deferredText) speech.say(deferredText, { interrupt: true });
    deferredText = ''; speech.release();
  }
  function playSignal() {
    if (!pendingSignal?.isCurrent()) { pendingSignal?.onStatus('cancelled'); pendingSignal = null; finishSpeech(); return false; }
    const item = pendingSignal;
    playingSignal = true;
    if (alarm.play({ kind: 'tsunami', onComplete() {
      playingSignal = false; pendingSignal = null; item.onStatus('complete'); finishSpeech();
    } })) { speech.hold(); item.onStatus('playing'); return true; }
    playingSignal = false; pendingSignal = null; item.onStatus('blocked'); finishSpeech(); return false;
  }
  function signal({ isCurrent = () => true, onStatus = () => {} } = {}) {
    if (!isCurrent()) return false;
    pendingSignal = { isCurrent, onStatus };
    if (pending !== null || playingSignal) { onStatus('queued'); return true; }
    return playSignal();
  }
  function cancelSignal() {
    pendingSignal?.onStatus('cancelled'); pendingSignal = null;
    if (playingSignal) { playingSignal = false; alarm.stop(); finishSpeech(); }
  }
  function announce(text = '', { sound = false } = {}) {
    if (sound) {
      speech.hold(); pending = text;
      if (playingSignal) pendingSignal?.onStatus('queued');
      playingSignal = false;
      // An EEW sound takes priority; an interrupted tsunami notification is
      // resumed after the latest EEW sound, before releasing queued speech.
      if (alarm.play({ onComplete() {
        if (pendingSignal) playSignal(); else finishSpeech();
      } })) return true;
      pending = null;
      if (pendingSignal) playSignal(); else speech.release();
    } else if (pending !== null) { pending = text; return true; }
    else if (playingSignal) { deferredText = text; return true; }
    return speech.say(text, { interrupt: true });
  }
  function cancel({ all = false } = {}) {
    if (pending !== null) { pending = null; speech.stop(); }
    if (all) { pendingSignal?.onStatus('cancelled'); pendingSignal = null; playingSignal = false; deferredText = ''; }
    if (playingSignal) return;
    alarm.stop();
    if (pendingSignal) playSignal(); else speech.release();
  }
  return { announce, cancel, signal, cancelSignal };
}
