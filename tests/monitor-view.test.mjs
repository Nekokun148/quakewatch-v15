import test from 'node:test';
import assert from 'node:assert/strict';
import { mountMonitorView, SAKURA_MONITOR_URL } from '../js/monitor-view.js';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

function harness({ saved, storageFails = false, hidden = false } = {}) {
  const elements = new Map(), events = new Map(), timers = new Map(), frames = [], writes = [];
  const calls = { sakura: 0, unified: 0 }; let id = 0;
  const element = () => ({ dataset: {}, style: {}, hidden: false, attributes: {}, events: new Map(),
    getBoundingClientRect() { return { width: 390, height: 600 }; },
    setAttribute(key, value) { this.attributes[key] = value; },
    addEventListener(key, fn) { this.events.set(key, fn); },
    removeEventListener(key) { this.events.delete(key); },
    replaceChildren(...children) { this.children = children; },
    children: [], remove() { this.removed = true; }
  });
  const document = { body: { dataset: {} }, hidden,
    getElementById(key) { if (!elements.has(key)) elements.set(key, element()); return elements.get(key); },
    createElement(tag) { assert.equal(tag, 'iframe'); const frame = element(); frames.push(frame); return frame; },
    addEventListener(key, fn) { events.set(key, fn); }, removeEventListener(key) { events.delete(key); }
  };
  const environment = { document, setTimeout(fn, delay) { timers.set(++id, { fn, delay }); return id; },
    clearTimeout(key) { timers.delete(key); },
    localStorage: { getItem() { if (storageFails) throw new Error('TEST unavailable'); return saved; },
      setItem(...args) { if (storageFails) throw new Error('TEST unavailable'); writes.push(args); } }
  };
  const view = mountMonitorView({ environment, onSakura() { calls.sakura++; }, onUnified() { calls.unified++; } });
  return { view, calls, document, elements, events, timers, frames, writes,
    change(source) { elements.get('monitorSource').value = source; elements.get('monitorSource').events.get('change')(); }
  };
}

test('24H is the default external view and an iframe load is never claimed to be live observations', () => {
  const h = harness(), frame = h.frames[0];
  assert.equal(h.view.source, 'sakura'); assert.deepEqual(h.calls, { sakura: 1, unified: 0 });
  assert.equal(frame.src, SAKURA_MONITOR_URL);
  assert.equal(frame.referrerPolicy, 'no-referrer');
  assert.equal(frame.attributes.sandbox, 'allow-scripts allow-same-origin');
  assert.match(frame.attributes.allow, /autoplay 'none'/);
  for (const key of ['monitorDisplay', 'monitorTabs', 'monitorCaption', 'mapSource', 'mapLegend']) assert.equal(h.elements.get(key).hidden, true);
  assert.equal(h.elements.get('monitor24hDisplay').hidden, false);
  frame.onload(); assert.equal(h.document.body.dataset.qwMonitor, 'external');
  assert.match(h.elements.get('monitorStatus').textContent, /画面内で確認/);
  assert.equal(h.document.body.dataset.qwLiveStations, undefined);
  assert.equal(h.timers.size, 0);
  h.view.select('sakura'); assert.equal(h.frames.length, 1);
  h.view.destroy();
});

test('switching to the integrated map unloads 24H, resumes only one monitor and preserves the selected view', () => {
  const h = harness(), old = h.frames[0], lateLoad = old.onload;
  h.change('unified');
  assert.equal(old.src, 'about:blank'); assert.equal(old.removed, true);
  assert.equal(old.onload, null); assert.equal(old.onerror, null); assert.equal(h.timers.size, 0);
  assert.equal(h.calls.unified, 1); assert.equal(h.elements.get('monitorDisplay').hidden, false);
  assert.equal(h.elements.get('monitor24hDisplay').hidden, true);
  assert.deepEqual(h.writes, [['qwMonitorView', 'unified']]);
  lateLoad(); assert.notEqual(h.document.body.dataset.qwMonitor, 'external');
  h.view.select('unified'); assert.equal(h.calls.unified, 1);
  h.change('sakura'); assert.equal(h.frames.length, 2); assert.equal(h.calls.sakura, 2);
  assert.throws(() => h.view.select('https://invalid.example/'));
  h.view.destroy(); assert.equal(h.events.size, 0); assert.equal(h.elements.get('monitorSource').events.size, 0);
});

test('hidden pages release the external frame and resume once; timeout/error do not create retry loops', () => {
  const h = harness(), old = h.frames[0], lateError = old.onerror;
  const timeout = [...h.timers.values()][0]; assert.equal(timeout.delay, 15000);
  timeout.fn(); assert.equal(h.document.body.dataset.qwMonitor, 'external-check'); assert.equal(h.frames.length, 1);
  h.document.hidden = true; h.events.get('visibilitychange')();
  assert.equal(old.removed, true); assert.equal(h.timers.size, 0);
  assert.equal(h.document.body.dataset.qwMonitor, 'external-paused');
  lateError(); assert.equal(h.document.body.dataset.qwMonitor, 'external-paused');
  h.document.hidden = false; h.events.get('visibilitychange')(); assert.equal(h.frames.length, 2);
  h.frames[1].onerror();
  assert.equal(h.document.body.dataset.qwMonitor, 'external-error');
  assert.equal(h.timers.size, 0); assert.equal(h.frames.length, 2);
  h.view.reload(); assert.equal(h.frames.length, 3);
  h.view.destroy();
});

test('saved integrated view, unavailable storage and initially hidden startup retain usable controls', () => {
  const saved = harness({ saved: 'unified' });
  assert.equal(saved.view.source, 'unified'); assert.equal(saved.frames.length, 0); assert.equal(saved.calls.unified, 1);
  saved.view.reload(); assert.equal(saved.frames.length, 0); saved.view.destroy();
  const blocked = harness({ storageFails: true });
  assert.equal(blocked.frames.length, 1);
  assert.doesNotThrow(() => blocked.change('unified')); blocked.view.destroy();
  const hidden = harness({ hidden: true });
  assert.equal(hidden.frames.length, 0); assert.equal(hidden.timers.size, 0);
  hidden.document.hidden = false; hidden.events.get('visibilitychange')();
  assert.equal(hidden.frames.length, 1); hidden.view.destroy();
});

test('live events retain 24H without duplicate image polling, while manual history focus reveals the integrated map', async () => {
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const calls = [], elements = new Map();
  const context = vm.createContext({
    monitorMetric: 'intensity', monitorTabs: [['viewIntensity', 'intensity'], ['viewAcceleration', 'acceleration']],
    monitorView: { source: 'sakura', select(source) { calls.push(source); this.source = source; context.selectMonitorMetric(context.monitorMetric, true); } },
    document: { body: { dataset: {} } }, resetMonitorColors() {}, monitorChanges: { reset() {} },
    monitorObservation: null, strongMotion: { start: metric => calls.push(metric) },
    $: id => { if (!elements.has(id)) elements.set(id, { setAttribute() {}, removeAttribute() {} }); return elements.get(id); },
    preserveMapView: false, moveToEpicenter: () => true
  });
  const start = app.indexOf('function selectMonitorMetric(');
  vm.runInContext(app.slice(start, app.indexOf('for (const [id, metric]', start)), context);
  context.selectMonitorMetric('intensity');
  assert.deepEqual(calls, []);
  const focus = app.indexOf('function focusEarthquake(');
  vm.runInContext(app.slice(focus, app.indexOf('function showToast(', focus)), context);
  context.focusEarthquake({}, {}, {});
  assert.equal(context.preserveMapView, true); assert.deepEqual(calls, []);
  assert.equal(context.monitorView.source, 'sakura');
  context.focusEarthquake({}, {}, { manual: true });
  assert.deepEqual(calls, ['unified', 'intensity']);
  context.selectMonitorMetric('intensity'); assert.equal(calls.length, 2);
  context.moveToEpicenter = () => false;
  const previous = calls.length; context.focusEarthquake({}, null, {});
  assert.equal(calls.length, previous);
});
