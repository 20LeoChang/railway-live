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
console.log('PASS trains waiting at 大安 are not drawn running from 象山');
