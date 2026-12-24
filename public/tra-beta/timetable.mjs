import {dateStart} from './routing.mjs';

const CTC_PASS_OFFSET_MS = 36000;
const MAX_MISSING_PASS_STATIONS = 5;

export function timetableRows(schedule, route, history, showPassing, now = Date.now()) {
 const base = dateStart(schedule.day);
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
 const seen = new Map();
 for (const entry of history) {
  const indexed = visits[entry.index];
  const matches = indexed?.id === entry.id ? [indexed] : visits.filter(v => v.id === entry.id);
  if (matches.length !== 1 || !Number.isFinite(entry.time) || entry.time > now) continue;
  const visit = matches[0];
  const time = entry.time - (visit.stop ? 0 : CTC_PASS_OFFSET_MS);
  const first = seen.get(visit.index);
  if (first === undefined || (!visit.stop && time < first)) seen.set(visit.index, time);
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
  const plannedSpan = times[v.index] - times[leftIndex];
  if (right <= left || plannedSpan <= 0) continue;
  const missing = visits.slice(leftIndex + 1, v.index).filter(point =>
   !point.stop && !point.id.startsWith('X-') && Number.isFinite(times[point.index]));
  if (missing.length > MAX_MISSING_PASS_STATIONS) continue;
  for (const point of missing) {
   const fraction = (times[point.index] - times[leftIndex]) / plannedSpan;
   if (fraction > 0 && fraction < 1) {
    interpolated.set(point.index, left + (right - left) * fraction);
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
    const passage = seenAt ?? estimate;
    rows.push({id:v.id,pass:passage ?? scheduled,
     delta:Number.isFinite(passage)?(passage-scheduled)/1000:null,
     interpolated:estimate!==undefined});
   }
   continue;
  }
  const arr = times[v.index], dep = base + v.dep * 1000;
  let nextIndex = v.index + 1;
  while(visits[nextIndex]?.id.startsWith('X-'))nextIndex++;
  const next = visits[nextIndex];
  const nextSeenAt = next?.section === v.section ? seen.get(next.index) : undefined;
  const expectedNext = next ? times[next.index] : null;
  // An observed downstream event can support a departure estimate.
  // The absence of that event leaves departure unknown, even after arrival.
  const depEstimate = Number.isFinite(seenAt)&&Number.isFinite(nextSeenAt)&&
   Number.isFinite(expectedNext)&&expectedNext>dep&&nextSeenAt>seenAt
   ? Math.max(seenAt,nextSeenAt-(expectedNext-dep)) : null;
  rows.push({id:v.id,arr,dep,
   arrivalDelta:Number.isFinite(seenAt)?(seenAt-arr)/1000:null,
   departureDelta:Number.isFinite(depEstimate)?(depEstimate-dep)/1000:null});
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
