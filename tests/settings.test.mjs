import test from 'node:test';
import assert from 'node:assert/strict';
import { createSettingsStore, mountSettingsControls } from '../js/settings.js';
const fixture = () => ({ metric: 'acceleration', network: 'KiK-net', alarm: true, speech: true });
function storageHarness() {
  const entries = new Map(), statuses = [];
  const environment = { localStorage: {
    getItem: key => entries.get(key) || null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key)
  } };
  const store = createSettingsStore({ environment, onStatus: (...args) => statuses.push(args) });
  return { store, entries, statuses, environment };
}
function controls({ saved = { alarm: true, speech: true }, restoreAudio = async () => ({ alarm: true, speech: true }) } = {}) {
  const elements = new Map(), stored = [], statuses = [];
  let clearResult = true;
  const document = { getElementById(id) {
    if (!elements.has(id)) elements.set(id, { handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; } });
    return elements.get(id);
  } };
  const ui = mountSettingsControls({ document, saved, restoreAudio,
    store: { save: value => stored.push(value), clear: () => clearResult },
    readCurrent: () => ({ ...fixture(), alarm: false, speech: false }),
    onStatus: (...args) => statuses.push(args)
  });
  return { ui, elements, stored, statuses, failClear: () => { clearResult = false; },
    click: id => elements.get(id).handlers.click() };
}
test('settings save a typed allowlist and restore without retaining extra fields', () => {
  const h = storageHarness(); assert.equal(h.store.load(), null);
  assert.equal(h.store.save({ ...fixture(), unknown: 'TEST-ONLY', consent: true }), true);
  assert.deepEqual(h.store.load(), { version: 1, ...fixture() });
  assert.equal([...h.entries.values()][0].includes('TEST-ONLY'), false);
  assert.equal(h.statuses.at(-1)[0], 'loaded');
});
test('invalid settings and unavailable storage do not prevent startup or falsely report success', () => {
  const h = storageHarness();
  h.entries.set('qwDisplayAudioSettings', '{');
  assert.equal(h.store.load(), null); assert.equal(h.statuses.at(-1)[0], 'error');
  for (const bad of [{ metric: 'invalid' }, { network: 'invalid' }, { alarm: 'true' }, { speech: null }]) {
    assert.equal(h.store.save({ ...fixture(), ...bad }), false);
  }
  const failed = createSettingsStore({ environment: { get localStorage() { throw new Error('TEST blocked'); } } });
  assert.equal(failed.load(), null); assert.equal(failed.save(fixture()), false); assert.equal(failed.clear(), false);
});
test('clearing settings only removes the app preferences owned by this feature', () => {
  const h = storageHarness();
  for (const key of ['qwDisplayAudioSettings','qwSpeechVoice','qwPreferVoicevox','qwVoicevoxPort','qwLocationEnabled','other-feature']) h.entries.set(key, 'TEST-ONLY');
  assert.equal(h.store.clear(), true);
  assert.deepEqual([...h.entries.keys()], ['other-feature']);
});
test('saved audio ON waits for an explicit gesture and restores only once', async () => {
  const requested = [], h = controls({ restoreAudio: async value => { requested.push(value); return value; } });
  assert.equal(h.elements.get('settingsResumeNotice').hidden, false); assert.equal(requested.length, 0);
  h.click('settingsSave'); assert.equal(h.stored[0].alarm, true); assert.equal(h.stored[0].speech, true);
  await h.click('settingsResumeAudio'); await h.click('settingsResumeAudio');
  assert.equal(requested.length, 1);
  assert.equal(h.elements.get('settingsResumeNotice').hidden, true);
  assert.equal(h.statuses.at(-1)[0], 'restored');
});
test('manual audio choices supersede pending restoration and clearing failure preserves the pending choice', () => {
  const h = controls();
  h.ui.audioChanged('alarm'); h.click('settingsSave');
  assert.equal(h.stored[0].alarm, false); assert.equal(h.stored[0].speech, true);
  h.failClear(); h.click('settingsClear'); assert.equal(h.elements.get('settingsResumeNotice').hidden, false);
  h.ui.audioChanged('speech'); assert.equal(h.elements.get('settingsResumeNotice').hidden, true);
});
test('restore failures remain actionable and duplicate gestures cannot overlap', async () => {
  let finish, calls = 0;
  const h = controls({ restoreAudio: () => { calls++; return new Promise(resolve => { finish = resolve; }); } });
  const pending = h.click('settingsResumeAudio'); await h.click('settingsResumeAudio');
  assert.equal(calls, 1); assert.equal(h.elements.get('settingsResumeAudio').disabled, true);
  finish({ alarm: false, speech: true }); await pending;
  assert.equal(h.elements.get('settingsResumeNotice').hidden, false);
  assert.equal(h.elements.get('settingsResumeAudio').disabled, false);
  assert.equal(h.statuses.at(-1)[0], 'error');
});
