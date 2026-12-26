import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Network} from '../public/tra-beta/routing.mjs';
import {Ensemble} from '../public/tra-beta/particle.mjs';
import {heldPosition, isLive, overdue} from '../public/tra-beta/hold.mjs';

// Live-board records of three trains on 2026-12-26, a holiday running mostly to time.
const S=t=>t.trim().split(/[;\n]\s*/).map(l=>{const [id,arr,dep]=l.split(',').map(x=>x.trim());return {id,arr:+arr,dep:+dep}});
const H=t=>t.trim().split(/\s+/).map(l=>{const [id,index,time,d]=l.split(',');return {id,index:+index,time:+time,reportedDelay:+d}});
const trains=[
{s:{day:'2026-12-26',no:'172',type:'110G',name:'自強(3000)(EMU3000 型電車)',direction:0,tripLine:1,stops:S(`5050, 37740, 38340
5000, 39000, 39120
4440, 39720, 39840
4400, 40140, 40260
4340, 40680, 40740
4220, 42180, 42300
4170, 43020, 43140
4120, 43860, 43980
4080, 44880, 45000
3470, 46140, 46260
3390, 47460, 47580
3360, 48360, 48480
3300, 49260, 49440
3230, 49920, 49980
3160, 51300, 51360
1250, 51900, 51960
1210, 52740, 52860
1100, 54360, 54480
1080, 54900, 55020
1020, 56160, 56280
1000, 56760, 56940
0990, 57300, 57360
0960, 57900, 57960
0930, 58560, 58560`)},h:H(`5050,0,1798252723000,0 5030,2,1798253099000,0 5000,5,1798253387000,0 4460,7,1798253851000,0 4440,9,1798254107000,0 4400,13,1798254530000,0 4370,16,1798254917000,0 4340,19,1798255124000,1 4330,20,1798255485000,1 4320,21,1798255619000,0 4310,22,1798255722000,0 4300,23,1798255965000,0 4290,24,1798256065000,0 4270,25,1798256147000,1 4250,27,1798256300000,0 4220,28,1798256553000,0 4200,30,1798256988000,0 4190,31,1798257118000,0 4170,33,1798257346000,0 4150,35,1798257808000,0 4140,36,1798257952000,0 4120,38,1798258220000,0 4110,39,1798258673000,0 4100,40,1798258887000,0 4080,42,1798259204000,0 4060,44,1798259804000,0 4050,45,1798259979000,0 3480,47,1798260229000,0 3470,48,1798260477000,0 3450,50,1798261069000,0 3430,51,1798261302000,0 3420,52,1798261524000,0 3410,53,1798261658000,0 3390,55,1798261912000,0 3370,57,1798262266000,0 3360,58,1798262712000,0 3350,59,1798263222000,0 3340,60,1798263318000,0 3300,64,1798263620000,0 3280,66,1798264036000,0 3250,69,1798264186000,0 3230,71,1798264358000,0 3220,72,1798264730000,0 3190,74,1798265129000,0 3180,75,1798265359000,0 3160,77,1798265715000,0 1250,80,1798266332000,0 1230,82,1798266866000,0 1210,84,1798267167000,0 1190,85,1798267370000,0 1180,86,1798267544000,0 1170,87,1798267718000,0 1160,88,1798267948000,0 1150,89,1798268038000,0 1130,91,1798268144000,0 1120,92,1798268384000,0 1110,93,1798268514000,0 1100,95,1798268750000,0 1090,96,1798269110000,1 1080,97,1798269390000,1 1070,99,1798270014000,1`)},
{s:{day:'2026-12-26',no:'165',type:'110G',name:'自強(3000)(EMU3000 型電車)',direction:1,tripLine:1,stops:S(`0930,48180,48180; 0980,48900,48960; 0990,49200,49260; 1000,49680,49860; 1020,50280,50400; 1210,53340,53400; 3300,56460,56580; 3360,57360,57480`)},h:H(`0930,0,1798262478000,0 0960,3,1798262988000,0 0980,5,1798263286000,0 0990,6,1798263544000,0 1000,7,1798263964000,0 1010,8,1798264492000,0 1020,9,1798264658000,0 1040,11,1798265083000,0 1060,13,1798265278000,0 1070,14,1798265447000,0 1080,16,1798265876000,0 1090,17,1798266117000,0 1100,18,1798266238000,0 1110,20,1798266470000,0 1120,21,1798266591000,0 1130,22,1798266838000,0 1150,24,1798266942000,0 1160,25,1798267018000,0 1170,26,1798267252000,0 1180,27,1798267422000,0 1190,28,1798267596000,0 1210,29,1798267673000,0 1230,31,1798268216000,0 1250,33,1798268630000,0 3160,36,1798269219000,1 3180,38,1798269558000,0 3190,39,1798269773000,0`)},
{s:{day:'2026-12-26',no:'221',type:'110F',name:'自強(DMU3100 型柴聯)',direction:1,tripLine:0,stops:S(`7000,45540,45540
7090,48300,48600
7130,49500,49560
7160,50100,50160
7190,50640,50760
7210,51240,51360
7230,51720,51780
7290,52860,52980
7310,53460,53520
7360,54480,54600
0920,55140,55200
0990,56160,56280
1000,56700,56880
1020,57360,57480
1040,57900,58140`)},h:H(`7000,0,1798259852000,0 7010,1,1798260274000,1 7020,2,1798260503000,0 7030,3,1798260692000,0 7040,4,1798260886000,0 7050,5,1798261498000,0 7060,6,1798261834000,0 7070,7,1798262018000,0 7080,8,1798262456000,0 7090,9,1798262664000,0 7100,10,1798263470000,0 7110,11,1798263702000,0 7130,12,1798263916000,0 7150,14,1798264300000,0 7160,15,1798264462000,0 7180,17,1798264799000,0 7190,18,1798265015000,0 7200,19,1798265437000,0 7210,20,1798265617000,0 7230,22,1798266135000,0 7250,24,1798266589000,0 7270,26,1798266952000,0 7290,28,1798267254000,0 7300,29,1798267610000,0 7310,30,1798267854000,0 7330,32,1798268750000,5 7350,33,1798269050000,8 7360,34,1798269288000,7 7380,35,1798269700000,6`)}];

const network = JSON.parse(fs.readFileSync(new URL('../public/tra-beta/network.json', import.meta.url)));
const net = new Network(network), name = id => network.stations[id].name, LATENCY = 60;

function start(route, record, schedule) {
 const visit = route.visits[record.index], now = record.time / 1000 + LATENCY;
 const observation = {...record, stop: visit.stop, section: visit.section};
 return {observation, now, engine: () => new Ensemble(route, visit.section, observation, record.reportedDelay, schedule.type, now)};
}

// Normal running is never held; a train that really lost five minutes may be.
const holds = [];
for (const {s, h} of trains) {
 const route = net.route(s);
 let engine;
 h.forEach((record, k) => {
  if (route.visits[record.index]?.id !== record.id) return;
  const {observation, now, engine: create} = start(route, record, s);
  if (!engine) { engine = create(); return; }
  engine.advance(now);
  if (overdue(engine, now)) holds.push([s.no, name(h[k - 1].id), record.reportedDelay]);
  engine.assimilate(observation, record.reportedDelay, now);
 });
}
assert.deepEqual(holds, [['221', '雙溪', 5]]);

// Stuck after passing Linfengying, with the board still saying on time.
{
 const {s, h} = trains[0], route = net.route(s), k = h.findIndex(r => r.id === '4140');
 const {now, engine: create} = start(route, h[k], s), engine = create();
 let hold = null, t = now;
 while (!hold && t < now + 3600) { t += 10; engine.advance(t); hold = overdue(engine, t); }
 assert(hold && t - now < 900, 'held after ' + (t - now) + ' s');
 const p = heldPosition(engine, hold, engine.result(t), t);
 assert.deepEqual([name(p.from), name(p.to), p.speed, name(p.next)], ['林鳳營', '柳營', 0, '新營']);
 assert(heldPosition(engine, hold, engine.result(t), t + 1800).heldMinutes >= 30);
 // Another record moves it on.
 const next = {...h[k + 1], time: (t + 600) * 1000}, resumed = start(route, next, s);
 engine.assimilate(resumed.observation, 25, resumed.now);
 assert.equal(overdue(engine, resumed.now), null);
}
// A feed that has itself stopped says nothing about the trains.
const live = {current: {}, lastSeen: 1000e3, sourceAt: 1000e3};
assert.equal(isLive(live, 1100), true);
assert.equal(isLive(live, 1200), false);
assert.equal(isLive({...live, lastSeen: 1400e3}, 1400), false);
assert.equal(isLive({...live, estimated: true}, 1100), false);

// A new delay for the same record must never push a train forward.
for (const {s, h} of trains) {
 const route = net.route(s), middle = engine => Array.from(engine.state.x).sort((a, b) => a - b)[128];
 for (const record of h.slice(0, 30)) {
  if (route.visits[record.index]?.id !== record.id) continue;
  const {observation, now, engine: create} = start(route, record, s), engine = create();
  engine.assimilate(observation, 0, now);engine.advance(now + 60);
  const before = middle(engine);
  engine.assimilate(observation, 1, now + 60);engine.advance(now + 60);
  assert(middle(engine) <= before + 20, s.no + ' ' + name(record.id));
 }
}
console.log('PASS held trains: real records, stuck train, feed outage, delay-only change');
