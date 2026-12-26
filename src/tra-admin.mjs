import {dateKey,DAY,timeAt} from '../public/tra-beta/routing.mjs';
import {MODELS} from '../public/tra-beta/vehicles.mjs';

const cookieName = '__Host-railway-admin';
const sessionLifetime = 4 * 60 * 60 * 1000;
const allowedModels = Object.keys(MODELS).filter(key => key !== 'UNKNOWN');
const encoder = new TextEncoder();
const hex = bytes => [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
const digest = async value => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));

function reply(body, status = 200, session) {
 const headers = new Headers({'Cache-Control':'no-store'});
 if (session !== undefined) {
  headers.set('Set-Cookie', cookieName+'='+session+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+
   (session ? sessionLifetime / 1000 : 0));
 }
 return Response.json(body,{status,headers});
}

async function readBody(request) {
 if (!request.headers.get('Content-Type')?.startsWith('application/json') || !request.body) return null;
 const reader = request.body.getReader(), decoder = new TextDecoder();
 let size = 0, text = '';
 for (;;) {
  const {done,value} = await reader.read();
  if (done) break;
  size += value.byteLength;
  if (size > 2048) {
   await reader.cancel();
   return null;
  }
  text += decoder.decode(value,{stream:true});
 }
 try { return JSON.parse(text + decoder.decode()); } catch { return null; }
}

function validText(value,limit) {
 return typeof value==='string' && value.length<=limit && !/[\u0000-\u001f\u007f]/.test(value);
}

function trainFields(body) {
 const fields = {};
 for (const [key, limit] of [['serviceName',24],['carModel',32],['consist',32],['frontUnit',32],['rearUnit',32]]) {
  const value=body[key]??'';
  if (!validText(value,limit)) return null;
  if (value.trim()) fields[key]=value.trim();
 }
 if (body.model) {
  if (!allowedModels.includes(body.model)) return null;
  fields.model=body.model;
 }
 if (body.outOfService != null && typeof body.outOfService !== 'boolean') return null;
 if (body.outOfService) fields.outOfService=true;
 const groups=body.carGroups??[];
 if(!Array.isArray(groups)||groups.length>16)return null;
 const counts=new Map();
 for(const group of groups){
  if(!validText(group?.model,32)||!group.model.trim()||!Number.isInteger(group.count)||group.count<1||group.count>32)return null;
  const model=group.model.trim().toUpperCase();
  counts.set(model,(counts.get(model)??0)+group.count);
 }
 const carriages=[...counts.values()].reduce((total,count)=>total+count,0);
 const knownUnits=carriages+Number(Boolean(fields.frontUnit))+Number(Boolean(fields.rearUnit));
 if(knownUnits>32)return null;
 if(counts.size){
  fields.carGroups=[...counts].map(([model,count])=>({model,count}));
  delete fields.carModel;
 }
 if (body.carCount != null) {
  if (!Number.isInteger(body.carCount)||body.carCount<Math.max(1,knownUnits)||body.carCount>32) return null;
  fields.carCount=body.carCount;
 }
 return fields;
}

export function canEditRun(schedule, now, live) {
 if (schedule.day===dateKey(now)) return true;
 if (schedule.day!==dateKey(now-DAY)) return false;
 const terminal=schedule.stops.at(-1);
 if (live?.current?.stop && live.current.id===terminal.id) return false;
 const delay=Number.isFinite(live?.delay)?live.delay*60000:0;
 const end=timeAt(schedule,terminal.arr)+delay;
 if (now<end) return true;
 return Boolean(!live?.hidden && live?.current && now-live.lastSeen<120000 && now<end+7200000);
}

export async function traAdmin(request, storage, env, loadLive) {
 const password = env.TRA_ADMIN_PASSWORD;
 if (typeof password !== 'string' || password.length < 20) return reply({error:'管理員功能尚未設定'},503);
 const url = new URL(request.url);
 const action = url.pathname.slice('/api/tra-admin'.length);
 const method = request.method;
 if (method !== 'GET' && request.headers.get('Origin') !== url.origin) return reply({error:'來源驗證失敗'},403);

 if (action === '/login' && method === 'POST') {
  const body = await readBody(request);
  if (typeof body?.username !== 'string' || typeof body?.password !== 'string') return reply({error:'請輸入帳號及密碼'},400);
  const correct = await digest(password), supplied = await digest(body.password);
  let difference = 0;
  for (let i=0;i<correct.length;i++) difference |= correct.charCodeAt(i)^supplied.charCodeAt(i);
  return storage.transaction(async tx => {
   const now = Date.now();
   let rate = await tx.get('admin:loginRate');
   if (!rate || rate.until <= now) rate = {attempts:0,until:now+60000};
   if (rate.attempts >= 10) return reply({error:'登入嘗試過多，請稍後再試'},429);
   if (difference || body.username !== (env.TRA_ADMIN_USERNAME || 'admin')) {
    await tx.put('admin:loginRate',{...rate,attempts:rate.attempts+1});
    return reply({error:'帳號或密碼錯誤'},401);
   }
   await tx.delete('admin:loginRate');
   const session = hex(crypto.getRandomValues(new Uint8Array(32))), id = await digest(session);
   const sessions = (await tx.get('admin:sessions') ?? []).filter(entry=>entry.until>now && entry.auth===correct).slice(-9);
   await tx.put('admin:sessions',[...sessions,{id,auth:correct,until:now+sessionLifetime}]);
   return reply({ok:true},200,session);
  });
 }

 const session = request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-railway-admin=([0-9a-f]{64})(?:;|$)/)?.[1];
 if (!session) return reply({error:'請先登入'},401);
 const sessionId = await digest(session), auth = await digest(password);
 const body = method === 'PUT' ? await readBody(request) : null;
 return storage.transaction(async tx => {
  const now = Date.now(), day = dateKey(now);
  const sessions = await tx.get('admin:sessions') ?? [];
  if (!sessions.some(s=>s.id===sessionId && s.auth===auth && s.until>now)) return reply({error:'登入已過期'},401);
  if (action === '/logout' && method === 'POST') {
   await tx.put('admin:sessions',sessions.filter(s=>s.id!==sessionId));
   return reply({ok:true},200,'');
  }
  if (action !== '/trains') return reply({error:'找不到管理功能'},404);
  const yesterday = dateKey(now-DAY);
  if (method === 'GET') {
   const [todayRows, previousRows, overrides, live] = await Promise.all([
    tx.list({prefix:'ttrow:'+day+':'}), tx.list({prefix:'ttrow:'+yesterday+':'}),
    tx.list({prefix:'override:'}),loadLive(tx),
   ]);
   const schedules=[...todayRows.values(),...previousRows.values()];
   return reply({day,models:allowedModels,trains:schedules.filter(s=>canEditRun(s,now,live[s.day+':'+s.no])).map(s=>({
    day:s.day,no:s.no,name:s.name,override:overrides.get('override:'+s.day+':'+s.no)??{},
   }))});
  }
  if (method !== 'PUT') return reply({error:'方法不支援'},405);
  if (![day,yesterday].includes(body?.day) || typeof body.no !== 'string' || !/^[A-Za-z0-9]{1,12}$/.test(body.no)) {
   return reply({error:'只能修改當日班次或仍在營運的跨夜班次'},400);
  }
  const runKey=body.day+':'+body.no;
  const schedule=await tx.get('ttrow:'+runKey);
  if (!schedule) return reply({error:'找不到這個班次'},404);
  const live=body.day===yesterday?(await loadLive(tx))[runKey]:undefined;
  if (!canEditRun(schedule,now,live)) return reply({error:'這趟跨夜班次已結束'},400);
  const fields = trainFields(body);
  if (!fields) return reply({error:'車輛資料格式有誤'},400);
  const key = 'override:'+runKey;
  if (Object.keys(fields).length) await tx.put(key,fields);
  else await tx.delete(key);
  await tx.put('admin:revision',(await tx.get('admin:revision')??0)+1);
  return reply({ok:true,override:fields});
 });
}
