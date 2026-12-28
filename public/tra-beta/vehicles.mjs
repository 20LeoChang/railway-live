import {groups} from './assignments.mjs';
// Provisional physical parameters for passenger estimates; not certified performance curves.
// mass (t), power (kW), vmax(km/h), nominal acceleration/brake (m/s²), number of vehicles.
const make=(mass,power,vmax,acc,brake,n,col=3,extra={})=>({mass,power,vmax,acc,brake,n,col, ...extra});
// Stopping and starting below are calibrated on the project owner's 1 Hz GPS tracks of push-pulls
// 5242 (E1000), 128 and 129 (E500) and Puyuma 447 (2026-12-24 and 25). SERVICE is ordinary braking; the full brake
// is kept for trains short of time. start: push-pulls gain only this much per second up to 60 km/h.
export const MODELS={
 EMU500:make(162.22,2000,110,.8,.788889,4,3,{capacity:720}),
 EMU500_8:make(324.44,4000,110,.8,.788889,8,3,{capacity:1440}),
 EMU600:make(148.53,1920,110,.8,.788889,4,3,{capacity:720}),
 EMU700:make(313.50,3840,110,.7,.8,8,3,{capacity:1380}),
 EMU800:make(319.98,3200,130,.7,1.2,8,3,{capacity:1262}),
 EMU900:make(379.71,4000,130,.7,1.05,10,3,{capacity:1759}),
 EMU3000:make(461.33,4560,130,.7,1,12,3,{capacity:538}),
 TEMU1000:make(302.44,3040,130,1.88/3.6,1,8,0,{capacity:376}),
 // Acceleration and power fitted to the owner's GPS track of train 447 (2026-12-25): 2.3 km/h/s and
 // 4400 kW as driven, divided by the mean throttle. The rated figures (1.84, 3520) are too slow.
 TEMU2000:make(320.36,5180,130,2.7/3.6,1,8,1,{capacity:372}),
 EMU1200:make(360,3000,130,.65,.8,9),
 EMU300:make(320,2500,130,.6,.8,9),
 E1000:make(648,4400,130,.62,.65,14,3,{force:400,pp:true,wm:84}),
 E500_PP:make(672,7776,130,.65,.65,14,2,{force:560,pp:true,wm:96}),
 E500_莒光:make(405,3888,110,.48,.65,9,2,{force:280,pp:true,wm:96}),
 E500_554:make(455.71,3888,100,.48,.65,11,2,{force:280,pp:true,wm:96,extraMass:12}),
 E500_環島:make(314.58,3888,110,.55,.65,7,2,{force:280,pp:true,wm:96}),
 DR3100:make(339.69,1566,110,.55,.75,9,3,{dm:true}),
 DR2800:make(340,1400,120,.45,.7,9,3),
 DR2900:make(340,1500,120,.5,.7,9,3),
 DRC1000:make(135,990,110,.55,.8,3,3),
 // Breezy Blue: an R100 diesel and four or five old coaches. The figures here are for an average
 // set; drawModel() gives each simulated train its own formation. 1500 hp reaches the
 // main generator (1650 hp engine) and EMD gives about 82 % from there to the rail: 917 kW.
 'R100_藍皮':make(217,946,100,.4,.65,5.5,2,{force:148.9,pp:true,wm:78,capacity:293,blue:true,holdsDownhill:true}),
 UNKNOWN:make(350,2500,110,.5,.7,8,2)
};
// [type, tare (t), seats, coaches available]; TP32850 and TPK32850 seats are assumed.
export const BLUE_COACHES=[['SP32550',30.3,64,1],['SPK32600',29.64,64,1],['SPK32700',29.64,62,2],['TP32850',30,64,3],['TPK32850',30,64,2],['TPK32200',33.6,68,4]];
// The formation changes daily and is not published: draw four or five different coaches.
export function drawModel(name,random){
 const base=MODELS[name];if(!base.blue)return base;
 const pool=BLUE_COACHES.flatMap(coach=>Array(coach[3]).fill(coach)),coaches=[];
 for(let left=4+Math.floor(random()*2);left>0;left--)coaches.push(pool.splice(Math.floor(random()*pool.length),1)[0]);
 return {...base,mass:78+coaches.reduce((sum,coach)=>sum+coach[1],0),n:1+coaches.length,length:20*(1+coaches.length),capacity:coaches.reduce((sum,coach)=>sum+coach[2],0),coaches:coaches.map(coach=>coach[0])};
}
const byID={'1101':'TEMU1000','1107':'TEMU2000','110G':'EMU3000','110H':'EMU3000','110K':'EMU3000','110M':'EMU3000','1103':'DR3100','110F':'DR3100','110D':'DR2800','110E':'DR2900','110B':'EMU1200','110C':'EMU300'};
const pp=new Set(['1102','1108','1109','110A']),e1000=new Set(['113','119','130','130B','158','182','5242']);
const rosterModels={'500':['EMU500_8'],'500x4':['EMU500'],'700':['EMU700'],'800':['EMU800'],'900':['EMU900'],'500600':['EMU500','EMU600']};
// Services outside the rosters, confirmed by the user by number range.
const numberRules=[[/^1[12]\d\d$/,['EMU900']],[/^45\d\d$/,['EMU500']],[/^(6629|6630|6676|6677)$/,['EMU500']]];
export function candidates(type,no,name=''){
 type=String(type);no=String(no);
 if(no==='554')return ['E500_554'];
 // Trains 1 and 2 are always the Formosa Express, whatever type the feed gives.
 if(no==='1'||no==='2')return ['E500_環島'];
 if(byID[type])return [byID[type]];
 if(pp.has(type))return [e1000.has(no)?'E1000':'E500_PP'];
 if(type.startsWith('111')||/莒光/.test(name))return ['E500_莒光'];
 if(type.startsWith('113')||/區間/.test(name)){
  let opts=null;
  for(const [group,models] of Object.entries(rosterModels))if(groups[group].includes(no))opts=models;
  opts??=numberRules.find(([pattern])=>pattern.test(no))?.[1]??null;
  return opts||['EMU500','EMU500_8','EMU600','EMU700','EMU800','EMU900'];
 }
 if(type==='1100')return ['DR2800','DR2900','DR3100','EMU1200','EMU300'];
 return ['UNKNOWN'];
}
// Stations without overhead wires: Neiwan beyond Zhuzhong, Jiji, Pingxi and Shen'ao lines.
const unwired=/^(120[1-8]|343[1-6]|733[1-6]|736[12])$/;
// Liujia and Shalun line services always use EMU600 (user rule).
const emu600=/^(1194|427[12])$/;
export function modelsFor(schedule,type=schedule.type){
 const manual=schedule.override?.model;
 if(Object.hasOwn(MODELS,manual))return [manual];
 if(String(type).startsWith('113')||/區間/.test(schedule.name)){
  if(schedule.stops?.some(stop=>unwired.test(stop.id)))return ['DRC1000'];
  if(schedule.stops?.some(stop=>emu600.test(stop.id)))return ['EMU600'];
 }
 // Breezy Blue: the ordinary train between Fangliao and Taitung.
 if((String(type)==='1150'||/普快/.test(schedule.name))&&['5120','6000'].every(id=>schedule.stops?.some(stop=>stop.id===id)))return ['R100_藍皮'];
 return candidates(type,schedule.no,schedule.name);
}
const displayNames={'R100_藍皮':'R100',DRC1000:'DR1000',EMU500_8:'EMU500',E500_PP:'E500 推拉式',E1000:'E1000 推拉式',E500_莒光:'E500',E500_554:'E500',E500_環島:'E500'};
// Public name of the train's model; services that may be several models list up to three.
export function modelLabel(schedule,type=schedule.type){
 const models=modelsFor(schedule,type),names=[...new Set(models.map(model=>displayNames[model]??model))];
 return models.includes('UNKNOWN')||names.length>3?'車型未確認':names.join('／');
}
// approach: expresses slow for the station throat, run in, then brake.
const SERVICE=1.5/3.6,EXPRESS=/^(TEMU|EMU3000|E500_|DR3100)/,APPROACH={speed:60/3.6,metres:800};
const MEASURED={
 E1000:{start:.6/3.6,service:1.3/3.6,approach:APPROACH}, // 5242
 E500_PP:{start:1/3.6,service:.8/3.6,approach:{speed:50/3.6,metres:1000}} // 128, 129
}; // m/s², m/s, m
// Diesel trains, and those of an unknown kind, ignore the neutral sections.
const DIESEL=new Set(['DR3100','DR2800','DR2900','DRC1000','R100_藍皮','UNKNOWN']);
for(const [name,model] of Object.entries(MODELS))Object.assign(model,{service:SERVICE,start:Infinity,approach:EXPRESS.test(name)?APPROACH:null,...MEASURED[name],electric:!DIESEL.has(name),length:model.n*20});
// Seconds by which a CTC record trails the actual pass at a non-stop station (field observations).
export function passOffset(schedule,type=schedule.type){
 return modelsFor(schedule,type)[0]==='TEMU2000'?40:36;
}
export function resistance(m,v,mass){
 const wm=m.wm??mass/m.n,wt=Math.max(0,mass-wm),V=v*3.6;
 let a=1.72*wm+(m.pp?1.74:1.24)*wt,b=.0162*wm+.0069*wt,c=m.pp?.0323+.000313*wt:.0323+.011*(m.n-1);
 return 9.80665*(a+b*V+c*V*V);
}
export function traction(m,v,mass){
 if(m.dm){const kmh=v*3.6,ratio=1+2.1*Math.max(0,1-kmh/65),omega=2100*2*Math.PI/60,gear=3.07*1.6266;
  const torque=m.power*1000/omega,force=torque*gear*ratio*.935/.41;
  return Math.min(force,.22*mass*1000*9.80665*.346,m.acc*mass*1090,kmh>=65?m.power*1000*.935/Math.max(v,.1):Infinity);
 }
 return Math.min(m.force?m.force*1000:m.acc*mass*1000*1.09,m.power*1000*.97/Math.max(v,1));
}
