import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { PUBLIC_FILES } from '../scripts/build.mjs';
const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('observation colors, hypocenters and P/S circles share one visible integrated map without an external frame', () => {
  assert.equal((html.match(/id="map"/g) || []).length, 1);
  for (const id of ['monitorDisplay', 'monitorTabs', 'monitorCaption', 'mapSource', 'mapLegend']) {
    const opening = html.match(new RegExp('<[^>]+id="' + id + '"[^>]*>'))[0];
    assert.doesNotMatch(opening, /\bhidden\b/);
  }
  assert.match(html, /id="wavePrediction"/);
  assert.match(html, /https:\/\/eqdata\.sakura\.ne\.jp\/kyoshin\//);
  assert.doesNotMatch(html, /<iframe|id="monitor24h|id="monitorSource"/);
  assert.doesNotMatch(app, /mountMonitorView|monitor24h|qwMonitorView/);
  assert.equal(PUBLIC_FILES.includes('js/monitor-view.js'), false);
});

test('startup always resumes integrated observations despite a previously saved Sakura view', () => {
  const calls = [], document = { body: { dataset: {} } };
  const start = app.indexOf("document.body.dataset.qwMapView = 'unified';");
  assert.ok(start > 0 && start < app.indexOf('if (autoLocation)'));
  vm.runInNewContext(app.slice(start, app.indexOf('settingsControls = mountSettingsControls(', start)), {
    document, selectMonitorMetric: metric => calls.push(metric),
    savedSettings: { metric: 'acceleration' },
    localStorage: { getItem() { assert.fail('obsolete view preference'); } }
  });
  assert.deepEqual(calls, ['acceleration']);
  assert.equal(document.body.dataset.qwMonitorSource, 'unified');
});

test('metric switches reset old colors and timestamps, start once, and retain the correct visible legend', () => {
  const elements = new Map(), starts = []; let resets = 0;
  const context = vm.createContext({ monitorMetric: undefined,
    monitorTabs: [['viewIntensity', 'intensity'], ['viewAcceleration', 'acceleration']],
    $: id => { if (!elements.has(id)) elements.set(id, { attributes: {}, setAttribute(k,v) { this.attributes[k]=v; }, removeAttribute(k) { delete this.attributes[k]; } }); return elements.get(id); },
    document: { body: { dataset: { qwMonitorTime: 'OLD-TEST-ONLY' } } },
    monitorObservation: {}, resetMonitorColors() { resets++; }, monitorChanges: { reset() {} },
    strongMotion: { start: metric => starts.push(metric) }
  });
  const start = app.indexOf('function selectMonitorMetric(');
  vm.runInContext(app.slice(start, app.indexOf('for (const [id, metric]', start)), context);
  context.selectMonitorMetric('intensity'); context.selectMonitorMetric('intensity');
  assert.deepEqual(starts, ['intensity']); assert.equal(resets, 1);
  assert.equal(context.monitorObservation, null);
  assert.equal(context.document.body.dataset.qwMonitorTime, undefined);
  context.selectMonitorMetric('acceleration');
  assert.deepEqual(starts, ['intensity', 'acceleration']);
  assert.equal(elements.get('viewAcceleration').attributes['aria-selected'], 'true');
  assert.equal(elements.get('monitorDisplay').attributes['aria-labelledby'], 'viewAcceleration');
  assert.match(elements.get('monitorTitle').textContent, /最大加速度/);
});

test('keyboard navigation switches the real integrated metric and moves focus to its selected tab', () => {
  const handlers = new Map(), focused = [], selected = [];
  const tabs = [['viewIntensity', 'intensity'], ['viewAcceleration', 'acceleration']];
  const start = app.indexOf('for (const [id, metric] of monitorTabs)');
  vm.runInNewContext(app.slice(start, app.indexOf('window.__quakeWatchV15', start)), {
    monitorTabs: tabs, selectMonitorMetric: mode => selected.push(mode),
    $: id => ({ addEventListener: (type,fn) => handlers.set(id+'/'+type,fn), focus: () => focused.push(id) })
  });
  let prevented = 0;
  handlers.get('viewIntensity/keydown')({ key: 'ArrowRight', preventDefault() { prevented++; } });
  handlers.get('viewAcceleration/keydown')({ key: 'Home', preventDefault() { prevented++; } });
  handlers.get('viewIntensity/keydown')({ key: 'Tab', preventDefault() { assert.fail('Tab'); } });
  assert.deepEqual(selected, ['acceleration','intensity']);
  assert.deepEqual(focused, ['viewAcceleration','viewIntensity']); assert.equal(prevented, 2);
});

test('automatic and manual epicenter focus preserve the visible map without switching off observations', () => {
  const context = vm.createContext({ preserveMapView: false, moveToEpicenter: () => true, state: {} });
  const start = app.indexOf('function focusEarthquake(');
  vm.runInContext(app.slice(start, app.indexOf('function showToast(',start)),context);
  context.focusEarthquake({}, {}, {}); assert.equal(context.preserveMapView, true);
  context.preserveMapView = false;
  context.focusEarthquake({}, {}, { manual:true }); assert.equal(context.preserveMapView, true);
  context.preserveMapView = false; context.moveToEpicenter = () => false;
  context.focusEarthquake({}, null, {}); assert.equal(context.preserveMapView, false);
});
