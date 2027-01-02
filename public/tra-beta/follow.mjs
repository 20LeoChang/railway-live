// The model is rebuilt when TRA reports, and can then be kilometres from where the train was drawn.
// The drawn train drives to it instead of jumping: faster while behind, slower while ahead, never
// backwards. Only what is published changes; the model itself is left alone.
const CATCH_UP = 40 / 3.6;   // extra metres a second while behind the model
const CRAWL = 15 / 3.6;      // while ahead of a model that stands still between stations
const TOO_FAR = 5000, TOO_OLD = 60; // metres, seconds: beyond these it simply moves

export function follow(previous, profile, result, now, vmax = 140 / 3.6) {
 const dt = previous ? now - previous.at : NaN;
 const gap = previous ? result.x - previous.x : 0;
 const keep = x => ({x, at: now});
 if (!previous || !(dt >= 0 && dt <= TOO_OLD) || Math.abs(gap) > TOO_FAR) return {drawn: keep(result.x), result};
 const speed = result.speed / 3.6;
 let x;
 if (gap >= 0) x = previous.x + Math.min(gap, Math.min(speed + CATCH_UP, Math.max(speed, vmax)) * dt);
 else {
  // Waiting at a station ahead of the model: stay. Between stations: keep rolling, gently.
  const standing = profile.stops.some(stop => Math.abs(stop.x - previous.x) < 8);
  const next = profile.stops.find(stop => stop.x > previous.x + 8);
  x = standing ? previous.x : previous.x + Math.max(speed / 2, CRAWL) * dt;
  if (next) x = Math.min(x, Math.max(previous.x, next.x - 5));
 }
 // Within a few metres the model's own figures are shown unchanged.
 if (Math.abs(result.x - x) < 8) return {drawn: keep(result.x), result};
 const next = profile.stops.find(stop => stop.x > x + 8), place = profile.locate(x);
 return {drawn: keep(x), result: {...result, ...place, x, speed: dt > 0 ? (x - previous.x) / dt * 3.6 : speed * 3.6,
  next: next?.id ?? null, eta: next && next.id === result.next ? result.eta : null, finished: false}};
}
