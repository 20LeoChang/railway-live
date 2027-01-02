import { D0, TT } from './data.mjs';
import {cornerUnique,consistKey} from './corner.mjs';
export const stamp=s=>Date.parse(String(s).replace(' ','T')+'+08:00');
export const ORIGIN_MATCH_VERSION=4;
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
// 區間車和全程車的終點相同。倒數比「區間車起點開到該站」還長時，代表車還在起點待發；
// 沒有列車真的在該起點上游的證據時，不可改配全程（或象山）路線倒推出一台在跑的車。
function routeAllowed(r,obs,car,at,old,from){
 const waiting=D.patterns.filter(s=>s.line===r.line&&s.direction===r.direction&&s.dest===r.dest&&
  r.ids.indexOf(s.ids[0])>0&&obs.length&&obs.every(o=>s.ids.includes(o.id)&&s.arr[s.ids.indexOf(o.id)]-(o.sec??4)<0));
 if(!waiting.length)return true;
 const upstream=r.ids.slice(0,Math.min(...waiting.map(s=>r.ids.indexOf(s.ids[0])))),up=r.direction==='UP'?'2':'1';
 return upstream.includes(from)||
  !!car&&car.CID===up&&upstream.includes(car.StationID)&&Math.abs(at-stamp(car.utime))<=120000||
  old?.route.name===r.name&&old.direction===r.direction&&old.destId===r.dest;
}
function routeCandidates(l,dest,obs){return D.patterns.filter(r=>r.line===l&&r.dest===dest&&obs.every(o=>r.ids.includes(o.id)))}
// axis is scheduled seconds from route origin. For station A, arrival and departure are separate.
function phase(r,x){let ids=r.ids,a=r.arr;if(x<a[0])return {station:ids[0],state:'起站等待／倒數超出路線',x,fit:true};for(let j=0;j<ids.length-1;j++){let st=ids[j],end=ids[j+1],run=r.times[st+'>'+end],dep=a[j+1]-run;if(x<dep)return {station:st,next:end,state:'推估停站',x,fit:true,eta:a[j+1]-x};if(x<a[j+1])return {a:st,b:end,remaining:a[j+1]-x,run,state:'模型行駛',x,eta:a[j+1]-x}}return {station:ids.at(-1),state:'終點／等待新資料',x,fit:true}}
function parseRaw(j){if(!Array.isArray(j.getTrackInfo)||!Array.isArray(j.getCarWeightByInfoEx))throw Error('原始 API 格式不符');const cw=new Map(j.getCarWeightByInfoEx.map(c=>[c.TrainNumber,c])),groups=new Map();rawCount=j.getTrackInfo.length;for(const o of j.getTrackInfo){let l=lineOf(o.TrainNumber);if(!l)continue;let id=idOf(l,o.StationName),dest=idOf(l,o.DestinationName),ts=stamp(o.NowDateTime),sec=seconds(o.CountDown);let v={id,dest,ts,sec,raw:o};if(!groups.has(o.TrainNumber))groups.set(o.TrainNumber,[]);groups.get(o.TrainNumber).push(v)}let out=[],missing=[];for(const [no,all] of groups){let l=lineOf(no),c=cw.get(no),latest=Math.max(...all.map(o=>o.ts).filter(Number.isFinite)),obs=all.filter(o=>o.ts===latest&&o.id&&o.dest&&(o.sec!==null||o.raw.CountDown==='列車進站'));let destinations=[...new Set(obs.map(o=>o.dest))];if(destinations.length!==1){missing.push({no,car:c,reason:'目標站或目的地不一致／未識別'});continue}let dest=destinations[0],old0=history.get(l+':'+no),routes=routeCandidates(l,dest,obs).filter(r=>routeAllowed(r,obs,c,latest,old0));if(!routes.length){missing.push({no,car:c,reason:'無相容運行路線'});continue}let old=history.get(l+':'+no),carTime=c?stamp(c.utime):NaN;let ranked=[];for(const r of routes){let enter=obs.filter(o=>o.sec===null).sort((a,b)=>r.ids.indexOf(a.id)-r.ids.indexOf(b.id));let numeric=obs.filter(o=>o.sec!==null).sort((a,b)=>a.sec-b.sec);let anchor=enter[0]||numeric[0];if(!anchor)continue;let i=r.ids.indexOf(anchor.id);let x=r.arr[i]-(anchor.sec??4),p=phase(r,x);let errors=numeric.map(o=>r.arr[r.ids.indexOf(o.id)]-o.sec-x);let spread=errors.length?Math.max(...errors.map(Math.abs)):0;let score=spread+(x<0?Math.min(1000,-x):0)+(r.name.includes('補充')?5:0);let carId=c?.StationID;let ci=r.ids.indexOf(carId);if(c&&c.CID===(r.direction==='UP'?'2':'1')&&ci>=0&&Math.abs(latest-carTime)<=120000){let carX=r.arr[ci];if(x<carX-45)score+=Math.min(180,carX-x)*.5;}else if(c&&Math.abs(latest-carTime)<=120000&&c.CID===(r.direction==='UP'?'2':'1')&&ci<0)score+=20; if(old&&old.route.name===r.name&&old.direction===r.direction&&old.destId===dest)score-=3; ranked.push({r,anchor,x,p,spread,score,enter,numeric})}ranked.sort((a,b)=>a.score-b.score);let q=ranked[0];if(!q){missing.push({no,car:c,reason:'沒有可用倒數'});continue}let alt=ranked[1],ambig=!!(alt&&Math.abs(alt.score-q.score)<10&&JSON.stringify([alt.p.station,alt.p.a,alt.p.b])!==JSON.stringify([q.p.station,q.p.a,q.p.b]));if(ambig){missing.push({no,car:c,reason:'分支／始發路線不明，可能區間不同'});continue}let route=q.r,dir=route.direction;let directionConflict=!!(c&&Math.abs(latest-carTime)<=45000&&c.CID!==(dir==='UP'?'2':'1'));let t={line:l,trainNo:no,consist:c?.CN1||'—',carType:typeOf(c?.CN1),stationId:q.p.station||q.p.a,stationName:nameOf(q.p.station||q.p.a),direction:dir,destination:nameOf(dest),destId:dest,_time:latest,exactSource:'TrackInfo 原始',route,x:q.x,anchor:q.anchor,observations:obs,spread:q.spread,routeAmbiguous:ranked.length>1,enter:q.enter.length>0,directionConflict,carStation:c?.StationID,carTime,loads:c?[1,2,3,4,5,6].map(i=>+c['Cart'+i+'L']):null};out.push(t)}for(const [no,c] of cw)if(!groups.has(no))missing.push({no,car:c,reason:'本輪沒有具名 TrackInfo'});return {out,missing}}
// Link physical consist to a train number only through a unique, recent car report.
// A minute-level arrival is an interval, never substituted for a seconds countdown.
const originWait=new Map(saved?.originWait||[]), originReservations=new Map(saved?.originReservations||[]);
function fuseCorner(raw, parsed, sourceAt, pages){
 const corners=cornerUnique(pages,sourceAt).filter(c=>c.line!=='BR');
 const cars=raw.getCarWeightByInfoEx.filter(c=>lineOf(c.TrainNumber)&&consistKey(c.CN1)&&
    sourceAt-stamp(c.utime)<=120000&&stamp(c.utime)<=sourceAt+15000);
 const current=new Map(parsed.out.map(t=>[key(t),t]));
 const reports=[];
 for(const c of corners){
  const links=cars.filter(a=>lineOf(a.TrainNumber)===c.line&&consistKey(a.CN1)===c.key&&String(a.CID)===(c.direction==='UP'?'2':'1'));
  if(links.length!==1)continue;
  const car=links[0],no=String(car.TrainNumber),k=c.line+':'+no;
  if(cars.filter(a=>String(a.TrainNumber)===no).length!==1)continue;
  const dest=idOf(c.line,c.destination);
  if(!dest)continue;
  const delta=(sourceAt-c.sourceAt)/1000;
  const choices=[];
  for(const r of D.patterns.filter(r=>r.line===c.line&&r.direction===c.direction&&r.dest===dest)){
   if(!c.from){
    const existing=current.get(k),ei=r.ids.indexOf(c.eta?.station);
    if(!existing||existing.route.name!==r.name||ei<0||!Number.isFinite(c.eta?.minAt))continue;
    const x=existing.x+(sourceAt-existing._time)/1000;
    const predicted=sourceAt+(r.arr[ei]-x)*1000;
    if(predicted>=c.eta.minAt&&predicted<=c.eta.maxAt)choices.push({r,lo:x-10,hi:x+10});
    continue;
   }
   if(!routeAllowed(r,current.get(k)?.observations||[],car,sourceAt,history.get(k),c.from))continue;
   const i=r.ids.indexOf(c.from);
   if(i<0||(c.to&&r.ids[i+1]!==c.to))continue;
   let lo,hi;
   if(c.to){lo=r.arr[i+1]-r.times[c.from+'>'+c.to];hi=r.arr[i+1]-.001;}
   else {lo=i===0?-120:r.arr[i];hi=i===r.ids.length-1?r.arr[i]:r.arr[i]+(i===0?0:(r.dwell[c.from]||0))-.001;}
   // Transport the observation interval to the raw snapshot time with tolerance.
   lo+=Math.min(0,delta)-10;hi+=Math.max(0,delta)+10;
   if(c.eta&&Number.isFinite(c.eta.minAt)){
    const ei=r.ids.indexOf(c.eta.station);
    if(ei>=i){
     const a=r.arr[ei]-(c.eta.maxAt-sourceAt)/1000,b=r.arr[ei]-(c.eta.minAt-sourceAt)/1000;
     if(Math.max(a,lo)<=Math.min(b,hi)){lo=Math.max(a,lo);hi=Math.min(b,hi);}
     else continue;
    }
   }
   choices.push({r,lo,hi});
  }
  if(choices.length)reports.push({c,car,no,k,dest,choices});
 }
 // Match anonymous rows only when exactly one observed physical train and one
 // route-compatible interval can explain that station countdown.
 const additions=new Map();
 for(const o of raw.getTrackInfo){
  if(o.TrainNumber)continue;
  const sec=seconds(o.CountDown),ts=stamp(o.NowDateTime);
  if(sec===null||Math.abs(ts-sourceAt)>15000)continue;
  if(raw.getTrackInfo.some(a=>a.TrainNumber&&norm(a.StationName)===norm(o.StationName)&&
      norm(a.DestinationName)===norm(o.DestinationName)&&seconds(a.CountDown)!==null&&
      Math.abs(stamp(a.NowDateTime)+seconds(a.CountDown)*1000-ts-sec*1000)<=10000))continue;
  const options=[];
  for(const z of reports){
   if(!z.c.from)continue;
   const id=idOf(z.c.line,o.StationName);
   if(!id||idOf(z.c.line,o.DestinationName)!==z.dest)continue;
   if(z.c.eta?.station===id&&Number.isFinite(z.c.eta.minAt)&&
      (ts+sec*1000<z.c.eta.minAt||ts+sec*1000>z.c.eta.maxAt))continue;
   const fits=z.choices.filter(({r,lo,hi})=>{
    const i=r.ids.indexOf(id),from=r.ids.indexOf(z.c.from);
    if(i<from||i<0)return false;
    const x=r.arr[i]-sec+(sourceAt-ts)/1000;
    return x>=lo-8&&x<=hi+8;
   });
   if(fits.length)options.push({z,id,ts,sec,raw:o,dest:z.dest});
  }
  if(options.length!==1)continue;
  const v=options[0],known=current.get(v.z.k);
  // A named observation at this station/destination is not a second train.
  if(known?.observations.some(a=>a.id===v.id))continue;
  const arr=additions.get(v.z.k)||[];
  arr.push({id:v.id,ts:v.ts,sec:v.sec,raw:v.raw,dest:v.dest,anonymous:true});
  additions.set(v.z.k,arr);
 }
 for(const z of reports){
  const {c,car,no,k,dest,choices}=z;
  const existing=current.get(k),old=history.get(k);
  if(existing&&(existing.destId!==dest||existing.direction!==c.direction))continue;
  const observations=[...(existing?.observations||[])];
  const anon=additions.get(k)||[];
  for(const a of anon)if(anon.filter(b=>a.id===b.id).length===1&&!observations.some(b=>a.id===b.id))observations.push(a);
  const ranked=[];
  for(const choice of choices){
   const {r,lo,hi}=choice;
   if(!observations.every(o=>r.ids.includes(o.id)))continue;
   const xs=observations.filter(o=>o.sec!==null).map(o=>r.arr[r.ids.indexOf(o.id)]-o.sec+(sourceAt-o.ts)/1000);
   let x=xs.length?TTmedian(xs):(lo+hi)/2;
   const error=Math.max(0,lo-x,x-hi);
   if(xs.length&&error>(c.estimated?15:60))continue;
   if(c.estimated&&!xs.length)continue;
   x=Math.max(lo,Math.min(hi,x));
   const spread=xs.length?Math.max(...xs.map(v=>Math.abs(v-x))):0;
   ranked.push({r,x,spread,score:error+spread+(existing?.route.name===r.name?-5:0)+(old?.route.name===r.name?-3:0)});
  }
  ranked.sort((a,b)=>a.score-b.score);
  const q=ranked[0];
  if(!q)continue;
  const ambiguous=!!(ranked[1]&&ranked[1].score-q.score<10&&ranked[1].r.name!==q.r.name);
  if(ambiguous&&!existing){
   const a=phase(q.r,q.x),b=phase(ranked[1].r,ranked[1].x);
   if(a.station!==b.station||a.a!==b.a||a.b!==b.b)continue;
  }
  // If the raw data indicates a different journey we retain it, never overwrite it
  // using a stale or conflicting car report.
  if(existing&&Math.abs(existing._time-sourceAt)>15000)continue;
  if(!observations.length&&!existing)continue; // no fabricated numbered trips
  if(old&&old.destId===dest&&old.direction===c.direction&&old.route.name===q.r.name&&q.x<old.x-30)continue;
  const p=phase(q.r,q.x),anchor=observations.slice().sort((a,b)=>(a.sec??0)-(b.sec??0))[0];
  const t={...existing,line:c.line,trainNo:no,consist:car.CN1,carType:typeOf(car.CN1),
   stationId:p.station||p.a,stationName:nameOf(p.station||p.a),direction:c.direction,
   destination:nameOf(dest),destId:dest,_time:sourceAt,exactSource:'TrackInfo＋WebCorner',route:q.r,x:q.x,
   anchor,observations,spread:q.spread,routeAmbiguous:ambiguous,enter:observations.some(o=>o.sec===null),
   directionConflict:false,carStation:car.StationID,carTime:stamp(car.utime),
   loads:[1,2,3,4,5,6].map(i=>+car['Cart'+i+'L']),corner:{sourceAt:c.sourceAt,slot:c.slot,from:c.from,to:c.to,eta:c.eta,consist:c.consist,estimated:c.estimated===true}};
  current.set(k,t);
 }
 return {...parsed,out:[...current.values()]};
}
// Origin reservations persist over DO restarts. One inferred departure event may
// release only one vehicle at a physical origin, irrespective of destination.
function guardOrigins(list,raw,sourceAt){
 const groups=new Map();
 for(const t of list){
  const origin=t.route.ids[0],next=t.route.ids[1],run=t.route.times[origin+'>'+next],k=key(t),old=history.get(k);
  const same=old&&old.destId===t.destId&&old.direction===t.direction&&old.route.ids[0]===origin&&
    (!consistKey(old.consist)||!consistKey(t.consist)||consistKey(old.consist)===consistKey(t.consist));
  if(same&&old.x>=run){originWait.delete(k);continue;}
  // Counted down beyond the next station: it has left, whether or not the departure was seen.
  if(t.x>=run){t._holdOrigin=false;originWait.delete(k);continue;}
  if(t.corner?.from&&t.corner.from!==origin){originWait.delete(k);continue;}
  if(!t.corner?.estimated&&t.corner?.from===origin&&t.corner.to===next){
   t._holdOrigin=false;originWait.delete(k);
   if(same&&Number.isFinite(old._departAt))t._departAt=old._departAt;
   const g=t.line+'|'+origin+'|'+t.direction;
   const existing=originReservations.get(g);
   if(!existing||existing.id!==k)originReservations.set(g,{id:k,at:sourceAt-Math.max(0,t.x)*1000,until:sourceAt+20000});
   continue;
  }
  // An already moving vehicle must not be sent back to its origin by crowd data.
  if(same&&old._holdOrigin===false&&old.x>=0&&t.x>=-30){
   t._holdOrigin=false;t._departAt=old._departAt; t.x=Math.max(t.x,old.x);continue;
  }
  const atOrigin=t.x<=0||t.corner?.from===origin||same&&old._holdOrigin||
    (t.carStation===origin&&Math.abs(t.carTime-t._time)<=45000&&t.x<run);
  if(!atOrigin){originWait.delete(k);continue;}
  const g=t.line+'|'+origin+'|'+t.direction,prev=originWait.get(k);
  const since=prev?.g===g?prev.since:sourceAt;
  originWait.set(k,{g,since,last:sourceAt});
  const z={t,k,origin,next,run,since};const a=groups.get(g)||[];a.push(z);groups.set(g,a);
 }
 for(const [g,list] of groups){
  list.sort((a,b)=>a.since-b.since||a.k.localeCompare(b.k));
  let reservation=originReservations.get(g);
  const events=[];
  for(const o of raw.getTrackInfo){
   const sec=seconds(o.CountDown),ts=stamp(o.NowDateTime);
   if(sec===null||Math.abs(ts-sourceAt)>15000)continue;
   let possible=list.filter(z=>norm(o.StationName)===norm(nameOf(z.next))&&norm(o.DestinationName)===norm(z.t.destination)&&
      (!o.TrainNumber||String(o.TrainNumber)===String(z.t.trainNo)));
   if(!possible.length)continue;
   const z=possible[0],at=ts+(sec-z.run)*1000;
   if(at<sourceAt-30000||at>sourceAt+180000)continue;
   events.push({z,at,named:!!o.TrainNumber});
  }
  events.sort((a,b)=>a.at-b.at||Number(b.named)-Number(a.named));
  if(!reservation||sourceAt>reservation.until){
   const e=events.find(e=>!reservation||e.at>reservation.at+30000);
   if(e){
    const chosen=events.find(x=>x.named&&Math.abs(x.at-e.at)<=15000)||e;
    reservation={id:chosen.z.k,at:chosen.at,until:Math.max(sourceAt,chosen.at)+30000};
    originReservations.set(g,reservation);
   }
  }
  for(const z of list){
   if(reservation?.id===z.k&&sourceAt<=reservation.until){
    z.t._holdOrigin=false;z.t._departAt=reservation.at;z.t.x=Math.max(-180,(z.t._time-reservation.at)/1000);
   }else{z.t._holdOrigin=true;z.t.x=-.001;delete z.t._departAt;}
  }
 }
 for(const [k,v] of originWait)if(sourceAt-v.last>300000)originWait.delete(k);
 for(const [k,v] of originReservations)if(sourceAt-v.until>1800000)originReservations.delete(k);
}

// 北捷 can suspend a whole line's countdowns (crowd control, e.g. New Year's Eve)
// while still reporting the last station of every train with its crowding.
// Those reports arrive about 16 s after the train stops (256 reports, 2026-12-31).
const CROWD_DELAY=16, CROWD_MAX_AGE=240;
const CROWD_NOTE='北捷暫停到站倒數，改用車廂到站紀錄推估，誤差較大';
function crowdTracks(raw,located,old,sourceAt){
 const known=new Set(located.map(key)),out=[];
 for(const line of ['R','BL','G','O']){
  const cars=raw.getCarWeightByInfoEx.filter(c=>lineOf(c.TrainNumber)===line&&consistKey(c.CN1)&&
     sourceAt-stamp(c.utime)<=CROWD_MAX_AGE*1000&&stamp(c.utime)<=sourceAt+15000);
  // Only when countdowns cannot account for most of the line; otherwise an
  // unlisted train is more likely out of service than hidden.
  if(cars.length<3||located.filter(t=>t.line===line).length*2>=cars.length)continue;
  for(const c of cars){
   const no=String(c.TrainNumber),k=line+':'+no,direction=String(c.CID)==='2'?'UP':String(c.CID)==='1'?'DOWN':null;
   if(!direction||known.has(k)||cars.filter(a=>String(a.TrainNumber)===no).length!==1)continue;
   const prev=old.get(k),same=prev&&prev.direction===direction&&consistKey(prev.consist)===consistKey(c.CN1)&&prev.route.ids.includes(c.StationID);
   const r=same?prev.route:D.patterns.filter(r=>r.line===line&&r.direction===direction&&!r.name.includes('補充')&&r.ids.includes(c.StationID)).sort((a,b)=>b.ids.length-a.ids.length)[0];
   if(!r)continue;
   const i=r.ids.indexOf(c.StationID),last=r.ids.length-1,at=stamp(c.utime);
   if(i===last)continue; // terminated; reappears with its next direction
   // Never run past the next station before that station has been reported.
   const cap=r.arr[i+1]+(i+1===last?0:Math.min(CROWD_DELAY,(r.dwell[r.ids[i+1]]||0)-1)),hold=i===0;
   const x=hold?-.001:Math.min(cap,r.arr[i]+CROWD_DELAY+Math.max(0,sourceAt-at)/1000),p=phase(r,x);
   const raw0={TrainNumber:no,StationName:nameOf(c.StationID),DestinationName:nameOf(r.dest),CountDown:'車廂到站紀錄',NowDateTime:c.utime};
   out.push({line,trainNo:no,consist:c.CN1,carType:typeOf(c.CN1),stationId:p.station||p.a,stationName:nameOf(p.station||p.a),
    direction,destination:nameOf(r.dest),destId:r.dest,_time:sourceAt,exactSource:'車廂到站紀錄推估',route:r,x,capX:cap,crowdOnly:true,
    anchor:{id:c.StationID,dest:r.dest,ts:at,sec:null,raw:raw0},observations:[],spread:0,routeAmbiguous:false,enter:false,directionConflict:false,
    carStation:c.StationID,carTime:at,loads:[1,2,3,4,5,6].map(n=>+c['Cart'+n+'L']),...(hold?{_holdOrigin:true}:{}),
    schedule:{status:'none',c:null,day:ttDay(sourceAt,line),matchVersion:ORIGIN_MATCH_VERSION,reason:CROWD_NOTE}});
  }
 }
 return out;
}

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
 if(consistKey(s.t.consist)&&consistKey(t.consist)&&consistKey(s.t.consist)!==consistKey(t.consist))return false;
 // Same number may be reused after the previous route ends; a genuine new origin
 // journey must not inherit the previous day's/previous run's lock.
 if(s.locked&&s.t.route.ids[0]!==t.route.ids[0])return false;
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
  if(originAt-c.originAt>180000){
   const competing=candidates.slice(firstIndex+2).some(v=>!claimedSchedules.has(v.id)&&Math.abs(v.originAt-originAt)<=SEED_WINDOW_MS);
   if(competing){loseSequence(event.key);return {ambiguous:true};}
  }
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
 if(!Number.isFinite(t.x)||t.x<0||t._holdOrigin||t.routeAmbiguous||t.directionConflict)return [];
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
 if(!best||Math.abs(best.diff.med)>(t.corner?90:FIRST_TRACK_MAX_OFFSET_SEC)||
    (second&&second.diff.score-best.diff.score<(t.corner?45:FIRST_TRACK_MARGIN_SEC)))return null;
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
    firstTrackingAttempted:false,proposal:old?.proposal||null,proposalCount:old?.proposalCount||0,proposalAt:old?.proposalAt||0,
    matchReason:old?.matchReason||null, suspectCount:old?.suspectCount||0,suspectAt:old?.suspectAt||0,ambiguousOrigin:old?.ambiguousOrigin||false};
  ttState.set(k,st);
  if(st.locked){
    const obs=firstTrackingObservations(t), diff=ttDiff(st.locked,obs);
    // A large delay alone is not reason to change the identity. A competing
    // schedule makes the delay ambiguous, not automatically zero.
    const alternative=diff&&diff.n>=2&&Math.abs(diff.med)>180&&originSchedule(t,day).some(c=>{
      if(c.id===st.locked.id||claimedSchedules.has(c.id))return false;
      const d=ttDiff(c,obs);return d&&d.n>=2&&d.spread<=75&&Math.abs(d.med)<=90;
    });
    if(t._time>st.suspectAt){st.suspectAt=t._time;st.suspectCount=alternative?st.suspectCount+1:0;}
    if(st.suspectCount>=2){
      t.schedule={status:'uncertain',c:null,day,matchVersion:ORIGIN_MATCH_VERSION,reason:'大幅偏差且另有相容班次，無法區分誤點或漏班'};
      loseSequence(seqKey);continue;
    }
    t.schedule={status:'locked',c:st.locked,delta:ttDiff(st.locked,ttObserved(t)),day,matchVersion:ORIGIN_MATCH_VERSION,originDeparture:st.originDeparture,method:st.method};
  }else{
    t.schedule={status:'none',c:null,day,matchVersion:ORIGIN_MATCH_VERSION,extraCandidate:st.extraCandidate,reason:st.matchReason||(t.x<0?'尚未發車':'等待足夠的首次追蹤資料')};
    if(event){
     st.originDeparture=event;
     st.originAttempted=true;
     pending.push({t,st,day,event});
    }else if(!st.firstTrackingAttempted&&!st.extraCandidate&&!st.ambiguousOrigin){
     const observations=firstTrackingObservations(t);
     if(observations.length>=2){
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
  if(result.ambiguous){st.ambiguousOrigin=true;t.schedule.reason=st.matchReason='始發順序與時間矛盾，待確認（不強制換班）';continue;}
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
   st.proposal=null;st.proposalCount=0;
   t.schedule.reason=st.matchReason='持續追蹤：班表未能唯一配對';
   continue;
  }
  if(st.proposal!==c.id){st.proposal=c.id;st.proposalCount=0;}
  if(t._time>st.proposalAt){st.proposalAt=t._time;st.proposalCount++;}
  const claims=proposed.get(c.id)||[];
  claims.push({...attempt,c});
  proposed.set(c.id,claims);
 }
 for(const claims of proposed.values()){
  if(claims.length===1){
   const {t,st,day,c}=claims[0];
   const conflicts=[...ttState.values()].some(other=>{
    if(!other.locked||other===st||other.t.line!==t.line||other.t.direction!==t.direction)return false;
    for(const a of ttObserved(t)){
     const b=ttObserved(other.t).find(o=>o.id===a.id);
     const m=c.times[c.g.ids.indexOf(a.id)],n=other.locked.times[other.locked.g.ids.indexOf(a.id)];
     if(!b||m==null||n==null||Math.abs(t._time-other.t._time)>45000)continue;
     const actual=a.at-b.at,plan=(m-n)*60000;
     if(Math.abs(actual)>30000&&Math.abs(plan)>30000&&actual*plan<0)return true;
    }
    return false;
   });
   if(st.proposalCount>=2&&!conflicts)lockSchedule(t,st,day,c,'continuous_tracking');
   else t.schedule.reason=st.matchReason='候選班次，等待下一次獨立時間樣本';
  }else{
   for(const {t,st} of claims){st.proposalCount=0;t.schedule.reason=st.matchReason='多列車對應同一表定班次';}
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
return {update(raw,sourceAt,pages={}){let j=fuseCorner(raw,parseRaw(raw),sourceAt,pages);let old=history;let fresh=j.out.filter(t=>t._time>=(old.get(key(t))?._time??0)&&sourceAt-t._time<=45000);let newKeys=new Set(fresh.map(key));let cars=new Map(raw.getCarWeightByInfoEx.map(c=>[c.TrainNumber,c]));let retained=[];for(let [k,t] of old){if(newKeys.has(k)||sourceAt>validUntil(t))continue;let c=cars.get(t.trainNo);if(c&&stamp(c.utime)>t._time&&((t.consist!=='—'&&c.CN1!==t.consist)||c.CID!==(t.direction==='UP'?'2':'1'))){ttState.delete(k);continue;}retained.push(t);}guardOrigins(fresh,raw,sourceAt);const crowd=crowdTracks(raw,fresh,old,sourceAt),crowdKeys=new Set(crowd.map(key));retained=retained.filter(t=>!t.crowdOnly&&!crowdKeys.has(key(t)));ttUpdate(fresh,retained,sourceAt);history=new Map([...fresh,...crowd,...retained].map(t=>[key(t),t]));return {tracking:compact([...history.values()]),states:compact([...ttState]),summary,located:fresh.length+crowd.length,crowdOnly:crowd.length,retained:retained.length,matchVersion:ORIGIN_MATCH_VERSION,lastMatchSourceAt,originSequences:compact([...originSequences]),claimedSchedules:compact([...claimedSchedules]),originWait:compact([...originWait]),originReservations:compact([...originReservations])};}};
}
