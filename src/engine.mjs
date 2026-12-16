import { D0, TT } from './data.mjs';
export const stamp=s=>Date.parse(String(s).replace(' ','T')+'+08:00');
export const ORIGIN_MATCH_VERSION=2;
export function createEngine(saved=null,dayMode='auto'){
const D=structuredClone(D0);let history=new Map(),rawCount=0,summary='';
const norm=s=>String(s||'').replace(/臺/g,'台').replace(/捷運|站|\s/g,'');
const lineOf=n=>({'1':'R','2':'BL','3':'G','4':'O'})[String(n)[0]];
const idOf=(l,n)=>Object.keys(D.stations).find(i=>i.startsWith(l)&&norm(D.stations[i].name)===norm(n));
const nameOf=i=>D.stations[i]?.name.replace(/^台北車$/,'台北車站')||'—';
const typeOf=c=>{let n=parseInt(c);return !n?'未知':n>=501?'C381型':n>=401?'C371型(4系)':n>=301?'C371型(3系)':n>=201?'C341型':n>=101?'C321型':'C301型'};
function key(t){return t.line+':'+t.trainNo}
function seconds(s){let m=/^(\d+):(\d{2})$/.exec(s);return m&&+m[2]<60?+m[1]*60+ +m[2]:null}
function arrivalOffsets(r){let a=[0];for(let j=1;j<r.ids.length;j++){let prev=r.ids[j-1];a.push(a[j-1]+(j===1?0:(r.dwell[prev]||0))+r.times[prev+'>'+r.ids[j]])}return a}
for(const r of D.patterns)r.arr=arrivalOffsets(r);
function routeCandidates(l,dest,obs){return D.patterns.filter(r=>r.line===l&&r.dest===dest&&obs.every(o=>r.ids.includes(o.id)))}
// axis is scheduled seconds from route origin. For station A, arrival and departure are separate.
function phase(r,x){let ids=r.ids,a=r.arr;if(x<a[0])return {station:ids[0],state:'起站等待／倒數超出路線',x,fit:true};for(let j=0;j<ids.length-1;j++){let st=ids[j],end=ids[j+1],run=r.times[st+'>'+end],dep=a[j+1]-run;if(x<dep)return {station:st,next:end,state:'推估停站',x,fit:true,eta:a[j+1]-x};if(x<a[j+1])return {a:st,b:end,remaining:a[j+1]-x,run,state:'模型行駛',x,eta:a[j+1]-x}}return {station:ids.at(-1),state:'終點／等待新資料',x,fit:true}}
function parseRaw(j){if(!Array.isArray(j.getTrackInfo)||!Array.isArray(j.getCarWeightByInfoEx))throw Error('原始 API 格式不符');const cw=new Map(j.getCarWeightByInfoEx.map(c=>[c.TrainNumber,c])),groups=new Map();rawCount=j.getTrackInfo.length;for(const o of j.getTrackInfo){let l=lineOf(o.TrainNumber);if(!l)continue;let id=idOf(l,o.StationName),dest=idOf(l,o.DestinationName),ts=stamp(o.NowDateTime),sec=seconds(o.CountDown);let v={id,dest,ts,sec,raw:o};if(!groups.has(o.TrainNumber))groups.set(o.TrainNumber,[]);groups.get(o.TrainNumber).push(v)}let out=[],missing=[];for(const [no,all] of groups){let l=lineOf(no),c=cw.get(no),latest=Math.max(...all.map(o=>o.ts).filter(Number.isFinite)),obs=all.filter(o=>o.ts===latest&&o.id&&o.dest&&(o.sec!==null||o.raw.CountDown==='列車進站'));let destinations=[...new Set(obs.map(o=>o.dest))];if(destinations.length!==1){missing.push({no,car:c,reason:'目標站或目的地不一致／未識別'});continue}let dest=destinations[0],routes=routeCandidates(l,dest,obs);if(!routes.length){missing.push({no,car:c,reason:'無相容運行路線'});continue}let old=history.get(l+':'+no),carTime=c?stamp(c.utime):NaN;let ranked=[];for(const r of routes){let enter=obs.filter(o=>o.sec===null).sort((a,b)=>r.ids.indexOf(a.id)-r.ids.indexOf(b.id));let numeric=obs.filter(o=>o.sec!==null).sort((a,b)=>a.sec-b.sec);let anchor=enter[0]||numeric[0];if(!anchor)continue;let i=r.ids.indexOf(anchor.id);let x=r.arr[i]-(anchor.sec??4),p=phase(r,x);let errors=numeric.map(o=>r.arr[r.ids.indexOf(o.id)]-o.sec-x);let spread=errors.length?Math.max(...errors.map(Math.abs)):0;let score=spread+(x<0?Math.min(1000,-x):0)+(r.name.includes('補充')?5:0);let carId=c?.StationID;let ci=r.ids.indexOf(carId);if(c&&c.CID===(r.direction==='UP'?'2':'1')&&ci>=0&&latest-carTime<300000){let carX=r.arr[ci];if(x<carX-45)score+=Math.min(180,carX-x)*.5;}else if(c&&c.CID===(r.direction==='UP'?'2':'1')&&ci<0)score+=20; if(old&&old.route.name===r.name&&old.direction===r.direction&&old.destId===dest)score-=3; ranked.push({r,anchor,x,p,spread,score,enter,numeric})}ranked.sort((a,b)=>a.score-b.score);let q=ranked[0];if(!q){missing.push({no,car:c,reason:'沒有可用倒數'});continue}let alt=ranked[1],ambig=!!(alt&&Math.abs(alt.score-q.score)<10&&JSON.stringify([alt.p.station,alt.p.a,alt.p.b])!==JSON.stringify([q.p.station,q.p.a,q.p.b]));if(ambig){missing.push({no,car:c,reason:'分支／始發路線不明，可能區間不同'});continue}let route=q.r,dir=route.direction;let directionConflict=!!(c&&c.CID!==(dir==='UP'?'2':'1'));let t={line:l,trainNo:no,consist:c?.CN1||'—',carType:typeOf(c?.CN1),stationId:q.p.station||q.p.a,stationName:nameOf(q.p.station||q.p.a),direction:dir,destination:nameOf(dest),destId:dest,_time:latest,exactSource:'TrackInfo 原始',route,x:q.x,anchor:q.anchor,observations:obs,spread:q.spread,routeAmbiguous:ranked.length>1,enter:q.enter.length>0,directionConflict,carStation:c?.StationID,carTime,loads:c?[1,2,3,4,5,6].map(i=>+c['Cart'+i+'L']):null};out.push(t)}for(const [no,c] of cw)if(!groups.has(no))missing.push({no,car:c,reason:'本輪沒有具名 TrackInfo'});return {out,missing}}
const ttState=new Map();
const TTINDEX=new Map();
for(const g of TT.groups){let [rid,dir,dest,tag,ids,trips]=g;let k=[rid.split('-')[0],dir,dest,tag].join('|');let a=TTINDEX.get(k)||[];a.push({rid,dir,dest,tag,ids,trips});TTINDEX.set(k,a);}
const TTmedian=a=>{let b=[...a].sort((a,b)=>a-b),i=Math.floor(b.length/2);return b.length%2?b[i]:(b[i-1]+b[i])/2};
function ttDay(ts,l){let local=ts+8*3600000,mid=Math.floor(local/86400000)*86400000;if(local-mid<4*3600000)mid-=86400000;let day=new Date(mid).getUTCDay(),manual=dayMode;if(manual==='holiday')day=0;else if(manual==='weekday')day=1;else if(manual==='sat')day=6;return {base:mid-8*3600000,tag:day===0?(l==='R'?'週日':'假日'):day===6?(l==='R'?'週六':'假日'):'平日',day:new Date(mid).toISOString().slice(0,10)};}
function ttObserved(t){return t.observations.filter(o=>o.sec!==null&&Number.isFinite(o.ts)&&o.id!==t.destId).map(o=>({id:o.id,at:o.ts+1000*(o.sec+(t.route.dwell[o.id]||0))}));}
function ttDiff(c,obs){let del=[];for(let o of obs){let i=c.g.ids.indexOf(o.id),v=i<0?null:c.times[i];if(v!=null)del.push((o.at-c.day.base-v*60000)/1000);}if(!del.length)return null;let med=TTmedian(del),spread=Math.max(...del)-Math.min(...del);return {n:del.length,med,spread,score:Math.abs(med)+spread*1.5+(obs.length-del.length)*100};}
// Confirm a journey from an observed departure or its first usable multi-station snapshot.
// A departure event is inferred from a continuous crossing of the model's origin;
// neither a GPS reading nor an operator-assigned timetable trip ID is available.
const MAX_ORIGIN_GAP_MS=90000, SEED_WINDOW_MS=45000,
  SEED_MARGIN_MS=60000, MAX_SEQUENCE_LATENESS_MS=30*60000;
const FIRST_TRACK_MAX_OFFSET_SEC=60, FIRST_TRACK_MAX_SPREAD_SEC=75, FIRST_TRACK_MARGIN_SEC=60;
const originSequences=new Map(),claimedSchedules=new Map(),originScheduleCache=new Map();
let lastMatchSourceAt=0;
function originKey(t,day){return [day.day,day.tag,t.line,t.direction,t.destId,t.route.ids[0]].join('|');}
function originSchedule(t,day){
 let k=originKey(t,day);if(originScheduleCache.has(k))return originScheduleCache.get(k);
 let origin=t.route.ids[0],groups=TTINDEX.get([t.line,t.direction,t.destId,day.tag].join('|'))||[],out=[];
 for(let g of groups){
  for(let i=0;i<g.trips.length;i++){
   let times=g.trips[i],first=times.findIndex(Number.isFinite);
   // A timetable row that begins at a later station is not this route's origin.
   if(first<0||g.ids[first]!==origin)continue;
   let at=day.base+times[first]*60000,id=[day.day,day.tag,g.rid,g.dir,g.dest,i].join('|');
   out.push({g,times,day,id,origin,originAt:at});
  }
 }
 out.sort((a,b)=>a.originAt-b.originAt||a.id.localeCompare(b.id));
 originScheduleCache.set(k,out);return out;
}
function ttValid(s,t,day){
 if(!s||s.day!==day.day||s.tag!==day.tag||s.t.direction!==t.direction||s.t.destId!==t.destId||t._time<s.t._time||t._time>validUntil(s.t))return false;
 if(s.t.consist!=='—'&&t.consist!=='—'&&s.t.consist!==t.consist)return false;
 // Same number may be reused after the previous route ends; a genuine new origin
 // journey must not inherit the previous day's/previous run's lock.
 if(s.t.route.ids[0]===t.route.ids[0]&&s.t.x>s.t.route.arr.at(-1)-100&&t.x<90&&s.t.x-t.x>300)return false;
 return true;
}
function originCrossing(old,t,day){
 if(!old||old.locked||old.originDeparture||old.originAttempted)return null;
 let prev=old.t,r=t.route,origin=r.ids[0],gap=t._time-prev._time;
 if(gap<=0||gap>MAX_ORIGIN_GAP_MS||t.directionConflict||prev.directionConflict||
    prev.route.ids[0]!==origin||prev.route.name!==r.name||t.route.ids.length<2||
    !Number.isFinite(prev.x)||!Number.isFinite(t.x))return null;
 let p0=phase(prev.route,prev.x),p1=phase(r,t.x);
 // Must observe the train waiting at the origin AND then moving in its first
 // interval. Only seeing a train downstream, or one countdown, is insufficient.
 if(p0.station!==origin||p1.a!==origin||p1.b!==r.ids[1]||prev.x>=0||t.x<0||t.x-prev.x>gap/1000+45)return null;
 let at=Math.round(prev._time+gap*(-prev.x)/(t.x-prev.x));
 if(!Number.isFinite(at)||at<prev._time||at>t._time)return null;
 return {station:origin,at,lowerAt:prev._time,upperAt:t._time,key:originKey(t,day)};
}
function loseSequence(k){let seq=originSequences.get(k);if(seq)seq.trusted=false;}
function nextOriginCandidate(t,day,event){
 let candidates=originSchedule(t,day),seq=originSequences.get(event.key),originAt=event.at;
 if(!candidates.length)return null;
 let firstIndex=seq?candidates.findIndex(c=>c.id===seq.scheduleId):-1;
 // With continuous observed sequence use the next remaining published departure,
 // never hop to a later on-time slot to make the reported delay smaller.
 if(seq?.trusted&&firstIndex>=0&&originAt>seq.actualAt){
  let c=candidates[firstIndex+1];
  // Equal scheduled minutes have no uniquely observable order.
  if(c&&originAt<c.originAt-SEED_WINDOW_MS)return {extraCandidate:true};
  if(!c||claimedSchedules.has(c.id)||c.originAt===candidates[firstIndex].originAt||
    (candidates[firstIndex+2]?.originAt===c.originAt)||
    originAt-c.originAt>MAX_SEQUENCE_LATENESS_MS){loseSequence(event.key);return null;}
  return {c,method:'origin_sequence'};
 }
 // When mid-day tracking starts or there was a verified observation gap, only
 // seed a NEW journey with a unique close departure. This is inferred, not
 // a guaranteed operator trip ID. Never change a locked train's schedule.
 let eligible=candidates.filter((c,i)=>i>firstIndex&&!claimedSchedules.has(c.id))
    .map(c=>({c,err:Math.abs(c.originAt-originAt)}))
    .sort((a,b)=>a.err-b.err||a.c.originAt-b.c.originAt||a.c.id.localeCompare(b.c.id));
 let best=eligible[0],second=eligible[1];
 if(!best||best.err>SEED_WINDOW_MS||(second&&second.err-best.err<SEED_MARGIN_MS))return null;
 return {c:best.c,method:'origin_seed'};
}
function firstTrackingObservations(t){
 // A single station countdown cannot establish that a later timetable slot is this train.
 if(!Number.isFinite(t.x)||t.x<0||t.directionConflict)return [];
 const observations=new Map();
 for(const o of ttObserved(t)){
  if(t.route.ids.includes(o.id))observations.set(o.id,o);
 }
 return [...observations.values()];
}
function firstTrackingCandidate(t,day,observations){
 const candidates=[];
 for(const c of originSchedule(t,day)){
  const diff=ttDiff(c,observations);
  if(!diff||diff.n<2||diff.spread>FIRST_TRACK_MAX_SPREAD_SEC)continue;
  candidates.push({c,diff});
 }
 candidates.sort((a,b)=>a.diff.score-b.diff.score||a.c.id.localeCompare(b.c.id));
 const [best,second]=candidates;
 if(!best||Math.abs(best.diff.med)>FIRST_TRACK_MAX_OFFSET_SEC||
    (second&&second.diff.score-best.diff.score<FIRST_TRACK_MARGIN_SEC))return null;
 // Check claims after scoring so a previously claimed best match never promotes a weaker trip.
 return claimedSchedules.has(best.c.id)?null:best.c;
}
function lockSchedule(t,st,day,c,method){
 st.locked=c;
 st.method=method;
 claimedSchedules.set(c.id,{at:t._time,key:key(t)});
 t.schedule={status:'locked',c,delta:ttDiff(c,ttObserved(t)),day,
   matchVersion:ORIGIN_MATCH_VERSION,originDeparture:st.originDeparture,method};
}
function ttUpdate(list,retained=[],sourceAt){
 let active=new Set(list.map(key)),pending=[],firstTracking=[];
 // A globally missing observation interval breaks the sequence anchor, not the
 // identities of previously validated and still-active locked trains.
 if(lastMatchSourceAt&&sourceAt-lastMatchSourceAt>MAX_ORIGIN_GAP_MS)for(let seq of originSequences.values())seq.trusted=false;
 lastMatchSourceAt=Math.max(lastMatchSourceAt,sourceAt||0);
 for(let t of list){
  let k=key(t),day=ttDay(t._time,t.line),prior=ttState.get(k),old=ttValid(prior,t,day)?prior:null;
  let seqKey=originKey(t,day),event=originCrossing(old,t,day);
  // A newly seen train already downstream may represent a missed/cancelled origin
  // event, so do not blindly advance an anchored departure sequence across it.
  if(!old&&phase(t.route,t.x).station!==t.route.ids[0])loseSequence(seqKey);
  let lock=old?.matchVersion===ORIGIN_MATCH_VERSION?old.locked:null;
  let st={t,day:day.day,tag:day.tag,matchVersion:ORIGIN_MATCH_VERSION,locked:lock||null,
    originDeparture:old?.originDeparture||null,originAttempted:old?.originAttempted||false,
    method:old?.method||null,extraCandidate:old?.extraCandidate||false,
    firstTrackingAttempted:old?.firstTrackingAttempted||false,
    matchReason:old?.matchReason||null};
  ttState.set(k,st);
  if(st.locked){
    t.schedule={status:'locked',c:st.locked,delta:ttDiff(st.locked,ttObserved(t)),day,matchVersion:ORIGIN_MATCH_VERSION,originDeparture:st.originDeparture,method:st.method};
  }else{
    t.schedule={status:'none',c:null,day,matchVersion:ORIGIN_MATCH_VERSION,extraCandidate:st.extraCandidate,reason:st.matchReason||(t.x<0?'尚未發車':'等待足夠的首次追蹤資料')};
    if(event){
     st.originDeparture=event;
     st.originAttempted=true;
     pending.push({t,st,day,event});
    }else if(!st.firstTrackingAttempted&&!st.extraCandidate){
     const observations=firstTrackingObservations(t);
     if(observations.length>=2){
      st.firstTrackingAttempted=true;
      firstTracking.push({t,st,day,observations});
     }
    }
  }
 }
 pending.sort((a,b)=>a.event.at-b.event.at||key(a.t).localeCompare(key(b.t)));
 // Ambiguous order in one origin stream, with overlapping observation intervals,
 // cannot reliably determine which scheduled departure belongs to which vehicle.
 let ambiguous=new Set();
 for(let i=0;i<pending.length;i++)for(let j=i+1;j<pending.length;j++){
  let a=pending[i].event,b=pending[j].event;
  if(a.key===b.key&&a.upperAt>=b.lowerAt&&b.upperAt>=a.lowerAt){ambiguous.add(pending[i]);ambiguous.add(pending[j]);loseSequence(a.key);}
 }
 for(let z of pending){
  let {t,st,day,event}=z,result=ambiguous.has(z)?null:nextOriginCandidate(t,day,event);
  if(!result){loseSequence(event.key);t.schedule.reason=st.matchReason='已觀測始發，但班次未能唯一確認';continue;}
  if(result.extraCandidate){
   st.extraCandidate=true;
   t.schedule.extraCandidate=true;
   t.schedule.reason=st.matchReason='早於下一個相容表定班次，保留原發車順序';
   continue;
  }
  const c=result.c;
  lockSchedule(t,st,day,c,result.method);
  originSequences.set(event.key,{scheduleId:c.id,actualAt:event.at,trusted:true});
 }
 // Compare all first snapshots before claiming. Two trains proposing the same
 // timetable row are ambiguous, regardless of iteration order.
 const proposed=new Map();
 for(const attempt of firstTracking){
  const {t,st,day,observations}=attempt;
  const c=firstTrackingCandidate(t,day,observations);
  if(!c){
   t.schedule.reason=st.matchReason='首次追蹤與班表未能唯一配對';
   continue;
  }
  const claims=proposed.get(c.id)||[];
  claims.push({...attempt,c});
  proposed.set(c.id,claims);
 }
 for(const claims of proposed.values()){
  if(claims.length===1){
   const {t,st,day,c}=claims[0];
   lockSchedule(t,st,day,c,'first_tracking');
  }else{
   for(const {t,st} of claims)t.schedule.reason=st.matchReason='首次追蹤有多列車對應同一表定班次';
  }
 }
 // Legacy unverified locks must not survive even if an old train is being retained.
 for(let t of retained){
  if(t.schedule?.status==='locked'&&t.schedule?.matchVersion!==ORIGIN_MATCH_VERSION)t.schedule={status:'none',c:null,day:ttDay(t._time,t.line),matchVersion:ORIGIN_MATCH_VERSION,reason:'舊版配對已解除'};
 }
 for(let [k,st] of ttState){
  if(active.has(k))continue;
  if(retained.some(t=>key(t)===k))continue;
  if(sourceAt-st.t._time>300000)ttState.delete(k);
 }
 // Retain claims for the service day (including after the train terminates) so
 // a subsequent run cannot take that same published departure.
 let oldest=new Date(sourceAt+4*3600000-2*86400000).toISOString().slice(0,10);
 for(let [k] of originSequences)if(k.slice(0,10)<oldest)originSequences.delete(k);
 for(let [k] of claimedSchedules)if(k.slice(0,10)<oldest)claimedSchedules.delete(k);
 for(let [k] of originScheduleCache)if(k.slice(0,10)<oldest)originScheduleCache.delete(k);
 let locked=list.filter(t=>t.schedule?.status==='locked').length;
 summary='班次已確認 '+locked+'／'+list.length+' 列｜未確認 '+(list.length-locked)+' 列｜TDX '+TT.sourceUpdateTime.slice(0,10)+' v'+TT.version;
}

function validUntil(t){let s=t.schedule;let end=t._time+Math.max(0,t.route.arr.at(-1)-t.x)*1000+120000;if(s?.status==='locked'){let last=s.c.times.findLast(v=>v!=null);if(last!=null)end=Math.max(end,s.c.day.base+last*60000+(s.delta?.med||0)*1000+120000);return Math.min(t._time+7200000,end);}return t._time+180000;}
function compact(v){return JSON.parse(JSON.stringify(v,(k,x)=>k==='trips'?undefined:x));}
if(saved){
  const verified=saved.matchVersion===ORIGIN_MATCH_VERSION;
  if(verified){
    for(const [k,v] of saved.states||[])if(v.matchVersion===ORIGIN_MATCH_VERSION)ttState.set(k,v);
    for(const [k,v] of saved.originSequences||[])originSequences.set(k,v);
    for(const [k,v] of saved.claimedSchedules||[])claimedSchedules.set(k,v);
    lastMatchSourceAt=Number(saved.lastMatchSourceAt)||0;
  }
  history=new Map((saved.tracking||[]).map(t=>{
    if(!verified||t.schedule?.status==='locked'&&t.schedule?.matchVersion!==ORIGIN_MATCH_VERSION)t={...t,schedule:{status:'none',c:null,day:ttDay(t._time,t.line),matchVersion:ORIGIN_MATCH_VERSION,reason:'等待新版始發配對'}};
    return [key(t),t];
  }));
  // The last raw observation of an old deployment may still be used to observe
  // a new origin departure crossing, but its guessed timetable is never trusted.
  if(!verified)for(let [k,t] of history){let day=ttDay(t._time,t.line);ttState.set(k,{t,day:day.day,tag:day.tag,matchVersion:ORIGIN_MATCH_VERSION,locked:null,originDeparture:null,originAttempted:false,method:null});}
}
return {update(raw,sourceAt){let j=parseRaw(raw);let old=history;let fresh=j.out.filter(t=>t._time>=(old.get(key(t))?._time??0)&&sourceAt-t._time<=45000);let newKeys=new Set(fresh.map(key));let cars=new Map(raw.getCarWeightByInfoEx.map(c=>[c.TrainNumber,c]));let retained=[];for(let [k,t] of old){if(newKeys.has(k)||sourceAt>validUntil(t))continue;let c=cars.get(t.trainNo);if(c&&stamp(c.utime)>t._time&&((t.consist!=='—'&&c.CN1!==t.consist)||c.CID!==(t.direction==='UP'?'2':'1'))){ttState.delete(k);continue;}retained.push(t);}ttUpdate(fresh,retained,sourceAt);history=new Map([...fresh,...retained].map(t=>[key(t),t]));return {tracking:compact([...history.values()]),states:compact([...ttState]),summary,located:fresh.length,retained:retained.length,matchVersion:ORIGIN_MATCH_VERSION,lastMatchSourceAt,originSequences:compact([...originSequences]),claimedSchedules:compact([...claimedSchedules])};}};
}
