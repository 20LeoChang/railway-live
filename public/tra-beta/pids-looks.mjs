import {setFlap} from './pids-flaps.mjs';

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
const flap = (name = '') => '<b class="flap ' + name + '"></b>';
const both = (zh, en) => '<span>' + zh + '<small>' + en + '</small></span>';

const VIAS = ['山線', '海線', '宜蘭', '北迴', '東線', '南迴', '深澳', '平溪', '六家', '內灣', '集集', '沙崙', ''];
const TYPES = ['新自強', '普悠瑪', '太魯閣', '自強', '柴自強', '莒光', '復興', '區間快', '區間車', '普快', '環島之星', '專車', ''];
// The remark is five single leaves: 準 and 㸃, or 晚, up to three figures and 分.
const ONE_TO_NINE = [...'123456789'];
const FIRST = ['準', ...ONE_TO_NINE, '晚', '不', ''], LAST = ['㸃', ...ONE_TO_NINE, '分', '客', ''];
export function remarkLeaves(item) {
 if (!item) return ['', '', '', '', ''];
 if (item.state === 'closed') return ['不', '', '載', '', '客'];
 if (item.live === false) return ['', '', '', '', ''];
 if (!(item.late > 0)) return ['準', '', '', '', '㸃'];
 return ['晚', ...String(Math.min(item.late, 999)).padStart(3).split('').map(c => c.trim()), '分'];
}
// Every station has a leaf: the western main line by the mountain, the coastal line, the
// east coast from Badu, the southern link from Pingtung, then the branches.
export function placeDrum(lines, name) {
 const until = (ids, id) => ids.slice(0, ids.indexOf(id) + 1), from = (ids, id) => ids.slice(ids.indexOf(id));
 const east = [...lines.east].reverse();
 const ids = [...lines.west, ...lines.mountain, ...until(lines.south, '5000'), ...lines.coastal,
  ...until(east, '7130'), ...lines.suao, ...from(east, '7130'), ...from(lines.south, '5000'), ...lines.southlink,
  ...lines.pingxi, ...lines.neiwan, ...lines.jiji, ...lines.shalun, ...lines.liujia, ...lines.shenao];
 // Fangye (5170) handles no passengers.
 const names = ids.filter(id => !id.startsWith('X-') && id !== '5170').map(name);
 // Two stations still to open already have their places.
 names.splice(names.indexOf('臺南') + 1, 0, '林森', '南臺南');
 return [...new Set(names), ''];
}
const flapBoard = {
 head: '<span></span>' + both('開往', 'DESTINATION') + both('車次', 'TRAIN NO.') + both('經由', 'VIA') + both('車種', 'TYPE') + both('開車時刻', 'DEPT. TIME') + both('備註', 'REMARKS'),
 cells: '<span class="lamps"><i></i><i></i></span><span>' + flap('wide') + '</span><span>' + flap('digit').repeat(4) + '</span><span>' + flap('wide') + '</span><span>' + flap('wide') + '</span><span>' +
  flap('digit').repeat(2) + '<em>:</em>' + flap('digit').repeat(2) + '</span><span class="remark">' + flap('char').repeat(5) + '</span>',
 height: 2.05, padded: true,
 fill(row, item, drums) {
  const flaps = row.querySelectorAll('.flap'), time = item ? item.time.replace(':', '') : '';
  const via = !item || item.via === '-' ? '' : /^[山海]$/.test(item.via) ? item.via + '線' : item.via;
  const type = !item ? '' : item.type === '區間' ? '區間車' : item.type;
  [item?.dest ?? '', ...(item?.no ?? '').padStart(4).slice(-4).split('').map(c => c.trim()), via, type,
   ...(time || '    ').split('').map(c => c.trim()), ...remarkLeaves(item)].forEach((text, i) =>
   setFlap(flaps[i], text, {0: drums.places, 5: VIAS, 6: TYPES, 11: FIRST, 15: LAST}[i]));
 },
};

// ---- LED ----
const ledBoard = {
 head: both('車次', 'Train No.') + both('開往', 'Destination') + both('時間', 'Dep.Time') + both('備註', 'Remarks'),
 cells: '<span></span>'.repeat(4),
 height: 1, most: 2, padded: true,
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
 if (item.live === false) return train + '　目前沒有即時資料，請以車站公告為準';
 const late = item.late > 0 ? '　本列車約晚' + item.late + '分，造成不便敬請見諒' : '';
 const notice = item.state === 'arriving' ? '　列車即將進站，請勿跨越黃線' : '';
 return train + notice + late + '　沿途停靠：' + item.calls.join('、');
}
// The line moves dot by dot.
export function setTicker(ticker, text, dot) {
 const line = ticker.querySelector('span');
 if (line.textContent === text) return;
 line.textContent = text;
 line.getAnimations().forEach(animation => animation.cancel());
 const width = Math.round(ticker.clientWidth / dot) * dot, length = Math.round(line.scrollWidth / dot) * dot, run = width + length;
 animate(line, [{transform: 'translateX(' + width + 'px)'}, {transform: 'translateX(' + -length + 'px)'}],
  {duration: run / Math.max(60, width / 4.5) * 1000, iterations: Infinity, easing: 'steps(' + Math.max(1, Math.round(run / dot)) + ')'});
}
export const boards = {flap: flapBoard, led: ledBoard};
