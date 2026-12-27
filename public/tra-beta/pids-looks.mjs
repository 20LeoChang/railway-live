// The three faces of the station board. Each one lays out its own header and rows;
// pids.mjs decides which trains to show.
const KEY = 'railway-live:pids-look';
export const LOOKS = [
 {id: 'modern', name: '新版', note: '大廳液晶看板'},
 {id: 'flap', name: '翻頁式', note: '翻牌時刻表'},
 {id: 'led', name: 'LED', note: '月台跑馬燈'},
];
let chosen = null;
export function currentLook() {
 if (!chosen) {
  try { chosen = localStorage.getItem(KEY); } catch { /* Storage may be off. */ }
  if (!LOOKS.some(look => look.id === chosen)) chosen = 'modern';
 }
 return chosen;
}
export function chooseLook(id) {
 chosen = id;
 try { localStorage.setItem(KEY, id); } catch { /* Kept until the page closes. */ }
}

const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? {matches: true};
export function animate(element, frames, options) {
 return still.matches ? null : element.animate(frames, {easing: 'cubic-bezier(.2,.7,.2,1)', ...options});
}

// ---- Split flap ----
const TURN = 90; // ms per leaf
function leaf(text, half) {
 const element = document.createElement('i');
 element.className = 'leaf ' + half;
 element.textContent = text;
 element.setAttribute('aria-hidden', 'true');
 return element;
}
async function turnLeaf(flap, from, to) {
 const label = flap.firstChild, falling = leaf(from, 'top'), under = leaf(from, 'bottom'), landing = leaf(to, 'bottom');
 label.textContent = to;
 landing.style.visibility = 'hidden';
 flap.append(under, falling, landing);
 try {
  await falling.animate([{transform: 'rotateX(0)'}, {transform: 'rotateX(-90deg)'}], {duration: TURN / 2, easing: 'ease-in', fill: 'forwards'}).finished;
  landing.style.visibility = '';
  await landing.animate([{transform: 'rotateX(90deg)'}, {transform: 'rotateX(0)'}], {duration: TURN / 2, easing: 'ease-out'}).finished;
 } catch { /* The board was closed mid-turn. */ }
 falling.remove(); under.remove(); landing.remove();
}
// The leaves a drum passes on its way from one face to the next.
export function leavesBetween(from, to) {
 if (/^\d$/.test(to)) {
  const start = /^\d$/.test(from) ? Number(from) : -1, leaves = [];
  for (let n = start; ; ) { n = (n + 1) % 10; leaves.push(String(n)); if (n === Number(to)) return leaves; }
 }
 return ['', to].slice(to === '' || from === '' ? 1 : 0);
}
export function setFlap(flap, text) {
 if (flap.dataset.value === text) return;
 flap.dataset.value = text;
 flap.classList.toggle('squeeze', text.length > 3);
 if (still.matches || !flap.isConnected || document.hidden) { flap.firstChild.textContent = text; return; }
 if (flap.turning) return; // The running turn carries on to the newest value.
 flap.turning = (async () => {
  while (flap.firstChild.textContent !== flap.dataset.value) {
   const target = flap.dataset.value;
   for (const next of leavesBetween(flap.firstChild.textContent, target)) {
    if (!flap.isConnected) { flap.firstChild.textContent = flap.dataset.value; break; }
    if (next !== flap.firstChild.textContent) await turnLeaf(flap, flap.firstChild.textContent, next);
   }
  }
  flap.turning = null;
 })();
}
const flap = (name = '') => '<b class="flap ' + name + '" data-value=""><i></i></b>';
const both = (zh, en) => '<span>' + zh + '<small>' + en + '</small></span>';

const flapBoard = {
 head: '<span></span>' + both('開往', 'DESTINATION') + both('車次', 'TRAIN NO.') + both('經由', 'VIA') + both('車種', 'TYPE') + both('開車時刻', 'DEPT. TIME') + both('備註', 'REMARKS'),
 cells: '<span class="lamps"><i></i><i></i></span><span>' + flap('wide') + '</span><span>' + flap('digit').repeat(4) + '</span><span>' + flap('wide') + '</span><span>' + flap('wide type') + '</span><span>' +
  flap('digit').repeat(2) + '<em>:</em>' + flap('digit').repeat(2) + '</span><span>' + flap('wide remark') + '</span>',
 height: 2.05, padded: true,
 fill(row, item) {
  const flaps = row.querySelectorAll('.flap'), time = item ? item.time.replace(':', '') : '';
  const via = !item || item.via === '-' ? '' : item.via.endsWith('線') ? item.via : item.via + '線';
  const type = !item ? '' : item.type === '區間' ? '區間車' : item.type;
  [item?.dest ?? '', ...(item?.no ?? '').padStart(4).slice(-4).split('').map(c => c.trim()), via, type,
   ...(time || '    ').split('').map(c => c.trim()), item?.status ?? ''].forEach((text, i) => setFlap(flaps[i], text));
  row.dataset.type = type;
 },
};

// ---- LED ----
const ledBoard = {
 head: both('車次', 'Train No.') + both('開往', 'Destination') + both('時間', 'Dep.Time') + both('備註', 'Remarks'),
 cells: '<span></span>'.repeat(4),
 height: 1.75, most: 2, padded: true,
 fill(row, item) {
  [item?.no, item?.dest, item?.time, item?.status].forEach((text, i) => {
   if (row.children[i].textContent !== (text ?? '')) row.children[i].textContent = text ?? '';
  });
 },
};
// The third line runs through where the first train calls.
export function announcement(item) {
 if (!item) return '目前沒有可顯示的列車';
 const train = item.no + '次 ' + (item.type === '區間' ? '區間車' : item.type) + ' 往' + item.dest;
 if (item.state === 'closed') return train + '　本列車不載客，請勿上車';
 const late = item.late > 0 ? '　本列車約晚' + item.late + '分，造成不便敬請見諒' : '';
 const notice = item.state === 'arriving' ? '　列車即將進站，請勿跨越黃線' : '';
 return train + notice + late + '　沿途停靠：' + item.calls.join('、');
}
export function setTicker(ticker, text) {
 const line = ticker.querySelector('span');
 if (line.textContent === text) return;
 line.textContent = text;
 line.getAnimations().forEach(animation => animation.cancel());
 const width = ticker.clientWidth, run = width + line.scrollWidth;
 animate(line, [{transform: 'translateX(' + width + 'px)'}, {transform: 'translateX(' + -line.scrollWidth + 'px)'}],
  {duration: run / Math.max(60, width / 4.5) * 1000, iterations: Infinity, easing: 'linear'});
}
export const boards = {flap: flapBoard, led: ledBoard};
