import {dateStart} from './routing.mjs';

export const STALE = 180;      // seconds without a live record before the timetable takes over
export const LEAD = 60;        // seconds a train waits at its origin before departure
const FINISH_GRACE = 120;

// The record that should drive a train now, or null when it must not be shown.
// Live data wins; without it the train runs to the timetable, keeping its last known
// anchor and delay. `active` is the entry already being simulated, if any.
export function runningRecord(schedule, getRoute, live, now, active) {
 const fresh = live && now - live.lastSeen / 1000 <= STALE;
 if (fresh && live.hidden) return null;
 if (fresh && live.current) return live;
 const known = live ?? active?.r;
 const delay = known?.delay ?? 0, base = dateStart(schedule.day) / 1000 + delay * 60;
 const stops = schedule.stops;
 if (now < base + stops[0].dep - LEAD || now > base + stops.at(-1).arr + FINISH_GRACE) return null;
 const sections = new Map();
 for (const visit of getRoute().visits) {
  if (!visit.stop) continue;
  if (!sections.has(visit.section)) sections.set(visit.section, []);
  sections.get(visit.section).push(visit);
 }
 for (const [section, visits] of sections) {
  if (visits.length < 2 || now < base + visits[0].dep - LEAD || now > base + visits.at(-1).arr + FINISH_GRACE) continue;
  let current = [live?.current, active?.r.current].find(anchor => anchor?.section === section);
  if (!current) {
   const from = visits.slice(0, -1).findLast(visit => base + visit.dep <= now) ?? visits[0];
   current = {id: from.id, index: from.index, section, stop: true, scheduled: true,
    time: (dateStart(schedule.day) / 1000 + from.dep) * 1000};
  }
  return {key: schedule.day + ':' + schedule.no, no: schedule.no, day: schedule.day, type: live?.type ?? schedule.type,
   delay, delayKnown: Boolean(live) || Boolean(active?.r.delayKnown ?? active), current,
   estimated: true, lastSeen: now * 1000, sourceAt: live?.sourceAt};
 }
 return null;
}
