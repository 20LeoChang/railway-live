import {dateStart} from './routing.mjs';

const OVERDUE = 600; // seconds a station may lag before its silence counts
const FED = 180, SOURCED = 300;

// A cancelled train may stay in the timetable without a flag. It gives itself away by never
// appearing on the live board: true once two stations that do report should have seen it.
export function seemsCancelled(schedule, reporting, now) {
 const time = now - dateStart(schedule.day) / 1000, stops = schedule.stops;
 if (time < stops[0].dep || time > stops.at(-1).arr) return false;
 return stops.slice(0, -1).filter(stop => stop.dep + OVERDUE < time && reporting.has(stop.id)).length >= 2;
}

// Silence means nothing while the feed itself is down.
export const isFed = (feed, now) => now - feed.fetchedAt / 1000 <= FED && now - feed.sourceAt / 1000 <= SOURCED;
