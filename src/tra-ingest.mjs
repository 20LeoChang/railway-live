import {Network,dateKey,DAY,timestamp,stationID,chooseService,timeAt} from '../public/tra-beta/routing.mjs';
import topology from './tra-topology.json' with {type:'json'};
const net=new Network(topology);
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
  const prior=Object.values(previous).find(v=>v.no===no);
  const s=chooseService(options,row,now,prior);if(!s)continue;
  const key=s.day+':'+no, prev=previous[key];
  if(!routes.has(key))routes.set(key,net.route(s));const route=routes.get(key);
  const matches=route.visits.map((v,i)=>({...v,index:i})).filter(v=>v.id===id);
  const reportedDelay=typeof row.DelayTime==='number'||(typeof row.DelayTime==='string'&&row.DelayTime.trim())
   ? Number(row.DelayTime) : NaN;
  const delay=Math.trunc(Number.isFinite(reportedDelay)?reportedDelay:prev?.delay??0);
  const first=timeAt(s,s.stops[0].dep)+delay*60000;
  const last=timeAt(s,s.stops.at(-1).arr)+delay*60000;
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
  trains[key]={key,no,day:s.day,type:row.TrainTypeID||s.type,delay,current,history,hidden,reason,lastSeen:now,sourceAt:src};
 }
 // Tolerate one missing upstream record; expire after two minutes.
 for(const [k,v] of Object.entries(previous))if(!trains[k]&&now-v.lastSeen<120000)trains[k]=v;
 return {sourceAt:src,fetchedAt:now,trains,sourceUpdateInterval:raw.SrcUpdateInterval??60};
}
