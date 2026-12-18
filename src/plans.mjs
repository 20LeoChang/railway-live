import {consistKey} from './corner.mjs';
import {brRun,brDwell,circularRun222,circularDwell222,circularTripTables222,circularSkipped222,yUpStops,yDownStops,yUpBlocks,yDownBlocks} from './north-data.mjs';
const finite=Number.isFinite;
const norm=s=>String(s||'').replace(/臺/g,'台').replace(/捷運|站|\s/g,'').replace(/^台北車$/,'台北車');
const dayAt=t=>Math.floor((t+5*3600000)/86400000)*86400000-8*3600000;
const range=(n,start,prefix)=>Array.from({length:n},(_,i)=>prefix+String(i+start).padStart(2,'0'));
export const BR=range(24,1,'BR');
const Y=range(14,7,'Y');
const order=(ids,dir)=>dir==='UP'?[...ids]:[...ids].reverse();
const yd=id=>circularDwell222[id]||0;
// A fixed baseline is separate from the live prediction. Preserve all supplied
// official minutes; incompatible anchors are explicitly flagged, not rewritten.
export function buildPlan(ids,anchors,run,dwell,{pastBefore=0,formal=false}={}){
 const rows=ids.map((id,i)=>({id,arr:anchors[i]?.arr??null,dep:anchors[i]?.dep??null,source:anchors[i]?.source||null,starred:!!anchors[i]?.starred}));
 const first=rows.findIndex(r=>finite(r.arr)||finite(r.dep));
 if(first<0)return rows;
 for(let i=first;i<rows.length;i++){
  const r=rows[i],prev=rows[i-1],dt=dwell(i)*1000,travel=i?run(i-1)*1000:NaN;
  if(!finite(r.arr)&&finite(r.dep))r.arr=r.dep-dt;
  if(!finite(r.arr)&&finite(prev?.dep)&&finite(travel)&&travel>0){r.arr=prev.dep+travel;r.source='nominal';}
  if(!finite(r.dep)&&finite(r.arr))r.dep=r.arr+dt;
  if(i>first&&finite(prev?.dep)&&finite(r.arr)&&r.arr<prev.dep){r.conflict=true;if(!formal&&finite(travel)&&travel>0){r.arr=prev.dep+travel;r.dep=r.arr+dt;r.source='nominal';r.starred=false;}}
 }
 // Only formal schedules can fill a pre-anchor history. For an inferred
 // timetable the unobserved past remains blank.
 for(let i=first-1;i>=pastBefore;i--){
  if(!formal)break;
  const travel=run(i)*1000;
  if(!finite(rows[i+1].arr)||!finite(travel)||travel<=0)continue;
  rows[i].dep=rows[i+1].arr-travel;rows[i].arr=rows[i].dep-dwell(i)*1000;rows[i].source='nominal';
 }
 rows[0].arr=null;rows.at(-1).dep=null;
 return rows;
}
function stationAnchors(ids,pages,key,dir,dest,now,minIndex){
 return ids.map((id,i)=>{
  if(i<minIndex||!key)return null;
  const p=pages?.[id];
  if(!finite(p?.sourceAt)||now-p.sourceAt>45000||p.sourceAt>now+5000)return null;
  const hits=(p.data||[]).filter(a=>a.key===key&&a.direction===dir&&(a.destination&&dest&&norm(a.destination)===norm(dest)));
  if(hits.length!==1)return null;
  const e=hits[0].eta,at=(e?.minAt+e?.maxAt)/2;
  return finite(at)&&at>=now-60000&&at<=now+3600000?{arr:at,dep:at,starred:!!e.starred,source:'station'}:null;
 });
}
function planRecord(old,identity,ids,anchors,run,dwell,now,formalId=null,metadata={}){
 if(old?.identity===identity&&old.ids.join()===ids.join()&&(!formalId||old.formalId===formalId)&&!(!old.formalId&&old.rows.every(r=>!r.source||r.source==='nominal')&&anchors.some(r=>r&&r.source!=='nominal')))return old;
 const rows=buildPlan(ids,anchors,run,dwell,{formal:!!formalId});
 if(!rows.some(r=>finite(r.arr)||finite(r.dep)))return old?.identity===identity?old:null;
 return {identity,ids,formalId,created:now,rows,...metadata};
}
export function highPlans(tracking,ledger,old={},pages={},now,ready=true){
 const result={};
 for(const t of tracking){
  const k=t.line+':'+t.trainNo,r=t.route,j=ledger[k];
  if(!r?.ids?.length||!j)continue;
  const ids=r.ids,identity=j.tripId,prior=old[k],c=t.schedule?.status==='locked'?t.schedule.c:null;
  const dwell=i=>i===0||i===ids.length-1?0:r.dwell[ids[i]]||0;
  const run=i=>r.times[ids[i]+'>'+ids[i+1]];
  const next=r.arr.findIndex(x=>x>=t.x);const min=next<0?ids.length-1:next;
  let anchors,formalId=null;
  if(c&&c.g?.ids&&c.day){
   anchors=ids.map((id,i)=>{const m=c.times[c.g.ids.indexOf(id)];return finite(m)?{dep:c.day.base+m*60000,source:'schedule'}:null;});
   if(anchors.some(Boolean))formalId=c.id;
  }
  if(!formalId){
   
   anchors=stationAnchors(ids,pages,consistKey(t.consist),t.direction,t.destination,now,min);
   for(const o of t.observations||[]){const i=ids.indexOf(o.id);if(i>=min&&!anchors[i]&&finite(o.sec)&&finite(o.ts)&&now-o.ts<=45000){const at=o.ts+o.sec*1000;anchors[i]={arr:at,dep:at,source:'station-seconds'};}}
   if(!anchors.some(Boolean)&&finite(t._time)&&finite(t.x)){const at=t._time+Math.max(0,r.arr[min]-t.x)*1000;anchors[min]={arr:at,dep:at+dwell(min)*1000,source:'nominal'};}
  }
  const p=planRecord(prior,identity,ids,anchors,run,dwell,now,formalId);if(p)result[k]=p;
 }
 return result;
}
const yTrackIndex=new Map();
for(const direction of ['UP','DOWN']){
 const ids=order(Y,direction),stops=direction==='UP'?yUpStops:[...yDownStops].reverse(),blocks=direction==='UP'?yUpBlocks:yDownBlocks;
 for(let i=0;i<ids.length;i++){
  yTrackIndex.set(direction+'|'+stops[i],{station:ids[i],kind:'station',rank:i*100});
  blocks[i]?.forEach((v,j)=>yTrackIndex.set(direction+'|'+v,{station:ids[i+1],from:ids[i],kind:'segment',rank:i*100+100*(j+1)/(blocks[i].length+1)}));
 }
}
function yETA(raw,direction,station,now){
 const candidates=(raw?.data||[]).filter(a=>a.SID===station&&+a.PDir===(direction==='UP'?1:2));
 if(candidates.length!==1||!finite(raw.at)||now-raw.at>45000)return null;
 const a=candidates[0],sec=Number(a.seconds),m=/^(\d\d):(\d\d):(\d\d)$/.exec(a.Estimated_Arrivaltime||'');
 if(!m||a.Estimated_Arrivaltime==='00:00:00'||a.seconds==null||a.seconds===''||sec<=0||sec>3600)return null;
 const local=new Date(raw.at+8*3600000),tod=local.getUTCHours()*3600+local.getUTCMinutes()*60+local.getUTCSeconds();
 const delta=((+m[1]*3600+ +m[2]*60+ +m[3]-tod+43200+86400)%86400)-43200;
 return Math.abs(delta-sec)<=30?raw.at+sec*1000:null;
}
function yRef(plan,ids,type,dir,id){
 const direct=plan.departures[id];if(finite(direct))return direct*60;
 const i=ids.indexOf(id),excluded=circularSkipped222[type][dir];
 if(i!==ids.length-1&&!excluded.includes(id))return null;
 const known=ids.map((s,j)=>finite(plan.departures[s])?j:-1).filter(j=>j>=0);
 if(!known.length)return null;
 const j=known.reduce((a,b)=>Math.abs(b-i)<Math.abs(a-i)?b:a);
 let v=plan.departures[ids[j]]*60;
 for(let k=Math.min(i,j);k<=Math.max(i,j);k++)if(k!==j&&k!==ids.length-1&&!excluded.includes(ids[k]))return null;
 for(let k=Math.min(i,j);k<Math.max(i,j);k++)v+=(i>j?1:-1)*(circularRun222[ids[k]+'>'+ids[k+1]]+yd(ids[k+1]));
 return v;
}
export function northPlans(official,previous={},now,dayMode='auto',ready=true){
 const states={...previous},live={};
 const set=(id,dir,dest,position,ts)=>{
  let old=states[id];
  const reset=!old||old.version!==224||old.dir!==dir||old.dest!==dest||ts-old.ts>7200000||(old.position?.rank>position.rank+100&&position.rank<100);
  let r=reset?{version:224,identity:id+'|'+dir+'|'+ts,dir,dest,arrivals:{},departures:{},ts,position}:old;
  if(ts>r.ts){
   if(ts-r.ts<=45000){const at=Math.round((ts+r.ts)/2),p=r.position;
    if(p.kind==='station'&&position.kind==='segment'&&p.station===position.from)r.departures[p.station]??=at;
    if(p.kind==='segment'&&position.kind==='station'&&p.station===position.station)r.arrivals[p.station]??=at;
   }
   r.ts=ts;r.position=position;
  }
  states[id]=r;live[id]=r;return r;
 };
 const br=official.br;
 if(finite(br?.sourceAt)&&now-br.sourceAt<=45000)for(const t of br.data||[]){
  if(!t.key||!BR.includes(t.from)||!['UP','DOWN'].includes(t.direction))continue;
  const ids=order(BR,t.direction),i=ids.indexOf(t.from),id='BR:'+t.key;
  const r=set(id,t.direction,t.destination,{kind:t.to?'segment':'station',station:t.to||t.from,from:t.from,rank:i*100+(t.to?50:0)},br.sourceAt);
  
  const anchors=stationAnchors(ids,official.brStations,t.key,t.direction,t.destination,now,i+(t.to?1:0));
  if(!anchors.some(Boolean)&&finite(t.eta?.minAt)&&ids.indexOf(t.eta.station)>=i+(t.to?1:0)&&(t.eta.minAt+t.eta.maxAt)/2>=now-60000){const at=(t.eta.minAt+t.eta.maxAt)/2;anchors[ids.indexOf(t.eta.station)]={arr:at,dep:at,source:'station',starred:t.eta.starred};}
  if(!anchors.some(Boolean)&&r.plan&&r.plan.rows.some(row=>row.source==='station'&&finite(row.arr)&&row.arr>=now&&ids.indexOf(row.id)>=i+(t.to?1:0))&&now-r.plan.created<=45000)continue;
  if(!anchors.some(Boolean)){const j=t.to?i+1:i,at=br.sourceAt+(t.to?brRun[Math.min(+t.from.slice(2),+t.to.slice(2))-1]*500:0);anchors[j]={arr:at,dep:at+(brDwell[+ids[j].slice(2)-1]||0)*1000,source:'nominal'};}
  const fresh=planRecord(null,r.identity,ids,anchors,j=>brRun[Math.min(+ids[j].slice(2),+ids[j+1].slice(2))-1],j=>brDwell[+ids[j].slice(2)-1]||0,now);
  if(fresh){for(const row of fresh.rows){if(finite(r.arrivals[row.id]))row.arr=r.arrivals[row.id];if(finite(r.departures[row.id]))row.dep=r.departures[row.id];}r.plan=fresh;}
 }
 const track=official.track, ts=track?.at, candidates=[];
 if(finite(ts)&&now-ts<=45000)for(const t of track.data||[]){
  if(![1,2].includes(+t.trainDirection))continue;
  const dir=+t.trainDirection===1?'UP':'DOWN',position=yTrackIndex.get(dir+'|'+t.occupiedTrackId1);
  if(!position)continue;
  const id='north:Y:'+t.trainSetId,ids=order(Y,dir),r=set(id,dir,ids.at(-1),position,ts);
  candidates.push({id,ids,r});
 }
 const base=dayAt(now),weekday=new Date(base+8*3600000).getUTCDay(),type=dayMode==='holiday'||dayMode==='weekday'?dayMode:[0,6].includes(weekday)?'holiday':'weekday';
 const used=new Set(Object.values(states).filter(s=>s.version===224&&s.plan?.formalId&&s.plan.formalId.startsWith(base+'|')).map(s=>s.plan.formalId));
 const pending=[];
 // Station ETA does not carry a train ID. Assign to nearest compatible
 // approaching consist in track order, rejecting ambiguous occupied platforms.
 for(const dir of ['UP','DOWN']){
  const group=candidates.filter(c=>c.r.dir===dir),ids=order(Y,dir);
  const unknown=(track?.data||[]).some(t=>(+t.trainDirection===1?'UP':'DOWN')===dir&&!yTrackIndex.has(dir+'|'+t.occupiedTrackId1));
  if(unknown)continue;
  for(let i=1;i<ids.length;i++){
   const at=yETA(official.eta,dir,ids[i],now);
   if(!finite(at)||at<now-1000||Math.abs(official.eta.at-ts)>25000)continue;
   const near=group.filter(x=>x.r.position.rank<i*100).sort((a,b)=>b.r.position.rank-a.r.position.rank);
   if(!near.length||near[0].r.position.rank===near[1]?.r.position.rank||group.some(x=>x.r.position.rank===i*100))continue;
   const c=near[0],p=c.r.position,j=ids.indexOf(p.station);
   if(p.kind==='station'&&j>=i||j>i)continue;
   const nextIndex=p.kind==='station'?j+1:j;
   let extra=0;
   for(let k=nextIndex;k<i;k++)extra+=yd(ids[k])+circularRun222[ids[k]+'>'+ids[k+1]];
   const eta=at-extra*1000,run=circularRun222[(p.kind==='station'?p.station:p.from)+'>'+ids[nextIndex]];
   if(!finite(run)||eta<ts-5000||eta-ts>(run+(p.kind==='station'?yd(p.station)+180:20))*1000)continue;
   const departureAt=p.kind==='station'?eta-run*1000:null;
   if(p.kind==='station'&&departureAt<Math.max(ts-15000,(c.r.arrivals[p.station]??-Infinity)+yd(p.station)*1000-15000))continue;
   if(!c.eta||i-nextIndex<c.eta.stationsAhead)c.eta={at:eta,sourceAt:official.eta.at,station:ids[nextIndex],observedStation:ids[i],stationsAhead:i-nextIndex,departureAt};
  }
 }
 for(const c of candidates){
  const {id,ids,r}=c,p=r.position,i=ids.indexOf(p.station);
  r.eta=c.eta??null;
  const ev=[...Object.entries(r.departures).map(([id,at])=>({id,at,kind:'dep',weight:1})),...Object.entries(r.arrivals).filter(([id])=>!finite(r.departures[id])).map(([id,at])=>({id,at,kind:'arr',weight:.9}))];
  if(c.eta)ev.push({id:c.eta.station,at:c.eta.at,kind:'eta',weight:c.eta.stationsAhead?.35:.65});
  if(!r.plan?.formalId){
   const anchors=ids.map(()=>null),at=(p.kind==='segment'?c.eta?.at:null)??ts+(p.kind==='segment'?(circularRun222[p.from+'>'+p.station]||0)*.5*1000:0);
   anchors[i]={arr:r.arrivals[p.station]??Math.min(at,c.eta?.departureAt??at),dep:c.eta?.departureAt??at+yd(ids[i])*1000,source:p.kind==='segment'&&c.eta?'station-seconds':'nominal'};
   if(p.kind==='station'&&c.eta)anchors[i+1]={arr:c.eta.at,dep:c.eta.at+yd(ids[i+1])*1000,source:'station-seconds'};
   r.plan=planRecord(null,r.identity,ids,anchors,j=>circularRun222[ids[j]+'>'+ids[j+1]],j=>yd(ids[j]),now);
   for(const row of r.plan.rows){if(finite(r.arrivals[row.id]))row.arr=r.arrivals[row.id];if(finite(r.departures[row.id]))row.dep=r.departures[row.id];}
  }
  if(r.plan?.formalId)continue;
  const obs=ev.filter(e=>e.kind!=='eta'&&!circularSkipped222[type][r.dir].includes(e.id)),origin=obs.some(e=>e.kind==='dep'&&e.id===ids[0]);
  if(!origin&&new Set(obs.map(e=>e.id)).size<2){r.reason='尚無足夠到離站紀錄';continue;}
  const scores=[];
  for(const plan of circularTripTables222[type][r.dir]){
   const evidence=ev.filter(e=>!circularSkipped222[type][r.dir].includes(e.id));
   const vals=evidence.map(e=>{const v=yRef(plan,ids,type,r.dir,e.id);return finite(v)?{...e,delta:(e.at-base)/1000-v+(e.kind==='dep'?0:yd(e.id))}:null;}).filter(Boolean);
   if(vals.length!==evidence.length)continue;
   const ds=vals.filter(e=>e.kind!=='eta').map(e=>e.delta),score=vals.reduce((a,e)=>a+Math.abs(e.delta)*e.weight,0)/vals.reduce((a,e)=>a+e.weight,0);
   if(score<=110&&Math.max(...ds)-Math.min(...ds)<=100&&(!origin||Math.abs(vals.find(e=>e.id===ids[0]&&e.kind==='dep')?.delta)<=90))scores.push({plan,score,key:base+'|'+type+'|'+r.dir+'|'+plan.id});
  }
  scores.sort((a,b)=>a.score-b.score);
  if(scores.length)pending.push({r,ids,scores});else r.reason='表定時間與觀測不相容';
 }
 // Preserve ordering, one-to-one, and allow unmatched trains. A contested
 // best candidate is not reassigned purely because it was already claimed.
 for(const dir of ['UP','DOWN']){
  const group=pending.filter(x=>x.r.dir===dir).sort((a,b)=>b.r.position.rank-a.r.position.rank);
  let last=-Infinity;
  for(const x of group){
   const {r,ids,scores}=x,best=scores[0],first=Math.min(...Object.values(best.plan.departures));
   if(used.has(best.key)||first<last||group.some(q=>q!==x&&q.scores[0].key===best.key&&Math.abs(q.scores[0].score-best.score)<18)||(scores[1]?.score??Infinity)-best.score<35){r.reason='候選班次重疊或順序不明';continue;}
   const anchors=ids.map(id=>finite(best.plan.departures[id])?{dep:base+best.plan.departures[id]*60000,source:'schedule'}:null);
   r.plan=planRecord(r.plan,r.identity,ids,anchors,i=>circularRun222[ids[i]+'>'+ids[i+1]],i=>yd(ids[i]),now,best.key);used.add(best.key);last=first;r.reason=null;
  }
 }
 for(const [id,r] of Object.entries(states))if(now-r.ts>7200000)delete states[id];
 return {states,live:Object.fromEntries(Object.entries(live).map(([id,r])=>[id,{plan:r.plan??null,arrivals:r.arrivals,departures:r.departures,identity:r.identity,eta:r.eta??null,reason:r.reason??null}]))};
}
