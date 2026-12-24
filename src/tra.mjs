import {DurableObject} from 'cloudflare:workers';
import {Network,normalizeTimetable,dateKey,DAY,timestamp,stationID,chooseService,timeAt} from '../public/tra-beta/routing.mjs';
import {ingest} from './tra-ingest.mjs';
const API='https://tdx.transportdata.tw/api/basic/v3/Rail/TRA/';
const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8'};
const response=(body,status=200)=>Response.json(body,{headers,status});
async function loadLive(storage){const entries=await storage.list({prefix:'livebatch:'});return Object.fromEntries([...entries.values()].flat().map(r=>[r.key,r]));}
async function saveLive(storage,trains){
 const old=await storage.list({prefix:'livebatch:'});let chunks=[],chunk=[],size=0;
 for(const r of Object.values(trains)){
  const n=new TextEncoder().encode(JSON.stringify(r)).length+4;
  if(size+n>80000&&chunk.length){chunks.push(chunk);chunk=[];size=0;}
  chunk.push(r);size+=n;
 }
 if(chunk.length)chunks.push(chunk);
 for(let i=0;i<chunks.length;i++)await storage.put('livebatch:'+i,chunks[i]);
 for(const k of old.keys())if(Number(k.split(':')[1])>=chunks.length)await storage.delete(k);
}
async function fetchJSON(url,token,init={}){
 const r=await fetch(url,{...init,headers:{...(init.headers||{}),...(token?{Authorization:'Bearer '+token}:{})},signal:AbortSignal.timeout(18000)});
 if(!r.ok)throw Error('TDX HTTP '+r.status);return r.json();
}
export class TraCache extends DurableObject{
 constructor(ctx,env){super(ctx,env);this.ctx=ctx;this.env=env;this.inflight=null;}
 async token(){
  const old=await this.ctx.storage.get('token');if(old?.expires>Date.now()+60000)return old.value;
  if(!this.env.TDX_CLIENT_ID||!this.env.TDX_CLIENT_SECRET)throw Error('TDX credentials not configured');
  const j=await fetchJSON('https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token',null,{method:'POST',body:new URLSearchParams({grant_type:'client_credentials',client_id:this.env.TDX_CLIENT_ID,client_secret:this.env.TDX_CLIENT_SECRET})});
  if(!j.access_token)throw Error('Invalid token response');
  await this.ctx.storage.put('token',{value:j.access_token,expires:Date.now()+Number(j.expires_in||300)*1000});return j.access_token;
 }
 async getSchedules(now){
  const dates=[dateKey(now),dateKey(now-DAY)],out=[];
  for(const day of dates){const m=await this.ctx.storage.list({prefix:'ttrow:'+day+':'});out.push(...m.values());}
  return out;
 }
 async tick(){
  const now=Date.now(),meta=await this.ctx.storage.get('meta');
  if(meta?.attempt&&now-meta.attempt<50000)return;
  await this.ctx.storage.put('meta',{...meta,attempt:now});
  try{
   const token=await this.token(),day=dateKey(now),yesterday=dateKey(now-DAY);
   const schedules=[];
   for(const d of [day,yesterday]){
    const m=await this.ctx.storage.get('ttmeta:'+d);
    if(!m||now-m.at>6*3600000){
     let data,source='daily';
     try{data=normalizeTimetable(await fetchJSON(API+'DailyTrainTimetable/TrainDate/'+d+'?%24format=JSON',token),d);}
     catch(e){if(m){schedules.push(...(await this.ctx.storage.list({prefix:'ttrow:'+d+':'})).values());continue;}
      const raw=await fetchJSON(API+'GeneralTrainTimetable?%24format=JSON',token),rows=Array.isArray(raw)?raw:raw.TrainTimetables||raw.GeneralTrainTimetables||[];
      const dow=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][new Date(d+'T12:00:00Z').getUTCDay()];
      data=normalizeTimetable(rows.filter(r=>!r.ServiceDay||!!Number(r.ServiceDay[dow])),d);source='general';
     }
     const existing=await this.ctx.storage.list({prefix:'ttrow:'+d+':'});
     for(const [k] of existing)if(!data[k.split(':').at(-1)])await this.ctx.storage.delete(k);
     for(const [no,s] of Object.entries(data))await this.ctx.storage.put('ttrow:'+d+':'+no,s);
     await this.ctx.storage.put('ttmeta:'+d,{at:now,source});schedules.push(...Object.values(data));
    }else schedules.push(...(await this.ctx.storage.list({prefix:'ttrow:'+d+':'})).values());
   }
   const raw=await fetchJSON(API+'TrainLiveBoard?%24format=JSON',token);
   const prev={sourceAt:meta?.sourceAt,trains:await loadLive(this.ctx.storage)};
   const next=ingest(prev,raw,schedules,now);
   if(next===prev)return;
   await saveLive(this.ctx.storage,next.trains);
   const m1=await this.ctx.storage.get('ttmeta:'+day),m2=await this.ctx.storage.get('ttmeta:'+yesterday);
   await this.ctx.storage.put('meta',{attempt:now,sourceAt:next.sourceAt,fetchedAt:now,scheduleRevision:day+':'+m1?.at+':'+m2?.at});
   // Retain current and previous service day only.
   for(const prefix of ['ttrow:','ttmeta:'])for(const [key] of await this.ctx.storage.list({prefix})){if(![day,yesterday].includes(key.split(':')[1]))await this.ctx.storage.delete(key);}
  }catch(e){await this.ctx.storage.put('meta',{...meta,attempt:now,error:String(e.message||e)});}
 }
 async fetch(request){
  const p=new URL(request.url).pathname;
  if(p==='/tick'){if(!this.inflight)this.inflight=this.tick().finally(()=>{this.inflight=null;});await this.inflight;return response({ok:true});}
  const meta=await this.ctx.storage.get('meta');
  if(!meta?.fetchedAt)return response({error:meta?.error||'Waiting for minute cron; configure TDX secrets'},503);
  if(p==='/api/tra-timetable')return response({schedules:await this.getSchedules(Date.now())});
  if(p==='/api/tra-snapshot')return response({...meta,trains:Object.values(await loadLive(this.ctx.storage)).map(r=>({...r,history:r.history.slice(-12)}))});
  return response({error:'Not found'},404);
 }
}
