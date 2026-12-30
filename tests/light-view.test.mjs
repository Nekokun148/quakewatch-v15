import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const [app, html, css] = await Promise.all(['js/app.js', 'index.html', 'css/style.css'].map(read));

function startup(search) {
  const link = { href: '?view=light', textContent: '軽量表示に切り替える' }, document = { body: { dataset: {} } };
  const start = app.indexOf('const pageOptions ='), end = app.indexOf('const settingsStatus =');
  assert.ok(start > 0 && start < end);
  const context = { URLSearchParams, location: { search }, document, $: id => (assert.equal(id, 'viewSwitch'), link) };
  vm.runInNewContext(app.slice(start, end) + '\nthis.light = lightView;', context);
  return { light: context.light, view: document.body.dataset.qwView, app: document.body.dataset.qwApp, link };
}

test('only an explicit view=light opens the light view, and its link returns to the map', () => {
  for (const search of ['', '?view=', '?view=full', '?light=1', '?view=LIGHT']) {
    const page = startup(search);
    assert.equal(page.light, false); assert.equal(page.view, 'full'); assert.equal(page.app, 'false'); assert.equal(page.link.href, '?view=light');
  }
  const page = startup('?view=light');
  assert.equal(page.light, true); assert.equal(page.view, 'light');
  assert.equal(page.link.href, './'); assert.match(page.link.textContent, /通常表示/);
  assert.equal(page.app, 'false');
  const app = startup('?app=1'); assert.equal(app.light, true); assert.equal(app.app, 'true');
});

test('the light view skips the map, monitor images and location but not the alert feeds', () => {
  assert.match(app, /if \(!lightView\) loadMap\(\);/);
  assert.match(app, /if \(!lightView\) monitorMappingReady = loadMonitorMapping\(\)/);
  assert.match(app, /if \(lightView\) strongMotion\.start = \(\) => \{\};/);
  assert.match(app, /if \(lightView\) autoLocation = false;\s*if \(autoLocation\) locationControl\.start\(\);/);
  const uses = app.split(/\r?\n/).filter(line => /\blightView\b/.test(line));
  assert.match(app, /if \(!lightView\) state\.replay = mountQuakeReplay\(/);
  assert.equal(uses.length, 9);
  assert.ok(uses.every(line => !/alarm|speech|wolfx|ydits|dmdata|observationFeed|hazards/i.test(line)));
});

test('the light view hides only map-related parts and explains itself in settings', () => {
  assert.match(html, /<a id="viewSwitch" href="\?view=light">軽量表示に切り替える<\/a>/);
  const hidden = css.match(/\[data-qw-view="light"\] :is\(([^)]*)\)/)[1];
  for (const id of ['eewCard', 'quakeCard', 'tsunamiCard', 'hero-card', 'settingsPanel']) assert.doesNotMatch(hidden, new RegExp('[#.]' + id + '\\b'));
  assert.match(hidden, /\.map-panel/); assert.match(hidden, /#eewWaveStatus/);
});
