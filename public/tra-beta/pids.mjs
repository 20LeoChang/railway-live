import {nextCall} from './lateness.mjs';
import {animate, announcement, boards, currentLook, placeDrum, setTicker} from './pids-looks.mjs';
import {flapSheet} from './pids-flaps.mjs';
import {dateStart} from './routing.mjs';

const NEAR = 1000, SOON = 60; // a train is arriving within both of these, in metres and seconds
const GONE = 30; // seconds a service stays listed after its departure time
const hhmm = seconds => new Date(seconds * 1000).toLocaleTimeString('en-GB',
 {hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Taipei'});

// Upcoming trains at one station, including those that terminate there and take no passengers. The time shown is always the timetable's;
// a running train supplies its delay and whether it has already called here.
// `distance` gives the metres a train still has to run to its call here.
export function departures(schedules, positions, stationId, now, direction = null, distance = () => 0) {
 const running = new Map(positions.map(train => [train.key, train])), rows = [];
 for (const schedule of schedules) {
  if (direction !== null && Number(schedule.direction) !== direction) continue;
  const key = schedule.day + ':' + schedule.no, train = running.get(key), stops = schedule.stops;
  for (let i = 0; i < stops.length; i++) {
   if (stops[i].id !== stationId) continue;
   const base = dateStart(schedule.day) / 1000, known = train && train.delayKnown !== false;
   const terminates = i === stops.length - 1;
   const planned = base + (terminates ? stops[i].arr : stops[i].dep), due = planned + (train?.delay ?? 0) * 60;
   let state = 'later', arrival = base + stops[i].arr + (train?.delay ?? 0) * 60;
   if (train) {
    const next = nextCall(schedule, train);
    if (!train.to && train.from === stationId) state = 'stopped';
    else if (next < 0 || i < next) continue;
    else if (i === next) {
     if (Number.isFinite(train.eta)) arrival = train.eta;
     // A train held outside the station has no speed.
     if (arrival - now <= SOON && train.speed !== 0 && distance(schedule, stops[i], train) <= NEAR) state = 'arriving';
    }
   } else if (due < now - GONE) continue;
   rows.push({terminates, stop: stops[i], key, schedule, train, planned, due, state, delay: known ? train.delay : null});
  }
 }
 return rows.sort((a, b) => a.due - b.due || a.planned - b.planned);
}
// A train shown leaving may be put back a few seconds later, when the record of its arrival
// comes in. It stays listed for a moment so the board does not turn over twice. `standing`
// remembers the trains last seen at the station.
const LEAVING = 15;
export function lingering(rows, standing, now) {
 for (const row of rows) if (row.state === 'stopped') standing.set(row.key, {row, seen: now});
 const listed = new Set(rows.map(row => row.key)), kept = [];
 for (const [key, {row, seen}] of standing) {
  if (now - seen > LEAVING) standing.delete(key);
  else if (!listed.has(key)) kept.push(row);
 }
 return kept.length ? [...kept, ...rows].sort((a, b) => a.due - b.due || a.planned - b.planned) : rows;
}

// Without the live feed nothing is known about any train, so none is called on time.
export function statusText({terminates, state, delay}, live = true) {
 if (terminates) return '不載客';
 if (!live) return '無資料';
 if (state === 'stopped') return '停靠中';
 if (state === 'arriving') return '進站中';
 return delay > 0 ? '晚' + delay + '分' : delay < 0 ? '早' + -delay + '分' : '準點';
}

const VIA = {mountain: '山', coastal: '海', southlink: '南迴', neiwan: '內灣', liujia: '六家', jiji: '集集', shalun: '沙崙', pingxi: '平溪', shenao: '深澳'};
// The first named line a train takes after this station; "-" when none lies ahead.
// `route` comes from Network.route and `stop` is the schedule's call at the station.
export function viaLine(lines, route, stop) {
 const east = lines.east, hualien = east.indexOf('7000'), suao = east.indexOf('7130');
 const visit = route.visits.find(v => v.stop && v.id === stop.id && v.dep === stop.dep);
 if (!visit) return '-';
 const ahead = route.legs.filter(leg => leg.start >= visit.x - .01);
 // A train ending here is labelled by the mountain or coastal line it arrived on.
 if (!ahead.length) return {mountain: '山', coastal: '海'}[route.legs.at(-1)?.e.line] ?? '-';
 for (const {a, b, e} of ahead) {
  // Liujia trains share the Neiwan line between Hsinchu and Zhuzhong.
  if (e.line === 'neiwan' && route.legs.some(leg => leg.e.line === 'liujia')) return VIA.liujia;
  if (VIA[e.line]) return VIA[e.line];
  if (e.line !== 'east') continue;
  const at = Math.min(east.indexOf(a), east.indexOf(b));
  // The Yilan line is named only when no other named line follows; Taipei to Taitung reads as Beihui.
  if (at < hualien) return '東線';
  if (at < suao) return '北迴';
 }
 return ahead.some(leg => ['east', 'suao'].includes(leg.e.line)) ? '宜蘭' : '-';
}

// Seven-segment digits like the clock on the station board.
const SEGMENTS = {a: 'M3 1h8l-2 2H5z', b: 'M12 2v8l-2-1V4z', c: 'M12 12v8l-2-2v-5z', d: 'M3 21h8l-2-2H5z', e: 'M2 12v8l2-2v-5z', f: 'M2 2v8l2-1V4z', g: 'M3 11l1.5-1h5l1.5 1-1.5 1h-5z'};
const DIGITS = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'];
const digit = value => '<svg viewBox="0 0 14 22" aria-hidden="true">' + [...DIGITS[value]].map(s => '<path d="' + SEGMENTS[s] + '"/>').join('') + '</svg>';

const LED_DOTS = 282; // the sign's width, lamps and side plate together
const COLUMNS = ['時間', '開往', '車次', '車種', '經由', '狀態'];
// Compass names only make sense along the western main line.
const WESTERN = ['west', 'mountain', 'coastal', 'south', 'chengzhui'];
const panel = side => '<section class="tra-pids-panel ' + side + '"><div><h2></h2><div class="tra-pids-row tra-pids-head">' +
 '</div><div class="tra-pids-rows"></div><div class="tra-pids-ticker"><div><span></span></div></div>' +
 '<aside><strong></strong><small>現在時刻 Clock</small><time></time></aside></div></section>';
const HEAD = COLUMNS.map(text => '<span>' + text + '</span>').join('');
const analog = () => '<svg class="tra-pids-analog" viewBox="-50 -50 100 100" aria-hidden="true"><circle r="48"/>' +
 Array.from({length: 12}, (_, i) => {
  const angle = (i + 1) * Math.PI / 6;
  return '<text x="' + (Math.sin(angle) * 39).toFixed(1) + '" y="' + (-Math.cos(angle) * 39).toFixed(1) + '">' + (i + 1) + '</text>';
 }).join('') + '<path class="hour" d="M0 6V-24"/><path class="minute" d="M0 8V-35"/><circle class="pin" r="2.5"/></svg>';

export function installPids({schedules, positions, live, network, route, name, kind, open}) {
 const root = document.createElement('section');
 root.id = 'traPids';
 root.hidden = true;
 root.setAttribute('role', 'dialog');
 root.setAttribute('aria-modal', 'true');
 root.setAttribute('aria-label', '模擬車站看板');
 root.innerHTML = '<div class="tra-pids-stage"><header><b></b><button type="button" class="tra-pids-turn">轉為橫式</button><button type="button" class="tra-pids-close" aria-label="關閉看板">✕</button></header>' +
  '<div class="tra-pids-screen">' + panel('up') + '<div class="tra-pids-clock">' + analog() + '<div><p></p><time></time></div><h1></h1></div>' + panel('down') + '</div></div>';
 document.body.append(root);
 const find = selector => root.querySelector(selector);
 const title = find('header b'), times = [...root.querySelectorAll('time')], date = find('.tra-pids-clock p'), turn = find('.tra-pids-turn');
 // Even-numbered trains run clockwise (direction 0), which is northbound in the west.
 const panels = [find('.up'), find('.down')].map((element, direction) =>
  ({direction, heading: element.querySelector('h2'), head: element.querySelector('.tra-pids-head'), body: element.querySelector('.tra-pids-rows'),
   ticker: element.querySelector('.tra-pids-ticker'), side: element.querySelector('aside strong')}));
 let station = null, timer = null, lock = null, opener = null, turned = false, look = null, drums = {places: []}, standing = [new Map(), new Map()];

 async function keepAwake() {
  try {
   const next = await navigator.wakeLock?.request('screen');
   if (root.hidden) next?.release(); else lock = next;
  } catch { /* The board still works when the screen may sleep. */ }
 }
 // Routes do not change while a timetable is loaded, so each call is worked out once.
 const viaCache = new WeakMap();
 function via({schedule, stop}) {
  if (!viaCache.has(stop)) viaCache.set(stop, viaLine(network().lines, route(schedule), stop));
  return viaCache.get(stop);
 }
 const routes = new WeakMap();
 function distance(schedule, stop, train) {
  if (!routes.has(schedule)) routes.set(schedule, route(schedule));
  const visit = routes.get(schedule).visits.find(v => v.stop && v.id === stop.id && v.dep === stop.dep);
  return visit && Number.isFinite(train.x) ? visit.x - train.x : 0;
 }
 function createRow() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tra-pids-row';
  button.innerHTML = boards[look]?.cells ?? '<span></span>'.repeat(COLUMNS.length);
  const choose = key => { if (!key) return; close(); open(key); };
  button.onclick = () => choose(button.dataset.key);
  // Safari may drop the click it derives from a tap while the board is updating, so a tap
  // is handled when the finger lifts. Cancelling it stops a late click reaching the page below.
  let press = null;
  button.addEventListener('touchstart', event => {
   const touch = event.touches[0];
   press = event.touches.length === 1 ? {x: touch.clientX, y: touch.clientY, key: button.dataset.key} : null;
  }, {passive: true});
  button.addEventListener('touchcancel', () => { press = null; });
  button.addEventListener('touchend', event => {
   const start = press, touch = event.changedTouches[0];
   press = null;
   if (!start || Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 15) return;
   event.preventDefault();
   choose(start.key);
  });
  return button;
 }
 // Returns whether text that was already showing has changed.
 function put(element, text) {
  const old = element.textContent;
  if (old !== text) element.textContent = text;
  return Boolean(old) && old !== text;
 }
 function fill(button, row) {
  const {schedule} = row, cells = button.children, label = kind(row);
  const local = label.name.startsWith('區間');
  const sameTrain = button.dataset.key === row.key;
  button.dataset.key = row.key;
  const state = row.terminates ? 'closed' : row.state === 'later' && row.delay > 0 ? 'late' : row.state;
  button.className = 'tra-pids-row ' + state + (local ? '' : ' express') + (/^(普悠瑪|復興)$/.test(label.name) ? ' dark' : '') + (label.name.length > 3 ? ' long' : '');
  button.style.setProperty('--kind', label.color);
  put(cells[0], hhmm(row.planned));
  put(cells[1], name(schedule.stops.at(-1).id));
  put(cells[2], schedule.no);
  put(cells[3], label.name + (/^(自強|莒光|復興)$/.test(label.name) ? '號' : ''));
  put(cells[4], via(row));
  if (put(cells[5], statusText(row, live())) && sameTrain) animate(cells[5], [{opacity: 0, transform: 'translateY(60%)'}, {opacity: 1, transform: 'none'}], {duration: 350});
 }
 // What the split-flap and LED boards write for a train.
 function describe(row) {
  const {schedule} = row, stops = schedule.stops;
  return {key: row.key, no: schedule.no, dest: name(stops.at(-1).id), type: kind(row).name, via: via(row), time: hhmm(row.planned),
   status: statusText(row, live()), live: live(), state: row.terminates ? 'closed' : row.state, late: row.delay,
   calls: stops.slice(stops.indexOf(row.stop) + 1).map(stop => name(stop.id))};
 }
 function fillBoard(board, button, item) {
  button.dataset.key = item?.key ?? '';
  button.disabled = !item;
  button.className = 'tra-pids-row ' + (!item ? 'blank' : item.state === 'later' && item.late > 0 ? 'late' : item.state);
  board.fill(button, item, drums);
 }
 function dress() {
  if (look === currentLook()) return;
  look = currentLook();
  root.dataset.look = look;
  for (const panel of panels) {
   panel.sheet?.remove();
   panel.head.innerHTML = boards[look]?.head ?? HEAD;
   panel.body.replaceChildren();
   panel.sheet = look === 'flap' ? flapSheet(panel.body) : null;
  }
 }
 function render() {
  const now = Date.now() / 1000, stage = find('.tra-pids-stage');
  // The turned board swaps the viewport's sides.
  const width = turned ? innerHeight : innerWidth, height = turned ? innerWidth : innerHeight;
  stage.classList.toggle('turned', turned);
  stage.classList.toggle('wide', width > height);
  // Whole device pixels keep the LED dots even.
  const face = look === 'led' ? panels[0].body.closest('section').clientWidth : 0;
  const dot = Math.max(2, Math.floor(face * devicePixelRatio / LED_DOTS)) / devicePixelRatio;
  root.style.setProperty('--dot', dot + 'px');
  const board = boards[look];
  for (const {direction, body, ticker, sheet} of panels) {
   const rows = lingering(departures(schedules(), positions(), station.id, now, direction, distance), standing[direction], now);
   const count = Math.max(1, Math.floor(body.clientHeight / (parseFloat(getComputedStyle(body).fontSize) * (board?.height ?? 2.3))));
   if (board) {
    const items = rows.slice(0, count).map(describe), lines = Math.min(count, board.most ?? count);
    while (body.children.length > lines) body.lastChild.remove();
    while (body.children.length < lines) body.append(createRow());
    [...body.children].forEach((element, i) => fillBoard(board, element, items[i]));
    sheet?.refresh();
    if (look === 'led') setTicker(ticker, announcement(items[0]), dot);
    continue;
   }
   const shown = rows.slice(0, count);
   const previous = [...body.children].map(element => element.dataset.key);
   body.querySelector('.tra-pids-empty')?.remove();
   while (body.children.length > shown.length) body.lastChild.remove();
   while (body.children.length < shown.length) body.append(createRow());
   // When the first train leaves, the rest roll up one line, as on the real board.
   const rolled = shown.length && body.children[0].dataset.key && body.children[0].dataset.key !== shown[0].key && previous[1] === shown[0].key;
   shown.forEach((row, i) => fill(body.children[i], row));
   if (rolled) for (const element of body.children) animate(element, [{transform: 'translateY(100%)'}, {transform: 'none'}], {duration: 500});
   if (!shown.length) body.innerHTML = '<p class="tra-pids-empty">目前沒有可顯示的列車</p>';
  }
  const at = hhmm(now), [hour, minute] = at.split(':').map(Number);
  if (times[0].dateTime !== at) {
   for (const time of times) {
    time.dateTime = at;
    time.setAttribute('aria-label', at);
    time.innerHTML = digit(at[0]) + digit(at[1]) + '<i>:</i>' + digit(at[3]) + digit(at[4]);
   }
   put(date, new Date(now * 1000 + 28800000).toISOString().slice(0, 10).replaceAll('-', ' / '));
   find('.hour').setAttribute('transform', 'rotate(' + (hour % 12 * 30 + minute / 2) + ')');
   find('.minute').setAttribute('transform', 'rotate(' + minute * 6 + ')');
  }
 }
 function close() {
  if (root.hidden) return;
  root.hidden = true;
  document.body.classList.remove('tra-pids-open');
  clearInterval(timer);
  lock?.release();
  lock = null;
  opener?.focus();
 }
 function show(next) {
  station = next;
  standing = [new Map(), new Map()];
  opener = document.activeElement;
  dress();
  drums = {places: placeDrum(network().lines, name)};
  title.textContent = station.name + '車站 · 模擬看板';
  find('.tra-pids-clock h1').textContent = station.name + '站最近開行列車時刻表';
  const western = WESTERN.some(line => network().lines[line].includes(station.id));
  panels.forEach(({direction, heading, side}) => {
   heading.innerHTML = western ? ['北上 <small>Northbound</small>', '南下 <small>Southbound</small>'][direction]
    : ['順行 <small>Clockwise</small>', '逆行 <small>Counterclockwise</small>'][direction];
   side.innerHTML = heading.innerHTML;
  });
  root.hidden = false;
  document.body.classList.add('tra-pids-open');
  render();
  clearInterval(timer);
  timer = setInterval(render, 1000);
  find('.tra-pids-close').focus();
  keepAwake();
 }
 turn.onclick = () => { turned = !turned; turn.textContent = turned ? '轉為直式' : '轉為橫式'; render(); render(); animate(find('.tra-pids-screen'), [{opacity: 0}, {opacity: 1}], {duration: 350}); };
 find('.tra-pids-close').onclick = close;
 document.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
 // Safari on iPhone shows :active styles only when the page listens for touches.
 document.addEventListener('touchstart', () => {}, {passive: true});
 document.addEventListener('visibilitychange', () => { if (!document.hidden && !root.hidden) { render(); keepAwake(); } });
 addEventListener('resize', () => { if (!root.hidden) render(); });
 return {show};
}
