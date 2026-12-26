// Where a train is between its previous and next stop, measured along its route,
// and the two neighbouring stations it is between, whether or not it stops there.
// Returns null when the position does not belong to this route.
export function trainLeg(route, train) {
 const section = train.anchor?.section;
 const visits = route.visits.filter(v => section === undefined || v.section === section);
 if (!Number.isFinite(train.x) || !visits.length) return null;
 const stations = visits.filter(v => !v.id.startsWith('X-'));
 const distance = v => Math.abs(v.x - train.x);
 // A standing train may be drawn a little short of the station it is standing at.
 const standing = train.to ? null : stations.filter(v => v.id === train.from).sort((a, b) => distance(a) - distance(b))[0];
 const x = standing?.x ?? train.x;
 const stops = visits.filter(v => v.stop);
 const previous = stops.findLast(v => v.x <= x), next = stops.find(v => v.x > x);
 if (!previous) return null;
 return {x, from: previous.id, to: next?.id ?? null, progress: next ? (x - previous.x) / (next.x - previous.x) : 1,
  standing: standing ? (standing.stop ? 'stop' : 'pass') : null,
  between: standing ? [standing.id] : [stations.findLast(v => v.x <= x)?.id, stations.find(v => v.x > x)?.id].filter(Boolean)};
}

// The train's place among timetable rows, as a fractional row index: 2.4 is 40% of
// the distance from the third row to the fourth. Null when it cannot be placed.
export function rowProgress(route, ids, x) {
 const rows = [];
 let cursor = 0;
 ids.forEach((id, index) => {
  const found = route.visits.findIndex((v, i) => i >= cursor && v.id === id);
  if (found < 0) return;
  cursor = found + 1;
  rows.push({index, x: route.visits[found].x});
 });
 const from = rows.findLast(row => row.x <= x), to = rows.find(row => row.x > x);
 if (!from) return null;
 return to ? from.index + (to.index - from.index) * (x - from.x) / (to.x - from.x) : from.index;
}

export function placeText({standing, between}, name) {
 return (standing === 'stop' ? '停靠 ' : standing ? '停在 ' : '') + between.map(name).join(' → ');
}
