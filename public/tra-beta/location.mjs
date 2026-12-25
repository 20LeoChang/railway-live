// Shows the device's own position on the map. Coordinates never leave the browser.
const STALE = 15000;
const MESSAGES = {
 1: '定位權限未開啟，請在瀏覽器設定允許此網站使用位置',
 2: '目前收不到定位訊號',
 3: '定位逾時，仍在嘗試',
};

export function installLocation(bridge) {
 const button = document.createElement('button');
 button.type = 'button';
 button.id = 'traLocate';
 button.setAttribute('aria-label', '我的位置');
 button.setAttribute('aria-pressed', 'false');
 button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.8" class="core"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>';
 const message = document.createElement('p');
 message.id = 'traLocateStatus';
 message.setAttribute('role', 'status');
 message.hidden = true;
 const followTrain = document.getElementById('follow');
 followTrain.after(button);
 followTrain.parentElement.after(message);

 let enabled = false, following = false, watch = null, map = null;
 let marker = null, circle = null, lastFix = 0, messageTimer = null;

 function say(text) {
  clearTimeout(messageTimer);
  message.textContent = text;
  message.hidden = !text;
  if (text) messageTimer = setTimeout(() => { message.hidden = true; }, 5000);
 }
 function render() {
  button.classList.toggle('active', following);
  button.setAttribute('aria-pressed', String(enabled));
 }
 function center() {
  if (!marker) return;
  // Leaflet drops a pan that arrives during a zoom animation, so only pure pans animate.
  const zoom = Math.max(map.getZoom(), 15);
  map.setView(marker.getLatLng(), zoom, {animate: zoom === map.getZoom()});
 }
 function attach() {
  if (map) return true;
  map = bridge.map();
  if (!map || !window.L) { map = null; return false; }
  map.on('dragstart', () => { following = false; render(); });
  // A zoom animation that was already running ends at its own centre; restore ours.
  map.on('zoomend', () => { if (following && marker) map.panTo(marker.getLatLng(), {animate: false}); });
  return true;
 }
 function update({coords}) {
  if (!enabled) return;
  const at = [coords.latitude, coords.longitude], first = !marker;
  if (first) {
   circle = L.circle(at, {radius: coords.accuracy, className: 'tra-me-accuracy', interactive: false,
    weight: 1, color: '#1a73e8', opacity: .35, fillColor: '#1a73e8', fillOpacity: .12}).addTo(map);
   marker = L.marker(at, {interactive: false, keyboard: false, zIndexOffset: 1000,
    icon: L.divIcon({className: 'tra-me', html: '<i></i><b></b>', iconSize: [0, 0]})}).addTo(map);
  } else {
   circle.setLatLng(at).setRadius(coords.accuracy);
   marker.setLatLng(at);
  }
  lastFix = Date.now();
  // GPS course is only meaningful while moving.
  const moving = Number.isFinite(coords.heading) && coords.speed > 1;
  const cone = marker.getElement().querySelector('i');
  cone.hidden = !moving;
  if (moving) cone.style.transform = 'rotate(' + coords.heading + 'deg)';
  marker.getElement().classList.remove('stale');
  message.hidden = true;
  // Following a train takes over from following the user.
  if (following && followTrain.classList.contains('active')) { following = false; render(); }
  if (following) first ? center() : map.panTo(at);
 }
 function fail(error) {
  if (error.code === 1) stop();
  say(MESSAGES[error.code] ?? MESSAGES[2]);
 }
 function listen() {
  watch ??= navigator.geolocation.watchPosition(update, fail,
   {enableHighAccuracy: true, maximumAge: 1000, timeout: 20000});
 }
 function pause() {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null;
 }
 function stop() {
  pause();
  marker?.remove();
  circle?.remove();
  marker = circle = null;
  enabled = following = false;
  render();
 }
 function start(follow) {
  if (!navigator.geolocation) { say('這個瀏覽器不支援定位'); return; }
  if (!attach()) { say('地圖尚未載入完成'); return; }
  enabled = true;
  following = follow;
  render();
  listen();
 }
 button.onclick = () => {
  if (enabled && following) { stop(); return; }
  if (followTrain.classList.contains('active')) followTrain.click();
  if (!enabled) { say('正在取得位置'); start(true); return; }
  following = true;
  render();
  center();
 };
 followTrain.addEventListener('click', () => {
  if (followTrain.classList.contains('active')) { following = false; render(); }
 });
 for (const id of ['fit', 'traFit']) document.getElementById(id)?.addEventListener('click', () => {
  following = false;
  render();
 });
 document.addEventListener('visibilitychange', () => {
  if (!enabled) return;
  if (document.hidden) pause(); else listen();
 });
 setInterval(() => {
  if (marker && Date.now() - lastFix > STALE) marker.getElement()?.classList.add('stale');
 }, 1000);
 return {
  // Show the dot without moving the map when permission was granted earlier.
  async resume() {
   try {
    const permission = await navigator.permissions.query({name: 'geolocation'});
    if (permission.state === 'granted' && !enabled) start(false);
   } catch { /* Permission lookup is unavailable; wait for the button. */ }
  },
 };
}
