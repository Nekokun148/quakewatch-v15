const ALERT_TIME = 180000;

const OVERLAY = `<div id="mapOverlay" class="map-overlay"><button id="mapAlert" class="map-alert" type="button" hidden aria-live="assertive"><span id="mapAlertStage"></span><strong id="mapAlertTitle"></strong><span id="mapAlertDetail"></span></button></div>`;
const FULLSCREEN = `<button id="fullscreenToggle" class="fullscreen-toggle" type="button" aria-pressed="false" aria-label="ブラウザーの枠も隠して全画面で表示" title="ブラウザーの枠も隠して全画面で表示" hidden><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>`;
const PANEL = `<div id="infoPanel" class="info-panel"><button id="panelToggle" class="panel-toggle" type="button" aria-expanded="false" aria-controls="infoPanelBody" aria-label="震度・地震情報と設定"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg><span>情報</span></button><div id="infoPanelBody" class="info-panel-body"></div></div>`;

// Rebuilds the website's page for the apps' map window: the map fills the screen and the rest waits in a panel at the right edge.
// Alerts, the connection and whether sound is on stay on the map, so a closed panel never hides them.
function arrange(document) {
  const $ = id => document.getElementById(id), page = selector => document.querySelector(selector);
  document.body.dataset.qwLayout = 'panel';
  $('map').insertAdjacentHTML('afterend', OVERLAY);
  page('.layout').insertAdjacentHTML('beforeend', PANEL);
  $('monitorCaption').insertAdjacentHTML('beforebegin', FULLSCREEN);
  $('mapOverlay').append($('tsunamiBanner'), $('strongMonitor'), $('settingsResumeNotice'), $('speechFallback'), $('status'), $('audioSummary'));
  page('.map-controls').prepend(page('.monitor-integration-note'));
  $('infoPanelBody').append(page('.topbar'), page('.side-panel'), page('.map-controls'));
}

export function mountInfoPanel({ document = window.document, environment = window } = {}) {
  arrange(document);
  const $ = id => document.getElementById(id);
  const panel = $('infoPanel'), toggle = $('panelToggle'), body = $('infoPanelBody');
  let hideTimer;

  function set(open, target) {
    panel.dataset.open = String(open);
    toggle.setAttribute('aria-expanded', String(open));
    if (open && target) {
      const card = $(target);
      // Scrolls only the panel; scrollIntoView could also move the page behind it.
      body.scrollTop += card.getBoundingClientRect().top - body.getBoundingClientRect().top - 10;
    }
  }
  const isOpen = () => panel.dataset.open === 'true';
  toggle.addEventListener('click', () => set(!isOpen()));
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !isOpen()) return;
    event.preventDefault();
    set(false);
    toggle.focus();
  });
  $('tsunamiBanner').addEventListener('click', event => { event.preventDefault(); set(true, 'tsunamiCard'); });
  $('mapAlert').addEventListener('click', () => set(true, 'eewCard'));

  const full = $('fullscreenToggle'), root = document.documentElement;
  full.hidden = !document.fullscreenEnabled;
  full.addEventListener('click', () => {
    const change = document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen();
    change?.catch(() => { full.hidden = true; });
  });
  document.addEventListener('fullscreenchange', () => full.setAttribute('aria-pressed', String(Boolean(document.fullscreenElement))));
  set(false);

  return {
    close: () => set(false),
    // The latest live earthquake early warning, shown on the map for three minutes.
    showAlert({ stage, title, detail }) {
      $('mapAlertStage').textContent = stage;
      $('mapAlertTitle').textContent = title;
      $('mapAlertDetail').textContent = detail;
      $('mapAlert').hidden = false;
      environment.clearTimeout(hideTimer);
      hideTimer = environment.setTimeout(() => { $('mapAlert').hidden = true; }, ALERT_TIME);
    }
  };
}
