const ALERT_TIME = 180000;

// The map fills the screen; everything else waits in a panel at the right edge.
// Alerts, the connection and whether sound is on stay on the map, so a closed panel never hides them.
export function mountInfoPanel({ document = window.document, environment = window } = {}) {
  const $ = id => document.getElementById(id);
  const panel = $('infoPanel'), toggle = $('panelToggle'), body = $('infoPanelBody');
  let hideTimer;
  for (const id of ['settingsResumeNotice', 'speechFallback', 'status', 'audioSummary']) $('mapOverlay').append($(id));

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
