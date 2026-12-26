import {dateStart} from './routing.mjs';
import {passOffset} from './vehicles.mjs';

const MAX_MISSING_PASS_STATIONS = 5;
const MAX_MISSING_STOPS = 5;

// The delay in force when a train due at `planned` (ms) went by, in minutes. `delays` lists
// [ms, minutes] changes. Null before the log begins or while the train is not yet due.
export function delayWhenPassing(delays, planned, now) {
 for (let i = 0; i < delays.length; i++) {
  const [from, delay] = delays[i], until = delays[i + 1]?.[0] ?? now, at = planned + delay * 60000;
  if (i === 0 && at < from) return null;
  if (at < until || i === delays.length - 1 && at <= now) return delay;
 }
 return null;
}

export function timetableRows(schedule, route, history, showPassing, now = Date.now(), planned = new Map(), {delays = [], x = -Infinity} = {}) {
 const base = dateStart(schedule.day), offset = passOffset(schedule) * 1000;
 const visits = route.visits;
 const times = visits.map(v => v.stop ? base + v.arr * 1000 : null);
 let previousStop = null;
 for (const v of visits) {
  if (!v.stop) continue;
  const a = previousStop;
  if (a && a.section === v.section && v.x > a.x) {
   for (let i = a.index + 1; i < v.index; i++) {
    const ratio = (visits[i].x - a.x) / (v.x - a.x);
    times[i] = base + (a.dep + (v.arr - a.dep) * ratio) * 1000;
   }
  }
  previousStop = v;
 }
 // Distance interpolation above only stands in until the on-time P50 is available.
 for (const [index, time] of planned) times[index] = time;
 const seen = new Map(), reportedDelays = new Map();
 for (const entry of history) {
  const indexed = visits[entry.index];
  const matches = indexed?.id === entry.id ? [indexed] : visits.filter(v => v.id === entry.id);
  if (matches.length !== 1 || !Number.isFinite(entry.time) || entry.time > now) continue;
  const visit = matches[0];
  const time = entry.time - (visit.stop ? 0 : offset);
  const first = seen.get(visit.index);
  if (first === undefined || (!visit.stop && time < first)) {
   seen.set(visit.index, time);
   reportedDelays.set(visit.index, entry.reportedDelay);
  }
 }
 const interpolated = new Map();
 // Many small stations never report, so stops between two records take a delay in between.
 const estimatedStops = new Map();
 let previousIndex = null;
 for (const v of visits) {
  const right = seen.get(v.index);
  if (!Number.isFinite(right) || !Number.isFinite(times[v.index])) continue;
  const leftIndex = previousIndex;
  previousIndex = v.index;
  if (leftIndex === null || visits[leftIndex].section !== v.section) continue;
  const left = seen.get(leftIndex);
  const leftDelay = reportedDelays.get(leftIndex), rightDelay = reportedDelays.get(v.index);
  const hasDelayBounds = Number.isFinite(leftDelay) && Number.isFinite(rightDelay);
  const plannedSpan = times[v.index] - times[leftIndex];
  if (right <= left || plannedSpan <= 0) continue;
  const missingStops = visits.slice(leftIndex + 1, v.index).filter(point => point.stop);
  if (hasDelayBounds && missingStops.length && missingStops.length <= MAX_MISSING_STOPS) {
   const delayAt = seconds => {
    const fraction = Math.min(1, Math.max(0, (base + seconds * 1000 - times[leftIndex]) / plannedSpan));
    return Math.round(leftDelay + (rightDelay - leftDelay) * fraction) * 60;
   };
   for (const point of visits[leftIndex].stop ? [visits[leftIndex], ...missingStops] : missingStops) {
    estimatedStops.set(point.index, {arrival: delayAt(point.arr), departure: delayAt(point.dep)});
   }
  }
  const missing = visits.slice(leftIndex + 1, v.index).filter(point =>
   !point.stop && !point.id.startsWith('X-') && Number.isFinite(times[point.index]));
  if (missing.length > MAX_MISSING_PASS_STATIONS) continue;
  for (const point of missing) {
   const fraction = (times[point.index] - times[leftIndex]) / plannedSpan;
   if (fraction > 0 && fraction < 1) {
    interpolated.set(point.index,{
     delay:hasDelayBounds?leftDelay+(rightDelay-leftDelay)*fraction:null,
    });
   }
  }
 }
 const rows = [], seconds = minutes => minutes === null ? null : minutes * 60;
 for (const v of visits) {
  const seenAt = seen.get(v.index);
  if (!v.stop) {
   const scheduled = times[v.index];
   if (showPassing && Number.isFinite(scheduled) && !v.id.startsWith('X-')) {
    const estimate = interpolated.get(v.index);
    const passed = v.x < x ? delayWhenPassing(delays, scheduled, now) : null;
    const delay = Number.isFinite(seenAt) ? reportedDelays.get(v.index) : passed ?? estimate?.delay;
    rows.push({id:v.id,pass:scheduled,
     delta:Number.isFinite(delay)?delay*60:null,
     interpolated:estimate!==undefined||passed!==null&&!Number.isFinite(seenAt)});
   }
   continue;
  }
  const arr = times[v.index], dep = base + v.dep * 1000;
  let departureDelta = null;
  // A later on-route observation confirms departure. Keep the raw API value.
  if (Number.isFinite(seenAt)) {
   for (let i = v.index + 1; i < visits.length && visits[i].section === v.section; i++) {
    if (seen.get(i) > seenAt) {
     const delay = reportedDelays.get(i);
     if (Number.isFinite(delay)) departureDelta = delay * 60;
     break;
    }
    if (visits[i].stop) break;
   }
  }
  const arrived = Number.isFinite(seenAt), estimate = {...estimatedStops.get(v.index)};
  // The delay reported at the time comes before one interpolated between stations.
  // `x` is the shown position: a station still ahead of it stays empty.
  if (!arrived && v.x <= x + 1) estimate.arrival = seconds(delayWhenPassing(delays, arr, now)) ?? estimate.arrival;
  if (v.x < x - 1) estimate.departure = seconds(delayWhenPassing(delays, dep, now)) ?? estimate.departure;
  rows.push({id:v.id,arr,dep,
   arrivalDelta:arrived?(seenAt-arr)/1000:estimate.arrival??null,
   departureDelta:departureDelta??estimate.departure??null,
   ...(!arrived&&estimate.arrival!==undefined?{interpolated:true}:{})});
 }
 // Unsupported stops remain visible in the published order.
 let cursor = 0;
 return schedule.stops.flatMap(stop => {
  let i = cursor;
  while(i<rows.length&&Number.isFinite(rows[i].pass))i++;
  if(rows[i]?.id!==stop.id)return [{id:stop.id,arr:base+stop.arr*1000,dep:base+stop.dep*1000}];
  const group=rows.slice(cursor,i+1);
  cursor=i+1;
  return group;
 });
}
