export const TSUNAMI_LEVELS = Object.freeze({
  major_warning: { label: '大津波警報', rank: 4 },
  warning: { label: '津波警報', rank: 3 },
  advisory: { label: '津波注意報', rank: 2 },
  forecast: { label: '津波予報', rank: 1 },
  cleared: { label: '解除', rank: 0 },
  none: { label: '津波なし', rank: 0 }
});
const STATES = ['uninitialized', 'unknown', 'active', 'forecast_only', 'cleared', 'expired', 'none_reported'];
export const hazardTime = value => typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  && Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
const text = (value, limit = 16000) => typeof value === 'string' ? value.slice(0, limit) : '';
const object = value => value && typeof value === 'object' && !Array.isArray(value);
function wave(value) {
  if (!object(value)) return null;
  return { time: hazardTime(value.time) ? value.time : '', text: text(value.text, 1000),
    condition: text(value.condition, 1000), heightCondition: text(value.heightCondition, 1000),
    height: typeof value.height === 'number' && Number.isFinite(value.height) && value.height >= 0 ? value.height : null };
}
export function tsunamiSnapshot(data) {
  if (!object(data) || !STATES.includes(data.status) || typeof data.trusted !== 'boolean'
      || !Array.isArray(data.areas) || data.areas.length > 200) throw new Error('Tsunami schema');
  const raw = data.report;
  let report = null;
  if (raw != null) {
    if (!object(raw) || !hazardTime(raw.time) || (raw.validUntil != null && !hazardTime(raw.validUntil))
        || !['VTSE41', 'VTSE42'].includes(raw.product)
        || !['issued', 'corrected', 'cancelled'].includes(raw.status) || !text(raw.id, 256)) throw new Error('Tsunami report');
    report = { id: text(raw.id, 256), time: raw.time, status: raw.status,
      eventIds: Array.isArray(raw.eventIds) ? [...new Set(raw.eventIds.filter(id => typeof id === 'string' && id.length <= 256))].slice(0, 100) : [],
      product: raw.product, validUntil: hazardTime(raw.validUntil), title: text(raw.title, 160) };
  }
  if (['active', 'forecast_only', 'cleared', 'none_reported'].includes(data.status) && !report) throw new Error('Tsunami report missing');
  const seen = new Set();
  const areas = data.areas.map(area => {
    if (!object(area) || !/^\d{3,6}$/.test(area.code) || !text(area.name, 160)
        || !Object.hasOwn(TSUNAMI_LEVELS, area.level) || seen.has(area.code)) throw new Error('Tsunami area');
    seen.add(area.code);
    return { code: area.code, name: text(area.name, 160), level: area.level,
      kind: text(area.kind, 16), previousKind: text(area.previousKind, 16),
      firstWave: wave(area.firstWave), maxWave: wave(area.maxWave) };
  }).sort((a,b) => TSUNAMI_LEVELS[b.level].rank - TSUNAMI_LEVELS[a.level].rank || a.code.localeCompare(b.code));
  const rank = Math.max(0, ...areas.map(area => TSUNAMI_LEVELS[area.level].rank));
  if ((data.status === 'active' && rank < 2) || (data.status === 'forecast_only' && rank !== 1)
      || (['cleared', 'none_reported'].includes(data.status) && rank > 0)) throw new Error('Tsunami classification mismatch');
  const comments = data.comments || {};
  return { training: data.test === true || data.isTraining === true || raw?.isTraining === true || ['訓練','試験'].includes(data.Control?.Status),
    status: data.status, trusted: data.trusted, validUntil: hazardTime(data.validUntil), report, areas,
    text: [...new Set([text(comments.warning), text(comments.forecast), text(comments.note), text(comments.text), text(data.text)].filter(Boolean))].join('\n\n') };
}
export function tsunamiView(snapshot, now = Date.now()) {
  if (!snapshot) return { state: 'unknown', verified: false, level: 'unknown', label: '津波情報を取得中', expired: false, snapshot: null };
  const expired = snapshot.status === 'expired' || Boolean((snapshot.validUntil && snapshot.validUntil <= now)
    || (snapshot.report?.validUntil && snapshot.report.validUntil <= now));
  const verified = Boolean(!expired && snapshot.trusted && snapshot.validUntil > now && snapshot.report
    && hazardTime(snapshot.report.time) <= now + 10000 && snapshot.report.status !== 'cancelled'
    && (!snapshot.report.validUntil || snapshot.report.validUntil > now)
    && !['unknown', 'uninitialized', 'expired'].includes(snapshot.status));
  if (!verified) return { state: expired ? 'expired' : 'unknown', expired, verified: false,
    level: 'unknown', label: snapshot.report?.status === 'cancelled' ? '津波情報の取消・現況を確認してください'
      : expired
        ? '津波情報の期限切れ・現況未確認（解除ではありません）' : '津波の発表状況を確認できません', snapshot };
  const level = snapshot.status === 'active' || snapshot.status === 'forecast_only' ? snapshot.areas[0].level
    : snapshot.status === 'cleared' ? 'cleared' : 'none';
  return { state: snapshot.status, expired: false, verified: true, level,
    label: level === 'cleared' ? '津波警報・注意報 解除（公式発表）'
      : level === 'none' ? '津波なし（公式発表）' : TSUNAMI_LEVELS[level].label, snapshot };
}
export function forecastHeight(value) {
  if (!value) return '不明';
  // Retain qualifiers such as "未満", "以上", "巨大"; never manufacture an exact height.
  return value.text || (value.height !== null ? `${value.height}m${value.heightCondition && value.heightCondition !== '不明' ? `（${value.heightCondition}）` : ''}`
    : value.heightCondition || '不明');
}
export function parseDistantQuake(data) {
  if (!object(data) || data.Control?.Status !== '通常' || data.Head?.Title !== '遠地地震に関する情報'
      || !['発表','訂正','遅延','取消'].includes(data.Head.InfoType)) throw new Error('Distant schema');
  const issued = data.Head.ReportDateTime || data.Control.DateTime;
  if (!hazardTime(issued) || typeof data.Head.EventID !== 'string' || !data.Head.EventID) throw new Error('Distant report');
  const cancelled = data.Head.InfoType === '取消', quake = data.Body?.Earthquake;
  if (!cancelled && !object(quake)) throw new Error('Distant earthquake');
  const area = quake?.Hypocenter?.Area || {};
  const coordinate = /^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?\/$/.exec(area.Coordinate || '');
  const lat = coordinate ? Number(coordinate[1]) : null, lng = coordinate ? Number(coordinate[2]) : null;
  const position = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng) ? { lat, lng } : null;
  const magnitude = typeof quake?.Magnitude === 'string' && /^\d+(?:\.\d+)?$/.test(quake.Magnitude) ? Number(quake.Magnitude) : null;
  const comments = data.Body?.Comments || {};
  return { id: data.Head.EventID, issued, cancelled, title: data.Head.Title, origin: hazardTime(quake?.OriginTime) ? quake.OriginTime : '',
    name: text(area.DetailedName || area.Name, 200) || '震源不明', position, magnitude,
    depth: coordinate?.[3] && Number(coordinate[3]) <= 0 ? -Number(coordinate[3]) / 1000 : null,
    headline: text(data.Head.Headline?.Text),
    comment: [text(comments.ForecastComment?.Text), text(comments.WarningComment?.Text),
      text(comments.FreeFormComment), text(data.Body?.Text)].filter(Boolean).join('\n\n') };
}

export function createDistantFeed({ fetcher = fetch, onData = () => {}, onStatus = () => {} } = {}) {
  let busy = false, lastFile = '';
  return { async update(list) {
    if (busy) return;
    if (!Array.isArray(list)) { onStatus('error', '遠地地震一覧の形式を確認できません'); return; }
    const item = list.filter(entry => entry?.ttl === '遠地地震に関する情報' && hazardTime(entry.rdt)
      && /^\d+_\d+_VXSE\w+_\d+\.json$/.test(entry.json || ''))
      .sort((a,b) => hazardTime(b.rdt) - hazardTime(a.rdt) || Number(b.ser) - Number(a.ser))[0];
    if (!item) { onStatus('empty', '配信一覧に遠地地震情報がありません'); return; }
    if (item.json === lastFile) { onStatus('ready', '気象庁の遠地地震情報を確認済み'); return; }
    busy = true; onStatus('loading', '遠地地震情報を取得中');
    try {
      const response = await fetcher('https://www.jma.go.jp/bosai/quake/data/' + item.json,
        { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error('Distant download');
      const report = parseDistantQuake(await response.json());
      onData(report); lastFile = item.json;
      onStatus('ready', '気象庁の遠地地震情報');
    } catch { onStatus('error', '遠地地震情報を取得できません・表示中は最終受信情報'); }
    finally { busy = false; }
  } };
}
