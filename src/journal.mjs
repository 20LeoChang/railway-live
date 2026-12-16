// Event-only journey ledger. All station crossing times are model estimates, not door telemetry.
const MAX_GAP=90000;
const kOf=t=>`${t.line}:${t.trainNo}`;
const known=c=>c&&c!=='—';
const serviceDay=t=>new Date(t+4*3600000).toISOString().slice(0,10); // Taipei day starts at 04:00
function milestones(r){let out=[];for(let i=0;i<r.ids.length;i++){let id=r.ids[i],a=r.arr[i];if(i>0)out.push({kind:'arrival_estimated',station:id,x:a});if(i<r.ids.length-1)out.push({kind:i===0?'origin_departure_estimated':'departure_estimated',station:id,x:a+(i===0?0:(r.dwell[id]||0))});}return out;}
export function advanceLedger(previous={},tracking=[],sourceAt){
  const next={...previous},events=[];
  const add=(s,kind,at,extra={})=>events.push({tripId:s.tripId,line:s.line,trainNo:s.trainNo,consist:s.consist,direction:s.direction,destId:s.destId,serviceDay:s.day,kind,at,sourceAt,quality:'estimated',...extra});
  for(const t of tracking){
    // Retained timetable-only predictions are not new observations.
    if(!Number.isFinite(t._time)||sourceAt-t._time>45000||!Number.isFinite(t.x)||!t.route?.arr?.length)continue;
    const key=kOf(t),day=serviceDay(t._time),old=next[key];
    if(old&&t._time<=old.time)continue;
    const changed=old&&(old.day!==day||old.direction!==t.direction||old.destId!==t.destId||(known(old.consist)&&known(t.consist)&&old.consist!==t.consist));
    const gap=old?t._time-old.time:0;
    const sameRoute=old&&old.route===t.route.name;
    const reset=old&&sameRoute&&old.x>t.route.arr.at(-1)-100&&t.x<90&&old.x-t.x>300;
    let s=old;
    if(!old||changed||reset||gap>Math.max(MAX_GAP, (old.remaining??0)*1000+120000)){
      if(old)add(old,'journey_boundary_observed',t._time,{reason:changed?'identity_or_direction_changed':reset?'route_reset':'observation_gap',quality:'observed_transition'});
      s={tripId:`${day}|${key}|${t._time}`,line:t.line,trainNo:t.trainNo,consist:t.consist,direction:t.direction,destId:t.destId,day,locked:null,origin:null};
      add(s,'first_seen',t._time,{quality:'observed_snapshot',station:t.stationId,originObserved:false});
    }else if(gap>MAX_GAP||!sameRoute){
      add(s,'observation_gap',t._time,{from:old.time,reason:!sameRoute?'route_changed':'gap_over_90s',quality:'observed_gap'});
    }else if(t.x>=old.x&&t.x-old.x<=gap/1000+90){
      // Interpolate between two *estimated* route phases; never fabricate events through long gaps.
      for(const m of milestones(t.route)){
        if(old.x<m.x&&t.x>=m.x){const at=Math.round(old.time+(t._time-old.time)*(m.x-old.x)/(t.x-old.x));
          const eventKey=m.station+'|'+m.kind;
          const recorded={...s.recorded};
          if(recorded[eventKey]!=null)continue;
          const ev={station:m.station,lowerAt:old.time,upperAt:t._time};
          recorded[eventKey]=at;
          s={...s,recorded,lastStationEvent:{kind:m.kind,station:m.station,at}};
          if(m.kind==='origin_departure_estimated'){if(s.origin!=null)continue;s={...s,origin:at};}
          add(s,m.kind,at,ev);
        }
      }
    }
    const locked=t.schedule?.status==='locked'?t.schedule.c?.id:null;
    if(locked&&locked!==s.locked){s={...s,locked};add(s,'schedule_lock',t._time,{scheduleId:locked,originDepartureEstimate:s.origin,quality:'inferred_match'});}
    next[key]={...s,consist:known(t.consist)?t.consist:s.consist,route:t.route.name,time:t._time,x:t.x,remaining:Math.max(0,t.route.arr.at(-1)-t.x)};
  }
  // Remove active pointers that have not been observed for two hours; stored events remain.
  for(const [k,s] of Object.entries(next))if(sourceAt-s.time>7200000)delete next[k];
  return {active:next,events};
}
