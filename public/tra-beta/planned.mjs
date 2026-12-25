import {Ensemble} from './particle.mjs';
import {dateStart} from './routing.mjs';

// Published arrivals are truncated to the minute.
const ARRIVAL_ROUNDING = 59;
const MAX_LATE = 900;

function median(values) {
 const sorted = Array.from(values ?? []).filter(Number.isFinite).sort((a, b) => a - b);
 return sorted.length ? sorted[Math.ceil(sorted.length / 2) - 1] : NaN;
}

// P50 passing times (epoch ms by visit index) of an on-time run, one leg at a time.
// Every leg starts from its published departure, so live delay and CTC records never
// enter, and the result does not depend on the order in which legs are computed.
export function* plannedPasses(schedule, route, type, currentIndex = 0) {
 const base = dateStart(schedule.day) / 1000;
 const stops = route.visits.filter(v => v.stop), legs = [];
 for (let k = 1; k < stops.length; k++) {
  const from = stops[k - 1], to = stops[k];
  if (from.section === to.section && to.index - from.index > 1 && to.x > from.x) legs.push({from, to});
 }
 const ahead = legs.filter(leg => leg.to.index > currentIndex);
 const behind = legs.filter(leg => leg.to.index <= currentIndex).reverse();
 for (const {from, to} of [...ahead, ...behind]) {
  const begin = base + from.dep, due = base + to.arr;
  const engine = new Ensemble(route, from.section,
   {id: from.id, index: from.index, stop: true, time: begin * 1000}, 0, type, begin);
  let arrival = NaN;
  for (let t = begin + 5; t <= due + MAX_LATE; t += 5) {
   engine.advance(t);
   const arrivals = engine.events.get(to.index);
   if (arrivals?.every((at, i) => Number.isFinite(at) || !engine.w[i])) {
    arrival = median(arrivals);
    break;
   }
  }
  if (!Number.isFinite(arrival)) continue;
  // A leg tighter than the model can run must still pass before its published arrival.
  const scale = arrival > due + ARRIVAL_ROUNDING ? (due - begin) / (arrival - begin) : 1;
  const passes = [];
  for (let i = from.index + 1; i < to.index; i++) {
   const at = median(engine.events.get(i));
   if (Number.isFinite(at)) passes.push([i, (begin + (at - begin) * scale) * 1000]);
  }
  yield passes;
 }
}
