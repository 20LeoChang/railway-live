// Draws a board's split flaps on one canvas. Hundreds of turning elements each need a layer of
// their own, which Safari on iPhone cannot keep up with: it drops frames and leaves blanks.
const TURN = 100, LONGEST = 12, SPREAD = 260; // ms per leaf, most leaves in one go, ms between first starts
const FONT = '"Railway Flap","PingFang TC","Noto Sans TC",sans-serif';
const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? {matches: true};

// The leaves a drum passes on its way from one face to the next. `drum` lists the faces in
// order; a long way round is cut to its last few leaves.
export function leavesBetween(from, to, drum = []) {
 if (/^\d$/.test(to) && !drum.includes(to)) {
  const leaves = [];
  for (let n = /^\d$/.test(from) ? Number(from) : -1; ; ) { n = (n + 1) % 10; leaves.push(String(n)); if (n === Number(to)) return leaves; }
 }
 const faces = drum.includes(to) ? drum : ['', to], leaves = [];
 for (let n = faces.indexOf(from); leaves.at(-1) !== to; ) leaves.push(faces[n = (n + 1) % faces.length]);
 return leaves.slice(-LONGEST);
}

// One flap's state: `face` is showing, `leaves` are still to come and `start` is when the
// first of them begins to turn. Returns how far that leaf has turned, from 0 to 1.
export function advance(flap, now) {
 while (flap.leaves.length && now >= flap.start + TURN) { flap.face = flap.leaves.shift(); flap.start += TURN; }
 return flap.leaves.length ? Math.max(0, (now - flap.start) / TURN) : 0;
}
export function retarget(flap, text, drum, now, wait = 0) {
 if (flap.text === text) return;
 flap.text = text;
 if (flap.leaves.length && now > flap.start) {
  // The leaf in the air lands first.
  const landing = flap.leaves[0];
  flap.leaves = landing === text ? [landing] : [landing, ...leavesBetween(landing, text, drum)];
 } else {
  flap.leaves = flap.face === text ? [] : leavesBetween(flap.face, text, drum);
  flap.start = now + wait;
 }
}

const states = new WeakMap();
const stateOf = element => {
 if (!states.has(element)) states.set(element, {face: '', text: '', leaves: [], start: 0});
 return states.get(element);
};
// The element keeps the text for touch and assistive technology; the canvas shows it.
export function setFlap(element, text, drum) {
 if (element.textContent !== text) element.textContent = text;
 const flap = stateOf(element);
 if (still.matches || document.hidden) Object.assign(flap, {face: text, text, leaves: []});
 else retarget(flap, text, drum, performance.now(), Math.random() * SPREAD);
}

export function flapSheet(body) {
 const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
 canvas.className = 'tra-pids-flaps';
 canvas.setAttribute('aria-hidden', 'true');
 body.before(canvas);
 let flaps = [], faces = new Map(), shape = '', ratio = 1, frame = 0;

 // A face is drawn once and then only copied.
 function face(text, {width, height, size, wide}) {
  const key = text + '|' + width + '|' + height + '|' + wide;
  if (faces.has(key)) return faces.get(key);
  const sheet = document.createElement('canvas'), draw = sheet.getContext('2d');
  sheet.width = width;
  sheet.height = height;
  const half = Math.round(height / 2);
  for (const [top, end, from, to] of [[0, half, '#644237', '#543429'], [half, height, '#5f3e31', '#523328']]) {
   const shade = draw.createLinearGradient(0, top, 0, end);
   shade.addColorStop(0, from);
   shade.addColorStop(1, to);
   draw.fillStyle = shade;
   draw.fillRect(0, top, width, end - top);
  }
  if (text) {
   draw.font = '500 ' + size + 'px ' + FONT;
   draw.fillStyle = '#f7ecb4';
   const box = draw.measureText('區'), y = height / 2 + (box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2;
   const length = draw.measureText(text).width, pad = wide ? size * .12 : 0, squeeze = Math.min(1, (width - pad * 1.4) / length);
   draw.setTransform(squeeze, 0, 0, 1, wide ? pad : (width - length * squeeze) / 2, 0);
   draw.fillText(text, 0, y);
   draw.setTransform(1, 0, 0, 1, 0, 0);
  }
  faces.set(key, sheet);
  return sheet;
 }
 function paint(flap, turned) {
  const {x, y, width, height} = flap, half = Math.round(height / 2), rest = height - half;
  const now = face(flap.state.face, flap);
  if (!turned) context.drawImage(now, x, y);
  else {
   const next = face(flap.state.leaves[0], flap), angle = Math.cos(turned * Math.PI);
   context.drawImage(next, 0, 0, width, half, x, y, width, half);
   context.drawImage(now, 0, half, width, rest, x, y + half, width, rest);
   // The falling leaf shows the old face until it is edge on, then the back of it, the new one.
   const upper = angle > 0, tall = Math.abs(angle) * (upper ? half : rest), top = upper ? y + half - tall : y + half;
   context.drawImage(upper ? now : next, 0, upper ? 0 : half, width, upper ? half : rest, x, top, width, tall);
   context.fillStyle = 'rgba(20,8,4,' + (.38 * (1 - Math.abs(angle))).toFixed(3) + ')';
   context.fillRect(x, top, width, tall);
  }
  context.fillStyle = '#1b0e0980';
  context.fillRect(x, y + half, width, Math.max(1, Math.round(ratio / 2)));
 }
 function step(time) {
  frame = 0;
  let moving = false;
  for (const flap of flaps) {
   const {state} = flap;
   if (!state.leaves.length && flap.drawn === state.face) continue;
   const turned = advance(state, time);
   if (turned || flap.drawn !== state.face || flap.turning) paint(flap, turned);
   flap.turning = turned > 0;
   flap.drawn = state.face;
   if (state.leaves.length) moving = true;
  }
  if (moving) frame = requestAnimationFrame(step);
 }
 // Positions come from layout, which a turned board does not alter.
 function measure() {
  const next = [body.clientWidth, body.clientHeight, body.children.length, devicePixelRatio].join();
  if (next === shape) return;
  shape = next;
  ratio = devicePixelRatio;
  canvas.style.cssText = 'left:' + (body.offsetLeft + body.clientLeft) + 'px;top:' + (body.offsetTop + body.clientTop) + 'px;width:' + body.clientWidth + 'px;height:' + body.clientHeight + 'px';
  canvas.width = Math.round(body.clientWidth * ratio);
  canvas.height = Math.round(body.clientHeight * ratio);
  faces = new Map();
  flaps = [...body.querySelectorAll('.flap')].map(element => {
   let x = 0, y = 0;
   for (let at = element; at && at !== body; at = at.offsetParent) { x += at.offsetLeft; y += at.offsetTop; }
   return {state: stateOf(element), x: Math.round(x * ratio), y: Math.round(y * ratio), width: Math.round(element.offsetWidth * ratio),
    height: Math.round(element.offsetHeight * ratio), size: parseFloat(getComputedStyle(element).fontSize) * ratio, wide: element.classList.contains('wide')};
  });
 }
 function refresh() {
  measure();
  if (!frame) frame = requestAnimationFrame(step);
 }
 document.fonts?.load('500 20px "Railway Flap"', '臺').then(() => { shape = ''; if (canvas.isConnected && body.clientWidth) refresh(); });
 return {refresh, remove() { cancelAnimationFrame(frame); canvas.remove(); }};
}
