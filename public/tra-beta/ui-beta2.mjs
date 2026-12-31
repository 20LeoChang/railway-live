import {installAdmin} from './admin.mjs';
import {timetableRows} from './timetable.mjs';
import {Network,dateKey,dateStart} from './routing.mjs';
import {installLocation} from './location.mjs';
import {modelLabel,modelsFor} from './vehicles.mjs';
import {openLive,easeSpeed} from './live.mjs';
import {installPids} from './pids.mjs';
import {LOOKS,chooseLook,currentLook} from './pids-looks.mjs';
import {withLateness} from './lateness.mjs';
import {placeText,rowProgress,trainLeg} from './leg.mjs';
import {installStations} from './stations.mjs';
const byId=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function identity(t,override){
 if(['1','2'].includes(t.no)&&!override?.serviceName)return {name:t.no+'次環島之星',kind:'環島之星',color:'#FF6F00'};
 const kinds=[
  [/TEMU2000|普悠瑪/,'普悠瑪','#E60021'],[/TEMU1000|太魯閣/,'太魯閣','#F28500'],
  [/EMU3000|新自強/,'新自強','#D84315'],[/DR[0-9]+|柴自強/,'柴自強','#FF6F00'],
  [/莒光/,'莒光','#FF9800'],[/復興/,'復興','#0972B0'],[/普快/,'普快','#0972B0'],[/區間快/,'區間快','#4BE13A'],
  [/PP|自強/,'自強','#FF6F00'],
 ];
 const [, name, color]=kinds.find(([pattern])=>pattern.test(override?.serviceName||((override?.model||t.model)+' '+t.name)))??[null,'區間','#4BE13A'];
 return {name:t.no+'次'+(override?.serviceName||name),kind:override?.serviceName||name,color};
}
function carSummary(edit){
 return edit?.carGroups?.length
  ?edit.carGroups.map(({model,count})=>model+' × '+count).join('、')
  :edit?.carModel;
}
export async function install(bridge){
 let network,graph,positions=[],layer,routeLayer,lastFrame=0;
 const routeCache=new Map(), histories=new Map();
 const plans=new Map();
 let planner=null;
 function stopPlanner(){
  if(!planner)return;
  planner.worker.terminate();plans.delete(planner.key);planner=null;
 }
 // On-time P50 passing times for the opened train, computed off the main thread.
 function planFor(t,schedule,route){
  if(plans.has(t.key))return plans.get(t.key);
  stopPlanner();
  const plan={times:new Map(),state:'pending'};
  const worker=new Worker(new URL('./planned-worker.mjs',import.meta.url),{type:'module'});
  const finish=state=>{plan.state=state;worker.terminate();planner=null;bridge.refreshTRA();};
  plans.set(t.key,plan);planner={worker,key:t.key};
  worker.onmessage=({data})=>{
   if(data.done){finish('done');return;}
   for(const [index,time] of data.passes)plan.times.set(index,time);
   bridge.refreshTRA();
  };
  worker.onerror=event=>{console.error('TRA planned passes',event.message);finish('failed');};
  worker.postMessage({schedule,route,type:t.type,currentIndex:t.anchor?.index??0});
  return plan;
 }
 const editFor=t=>schedules.get(t.key)?.override;
 let schedules=new Map(), loadedRevision,loadingTimetable=false;
 const motion=new Map();
 const status=document.createElement('div');status.id='traBetaStatus';status.className='tra-beta-status';status.innerHTML='<span>臺鐵載入中…</span><button type="button" id="traFit">全島</button>';
 const page=document.createElement('section');page.id='traBetaPanel';page.hidden=true;page.className='panel';page.innerHTML='<div id="traResults"></div>';
 bridge.root.after(status);
 bridge.searchRoot.after(page);
 const diagnostics=document.createElement('section');
 diagnostics.innerHTML='<h3>臺鐵定位診斷</h3><button type="button">匯出定位資料</button>';
 bridge.more?.append(diagnostics);
 installAdmin(bridge.more,timetable);
 const location=installLocation(bridge);
 const pids=installPids({
  schedules:()=>schedules.values(),positions:()=>positions,live:()=>Date.now()-lastFrame<180000,network:()=>network,route:schedule=>graph.route(schedule),name:id=>name(id),
  kind:({schedule,train})=>{const {kind,color}=identity(train??{...schedule,model:modelsFor(schedule)[0]},schedule.override);return {name:kind,color};},
  open:key=>select(key,true),
 });
 diagnostics.querySelector('button').onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify(positions,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='tra-positions.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 const looks=document.createElement('fieldset');
 looks.id='traPidsLooks';
 looks.innerHTML='<legend>車站看板樣式</legend>'+LOOKS.map(({id,name:title,note})=>'<label><input type="radio" name="pids-look" value="'+id+'"'+(id===currentLook()?' checked':'')+
  '><i class="look-'+id+'" aria-hidden="true"><b>'+(id==='flap'?'<u>1</u><u>2</u><u>9</u>':'129')+'</b><b>'+(id==='flap'?'<u>臺北</u>':'臺北')+'</b></i><strong>'+title+'</strong><small>'+note+'</small></label>').join('');
 looks.onchange=event=>chooseLook(event.target.value);
 bridge.more?.querySelector('h2')?.after(looks);
 const stations=installStations(bridge,{
  esc,network:()=>network,schedules:()=>schedules.values(),positions:()=>positions,name:id=>name(id),openTRA:station=>pids.show(station),
 });
 // Tapping a station in a train's timetable opens that station.
 bridge.onTripStation?.((id,tra)=>{
  if(!tra){bridge.closeDetail();bridge.showStations();stations.open(id);return;}
  if(network?.stations[id]&&!id.startsWith('X-'))pids.show(network.stations[id]);
 });
 bridge.onPage?.(current=>{
  stations.page(current);
  status.hidden=current!=='map';
  page.hidden=current!=='search';
  if(current==='search')renderList();
 });
 bridge.onQuery?.(renderList);
 const name=id=>network?.stations[id]?.name||id||'—';
 const label=t=>t.delayKnown===false?'依時刻表推算':t.delay>0?'晚 '+t.delay+' 分':t.delay<0?'早 '+(-t.delay)+' 分':'準點';
 function renderList(){
  if(page.hidden)return;
  const q=bridge.query().trim().toLowerCase().replaceAll('台','臺');
  const running=new Set(positions.map(t=>t.key)),today=dateKey(Date.now());
  // Timetabled trains appear once something is typed: a day has over 900 of them.
  const timetabled=q?[...schedules.values()].filter(s=>s.day===today&&!running.has(s.day+':'+s.no)).map(s=>{
   const t=idleTrain(s);
   return {id:t.key,title:identity(t,s.override).name,status:t.early?'尚未發車 · '+t.departs:t.status,type:modelLabel(s),
    consist:s.override?.consist,dest:name(t.dest),from:name(s.stops[0].id),line:'臺鐵',tra:true,order:t.early?s.stops[0].dep:1e6+s.stops[0].dep};
  }).sort((a,b)=>a.order-b.order):[];
  const exact=t=>t.title.startsWith(q+'次')?1:0;
  const trains=[
   ...positions.map(t=>{
    const edit=editFor(t);
    return {id:t.key,title:identity(t,edit).name,type:[edit?.model||t.model,carSummary(edit),edit?.frontUnit,edit?.rearUnit].filter(Boolean).join(' · '),
     consist:edit?.consist||t.consist,dest:name(t.dest),line:'臺鐵',tra:true};
   }),
   ...bridge.metroTrains(),
   ...timetabled,
  ].filter(t=>!q||[t.title,t.consist,t.type,t.dest,t.from,t.line,t.status].join(' ').toLowerCase().replaceAll('台','臺').includes(q)).sort((a,b)=>exact(b)-exact(a)).slice(0,q?100:undefined);
  const results=byId('traResults');
  const html=trains.map(t=>'<button class="tra-row" '+(t.tra?'data-tra-key':'data-metro-key')+'="'+esc(t.id)+'"><span><b>'+esc(t.title)+'</b><small>'+esc([t.line,t.status,t.consist,t.type].filter(Boolean).join(' · '))+'</small></span><span>往 '+esc(t.dest)+'　›</span></button>').join('')||'<p>沒有符合的列車</p>';
  if(results.innerHTML!==html)results.innerHTML=html;
 }
 byId('traResults').onclick=e=>{
  const b=e.target.closest('[data-tra-key],[data-metro-key]');
  if(b?.dataset.traKey)select(b.dataset.traKey,true);
  else if(b?.dataset.metroKey)bridge.openMetro(b.dataset.metroKey);
 };
 function loadHistory(key){
  const now=Date.now();
  const cache=histories.get(key);
  if(cache&&now-cache.at<30000)return;
  const entry={at:now,rows:cache?.rows??[],delays:cache?.delays??[],loaded:cache?.loaded};
  histories.set(key,entry);
  get('/api/tra-history?key='+encodeURIComponent(key)).then(result=>{
   entry.rows=Array.isArray(result.history)?result.history:[];
   entry.loaded=true;
   entry.delays=Array.isArray(result.delays)?result.delays:[];
   bridge.refreshTRA();
  }).catch(()=>{});
 }
 let openedKey=null;
 function select(key,detail=false){
  bridge.selectTRA((passing=false,showDetail=false)=>{
   const schedule=schedules.get(key);
   // The timetable page opens for any train; the map card needs a position.
   const t=positions.find(x=>x.key===key)??(showDetail&&schedule?idleTrain(schedule):null);
   if(!t)return null;
   openedKey=showDetail?key:null;
   const edit=editFor(t), title=identity(t,edit);
   let plan=[],passPlan=null,noRecords=false;
   if(schedule&&!routeCache.has(key))routeCache.set(key,graph.route(schedule));
   const leg=schedule&&!t.idle?trainLeg(routeCache.get(key),t):null;
   if(showDetail&&schedule){
    if(!t.early)loadHistory(key);
    const records=histories.get(key),history=[...(records?.rows??[]),t.anchor].filter(Boolean);
    // A finished run is filled in as far as it was last seen, not to the end of its timetable.
    const lastSeen=t.idle&&!t.early?routeCache.get(key).visits[history.at(-1)?.index]?.x:undefined;
    noRecords=t.idle&&!t.early&&Boolean(records?.loaded)&&!history.length;
    if(passing)passPlan=planFor(t,schedule,routeCache.get(key));
    plan=timetableRows(schedule,routeCache.get(key),history,passing,Date.now(),passPlan?.times,{delays:histories.get(key)?.delays,x:leg?.x??lastSeen});
   }
   const ids=plan.map(stop=>stop.id);
   const at=ids.indexOf(t.from),next=ids.indexOf(t.next),to=ids.indexOf(t.to);
   const progress=leg?rowProgress(routeCache.get(key),ids,leg.x):t.to?(at>=0&&to>at?(at+to)/2:next>0?next-.5:null):at>=0?at:null;
   const marker=markers.get(key)?.getLatLng();
   return {leg:leg&&{from:name(leg.from),to:leg.to&&name(leg.to),progress:leg.progress,place:placeText(leg,name)},title:title.name,color:title.color,dest:name(t.dest),idle:t.idle,position:t.idle?t.departs+(noRecords?' · 沒有保留誤點紀錄':''):t.to?name(t.from)+' → '+name(t.to):name(t.from)+' · 停站',
    equipment:edit?[edit.model||t.model,
     edit.frontUnit?'前端車頭 '+edit.frontUnit:null,
     carSummary(edit),edit.rearUnit?'後端車頭 '+edit.rearUnit:null,
     edit.consist,edit.carCount?edit.carCount+' 輛':null].filter(Boolean).join(' · '):'',
    model:schedule?modelLabel(schedule,t.type):'',speed:t.shownSpeed??t.speed,delay:t.idle||t.delayKnown===false?null:t.delay*60,label:t.idle?t.status:label(t),ids,plan,passState:passPlan?.state,progress,stationName:name,ll:marker?[marker.lat,marker.lng]:t.ll};
  },detail);
 }
 // A train without a position: not departed, finished, or missing from the live data.
 function idleTrain(schedule){
  const first=schedule.stops[0],last=schedule.stops.at(-1),now=Date.now()/1000-dateStart(schedule.day)/1000;
  const early=now<first.dep,today=schedule.day===dateKey(Date.now());
  const departs=(today?'':Number(schedule.day.slice(5,7))+'/'+Number(schedule.day.slice(8))+' ')+clock(schedule,first.dep)+' 從'+name(first.id)+'開出';
  return {idle:true,early,key:schedule.day+':'+schedule.no,no:schedule.no,day:schedule.day,type:schedule.type,name:schedule.name,
   model:modelsFor(schedule)[0],dest:last.id,
   status:early?'尚未發車':now>last.arr?'已結束行程':'目前沒有位置資料',departs};
 }
 const clock=(schedule,seconds)=>new Date(dateStart(schedule.day)+seconds*1000).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Taipei'});
 const markers=new Map();
 function draw(){
  const map=bridge.map();if(!map||!window.L)return;
  if(!layer){routeLayer=L.layerGroup().addTo(map);layer=L.layerGroup().addTo(map);
   for(const e of network.edges)L.polyline(e.ll,{color:'#080981',weight:4,opacity:.82,interactive:false,smoothFactor:1}).addTo(routeLayer);
   for(const s of Object.values(network.stations))if(!s.id.startsWith('X-'))L.circleMarker(s.ll,{radius:2.2,color:'#687381',weight:1,fillColor:'#fff',fillOpacity:1}).bindTooltip(esc(s.name)).addTo(routeLayer);
   // Generous tap targets, only once stations are far enough apart to aim at.
   const targets=L.layerGroup(Object.values(network.stations).filter(s=>!s.id.startsWith('X-')).map(s=>
    L.circleMarker(s.ll,{radius:15,stroke:false,fillOpacity:0,className:'tra-station-target'}).bindTooltip(esc(s.name)).on('click',()=>pids.show(s))));
   const toggle=()=>map.getZoom()>=12?targets.addTo(map):targets.remove();
   map.on('zoomend',toggle);toggle();
  }
  const seen=new Set();
  for(const t of positions){
   seen.add(t.key);const c=identity(t,editFor(t)).color,html='<div class="trainpin" style="background:'+c+';color:#111">'+esc(t.no)+'</div>';
   let m=markers.get(t.key);
   if(!m){m=L.marker(t.ll,{icon:L.divIcon({html,className:'tra-icon',iconSize:[0,0]}),zIndexOffset:180}).addTo(layer).on('click',()=>select(t.key));markers.set(t.key,m);}
   else{if(!motion.has(t.key))m.setLatLng(t.ll);if(m._html!==html)m.setIcon(L.divIcon({html,className:'tra-icon',iconSize:[0,0]}));}
   m._html=html;
  }
  for(const [k,m] of markers)if(!seen.has(k)){m.remove();markers.delete(k);}
 }
 byId('traFit').onclick=()=>{if(bridge.map())bridge.map().fitBounds([[21.9,120.1],[25.3,122.0]],{padding:[20,20]});};
 function setStatus(s){status.querySelector('span').textContent=s;}
 async function get(path){const r=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(20000)});const d=await r.json();if(!r.ok)throw Error(d.error||'HTTP '+r.status);return d;}
 async function timetable(){
  if(loadingTimetable)return;
  loadingTimetable=true;
  try {
   const tt=await get('/api/tra-timetable');
   if(loadedRevision!==tt.scheduleRevision){routeCache.clear();stopPlanner();plans.clear();}
   loadedRevision=tt.scheduleRevision;
   schedules=new Map(tt.schedules.map(s=>[s.day+':'+s.no,s]));
   if(network&&bridge.map())draw();
   renderList();bridge.refreshTRA();
  }catch(error){if(!lastFrame)setStatus('等待時刻表：'+error.message);}
  finally{loadingTimetable=false;}
 }
 function animate(now){
  for(const [key,m] of markers){
   const move=motion.get(key);
   if(!move)continue;
   const u=Math.min(1,Math.max(0,(now-move.at)/1000));
   m.setLatLng(move.to.map((x,i)=>move.from[i]+(x-move.from[i])*u));
  }
  bridge.followTRA();
  requestAnimationFrame(animate);
 }
 try{
  network=await get('/tra-beta/network.json');
  graph=new Network(network);
  if(!bridge.map()&&!window.L){
   const css=document.createElement('link');css.rel='stylesheet';css.href='/tra-beta/vendor/leaflet.css';document.head.append(css);
   await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/tra-beta/vendor/leaflet.js';script.onload=resolve;script.onerror=reject;document.head.append(script);});
  }
  if(!bridge.map())bridge.initMap?.();
  location.resume();
  draw();
  const live=openLive('/api/tra-positions',e=>{
   const frame=JSON.parse(e.data),now=performance.now();
   if(Date.now()-frame.publishedAt>15000)return false;
   const previous=new Map(positions.map(t=>[t.key,t]));
   const pending=(frame.pendingKeys??[]).map(key=>previous.get(key))
    .filter(t=>t&&Date.now()-t.lastSeen<180000);
   positions=[...frame.positions,...pending].filter(t=>!(t.finished&&!t.to&&t.from===t.dest))
    .map(t=>withLateness(schedules.get(t.key),t,Date.now()/1000))
    .map(t=>({...t,shownSpeed:easeSpeed(previous.get(t.key)?.shownSpeed,t.speed,(Date.now()-lastFrame)/1000)}));
   for(const key of histories.keys())if(key!==openedKey&&!positions.some(t=>t.key===key))histories.delete(key);
   motion.clear();
   for(const t of positions){
    const marker=markers.get(t.key),before=previous.get(t.key);
    if(marker&&Date.now()-lastFrame<3000&&before?.correction===t.correction&&before.anchor?.time===t.anchor?.time&&before.reportedDelay===t.reportedDelay){
     const point=marker.getLatLng();
     motion.set(t.key,{from:[point.lat,point.lng],to:t.ll,at:now});
    }
   }
   lastFrame=Date.now();
   if(frame.scheduleRevision&&frame.scheduleRevision!==loadedRevision)timetable();
   setStatus(positions.length+' 列'+(frame.pending?'｜推演中 '+frame.pending:'')+(Date.now()-frame.sourceAt>180000?'｜臺鐵資料中斷，依時刻表推算':''));
   draw();renderList();bridge.refreshTRA();
  },()=>setStatus('位置連線中斷，正在重新連線'));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)live.wake();});
  addEventListener('online',live.wake);
  setInterval(()=>{
   live.check();
   if(lastFrame&&Date.now()-lastFrame>15000){
    setStatus('等待 Mac mini 回傳');
    if(Date.now()-lastFrame>180000&&positions.length){positions=[];motion.clear();draw();renderList();bridge.refreshTRA();}
   }
  },1000);
  setInterval(timetable,60000);
  setInterval(renderList,1000);
  requestAnimationFrame(animate);
  await timetable();
  bridge.onRefresh?.(timetable);
 }catch(e){setStatus('載入失敗：'+e.message);}
 return {refresh:timetable,positions:()=>positions,network};
}
