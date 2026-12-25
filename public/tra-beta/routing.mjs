// Service-date timetable / mainline graph. Only passenger information estimates.
export const DAY=86400000, TAIPEI=28800000;
export const dateKey=t=>new Date(t+TAIPEI).toISOString().slice(0,10);
export const dateStart=d=>Date.parse(d+'T00:00:00+08:00');
export function timestamp(v){if(typeof v!=='string')return NaN;return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(v)?v:v+'+08:00');}
export const stationID=v=>String(v)==='1001'?'1000':String(v??'').padStart(4,'0');
export function normalizeTimetable(raw,day){
 const rows=Array.isArray(raw)?raw:raw.TrainTimetables||raw.DailyTrainTimetables||raw.GeneralTrainTimetables||[];
 if(!Array.isArray(rows)||!rows.length)throw Error('No timetable rows');
 const out={};
 for(const row of rows){
  const t=row.TrainInfo||row.DailyTrainInfo||row.GeneralTrainInfo||row;
  const no=String(t.TrainNo??'');if(!no||Number(t.SuspendedFlag)===1)continue;
  let prev=0;
  function clock(s){if(typeof s!=='string'||!/^\d{1,2}:\d\d(?::\d\d)?$/.test(s))return null;const a=s.split(':').map(Number);let x=a[0]*3600+a[1]*60+(a[2]||0);while(x<prev)x+=86400;prev=x;return x;}
  const stops=[...(row.StopTimes||row.TrainStopTimes||[])].sort((a,b)=>(a.StopSequence??0)-(b.StopSequence??0)).map(s=>{
   const arr=clock(s.ArrivalTime),dep=clock(s.DepartureTime);
   return {id:stationID(s.StationID),arr:arr??dep,dep:dep??arr};
  }).filter(s=>s.arr!==null&&s.id!=='0000');
  if(stops.length>1)out[no]={no,day,type:String(t.TrainTypeID??''),name:t.TrainTypeName?.Zh_tw||'',direction:t.Direction,tripLine:t.TripLine,stops};
 }
 if(!Object.keys(out).length)throw Error('No usable timetables');return out;
}
export class Network{
 constructor(data){this.data=data;this.stations=data.stations;this.adj=new Map();for(const e of data.edges){for(const [a,b,reverse] of [[e.a,e.b,false],[e.b,e.a,true]]){if(!this.adj.has(a))this.adj.set(a,[]);this.adj.get(a).push({a,b,e,reverse});}}}
 path(a,b,line){
  if(a===b)return [];if(!this.stations[a]||!this.stations[b])return null;
  const dist=new Map([[a,0]]),prev=new Map(),q=[[0,a]];
  while(q.length){q.sort((a,b)=>b[0]-a[0]);const [d,u]=q.pop();if(d!==dist.get(u))continue;if(u===b)break;
   for(const v of this.adj.get(u)||[]){
    // TDX TripLine 1 mountain / 2 coastal; Chengzhui remains available.
    const penalty=(line===1&&v.e.line==='coastal'||line===2&&v.e.line==='mountain')?20:1;
    const nd=d+v.e.length*penalty;
    if(nd<(dist.get(v.b)??Infinity)){dist.set(v.b,nd);prev.set(v.b,v);q.push([nd,v.b]);}
   }
  }
  if(!prev.has(b))return null;const parts=[];for(let u=b;u!==a;){let e=prev.get(u);if(!e)return null;parts.push(e);u=e.a;}return parts.reverse();
 }
 route(schedule){
  const visits=[],legs=[];let offset=0,section=0;
  const stops=schedule.stops, line=Number(schedule.tripLine);
  for(let k=0;k<stops.length;k++){
   const s=stops[k];if(!this.stations[s.id]){section++;continue;}
   if(k===0||!this.stations[stops[k-1].id]){visits.push({...s,x:offset,section,stop:true});continue;}
   const previous=stops[k-1],p=this.path(previous.id,s.id,line);
   // A gap must not route through the opposite side of the island.
   // Allow two minutes of timetable rounding and a generous 160 km/h bound.
   const maxDistance=(Math.max(0,s.arr-previous.dep)+120)*160/3.6;
   if(!p||p.reduce((length,leg)=>length+leg.e.length,0)>maxDistance){section++;visits.push({...s,x:offset,section,stop:true});continue;}
   for(let i=0;i<p.length;i++){const e=p[i];legs.push({...e,start:offset,end:offset+e.e.length,section});offset+=e.e.length;
    visits.push(i===p.length-1?{...s,x:offset,section,stop:true}:{id:e.b,x:offset,section,stop:false});
   }
  }
  visits.forEach((v,i)=>v.index=i);return {visits,legs,length:offset,schedule,station:this.stations};
 }
}
export function timeAt(s,sec){return dateStart(s.day)+sec*1000;}
export function chooseService(schedules,row,now,previous){
 let best=null,cost=Infinity;
 for(const s of schedules){
  if(s.no!==String(row.TrainNo))continue;
  const first=timeAt(s,s.stops[0].dep),last=timeAt(s,s.stops.at(-1).arr),delay=60000*(Number(row.DelayTime)||0);
  let d=now<first-3600000?first-now:now>last+delay+7200000?now-last:0;
  if(previous?.day===s.day&&now<=last+delay+7200000)d-=10000;
  if(!best||d<cost||(d===cost&&s.day>best.day)){best=s;cost=d;}
 }
 return best;
}
