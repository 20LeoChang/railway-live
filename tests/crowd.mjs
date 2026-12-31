import assert from 'node:assert/strict';
import {createEngine,stamp} from '../src/engine.mjs';
const at='2027-01-01 00:20:15',now=stamp(at);
const car=(n,cn,cid,st,utime=at)=>({TrainNumber:n,CN1:cn,CID:cid,StationID:st,Cart1L:'1',Cart2L:'1',Cart3L:'1',Cart4L:'1',Cart5L:'1',Cart6L:'1',utime});
const suspended=['市政府站','永春站'].map(s=>({TrainNumber:'',StationName:s,DestinationName:'頂埔站',CountDown:'月台暫停服務',NowDateTime:at}));
const cars=[car('217','115/116','1','BL20'),car('218','117/118','2','BL05','2027-01-01 00:19:00'),car('219','103/104','1','BL01'),car('220','105/106','1','BL23'),car('221','135/136','1','BL10','2027-01-01 00:10:11')];
const e=createEngine(),out=e.update({getTrackInfo:suspended,getCarWeightByInfoEx:cars},now),get=n=>out.tracking.find(t=>t.trainNo===n);
assert.equal(out.crowdOnly,3);
const t=get('217');assert.equal(t.stationId,'BL20');assert.equal(t.direction,'DOWN');assert.ok(t.crowdOnly&&t.anchor.sec===null);
const u=get('218'),i=u.route.ids.indexOf('BL06');assert.equal(u.direction,'UP');assert.ok(u.x<=u.capX&&u.x>u.route.arr[i-1]);
assert.equal(get('220')._holdOrigin,true,'origin waits');
assert.equal(get('219'),undefined,'terminated train');assert.equal(get('221'),undefined,'stale report');
// Without a new report the train waits at the next station instead of running on.
const later=e.update({getTrackInfo:suspended,getCarWeightByInfoEx:cars},now+150000).tracking.find(t=>t.trainNo==='217');
assert.equal(later.x,later.capX);assert.equal(later.stationId,'BL19');
// Countdowns covering the line keep unlisted trains hidden, as before.
const live=['217','218','220'].map((n,j)=>({TrainNumber:n,StationName:['永春站','板橋站','南港站'][j],DestinationName:['頂埔站','南港展覽館站','頂埔站'][j],CountDown:'00:40',NowDateTime:at}));
assert.equal(createEngine().update({getTrackInfo:live,getCarWeightByInfoEx:cars},now).crowdOnly,0);
console.log('PASS suspended countdowns use station reports, bounded by the next station');
