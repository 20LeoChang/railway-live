import {dateStart} from './routing.mjs';

const OVERDUE = 60; // seconds past the reported arrival before the reported delay is doubted

// Index of the call the train makes next. A train round the island calls at its origin twice,
// so the expected arrival tells the two apart.
export function nextCall(schedule, train) {
 const base = dateStart(schedule.day) / 1000, delay = (train.reportedDelay ?? train.delay ?? 0) * 60;
 const calls = schedule.stops.map((stop, index) => ({stop, index})).filter(({stop}) => stop.id === train.next);
 if (!calls.length) return -1;
 if (!Number.isFinite(train.eta)) return calls[0].index;
 const error = ({stop}) => Math.abs(base + stop.arr + delay - train.eta);
 return calls.reduce((best, call) => error(call) < error(best) ? call : best).index;
}

// The reported delay may freeze while a train stands. Once it is overdue at its next call it
// is at least as late as the time already gone, whatever the board says.
export function withLateness(schedule, train, now) {
 const reported = train.reportedDelay ?? train.delay;
 const next = schedule && train.delayKnown !== false ? nextCall(schedule, train) : -1;
 // No report comes from the terminus to end the lateness, so it is not grown there.
 if (next < 0 || next === schedule.stops.length - 1) return {...train, reportedDelay: reported, delay: reported};
 const planned = dateStart(schedule.day) / 1000 + schedule.stops[next].arr;
 const late = now - planned - reported * 60 > OVERDUE ? Math.floor((now - planned) / 60) : reported;
 return {...train, reportedDelay: reported, delay: Math.max(reported, late)};
}
