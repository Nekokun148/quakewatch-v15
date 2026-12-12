import { TSUNAMI_LEVELS, tsunamiView, forecastHeight } from './hazards.js';
import { displayObservationTime } from './observations.js';
export const TSUNAMI_COAST_COLORS = Object.freeze({ major_warning: '#e879f9', warning: '#ff6565', advisory: '#facc15', forecast: '#60a5fa', unknown: '#a3b4c9' });
export function indexTsunamiCoasts(data) {
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length) throw new Error('Coastline collection');
  const index = new Map();
  for (const feature of data.features) {
    const code = feature?.properties?.code, geometry = feature?.geometry;
    if (!/^\d{3}$/.test(code) || index.has(code) || geometry?.type !== 'MultiLineString'
        || !Array.isArray(geometry.coordinates) || !geometry.coordinates.length) throw new Error('Coastline feature');
    for (const line of geometry.coordinates) {
      if (!Array.isArray(line) || line.length < 2 || line.some(p => !Array.isArray(p) || p.length !== 2
          || !p.every(v => typeof v === 'number' && Number.isFinite(v)) || Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90)) throw new Error('Coastline coordinates');
    }
    index.set(code, feature);
  }
  return index;
}
export function tsunamiCoastPlan(snapshot, index, now = Date.now()) {
  const view = tsunamiView(snapshot, now), lines = [], missing = [];
  if (view.expired || !snapshot || snapshot.report?.status === 'cancelled' || ['cleared', 'none_reported'].includes(snapshot.status)) return { lines, missing, verified: view.verified };
  for (const area of snapshot.areas) {
    if (!TSUNAMI_LEVELS[area.level]?.rank) continue;
    const feature = index.get(area.code);
    if (!feature) { missing.push(area.code); continue; }
    const level = view.verified ? area.level : 'unknown';
    lines.push({ area, feature, level, color: TSUNAMI_COAST_COLORS[level], dashed: !view.verified });
  }
  return { lines, missing, verified: view.verified };
}
export function createTsunamiMap({ getMap, getLeaflet, document, fetcher = fetch, now = () => Date.now(), onStatus = () => {} }) {
  let snapshot = null, index, loading, group, renderer, attachedMap, renderKey = '';
  function clear() { group?.clearLayers(); renderKey = ''; }
  function hideExpired() {
    if (!tsunamiView(snapshot, now()).expired) return false;
    clear(); onStatus('expired', '有効期限が切れたため沿岸線を非表示にしました（解除ではありません）。', 0); return true;
  }
  function draw() {
    if (hideExpired()) return;
    const map = getMap(), L = getLeaflet();
    if (!map || !L) { clear(); onStatus('unavailable', '沿岸線の表示には通常の地図表示が必要です。対象区域は一覧で確認してください。', 0); return; }
    if (!index) return;
    const plan = tsunamiCoastPlan(snapshot, index, now());
    const key = JSON.stringify([snapshot?.report?.id, snapshot?.report?.time, plan.lines.map(x => [x.area, x.level]), plan.missing]);
    if (attachedMap === map && renderKey === key) return;
    if (attachedMap !== map) {
      group?.remove(); renderer?.remove(); attachedMap = map;
      const pane = map.getPane('tsunamiPane') || map.createPane('tsunamiPane'); pane.style.zIndex = '460';
      renderer = L.svg({ pane: 'tsunamiPane' }); renderer.addTo(map);
      group = L.layerGroup().addTo(map);
      map.attributionControl.addAttribution('<a href="https://www.jma.go.jp/bosai/common/const/geojson/tsunami.json" target="_blank" rel="noopener">津波予報区：気象庁</a>');
    }
    clear(); renderKey = key;
    for (const line of plan.lines) {
      // Use the official MultiLineString parts as-is; never join unrelated coasts or island gaps.
      L.geoJSON(line.feature, { pane: 'tsunamiPane', renderer, interactive: false,
        style: { color: '#101722', weight: 9, opacity: .9, fill: false, dashArray: line.dashed ? '7 7' : null }
      }).addTo(group);
      const tooltip = document.createElement('span');
      tooltip.textContent = `${line.area.name}：${TSUNAMI_LEVELS[line.area.level].label}${line.dashed ? '（最終受信・現況未確認）' : ''} / 予想高さ ${forecastHeight(line.area.maxWave)} / 発表 ${displayObservationTime(snapshot.report?.time)} JST`;
      L.geoJSON(line.feature, { pane: 'tsunamiPane', renderer,
        style: { color: line.color, weight: line.level === 'major_warning' ? 6 : 4.5, opacity: 1, fill: false, dashArray: line.dashed ? '7 7' : null }
      }).bindTooltip(tooltip, { sticky: true, direction: 'top' }).addTo(group);
    }
    onStatus(plan.missing.length ? 'partial' : plan.lines.length ? (plan.verified ? 'ready' : 'unverified') : 'empty',
      plan.missing.length ? `沿岸線未収録：${plan.missing.length}区域。対象区域は一覧で確認してください。`
        : plan.lines.length ? (plan.verified ? `発表対象の沿岸：${plan.lines.length}区域（種類別の色）` : `灰色破線：最終受信した${plan.lines.length}区域・現況未確認`)
          : '現在、対象沿岸の線は表示していません。発表状況は上の情報で確認してください。', plan.lines.length, plan.verified);
  }
  async function update(view) {
    snapshot = view.snapshot;
    if (hideExpired()) return;
    // Clear immediately on official clearance, including while the geometry file is still loading.
    if (!snapshot || snapshot.report?.status === 'cancelled' || ['cleared','none_reported'].includes(snapshot.status)) { clear(); onStatus('empty', '対象沿岸の線は表示していません。発表状況は上の情報で確認してください。', 0); return; }
    if (!index) {
      if (!loading) {
        onStatus('loading', '津波予報区の沿岸線を読み込み中', 0);
        loading = (async () => {
          const response = await fetcher('data/tsunami-coasts.geojson', { signal: AbortSignal.timeout(8000) });
          if (!response.ok) throw new Error('Coastline download');
          index = indexTsunamiCoasts(await response.json());
        })().finally(() => { loading = null; });
      }
      try { await loading; } catch { clear(); onStatus('error', '沿岸線を読み込めません。対象区域は一覧で確認してください。', 0); return; }
    }
    // The most recent snapshot and current clock win over slow geometry loads.
    draw();
  }
  return { update, refresh: draw };
}
