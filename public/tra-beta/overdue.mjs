import {dateStart} from './routing.mjs';

// Seconds a record takes to reach the simulation: the feed is fetched once a minute.
export const FEED_LAG = 90;
const FACTOR = 2;

// Which stations report the trains that go through them, learned from the records themselves.
// Many small stations never do and a few do now and then, so none of those can be waited for.
export class Reporting {
 #seen = new Set();
 #count = new Map();
 learn(key, route, records) {
  for (let i = 1; i < records.length; i++) {
   const from = records[i - 1].index, to = records[i].index, pair = key + ':' + to;
   if (this.#seen.has(pair) || !(to > from) || !route.visits[to]) continue;
   this.#seen.add(pair);
   for (let j = from + 1; j <= to; j++) {
    const id = route.visits[j].id, count = this.#count.get(id) ?? {reports: 0, passes: 0};
    count.passes++;
    if (j === to) count.reports++;
    this.#count.set(id, count);
   }
  }
 }
 has(id) {
  const count = this.#count.get(id);
  return Boolean(count) && count.reports >= 3 && count.reports / count.passes >= .7;
 }
}

// When a visit is due by the timetable. Passing times are shared out by distance between calls.
function due(visits, visit) {
 if (visit.stop) return visit.arr;
 const before = visits.findLast(v => v.stop && v.x <= visit.x), after = visits.find(v => v.stop && v.x > visit.x);
 if (!before || !after) return NaN;
 return before.dep + (after.arr - before.dep) * (visit.x - before.x) / (after.x - before.x);
}

// The next station that reports, and the time (epoch seconds) after which a train that has
// still not been reported there is taken to be standing somewhere before it: twice the time
// it should have taken from its last record. Null when no such station lies ahead.
export function overdue(route, record, reporting) {
 const visits = route.visits.filter(v => v.section === route.visits[record.index]?.section);
 const last = route.visits[record.index], next = visits.find(v => v.index > record.index && reporting.has(v.id));
 // TRA does not report a train finishing its run, so there is nothing to wait for at the terminus.
 if (!last || !next || next.index === route.visits.at(-1).index || !Number.isFinite(record.time)) return null;
 const from = record.time / 1000;
 // An early train still waits for its departure time.
 const planned = dateStart(route.schedule.day) / 1000 + due(visits, next) + (record.reportedDelay ?? 0) * 60 - from;
 const needed = Math.max(planned, due(visits, next) - (last.stop ? last.dep : due(visits, last)));
 return Number.isFinite(needed) && needed > 0 ? {next, needed, at: from + FACTOR * needed + FEED_LAG} : null;
}
