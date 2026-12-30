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
      prepend(...items) { element.children.unshift(...items.map(item => item.id)); },
      insertAdjacentHTML(place, html) { element.added = [place, html]; },
      getBoundingClientRect: () => ({ top: element.top }),
      focus() { element.focused++; },
      fire(type, event = {}) { event.preventDefault ||= () => { event.defaultPrevented = true; }; handlers[type]?.(event); return event; }
    };
    return element;
  };
  const document = {
    fullscreenEnabled, fullscreenElement: null, documentElement: make('html'),
    body: make('body'), getElementById: id => (elements[id] ||= make(id)), querySelector: selector => (elements[selector] ||= make(selector)),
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

test('the page is rebuilt around the map; warnings, connection and sound state stay on it', () => {
  const { $, document } = page();
  assert.equal(document.body.dataset.qwLayout, 'panel');
  assert.deepEqual($('mapOverlay').children, ['tsunamiBanner', 'strongMonitor', 'settingsResumeNotice', 'speechFallback', 'status', 'audioSummary']);
  assert.deepEqual($('infoPanelBody').children, ['.topbar', '.side-panel', '.map-controls']);
  assert.match($('map').added[1], /id="mapOverlay"[\s\S]*id="mapAlert"[^>]*hidden aria-live="assertive"/);
  assert.match(document.querySelector('.layout').added[1], /id="infoPanel"[\s\S]*id="panelToggle"[\s\S]*id="infoPanelBody"/);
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
  const app = await read('js/app.js');
  const eew = app.slice(app.indexOf('function handleEEW('), app.indexOf('function handleUserSensing('));
  const shown = eew.slice(eew.indexOf('if (info.time >= state.bannerTime && !d.unmatchedCancel && !info.training) {'), eew.indexOf("if (info.cancelled) {"));
  assert.match(shown, /if \(state\.panel && !options\.silent\) \{\s*state\.panel\.showAlert\(/);
  assert.equal(app.split('showAlert(').length, 2);
  assert.match(app.slice(app.indexOf('enterView(points')), /^[^}]*state\.panel\?\.close\(\);/);
});

test('the website keeps its own layout: only ?view=map, which the apps open, gets the panel', async () => {
  const [app, html, css, sw, build] = await Promise.all(['js/app.js', 'index.html', 'css/style.css', 'sw.js', 'scripts/build.mjs'].map(read));
  assert.equal(app.split('mountInfoPanel(').length, 2);
  assert.match(app, /if \(!lightView && pageOptions\.get\('view'\) === 'map'\) state\.panel = mountInfoPanel\(\);/);
  for (const text of ['mapOverlay', 'infoPanel', 'panelToggle', 'mapAlert', 'fullscreenToggle', 'view=map']) assert.ok(!html.includes(text), text);
  assert.ok(html.indexOf('class="topbar"') < html.indexOf('class="layout"') && html.indexOf('class="map-panel"') < html.indexOf('class="side-panel"'));
  // Every rule for the panel names its layout, so none can reach the website.
  const rules = css.replaceAll(/\/\*[\s\S]*?\*\//g, '').split('}').map(rule => rule.slice(0, rule.lastIndexOf('{')).split('{').at(-1).trim());
  const panel = rules.filter(rule => /info-panel|map-overlay|map-alert|panel-toggle|fullscreen-toggle/.test(rule));
  assert.ok(panel.length > 20);
  assert.deepEqual(panel.filter(rule => !rule.split(/,\s*(?![^()]*\))/).every(part => part.startsWith('[data-qw-layout="panel"] '))), []);
  // A closed panel must not trap keyboard focus.
  assert.match(css, /\.info-panel-body \{[^}]*visibility: hidden;/);
  assert.ok(sw.includes("'./js/info-panel.js'") && build.includes("'js/info-panel.js'"));
});
