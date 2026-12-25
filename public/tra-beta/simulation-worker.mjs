import {Network} from './routing.mjs';
import {Ensemble,DT} from './particle.mjs';
let net=null,schedules=new Map(),active=new Map(),feed=null,visible=true,cursor=0,pump=null,correction=0;
const staleLimit=180000;
function reconcile(){
 if(!net||!feed)return;
 const seen=new Set(),now=Date.now()/1000;
 for(const r of feed.trains||[]){
  if(r.hidden||!r.current||Date.now()-r.lastSeen>staleLimit)continue;
  const schedule=schedules.get(r.key);if(!schedule)continue;
  const {override,...baseSchedule}=schedule;
  const revision=JSON.stringify([baseSchedule,override?.model]);let a=active.get(r.key);
  if(!a||a.section!==r.current.section||a.type!==r.type||a.revision!==revision){
   const route=net.route(schedule);
   if(!route.visits.some(v=>v.index===r.current.index&&v.id===r.current.id))continue;
   const engine=new Ensemble(route,r.current.section,r.current,r.delay,r.type,now);
   a={engine,section:r.current.section,type:r.type,r,schedule,revision,correction:++correction};active.set(r.key,a);
  }else{if(a.engine.assimilate(r.current,r.delay,now))a.correction=++correction;a.r=r;}
  seen.add(r.key);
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
  positions.push({...p,key,correction:a.correction,no:r.no,day:r.day,type:r.type,delay:r.delay,sourceAt:r.sourceAt,lastSeen:r.lastSeen,anchor:r.current,origin:a.schedule.stops[0].id,dest:a.schedule.stops.at(-1).id,name:a.schedule.name,direction:a.schedule.direction});
 }
 postMessage({kind:'positions',positions,pending:pendingKeys.length,pendingKeys,invalid,active:active.size,scheduleRevision:feed.scheduleRevision,sourceAt:feed.sourceAt,fetchedAt:feed.fetchedAt,error:feed.error});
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
