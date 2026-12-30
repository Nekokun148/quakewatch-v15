import { displayObservationTime } from './observations.js';
import { waveDistances } from './waves.js';
import { createFramePlayer, createReplayClock, imagePlan, wavePlan } from './replay.js';

// After an earthquake early warning the map stays live for a while, whatever button is pressed.
const LIVE_HOLD = 3 * 60 * 1000;
// A finished or paused replay must not leave the map away from the live view.
const IDLE_LIMIT = 2 * 60 * 1000;

const clockText = elapsed => `${Math.floor(elapsed / 60000)}分${String(Math.floor(elapsed / 1000) % 60).padStart(2, '0')}秒`;

/**
 * Replays one past earthquake on the map. Live reports keep arriving and end the replay through interrupt().
 * Nothing here raises an alarm or changes the latest earthquake.
 */
export function mountQuakeReplay({ document, environment = window, getMap, getLeaflet, waveRenderer, liveLayers, locate, loadDetail,
  scaleText, monitor, enterView, announce, silence, getLatest }) {
  const $ = id => document.getElementById(id);
  let active = false, report = null, position = null, mode = 'waves', plan = null, selected = null;
  let layer, rings, shown = 0, hidden = [], restoreView = () => {}, spoken = false, loading = false, token = 0, holdUntil = 0, idle;

  const message = text => { $('replayMessage').textContent = text; };
  const player = createFramePlayer({
    load: (time, signal) => monitor.load(time, signal),
    paint(frame) {
      monitor.paint(frame);
      $('replayNote').textContent = `画像の観測時刻：${displayObservationTime(frame.observedAt)}`;
    },
    onFailure() {
      clock.pause();
      $('replayNote').textContent = 'この時刻の画像を取得できません（配信元に残っていないか、通信の失敗）';
    }
  });
  const clock = createReplayClock({ environment, onTick: draw, onState() {
    $('replayPause').textContent = clock.playing ? '一時停止' : clock.ended ? '最初から' : '再開';
    environment.clearTimeout(idle);
    if (active && !clock.playing) idle = environment.setTimeout(() => finish('リプレイを終了し、現在の表示に戻しました。'), IDLE_LIMIT);
  } });

  function draw(elapsed) {
    $('replaySeek').value = String(Math.floor(elapsed / 1000));
    const text = `${mode === 'waves' ? '発生から' : '再生位置 '}${clockText(elapsed)} / ${clockText(clock.duration)}`;
    if ($('replayTime').textContent !== text) $('replayTime').textContent = text;
    if (mode === 'images') { player.tick(plan, elapsed, clock.speed); return; }
    const distances = waveDistances(0, elapsed, plan.depth ?? undefined);
    rings.p.setRadius(distances.p);
    rings.s.setRadius(distances.s);
    const due = plan.points.findIndex(point => point.arrival > elapsed), count = due < 0 ? plan.points.length : due;
    if (count < shown) { rings.points.clearLayers(); shown = 0; }
    while (shown < count) addPoint(plan.points[shown++]);
  }

  function addPoint(point) {
    const L = getLeaflet(), scale = scaleText(point.scale);
    L.marker([point.lat, point.lng], {
      pane: 'observationPane', title: `リプレイ：${point.pref} ${point.addr} / 観測震度${scale}`, zIndexOffset: Number(point.scale) * 10,
      icon: L.divIcon({ className: 'observation-intensity-icon', iconSize: [22, 22], iconAnchor: [11, 11],
        html: `<span class="intensity-badge" style="--intensity-color:${point.color}" role="img" aria-label="観測震度${scale}">${scale}</span>` })
    }).addTo(rings.points);
  }

  function prepare() {
    const L = getLeaflet();
    player.reset();
    monitor.pause();
    layer.clearLayers();
    shown = 0;
    L.marker([position.lat, position.lng], { title: 'リプレイ中の震源', zIndexOffset: 1000,
      icon: L.divIcon({ className: '', html: '<span class="quake-cross-icon" aria-hidden="true"></span>', iconSize: [20, 20], iconAnchor: [10, 10] })
    }).addTo(layer);
    if (mode === 'waves') {
      const ring = (color, dashArray) => L.circle([position.lat, position.lng],
        { pane: 'wavePane', renderer: waveRenderer(), radius: 0, color, dashArray, weight: 3, opacity: .9, fillOpacity: 0, interactive: false }).addTo(layer);
      rings = { s: ring('#ff9d2e'), p: ring('#48f08c', '8 6'), points: L.layerGroup().addTo(layer) };
    }
    plan = mode === 'waves' ? wavePlan(report, position) : imagePlan(report);
    clock.load(plan.duration);
    $('replaySeek').max = String(Math.floor(plan.duration / 1000));
    $('replayMode').value = mode;
    $('replayNote').textContent = mode === 'images' ? '画像を取得中'
      : `震度：気象庁の発表値（${plan.points.length ? `${plan.points.length}地点` : '観測点の一覧を取得できません'}）／P波（緑）・S波（橙）・出る順：簡易計算${plan.depth === null ? '・深さ未反映' : ''}`;
  }

  async function start(target) {
    if (!target || target.test || target.isTraining) { message('再生できる地震情報がありません。'); return; }
    if (Date.now() < holdUntil) { message('緊急地震速報の直後のため、現在の表示を優先しています。3分ほど待ってからお試しください。'); return; }
    const map = getMap(), L = getLeaflet(), place = locate(target.earthquake?.hypocenter);
    if (!map || !L) { message('リプレイには通常の地図表示が必要です。'); return; }
    if (!place || !wavePlan(target, place)) { message('震源の位置か発生時刻が発表されていないため、再生できません。'); return; }
    finish();
    const request = ++token;
    loading = true;
    message('気象庁の観測震度を取得中');
    const detail = await loadDetail(target).catch(() => null);
    if (request !== token) return;
    loading = false;
    report = detail || target;
    position = locate(report.earthquake?.hypocenter) || place;
    if (!wavePlan(report, position)) { report = target; position = place; }
    message('');
    active = true;
    mode = 'waves';
    hidden = liveLayers().filter(live => live && map.hasLayer(live));
    for (const live of hidden) map.removeLayer(live);
    layer = L.layerGroup().addTo(map);
    const quake = report.earthquake, h = quake.hypocenter;
    $('replayTitle').textContent = `${displayObservationTime(quake.time).slice(0, -3)}ごろ / ${h.name || '震源不明'} / 最大震度${scaleText(quake.maxScale)}`
      + `${Number(h.magnitude) >= 0 && h.magnitude != null ? ` / M${h.magnitude}` : ''}`;
    $('replayMode').querySelector('[value="images"]').disabled = !imagePlan(report);
    $('replaySpeed').value = '1';
    clock.speed = 1;
    $('monitorDisplay').dataset.replay = 'true';
    $('replayPanel').hidden = false;
    $('monitorDisplay').scrollIntoView?.({ block: 'nearest' });
    prepare();
    restoreView = enterView([position, ...plan.points], $('replayPanel').offsetHeight || 0);
    spoken = announce(report);
    clock.play();
  }

  function finish(text = '') {
    token++;
    environment.clearTimeout(idle);
    if (!active) { if (loading) message(text); loading = false; return; }
    active = false;
    clock.pause();
    environment.clearTimeout(idle);
    player.reset();
    const map = getMap();
    layer.remove();
    for (const live of hidden) live.addTo(map);
    hidden = [];
    $('replayPanel').hidden = true;
    delete $('monitorDisplay').dataset.replay;
    if (spoken) silence();
    spoken = false;
    restoreView();
    monitor.resume();
    message(text);
  }

  $('replayStop').addEventListener('click', () => finish());
  $('replayPause').addEventListener('click', () => {
    if (clock.playing) { clock.pause(); return; }
    if (clock.ended) player.reset();
    clock.play();
  });
  $('replaySeek').addEventListener('change', () => { player.reset(); clock.seek(Number($('replaySeek').value) * 1000); });
  $('replaySpeed').addEventListener('change', () => { clock.speed = Number($('replaySpeed').value); });
  $('replayMode').addEventListener('change', () => {
    const wanted = $('replayMode').value;
    if (wanted === 'images' && !imagePlan(report)) { $('replayMode').value = mode; return; }
    mode = wanted;
    prepare();
    clock.play();
  });
  $('replaySelected').addEventListener('click', () => { void start(selected); });
  $('replayLatest').addEventListener('click', () => { void start(getLatest()); });

  return {
    get active() { return active; },
    select(target) { selected = target; $('replaySelected').hidden = false; },
    start, finish,
    metricChanged() { if (active) { monitor.pause(); player.reset(); } },
    // Called before a live report is drawn, so that report always meets the normal live map.
    interrupt({ hold = false } = {}) {
      if (hold) holdUntil = Date.now() + LIVE_HOLD;
      finish('新しい情報を受信したため、リプレイを終了しました。');
    }
  };
}
