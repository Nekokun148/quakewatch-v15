export const EPICENTER_ZOOM = 8;

/** Puts "whole country" and "epicenter" under the map's + and - buttons. */
export function mountMapZoom({ map, L, document, showJapan, getEpicenter, beforeMove = () => {},
  nextFrame = run => requestAnimationFrame(run) }) {
  L.control.zoom({ position: 'topleft', zoomInTitle: '拡大', zoomOutTitle: '縮小' }).addTo(map);
  // Leaflet drops a new view while its quarter-second zoom animation runs, and an animation that was
  // asked for just before starts with the next frame and replaces the view. Set the latest one again afterwards.
  let zooming = false, latest = null;
  map.on('zoomstart', () => { zooming = true; });
  map.on('zoomend', () => { zooming = false; });
  function retry(action) {
    latest = action;
    const check = () => {
      if (zooming) map.once('zoomend', () => { if (latest === action) { latest = null; action(); } });
    };
    if (zooming) check(); else nextFrame(check);
  }
  const bar = document.createElement('div');
  bar.className = 'leaflet-bar map-zoom';
  function button(text, title, action) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.title = title;
    element.setAttribute('aria-label', title);
    element.addEventListener('click', () => { beforeMove(); action(); retry(action); });
    bar.append(element);
    return element;
  }
  button('全国', '日本全国を表示', showJapan);
  const epicenter = button('震源', '地図に表示中の震源を拡大', () => {
    const position = getEpicenter();
    if (!position) return;
    map.setMaxBounds(null); // An offshore epicenter can lie outside the limits of the Japan view.
    map.setView([position.lat, position.lng], Math.max(EPICENTER_ZOOM, map.getZoom()));
  });
  // Presses on the buttons must not drag or zoom the map underneath.
  L.DomEvent.disableClickPropagation(bar);
  const control = L.control({ position: 'topleft' });
  control.onAdd = () => bar;
  control.addTo(map);
  function update() { epicenter.disabled = !getEpicenter(); }
  update();
  return { update, retry };
}
