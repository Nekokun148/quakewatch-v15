import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { EPICENTER_ZOOM, mountMapZoom } from '../js/map-zoom.js';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

function harness({ zoom = 5.5, epicenter = null } = {}) {
  const steps = [], added = [], frames = [], state = { epicenter };
  const element = tag => ({ tag, children: [], attributes: {}, append(child) { this.children.push(child); },
    setAttribute(name, value) { this.attributes[name] = value; }, addEventListener(type, run) { this[type] = run; } });
  const events = [];
  const fire = name => { for (const event of events.filter(item => item.name === name)) { if (event.once) events.splice(events.indexOf(event), 1); event.run(); } };
  const map = { on: (name, run) => events.push({ name, run }), once: (name, run) => events.push({ name, run, once: true }), getZoom: () => zoom, setMaxBounds: value => steps.push(['limits', value]), setView: (...args) => steps.push(['view', ...args]) };
  const control = options => ({ options, addTo() { added.push(this.onAdd ? this.onAdd() : options); } });
  const guarded = [];
  const L = { control: Object.assign(control, { zoom: control }), DomEvent: { disableClickPropagation: bar => guarded.push(bar) } };
  const zooming = mountMapZoom({ map, L, document: { createElement: element }, showJapan: () => steps.push(['japan']),
    getEpicenter: () => state.epicenter, beforeMove: () => steps.push(['close']), nextFrame: run => frames.push(run) });
  const [japan, quake] = added[1].children;
  return { fire, frame: () => { for (const run of frames.splice(0)) run(); }, steps, added, state, guarded, zooming, japan, quake };
}

test('the map has + and - with Japanese names, then the whole country and the epicenter', () => {
  const h = harness();
  assert.deepEqual([h.added[0].zoomInTitle, h.added[0].zoomOutTitle], ['拡大', '縮小']);
  assert.deepEqual([h.japan, h.quake].map(button => [button.type, button.textContent, button.attributes['aria-label']]),
    [['button', '全国', '日本全国を表示'], ['button', '震源', '地図に表示中の震源を拡大']]);
  assert.deepEqual(h.guarded, [h.added[1]], 'presses must not reach the map underneath');
  h.japan.click();
  assert.deepEqual(h.steps, [['close'], ['japan']]);
});

test('the epicenter button works only while the map shows one, and never zooms out', () => {
  const h = harness();
  assert.equal(h.quake.disabled, true);
  h.quake.click();
  assert.deepEqual(h.steps, [['close']]);
  h.state.epicenter = { lat: 38.1, lng: 142.9 };
  h.zooming.update();
  assert.equal(h.quake.disabled, false);
  h.quake.click();
  assert.deepEqual(h.steps.slice(1), [['close'], ['limits', null], ['view', [38.1, 142.9], EPICENTER_ZOOM]]);
  h.state.epicenter = null;
  h.zooming.update();
  assert.equal(h.quake.disabled, true);
  const near = harness({ zoom: 11, epicenter: { lat: 35, lng: 139 } });
  near.quake.click();
  assert.deepEqual(near.steps.at(-1), ['view', [35, 139], 11]);
});

test('a view asked for during a zoom animation is set again when the animation ends', async () => {
  const h = harness({ epicenter: { lat: 38, lng: 142 } }), views = () => h.steps.filter(step => step[0] !== 'close');
  h.fire('zoomstart');
  h.japan.click();
  assert.deepEqual(views(), [['japan']]);
  h.fire('zoomend');
  assert.deepEqual(views(), [['japan'], ['japan']]);
  h.japan.click(); h.frame();
  h.fire('zoomstart'); h.fire('zoomend');
  assert.equal(views().length, 3, 'once per press, and never again after later zooms');
  // A zoom asked for just before the press starts only with the next frame.
  h.japan.click(); h.fire('zoomstart'); h.frame(); h.fire('zoomend');
  assert.equal(views().length, 5);
  // Only the latest wish counts.
  h.fire('zoomstart'); h.quake.click(); h.japan.click(); h.fire('zoomend');
  assert.deepEqual(views().slice(-2).map(step => step[0]), ['japan', 'japan']);
  // A live warning that arrives in that quarter second still moves the map.
  const app = await read('js/app.js'), moves = [], retries = [];
  const context = vm.createContext({ preserveMapView: false, state: { mapZoom: { retry: action => retries.push(action) } },
    moveToEpicenter: (...args) => { moves.push(args); return true; } });
  vm.runInContext(app.slice(app.indexOf('function focusEarthquake('), app.indexOf('// Lets a host app')), context);
  context.focusEarthquake('report', 'position', { silent: false });
  retries[0]();
  assert.deepEqual(JSON.parse(JSON.stringify(moves)), [['report', 'position', { silent: false }], ['report', 'position', { manual: true }]]);
});

test('a view chosen by hand survives a resize, but fitting Japan does not count as one', async () => {
  const app = await read('js/app.js');
  const chosen = app.match(/\.on\('zoomend dragend', \(\) => \{([^\n]+)\}\);/)[1];
  const resize = app.match(/\.on\('resize', \(\) => \{([^\n]+)\}\);/)[1];
  const bounds = { extend() { return this; } };
  let fits = 0;
  // Leaflet reports the end of an unanimated zoom before fitBounds returns.
  const map = { setMaxBounds() {}, invalidateSize() {}, getBounds: () => bounds, fitBounds() { fits++; vm.runInContext(chosen, context); } };
  const context = vm.createContext({ preserveMapView: true, state: { leafletMap: map }, $: () => ({ hidden: false }),
    MAP_BOUNDS: { north: 46.8, south: 24, west: 122, east: 149.6 }, document: { querySelector: () => ({ offsetHeight: 16, style: { setProperty() {} } }) } });
  vm.runInContext(app.slice(app.indexOf('function fitJapanView('), app.indexOf('function loadMap(')), context);
  context.fitJapanView();
  assert.equal(context.preserveMapView, false);
  vm.runInContext(resize, context);
  assert.equal(fits, 2);
  vm.runInContext(chosen, context);
  vm.runInContext(resize, context);
  assert.equal(fits, 2);
});

test('the epicenter button follows the marker on the map and the new file is published', async () => {
  const [app, sw, build] = await Promise.all(['js/app.js', 'sw.js', 'scripts/build.mjs'].map(read));
  assert.match(app, /if \(kind === 'quake' \|\| kind === 'eew'\) \{\s*state\.epicenter = pos \|\| null;\s*state\.mapZoom\?\.update\(\);/);
  assert.match(app, /zoomControl: false/);
  assert.ok(sw.includes("'./js/map-zoom.js'") && build.includes("'js/map-zoom.js'"));
});
