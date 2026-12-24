import assert from 'node:assert/strict';
import fs from 'node:fs';
import {circularTripTables222 as trips,circularSkipped222 as skipped} from '../src/north-data.mjs';
const posters=JSON.parse(fs.readFileSync(new URL('../src/circular-posters.json',import.meta.url)));
const html=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
assert.deepEqual(JSON.parse(html.match(/const circularTables = (.*?);/s)[1]),posters);
assert.deepEqual(JSON.parse(html.match(/const circularTripTables222 = (.*?);/s)[1]),trips);
let groups=0,total=0;
for(const st of Object.values(posters))for(const dr of Object.values(st))for(const day of Object.values(dr)){groups++;total+=day.minutes.length;assert.equal(new Set(day.minutes).size,day.minutes.length);}
assert.equal(groups,52);assert.equal(total,7587);
for(const [type,dirs] of Object.entries(trips))for(const [dir,rows] of Object.entries(dirs)){
 const seen=new Set();
 for(const r of rows)for(const [st,m] of Object.entries(r.departures)){const k=st+'|'+m;assert(!seen.has(k));seen.add(k);assert(posters[st][dir][type].minutes.includes(m));}
 for(const [st,dr] of Object.entries(posters)){if(!dr[dir]?.[type]||skipped[type][dir].includes(st))continue;for(const m of dr[dir][type].minutes)assert(seen.has(st+'|'+m));}
}
console.log('PASS: all nonexcluded poster entries preserved exactly and consumed once, frontend/backend parity');
