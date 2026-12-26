import {Network} from './routing.mjs';
import {Ensemble,DT,reporting} from './particle.mjs';
import {runningRecord} from './running.mjs';
import {isFed,seemsCancelled} from './cancelled.mjs';
const cancelled=new Set();
let net=null,schedules=new Map(),active=new Map(),feed=null,visible=true,cursor=0,pump=null,correction=0;
const prepared=new WeakMap();
function prepare(schedule){
 let entry=prepared.get(schedule);
 if(!entry){
  const {override,...base}=schedule;let route;
  entry={revision:JSON.stringify([base,override?.model]),route:()=>route??=net.route(schedule)};
  prepared.set(schedule,entry);
 }
 return entry;
}
function reconcile(){
 if(!net||!feed)return;
 for(const r of feed.trains||[])for(const record of [...(r.history||[]),r.current])if(record&&!record.scheduled)reporting.add(record.id);
 const seen=new Set(),now=Date.now()/1000,live=new Map((feed.trains||[]).map(r=>[r.key,r])),fed=isFed(feed,now);
 for(const key of cancelled)if(!schedules.has(key))cancelled.delete(key);
 for(const [key,schedule] of schedules){
  const {revision,route}=prepare(schedule);let a=active.get(key);
  // Once judged cancelled a train stays off the map until the live board shows it.
  if(live.has(key)||a?.r.delayKnown||a&&!a.r.estimated)cancelled.delete(key);
  else if(fed&&seemsCancelled(schedule,reporting,now))cancelled.add(key);
  if(cancelled.has(key))continue;
  const r=runningRecord(schedule,route,live.get(key),now,a);
  if(!r)continue;
  if(!a||a.section!==r.current.section||a.type!==r.type||a.revision!==revision){
   const path=route();
   if(!path.visits.some(v=>v.index===r.current.index&&v.id===r.current.id))continue;
   const engine=new Ensemble(path,r.current.section,r.current,r.delay,r.type,now);
   a={engine,section:r.current.section,type:r.type,r,schedule,revision,correction:++correction};active.set(key,a);
  }else{if(a.engine.assimilate(r.current,r.delay,now))a.correction=++correction;a.r=r;}
  seen.add(key);
 }
 for(const k of active.keys())if(!seen.has(k))active.delete(k);
}
function work(){
 pump=null;if(!visible)return;
 const a=[...active.values()];if(!a.length)return;
 const until=performance.now()+22;const now=Date.now()/1000;
 // Budgeted round-robin catch-up. Never advance a particle with a fake large timestep.
 for(let jobs=0;jobs<a.length*15&&performance.now()<until;jobs++){
  const e=a[cursor++%a.length].engine;
  e.advance(now,Math.min(20,Math.max(0,Math.ceil((now-e.t)/DT))));
 }
 if(a.some(x=>x.engine.t+DT<now))pump=setTimeout(work,0);else pump=setTimeout(work,80);
}
function start(){if(pump===null&&visible)pump=setTimeout(work,0);}
function publish(){
 if(!visible||!feed)return;
 // Timetable departures fall between feeds, so check them on every frame.
 reconcile();start();
 const now=Date.now()/1000,positions=[],pendingKeys=[];let invalid=0;
 for(const [key,a] of active){
  if(now-a.engine.t>3){pendingKeys.push(key);continue;}
  const p=a.engine.result(now);if(!p||!p.ll){invalid++;
   if(!a.recovered&&!a.engine.w.some(Boolean)){
    a.engine=new Ensemble(a.engine.route,a.section,a.r.current,a.r.delay,a.type,now);
    a.recovered=true;
    pendingKeys.push(key);
    a.correction=++correction;
   }
   continue;}
  const r=a.r;
  positions.push({...p,key,correction:a.correction,no:r.no,day:r.day,type:r.type,delay:r.delay,sourceAt:r.sourceAt,lastSeen:r.lastSeen,anchor:r.current.scheduled?null:r.current,estimated:r.estimated,delayKnown:r.delayKnown??true,origin:a.schedule.stops[0].id,dest:a.schedule.stops.at(-1).id,name:a.schedule.name,direction:a.schedule.direction});
 }
 postMessage({kind:'positions',positions,cancelled:[...cancelled],pending:pendingKeys.length,pendingKeys,invalid,active:active.size,scheduleRevision:feed.scheduleRevision,sourceAt:feed.sourceAt,fetchedAt:feed.fetchedAt,error:feed.error});
}
setInterval(publish,1000);
onmessage=e=>{
 try{
  const m=e.data;
  if(m.kind==='network')net=new Network(m.data);
  if(m.kind==='timetable'||m.kind==='bundle')schedules=new Map(m.schedules.map(s=>[s.day+':'+s.no,s]));
  if(m.kind==='feed'||m.kind==='bundle')feed=m.data;
  if(m.kind==='visible'){visible=m.value;if(!visible&&pump!==null){clearTimeout(pump);pump=null;}else if(visible&&feed)reconcile();}
  if(m.kind==='debug'){
   const a=active.get(m.key);if(a)postMessage({kind:'debug',key:m.key,percentiles:a.engine.percentileTimes(),particles:Array.from({length:256},(_,i)=>({i,x:a.engine.state.x[i],v:a.engine.state.v[i],weight:a.engine.w[i]})),t:a.engine.t});
  }
  if(m.kind!=='debug'){reconcile();start();}
 }catch(err){postMessage({kind:'error',error:String(err.message||err)});}
};
