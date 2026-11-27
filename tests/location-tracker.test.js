import test from 'node:test';
import assert from 'node:assert/strict';
await import('../public/location-tracker.js');
const {Tracker,distance}=globalThis.PaperLocationTracker;
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(onPosition){
  let now=1000000,next=1,watchId=0,requests=0;const timers=new Map(),watches=new Map(),cleared=[],sent=[],states=[];
  const geo={watchPosition(success,error){const id=++watchId;watches.set(id,{success,error});return id;},clearWatch(id){cleared.push(id);},getCurrentPosition(){requests++;}};
  const tracker=new Tracker({geolocation:geo,now:()=>now,setTimeout:(fn,ms)=>{const id=next++;timers.set(id,{fn,at:now+ms});return id;},clearTimeout:id=>timers.delete(id),onPosition:async(fix,current)=>{sent.push(fix);return onPosition?onPosition(fix,current):true;},onState:s=>states.push(s)});
  const fix=(lat=35.5,lon=139.6,extra={})=>({coords:{latitude:lat,longitude:lon,accuracy:30,...extra},timestamp:now});
  const emit=p=>watches.get(watchId).success(p||fix());
  return{tracker,watches,cleared,sent,states,fix,emit,get requests(){return requests;},async advance(ms){const target=now+ms;for(;;){const entry=[...timers].filter(([,v])=>v.at<=target).sort((a,b)=>a[1].at-b[1].at)[0];if(!entry)break;timers.delete(entry[0]);now=entry[1].at;entry[1].fn();await flush();}now=target;await flush();}};
}
test('GPS starts only on opt-in, pauses while hidden, ignores late fixes, and resumes with a new watch',async()=>{
 const f=fixture();assert.equal(f.watches.size,0);f.tracker.start();assert.equal(f.watches.size,1);const old=f.watches.get(1);
 f.emit();await flush();assert.equal(f.sent.length,1);
 f.tracker.setVisible(false);assert.deepEqual(f.cleared,[1]);old.success(f.fix(36));await flush();assert.equal(f.sent.length,1);
 await f.advance(60000);f.tracker.setVisible(true);assert.equal(f.watches.size,2);old.success(f.fix(37));f.emit(f.fix(36));await flush();assert.equal(f.sent.length,2);assert.equal(f.sent[1].latitude,36);
 f.tracker.stop();assert.deepEqual(f.cleared,[1,2]);
});
test('movement is throttled to one update per minute and coalesces to the latest fix',async()=>{
 const f=fixture();f.tracker.start();f.emit();await flush();
 f.emit(f.fix(35.51));await flush();assert.equal(f.sent.length,1);
 await f.advance(30000);f.emit(f.fix(35.52));await f.advance(30000);assert.equal(f.sent.length,2);assert.equal(f.sent[1].latitude,35.52);f.tracker.stop();
});
test('GPS jitter is ignored, a fresh heartbeat can refresh an unchanged location',async()=>{
 const f=fixture();f.tracker.start();f.emit();await flush();await f.advance(60000);f.emit(f.fix(35.5001));await flush();assert.equal(f.sent.length,1);
 await f.advance(540000);assert.equal(f.requests,1);f.emit();await flush();assert.equal(f.sent.length,2);f.tracker.stop();
});
test('uploads are serialized; disabling tracking invalidates queued and in-flight continuations',async()=>{
 let release,current;const held=new Promise(r=>release=r);const f=fixture(async(_fix,active)=>{current=active;await held;return active();});f.tracker.start();f.emit();await flush();
 await f.advance(60000);f.emit(f.fix(36));await flush();assert.equal(f.sent.length,1);f.tracker.stop();assert.equal(current(),false);release();await flush();assert.equal(f.sent.length,1);
});
test('failed uploads back off instead of spinning, and permission denial clears the watch',async()=>{
 let failed=true;const f=fixture(()=>{if(failed)throw Error('offline');return true;});f.tracker.start();f.emit();await flush();assert.equal(f.sent.length,1);assert.ok(f.states.includes('offline'));
 failed=false;await f.advance(60000);assert.equal(f.sent.length,2);
 f.watches.get(1).error({code:1});assert.equal(f.tracker.enabled,false);assert.equal(f.states.at(-1),'denied');assert.deepEqual(f.cleared,[1]);
});
test('old, invalid and very imprecise fixes cannot replace a saved weather location',async()=>{
 const f=fixture();f.tracker.start();f.emit({...f.fix(),timestamp:1});f.emit(f.fix(91));f.emit(f.fix(35,139,{accuracy:6000}));await flush();assert.equal(f.sent.length,0);f.emit(f.fix());await flush();assert.equal(f.sent.length,1);f.tracker.stop();
});
test('a resumed foreground watch can upload after an older request settles',async()=>{
 let release;const first=new Promise(r=>release=r);let n=0;const f=fixture(()=>++n===1?first:true);f.tracker.start();f.emit();await flush();f.tracker.setVisible(false);await f.advance(60000);f.tracker.setVisible(true);f.emit(f.fix(36));release();await flush();await flush();assert.equal(f.sent.length,2);assert.equal(f.sent[1].latitude,36);f.tracker.stop();
});
test('distance stays finite near the dateline and poles',()=>{assert.ok(distance({latitude:0,longitude:179.999},{latitude:0,longitude:-179.999})<300);assert.ok(Number.isFinite(distance({latitude:90,longitude:0},{latitude:-90,longitude:180})));});
