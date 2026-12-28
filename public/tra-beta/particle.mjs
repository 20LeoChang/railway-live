import {drawModel,modelsFor,passOffset,resistance,traction} from './vehicles.mjs';
import {dateStart} from './routing.mjs';
import {DEAD,NEUTRAL} from './neutral.mjs';
export const N=256,DT=.1,PERCENTILES=[1,5,10,20,30,40,50,60,70,80,90,95,99,100];
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),mix=(a,b,t)=>a+(b-a)*t;
function rng(seed){let n=seed>>>0||1;return ()=>{n^=n<<13;n^=n>>>17;n^=n<<5;return (n>>>0)/4294967296;};}
function hash(s){let h=2166136261;for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0;}
function normal(r){return Math.sqrt(-2*Math.log(Math.max(1e-12,r())))*Math.cos(2*Math.PI*r());}
export function quantile(values,weights,p){const ids=Array.from({length:values.length},(_,i)=>i).sort((a,b)=>values[a]-values[b]);let sum=0;for(const i of ids){sum+=weights[i];if(sum>=p)return i;}return ids.at(-1);}
export function ess(w){let x=0;for(const v of w)x+=v*v;return 1/x;}
export function normalize(log){let max=Math.max(...log);if(!Number.isFinite(max))return null;let w=Float64Array.from(log,x=>Math.exp(x-max)),s=w.reduce((a,b)=>a+b,0);if(!s)return null;return w.map(x=>x/s);}
export function systematic(w,r){const a=new Uint16Array(w.length);let i=0,c=w[0],z=r()/w.length;for(let j=0;j<w.length;j++){const u=z+j/w.length;while(u>c&&i<w.length-1)c+=w[++i];a[j]=i;}return a;}
export class Profile{
 constructor(route,section){
  this.route=route;this.section=section;this.legs=route.legs.filter(e=>e.section===section);this.visits=route.visits.filter(e=>e.section===section);this.start=this.visits[0]?.x??0;this.end=this.visits.at(-1)?.x??this.start;
  this.stops=this.visits.filter(s=>s.stop);
  this.ds=25;this.n=Math.max(2,Math.ceil((this.end-this.start)/this.ds)+1);this.ds=(this.end-this.start)/(this.n-1)||25;
  this.grades=new Float32Array(this.n);this.curves=new Float32Array(this.n);this.limits=Array.from({length:4},()=>new Float32Array(this.n));
  let j=0;for(let i=0;i<this.n;i++){const x=this.start+i*this.ds;while(j+1<this.legs.length&&x>this.legs[j].end)j++;const l=this.legs[j];if(!l)continue;const a=clamp((x-l.start)/l.e.length,0,1),z=Math.round((l.reverse?1-a:a)*(l.e.ll.length-1));this.grades[i]=l.e.grade[z]*(l.reverse?-1:1);this.curves[i]=l.e.radius?600/Math.max(100,l.e.radius[z]):0;for(let c=0;c<4;c++)this.limits[c][i]=l.e.limits[z][c]/3.6;}
  this.envelopes=new Map();
  // Neutral sections along this run, as the position of the train's front where power is lost.
  this.dead=this.legs.flatMap(l=>NEUTRAL.filter(([,a,b])=>(a===l.a&&b===l.b)||(a===l.b&&b===l.a)).map(([,a,,metres])=>(a===l.a?l.start+metres:l.end-metres)-DEAD/2)).sort((a,b)=>a-b);
  this.lastDead=new Float64Array(this.n).fill(-Infinity);
  for(let i=0,k=0;i<this.n;i++){while(k<this.dead.length&&this.dead[k]<=this.start+(i+1)*this.ds)k++;if(k)this.lastDead[i]=this.dead[k-1];}
 }
 // The front is past the start of a neutral section and the rear has not left it.
 powerless(x,length){const from=this.lastDead[clamp(Math.floor((x-this.start)/this.ds),0,this.n-1)];return x>=from&&x<from+DEAD+length;}
 envelope(model,stop,braking){
  // Braking capability bucket; backward speed envelope anticipates all restrictions + stopping.
  const dec=Math.floor(braking*50)/50||.02,k=model.col+':'+model.vmax+':'+(model.approach?.metres??0)+':'+stop.x+':'+dec;
  if(this.envelopes.has(k))return this.envelopes.get(k);
  const n=clamp(Math.ceil((stop.x-this.start)/this.ds),0,this.n-1),a=new Float32Array(n+1);a[n]=0;
  for(let i=n-1;i>=0;i--){const remain=Math.min(this.ds,Math.max(0,stop.x-(this.start+i*this.ds)));a[i]=Math.min(model.vmax/3.6,this.limits[model.col][i],Math.sqrt(a[i+1]**2+2*dec*remain));if(model.approach&&stop.x-(this.start+i*this.ds)<=model.approach.metres)a[i]=Math.min(a[i],model.approach.speed);}
  if(this.envelopes.size>=96)this.envelopes.delete(this.envelopes.keys().next().value);this.envelopes.set(k,a);return a;
 }
 sample(x,model,stop,braking){
  let z=clamp((x-this.start)/this.ds,0,this.n-1),i=Math.floor(z);const a=this.envelope(model,stop,braking),j=Math.min(i,a.length-1),v=a[j]||0;
  // Spatial interpolation in kinetic energy, exact terminal approach.
  const at=i>=this.n-1?v:Math.sqrt(Math.max(0,mix(v*v,(a[Math.min(j+1,a.length-1)]||0)**2,z-i)));
  return {grade:this.grades[i]||0,curve:this.curves[i]||0,cap:Math.min(model.vmax/3.6,this.limits[model.col][i]||0,at,Math.sqrt(Math.max(0,2*braking*(stop.x-x))))};
 }
 locate(x){
  if(!this.legs.length){const s=this.route.station[this.visits[0]?.id];return {ll:s?.ll||null,bearing:0,from:s?.id,to:null};}
  let l=this.legs.find(l=>x<=l.end)||this.legs.at(-1),f=clamp((x-l.start)/l.e.length,0,1),z=(l.reverse?1-f:f)*(l.e.ll.length-1),i=Math.min(l.e.ll.length-2,Math.floor(z)),a=l.e.ll[i],b=l.e.ll[i+1],u=z-i;
  return {ll:[mix(a[0],b[0],u),mix(a[1],b[1],u)],bearing:(Math.atan2((b[1]-a[1])*Math.cos(a[0]*Math.PI/180),b[0]-a[0])*180/Math.PI+(l.reverse?180:0)+360)%360,from:l.a,to:l.b};
 }
}
const FIELDS=['x','v','mass','throttle','brake','bias','ou','phase','phaseAge','next','release','cross','lastCross','stopError','violations','crossIndex','service','late'];
const HOLD_LIMIT=5000, SHORT_OF_STOP=150, AT_DOOR=5; // metres
const LATE=5; // seconds a gentle stop may cost
const RETIME=120; // seconds of new delay a running train absorbs by its speed; beyond that it was held up and is placed anew
const BLOCKED=180; // seconds of delay added since the last record
// Stations seen in live records. Many small ones never report, so none can be expected there.
export const reporting=new Set();
// Seconds a stop costs against running on at v: braking, and for expresses the slow run-in.
function stoppingLoss(v,b,approach){
 if(!approach||v<=approach.speed)return Math.min(45,v/(2*b));
 const a=approach.speed,slow=approach.metres-a*a/(2*b),far=(v*v-a*a)/(2*b);
 return Math.min(90,a/b+slow/a+(v-a)/b-(approach.metres+far)/v);
}
export class Ensemble{
 constructor(route,section,obs,delay,type,now,{collect=false}={}){
  this.route=route;this.p=new Profile(route,section);this.delay=delay*60;this.random=rng(hash(route.schedule.day+route.schedule.no+section));this.models=modelsFor(route.schedule,type);this.offset=passOffset(route.schedule,type);this.model=Array.from({length:N},(_,i)=>drawModel(this.models[i%this.models.length],this.random));
  this.state=Object.fromEntries(FIELDS.map(k=>[k,new Float64Array(N)]));this.w=new Float64Array(N).fill(1/N);this.collect=collect;this.crossings=collect?new Map():null;
  this.events=new Map();this.eventSpeed=new Map();this.selected=-1;this.lastSwitch=-Infinity;this.outSince=null;this.smooth=null;
  this.initialize(obs,now);this.anchorSpeed=this.state.v.slice();
 }
 initialize(obs,now){
  const p=this.p,s=this.state, v=p.visits.find(x=>x.index===obs?.index)||p.visits.find(x=>x.id===obs?.id&&x.section===p.section)||p.visits[0];
  const base=dateStart(this.route.schedule.day)/1000;this.base=base;
  // Delay added since a passing record is time lost after it: the train is where it would
  // have been that much earlier, not running slowly since the record.
  const lost=Number.isFinite(obs?.reportedDelay)?Math.max(0,this.delay-obs.reportedDelay*60):0;
  const anchor=v?.stop?base+v.dep+this.delay:(obs?.time/1000-this.offset+lost);
  let start=Number.isFinite(anchor)?anchor:now;this.t=Math.min(start,now);
  const idx=p.stops.findIndex(stop=>stop.x>v.x+.01);
  for(let i=0;i<N;i++){
   const r=this.random,m=this.model[i];
   s.x[i]=v.x;s.v[i]=v.stop?0: Math.min(m.vmax/3.6, (p.limits[m.col][clamp(Math.floor((v.x-p.start)/p.ds),0,p.n-1)]||20))*(.55+.4*r());
   s.mass[i]=m.mass+(m.extraMass||0)+((m.capacity||0)*(.1+.75*r())*.065);
   s.throttle[i]=.7+.3*r();s.brake[i]=m.brake*(.65+.30*r());s.service[i]=m.service/.84*(s.brake[i]/m.brake+.2);s.late[i]=0;s.bias[i]=.82+.18*r();s.ou[i]=normal(r)*.02;s.next[i]=idx<0?p.stops.length:idx;
   // Stop times are minute-truncated; stratified seconds, not CTC inner timestamps.
   s.release[i]=v.stop?Math.max(this.t,start+(this.delay<0?-1:1)*(i+.5)/N*60):Math.max(this.t,start);
   s.phase[i]=v.stop?4:1;s.cross[i]=start;s.lastCross[i]=v.x;s.crossIndex[i]=p.visits.indexOf(v)+1;s.violations[i]=0;
  }
  this.observation=obs;this.smooth=null;this.selected=-1;this.floor=null;this.peak=-Infinity;
  this.barrier=null;this.guard(obs,v);
 }
 // A blocked train's reported delay may freeze while it is still standing. It may not be shown
 // past the next station that reports until that station has reported it.
 guard(obs,v){
  const p=this.p;
  if(!v||!Number.isFinite(obs?.reportedDelay)||this.delay-obs.reportedDelay*60<BLOCKED)return;
  const ahead=p.visits.find(visit=>visit.x>v.x+.01&&(visit.stop||reporting.has(visit.id)));
  if(ahead)this.barrier=Math.max(ahead.x-SHORT_OF_STOP,(v.x+ahead.x)/2);
 }
 step(dt=DT){
  const s=this.state,p=this.p,t=this.t,r=this.random;
  for(let i=0;i<N;i++){
   if(!this.w[i])continue;
   if(s.next[i]>=p.stops.length){s.phase[i]=4;continue;}
   if(t+dt<s.release[i])continue;
   const hdt=Math.min(dt,Math.max(0,t+dt-s.release[i]));if(hdt<=0)continue;const t0=t+dt-hdt;
   const m=this.model[i],stop=p.stops[s.next[i]],remaining=stop.x-s.x[i],mass=s.mass[i],v=s.v[i];
   if(remaining<=.001&&v<=.02){this.arrive(i,stop,t);continue;}
   const remainTime=this.base+stop.arr+this.delay-(1-s.bias[i])*50-t;
   // Brake gently unless that would miss the arrival; then use the brake's full service rate.
   const soft=Math.min(s.service[i],s.brake[i]);
   if(!s.late[i]&&remaining<=v*v/(2*soft*.84)*1.15&&remainTime<2*remaining/Math.max(v,.1)-LATE)s.late[i]=1;
   const br=s.late[i]?s.brake[i]:soft;
   const prof=p.sample(s.x[i],m,stop,br*.84),grade=prof.grade;
   // Independent slowly varying driver preferences; OU updated every physical step.
   s.ou[i]+=(-s.ou[i]/45)*hdt+.012*Math.sqrt(hdt)*normal(r);
   s.ou[i]=clamp(s.ou[i],-.15,.15);
   const needed=remaining/Math.max(1,remainTime-stoppingLoss(v,br*.84,m.approach));
   let target=Math.min(prof.cap,Math.max(remainTime<25?1.2:.10,needed*(1.04+s.ou[i]))*(1.01+s.bias[i]*.03));
   // Variable coasting/hysteresis; each particle uses independent driver parameters.
   const drag=resistance(m,v,mass)+mass*9.80665*(grade+prof.curve); // mass tonnes, grade per mille => N
   const passive=-drag/(mass*1090),power=traction(m,v,mass)*s.throttle[i]/(mass*1090)+passive;
   let desired=0,phase=s.phase[i],urgent=v>prof.cap+Math.min(.1,prof.cap*.08),stopDistance=v*v/(2*Math.max(.15,br));
   if(urgent||remaining<stopDistance+v*hdt+1){phase=3;desired=-Math.min(br,Math.max(.15,(v*v)/(2*Math.max(.01,remaining)),(v-prof.cap)*.9));}
   else if(v<target-(phase===2?1.5:.5)&&s.phaseAge[i]>1){phase=0;desired=Math.min(power,(target-v)*.7);}
   // Ahead of time, coast. Breezy Blue holds its speed downhill with a light brake; records of
   // 2026-12-28 show other trains do let it build up, so they coast freely.
   else if(remainTime>0&&v>needed*(1.03+s.ou[i])&&v>5){phase=2;desired=m.holdsDownhill?Math.min(passive,0):passive;}
   else if(v>target+Math.min(.6,target*.15+.035)){phase=3;desired=-Math.min(br,(v-target)*.4);}
   else{phase=1;desired=clamp((target-v)*.5,Math.min(passive,0),Math.max(power,0));}
   if(v>.03&&remaining<Math.max(.004,v*v/(2*br)+v*hdt*.35)){phase=3;desired=-Math.min(br,Math.max(.05,v*v/(2*Math.max(remaining,.001))));}
   // Do not stick at zero speed before stop; creep if previous coasting/braking stopped early.
   if(v<.035&&remaining>.005){phase=0;desired=Math.min(Math.max(.04,power),.35,Math.max(.04,remaining*.3),Math.max(.04,target));}
   if(v<60/3.6)desired=Math.min(desired,m.start);
   // No overhead power: run on without it. A crawling train is let through rather than stranded.
   if(m.electric&&v>5&&p.powerless(s.x[i],m.length)&&desired>passive){desired=passive;phase=2;}
   // Regulate traction before reaching the envelope and oppose downhill acceleration.
   // An existing speed excess decays through the available service brake.
   const speedError=prof.cap-v;
   const regulator=speedError>=0?speedError/hdt:Math.max(-br,speedError*.9);
   let a=Math.min(desired,regulator);
   // Exact constant-acceleration zero-speed event, then record actual arrival if endpoint reached.
   // Solve stopping acceleration for near endpoint instead of clipping position/speed.
   if(remaining>0&&v>0&&v*hdt+.5*a*hdt*hdt>=remaining){
    const required=v*v/(2*remaining);
    if(required<=br+1e-6&&2*remaining/v<=hdt+1e-7){a=-required;const tau=2*remaining/v;this.advanceCross(i,s.x[i],stop.x,t0,t0+tau);s.x[i]=stop.x;s.v[i]=0;this.arrive(i,stop,t0+tau);continue;}
   }
   let h=hdt;if(a<0&&v+a*h<0)h=-v/a;
   let nx=s.x[i]+v*h+.5*a*h*h,nv=Math.max(0,v+a*h);
   // A model failure is surfaced rather than teleporting to terminal and pretending it stopped.
   if(nx>stop.x+.005){s.violations[i]++;this.w[i]=0;s.phase[i]=5;continue;}
   // If the analytic brake event leaves sub-millimetre residual, accept only nearly zero speed.
   if(stop.x-nx<=.005&&nv<=.04){this.advanceCross(i,s.x[i],stop.x,t0,t0+h);s.x[i]=stop.x;s.v[i]=0;this.arrive(i,stop,t0+h);continue;}
   this.advanceCross(i,s.x[i],nx,t0,t0+h,nv);s.x[i]=nx;s.v[i]=nv;
   if(phase!==s.phase[i])s.phaseAge[i]=0;else s.phaseAge[i]+=hdt;s.phase[i]=phase;
  }
  this.t=Math.round((this.t+dt)*1000)/1000;
 }
 arrive(i,stop,t){
  const s=this.state;const planned=this.base+stop.arr+this.delay; s.stopError[i]=t-planned;
  s.release[i]=Math.max(t+Math.max(0,stop.dep-stop.arr),this.base+stop.dep+this.delay+(this.delay<0?-1:1)*(i+.5)/N*60);s.next[i]++;s.late[i]=0;s.phase[i]=4;s.phaseAge[i]=0;
 }
 advanceCross(i,x,y,t,u,endSpeed=0){
  if(y<=x)return;const s=this.state,p=this.p;
  // Track crossings for CTC likelihood; bounded recent history, only actual crossings.
  let j=s.crossIndex[i];
  while(j<p.visits.length&&p.visits[j].x<=y){
   const v=p.visits[j++];if(v.x<=x)continue;const at=mix(t,u,(v.x-x)/(y-x));
   let c=this.events.get(v.index);if(!c){c=new Float64Array(N).fill(NaN);this.events.set(v.index,c);}c[i]=at;let speed=this.eventSpeed.get(v.index);if(!speed){speed=new Float64Array(N).fill(NaN);this.eventSpeed.set(v.index,speed);}speed[i]=mix(s.v[i],endSpeed,(v.x-x)/(y-x));s.cross[i]=at;s.lastCross[i]=v.x;
   if(this.collect){let all=this.crossings.get(v.index);if(!all){all=new Float64Array(N).fill(NaN);this.crossings.set(v.index,all);}all[i]=at;}
  }
  s.crossIndex[i]=j;
 }
 advance(now,budget=Infinity){
  let count=0;while(this.t+DT<=now+1e-6&&count<budget){this.step(DT);count++;}return this.t+DT>now;
 }
 // Between stations: neither standing at the last stop nor already drawn at the next one.
 running(x,next){return Boolean(next)&&this.selected>=0&&this.state.phase[this.selected]!==4&&x<next.x-SHORT_OF_STOP&&!this.p.stops.some(stop=>Math.abs(stop.x-x)<AT_DOOR);}
 // A new delay on the way to a stop: run on from here, slower or faster, to the new arrival time.
 // Particles still standing leave that much later or earlier.
 retime(obs,added,shown){
  const s=this.state,p=this.p;
  for(let i=0;i<N;i++)if(s.phase[i]===4&&s.next[i]<p.stops.length&&this.t<s.release[i])s.release[i]=Math.max(this.t,s.release[i]+added);else s.late[i]=0;
  this.observation=obs;this.barrier=null;this.guard(obs,p.visits.find(v=>v.index===obs.index));
  if(this.barrier!==null)this.barrier=Math.max(this.barrier,shown);
 }
 assimilate(obs,delay,now){
  const oldDelay=this.delay;this.delay=delay*60;
  const changed=!this.observation||obs.index!==this.observation.index||(!obs.stop&&obs.time!==this.observation.time);
  if(!changed&&oldDelay===this.delay)return false;
  // The same record with a new delay: the speed it was passed at has not changed. A running train
  // is carried on. Otherwise trains do not reverse: the shown one waits for the model.
  const next=this.p.stops.find(stop=>stop.index>obs.index),drawn=changed?null:this.result(now)?.x,shown=this.delay>oldDelay?drawn:null;
  if(Number.isFinite(drawn)&&Math.abs(this.delay-oldDelay)<=RETIME&&this.running(drawn,next)){this.retime(obs,this.delay-oldDelay,drawn);return true;}
  let posteriorSpeed=!changed&&!obs.stop?this.anchorSpeed:null;
  if(changed&&!obs.stop){
   const v=this.events.get(obs.index),target=obs.time/1000-this.offset;
   if(v){const w=normalize(Array.from(v,(x,i)=>Number.isFinite(x)&&this.w[i]>0?Math.log(this.w[i])-.5*((x-target)/15)**2:-Infinity));if(w){
     this.w=w;posteriorSpeed=this.eventSpeed.get(obs.index)?.slice()??null;if(ess(w)<N/2){const idx=systematic(w,this.random);if(posteriorSpeed)posteriorSpeed=Float64Array.from(idx,j=>posteriorSpeed[j]);for(const k of FIELDS)this.state[k]=Float64Array.from(idx,j=>this.state[k][j]);this.model=Array.from(idx,j=>this.model[j]);this.w.fill(1/N);}
    }}
  }
  // New hard observation / delay correction: rebuild from observed station, then replay to now.
  // Retain driver/model posterior sampled above instead of changing the display only.
  const old=Object.fromEntries(['mass','throttle','brake','service','bias','ou'].map(k=>[k,this.state[k].slice()])),models=this.model.slice();
  this.initialize(obs,now);
  if(!this.w.some(x=>x>0))this.w.fill(1/N);
  for(let i=0;i<N;i++){this.model[i]=models[i];for(const k of ['mass','throttle','brake','service','bias','ou'])this.state[k][i]=old[k][i];if(posteriorSpeed&&Number.isFinite(posteriorSpeed[i]))this.state.v[i]=posteriorSpeed[i];}
  this.anchorSpeed=this.state.v.slice();
  this.events.clear();this.eventSpeed.clear();this.selected=-1;this.smooth=null;
  // Hold the shown train where it was, even just outside the station it has not reported.
  // After a large delay it jumps straight to where it now must be and runs on.
  if(Number.isFinite(shown)&&this.delay-oldDelay<=RETIME){
   this.floor=next?Math.min(shown,next.x-AT_DOOR):shown;
   if(this.barrier!==null)this.barrier=Math.max(this.barrier,this.floor);
  }
  return true;
 }
 result(now=this.t){
  const s=this.state;let total=this.w.reduce((a,b)=>a+b,0);if(total<=0)return null;
  let w=Float64Array.from(this.w,x=>x/total),mid=quantile(s.x,w,.5),lo=quantile(s.x,w,.35),hi=quantile(s.x,w,.65);
  if(this.selected<0||w[this.selected]===0){this.selected=mid;this.lastSwitch=now;this.smooth=null;}
  else if(s.x[this.selected]<s.x[lo]||s.x[this.selected]>s.x[hi]){
   this.outSince??=now;if(now-this.outSince>=3&&now-this.lastSwitch>=10){this.smooth={offset:s.x[this.selected]-s.x[mid],at:now};this.selected=mid;this.lastSwitch=now;this.outSince=null;}
  }else this.outSince=null;
  let i=this.selected,x=s.x[i];
  if(this.smooth){const u=clamp((now-this.smooth.at)/3,0,1);x+=this.smooth.offset*(1-u*u*(3-2*u));if(u===1)this.smooth=null;}
  let waiting=this.t+DT<s.release[i];
  // Changing to a particle a little behind must not move a slow train backwards.
  if(x<this.peak){x=this.peak;waiting||=s.v[i]<=.01;}this.peak=x;
  if(this.floor!==null){
   if(x<this.floor&&this.floor-x<=HOLD_LIMIT){x=this.floor;waiting=true;}else this.floor=null;
  }
  const blocked=this.barrier!==null&&x>this.barrier;
  if(blocked){x=this.barrier;waiting=true;}
  const next=blocked?this.p.stops.find(stop=>stop.x>x):this.p.stops[s.next[i]],loc=this.p.locate(x);
  const stopped=!blocked&&s.v[i]<=.01?this.p.stops.find(z=>Math.abs(z.x-s.x[i])<.01):null;if(stopped){loc.from=stopped.id;loc.to=null;}
  return {...loc,x,speed:waiting?0:s.v[i]*3.6,phase:['加速','巡航','惰行','煞車','停站','模型異常'][s.phase[i]],p10:s.x[quantile(s.x,w,.1)],p50:s.x[mid],p90:s.x[quantile(s.x,w,.9)],ess:ess(w),next:next?.id||null,eta:next?this.base+next.arr+this.delay:null,model:this.models.length===1?this.models[0]:'多車型系集',modeledAt:this.t,validParticles:w.filter(x=>x>0).length,finished:!next,late:s.stopError[i]};
 }
 percentileTimes(){return Object.fromEntries([...this.events].map(([id,a])=>{const b=Array.from(a).filter(Number.isFinite).sort((x,y)=>x-y);return [this.route.visits[id]?.id+'#'+id,Object.fromEntries(PERCENTILES.map(p=>['P'+p,b.length?b[Math.min(b.length-1,Math.ceil(p*b.length/100)-1)]:null]))];}));}
}
