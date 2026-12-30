import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mountQuakeReplay } from '../js/replay-ui.js';
import { createFramePlayer, imagePlan, wavePlan } from '../js/replay.js';
import { fetchQuakeDetail, jmaQuakeHistory } from '../js/observations.js';
import { waveDistances } from '../js/waves.js';
import { createStrongMotionController } from '../js/strong-motion.js';

const ORIGIN = '2026-12-30T15:38:00+09:00';
const epicenter = { lat: 43.4, lng: 146.1 };
const station = (code, lat, lng, scale) => ({ code, pref: '北海道', addr: `【模擬】${code}`, scale, isArea: false, latitude: lat, longitude: lng });
const report = (change = {}) => ({ id: 'jma-20261230153818-2026-12-30T15:42:01+09:00', code: 551,
  earthquake: { time: ORIGIN, maxScale: 30, hypocenter: { name: '【模擬】根室半島南東沖', latitude: 43.4, longitude: 146.1, depth: 50, magnitude: 4.1 } },
  points: [station('far', 42.98, 144.38, 10), station('near', 43.33, 145.59, 30)], ...change });
const settle = () => new Promise(resolve => setImmediate(resolve));

function harness({ detail = async value => value, now = Date.parse(ORIGIN) + 3600000 } = {}) {
  const elements = new Map(), calls = [], timers = new Map(), callbacks = [];
  const $ = id => {
    if (!elements.has(id)) elements.set(id, { id, dataset: {}, hidden: true, textContent: '', value: '', on: {}, option: {},
      addEventListener(type, handler) { this.on[type] = handler; }, querySelector() { return this.option; } });
    return elements.get(id);
  };
  const onMap = new Set();
  const group = name => ({ name, items: [], radius: 0, addTo(target) { target.items ? target.items.push(this) : onMap.add(this); return this; },
    remove() { onMap.delete(this); }, clearLayers() { this.items = []; }, setRadius(value) { this.radius = value; } });
  const map = { hasLayer: layer => onMap.has(layer), removeLayer: layer => onMap.delete(layer) };
  const live = [group('marker'), group('waves')];
  for (const layer of live) onMap.add(layer);
  let layer;
  const L = { layerGroup: () => { const made = group('group'); layer ||= made; return made; }, divIcon: options => options,
    marker: (at, options) => Object.assign(group('point'), { at, options }), circle: (at, options) => Object.assign(group('circle'), { at, options }) };
  let timer = 0, clock = 0;
  const environment = { requestAnimationFrame: run => { callbacks.push(run); return callbacks.length; }, cancelAnimationFrame() { callbacks.length = 0; },
    setTimeout: (run, ms) => { timers.set(++timer, { run, ms }); return timer; }, clearTimeout: id => timers.delete(id) };
  const realNow = Date.now; Date.now = () => now;
  const replay = mountQuakeReplay({ document: { getElementById: $ }, environment, getMap: () => map, getLeaflet: () => L, waveRenderer: () => 'svg', liveLayers: () => live,
    locate: h => h?.latitude == null ? null : { lat: h.latitude, lng: h.longitude }, loadDetail: detail, scaleText: value => String(value / 10),
    monitor: { pause: () => calls.push('pause'), resume: () => calls.push('resume'), load: async time => ({ time, observedAt: new Date(time).toISOString() }), paint: frame => calls.push(frame) },
    enterView: points => { calls.push(['view', points.length]); return () => calls.push('view back'); },
    announce: value => { calls.push(['say', value.earthquake.time]); return true; }, silence: () => calls.push('silence'), getLatest: () => null });
  return { replay, $, calls, live, onMap, timers, layer: () => layer, setNow: value => { now = value; },
    // Frames arrive at most one second apart, as in a visible browser tab.
    run(seconds) { for (let i = 0; i <= seconds; i++) { const step = callbacks.shift(); if (!step) return; step(clock); clock += 1000; } },
    close() { Date.now = realNow; } };
}

test('reported intensities appear in the order and at the time the displayed S circle reaches them', () => {
  const plan = wavePlan(report(), epicenter);
  assert.deepEqual(plan.points.map(point => point.code), ['near', 'far']);
  for (const point of plan.points) {
    const reached = waveDistances(0, point.arrival, 50).s;
    assert.ok(waveDistances(0, point.arrival - 1000, 50).s < reached && reached > 0);
  }
  assert.ok(plan.duration >= 60000 && plan.duration <= 600000);
  assert.equal(wavePlan(report(), null), null);
  assert.equal(wavePlan(report({ earthquake: {} }), epicenter), null);
  const unknown = report(); unknown.earthquake.hypocenter.depth = -1;
  assert.equal(wavePlan(unknown, epicenter).depth, null);
});

test('stored images start just before detection and are offered only while the source keeps them', () => {
  const reported = Date.parse(ORIGIN), minutes = value => reported + value * 60000;
  assert.equal(imagePlan(report(), minutes(60)).start, reported + 18000 - 30000);
  assert.equal(imagePlan(report({ id: 'dmdata-1' }), minutes(60)).start, reported - 30000);
  assert.equal(imagePlan(report({ id: 'jma-20261201000000-x' }), minutes(60)).start, reported - 30000);
  assert.equal(imagePlan(report(), minutes(60)).duration, 300000);
  assert.equal(imagePlan(report(), minutes(2)).duration, 120000 - 5000 + 12000);
  assert.equal(imagePlan(report(), minutes(181)), null);
  assert.equal(imagePlan(report(), reported + 20000), null);
});

test('a replay hides the live drawings, shows only reported values and returns to the live map', async () => {
  const h = harness();
  try {
    await h.replay.start(report());
    assert.equal(h.replay.active, true);
    assert.equal(h.$('replayPanel').hidden, false); assert.equal(h.$('monitorDisplay').dataset.replay, 'true');
    assert.ok(h.live.every(layer => !h.onMap.has(layer)));
    assert.match(h.$('replayTitle').textContent, /2026\/12\/30 15:38ごろ .*最大震度3 \/ M4\.1/);
    const [, s, p, points] = h.layer().items;
    assert.ok([s, p].every(ring => ring.options.renderer === 'svg' && ring.options.pane === 'wavePane'));
    h.run(5); assert.equal(points.items.length, 0); assert.ok(p.radius >= s.radius);
    h.run(200);
    assert.deepEqual(points.items.map(item => item.at), [[43.33, 145.59], [42.98, 144.38]]);
    assert.equal(h.$('replayPause').textContent, '最初から');
    h.$('replaySeek').value = '1'; h.$('replaySeek').on.change();
    assert.equal(points.items.length, 0);
    assert.equal([...h.timers.values()].filter(timer => timer.ms === 120000).length, 1, 'a finished replay returns to the live view by itself');
    h.$('replayStop').on.click();
    assert.equal(h.replay.active, false); assert.equal(h.$('replayPanel').hidden, true); assert.equal(h.$('monitorDisplay').dataset.replay, undefined);
    assert.ok(h.live.every(layer => h.onMap.has(layer))); assert.equal(h.timers.size, 0);
    assert.deepEqual(h.calls, ['pause', ['view', 3], ['say', ORIGIN], 'silence', 'view back', 'resume']);
  } finally { h.close(); }
});

test('live information ends a replay at once, and an early warning keeps the map live for three minutes', async () => {
  const h = harness();
  try {
    await h.replay.start(report());
    h.replay.interrupt({ hold: true });
    assert.equal(h.replay.active, false); assert.ok(h.live.every(layer => h.onMap.has(layer)));
    assert.match(h.$('replayMessage').textContent, /新しい情報を受信/);
    await h.replay.start(report());
    assert.equal(h.replay.active, false); assert.match(h.$('replayMessage').textContent, /緊急地震速報の直後/);
    h.setNow(Date.parse(ORIGIN) + 3600000 + 180001);
    await h.replay.start(report());
    assert.equal(h.replay.active, true);
  } finally { h.close(); }
  let release;
  const waiting = harness({ detail: () => new Promise(resolve => { release = resolve; }) });
  try {
    const started = waiting.replay.start(report());
    waiting.replay.interrupt();
    release(report()); await started;
    assert.equal(waiting.replay.active, false, 'a report arriving while the details load also cancels the replay');
    assert.deepEqual(waiting.calls, []);
    waiting.$('replayMessage').textContent = 'keep'; waiting.replay.interrupt();
    assert.equal(waiting.$('replayMessage').textContent, 'keep');
  } finally { waiting.close(); }
});

test('missing positions, tests and failed details never invent a replay', async () => {
  const h = harness({ detail: async () => { throw new Error('offline'); } });
  try {
    await h.replay.start(null); assert.match(h.$('replayMessage').textContent, /再生できる地震情報がありません/);
    await h.replay.start(report({ test: true })); assert.equal(h.replay.active, false);
    const nowhere = report(); nowhere.earthquake.hypocenter.latitude = null;
    await h.replay.start(nowhere); assert.match(h.$('replayMessage').textContent, /震源の位置/); assert.deepEqual(h.calls, []);
    await h.replay.start(report({ points: [] }));
    assert.equal(h.replay.active, true); assert.match(h.$('replayNote').textContent, /観測点の一覧を取得できません/);
  } finally { h.close(); }
});

test('image playback asks for one frame per second, never goes backwards and stops after repeated failures', async () => {
  const asked = [], painted = []; let failed = 0, broken = false;
  const player = createFramePlayer({ load: async time => { asked.push(time); if (broken) throw new Error('gone'); return time; }, paint: time => painted.push(time), onFailure: () => failed++ });
  const plan = { start: 1000000, duration: 60000 };
  for (let ms = 0; ms <= 4000; ms += 200) { player.tick(plan, ms, 1); await settle(); }
  assert.deepEqual(asked, [0, 1, 2, 3, 4, 5, 6].map(second => 1000000 + second * 1000));
  assert.deepEqual(painted, [0, 1, 2, 3, 4].map(second => 1000000 + second * 1000));
  player.reset(); asked.length = painted.length = 0;
  for (let ms = 0; ms <= 20000; ms += 1000) { player.tick(plan, ms, 5); await settle(); }
  assert.deepEqual(painted, [0, 5, 10, 15, 20].map(second => 1000000 + second * 1000));
  player.reset(); broken = true;
  for (let ms = 0; ms <= 4000 && !failed; ms += 1000) { player.tick(plan, ms, 1); await settle(); }
  assert.equal(failed, 1);
});

test('choosing a metric during a replay does not restart the live images', async () => {
  const requests = [], chosen = [], images = [];
  const environment = { location: { href: 'https://example.test/app/' }, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {},
    Image: class { set src(value) { images.push(value); this.naturalWidth = 352; this.naturalHeight = 400; queueMicrotask(() => this.onload?.()); } } };
  const monitor = createStrongMotionController({ apiBase: 'api/strong-motion/', environment, fetcher: async url => { requests.push(url); throw new Error('stop'); } });
  monitor.start('intensity'); const before = requests.length;
  monitor.suspend(metric => chosen.push(metric));
  monitor.start('acceleration'); await monitor.tick();
  assert.equal(requests.length, before); assert.deepEqual(chosen, ['acceleration']);
  const frame = await monitor.past('acceleration', Date.parse('2026-12-30T00:00:05+09:00'), new AbortController().signal);
  assert.equal(images[0], 'https://example.test/app/api/strong-motion/frame?metric=acceleration&time=20261230000005');
  assert.equal(frame.observedAt, '2026-12-30T00:00:05+09:00');
  monitor.resume(); monitor.start('intensity');
  assert.equal(requests.length, before + 1); monitor.stop();
});

test('details are read only from a listed JMA file name', async () => {
  const entry = { ttl: '震源・震度情報', eid: '20261230153818', ift: '発表', at: ORIGIN, rdt: '2026-12-30T15:42:00+09:00', maxi: '3', anm: '根室半島南東沖', cod: '+43.4+146.1-50000/', mag: '4.1' };
  const file = '20261230154201_20261230153818_VXSE5k_1.json';
  assert.equal(jmaQuakeHistory([{ ...entry, json: file }])[0].detail, file);
  assert.equal(jmaQuakeHistory([{ ...entry, json: '../other.json' }])[0].detail, '');
  for (const bad of ['', '../x.json', 'https://example.test/x.json', undefined]) await assert.rejects(fetchQuakeDetail(bad, () => assert.fail('requested')));
});

test('every live alert path ends the replay before drawing, and the files are cached and built', async () => {
  const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
  const [app, ui, core, sw, build] = await Promise.all(['js/app.js', 'js/replay-ui.js', 'js/replay.js', 'sw.js', 'scripts/build.mjs'].map(read));
  const part = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)));
  const quake = part('function handleQuake(', 'function handleEEW('), eew = part('function handleEEW(', 'function handleUserSensing(');
  assert.ok(quake.indexOf('if (!options.silent && !sameReport) state.replay?.interrupt();') < quake.indexOf('addMarker(') && quake.includes('interrupt()'));
  assert.ok(eew.indexOf('state.replay?.interrupt({ hold: true })') > 0 && eew.indexOf('state.replay?.interrupt({ hold: true })') < eew.indexOf('addMarker('));
  assert.match(part('case 554:', 'break;'), /interrupt\(\{ hold: true \}\)/);
  assert.match(part('onTsunamiChange(view)', 'onDistantChange'), /state\.replay\?\.interrupt\(\);/);
  assert.doesNotMatch(ui + core, /alarm\.|onData\(|latestQuake|rememberAnnouncement|localStorage/);
  for (const file of ['replay.js', 'replay-ui.js']) { assert.ok(sw.includes(`./js/${file}`)); assert.ok(build.includes(`'js/${file}'`)); }
});
