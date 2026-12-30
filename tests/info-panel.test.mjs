import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mountInfoPanel } from '../js/info-panel.js';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

function page({ fullscreenEnabled = true } = {}) {
  const elements = {}, timers = [], documentHandlers = {};
  const make = id => {
    const handlers = {}, element = {
      id, dataset: {}, attributes: {}, hidden: true, textContent: '', scrollTop: 0, top: 0, children: [], focused: 0,
      setAttribute(name, value) { element.attributes[name] = value; },
      addEventListener(type, handler) { handlers[type] = handler; },
      append(...items) { element.children.push(...items.map(item => item.id)); },
      getBoundingClientRect: () => ({ top: element.top }),
      focus() { element.focused++; },
      fire(type, event = {}) { event.preventDefault ||= () => { event.defaultPrevented = true; }; handlers[type]?.(event); return event; }
    };
    return element;
  };
  const document = {
    fullscreenEnabled, fullscreenElement: null, documentElement: make('html'),
    getElementById: id => (elements[id] ||= make(id)),
    addEventListener: (type, handler) => { documentHandlers[type] = handler; }
  };
  const environment = { setTimeout: (run, delay) => timers.push({ run, delay }), clearTimeout: id => { if (id) timers[id - 1].cleared = true; } };
  const panel = mountInfoPanel({ document, environment });
  return { $: document.getElementById, panel, timers, document, documentHandlers };
}

test('the panel starts closed, opens and closes from its handle, and Escape returns to the handle', () => {
  const { $ } = page();
  assert.equal($('infoPanel').dataset.open, 'false');
  assert.equal($('panelToggle').attributes['aria-expanded'], 'false');
  $('panelToggle').fire('click');
  assert.equal($('infoPanel').dataset.open, 'true');
  assert.equal($('panelToggle').attributes['aria-expanded'], 'true');
  assert.equal($('infoPanel').fire('keydown', { key: 'Escape', defaultPrevented: true }).defaultPrevented, true);
  assert.equal($('infoPanel').dataset.open, 'true', 'Escape that closed the settings must not also close the panel');
  $('infoPanel').fire('keydown', { key: 'Escape' });
  assert.equal($('infoPanel').dataset.open, 'false');
  assert.equal($('panelToggle').focused, 1);
  assert.ok(!$('infoPanel').fire('keydown', { key: 'Escape' }).defaultPrevented);
});

test('connection state, sound on or off, voice fallback and the restore-sound notice stay on the map', () => {
  assert.deepEqual(page().$('mapOverlay').children.sort(), ['audioSummary', 'settingsResumeNotice', 'speechFallback', 'status']);
});

test('a live warning stays on the map for three minutes after its latest report and opens its card', () => {
  const { $, panel, timers } = page();
  const alert = { stage: '警報・第1報', title: '日向灘 / 予想最大震度 5強', detail: '1地域' };
  panel.showAlert(alert);
  assert.equal($('mapAlert').hidden, false);
  assert.equal($('mapAlertTitle').textContent, alert.title);
  panel.showAlert({ ...alert, stage: '警報・第2報' });
  assert.deepEqual(timers.map(timer => [timer.delay, Boolean(timer.cleared)]), [[180000, true], [180000, false]]);
  assert.equal($('mapAlertStage').textContent, '警報・第2報');
  $('infoPanelBody').top = 0; $('eewCard').top = 410;
  $('mapAlert').fire('click');
  assert.equal($('infoPanel').dataset.open, 'true');
  assert.equal($('infoPanelBody').scrollTop, 400);
  timers[1].run();
  assert.equal($('mapAlert').hidden, true);
});

test('the tsunami banner opens its card in the panel instead of jumping to an anchor', () => {
  const { $ } = page();
  $('tsunamiCard').top = 60;
  assert.equal($('tsunamiBanner').fire('click').defaultPrevented, true);
  assert.equal($('infoPanel').dataset.open, 'true');
  assert.equal($('infoPanelBody').scrollTop, 50);
});

test('the full-screen button appears only where the browser allows it', async () => {
  assert.equal(page({ fullscreenEnabled: false }).$('fullscreenToggle').hidden, true);
  const { $, document, documentHandlers } = page();
  assert.equal($('fullscreenToggle').hidden, false);
  let requests = 0, exits = 0;
  document.documentElement.requestFullscreen = async () => { requests++; };
  document.exitFullscreen = async () => { exits++; };
  $('fullscreenToggle').fire('click');
  document.fullscreenElement = document.documentElement; documentHandlers.fullscreenchange();
  assert.equal($('fullscreenToggle').attributes['aria-pressed'], 'true');
  $('fullscreenToggle').fire('click');
  assert.deepEqual([requests, exits], [1, 1]);
});

test('only live, real warnings reach the map, and map actions uncover it', async () => {
  const [app, html, css, sw, build] = await Promise.all(['js/app.js', 'index.html', 'css/style.css', 'sw.js', 'scripts/build.mjs'].map(read));
  const eew = app.slice(app.indexOf('function handleEEW('), app.indexOf('function handleUserSensing('));
  const shown = eew.slice(eew.indexOf('if (info.time >= state.bannerTime && !d.unmatchedCancel && !info.training) {'), eew.indexOf("if (info.cancelled) {"));
  assert.match(shown, /if \(!options\.silent\) \{\s*state\.panel\?\.showAlert\(/);
  assert.equal(app.split('showAlert(').length, 2);
  assert.match(app, /if \(!lightView\) state\.panel = mountInfoPanel\(\);/);
  assert.match(app.slice(app.indexOf('enterView(points')), /^[^}]*state\.panel\.close\(\);/);
  for (const id of ['mapAlert', 'tsunamiBanner', 'strongMonitor']) {
    assert.ok(html.indexOf(`id="${id}"`) > html.indexOf('id="mapOverlay"') && html.indexOf(`id="${id}"`) < html.indexOf('id="infoPanel"'), id);
  }
  for (const id of ['settingsPanel', 'tsunamiCard', 'eewCard', 'quakeCard', 'observationCard', 'quakeHistory', 'mapSource', 'mapLegend']) {
    assert.ok(html.indexOf(`id="${id}"`) > html.indexOf('id="infoPanelBody"'), id);
  }
  // A closed panel must not trap keyboard focus, and the light view shows the same content as a normal page.
  assert.match(css, /\.info-panel-body \{[^}]*visibility: hidden;/);
  assert.match(css, /\[data-qw-view="light"\] :is\(\.info-panel, \.info-panel-body\) \{[^}]*position: static;[^}]*visibility: visible;/);
  assert.ok(sw.includes("'./js/info-panel.js'") && build.includes("'js/info-panel.js'"));
});
