// A train that stops between stations keeps its last record and delay on the live board, so
// the model would drive it on. When stations it should have passed stay unreported for too
// long, it is held where it was last known to be instead.
//
// Replaying 114 legs of real records, a normal run was never over these limits: some stations
// never report, so the second missing one is the stronger sign.
export const FIRST_LIMIT = 600, SECOND_LIMIT = 360;
const FRESH = 180, SOURCE_FRESH = 300, SHORT_OF = 300;

export function isLive(record, now) {
 return !record.estimated && !record.current.scheduled && now - record.lastSeen / 1000 <= FRESH &&
  now - record.sourceAt / 1000 <= SOURCE_FRESH;
}

// Returns {since, x, from} when the train is overdue at the stations after its last record.
export function overdue(engine, now) {
 const observed = engine.observation, missing = [];
 for (const visit of engine.p.visits) {
  if (visit.index <= observed.index || visit.id.startsWith('X-')) continue;
  const times = engine.events.get(visit.index);
  const crossed = times ? Array.from(times).filter((t, i) => Number.isFinite(t) && engine.w[i] > 0).sort((a, b) => a - b) : [];
  // Most of the particles must have gone past before the station counts as missed.
  if (crossed.length * 2 < engine.w.filter(Boolean).length) break;
  missing.push({visit, at: crossed[crossed.length >> 1]});
  if (missing.length === 2) break;
 }
 const [first, second] = missing;
 if (!first || !(now - first.at > FIRST_LIMIT || second && now - second.at > SECOND_LIMIT)) return null;
 const last = engine.p.visits.find(visit => visit.index === observed.index);
 // Last reported at a stop: it has not been seen to leave. Otherwise it is short of the next station.
 const x = last.stop ? last.x : Math.max((last.x + first.visit.x) / 2, first.visit.x - SHORT_OF);
 return {since: first.at, x, at: last.stop ? last.id : null};
}

// The published position of a held train.
export function heldPosition(engine, hold, result, now) {
 const place = engine.p.locate(hold.x), next = engine.p.stops.find(stop => stop.x > hold.x + .01);
 const late = Math.floor((now - hold.since) / 60);
 return {...result, ...place, ...(hold.at ? {from: hold.at, to: null} : {}), x: hold.x, p10: hold.x, p50: hold.x, p90: hold.x,
  speed: 0, phase: '停車', next: next?.id ?? null, eta: next ? engine.base + next.arr + engine.delay + late * 60 : null,
  finished: false, held: true, heldMinutes: late};
}
