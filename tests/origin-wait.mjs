import assert from 'node:assert/strict';
import {createEngine,stamp} from '../src/engine.mjs';
const at='2027-01-02 19:35:45',now=stamp(at);
const car=(st)=>({TrainNumber:'132',CN1:'509/510',CID:'2',StationID:st,Cart1L:'1',Cart2L:'1',Cart3L:'1',Cart4L:'1',Cart5L:'1',Cart6L:'1',utime:at});
const row=(s,c)=>({TrainNumber:'132',StationName:s,DestinationName:'北投站',CountDown:c,NowDateTime:at});
const run=(rows,cars)=>createEngine().update({getTrackInfo:rows,getCarWeightByInfoEx:cars},now).tracking.find(t=>t.trainNo==='132');
// Waiting at 大安 for its first departure: must not be drawn south of 大安.
for(const cars of [[],[car('R05')]]){
 const t=run([row('大安森林公園站','05:30')],cars);
 assert.equal(t.route.ids[0],'R05');assert.equal(t.stationId,'R05');assert.equal(t._holdOrigin,true);
}
// Real evidence south of 大安 still uses the 象山 route.
assert.equal(run([row('信義安和站','00:40')],[]).route.ids[0],'R02');
assert.equal(run([row('大安森林公園站','05:30')],[car('R03')]).route.ids[0],'R02');
// 亞東醫院、台電大樓發車的區間車同理；有上游證據的全程車不受影響。
for(const [no,cn,origin,next,dest,full,upstream] of [
 ['217','115/116','BL05','府中站','南港展覽館站','BL01','BL03'],
 ['305','337/338','G08','古亭站','松山站','G01','G04']]){
 const go=(st)=>createEngine().update({getTrackInfo:[{TrainNumber:no,StationName:next,DestinationName:dest,CountDown:'06:00',NowDateTime:at}],
  getCarWeightByInfoEx:[{...car(st),TrainNumber:no,CN1:cn}]},now).tracking.find(t=>t.trainNo===no);
 const t=go(origin);assert.equal(t.route.ids[0],origin);assert.equal(t._holdOrigin,true);
 assert.equal(go(upstream).route.ids[0],full);
}
console.log('PASS short-turn trains waiting at their origin are not drawn as full-route trains');

// Seen waiting at 淡水, then counted down at stations beyond 紅樹林: it has left, however it left.
{
 const engine=createEngine();
 const go=(station,count,carAt,time)=>engine.update({getTrackInfo:[{TrainNumber:'121',StationName:station,DestinationName:'廣慈/奉天宮站',CountDown:count,NowDateTime:time}],
  getCarWeightByInfoEx:[{...car(carAt),TrainNumber:'121',CN1:'031/032',CID:'1',utime:time}]},stamp(time)).tracking.find(t=>t.trainNo==='121');
 assert.equal(go('紅樹林站','06:00','R28','2027-01-02 21:20:00')._holdOrigin,true);
 const gone=go('忠義站','01:00','R26','2027-01-02 21:34:19');
 assert.notEqual(gone._holdOrigin,true);assert.ok(gone.x>0);
 console.log('PASS a train counted down beyond the next station is no longer held at its origin');
}
