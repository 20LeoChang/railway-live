export function installAdmin(parent, onUpdate) {
 const box = document.createElement('details');
 box.className = 'tra-admin';
 box.innerHTML = `<summary>臺鐵車次管理</summary>
  <p role="status" data-status></p>
  <form data-login hidden>
   <label>管理員帳號<input name="username" autocomplete="username" required maxlength="64"></label>
   <label>密碼<input name="password" type="password" autocomplete="current-password" required maxlength="256"></label>
   <button type="submit">登入</button>
  </form>
  <form data-editor hidden>
   <p data-day></p>
   <label>車次<select name="no" required></select></label>
   <label>車種<input name="serviceName" maxlength="24" placeholder="沿用班表"></label>
   <label>動力車型<select name="model"></select></label>
   <label>前端車頭（開往目的地的一端）<input name="frontUnit" maxlength="32" placeholder="例如 E1019"></label>
   <label>後端車頭<input name="rearUnit" maxlength="32" placeholder="例如 E1020"></label>
   <fieldset>
    <legend>車廂編成</legend>
    <label data-legacy-car hidden>原車廂型號<input name="carModel" maxlength="32"></label>
    <div data-car-groups></div>
    <datalist id="traCarModels"><option value="PPT1000"></option><option value="PPT2000"></option></datalist>
    <button data-add-group type="button">新增車廂組</button>
   </fieldset>
   <label>編組<input name="consist" maxlength="32" placeholder="例如 E1019／E1020"></label>
   <label>總車輛數（含車頭）<input name="carCount" type="number" min="1" max="32" placeholder="沿用原資料"></label>
   <label class="tra-admin-check"><input name="outOfService" type="checkbox">不載客（顯示於 PIDS 看板）</label>
   <div class="row">
    <button type="submit">儲存</button>
    <button type="button" data-reset>還原此車次</button>
    <button type="button" data-logout>登出</button>
   </div>
  </form>`;
 parent?.append(box);
 const login = box.querySelector('[data-login]');
 const editor = box.querySelector('[data-editor]');
 const status = box.querySelector('[data-status]');
 const fields = editor.elements;
 const runKey = t => t.day+':'+t.no;
 const groupList=box.querySelector('[data-car-groups]');
 const addGroupButton=box.querySelector('[data-add-group]');
 const legacyLabel=box.querySelector('[data-legacy-car]');
 function addGroup(values={}){
  if(groupList.childElementCount>=16)return;
  const row=document.createElement('div');
  row.className='tra-admin-car-group';
  row.innerHTML='<label>車廂型號<input data-car-model list="traCarModels" maxlength="32" required></label>'+
   '<label>節數<input data-car-count type="number" min="1" max="32" required></label>'+
   '<button type="button">移除</button>';
  row.querySelector('[data-car-model]').value=values.model??'';
  row.querySelector('[data-car-count]').value=values.count??1;
  row.querySelector('button').onclick=()=>{row.remove();addGroupButton.disabled=false;};
  groupList.append(row);
  addGroupButton.disabled=groupList.childElementCount>=16;
 }
 addGroupButton.onclick=()=>addGroup();

 let data;
 let busy = false;

 async function request(action, method='GET', payload) {
  const response = await fetch('/api/tra-admin/'+action,{
   method,credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(10000),
   ...(payload===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error||'管理功能暫時無法使用'),{status:response.status});
  return result;
 }

 function chooseTrain() {
  const train = data.trains.find(t=>runKey(t)===fields.no.value);
  for (const key of ['serviceName','model','carModel','consist','carCount','frontUnit','rearUnit']) fields[key].value = train?.override[key] ?? '';
  fields.outOfService.checked=Boolean(train?.override.outOfService);
  legacyLabel.hidden=!fields.carModel.value;
  groupList.replaceChildren();
  addGroupButton.disabled=false;
  for(const group of train?.override.carGroups??[])addGroup(group);
 }
 fields.no.addEventListener('change',chooseTrain);

 async function refresh() {
  const current = await request('trains');
  const prev = fields.no.value;
  data = current;
  editor.querySelector('[data-day]').textContent = '臺北日期 '+data.day+' · 包含仍在運行的跨夜班次';
  fields.no.replaceChildren(...data.trains.sort((a,b)=>a.no.localeCompare(b.no,'zh-TW',{numeric:true}))
   .map(t=>new Option(t.no+' 次 '+(t.name||'')+' · '+t.day,runKey(t))));
  if ([...fields.no.options].some(option=>option.value===prev)) fields.no.value=prev;
  fields.model.replaceChildren(new Option('自動判定',''),...data.models.map(key=>new Option(key,key)));
  login.hidden=true;
  editor.hidden=false;
  editor.querySelector('[type="submit"]').disabled=!data.trains.length;
  box.querySelector('[data-reset]').disabled=!data.trains.length;
  chooseTrain();
 }

 async function run(action) {
  if (busy) return;
  busy = true;
  status.textContent='處理中…';
  try {
   status.textContent=(await action())||'';
  } catch (error) {
   status.textContent=error.message;
   if (error.status===401) { editor.hidden=true; login.hidden=false; }
  } finally { busy=false; }
 }

 box.addEventListener('toggle',()=>{if(box.open)run(refresh);});
 login.addEventListener('submit',event=>{
  event.preventDefault();
  run(async()=>{
   const {username,password}=login.elements;
   try { await request('login','POST',{username:username.value,password:password.value}); }
   finally { password.value=''; }
   await refresh();
  });
 });

 async function save(reset) {
  const train=data.trains.find(t=>runKey(t)===fields.no.value);
  if(!train)return;
  const {no,day}=train;
  const result=await request('trains','PUT',{
   day,no,
   serviceName:reset?'':fields.serviceName.value,
   model:reset?'':fields.model.value,
   carModel:reset?'':fields.carModel.value,
   frontUnit:reset?'':fields.frontUnit.value,
   rearUnit:reset?'':fields.rearUnit.value,
   carGroups:reset?[]:[...groupList.children].map(row=>({
    model:row.querySelector('[data-car-model]').value,
    count:row.querySelector('[data-car-count]').valueAsNumber,
   })),
   consist:reset?'':fields.consist.value,
   outOfService:!reset&&fields.outOfService.checked,
   carCount:reset||!fields.carCount.value?null:fields.carCount.valueAsNumber,
  });
  train.override=result.override;
  if(fields.no.value===runKey(train))chooseTrain();
  onUpdate();
  return reset?'已還原 '+no+' 次':'已儲存 '+no+' 次';
 }

 editor.addEventListener('submit',event=>{event.preventDefault();run(()=>save(false));});
 box.querySelector('[data-reset]').addEventListener('click',()=>run(()=>save(true)));
 box.querySelector('[data-logout]').addEventListener('click',()=>run(async()=>{
  await request('logout','POST');
  data=undefined;
  editor.hidden=true;
  login.hidden=false;
  return '已登出';
 }));
}
