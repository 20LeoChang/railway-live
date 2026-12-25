import {dateStart} from './routing.mjs';
import {passOffset} from './vehicles.mjs';

const MAX_MISSING_PASS_STATIONS = 5;

export function timetableRows(schedule, route, history, showPassing, now = Date.now(), planned = new Map()) {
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
 const rows = [];
 for (const v of visits) {
  const seenAt = seen.get(v.index);
  if (!v.stop) {
   const scheduled = times[v.index];
   if (showPassing && Number.isFinite(scheduled) && !v.id.startsWith('X-')) {
    const estimate = interpolated.get(v.index);
    const delay = Number.isFinite(seenAt) ? reportedDelays.get(v.index) : estimate?.delay;
    rows.push({id:v.id,pass:scheduled,
     delta:Number.isFinite(delay)?delay*60:null,
     interpolated:estimate!==undefined});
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
  rows.push({id:v.id,arr,dep,
   arrivalDelta:Number.isFinite(seenAt)?(seenAt-arr)/1000:null,
   departureDelta});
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
