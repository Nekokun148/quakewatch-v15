import test from 'node:test';
import assert from 'node:assert/strict';
import { animateWaves, waveDistances, WAVE_LIFETIME, WAVE_TARGET_FPS } from '../js/waves.js';

for (const refresh of [60, 120, 144]) {
  test(`a ${refresh} Hz display draws P/S circles at a 60 FPS target without accelerating travel`, () => {
    let now = 1000, callback, cancelled = 0;
    const updates = [];
    const stop = animateWaves({ origin: 1000, environment: {
      Date: { now: () => now },
      requestAnimationFrame(fn) { callback = fn; return 1; },
      cancelAnimationFrame() { cancelled++; }
    }, update: value => updates.push(value) });
    for (let index = 0; index < refresh; index++) {
      const timestamp = index * 1000 / refresh;
      now = 1000 + timestamp; callback(timestamp);
    }
    assert.equal(WAVE_TARGET_FPS, 60);
    assert.equal(updates.length - 1, 60);
    const last = updates.at(-1);
    assert.ok(Math.abs(last.p - last.age * 6) < .00001);
    assert.ok(Math.abs(last.s - last.age * 3.5) < .00001);
    assert.ok(last.age > 975 && last.age < 1000);
    now = 101000; callback(100000);
    assert.equal(updates.at(-1).p, 600000);
    const count = updates.length;
    now++; callback(100001); assert.equal(updates.length, count);
    stop(); callback(100017);
    assert.equal(updates.length, count); assert.equal(cancelled, 1);
  });
}

test('stopping inside a wave update cannot schedule a replacement frame or finish twice', () => {
  let callback, requests = 0, updates = 0, finished = 0, stop;
  stop = animateWaves({ origin: 1000, environment: {
    Date: { now: () => 1020 },
    requestAnimationFrame(fn) { callback = fn; return ++requests; }, cancelAnimationFrame() {}
  }, update() { if (++updates > 1) stop(); }, finish() { finished++; } });
  callback(0); assert.equal(requests, 1); assert.equal(updates, 2); assert.equal(finished, 1);
  stop(); callback(17); assert.equal(updates, 2); assert.equal(finished, 1);
});

test('surface circles wait for travel from the reported depth', () => {
  const initial = waveDistances(1000, 11000, 80);
  assert.equal(initial.p, 0);
  assert.equal(initial.s, 0);
  const later = waveDistances(1000, 31000, 80);
  assert.ok(Math.abs(later.p - Math.sqrt(180000 ** 2 - 80000 ** 2)) < .001);
  assert.ok(Math.abs(later.s - Math.sqrt(105000 ** 2 - 80000 ** 2)) < .001);
  assert.deepEqual(waveDistances(1000, 2000, null), waveDistances(1000, 2000));
});

test('invalid and implausibly future origins never schedule a forecast circle', () => {
  for (const origin of [NaN, Infinity, 12001]) {
    let finished = 0;
    animateWaves({
      origin,
      environment: {
        Date: { now: () => 1000 },
        requestAnimationFrame() { assert.fail('invalid origin'); },
        cancelAnimationFrame() {}
      },
      update() { assert.fail('invalid circle'); },
      finish() { finished++; }
    });
    assert.equal(finished, 1);
  }
});

test('fractional seconds grow both radii smoothly and cannot create negative radii', () => {
  assert.deepEqual(waveDistances(1000, 1016), { age: 16, p: 96, s: 56 });
  assert.deepEqual(waveDistances(1000, 1032), { age: 32, p: 192, s: 112 });
  assert.deepEqual(waveDistances(1000, 900), { age: 0, p: 0, s: 0 });
});
test('animation uses absolute time after background pauses and stops cleanly', () => {
  let now = 1000, callback, finished = 0, cancelled = 0;
  const updates = [];
  const environment = { Date: { now: () => now }, requestAnimationFrame(fn) { callback = fn; return 1; }, cancelAnimationFrame() { cancelled++; } };
  const stop = animateWaves({ origin: 1000, environment, update: value => updates.push(value), finish: () => finished++ });
  now = 1016; callback();
  now = 20000; callback();
  assert.equal(updates.at(-1).p, 114000);
  stop(); stop(); callback();
  assert.equal(updates.length, 3);
  assert.equal(finished, 1); assert.equal(cancelled, 1);
});
test('expired waves are removed and no animation frame remains scheduled', () => {
  let scheduled = 0, finished = 0;
  animateWaves({ origin: 0, environment: { Date: { now: () => WAVE_LIFETIME }, requestAnimationFrame() { scheduled++; }, cancelAnimationFrame() {} },
    update: () => assert.fail('Expired wave'), finish: () => finished++ });
  assert.equal(scheduled, 0); assert.equal(finished, 1);
});
