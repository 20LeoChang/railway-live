import {installAdmin} from './admin.mjs';
import {timetableRows} from './timetable.mjs';
import {Network} from './routing.mjs';
import {installLocation} from './location.mjs';
import {modelLabel,modelsFor} from './vehicles.mjs';
import {installPids} from './pids.mjs';
const byId=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clock=t=>Number.isFinite(t)?new Date(t*1000).toLocaleTimeString('zh-TW',{hour12:false,hour:'2-digit',minute:'2-digit',timeZone:'Asia/Taipei'}):'—';
function identity(t,override){
 const kinds=[
  [/TEMU2000|普悠瑪/,'普悠瑪','#E60021'],[/TEMU1000|太魯閣/,'太魯閣','#F28500'],
  [/EMU3000|新自強/,'新自強','#D84315'],[/DR[0-9]+|柴自強/,'柴自強','#FF6F00'],
  [/莒光/,'莒光','#FF9800'],[/復興/,'復興','#0972B0'],[/區間快/,'區間快','#4BE13A'],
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
 let network,graph,source,positions=[],layer,routeLayer,lastFrame=0;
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
 let schedules=new Map(), selectedStation=null, nearest=[],loadedRevision,loadingTimetable=false;
 const stationPanel=document.createElement("section");stationPanel.className="panel";stationPanel.hidden=true;
 const motion=new Map();
 const status=document.createElement('div');status.id='traBetaStatus';status.className='tra-beta-status';status.innerHTML='<span>臺鐵載入中…</span><button type="button" id="traFit">全島</button>';
 const page=document.createElement('section');page.id='traBetaPanel';page.hidden=true;page.className='panel';page.innerHTML='<div id="traResults"></div>';
 bridge.root.after(status,stationPanel);
 bridge.searchRoot.after(page);
 const diagnostics=document.createElement('section');
 diagnostics.innerHTML='<h3>臺鐵定位診斷</h3><button type="button">匯出定位資料</button>';
 bridge.more?.append(diagnostics);
 installAdmin(bridge.more,timetable);
 const location=installLocation(bridge);
 const pids=installPids({
  schedules:()=>schedules.values(),positions:()=>positions,network:()=>network,name:id=>name(id),
  kind:({schedule,train})=>{const {kind,color}=identity(train??{...schedule,model:modelsFor(schedule)[0]},schedule.override);return {name:kind,color};},
  open:key=>select(key,true),
 });
 diagnostics.querySelector('button').onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify(positions,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='tra-positions.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 stationPanel.innerHTML='<div class="row spread"><b>附近 5 個車站</b><button type="button" id="traGps">使用 GPS</button></div><input id="traStationSearch" aria-label="搜尋車站" placeholder="搜尋車站"><p id="traGpsStatus" role="status"></p><div id="traStations"></div><div id="traBoard"></div>';
 const stationData=()=>[
  ...Object.values(network?.stations??{}).filter(s=>!s.id.startsWith('X-')).map(s=>({...s,line:'臺鐵',system:'tra',color:'#080981'})),
  ...(bridge.stations?.()??[]),
 ];
 function renderStations(){
  const q=byId('traStationSearch').value.trim();
  const list=q?stationData().filter(s=>s.name?.includes(q)||s.id.includes(q)).slice(0,30):nearest;
  byId('traStations').innerHTML=list.map((s,i)=>'<button class="tra-row tra-station-row" data-station-index="'+i+'"><span class="tra-station-icon" style="background:'+esc(s.color||'#0875af')+'" aria-hidden="true">▣</span><span><b>'+esc(s.name)+'</b><small style="color:'+esc(s.color||'#0875af')+'">'+esc(s.line)+'</small></span><span>'+(s.distance==null?'':s.distance<1000?Math.round(s.distance)+' m':(s.distance/1000).toFixed(2)+' km')+'　›</span></button>').join('');
  byId('traStations').onclick=e=>{
   const button=e.target.closest('[data-station-index]');if(!button)return;
   const station=list[Number(button.dataset.stationIndex)];
   selectedStation=station.system==='tra'?station:null;
   if(!selectedStation)bridge.openStation?.(station.id);
   renderBoard();
  };
 }
 function renderBoard(){
  const board=byId('traBoard');
  bridge.stationRoot.classList.toggle('tra-board-selected',!!selectedStation);
  if(!selectedStation){board.replaceChildren();return;}
  const now=Date.now()/1000;
  const arrivals=positions.flatMap(train=>{
   const schedule=schedules.get(train.key);
   const base=Date.parse(schedule?.day+'T00:00:00+08:00')/1000;
   const stops=schedule?.stops??[];
   const next=stops.findIndex(stop=>stop.id===train.next);
   return stops.flatMap((stop,i)=>{
    if(stop.id!==selectedStation.id)return [];
    if(!train.to&&train.from===stop.id)return [{train,at:now,stopped:true}];
    if(next>=0&&i<next)return [];
    const at=i===next&&Number.isFinite(train.eta)?train.eta:base+stop.arr+train.delay*60;
    return at>=now?[{train,at}]:[];
   });
  }).sort((a,b)=>a.at-b.at);
  board.innerHTML='<div class="row spread"><h3>'+esc(selectedStation.name)+'</h3><button type="button" class="tra-pids-launch">PIDS 看板</button></div>'+[0,1].map(direction=>
   '<h4>'+(direction===0?'順行':'逆行')+'</h4>'+
   (arrivals.filter(r=>Number(r.train.direction)===direction).map(({train,at,stopped})=>
    '<button class="tra-row" data-board-key="'+esc(train.key)+'">'+esc(identity(train,editFor(train)).name)+' · 往 '+esc(name(train.dest))+' · '+(stopped?'停靠中':clock(at))+'</button>'
   ).join('')||'<p>目前沒有可顯示的列車</p>')
  ).join('');
 }
 byId('traBoard').onclick=e=>{if(e.target.closest('.tra-pids-launch')){pids.show(selectedStation);return;}const b=e.target.closest('[data-board-key]');if(b)select(b.dataset.boardKey,true);};
 byId('traStationSearch').oninput=renderStations;
 byId('traGps').onclick=()=>{
  const state=byId('traGpsStatus');
  if(!navigator.geolocation){state.textContent='目前無法使用 GPS';return;}
  state.textContent='正在取得位置';
  navigator.geolocation.getCurrentPosition(({coords})=>{
   nearest=stationData().filter(s=>s.ll?.every(Number.isFinite)).map(s=>{
    const rad=Math.PI/180;
    const a=Math.sin((s.ll[0]-coords.latitude)*rad/2)**2+
     Math.cos(coords.latitude*rad)*Math.cos(s.ll[0]*rad)*Math.sin((s.ll[1]-coords.longitude)*rad/2)**2;
    return {...s,distance:12742000*Math.asin(Math.sqrt(Math.min(1,a)))};
   }).sort((a,b)=>a.distance-b.distance).slice(0,5);
   state.textContent='';byId('traStationSearch').value='';renderStations();
  },()=>{state.textContent='無法取得位置，可手動搜尋車站';},{timeout:10000,maximumAge:30000});
 };
 bridge.onPage?.(current=>{
  stationPanel.hidden=current!=='station';
  status.hidden=current!=='map';
  page.hidden=current!=='search';
  if(current==='search')renderList();
 });
 bridge.onQuery?.(renderList);
 const name=id=>network?.stations[id]?.name||id||'—';
 const label=t=>t.delayKnown===false?'依時刻表推算':t.delay>0?'晚 '+t.delay+' 分':t.delay<0?'早 '+(-t.delay)+' 分':'準點';
 function renderList(){
  if(page.hidden)return;
  const q=bridge.query().trim().toLowerCase();
  const trains=[
   ...positions.map(t=>{
    const edit=editFor(t);
    return {id:t.key,title:identity(t,edit).name,type:[edit?.model||t.model,carSummary(edit),edit?.frontUnit,edit?.rearUnit].filter(Boolean).join(' · '),
     consist:edit?.consist||t.consist,dest:name(t.dest),line:'臺鐵',tra:true};
   }),
   ...bridge.metroTrains(),
  ].filter(t=>!q||[t.title,t.consist,t.type,t.dest,t.line].join(' ').toLowerCase().includes(q));
  const results=byId('traResults');
  const html=trains.map(t=>'<button class="tra-row" '+(t.tra?'data-tra-key':'data-metro-key')+'="'+esc(t.id)+'"><span><b>'+esc(t.title)+'</b><small>'+esc([t.line,t.consist,t.type].filter(Boolean).join(' · '))+'</small></span><span>往 '+esc(t.dest)+'　›</span></button>').join('')||'<p>沒有符合的列車</p>';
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
  const entry={at:now,rows:cache?.rows??[]};
  histories.set(key,entry);
  get('/api/tra-history?key='+encodeURIComponent(key)).then(result=>{
   entry.rows=Array.isArray(result.history)?result.history:[];
   bridge.refreshTRA();
  }).catch(()=>{});
 }
 function select(key,detail=false){
  bridge.selectTRA((passing=false,showDetail=false)=>{
   const t=positions.find(x=>x.key===key);
   if(!t)return null;
   const edit=editFor(t), title=identity(t,edit);
   const schedule=schedules.get(t.key);
   let plan=[],passPlan=null;
   if(showDetail&&schedule){
    loadHistory(key);
    if(!routeCache.has(key))routeCache.set(key,graph.route(schedule));
    const history=[...(histories.get(key)?.rows??[]),t.anchor].filter(Boolean);
    if(passing)passPlan=planFor(t,schedule,routeCache.get(key));
    plan=timetableRows(schedule,routeCache.get(key),history,passing,Date.now(),passPlan?.times);
   }
   const ids=plan.map(stop=>stop.id);
   const at=ids.indexOf(t.from),next=ids.indexOf(t.next),to=ids.indexOf(t.to);
   const progress=t.to?(at>=0&&to>at?(at+to)/2:next>0?next-.5:null):at>=0?at:null;
   const marker=markers.get(key)?.getLatLng();
   return {title:title.name,color:title.color,dest:name(t.dest),position:t.to?name(t.from)+' → '+name(t.to):name(t.from)+' · 停站',
    equipment:edit?[edit.model||t.model,
     edit.frontUnit?'前端車頭 '+edit.frontUnit:null,
     carSummary(edit),edit.rearUnit?'後端車頭 '+edit.rearUnit:null,
     edit.consist,edit.carCount?edit.carCount+' 輛':null].filter(Boolean).join(' · '):'',
    model:schedule?modelLabel(schedule,t.type):'',speed:t.speed,delay:t.delayKnown===false?null:t.delay*60,label:label(t),ids,plan,passState:passPlan?.state,progress,stationName:name,ll:marker?[marker.lat,marker.lng]:t.ll};
  },detail);
 }
 const markers=new Map();
 function draw(){
  const map=bridge.map();if(!map||!window.L)return;
  if(!layer){routeLayer=L.layerGroup().addTo(map);layer=L.layerGroup().addTo(map);
   for(const e of network.edges)L.polyline(e.ll,{color:'#080981',weight:4,opacity:.82,interactive:false,smoothFactor:1}).addTo(routeLayer);
   for(const s of Object.values(network.stations))if(!s.id.startsWith('X-'))L.circleMarker(s.ll,{radius:2.2,color:'#687381',weight:1,fillColor:'#fff',fillOpacity:1}).bindTooltip(esc(s.name)).addTo(routeLayer);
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
   renderList();bridge.refreshTRA();renderBoard();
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
  source=new EventSource('/api/tra-positions');
  source.onmessage=e=>{
   const frame=JSON.parse(e.data),now=performance.now();
   if(Date.now()-frame.publishedAt>15000)return;
   const previous=new Map(positions.map(t=>[t.key,t]));
   const pending=(frame.pendingKeys??[]).map(key=>previous.get(key))
    .filter(t=>t&&Date.now()-t.lastSeen<180000);
   positions=[...frame.positions,...pending].filter(t=>!(t.finished&&!t.to&&t.from===t.dest));
   for(const key of histories.keys())if(!positions.some(t=>t.key===key))histories.delete(key);
   motion.clear();
   for(const t of positions){
    const marker=markers.get(t.key),before=previous.get(t.key);
    if(marker&&Date.now()-lastFrame<3000&&before?.correction===t.correction&&before.anchor?.time===t.anchor?.time&&before.delay===t.delay){
     const point=marker.getLatLng();
     motion.set(t.key,{from:[point.lat,point.lng],to:t.ll,at:now});
    }
   }
   lastFrame=Date.now();
   if(frame.scheduleRevision&&frame.scheduleRevision!==loadedRevision)timetable();
   setStatus(positions.length+' 列'+(frame.pending?'｜推演中 '+frame.pending:'')+(Date.now()-frame.sourceAt>180000?'｜臺鐵資料中斷，依時刻表推算':''));
   draw();renderList();bridge.refreshTRA();renderBoard();
  };
  source.onerror=()=>setStatus('位置連線中斷，正在重新連線');
  setInterval(()=>{
   if(lastFrame&&Date.now()-lastFrame>15000){
    setStatus('等待 Mac mini 回傳');
    if(Date.now()-lastFrame>180000&&positions.length){positions=[];motion.clear();draw();renderList();bridge.refreshTRA();renderBoard();}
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
