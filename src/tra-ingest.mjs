import {Network,dateKey,DAY,timestamp,stationID,chooseService,timeAt} from '../public/tra-beta/routing.mjs';
import topology from './tra-topology.json' with {type:'json'};
const net=new Network(topology);
const MISSING_LIMIT=120000, BOARDING_WINDOW=300000;
const FINISH_GRACE=3600000;
// Trains drop off the board for minutes at a time mid-journey; keep their records until the run is over.
function keepRecord(record,schedule,now){
 if(now-record.lastSeen<MISSING_LIMIT)return true;
 if(!schedule)return now-record.lastSeen<2*FINISH_GRACE;
 const terminal=schedule.stops.at(-1);
 if(record.current?.stop&&record.current.id===terminal.id)return false;
 return now<timeAt(schedule,terminal.arr)+record.delay*60000+FINISH_GRACE;
}
// When each reported delay came into force, as [ms, minutes]. Stations that never report
// take the delay the train had as it passed them.
function delayLog(log=[],now,delay){
 return log.at(-1)?.[1]===delay?log:[...log,[now,delay]].slice(-150);
}
export function ingest(old,raw,schedules,now){
 const rows=raw.TrainLiveBoards;if(!Array.isArray(rows))throw Error('Invalid TrainLiveBoard schema');
 const src=timestamp(raw.SrcUpdateTime||raw.UpdateTime);
 if(!Number.isFinite(src)||src>now+120000)throw Error('Invalid source timestamp');
 if(old?.sourceAt>src)return old;
 const previous=old?.trains||{},trains={},routes=new Map(),byNo=new Map();for(const s of schedules){if(!byNo.has(s.no))byNo.set(s.no,[]);byNo.get(s.no).push(s);}
 for(const row of rows){
  const no=String(row.TrainNo??''), id=stationID(row.StationID), t=timestamp(row.UpdateTime);
  if(!no||id==='0000'||!Number.isFinite(t)||t>now+120000)continue;
  const options=byNo.get(no)||[];
  const prior=Object.values(previous).filter(v=>v.no===no).sort((a,b)=>b.lastSeen-a.lastSeen)[0];
  const s=chooseService(options,row,now,prior);if(!s)continue;
  const key=s.day+':'+no, prev=previous[key];
  if(!routes.has(key))routes.set(key,net.route(s));const route=routes.get(key);
  const matches=route.visits.map((v,i)=>({...v,index:i})).filter(v=>v.id===id);
  const reportedDelay=typeof row.DelayTime==='number'||(typeof row.DelayTime==='string'&&row.DelayTime.trim())
   ? Number(row.DelayTime) : NaN;
  const delay=Math.trunc(Number.isFinite(reportedDelay)?reportedDelay:prev?.delay??0);
  const first=timeAt(s,s.stops[0].dep)+delay*60000;
  const last=timeAt(s,s.stops.at(-1).arr)+delay*60000;
  if(!prev?.current&&(now<first||t<first-120000)){
   // Not departed yet: keep the reported delay so the train waits at its origin.
   const planned=timeAt(s,s.stops[0].dep);
   if(now>=planned-BOARDING_WINDOW&&now<=last&&t>=planned-3600000){
    trains[key]={key,no,day:s.day,type:row.TrainTypeID||s.type,delay,delays:delayLog(prev?.delays,now,delay),current:null,history:[],hidden:false,reason:'waiting',lastSeen:now,sourceAt:src};
   }
   continue;
  }
  if(now<first||t>last+7200000||t<first-120000||t<(prev?.current?.time??-Infinity))continue;
  let current=prev?.current??null,history=prev?.history??[],hidden=false,reason='';
  if(current){
   const mapped=route.visits[current.index];
   if(mapped?.id!==current.id||mapped.section!==current.section){
    const candidates=route.visits.filter(visit=>visit.id===current.id);
    const visit=candidates.length===1?candidates[0]:null;
    current=visit?{...current,index:visit.index,section:visit.section,stop:visit.stop}:null;
   }
  }
  if(!net.stations[id]){hidden=true;reason='branch';}
  else if(!matches.length){hidden=true;reason='route mismatch';}
  else{
   let candidate=matches.find(v=>v.index===(current?.index??-1));
   if(!candidate)candidate=matches.filter(v=>!current||v.index>current.index).sort((a,b)=>a.index-b.index)[0];
   if(!candidate&&prev?.hidden&&(!current||t>current.time))candidate=matches.find(v=>!current||v.index>current.index);
   if(candidate&&(!current||candidate.index!==current.index||prev?.hidden)&&(!current||t>=current.time)){
    current={id,index:candidate.index,time:t,seen:now,stop:candidate.stop,section:candidate.section,reportedDelay:Number.isFinite(reportedDelay)?reportedDelay:null};
    history=[...history,current].filter(x=>now-x.seen<DAY).slice(-250);
   }
   if(!current||prev?.hidden&&(!candidate||candidate.index===prev.current?.index&&t<=prev.current?.time)){hidden=true;reason='unresolved anchor';}
  }
  // Preserve original station-change time; repeated records and route rollbacks never re-anchor.
  // Same-station delay corrections remain independent of event timestamp.
  trains[key]={key,no,day:s.day,type:row.TrainTypeID||s.type,delay,delays:delayLog(prev?.delays,now,delay),current,history,hidden,reason,lastSeen:now,sourceAt:src};
 }
 for(const [k,v] of Object.entries(previous)){
  if(!trains[k]&&keepRecord(v,byNo.get(v.no)?.find(s=>s.day===v.day),now))trains[k]=v;
 }
 return {sourceAt:src,fetchedAt:now,trains,sourceUpdateInterval:raw.SrcUpdateInterval??60};
}
