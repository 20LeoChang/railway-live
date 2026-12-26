import {dateStart} from './routing.mjs';

const GONE = 30; // seconds a service stays listed after its departure time
const hhmm = seconds => new Date(seconds * 1000).toLocaleTimeString('en-GB',
 {hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Taipei'});

// Upcoming departures from one station. The time shown is always the timetable's;
// a running train supplies its delay and whether it has already called here.
export function departures(schedules, positions, stationId, now, direction = null) {
 const running = new Map(positions.map(train => [train.key, train])), rows = [];
 for (const schedule of schedules) {
  if (direction !== null && Number(schedule.direction) !== direction) continue;
  const key = schedule.day + ':' + schedule.no, train = running.get(key), stops = schedule.stops;
  for (let i = 0; i < stops.length - 1; i++) {
   if (stops[i].id !== stationId) continue;
   const base = dateStart(schedule.day) / 1000, known = train && train.delayKnown !== false;
   const planned = base + stops[i].dep, due = planned + (train?.delay ?? 0) * 60;
   let state = 'later', arrival = base + stops[i].arr + (train?.delay ?? 0) * 60;
   if (train) {
    const next = stops.findIndex(stop => stop.id === train.next);
    if (!train.to && train.from === stationId) state = 'stopped';
    else if (next < 0 || i < next) continue;
    else if (i === next) {
     if (Number.isFinite(train.eta)) arrival = train.eta;
     if (arrival - now <= 60) state = 'arriving';
    }
   } else if (due < now - GONE) continue;
   rows.push({key, schedule, train, index: i, planned, due, state, delay: known ? train.delay : null});
  }
 }
 return rows.sort((a, b) => a.due - b.due || a.planned - b.planned);
}
export function statusText({train, state, delay}) {
 if (state === 'stopped') return '停靠中';
 if (state === 'arriving') return '進站中';
 if (delay === null) return train ? '依表定' : '表定';
 return delay > 0 ? '晚' + delay + '分' : delay < 0 ? '早' + -delay + '分' : '準點';
}

// Seven-segment digits like the clock on the station board.
const SEGMENTS = {a: 'M3 1h8l-2 2H5z', b: 'M12 2v8l-2-1V4z', c: 'M12 12v8l-2-2v-5z', d: 'M3 21h8l-2-2H5z', e: 'M2 12v8l2-2v-5z', f: 'M2 2v8l2-1V4z', g: 'M3 11l1.5-1h5l1.5 1-1.5 1h-5z'};
const DIGITS = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'];
const digit = value => '<svg viewBox="0 0 14 22" aria-hidden="true">' + [...DIGITS[value]].map(s => '<path d="' + SEGMENTS[s] + '"/>').join('') + '</svg>';

const COLUMNS = ['時間', '開往', '車次', '車種', '經由', '月台', '狀態', '沿途停靠'];
// Compass names only make sense along the western main line.
const WESTERN = ['west', 'mountain', 'coastal', 'south', 'chengzhui'];
const panel = side => '<section class="tra-pids-panel ' + side + '"><div><h2></h2><div class="tra-pids-row tra-pids-head">' +
 COLUMNS.map(text => '<span>' + text + '</span>').join('') + '</div><div class="tra-pids-rows"></div></div></section>';
const analog = () => '<svg class="tra-pids-analog" viewBox="-50 -50 100 100" aria-hidden="true"><circle r="48"/>' +
 Array.from({length: 12}, (_, i) => {
  const angle = (i + 1) * Math.PI / 6;
  return '<text x="' + (Math.sin(angle) * 39).toFixed(1) + '" y="' + (-Math.cos(angle) * 39).toFixed(1) + '">' + (i + 1) + '</text>';
 }).join('') + '<path class="hour" d="M0 6V-24"/><path class="minute" d="M0 8V-35"/><circle class="pin" r="2.5"/></svg>';

export function installPids({schedules, positions, network, name, kind, open}) {
 const root = document.createElement('section');
 root.id = 'traPids';
 root.hidden = true;
 root.setAttribute('role', 'dialog');
 root.setAttribute('aria-modal', 'true');
 root.setAttribute('aria-label', '模擬車站看板');
 root.innerHTML = '<div class="tra-pids-stage"><header><b></b><button type="button" class="tra-pids-turn">轉為橫式</button><button type="button" class="tra-pids-close" aria-label="關閉看板">✕</button></header>' +
  '<div class="tra-pids-screen">' + panel('up') + '<div class="tra-pids-clock">' + analog() + '<div><p></p><time></time></div></div>' + panel('down') + '</div></div>';
 document.body.append(root);
 const find = selector => root.querySelector(selector);
 const title = find('header b'), time = find('time'), date = find('.tra-pids-clock p'), turn = find('.tra-pids-turn');
 // Even-numbered trains run clockwise (direction 0), which is northbound in the west.
 const panels = [find('.up'), find('.down')].map((element, direction) =>
  ({direction, heading: element.querySelector('h2'), body: element.querySelector('.tra-pids-rows')}));
 let station = null, timer = null, lock = null, opener = null, turned = false, platforms = {}, platformsAt = 0;

 async function keepAwake() {
  try {
   const next = await navigator.wakeLock?.request('screen');
   if (root.hidden) next?.release(); else lock = next;
  } catch { /* The board still works when the screen may sleep. */ }
 }
 async function loadPlatforms() {
  if (Date.now() - platformsAt < 60000) return;
  platformsAt = Date.now();
  try {
   const reply = await fetch('/api/tra-platforms', {cache: 'no-store', signal: AbortSignal.timeout(20000)});
   if (reply.ok) platforms = (await reply.json()).platforms ?? {};
  } catch { /* Platforms stay blank until the next attempt. */ }
 }
 function createRow() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tra-pids-row';
  button.innerHTML = '<span></span>'.repeat(7) + '<span class="stops"><i></i></span>';
  button.onclick = () => { const key = button.dataset.key; close(); open(key); };
  return button;
 }
 function put(element, text) { if (element.textContent !== text) element.textContent = text; }
 function fill(button, row) {
  const {schedule} = row, cells = button.children, label = kind(row), line = Number(schedule.tripLine);
  const local = label.name.startsWith('區間');
  button.dataset.key = row.key;
  button.disabled = !row.train;
  button.className = 'tra-pids-row ' + row.state + (local ? '' : ' express') + (row.delay > 0 && row.state === 'later' ? ' late' : '');
  button.style.setProperty('--kind', label.color);
  put(cells[0], hhmm(row.planned));
  put(cells[1], name(schedule.stops.at(-1).id));
  put(cells[2], schedule.no);
  put(cells[3], label.name + (/^(自強|莒光|復興)$/.test(label.name) ? '號' : ''));
  put(cells[4], line === 1 ? '山' : line === 2 ? '海' : '');
  put(cells[5], platforms[station.id]?.[schedule.no] ?? '');
  put(cells[6], statusText(row));
  const calls = cells[7].firstChild, text = schedule.stops.slice(row.index + 1).map(stop => name(stop.id)).join('、');
  if (calls.textContent !== text) {
   calls.textContent = text;
   calls.style.animationDuration = Math.max(6, text.length * .42) + 's';
  }
 }
 function render() {
  const now = Date.now() / 1000, stage = find('.tra-pids-stage');
  // The turned board swaps the viewport's sides.
  const width = turned ? innerHeight : innerWidth, height = turned ? innerWidth : innerHeight;
  stage.classList.toggle('turned', turned);
  stage.classList.toggle('wide', width > height);
  for (const {direction, body} of panels) {
   const rows = departures(schedules(), positions(), station.id, now, direction);
   const count = Math.max(1, Math.floor(body.clientHeight / (parseFloat(getComputedStyle(body).fontSize) * 2.3)));
   const shown = rows.slice(0, count);
   body.querySelector('.tra-pids-empty')?.remove();
   while (body.children.length > shown.length) body.lastChild.remove();
   while (body.children.length < shown.length) body.append(createRow());
   shown.forEach((row, i) => fill(body.children[i], row));
   if (!shown.length) body.innerHTML = '<p class="tra-pids-empty">目前沒有可顯示的列車</p>';
  }
  const at = hhmm(now), [hour, minute] = at.split(':').map(Number);
  if (time.dateTime !== at) {
   time.dateTime = at;
   time.setAttribute('aria-label', at);
   time.innerHTML = digit(at[0]) + digit(at[1]) + '<i>:</i>' + digit(at[3]) + digit(at[4]);
   put(date, new Date(now * 1000 + 28800000).toISOString().slice(0, 10).replaceAll('-', ' / '));
   find('.hour').setAttribute('transform', 'rotate(' + (hour % 12 * 30 + minute / 2) + ')');
   find('.minute').setAttribute('transform', 'rotate(' + minute * 6 + ')');
  }
  loadPlatforms();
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
  opener = document.activeElement;
  title.textContent = station.name + '車站 · 模擬看板';
  const western = WESTERN.some(line => network().lines[line].includes(station.id));
  panels.forEach(({direction, heading}) => {
   heading.innerHTML = western ? ['北上 <small>Northbound</small>', '南下 <small>Southbound</small>'][direction]
    : ['順行 <small>Clockwise</small>', '逆行 <small>Counterclockwise</small>'][direction];
  });
  root.hidden = false;
  document.body.classList.add('tra-pids-open');
  render();
  clearInterval(timer);
  timer = setInterval(render, 1000);
  find('.tra-pids-close').focus();
  keepAwake();
 }
 turn.onclick = () => { turned = !turned; turn.textContent = turned ? '轉為直式' : '轉為橫式'; render(); render(); };
 find('.tra-pids-close').onclick = close;
 document.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
 document.addEventListener('visibilitychange', () => { if (!document.hidden && !root.hidden) { render(); keepAwake(); } });
 addEventListener('resize', () => { if (!root.hidden) render(); });
 return {show};
}
