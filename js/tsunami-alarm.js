import { TSUNAMI_LEVELS, tsunamiView, hazardTime } from './hazards.js';
// A locally synthesized notification inspired by EWBS timbre, not a broadcast
// receiver activation frame: no preamble, area code, date or time is encoded.
export function scheduleTsunamiTone(tone, gain, start) {
  const pattern = '1111000110010010', bits = 256, duration = bits / 64;
  tone.type = 'sine';
  for (let i = 0; i < bits; i++) tone.frequency.setValueAtTime(pattern[i % pattern.length] === '1' ? 1024 : 640, start + i / 64);
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(.12, start + .008);
  gain.gain.setValueAtTime(.12, start + duration - .012);
  gain.gain.linearRampToValueAtTime(0, start + duration);
  return duration;
}
export function tsunamiAlarmEligible(snapshot, now = Date.now()) {
  const view = tsunamiView(snapshot, now), issued = hazardTime(snapshot?.report?.time);
  return view.verified && snapshot.status === 'active' && !snapshot.training
    && now - issued >= -10000 && now - issued <= 120000
    && snapshot.areas.some(area => TSUNAMI_LEVELS[area.level]?.rank >= 3);
}
export function createTsunamiAlarmTracker() {
  let previous = new Map(), eventIds = [], lastTime = 0;
  const seen = new Set();
  return function receive(snapshot, { now = Date.now(), silent = false } = {}) {
    const view = tsunamiView(snapshot, now);
    if (snapshot?.report?.status === 'cancelled' && !snapshot.training && hazardTime(snapshot.report.time) >= lastTime) {
      previous = new Map(); eventIds = []; lastTime = hazardTime(snapshot.report.time); return false;
    }
    if (!view.verified || snapshot.training) return false;
    const issued = hazardTime(snapshot.report.time);
    if (issued < lastTime) return false;
    const signature = JSON.stringify([snapshot.report.id, issued, snapshot.status, snapshot.areas.map(a => [a.code, a.level])]);
    if (seen.has(signature)) return false;
    seen.add(signature); if (seen.size > 100) seen.delete(seen.values().next().value);
    const ids = snapshot.report.eventIds || [];
    const addedEvent = ids.length && eventIds.length && ids.some(id => !eventIds.includes(id));
    const increased = snapshot.areas.some(area => TSUNAMI_LEVELS[area.level]?.rank >= 3
      && (addedEvent || TSUNAMI_LEVELS[area.level].rank > (previous.get(area.code) || 0)));
    previous = new Map(snapshot.areas.map(area => [area.code, TSUNAMI_LEVELS[area.level]?.rank || 0]));
    eventIds = ids; lastTime = issued;
    return !silent && increased && tsunamiAlarmEligible(snapshot, now);
  };
}
