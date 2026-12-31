import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Network,normalizeTimetable,dateStart,dateKey} from '../public/tra-beta/routing.mjs';
import {delayWhenPassing,timetableRows} from '../public/tra-beta/timetable.mjs';
import {Ensemble,N,ess,systematic} from '../public/tra-beta/particle.mjs';
import {DEAD,NEUTRAL} from '../public/tra-beta/neutral.mjs';
import {candidates,drawModel,MODELS,modelsFor,modelLabel} from '../public/tra-beta/vehicles.mjs';
import {plannedPasses} from '../public/tra-beta/planned.mjs';
import {runningRecord} from '../public/tra-beta/running.mjs';
import {lineStations} from '../public/tra-beta/stations.mjs';
import {nextCall,withLateness} from '../public/tra-beta/lateness.mjs';
import {placeText,rowProgress,trainLeg} from '../public/tra-beta/leg.mjs';
import {advance,leavesBetween,retarget} from '../public/tra-beta/pids-flaps.mjs';
import {announcement,placeDrum,remarkLeaves} from '../public/tra-beta/pids-looks.mjs';
import {openLive} from '../public/tra-beta/live.mjs';
import {departures,lingering,statusText,viaLine} from '../public/tra-beta/pids.mjs';
import {ingest} from '../src/tra-ingest.mjs';
import {TraCache} from '../src/tra.mjs';
import {archiveFinished,pruneArchive} from '../src/tra-archive.mjs';
import worker from '../src/worker.mjs';
const data=JSON.parse(fs.readFileSync(new URL('../public/tra-beta/network.json',import.meta.url))),net=new Network(data),day='2026-12-24',base=dateStart(day),now=base+14*3600000;
assert.equal(data.edges.length,247);assert.equal(Object.keys(data.stations).length,245);
for(const ids of Object.values(data.lines))for(let i=1;i<ids.length;i++)assert(net.path(ids[i-1],ids[i]),'missing mainline');
for(const e of data.edges){assert(e.length>0&&e.ll.length===e.limits.length&&e.ll.length===e.grade.length);assert(e.ll.flat().every(Number.isFinite));assert(e.grade.every(Number.isFinite));}
// Trains cannot reverse on the main line, within an edge or while passing a station.
{const heading=(a,b)=>Math.atan2((b[1]-a[1])*Math.cos(a[0]*Math.PI/180),b[0]-a[0])*180/Math.PI;
 const turn=(a,b,c,d)=>Math.abs((heading(c,d)-heading(a,b)+540)%360-180);
 for(const e of data.edges)for(let i=2;i<e.ll.length;i++)assert(turn(e.ll[i-2],e.ll[i-1],e.ll[i-1],e.ll[i])<90,'track reversal '+e.a+'-'+e.b);
 for(const ids of Object.values(data.lines))for(let i=2;i<ids.length;i++){
  const [p,q]=[[ids[i-2],ids[i-1]],[ids[i-1],ids[i]]].map(([a,b])=>{const [l]=net.path(a,b);return l.reverse?[...l.e.ll].reverse():l.e.ll;});
  assert(turn(p.at(-2),p.at(-1),q[0],q[1])<90,'station reversal '+ids[i-1]);
 }}
assert(net.path('0900','7000').length>20);assert(net.path('5120','6000').length===14);assert(net.path('2260','3350').length===1);assert(net.path('1250','3360',1).some(e=>e.e.line==='mountain'));assert(net.path('1250','3360',2).some(e=>e.e.line==='coastal'));
assert.deepEqual(candidates('1108','129'),['E500_PP']);for(const no of ['1','2'])assert.deepEqual(candidates('1108',no,'自強'),['E500_環島']);for(const no of ['3141','3303','2011','2012'])assert.deepEqual(candidates('1131',no,'區間'),['EMU800']);for(const no of ['2159','2166','3143','4225'])assert.deepEqual(candidates('1131',no,'區間'),['EMU900']);for(const no of ['3338','4118','4040'])assert.deepEqual(candidates('1131',no,'區間'),['EMU500']);for(const [no,model] of [['2507','EMU500_8'],['2603','EMU500_8'],['2004','EMU800'],['2131','EMU800']]){assert.deepEqual(candidates('1131',no,'區間','2026-12-26'),[model]);}for(const no of ['3198','3116','2243','3291','3122','3248'])assert.deepEqual(candidates('1131',no,'區間','2026-12-26'),['EMU800']);for(const [no,model] of [['1160','EMU800'],['2123','EMU700'],['2183','EMU700'],['2550','EMU700'],['4035','EMU800'],['1108','EMU900'],['4148','EMU700'],['4232','EMU700']])assert.deepEqual(candidates('1131',no,'區間'),[model]);assert.deepEqual(candidates('1131','1038','區間快'),['EMU700']);for(const [no,model] of [['1104','EMU900'],['1298','EMU900'],['1226','EMU800'],['4503','EMU500'],['4558','EMU500'],['6629','EMU500'],['6677','EMU500']])assert.deepEqual(candidates('1131',no,'區間'),[model]);for(const [no,model,name] of [['4102','EMU500_8'],['1276','EMU500_8'],['2113','EMU900'],['2521','EMU500'],['3140','EMU500_8'],['2503','EMU500'],['4015','EMU500','區間快'],['2134','EMU900'],['4033','EMU900','區間快']])assert.deepEqual(candidates('1131',no,name??'區間'),[model]);assert.deepEqual(candidates('1131','3051','區間快'),['EMU500_8']);assert.equal(candidates('1131','4999','區間快').length,6);assert.deepEqual(candidates('1108','113'),['E1000']);assert.deepEqual(candidates('1110','554'),['E500_554']);assert.equal(candidates('1131','2001').length,6);
const rawSchedule={TrainTimetables:[{TrainInfo:{TrainNo:'129',TrainTypeID:'1108',Direction:1,TrainTypeName:{Zh_tw:'自強'}},StopTimes:[{StationID:'1000',DepartureTime:'14:00'},{StationID:'1020',ArrivalTime:'14:10',DepartureTime:'14:11'},{StationID:'1080',ArrivalTime:'14:35',DepartureTime:'14:37'}]}]};
const s=normalizeTimetable(rawSchedule,day)['129'];
let ts=now+4*60000;
function raw(id,time,delay=0,src=time){return {SrcUpdateTime:new Date(src).toISOString(),TrainLiveBoards:[{TrainNo:'129',TrainTypeID:'1108',StationID:id,UpdateTime:new Date(time).toISOString(),DelayTime:delay} ]};}
const early=now-600000;
assert.equal(Object.keys(ingest(null,raw('1000',early),[s],early).trains).length,0);
let f=ingest(null,raw('1000',ts),[s],ts);
const k=day+':129',orig=f.trains[k].current.time;
f=ingest(f,raw('1000',ts+60000,2),[s],ts+60000);assert.deepEqual(f.trains[k].delays.at(-1),[ts+60000,2]);assert.equal(ingest(f,raw('1000',ts+60000,2),[s],ts+90000).trains[k].delays.length,f.trains[k].delays.length);assert.equal(f.trains[k].current.time,orig);assert.equal(f.trains[k].delay,2);assert.equal(f.trains[k].history[0].reportedDelay,0);
const gap=ingest(f,{...raw('1000',ts+90000),TrainLiveBoards:[]},[s],ts+90000);
assert.equal(gap.trains[k].current.time,orig);
assert.equal(ingest(f,raw('1010',ts-1000),[s],ts+90000),f);
f=ingest(f,raw('1010',ts+120000),[s],ts+120000);let event=f.trains[k].current;assert.equal(event.id,'1010');assert.equal(event.stop,false);
f=ingest(f,raw('1000',ts+180000),[s],ts+180000);assert.equal(f.trains[k].current.id,'1010');
f=ingest(f,raw('1020',ts+240000),[s],ts+240000);assert.equal(f.trains[k].current.stop,true);
f=ingest(f,raw('1193',ts+300000),[s],ts+300000);assert.equal(f.trains[k].hidden,true);
f=ingest(f,raw('1080',ts+360000),[s],ts+360000);assert.equal(f.trains[k].hidden,false);
{
 // A train that leaves the live board mid-journey keeps its earlier records.
 const empty=time=>({...raw('1000',time),TrainLiveBoards:[]}),ids=feed=>feed.trains[k]?.history.map(h=>h.id);
 let feed=ingest(null,raw('1000',ts),[s],ts);
 feed=ingest(feed,raw('1010',ts+180000),[s],ts+180000);
 for(let minute=4;minute<=20;minute++)feed=ingest(feed,empty(ts+minute*60000),[s],ts+minute*60000);
 assert.deepEqual(ids(feed),['1000','1010']);
 feed=ingest(feed,raw('1020',ts+21*60000),[s],ts+21*60000);
 assert.deepEqual(ids(feed),['1000','1010','1020']);
 const end=base+s.stops.at(-1).arr*1000;
 assert(ids(ingest(feed,empty(end+3500000),[s],end+3500000)));
 assert.equal(ids(ingest(feed,empty(end+3700000),[s],end+3700000)),undefined);
 feed=ingest(feed,raw('1080',end),[s],end);
 assert(ids(ingest(feed,empty(end+60000),[s],end+60000)));
 assert.equal(ids(ingest(feed,empty(end+180000),[s],end+180000)),undefined);
}
{
 const route=net.route(s),run=(live,at,active)=>runningRecord(s,()=>route,live,at/1000,active);
 const dep=base+s.stops[0].dep*1000,end=base+s.stops.at(-1).arr*1000;
 // Without live data the train appears one minute before departure and runs on time.
 assert.equal(run(undefined,dep-61000),null);
 const waiting=run(undefined,dep-60000);
 assert.equal(waiting.current.index,0);assert.equal(waiting.delayKnown,false);
 const boarding=new Ensemble(route,0,waiting.current,0,s.type,dep/1000-60);
 boarding.advance(dep/1000-1);assert.equal(boarding.result().x,0);assert.equal(boarding.result().from,'1000');
 boarding.advance(dep/1000+180);assert(boarding.result().x>0);
 // The first live report of the same departure must not restart it.
 const driven=boarding.result().x;
 assert.equal(boarding.assimilate({...waiting.current,time:dep+5000},0,dep/1000+180),false);assert.equal(boarding.result().x,driven);
 assert.equal(run(undefined,base+s.stops[1].dep*1000+60000).current.id,'1020');
 assert.equal(run(undefined,end+121000),null);
 // A reported delay holds the train at its origin.
 const late=ingest(null,raw('1000',dep-60000,10),[s],dep-60000).trains[k];
 assert.equal(late.current,null);assert.equal(late.delay,10);
 assert.equal(run(late,dep),null);
 assert.equal(run({...late,lastSeen:dep+540000},dep+540000).delay,10);
 // Losing live data continues from the last anchor and delay; hidden trains stay hidden.
 const seen={key:k,no:'129',day,type:'1108',delay:3,lastSeen:dep+240000,hidden:false,current:{id:'1010',index:1,section:0,time:dep+240000,stop:false}};
 assert.equal(run(seen,dep+240000),seen);
 const lost=run(seen,dep+600000);assert.equal(lost.current,seen.current);assert.equal(lost.delay,3);assert.equal(lost.delayKnown,true);
 assert.equal(run({...seen,hidden:true},dep+240000),null);
 assert.throws(()=>normalizeTimetable([{TrainInfo:{TrainNo:'9',SuspendedFlag:1},StopTimes:rawSchedule.TrainTimetables[0].StopTimes}],day));
}
{
 // Branch services share the main line up to the junction and run through without a break.
 const minutes=list=>list.map(([id,at])=>({id,arr:at*60,dep:at*60+30}));
 const service=(no,stops)=>({day,no,type:'1131',name:'區間',stops:minutes(stops)});
 const pingxi=service('4999',[['7362',600],['7361',602],['7360',611],['7350',618],['7330',624],['7331',632],['7332',640],['7333',646],['7334',652],['7335',656],['7336',662]]);
 const route=net.route(pingxi);
 assert.deepEqual([...new Set(route.visits.map(v=>v.section))],[0]);assert(route.legs.length===10);
 assert.deepEqual(modelsFor(pingxi),['DRC1000']);
 for(const [stops,model] of [[['1210','1193','1194'],'EMU600'],[['4220','4270','4272'],'EMU600'],[['4271','4270'],'EMU600'],[['1210','1193','1208'],'DRC1000'],[['1193','1203'],'DRC1000'],[['3430','3436'],'DRC1000'],[['7360','7336'],'DRC1000'],[['7362','7360'],'DRC1000']])
  assert.deepEqual(modelsFor(service('3701',stops.map((id,i)=>[id,600+i*20]))),[model],stops.join());
 const label=(no,date,type='1131')=>modelLabel({day:date,no,type,name:type==='1131'?'區間':'自強',stops:[]});
 assert.equal(label('1999',day),'車型未確認');assert.equal(label('2183',day),'EMU700');assert.equal(label('3802',day),'EMU500／EMU600');assert.equal(label('3248',day),'EMU800');assert.equal(label('3141',day),'EMU800');assert.equal(label('129',day,'1108'),'E500 推拉式');
 assert.equal(modelLabel(pingxi),'DR1000');
 // Breezy Blue: an R100 and a random four or five coaches.
 const blue={day,no:'5898',type:'1150',name:'普快(專開列車)',stops:minutes([['6000',857],['5210',900],['5120',1059]])};
 assert.deepEqual(modelsFor(blue),['R100_藍皮']);assert.equal(modelLabel(blue),'R100');
 assert.equal(modelLabel({...blue,stops:minutes([['1000',600],['3300',700]])}),'車型未確認');
 let seed=1;const sets=Array.from({length:400},()=>drawModel('R100_藍皮',()=>(seed=seed*16807%2147483647)/2147483647));
 assert.deepEqual([...new Set(sets.map(set=>set.coaches.length))].sort(),[4,5]);assert.equal(new Set(sets.flatMap(set=>set.coaches)).size,6);
 for(const set of sets){assert(set.mass>196&&set.mass<244);assert(set.coaches.filter(coach=>coach==='SP32550').length<=1);}
 const blueRun=new Ensemble(net.route(blue),0,{id:'6000',index:0,time:base+857*60000,stop:true},0,'1150',base/1000+857*60);
 assert(new Set(blueRun.model.map(m=>m.n)).size===2);blueRun.advance(base/1000+880*60);assert(blueRun.result().speed<=100);
 // Neutral sections: electric trains lose power until their rear has passed, diesels do not.
 assert.equal(new Set(NEUTRAL.map(([label])=>label)).size,54);
 for(const [label,a,b,metres] of NEUTRAL){const edge=Object.values(data.edges).find(e=>(e.a===a&&e.b===b)||(e.a===b&&e.b===a));assert(edge&&metres>0&&metres<edge.length,label);}
 for(const reverse of [false,true]){
  const run={day,no:'129',type:'1108',name:'自強',stops:minutes(reverse?[['1210',600],['1080',640]]:[['1080',600],['1210',640]])};
  const from=run.stops[0].id,electric=new Ensemble(net.route(run),0,{id:from,index:0,time:base+600*60000,stop:true},0,'1108',base/1000+36030),p=electric.p;
  assert.equal(p.dead.length,3);const zone=p.dead[1],length=electric.model[0].length;
  assert.equal(length,280);assert(!p.powerless(zone-1,length)&&p.powerless(zone+1,length)&&p.powerless(zone+DEAD+length-1,length)&&!p.powerless(zone+DEAD+length+1,length));
  let powered=0,crossed=0;while(electric.t<base/1000+640*60){const inside=Array.from({length:32},(_,i)=>electric.state.v[i*8]>5&&p.powerless(electric.state.x[i*8],length));electric.step();for(let i=0;i<256;i+=8)if(inside[i/8]){crossed++;if(electric.state.phase[i]===0)powered++;}}
  assert(crossed>1000);assert.equal(powered,0);
 }
 // Measured by GPS: a Puyuma takes 57 s from 1000 to 100 m before a stop, an E500 push-pull 75 s (less when
 // short of time, as here), an E1000 59 s.
 for(const [type,least,most,no='447'] of [['1107',50,64],['1108',62,83],['1108',52,68,'5242']]){
  const run={day,no,type,name:'自強'};
  run.stops=minutes([[Object.values(data.stations).find(s=>s.name==='瑞穗').id,600],[Object.values(data.stations).find(s=>s.name==='光復').id,613.3]]);
  const engine=new Ensemble(net.route(run),0,{id:run.stops[0].id,index:0,time:base+600*60000,stop:true},0,type,base/1000+36030),end=engine.p.stops[1].x,far=[],near=[];
  while(engine.t<base/1000+36900){engine.step();for(let i=0;i<256;i+=8){if(engine.state.x[i]>=end-1000)far[i]??=engine.t;if(engine.state.x[i]>=end-100)near[i]??=engine.t;}}
  const times=near.map((at,i)=>at-far[i]).filter(Number.isFinite).sort((a,b)=>a-b),middle=times[times.length>>1];
  assert(times.length===32&&middle>=least&&middle<=most,no+' '+type+' '+middle);
 }
 // Downhill with time in hand, Breezy Blue holds its speed instead of coasting faster and arriving early.
 // Train 5899 on 2026-12-28 passed Fangye at 11:08:56 and reached Dawu at 11:31:01.
 {
  const run={day,no:'5899',type:'1150',name:'普快',stops:minutes([['5120',625],['5190',693],['6000',812]])},path=net.route(run),pass=path.visits.find(v=>v.id==='5170'),dawu=path.visits.find(v=>v.id==='5190').index,at=base+(11*3600+8*60+56)*1000;
  const engine=new Ensemble(path,0,{id:'5170',index:pass.index,time:at,stop:false},0,'1150',at/1000);let fastest=0;
  while(engine.t<base/1000+694*60){engine.step(.1);fastest=Math.max(fastest,engine.result().speed);}
  const arrived=Array.from(engine.events.get(dawu)).sort((a,b)=>a-b)[128]-base/1000;
  assert(fastest<85&&Math.abs(arrived-(11*3600+31*60+1))<90,'downhill '+fastest+' '+arrived);
  assert.deepEqual(Object.keys(MODELS).filter(name=>MODELS[name].holdsDownhill),['R100_藍皮']);
 }
 // A minute more delay between stations slows a running train; it neither stops nor jumps, and
 // still arrives at the new time. A minute less speeds it up the same way.
 for(const change of [1,-1]){
  const run={day,no:'129',type:'1108',name:'自強',stops:minutes([['1080',600],['1210',635]])},path=net.route(run),record={id:'1080',index:0,time:base+600*60000,stop:true,reportedDelay:1};
  const engine=new Ensemble(path,0,record,1,'1108',base/1000+601*60);engine.advance(base/1000+608*60);
  const before=engine.result();assert(before.speed>30);engine.assimilate(record,1+change,base/1000+608*60);
  let last=before.x;for(let t=base/1000+608*60+1;t<=base/1000+611*60;t++){engine.advance(t);const shown=engine.result(t);assert(shown.speed>20&&shown.x>=last&&shown.x-last<45,change+' '+shown.speed+' '+(shown.x-last));last=shown.x;}
  const terminal=path.visits.at(-1).index;while(engine.t<base/1000+642*60&&!engine.events.get(terminal)?.every(Number.isFinite))engine.advance(engine.t+5);
  const late=Array.from(engine.events.get(terminal)??[]).sort((a,b)=>a-b)[128]-(base/1000+(636+change)*60);
  assert(Math.abs(late)<60,'new arrival '+change+' '+late);
 }
 // Five minutes more at once: the train jumps to its new place and keeps running.
 {
  const run={day,no:'129',type:'1108',name:'自強',stops:minutes([['1080',600],['1210',635]])},record={id:'1080',index:0,time:base+600*60000,stop:true};
  const engine=new Ensemble(net.route(run),0,record,1,'1108',base/1000+601*60);engine.advance(base/1000+612*60);
  const before=engine.result();engine.assimilate(record,6,base/1000+612*60);engine.advance(base/1000+612*60);
  const after=engine.result();assert(before.x-after.x>1000&&after.speed>20,'jump '+(before.x-after.x)+' '+after.speed);
 }
 assert(!MODELS.DR3100.electric&&!MODELS['R100_藍皮'].electric&&MODELS.EMU900.electric);
 // Main-line services through a junction and manual choices are unaffected.
 assert(modelsFor(service('3999',[['4220',600],['4270',615],['4290',622]])).length>1);
 assert.deepEqual(modelsFor({...service('3701',[['4270',600],['4272',610]]),override:{model:'EMU800'}}),['EMU800']);
 const engine=new Ensemble(route,0,{id:'7362',index:0,time:base+36000000,stop:true},0,'1131',base/1000+36000);
 engine.advance(base/1000+664*60);
 const end=engine.result();assert.equal(end.from,'7336');assert.equal(end.validParticles,256);
 assert(Math.abs(engine.state.stopError[128])<60,"branch arrival "+engine.state.stopError[128]);
 for(const pair of [['1210','1208'],['1210','1194'],['3430','3436'],['4270','4272']])assert(net.path(...pair));
 // Main-line trains never detour over a branch.
 for(const pair of [['1000','4400'],['1000','7000']])assert(net.path(...pair).every(leg=>!['neiwan','liujia','jiji','shalun','pingxi','shenao'].includes(leg.e.line)));
}
{
 const at=base/1000+s.stops[1].dep,station=s.stops[1].id,list=(positions,now,direction)=>departures([s],positions,station,now,direction);
 const train={key:day+':129',delay:4,from:'1010',to:'1020',next:'1020',eta:at+200};
 // No live data: listed at its timetable time until it leaves.
 assert.equal(list([],at-600)[0].planned,at);assert.equal(statusText(list([],at-600)[0]),'準點');assert.equal(list([],at+31).length,0);
 // Live: a late train stays listed, then arrives, stops and disappears.
 assert.equal(statusText(list([train],at+100)[0]),'晚4分');
 assert.equal(statusText(list([train],at+150)[0]),'進站中');
 assert.equal(statusText(list([{...train,from:station,to:null,next:'1080'}],at+230)[0]),'停靠中');
 assert.equal(list([{...train,from:station,to:'1080',next:'1080'}],at+260).length,0);
 assert.equal(statusText(list([{...train,delay:0,delayKnown:false}],at-600)[0]),'準點');
 // Order follows timetable plus delay: 129 due +4 min comes after an on-time train due +2 min.
 const other={...s,no:'131',stops:s.stops.map(stop=>({...stop,arr:stop.arr+120,dep:stop.dep+120}))};
 assert.deepEqual(departures([s,other],[train],station,at-600).map(row=>row.schedule.no),['131','129']);
 // A train ending here takes no passengers, however late, and leaves the list after arriving.
 const last=s.stops.at(-1),end=base/1000+last.arr,ending=(positions,now)=>departures([s],positions,last.id,now);
 assert.equal(statusText(ending([],end-600)[0]),'不載客');assert.equal(ending([],end-600)[0].planned,end);
 assert.equal(statusText(ending([{...train,next:last.id,eta:end+240}],end+60)[0]),'不載客');
 assert.equal(ending([],end+31).length,0);
}
{
 // Train 128, held short of Neili at 19:14 with its reported delay frozen at 15 minutes.
 const now=base/1000+19*3600+14*60,stop=(id,arr,dep)=>({id,arr,dep}),run={day,no:'128',direction:0,name:'自強',stops:[stop('1100',63420,63720),stop('1080',64260,64440),stop('1020',65640,65760)]};
 const train={key:day+':128',from:'1100',to:'1090',next:'1080',delay:15,delayKnown:true,eta:base/1000+64260+900};
 const later={day,no:'1254',direction:0,name:'區間',stops:[stop('1100',69000,69060),stop('1080',69600,69660),stop('1020',71000,71060)]};
 const show=(metres,t=now,speed=60)=>departures([later,run],[withLateness(run,{...train,speed},t)],'1080',t,0,()=>metres).map(row=>row.schedule.no+statusText(row));
 assert.deepEqual(show(9000),['128晚83分','1254準點']);
 assert.deepEqual(show(900),['128進站中','1254準點']);
 assert.deepEqual(show(1100,train.eta-30),['128晚15分','1254準點']);
 assert.deepEqual(show(900,train.eta-90),['128晚15分','1254準點']);
 assert.deepEqual(show(150,now,0),['128晚83分','1254準點']);
 // The same figure at every stop still ahead, and unchanged when applied again.
 const held=withLateness(run,{...train,speed:0},now);
 assert.equal(departures([run],[held],'1020',now,0)[0].delay,83);
 assert.equal(withLateness(run,held,now+60).delay,84);
 assert.equal(withLateness(run,{...train,delayKnown:false},now).delay,15);
 assert.equal(withLateness(undefined,train,now).delay,15);
 // A digit drum only turns forwards; a word passes a blank leaf.
 assert.deepEqual(leavesBetween('8','1'),['9','0','1']);assert.deepEqual(leavesBetween('','2'),['0','1','2']);
 assert.deepEqual(leavesBetween('基隆','七堵'),['','七堵']);assert.deepEqual(leavesBetween('','七堵'),['七堵']);assert.deepEqual(leavesBetween('5',''),['']);
 assert.deepEqual(leavesBetween('潮州','七堵',['','七堵','基隆','潮州','嘉義']),['嘉義','','七堵']);
 assert.equal(leavesBetween('','30',Array.from({length:40},(_,i)=>i?String(i):'')).length,12);
 assert.equal(remarkLeaves({state:'later',late:0}).join('.'),'準....㸃');assert.equal(remarkLeaves({state:'arriving',late:8}).join('.'),'晚...8.分');
 assert.equal(remarkLeaves({state:'later',late:191}).join('.'),'晚.1.9.1.分');assert.equal(remarkLeaves({state:'closed',late:3}).join('.'),'不..載..客');
 // The leaves in the order the user's station list gives them, each once.
 assert.deepEqual(placeDrum(data.lines,i=>data.stations[i].name),[...'基隆 三坑 八堵 七堵 百福 五堵 汐止 汐科 南港 松山 臺北 萬華 板橋 浮洲 樹林 南樹林 山佳 鶯歌 鳳鳴 桃園 內壢 中壢 平鎮 埔心 楊梅 富岡 新富 北湖 湖口 新豐 竹北 北新竹 新竹 三姓橋 香山 崎頂 竹南 造橋 豐富 苗栗 南勢 銅鑼 三義 泰安 后里 豐原 栗林 潭子 頭家厝 松竹 太原 精武 臺中 五權 大慶 烏日 新烏日 成功 彰化 花壇 大村 員林 永靖 社頭 田中 二水 林內 石榴 斗六 斗南 石龜 大林 民雄 嘉北 嘉義 水上 南靖 後壁 新營 柳營 林鳳營 隆田 拔林 善化 南科 新市 永康 大橋 臺南 林森 南臺南 保安 仁德 中洲 大湖 路竹 岡山 橋頭 楠梓 新左營 左營 內惟 美術館 鼓山 三塊厝 高雄 民族 科工館 正義 鳳山 後庄 九曲堂 六塊厝 屏東 談文 大山 後龍 龍港 白沙屯 新埔 通霄 苑裡 日南 大甲 臺中港 清水 沙鹿 龍井 大肚 追分 暖暖 四腳亭 瑞芳 猴硐 三貂嶺 牡丹 雙溪 貢寮 福隆 石城 大里 大溪 龜山 外澳 頭城 頂埔 礁溪 四城 宜蘭 二結 中里 羅東 冬山 新馬 蘇澳新 蘇澳 永樂 東澳 南澳 武塔 漢本 和平 和仁 崇德 新城 景美 北埔 花蓮 吉安 志學 平和 壽豐 豐田 林榮新光 南平 鳳林 萬榮 光復 大富 富源 瑞穗 三民 玉里 東里 東竹 富里 池上 海端 關山 瑞和 瑞源 鹿野 山里 臺東 歸來 麟洛 西勢 竹田 潮州 崁頂 南州 鎮安 林邊 佳冬 東海 枋寮 加祿 內獅 枋山 大武 瀧溪 金崙 太麻里 知本 康樂 大華 十分 望古 嶺腳 平溪 菁桐 千甲 新莊 竹中 上員 榮華 竹東 橫山 九讚頭 合興 富貴 內灣 源泉 濁水 龍泉 集集 水里 車埕 長榮大學 沙崙 六家 海科館 八斗子'.split(' '),'']);
 {
  // However late a frame comes, or whatever changes mid-turn, a flap ends on its newest text.
  const flap={face:'',text:'',leaves:[],start:0};
  retarget(flap,'3',undefined,1000);assert.equal(advance(flap,1050),.5);assert.equal(flap.face,'');
  retarget(flap,'1',undefined,1150);assert.deepEqual(flap.leaves,['0','1']);advance(flap,1160);assert.equal(flap.face,'0');
  retarget(flap,'9',undefined,1170);assert.equal(flap.leaves[0],'1');advance(flap,99999);assert.equal(flap.face,'9');assert.equal(flap.leaves.length,0);
  retarget(flap,'',undefined,1e5);retarget(flap,'9',undefined,1e5);assert.equal(advance(flap,2e5),0);assert.equal(flap.face,'9');
 }
 assert.equal(announcement({no:'447',type:'普悠瑪',dest:'樹林',state:'later',late:0,calls:['板橋','樹林']}),'447次 普悠瑪 往樹林　沿途停靠：板橋、樹林');
 // Train 4183 at Taoyuan: shown leaving, then put back four seconds later by its arrival record.
 {
  const standing=new Map(),at={key:'4183',state:'stopped',due:10,planned:10},next={key:'139',state:'later',due:20,planned:20},keys=(rows,t)=>lingering(rows,standing,t).map(r=>r.key).join();
  assert.equal(keys([at,next],100),'4183,139');assert.equal(keys([next],104),'4183,139');assert.equal(keys([at,next],108),'4183,139');
  assert.equal(keys([next],123),'4183,139');assert.equal(keys([next],124),'139');assert.equal(standing.size,0);
 }
 // Round the island, back at the origin: calls already made are gone from the board.
 const loop={day,no:'1',direction:1,name:'環島',stops:[stop('1000',22920,22920),stop('1080',24600,24780),stop('7000',60000,60300),stop('1000',72000,72000)]};
 const home={key:day+':1',from:'7000',to:'7010',next:'1000',delay:9,eta:base/1000+72000+540,speed:60};
 assert.equal(nextCall(loop,home),3);assert.deepEqual(departures([loop],[home],'1080',now,1),[]);assert.equal(departures([loop],[home],'1000',now,1).length,1);
 assert.deepEqual(show(9000,train.eta-30),['128晚15分','1254準點']);
}
{
 const id=name=>Object.values(data.stations).find(s=>s.name===name).id;
 {
  const names=['福隆','瑞芳','八堵'],r=net.route({day,no:'221',stops:names.map((n,i)=>({id:id(n),arr:i*3600,dep:i*3600+60}))});
  const at=n=>r.visits.find(v=>v.id===id(n)).x,say=t=>{const g=trainLeg(r,t),n=i=>data.stations[i].name;return [n(g.from),g.to&&n(g.to),placeText(g,n)].join(' ');};
  assert.equal(say({x:at('猴硐')-600,from:id('三貂嶺'),to:id('猴硐')}),'福隆 瑞芳 三貂嶺 → 猴硐');
  assert.equal(say({x:at('猴硐')+400,from:id('猴硐'),to:id('瑞芳')}),'福隆 瑞芳 猴硐 → 瑞芳');
  assert.equal(say({x:(at('福隆')+at('貢寮'))/2,from:id('福隆'),to:id('貢寮')}),'福隆 瑞芳 福隆 → 貢寮');
  assert.equal(say({x:at('瑞芳')-20,from:id('瑞芳'),to:null}),'瑞芳 八堵 停靠 瑞芳');
  assert.equal(say({x:at('猴硐'),from:id('猴硐'),to:null}),'福隆 瑞芳 停在 猴硐');
  assert.equal(say({x:at('八堵'),from:id('八堵'),to:null}),'八堵  停靠 八堵');
  const g=trainLeg(r,{x:at('猴硐'),from:id('三貂嶺'),to:id('猴硐')});assert(g.progress>.5&&g.progress<1);
  // Among stops only, and among every station, the dot sits at the same real place.
  const stopsOnly=names.map(id),every=r.visits.map(v=>v.id).filter(i=>!i.startsWith('X-')),half=(at('三貂嶺')+at('猴硐'))/2;
  assert.equal(rowProgress(r,stopsOnly,at('猴硐')),g.progress);
  assert.equal(rowProgress(r,stopsOnly,at('瑞芳')),1);
  assert.equal(rowProgress(r,every,at('猴硐')),every.indexOf(id('猴硐')));
  assert(Math.abs(rowProgress(r,every,half)-every.indexOf(id('三貂嶺'))-.5)<1e-9);
  assert.equal(rowProgress(r,stopsOnly,at('八堵')+5),2);
 }
 const via=(tripLine,names)=>{
  const stops=names.map((name,i)=>({id:id(name),arr:i*14400,dep:i*14400+60})),route=net.route({day,no:'1',tripLine,stops});
  return names.map((name,i)=>name+viaLine(data.lines,route,stops[i])).join(' ');
 };
 assert.equal(via(1,['花蓮','宜蘭','臺北','彰化','潮州']),'花蓮北迴 宜蘭山 臺北山 彰化- 潮州-');
 assert.equal(via(2,['花蓮','宜蘭','臺北','彰化','潮州']),'花蓮北迴 宜蘭海 臺北海 彰化- 潮州-');
 assert.equal(via(0,['臺北','八堵','宜蘭','花蓮','臺東']),'臺北北迴 八堵北迴 宜蘭北迴 花蓮東線 臺東-');
 assert.equal(via(0,['臺東','花蓮','宜蘭','樹林']),'臺東東線 花蓮北迴 宜蘭宜蘭 樹林-');
 assert.equal(via(1,['高雄','臺中','臺北','花蓮']),'高雄山 臺中山 臺北北迴 花蓮-');
 assert.equal(via(0,['臺南','高雄','臺東']),'臺南南迴 高雄南迴 臺東-');
 assert.equal(via(0,['臺北','基隆']),'臺北- 基隆-');
 assert.equal(via(0,['臺北','宜蘭']),'臺北宜蘭 宜蘭-');
 assert.equal(via(0,['樹林','瑞芳']),'樹林宜蘭 瑞芳-');
 assert.equal(via(0,['臺北','羅東','蘇澳']),'臺北宜蘭 羅東宜蘭 蘇澳-');
 assert.equal(via(0,['蘇澳','蘇澳新','宜蘭','瑞芳','八堵','臺北','樹林']),'蘇澳宜蘭 蘇澳新宜蘭 宜蘭宜蘭 瑞芳宜蘭 八堵- 臺北- 樹林-');
 assert.equal(via(0,['蘇澳','宜蘭','八堵']),'蘇澳宜蘭 宜蘭宜蘭 八堵-');
 assert.equal(via(1,['蘇澳','宜蘭','臺北','彰化']),'蘇澳山 宜蘭山 臺北山 彰化山');
 assert.equal(via(0,['七堵','菁桐']),'七堵平溪 菁桐-');
 assert.equal(via(1,['彰化','臺中','豐原']),'彰化山 臺中山 豐原山');
 assert.equal(via(0,['新竹','竹中','內灣']),'新竹內灣 竹中內灣 內灣-');
 assert.equal(via(0,['新竹','竹中','竹東']),'新竹內灣 竹中內灣 竹東-');
 assert.equal(via(0,['新竹','北新竹','竹中','六家']),'新竹六家 北新竹六家 竹中六家 六家-');
 assert.equal(via(0,['六家','竹中','新竹']),'六家六家 竹中六家 新竹-');
 assert.equal(via(0,['內灣','竹中','新竹']),'內灣內灣 竹中內灣 新竹-');
}
{
 const ids=line=>lineStations(data,line),east=['','east',null,'7000'];
 assert.deepEqual([ids(['','south','4400',null]).at(0),ids(['','south','4400',null]).at(-1)].map(id=>data.stations[id].name),['高雄','枋寮']);
 assert.deepEqual([ids(east).at(0),ids(east).at(-1)].map(id=>data.stations[id].name),['臺東','花蓮']);
 assert(ids(['','southlink']).every(id=>!id.startsWith('X-')));
 assert.equal(data.stations['7130'].name,'蘇澳新');
}
const overnight=normalizeTimetable([{TrainInfo:{TrainNo:'5'},StopTimes:[{StationID:'1000',DepartureTime:'23:55'},{StationID:'1020',ArrivalTime:'00:05'}]}],day)['5'];assert.equal(overnight.stops[1].arr,86700);
const overnightEast={day,no:'512',stops:[
 {id:'0930',arr:89220,dep:89340},{id:'7360',arr:90060,dep:90180},
]};
assert.deepEqual(net.route(overnightEast).visits.map(v=>v.id),['0930','0920','7390','7380','7360']);
const withoutConnector=new Network({...data,edges:data.edges.filter(e=>!(e.a==='7390'&&e.b==='0920'))});
assert.deepEqual(withoutConnector.route(overnightEast).visits.map(v=>v.id),['0930','7360']);
assert.notEqual(withoutConnector.route(overnightEast).visits[0].section,withoutConnector.route(overnightEast).visits[1].section);
const southbound={day,no:'southbound',stops:[
 {id:'1020',arr:21600,dep:21600},{id:'4340',arr:32400,dep:32520},
 {id:'5120',arr:36000,dep:36120},{id:'6000',arr:41400,dep:41400},
]};
const southRoute=net.route(southbound);
const southRows=timetableRows(southbound,southRoute,[],true);
assert(southRoute.legs.some(leg=>leg.e.line==='southlink'));
assert.equal(southRows.at(-1).id,'6000');
assert(!southRows.some(row=>['7390','7360','7190'].includes(row.id)));
assert(southRows.filter(row=>Number.isFinite(row.pass)).every(row=>row.delta===null));
const proofSchedule={day,no:'proof',stops:[
 {id:'1000',arr:21600,dep:21660},{id:'1020',arr:22260,dep:22320},
]};
const proofRoute=net.route(proofSchedule);
const [origin,waypoint]=proofRoute.visits;
const before=timetableRows(proofSchedule,proofRoute,[
 {id:origin.id,index:origin.index,time:base+21610*1000},
],true,base+21700*1000);
assert.equal(before[0].arrivalDelta,10);
assert.equal(before[0].departureDelta,null);
assert.equal(before[1].delta,null);
const waypointTime=before[1].pass;
const after=timetableRows(proofSchedule,proofRoute,[
 {id:origin.id,index:origin.index,time:base+21610*1000},
 {id:waypoint.id,index:waypoint.index,time:waypointTime+96000,reportedDelay:3},
],true,waypointTime+96000);
assert.equal(after[0].departureDelta,180);
assert.equal(after[1].delta,180);
const withoutRawDelay=timetableRows(proofSchedule,proofRoute,[
 {id:origin.id,index:origin.index,time:base+21610*1000},
 {id:waypoint.id,index:waypoint.index,time:waypointTime+96000},
],true,waypointTime+96000);
assert.equal(withoutRawDelay[0].departureDelta,null);
assert.equal(withoutRawDelay[1].delta,null);
assert.equal(after.at(-1).arrivalDelta,null);
const interpolationStart=7*3600+48*60;
const interpolationStops=[{id:'start',arr:interpolationStart,dep:interpolationStart},
 {id:'end',arr:interpolationStart+16*60,dep:interpolationStart+16*60}];
const interpolationSchedule={day,stops:interpolationStops};
const interpolationVisits=Array.from({length:17},(_,index)=>({
 id:index===0?'start':index===16?'end':'pass'+index,index,x:index*1000,section:0,
 stop:index===0||index===16,
 arr:interpolationStart+index*60,dep:interpolationStart+index*60,
}));
const report=(index,secondsLate,reportedDelay)=>({
 id:interpolationVisits[index].id,index,
 time:base+(interpolationStart+index*60+secondsLate)*1000,reportedDelay,
});
const interpolatedRows=timetableRows(interpolationSchedule,{visits:interpolationVisits},[
 report(1,240,9),report(1,0,1),report(1,120,5),report(7,120,7),report(14,0,0),
],true,base+(interpolationStart+20*60)*1000);
// A passing station keeps its scheduled time; the CTC record only drives the delay.
assert.equal(interpolatedRows[1].pass,base+(interpolationStart+60)*1000);
assert.equal(timetableRows(interpolationSchedule,{visits:interpolationVisits},[report(1,0,1)],true,
 base+(interpolationStart+20*60)*1000,new Map([[1,base+(interpolationStart+75)*1000]]))[1].pass,base+(interpolationStart+75)*1000);
{
 const legs=[...plannedPasses(s,net.route(s),s.type)],visits=net.route(s).visits,passes=new Map(legs.flat());
 assert.equal(passes.size,visits.filter(v=>!v.stop).length);
 let last=base+visits[0].dep*1000;
 for(const v of visits.slice(1)){
  const at=v.stop?base+v.arr*1000+59000:passes.get(v.index);
  assert(at>last,'P50 order '+v.id);last=v.stop?base+v.dep*1000:at;
 }
 // Leg order must not change the result.
 assert.deepEqual(new Map([...plannedPasses(s,net.route(s),s.type,visits.at(-1).index)].flat()).get(1),passes.get(1));
}
assert.equal(interpolatedRows[1].delta,60);
assert.deepEqual(interpolatedRows.slice(2,7).map(row=>row.delta),[120,180,240,300,360]);
assert(interpolatedRows.slice(2,7).every(row=>row.interpolated));
assert(interpolatedRows.slice(8,14).every(row=>row.delta===null));
assert.equal(interpolatedRows[15].delta,null);
const missingRawBound=timetableRows(interpolationSchedule,{visits:interpolationVisits},[
 report(1,0,1),report(7,120),
],true,base+(interpolationStart+20*60)*1000);
assert(missingRawBound.slice(2,7).every(row=>row.delta===null));
{
 // A local train through stations that never report (Badu to Shulin on 2026-12-26).
 const id=name=>Object.values(data.stations).find(x=>x.name===name).id,sec=t=>{const [h,m]=t.split(':');return h*3600+m*60;};
 const stops=[['七堵','16:27','16:32'],['百福','16:35','16:36'],['五堵','16:39','16:40'],['汐止','16:42','16:43'],['汐科','16:45','16:45'],['南港','16:50','16:50'],['松山','16:54','16:55']].map(([n,a,d])=>({id:id(n),arr:sec(a),dep:sec(d)}));
 const local={day,no:'4038',type:'1131',name:'區間',direction:1,stops},r=net.route(local);
 const seen=(name,time,reportedDelay)=>{const v=r.visits.find(v=>v.id===id(name));return {id:v.id,index:v.index,time:base+sec(time)*1000,reportedDelay};};
 const rows=timetableRows(local,r,[seen('七堵','16:27',0),seen('汐止','16:45',3),seen('南港','16:51',1)],false,base+sec('16:52')*1000);
 const minutes=rows.map(x=>[x.arrivalDelta,x.departureDelta].map(d=>d===null?null:d/60));
 assert.deepEqual(minutes,[[0,1],[2,2],[2,3],[3,3],[2,2],[1,null],[null,null]]);
 assert.deepEqual(rows.map(x=>Boolean(x.interpolated)),[false,true,true,false,true,false,false]);
 // The delay in force at the time is used instead, and at once: +2 from 16:36, +4 from 16:44.
 const log=[[base+sec('16:20')*1000,0],[base+sec('16:36')*1000,2],[base+sec('16:44')*1000,4]],xOf=name=>r.visits.find(v=>v.id===id(name)).x;
 const during=timetableRows(local,r,[seen('七堵','16:27',0)],false,base+sec('16:43')*1000,new Map(),{delays:log.slice(0,2),x:xOf('五堵')+500});
 assert.deepEqual(during.map(x=>[x.arrivalDelta,x.departureDelta].map(d=>d===null?null:d/60)),[[0,0],[0,2],[2,2],[null,null],[null,null],[null,null],[null,null]]);
 const later=timetableRows(local,r,[seen('七堵','16:27',0),seen('汐止','16:46',4)],false,base+sec('16:48')*1000,new Map(),{delays:log,x:xOf('汐止')+500});
 assert.deepEqual(later.slice(1,3).map(x=>[x.arrivalDelta/60,x.departureDelta/60]),[[0,2],[2,2]]);
 assert.equal(delayWhenPassing([[base+sec('17:00')*1000,3]],base+sec('16:35')*1000,base+sec('17:10')*1000),null);
 // Train 142: past Liuying, which never reports, and stuck short of Xinying until the delay settled.
 {
  const run={day,no:'142',type:'1108',name:'自強',direction:0,stops:[['臺南','16:44','16:46'],['新營','17:10','17:11'],['嘉義','17:27','17:29']].map(([n,a,d])=>({id:id(n),arr:sec(a),dep:sec(d)}))},path=net.route(run);
  const of=name=>path.visits.find(v=>v.id===id(name)),log=[[base+sec('16:46')*1000,7],...Array.from({length:57},(_,i)=>[base+(sec('17:14')+i*60)*1000,8+i])];
  const record={id:id('林鳳營'),index:of('林鳳營').index,time:base+sec('17:11')*1000,reportedDelay:7};
  const pass=(name,x)=>timetableRows(run,path,[record],true,base+sec('18:15')*1000,new Map(),{delays:log,x}).find(row=>row.id===id(name));
  assert(pass('柳營',of('新營').x).delta/60>=7);assert.equal(pass('柳營',of('新營').x).interpolated,true);
  assert.equal(pass('柳營',of('柳營').x-200).delta,null);
  assert.equal(pass('林鳳營',of('新營').x).delta,420);
  assert.equal(pass('新營',of('新營').x).arrivalDelta,64*60);
  assert.equal(pass('後壁',of('新營').x).delta,null);
 }
 // Without a delay on both sides there is nothing to estimate from.
 assert.equal(timetableRows(local,r,[seen('七堵','16:27',null),seen('汐止','16:45',3)],false,base+sec('16:52')*1000)[1].arrivalDelta,null);
}
const sim=(duration)=>{const schedule={day,no:'113',type:'1102',stops:[{id:'1000',arr:0,dep:0},{id:'1020',arr:duration,dep:duration+60}]};const route=net.route(schedule),e=new Ensemble(route,0,{id:'1000',index:0,time:base,stop:true},0,'1102',base/1000);e.advance(base/1000+duration+240);return e;};
for(const duration of [300,600,1200]){
 const e=sim(duration),p=e.result();assert(p&&p.validParticles===256);assert(e.state.v.every(v=>Math.abs(v)<1e-7));assert(e.state.x.every(x=>Math.abs(x-e.p.end)<.01));assert(e.state.violations.every(x=>x===0));
 let errors=Array.from(e.state.stopError).sort((a,b)=>a-b);if(duration===300)assert(errors[128]>30);else assert(errors[128]>=-60&&errors[128]<=30);
 console.log('TRA stop',duration,'seconds, P50 error',errors[128].toFixed(2),'valid',p.validParticles);
}
let route=net.route(s);let e=new Ensemble(route,0,{id:'1010',index:1,time:ts,stop:false},0,'1108',ts/1000);
for(const [type,name,model,seconds] of [['1108','自強',undefined,36],['1107','普悠瑪',undefined,40],['1101','太魯閣',undefined,36],['110G','新自強',undefined,36],['1131','區間',undefined,36],['1108','自強','TEMU2000',40],['1107','普悠瑪','E1000',36]]){
 const schedule={...s,type,name,...(model?{override:{model}}:{})};
 assert.equal(new Ensemble(net.route(schedule),0,{id:'1010',index:1,time:ts,stop:false},0,type,ts/1000).t,ts/1000-seconds,type+' '+model);
}
assert.equal(e.t,ts/1000-36);e.advance(ts/1000);assert(e.result().x>route.visits[1].x);
assert(e.assimilate({id:'1020',index:route.visits.findIndex(v=>v.id==='1020'),time:ts+120000,stop:true},0,(ts+120000)/1000));assert.equal(e.state.v[0],0);
assert.equal(ess(new Float64Array(N).fill(1/N)),N);assert.equal(systematic(new Float64Array(N).fill(1/N),()=>0.5).length,N);
console.log('PASS TRA network, route choice, vehicle types, stop physics, duplicate/reverse/branch CTC, 36s correction, midnight, particle functions');
// Mock real DO interface + TDX responses, exercising the backend transaction without credentials.
class Storage{
 constructor(){this.m=new Map();}
 async transaction(fn){const copy=new Storage();copy.m=new Map(this.m);const out=await fn(copy);this.m=copy.m;return out;}
 async get(k){return this.m.get(k);}
 async put(k,v){this.m.set(k,structuredClone(v));}
 async delete(k){this.m.delete(k);}
 async list({prefix,end,limit}){return new Map([...this.m].filter(([k])=>k.startsWith(prefix)&&(!end||k<end)).sort(([a],[b])=>a<b?-1:1).slice(0,limit));}
}
const adminPassword='local-test-only-password-1234';
const cache=new TraCache({storage:new Storage()},{
 TDX_CLIENT_ID:'mock',TDX_CLIENT_SECRET:'mock',TRA_ADMIN_PASSWORD:adminPassword,
});
const realFetch=globalThis.fetch, realNow=Date.now;Date.now=()=>ts;let requestURLs=[];
globalThis.fetch=async(url)=>{requestURLs.push(String(url));if(String(url).includes('/token'))return Response.json({access_token:'mock',expires_in:300});if(String(url).includes('DailyTrainTimetable'))return Response.json(rawSchedule);if(String(url).includes('TrainLiveBoard'))return Response.json(raw('1000',Date.now()));throw Error('Unexpected mock URL');};
try{
 await cache.tick();const s=await (await cache.fetch(new Request('https://internal/api/tra-snapshot'))).json();assert.equal(s.trains.length,1);assert.equal(s.trains[0].no,'129');
 const t=await (await cache.fetch(new Request('https://internal/api/tra-timetable'))).json();assert(t.schedules.length>=1);
 {
  // Kept records stay readable, with the time they were last seen.
  const meta=await cache.ctx.storage.get('meta');
  await cache.ctx.storage.put('meta',{...meta,fetchedAt:meta.fetchedAt+180000});
  assert.equal((await (await cache.fetch(new Request('https://internal/api/tra-snapshot'))).json()).trains[0].lastSeen,meta.fetchedAt);
  assert.equal((await (await cache.fetch(new Request('https://internal/api/tra-history?key='+k))).json()).history.length,1);
  assert.equal((await (await cache.fetch(new Request('https://internal/api/tra-history?key='+k))).json()).delays.length,1);
  // Once a run leaves the board its records are archived, joined if it comes back, and dropped after a day.
  const box=new Storage(),run={day,history:[{id:'1000',index:0,time:1,reportedDelay:0,seen:2}],delays:[[1,0]]};
  await archiveFinished(box,{[k]:run},{},[day]);
  await archiveFinished(box,{[k]:{...run,history:[{id:'1020',index:2,time:9,reportedDelay:4}],delays:[[8,4]]}},{},[day]);
  assert.deepEqual(await box.get('archive:'+k),{history:[{id:'1000',index:0,time:1,reportedDelay:0},{id:'1020',index:2,time:9,reportedDelay:4}],delays:[[1,0],[8,4]]});
  await archiveFinished(box,{'2020-01-01:9':{...run,day:'2020-01-01'}},{},[day]);assert.equal(await box.get('archive:2020-01-01:9'),undefined);
  await box.put('archive:2020-01-01:9',{});await box.put('ttrow:2020-01-01:9',{});await pruneArchive(box,day);
  assert.deepEqual([...box.m.keys()].sort(),['archive:'+k,'ttrow:2020-01-01:9']);
  await cache.ctx.storage.put('archive:'+day+':777',{history:[{id:'1000',index:0,time:1,reportedDelay:3}],delays:[]});
  assert.equal((await (await cache.fetch(new Request('https://internal/api/tra-history?key='+day+':777'))).json()).history[0].reportedDelay,3);
  assert.equal((await (await cache.fetch(new Request('https://internal/api/tra-snapshot'))).json()).trains[0].delays,undefined);
  await cache.ctx.storage.put('meta',meta);
 }
 const origin='https://railway.example';
 let cookie='';
 const admin=(path,method='GET',body,requestOrigin=origin)=>cache.fetch(new Request(origin+'/api/tra-admin/'+path,{
  method,headers:{Origin:requestOrigin,Cookie:cookie,'Content-Type':'application/json'},
  body:body===undefined?undefined:JSON.stringify(body),
 }));
 assert.equal((await admin('trains')).status,401);
 assert.equal((await admin('login','POST',{username:'admin',password:'wrong'})).status,401);
 const session=await admin('login','POST',{username:'admin',password:adminPassword});
 assert.equal(session.status,200);
 assert.match(session.headers.get('Set-Cookie'),/HttpOnly; Secure; SameSite=Strict/);
 cookie=session.headers.get('Set-Cookie').split(';')[0];
 const list=await (await admin('trains')).json();
 assert.equal(list.day,day);
 assert(list.trains.some(train=>train.no==='129'));
 const changes={day,no:'129',serviceName:'自強',model:'E1000',carModel:'PPT2000',consist:'E1019',carCount:14};
 assert.equal((await admin('trains','PUT',changes,'https://other.example')).status,403);
 assert.equal((await admin('trains','PUT',{...changes,day:'2026-12-23'})).status,400);
 assert.equal((await admin('trains','PUT',{...changes,no:'999999'})).status,404);
 assert.equal((await admin('trains','PUT',{...changes,model:'invalid'})).status,400);
 assert.equal((await admin('trains','PUT',changes)).status,200);
 const edited=await (await cache.fetch(new Request('https://internal/api/tra-timetable'))).json();
 const editedSnapshot=await (await cache.fetch(new Request('https://internal/api/tra-snapshot'))).json();
 assert.equal(editedSnapshot.scheduleRevision,edited.scheduleRevision);
 assert.notEqual(t.scheduleRevision,edited.scheduleRevision);
 assert(edited.schedules.filter(s=>s.day!==day).every(s=>!s.override));
 const changed=edited.schedules.find(s=>s.day===day&&s.no==='129');
 assert.equal(changed.override.carModel,'PPT2000');
 const groups=[{model:'PPT1000',count:4},{model:'ppt2000',count:8}];
 const units={...changes,frontUnit:'E1019',rearUnit:'E1020',carGroups:groups};
 assert.equal((await admin('trains','PUT',{...units,carCount:13})).status,400);
 assert.equal((await admin('trains','PUT',{...units,carGroups:[{model:'PPT1000',count:0}]})).status,400);
 const grouped=await admin('trains','PUT',units);
 assert.equal(grouped.status,200);
 const groupedFields=(await grouped.json()).override;
 assert.deepEqual(groupedFields.carGroups,[{model:'PPT1000',count:4},{model:'PPT2000',count:8}]);
 assert.equal(groupedFields.frontUnit,'E1019');
 assert.equal(groupedFields.rearUnit,'E1020');
 assert.equal(groupedFields.carModel,undefined);
 const groupedTimetable=await (await cache.fetch(new Request('https://internal/api/tra-timetable'))).json();
 assert.deepEqual(groupedTimetable.schedules.find(s=>s.day===day&&s.no==='129').override,groupedFields);
 const estimated=new Ensemble(net.route(changed),0,s.trains[0].current,0,'1108',ts/1000);
 assert.deepEqual(estimated.models,['E1000']);
 assert.equal((await admin('trains','PUT',{...changes,model:'',serviceName:'',carModel:'',consist:'',carCount:null})).status,200);
 const reset=await (await cache.fetch(new Request('https://internal/api/tra-timetable'))).json();
 assert(reset.schedules.every(s=>!s.override));
 assert.equal((await admin('logout','POST')).status,200);
 assert.equal((await admin('trains')).status,401);
 const midnight=base+86400000;
 const nextDay=dateKey(midnight);
 const overnightSchedule={...changed,override:undefined,stops:[
  {id:'1000',arr:86100,dep:86100},{id:'1020',arr:90000,dep:90000},
 ]};
 await cache.ctx.storage.put('ttrow:'+day+':129',overnightSchedule);
 await cache.ctx.storage.put('ttrow:'+nextDay+':129',{...overnightSchedule,day:nextDay});
 await cache.ctx.storage.put('override:'+day+':129',{model:'E1000'});
 Date.now=()=>midnight+1800000;
 const afterMidnight=await admin('login','POST',{username:'admin',password:adminPassword});
 cookie=afterMidnight.headers.get('Set-Cookie').split(';')[0];
 const overnightList=await (await admin('trains')).json();
 assert.equal(overnightList.trains.filter(t=>t.no==='129').length,2);
 assert.equal(overnightList.trains.find(t=>t.day===day).override.model,'E1000');
 assert.equal((await admin('trains','PUT',{...changes,day,model:'E500_PP'})).status,200);
 const overnightTimetable=await (await cache.fetch(new Request('https://internal/api/tra-timetable'))).json();
 assert.equal(overnightTimetable.schedules.find(s=>s.day===day).override.model,'E500_PP');
 assert.equal(overnightTimetable.schedules.find(s=>s.day===nextDay).override,undefined);
 Date.now=()=>midnight+7200000;
 assert.equal((await admin('trains','PUT',changes)).status,400);
 assert(!(await (await admin('trains')).json()).trains.some(t=>t.day===day));
 const finishedTimetable=await (await cache.fetch(new Request('https://internal/api/tra-timetable'))).json();
 assert.equal(finishedTimetable.schedules.find(s=>s.day===day).override,undefined);
 assert.notEqual(finishedTimetable.scheduleRevision,overnightTimetable.scheduleRevision);
 Date.now=()=>ts;
 console.log('PASS TRA admin authentication, origin checks, service-day restriction, overrides and physics model');
 await cache.tick();assert.equal(requestURLs.filter(x=>x.includes('TrainLiveBoard')).length,1);assert(!requestURLs.some(x=>x.includes('top=')));
 let cron=[],metro=0,tra=0;
 const env={TRA_TRACKER:{idFromName:k=>k,get:()=>({fetch:async()=>{tra++;return new Response('ok');}})},TRACKER:{idFromName:k=>k,get:()=>({fetch:async()=>{metro++;return new Response('ok');}})}};
 await worker.scheduled({scheduledTime:60000},env,{waitUntil:p=>cron.push(p)});await Promise.all(cron);assert.equal(tra,1);assert.equal(metro,0);
 await worker.scheduled({scheduledTime:600000},env,{waitUntil:p=>cron.push(p)});await Promise.all(cron);assert.equal(tra,2);assert.equal(metro,1);
}finally{globalThis.fetch=realFetch;Date.now=realNow;}
console.log('PASS cloud cache/auth/timetable + minute cron mock, previous metro watchdog preserved');

{
 // A stream that closed for good or went silent is opened again; a healthy one is left alone.
 let clock=0,lost=0;const opened=[];
 class Source{constructor(){opened.push(this);this.readyState=1;}close(){this.readyState=2;}}
 const live=openLive('/x',event=>event.data!=='old',()=>lost++,{Source,now:()=>clock});
 const run=(seconds,data)=>{for(let i=0;i<seconds;i++){clock+=1000;if(data)opened.at(-1).onmessage({data});live.check();}};
 run(60,'frame');assert.equal(opened.length,1);
 opened[0].readyState=2;opened[0].onerror();assert.equal(lost,1);run(6);assert.equal(opened.length,2);
 run(60,'frame');assert.equal(opened.length,2);
 run(21);assert.equal(opened.length,3);
 // While nothing is sent at all, it settles at one attempt a minute.
 run(600);const tries=opened.length;assert(tries>10&&tries<16,String(tries));
 run(60,'old');assert.equal(opened.length,tries+1);
 clock+=6000;live.wake();assert.equal(opened.length,tries+2);clock+=1000;live.wake();assert.equal(opened.length,tries+2);
 assert.equal(statusText({state:'later',delay:null}),'準點');assert.equal(statusText({state:'later',delay:null},false),'無資料');assert.equal(statusText({terminates:true},false),'不載客');
 assert.deepEqual(remarkLeaves({state:'later',late:null,live:false}),['','','','','']);
 console.log('PASS live stream reconnects after a refusal or silence, no train called on time without data');
}

{
 const {easeSpeed} = await import('../public/tra-beta/live.mjs');
 assert.equal(easeSpeed(100, 70, 1), 95);
 assert.equal(easeSpeed(20, 98, 1), 25);
 assert.equal(easeSpeed(72, 70, 1), 70);
 assert.equal(easeSpeed(undefined, 70, 1), 70);
 assert.equal(easeSpeed(100, 0, 60), 0);
 console.log('PASS shown speed changes at most 5 km/h a second');
}

{
 const {follow} = await import('../public/tra-beta/follow.mjs');
 const profile = {stops: [{id: 'a', x: 0}, {id: 'b', x: 10000}], locate: x => ({ll: [x, 0]})};
 const at = (x, speed = 72) => ({x, speed, next: 'b', eta: 1, ll: [x, 0], finished: false});
 const run = (from, model, seconds, speed) => {
  let drawn = {x: from, at: 0}, out;
  const path = [];
  for (let t = 1; t <= seconds; t++) {
   ({drawn, result: out} = follow(drawn, profile, at(model + speed / 3.6 * t, speed), t));
   path.push(drawn.x);
  }
  return {path, out};
 };
 assert.equal(follow(undefined, profile, at(3000), 0).result.x, 3000);
 assert.equal(follow({x: 100, at: 0}, profile, at(9000), 1).result.x, 9000, 'too far apart to drive');
 for (const [from, model] of [[1000, 4000], [4000, 2500]]) {
  const {path} = run(from, model, 600, 36);
  path.reduce((a, b) => (assert.ok(b >= a && b - a <= 40, 'no jumps, never backwards'), b), from);
  assert.ok(Math.abs(path.at(-1) - Math.min(10000, model + 6000)) < 50, 'catches the model');
 }
 assert.equal(run(10000, 8000, 30, 0).out.x, 10000, 'waits at a station');
 assert.ok(run(5000, 3000, 30, 0).out.x > 5000, 'keeps rolling between stations');
 assert.ok(run(9990, 3000, 300, 0).out.x <= 9995, 'does not roll through the next station');
 console.log('PASS drawn train drives to the model instead of jumping');
}
