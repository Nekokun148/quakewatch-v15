export const WAVE_LIFETIME = 10 * 60 * 1000;
export const WAVE_TARGET_FPS = 60;
const FRAME_INTERVAL = 1000 / WAVE_TARGET_FPS;

export function waveDistances(origin, now, depthKm = 0) {
  const age = Math.max(0, now - origin);
  const depth = Number.isFinite(depthKm) && depthKm >= 0 ? depthKm * 1000 : 0;
  const surfaceRadius = distance => Math.sqrt(Math.max(0, distance * distance - depth * depth));
  return { age, p: surfaceRadius(age * 6), s: surfaceRadius(age * 3.5) };
}

// The same straight-line estimate as the S circle, solved for one place: metres / (3.5 m per millisecond).
export const sWaveArrival = (distance, depthKm = 0) => Math.hypot(distance, depthKm * 1000) / 3.5;

export function animateWaves({ origin, depthKm = 0, update, finish = () => {}, environment = window }) {
  let frame;
  let stopped = false;
  let nextFrameAt;
  function stop() {
    if (stopped) return;
    stopped = true;
    environment.cancelAnimationFrame(frame);
    finish();
  }
  function draw(timestamp, initial = false) {
    if (stopped) return;
    const now = environment.Date.now();
    if (!Number.isFinite(origin) || origin > now + 10000) { stop(); return; }
    const distances = waveDistances(origin, now, depthKm);
    if (distances.age >= WAVE_LIFETIME) { stop(); return; }
    const clock = Number.isFinite(timestamp) ? timestamp : now;
    if (initial || nextFrameAt === undefined || clock + .75 >= nextFrameAt) {
      update(distances);
      if (stopped) return;
      if (!initial) nextFrameAt = nextFrameAt === undefined || clock - nextFrameAt >= FRAME_INTERVAL
        ? clock + FRAME_INTERVAL : nextFrameAt + FRAME_INTERVAL;
    }
    frame = environment.requestAnimationFrame(draw);
  }
  draw(undefined, true);
  return stop;
}
