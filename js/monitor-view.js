// The operator links to this HTTPS monitor from eqdata.sakura.ne.jp/kyoshin/.
// Embed the original page; its images and scripts are neither copied nor parsed.
export const SAKURA_MONITOR_URL = 'https://kwatch-24h.net/2sec_alm_i.html';

export function mountMonitorView({
  environment = window, document = environment.document,
  onSakura = () => {}, onUnified = () => {}
} = {}) {
  const $ = id => document.getElementById(id);
  let source = null, frame = null, deadline, generation = 0;
  function layout() {
    if (!frame) return;
    const bounds = $('monitor24hFrame').getBoundingClientRect();
    const scale = Math.min(bounds.width / 380, bounds.height / 520);
    if (scale > 0) frame.style.transform = `translate(-50%, -50%) scale(${scale})`;
  }
  const resize = environment.ResizeObserver ? new environment.ResizeObserver(layout) : null;
  resize?.observe($('monitor24hFrame'));
  const status = (phase, text) => {
    $('monitorStatus').textContent = text;
    $('monitorStatus').dataset.phase = phase;
    document.body.dataset.qwMonitor = phase;
  };
  function removeFrame() {
    generation++;
    environment.clearTimeout(deadline);
    deadline = undefined;
    if (frame) {
      frame.onload = frame.onerror = null;
      frame.src = 'about:blank';
      frame.remove();
      frame = null;
    }
  }
  function loadFrame() {
    removeFrame();
    if (document.hidden) {
      status('external-paused', '24H表示はバックグラウンドで一時停止中');
      return;
    }
    const episode = generation;
    frame = document.createElement('iframe');
    frame.title = '強震モニタ - 24H（地震マップ・外部サイト）';
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    frame.setAttribute('allow', "autoplay 'none'; camera 'none'; microphone 'none'; geolocation 'none'");
    frame.onload = () => {
      if (source !== 'sakura' || episode !== generation) return;
      environment.clearTimeout(deadline);
      // Loading the page does not establish that its observation images are live.
      status('external', '24Hの外部ページを表示・観測画像の時刻は画面内で確認');
    };
    frame.onerror = () => {
      if (source !== 'sakura' || episode !== generation) return;
      environment.clearTimeout(deadline);
      status('external-error', '24Hを表示できません。「別画面で開く」または統合地図をご利用ください');
    };
    status('external-loading', '強震モニタ - 24Hを開いています');
    deadline = environment.setTimeout(() => {
      if (source === 'sakura' && episode === generation) {
        status('external-check', '24Hの表示を確認してください。表示されない場合は「別画面で開く」をご利用ください');
      }
    }, 15000);
    frame.src = SAKURA_MONITOR_URL;
    $('monitor24hFrame').replaceChildren(frame);
    layout();
  }
  function select(value) {
    if (!['sakura', 'unified'].includes(value)) throw new Error('Invalid monitor view');
    if (value === source) return;
    source = value;
    document.body.dataset.qwMonitorSource = source;
    $('monitorSource').value = source;
    $('monitor24hDisplay').hidden = source !== 'sakura';
    for (const id of ['monitorDisplay', 'monitorTabs', 'monitorCaption', 'mapSource', 'mapLegend']) $(id).hidden = source === 'sakura';
    $('monitorMaintenanceLink').hidden = true;
    if (source === 'sakura') { onSakura(); loadFrame(); }
    else { removeFrame(); onUnified(); }
  }
  function change() {
    select($('monitorSource').value);
    try { environment.localStorage?.setItem('qwMonitorView', source); } catch {}
  }
  function visibility() { if (source === 'sakura') loadFrame(); }
  $('monitorSource').addEventListener('change', change);
  document.addEventListener('visibilitychange', visibility);
  let initial;
  try { initial = environment.localStorage?.getItem('qwMonitorView'); } catch {}
  select(initial === 'unified' ? 'unified' : 'sakura');
  return {
    get source() { return source; },
    select,
    reload() { if (source === 'sakura') loadFrame(); },
    destroy() {
      removeFrame();
      resize?.disconnect();
      $('monitorSource').removeEventListener('change', change);
      document.removeEventListener('visibilitychange', visibility);
    }
  };
}
