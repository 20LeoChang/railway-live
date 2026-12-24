const byId=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clock=t=>Number.isFinite(t)?new Date(t*1000).toLocaleTimeString('zh-TW',{hour12:false,timeZone:'Asia/Taipei'}):'—';
const colors={'1101':'#e05b36','1107':'#d22448','110G':'#334d7b','110H':'#334d7b','110K':'#334d7b','110M':'#334d7b'};
export async function install(bridge){
 let network,worker,positions=[],layer,routeLayer,chosen=null,loading=false,lastTT=0,dataSource=0;
 const status=document.createElement('div');status.id='traBetaStatus';status.className='tra-beta-status';status.innerHTML='<b>臺鐵 Beta</b> <span>載入路線資料…</span><button type="button" id="traFit">全島</button><button type="button" id="traList">列車</button>';
 const page=document.createElement('section');page.id='traBetaPanel';page.hidden=true;page.className='tra-beta-panel';page.innerHTML='<div class="row spread"><b>臺鐵列車</b><button id="traClose">關閉</button></div><input id="traQuery" placeholder="搜尋車次、車種或車站" autocomplete="off"><div id="traResults"></div>';
 const info=document.createElement('section');info.id='traBetaInfo';info.hidden=true;info.className='tra-beta-info';
 bridge.root.after(status);document.body.append(page,info);
 byId('traClose').onclick=()=>page.hidden=true;
 byId('traList').onclick=()=>{page.hidden=!page.hidden;renderList();};
 byId('traQuery').oninput=renderList;
 const name=id=>network?.stations[id]?.name||id||'—';
 const label=t=>t.delay>0?'晚 '+t.delay+' 分':t.delay<0?'早 '+(-t.delay)+' 分':'準點';
 function filtered(){const q=byId('traQuery').value.trim().toLowerCase();return positions.filter(t=>!q||[t.no,t.model,t.name,name(t.from),name(t.to),name(t.dest)].join(' ').toLowerCase().includes(q));}
 function renderList(){if(page.hidden)return;byId('traResults').innerHTML=filtered().map(t=>'<button class="tra-row" data-tra-key="'+esc(t.key)+'"><span><b>'+esc(t.no)+' 次</b> '+esc(t.name||t.model)+'<small>'+esc(name(t.from))+(t.to?' → '+esc(name(t.to)):' · 停站')+'</small></span><span>'+esc(label(t))+'<small>往 '+esc(name(t.dest))+'</small></span></button>').join('')||'<p>目前沒有可顯示的臺鐵列車。</p>';}
 byId('traResults').onclick=e=>{const b=e.target.closest('[data-tra-key]');if(b){select(b.dataset.traKey,true);page.hidden=true;}};
 function select(key,pan=false){chosen=key;const t=positions.find(x=>x.key===key);if(pan&&t&&bridge.map())bridge.map().setView(t.ll,12);renderInfo();}
 function renderInfo(){const t=positions.find(x=>x.key===chosen);info.hidden=!t;if(!t)return;
  const now=Date.now()/1000;const next=t.next?name(t.next):'終點';
  const html='<div class="row spread"><b>'+esc(t.no)+' 次 '+esc(t.name||t.model)+'</b><button id="traInfoClose">關閉</button></div><p>往 '+esc(name(t.dest))+' · '+esc(label(t))+'</p><div class="tra-metrics"><span><small>推估速度</small><b>'+t.speed.toFixed(1)+' km/h</b></span><span><small>運轉狀態</small><b>'+esc(t.phase)+'</b></span><span><small>下一停靠站</small><b>'+esc(next)+'</b></span></div><p>'+esc(name(t.from))+(t.to?' → '+esc(name(t.to)):' · 停站')+' · 表定調整 '+clock(t.eta)+'</p><small>車頭位置推估｜'+esc(t.model)+'｜有效粒子 '+t.validParticles+'/256｜80% 位置區間 '+Math.round(t.p90-t.p10)+' m<br>定位來源：'+esc(name(t.anchor.id))+'，'+esc(clock(t.anchor.time/1000))+' CTC 紀錄（非 GPS）</small><div><button id="traDebug">匯出系集</button></div>';
  if(info.innerHTML!==html){info.innerHTML=html;byId('traInfoClose').onclick=()=>{chosen=null;info.hidden=true;};byId('traDebug').onclick=()=>worker.postMessage({kind:'debug',key:chosen});}
 }
 const markers=new Map();
 function draw(){
  const map=bridge.map();if(!map||!window.L)return;
  if(!layer){routeLayer=L.layerGroup().addTo(map);layer=L.layerGroup().addTo(map);
   for(const e of network.edges)L.polyline(e.ll,{color:'#606f80',weight:2,opacity:.62,interactive:false,smoothFactor:1}).addTo(routeLayer);
   for(const s of Object.values(network.stations))if(!s.id.startsWith('X-'))L.circleMarker(s.ll,{radius:2.2,color:'#687381',weight:1,fillColor:'#fff',fillOpacity:1}).bindTooltip(esc(s.name)).addTo(routeLayer);
  }
  const seen=new Set();
  for(const t of positions){
   seen.add(t.key);const c=colors[t.type]||(/EMU|DR/.test(t.model)&&!t.type.startsWith('110')?'#397962':'#9b4c24'),html='<div class="tra-marker" style="--tra-color:'+c+'"><div class="tra-arrow" style="transform:rotate('+Math.round(t.bearing)+'deg)"><i></i></div><div class="tra-face"><span></span><i></i><i></i></div><b>'+esc(t.no)+'</b></div>';
   let m=markers.get(t.key);
   if(!m){m=L.marker(t.ll,{icon:L.divIcon({html,className:'tra-icon',iconSize:[0,0]}),zIndexOffset:180}).addTo(layer).on('click',()=>select(t.key));markers.set(t.key,m);}
   else{m.setLatLng(t.ll);if(m._html!==html)m.setIcon(L.divIcon({html,className:'tra-icon',iconSize:[0,0]}));}
   m._html=html;
  }
  for(const [k,m] of markers)if(!seen.has(k)){m.remove();markers.delete(k);}
 }
 byId('traFit').onclick=()=>{if(bridge.map())bridge.map().fitBounds([[21.9,120.1],[25.3,122.0]],{padding:[20,20]});};
 function setStatus(s){status.querySelector('span').textContent=s;}
 async function get(path){const r=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(20000)});const d=await r.json();if(!r.ok)throw Error(d.error||'HTTP '+r.status);return d;}
 async function refresh(){
  if(loading||document.hidden||!worker)return;loading=true;
  try{
   const feed=await get('/api/tra-snapshot');dataSource=feed.sourceAt;
   if(Date.now()-lastTT>6*3600000||feed.scheduleRevision!==window.__traScheduleRevision){const tt=await get('/api/tra-timetable');worker.postMessage({kind:'timetable',schedules:tt.schedules});lastTT=Date.now();window.__traScheduleRevision=feed.scheduleRevision;}
   worker.postMessage({kind:'feed',data:feed});
  }catch(e){setStatus('等待即時資料：'+e.message);if(Date.now()-dataSource>180000){positions=[];draw();renderList();renderInfo();}}
  finally{loading=false;}
 }
 try{
  network=await get('/tra-beta/network.json');
  if(!bridge.map()&&!window.L){
   const css=document.createElement('link');css.rel='stylesheet';css.href='/tra-beta/vendor/leaflet.css';document.head.append(css);
   await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/tra-beta/vendor/leaflet.js';script.onload=resolve;script.onerror=reject;document.head.append(script);});
   bridge.initMap?.();
  }
  worker=new Worker('/tra-beta/simulation-worker.mjs',{type:'module'});
  worker.onerror=e=>setStatus('運算錯誤：'+e.message);
  worker.onmessage=e=>{
   const m=e.data;
   if(m.kind==='error'){setStatus(m.error);return;}
   if(m.kind==='positions'){
    const stale=Date.now()-m.sourceAt>180000;
    positions=stale?[]:m.positions;setStatus((stale?'來源延遲｜':'')+positions.length+' 列'+(m.pending?'｜推演中 '+m.pending:'')+(m.invalid?'｜模型異常 '+m.invalid:'')+(m.error?'｜'+m.error:''));
    draw();renderList();renderInfo();
   }
   if(m.kind==='debug'){
    const url=URL.createObjectURL(new Blob([JSON.stringify(m,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='TRA-'+m.key.replace(':','-')+'-particles.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
   }
  };
  worker.postMessage({kind:'network',data:network});draw();await refresh();
  setInterval(refresh,60000);
  document.addEventListener('visibilitychange',()=>{worker.postMessage({kind:'visible',value:!document.hidden});if(!document.hidden)refresh();});
  window.addEventListener('pageshow',refresh);
  bridge.onRefresh?.(refresh);
 }catch(e){setStatus('載入失敗：'+e.message);}
 return {refresh,positions:()=>positions,network};
}
