import { groundDistance, measuredPoints, parseReportTime } from './observations.js';
import { sWaveArrival, WAVE_LIFETIME } from './waves.js';

// The image source still had frames from three hours ago, but not from three and a half, when checked on 2026-12-30.
export const IMAGE_KEEP = 3 * 60 * 60 * 1000;
const IMAGE_LENGTH = 5 * 60 * 1000;
const IMAGE_LEAD = 30 * 1000;

const known = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

// Reported intensities appear when the same simple S-wave estimate as the live circles reaches the station.
export function wavePlan(report, position) {
  const quake = report?.earthquake || {};
  if (!position || !parseReportTime(quake.time)) return null;
  const depth = known(quake.hypocenter?.depth);
  const points = measuredPoints(report.points)
    .map(point => ({ ...point, arrival: Math.min(WAVE_LIFETIME, sWaveArrival(groundDistance(position, point), depth ?? 0)) }))
    .sort((a, b) => a.arrival - b.arrival);
  const last = points.at(-1)?.arrival || 0;
  return { depth, points, duration: Math.min(WAVE_LIFETIME, Math.max(60000, last + 15000)) };
}

// Reported origin times are rounded to the minute, so they cannot be lined up with one-second images.
// The detection time inside the JMA event ID only chooses where playback starts; it is never shown as an origin time.
export function imagePlan(report, now = Date.now()) {
  const reported = parseReportTime(report?.earthquake?.time);
  if (!reported) return null;
  const id = /(?:^|\D)(20\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\D|$)/.exec(report.id || '');
  const detected = id ? Date.parse(`${id[1]}-${id[2]}-${id[3]}T${id[4]}:${id[5]}:${id[6]}+09:00`) : NaN;
  const start = Math.floor(((Math.abs(detected - reported) <= 180000 ? detected : reported) - IMAGE_LEAD) / 1000) * 1000;
  const duration = Math.min(IMAGE_LENGTH, now - 5000 - start);
  return now - start > IMAGE_KEEP || duration < 30000 ? null : { start, duration };
}

export function createReplayClock({ onTick, onState = () => {}, environment = window }) {
  let elapsed = 0, duration = 0, speed = 1, playing = false, frame, last;
  function pause() {
    if (!playing) return;
    playing = false;
    environment.cancelAnimationFrame(frame);
    onState();
  }
  function step(timestamp) {
    if (!playing) return;
    // Hidden tabs stop drawing; continue from the same place instead of jumping ahead.
    if (last !== undefined) elapsed = Math.min(duration, elapsed + Math.min(1000, Math.max(0, timestamp - last)) * speed);
    last = timestamp;
    onTick(elapsed);
    if (!playing) return;
    if (elapsed >= duration) { pause(); return; }
    frame = environment.requestAnimationFrame(step);
  }
  function play() {
    if (playing) return;
    if (elapsed >= duration) elapsed = 0;
    playing = true;
    last = undefined;
    onState();
    frame = environment.requestAnimationFrame(step);
  }
  return {
    load(length) { pause(); duration = length; elapsed = 0; },
    play, pause,
    seek(value) { elapsed = Math.min(duration, Math.max(0, Number(value) || 0)); onTick(elapsed); },
    set speed(value) { speed = value; },
    get speed() { return speed; },
    get playing() { return playing; },
    get ended() { return duration > 0 && elapsed >= duration; },
    get duration() { return duration; }
  };
}

// Loads at most one image per real second on average and paints the newest one that is due.
export function createFramePlayer({ load, paint, onFailure }) {
  let request = new AbortController(), frames = new Map(), painted = -1, failures = 0, latest;
  function reset() {
    request.abort();
    request = new AbortController();
    frames = new Map(); painted = -1; failures = 0;
  }
  function tick(plan, elapsed, speed) {
    latest = [plan, elapsed, speed];
    const session = request, second = Math.floor(elapsed / 1000), current = second - second % speed;
    for (const at of [current, current + speed, current + speed * 2]) {
      if (at * 1000 > plan.duration || frames.has(at)) continue;
      frames.set(at, null);
      load(plan.start + at * 1000, session.signal).then(frame => {
        if (session.signal.aborted) return;
        failures = 0; frames.set(at, frame);
        // Also paints after a seek while the replay is paused.
        tick(...latest);
      }, () => {
        if (session.signal.aborted || ++failures < 5) return;
        reset(); onFailure();
      });
    }
    const due = [...frames].filter(([at, frame]) => frame && at <= second && at > painted).at(-1);
    if (due) { painted = due[0]; paint(due[1]); }
    for (const at of frames.keys()) if (at < current - speed) frames.delete(at);
  }
  return { tick, reset };
}
