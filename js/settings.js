const STORAGE_KEY = 'qwDisplayAudioSettings';
const OWNED_KEYS = [STORAGE_KEY, 'qwSpeechVoice', 'qwPreferVoicevox', 'qwVoicevoxPort', 'qwLocationEnabled'];
function clean(value) {
  if (!value || value.version !== 1 || !['intensity', 'acceleration'].includes(value.metric)
      || !['all', 'K-NET', 'KiK-net'].includes(value.network)
      || typeof value.alarm !== 'boolean' || typeof value.speech !== 'boolean') throw new Error('Invalid settings');
  return { version: 1, metric: value.metric, network: value.network, alarm: value.alarm, speech: value.speech };
}

export function createSettingsStore({ environment = window, onStatus = () => {} } = {}) {
  return {
    load() {
      try {
        const raw = environment.localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const saved = clean(JSON.parse(raw));
        onStatus('loaded', '保存した表示・音声設定を読み込みました');
        return saved;
      } catch {
        onStatus('error', '保存した設定を読み込めません。標準設定で起動します');
        return null;
      }
    },
    save(value) {
      try {
        environment.localStorage.setItem(STORAGE_KEY, JSON.stringify(clean({ ...value, version: 1 })));
        onStatus('saved', '表示・音声設定をこのブラウザーに保存しました');
        return true;
      } catch {
        onStatus('error', '設定を保存できません。ブラウザーの保存領域を確認してください');
        return false;
      }
    },
    clear() {
      try {
        for (const key of OWNED_KEYS) environment.localStorage.removeItem(key);
        onStatus('cleared', '保存した設定を削除しました。現在の動作は維持します');
        return true;
      } catch {
        onStatus('error', '保存した設定を削除できません');
        return false;
      }
    }
  };
}

export function mountSettingsControls({
  document = window.document, store, saved, readCurrent, restoreAudio, onStatus = () => {}
}) {
  const $ = id => document.getElementById(id);
  let pending = { alarm: Boolean(saved?.alarm), speech: Boolean(saved?.speech) }, busy = false;
  function update() {
    const waiting = pending.alarm || pending.speech;
    $('settingsResumeNotice').hidden = !waiting;
    $('settingsResumeAudio').disabled = busy;
  }
  $('settingsSave').addEventListener('click', () => {
    const current = readCurrent();
    store.save({ ...current, alarm: current.alarm || pending.alarm, speech: current.speech || pending.speech });
  });
  $('settingsClear').addEventListener('click', () => {
    if (store.clear()) { pending = { alarm: false, speech: false }; update(); }
  });
  $('settingsResumeAudio').addEventListener('click', async () => {
    if (busy || !(pending.alarm || pending.speech)) return;
    busy = true; update();
    const requested = { ...pending };
    try {
      const restored = await restoreAudio(requested);
      for (const key of ['alarm', 'speech']) if (requested[key] && restored[key]) pending[key] = false;
      onStatus(pending.alarm || pending.speech ? 'error' : 'restored',
        pending.alarm || pending.speech ? '音声ONを復元できません。設定内で再試行してください' : '保存した音声ONを復元しました');
    } catch { onStatus('error', '音声ONを復元できません。設定内で再試行してください'); }
    finally { busy = false; update(); }
  });
  update();
  return {
    audioChanged(kind) { if (Object.hasOwn(pending, kind)) { pending[kind] = false; update(); } }
  };
}
