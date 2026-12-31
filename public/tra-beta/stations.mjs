import {departures} from './pids.mjs';

const TRA_COLOR = '#080981', RECENT_KEY = 'railway-live:recent-stations';
// Browsable lines, cut from the network's longer sequences at the junction stations.
const LINES = [
 ['縱貫線北段', 'west'], ['山線', 'mountain'], ['海線', 'coastal'],
 ['縱貫線南段', 'south', null, '4400'], ['屏東線', 'south', '4400', null], ['南迴線', 'southlink'],
 ['臺東線', 'east', null, '7000'], ['北迴線', 'east', '7000', '7130'], ['宜蘭線', 'east', '7130', null], ['蘇澳支線', 'suao'],
 ['平溪線', 'pingxi'], ['深澳線', 'shenao'], ['內灣線', 'neiwan'], ['六家線', 'liujia'], ['集集線', 'jiji'], ['沙崙線', 'shalun'],
];
// Systems without station positions: the original page's own boards.
const REGIONS = [['north', '淡海、安坑輕軌與中運量'], ['ty', '桃園捷運'], ['tc', '臺中捷運'], ['kh', '高雄捷運']];
const plain = text => String(text ?? '').toLowerCase().replaceAll('台', '臺');
const isLight = color => {
 const [r, g, b] = (String(color).match(/^#(..)(..)(..)$/) ?? [0, 0, 0, 0]).slice(1).map(x => parseInt(x, 16));
 return r * .299 + g * .587 + b * .114 > 165;
};
const hhmm = seconds => new Date(seconds * 1000).toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Taipei'});

export function lineStations(network, [, key, from, to]) {
 const ids = network.lines[key];
 return ids.slice(from ? ids.indexOf(from) : 0, to ? ids.indexOf(to) + 1 : undefined).filter(id => !id.startsWith('X-'));
}

export function installStations(bridge, {esc, network, schedules, positions, name, openTRA}) {
 const root = document.createElement('main');
 root.id = 'traStationPage';
 root.hidden = true;
 root.innerHTML = '<div class="tra-station-home"><div class="tra-station-search"><input id="traStationSearch" type="search" aria-label="搜尋車站" placeholder="搜尋臺鐵、捷運車站" autocomplete="off">' +
  '<div role="group" aria-label="系統"><button type="button" data-system="" aria-pressed="true">全部</button><button type="button" data-system="tra" aria-pressed="false">臺鐵</button><button type="button" data-system="metro" aria-pressed="false">捷運</button></div></div>' +
  '<section class="panel" data-results hidden></section>' +
  '<div data-home><section class="panel"><div class="row spread"><h2>附近車站</h2><button type="button" id="traGps">重新定位</button></div><p id="traGpsStatus" role="status"></p><div data-nearby></div></section>' +
  '<section class="panel" data-recent-panel hidden><h2>最近看過</h2><div data-recent></div></section>' +
  '<section class="panel"><h2>依路線找車站</h2><div data-lines></div></section>' +
  '<section class="panel" data-regions><h2>其他系統看板</h2>' + REGIONS.map(([id, label]) => '<button type="button" class="tra-station-row" data-region-board="' + id + '"><span class="tra-station-name"><b>' + label + '</b></span><span class="tra-station-more">›</span></button>').join('') + '</section></div></div>' +
  '<header class="tra-metro-head" hidden><button type="button">‹ 車站</button><b></b></header>';
 bridge.root.after(root);
 const find = selector => root.querySelector(selector);
 const query = find('input'), results = find('[data-results]'), home = find('[data-home]');
 const nearbyList = find('[data-nearby]'), state = find('#traGpsStatus');
 let system = '', nearby = [], metro = null, visible = false, asked = false, lines = [];

 const all = () => [
  ...Object.values(network()?.stations ?? {}).filter(s => !s.id.startsWith('X-')).map(s => ({...s, line: '臺鐵', system: 'tra', color: TRA_COLOR})),
  ...(bridge.stations?.() ?? []).map(s => ({...s, system: 'metro'})),
 ];
 const allowed = station => !system || station.system === system;
 function row(station, extra = '') {
  const badge = station.system === 'tra' ? '臺鐵' : station.id;
  const distance = station.distance == null ? '' : station.distance < 1000 ? Math.round(station.distance) + ' m' : (station.distance / 1000).toFixed(1) + ' km';
  return '<button type="button" class="tra-station-row" data-station="' + esc(station.id) + '" data-kind="' + station.system + '"><span class="tra-station-icon" style="background:' + esc(station.color || '#0875af') + (isLight(station.color) ? ';color:#24313f' : '') + '">' + esc(badge) + '</span>' +
   '<span class="tra-station-name"><b>' + esc(station.name) + '</b><small>' + (extra || esc(station.line)) + '</small></span><span class="tra-station-more">' + distance + ' ›</span></button>';
 }
 function replace(element, html) { if (element.innerHTML !== html) element.innerHTML = html; }
 function nextTrains(station) {
  if (station.system !== 'tra') return '';
  const now = Date.now() / 1000;
  return [0, 1].map(direction => departures(schedules(), positions(), station.id, now, direction).find(item => !item.terminates))
   .filter(Boolean).map(item => '<i>' + hhmm(item.planned) + ' 往' + esc(name(item.schedule.stops.at(-1).id)) + '</i>').join('');
 }
 function recent() { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) ?? []; } catch { return []; } }
 function remember(id) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recent().filter(x => x !== id)].slice(0, 6))); } catch { /* Private browsing. */ }
 }
 function render() {
  if (!visible || metro) return;
  const text = plain(query.value.trim()), stations = all().filter(allowed);
  results.hidden = !text;
  home.hidden = Boolean(text);
  if (text) {
   const found = stations.filter(s => plain(s.name).includes(text) || plain(s.id).includes(text))
    .sort((a, b) => plain(b.name).startsWith(text) - plain(a.name).startsWith(text) || a.name.length - b.name.length);
   replace(results, found.slice(0, 40).map(s => row(s)).join('') || '<p>找不到這個車站</p>');
   return;
  }
  replace(nearbyList, nearby.filter(allowed).slice(0, 5).map(s => row(s, nextTrains(s))).join(''));
  const byId = new Map(stations.map(s => [s.id, s])), seen = recent().map(id => byId.get(id)).filter(Boolean);
  find('[data-recent-panel]').hidden = !seen.length;
  replace(find('[data-recent]'), seen.map(s => row(s)).join(''));
  renderLines(byId);
 }
 // Built once per system filter so an opened line stays open while times refresh.
 function renderLines(byId) {
  const key = system + ':' + byId.size;
  if (lines === key || !byId.size) return;
  lines = key;
  const groups = [];
  if (system !== 'metro' && network()) for (const line of LINES) groups.push([line[0], TRA_COLOR, lineStations(network(), line).map(id => byId.get(id))]);
  if (system !== 'tra') {
   const metros = new Map();
   for (const s of byId.values()) if (s.system === 'metro') { if (!metros.has(s.line)) metros.set(s.line, []); metros.get(s.line).push(s); }
   for (const [line, stations] of metros) groups.push([line, stations[0].color, stations.sort((a, b) => a.id.localeCompare(b.id, 'en', {numeric: true}))]);
  }
  find('[data-lines]').innerHTML = groups.map(([label, color, stations]) => '<details><summary><i style="background:' + esc(color || '#0875af') + '"></i>' + esc(label) + '<small>' + stations.length + ' 站</small></summary>' + stations.map(s => row(s)).join('') + '</details>').join('');
 }
 function locate(manual) {
  if (!navigator.geolocation) { state.textContent = '這個瀏覽器不支援定位，請用搜尋或路線找車站'; return; }
  if (!nearby.length || manual) state.textContent = '正在取得位置';
  navigator.geolocation.getCurrentPosition(({coords}) => {
   const rad = Math.PI / 180;
   nearby = all().filter(s => s.ll?.every(Number.isFinite)).map(s => {
    const a = Math.sin((s.ll[0] - coords.latitude) * rad / 2) ** 2 +
     Math.cos(coords.latitude * rad) * Math.cos(s.ll[0] * rad) * Math.sin((s.ll[1] - coords.longitude) * rad / 2) ** 2;
    return {...s, distance: 12742000 * Math.asin(Math.sqrt(Math.min(1, a)))};
   }).sort((a, b) => a.distance - b.distance);
   state.textContent = '';
   render();
  }, () => { state.textContent = nearby.length ? '' : '無法取得位置，請用搜尋或路線找車站'; }, {timeout: 10000, maximumAge: 30000});
 }
 function layout() {
  root.hidden = !visible;
  find('.tra-station-home').hidden = Boolean(metro);
  find('.tra-metro-head').hidden = !metro;
  if (metro) find('.tra-metro-head b').textContent = metro.name;
  // The metro board below belongs to the original page and shows only for a chosen station.
  document.body.classList.toggle('tra-station-list', visible && !metro);
  document.body.classList.toggle('tra-region-board', visible && Boolean(metro?.region));
 }
 function open(id) {
  const station = all().find(s => s.id === id);
  if (!station) return;
  remember(id);
  if (station.system === 'tra') { openTRA(station); render(); return; }
  metro = station;
  layout();
  bridge.openStation(id);
  scrollTo(0, 0);
 }
 function openRegion(id) {
  metro = {name: REGIONS.find(([key]) => key === id)[1], region: id};
  layout();
  bridge.openRegion(id);
  scrollTo(0, 0);
 }
 function reset() { metro = null; layout(); render(); }
 root.onclick = event => {
  const station = event.target.closest('[data-station]'), filter = event.target.closest('[data-system]');
  if (station) open(station.dataset.station);
  const board = event.target.closest('[data-region-board]');
  if (board) openRegion(board.dataset.regionBoard);
  if (filter) {
   system = filter.dataset.system;
   for (const button of root.querySelectorAll('[data-system]')) button.setAttribute('aria-pressed', String(button === filter));
   render();
  }
 };
 find('#traGps').onclick = () => locate(true);
 find('.tra-metro-head button').onclick = reset;
 query.oninput = render;
 document.querySelector('[data-page="station"]').addEventListener('click', reset);
 setInterval(render, 5000);
 return {
  open,
  render,
  page(current) {
   visible = current === 'station';
   if (!visible) metro = null;
   layout();
   render();
   if (visible && !asked) {
    asked = true;
    // Ask for the position straight away only when that cannot raise a prompt.
    navigator.permissions?.query({name: 'geolocation'}).then(p => {
     if (p.state === 'granted') locate(); else state.textContent = '按「重新定位」列出最近的 5 個車站';
    }).catch(() => { state.textContent = '按「重新定位」列出最近的 5 個車站'; });
   }
  },
 };
}
