import test from 'node:test';
import assert from 'node:assert/strict';
import { createTsunamiAlarmTracker, tsunamiAlarmEligible, scheduleTsunamiTone } from '../js/tsunami-alarm.js';
import { tsunamiSnapshot } from '../js/hazards.js';
import { createAlarmController, createAlarmAnnouncer } from '../js/alarm.js';
const now=Date.parse('2026-11-30T00:00:00Z'),iso=t=>new Date(t).toISOString();
function raw(level='warning',extra={}) {return {status:['warning','major_warning','advisory'].includes(level)?'active':'forecast_only',trusted:true,validUntil:iso(now+90000),
  report:{id:'SYNTHETIC-NOT-ACTUAL-WARNING',product:'VTSE41',status:'issued',time:iso(now-1000),eventIds:['SYNTHETIC-EVENT']},
  areas:[{code:'101',name:'模擬区域',level}],...extra};}
const snap=(...args)=>tsunamiSnapshot(raw(...args));
for(const level of ['major_warning','warning','advisory','forecast'])test(`only the new ${level} classification can request tsunami notification`,()=>{
  assert.equal(createTsunamiAlarmTracker()(snap(level),{now}),['warning','major_warning'].includes(level));
});
test('same report, trust lease/hash refresh, reconnect, and observation updates cannot repeat the sound',()=>{
  const receive=createTsunamiAlarmTracker(),s=snap();assert.equal(receive(s,{now}),true);
  for(const changed of [s,{...s,validUntil:now+100000},{...s,md5:'changed',observations:[{height:5}]}])assert.equal(receive(changed,{now}),false);
  assert.equal(receive({...s,report:{...s.report,id:'FOLLOW-UP',time:iso(now)}},{now}),false);
});
test('an upgrade or newly warned area sounds once, and downgrade or unchanged areas do not',()=>{
  const receive=createTsunamiAlarmTracker();assert.equal(receive(snap('advisory'),{now}),false);
  const warning=snap();assert.equal(receive(warning,{now}),true);
  const major=snap('major_warning');major.report.id='UPGRADE';major.report.time=iso(now);assert.equal(receive(major,{now}),true);
  const more={...major,report:{...major.report,id:'NEW-AREA',time:iso(now+1000)},areas:[...major.areas,{code:'210',name:'別の模擬区域',level:'warning'}]};
  assert.equal(receive(more,{now:now+1000}),true);assert.equal(receive(more,{now:now+1000}),false);
  assert.equal(receive({...more,report:{...more.report,id:'DOWNGRADE'},areas:warning.areas},{now:now+1000}),false);
});
test('stale/future/untrusted/expired/cancelled/training and silent reports never request sound',()=>{
  const s=snap();
  for(const [value,clock,options] of [[s,now+120001,{}],[s,now-12000,{}],[{...s,trusted:false},now,{}],
    [{...s,validUntil:now},now,{}],[{...s,report:{...s.report,status:'cancelled'}},now,{}],
    [snap('warning',{isTraining:true}),now,{}],[snap('warning',{test:true}),now,{}],[s,now,{silent:true}]]) {
    assert.equal(createTsunamiAlarmTracker()(value,{now:clock,...options}),false);
  }
  assert.equal(tsunamiAlarmEligible(null,now),false);
});
test('an older packet cannot revert the alarm baseline, and clear then new issue can alert again',()=>{
  const receive=createTsunamiAlarmTracker(),s=snap();assert.equal(receive(s,{now}),true);
  assert.equal(receive({...s,report:{...s.report,id:'OLD',time:iso(now-2000)},areas:[{...s.areas[0],level:'advisory'}]},{now}),false);
  assert.equal(receive({...s,report:{...s.report,id:'UNCHANGED',time:iso(now)}},{now}),false);
  assert.equal(receive({...s,status:'cleared',areas:[],report:{...s.report,id:'CLEAR',time:iso(now+1000)}},{now:now+1000}),false);
  assert.equal(receive({...s,report:{...s.report,id:'NEW',time:iso(now+2000)}},{now:now+2000}),true);
});
test('first receiving an old warning establishes a silent baseline; trust recovery cannot invent a new alert',()=>{
  const receive=createTsunamiAlarmTracker(),s=snap();s.report.time=iso(now-300000);
  assert.equal(receive(s,{now}),false);assert.equal(receive({...s,validUntil:now+150000},{now}),false);
  const current={...s,report:{...s.report,time:iso(now),id:'SAME-GRADE'}};assert.equal(receive(current,{now}),false);
});
test('an additional official event can alert even if the nationwide warning grade stays unchanged',()=>{
  const receive=createTsunamiAlarmTracker(),s=snap();assert.equal(receive(s,{now}),true);
  assert.equal(receive({...s,report:{...s.report,id:'NEW-EVENT-REPORT',time:iso(now),eventIds:['ANOTHER-SYNTHETIC-EVENT']}},{now}),true);
});
test('tone scheduling is bounded, sine-only, and uses the two EWBS timbre frequencies without audible playback',()=>{
  const frequencies=[],levels=[];
  const tone={frequency:{setValueAtTime:(value,at)=>frequencies.push({value,at})}};
  const gain={gain:{setValueAtTime:(value,at)=>levels.push({value,at}),linearRampToValueAtTime:(value,at)=>levels.push({value,at})}};
  assert.equal(scheduleTsunamiTone(tone,gain,10),4);assert.equal(tone.type,'sine');
  assert.equal(frequencies.length,256);assert.deepEqual(new Set(frequencies.map(e=>e.value)),new Set([640,1024]));
  assert.ok(frequencies.every((e,i)=>e.at===10+i/64));assert.ok(levels.every(e=>e.value>=0&&e.value<=.12));
  assert.equal(levels.at(-1).value,0);assert.equal(levels.at(-1).at,14);
});
function harness() {
  const sources=[],gains=[],spoken=[],holds=[],phases=[];
  const param=()=>({events:[],setValueAtTime(value,at){this.events.push([value,at])},linearRampToValueAtTime(value,at){this.events.push([value,at])}});
  class Context {state='suspended';currentTime=10;destination={};async resume(){this.state='running'}
    createOscillator(){const s={frequency:param(),connect(){},disconnect(){},start(){},stop(at){this.stopped=at??true}};sources.push(s);return s;}
    createGain(){const g={gain:param(),connect(){},disconnect(){}};gains.push(g);return g;}
  }
  const alarm=createAlarmController({environment:{AudioContext:Context},onStatus:info=>phases.push(info)});
  const speech={hold(){holds.push(true)},release(){holds.push(false)},stop(){},say(text){spoken.push(text);return true}};
  return {alarm,announcer:createAlarmAnnouncer({alarm,speech}),sources,gains,spoken,holds,phases};
}
test('master alarm OFF and mere enabling do not emit a tsunami tone',async()=>{
  const h=harness();assert.equal(h.announcer.signal(),false);assert.equal(h.sources.length,0);
  await h.alarm.enable();assert.equal(h.sources.length,0);assert.equal(h.announcer.signal(),true);
  assert.equal(h.sources[0].frequency.events.length,256);assert.equal(h.sources[0].stopped,14.02);
  h.sources[0].onended();assert.deepEqual(h.spoken,[]);
});
test('a tsunami signal queues behind an EEW sound and preserves its required speech handoff',async()=>{
  const h=harness();await h.alarm.enable();h.announcer.announce('第1報。',{sound:true});
  h.announcer.signal();h.announcer.announce('第2報。');assert.equal(h.sources.length,1);
  h.sources[0].onended();assert.equal(h.sources.length,2);assert.equal(h.sources[1].frequency.events.length,256);
  assert.deepEqual(h.spoken,[]);h.sources[1].onended();
  assert.deepEqual(h.spoken,['緊急地震速報です。強い揺れに警戒してください。第2報。']);
});
test('a new EEW preempts tsunami audio, which resumes once without early or duplicate speech',async()=>{
  const h=harness();await h.alarm.enable();h.announcer.signal();h.announcer.announce('新しい速報。',{sound:true});
  h.sources[0].onended();assert.equal(h.spoken.length,0);h.sources[1].onended();assert.equal(h.sources.length,3);
  h.sources[2].onended();h.sources[2].onended();assert.equal(h.spoken.length,1);
});
test('a queued alert is revalidated after EEW audio and dropped when expired or cancelled',async()=>{
  const h=harness();await h.alarm.enable();let current=true;h.announcer.announce('速報。',{sound:true});
  h.announcer.signal({isCurrent:()=>current});current=false;h.sources[0].onended();
  assert.equal(h.sources.length,1);assert.equal(h.spoken.length,1);
});
test('stopping tsunami audio or all audio suppresses late completion and never changes master ON/OFF',async()=>{
  const h=harness();await h.alarm.enable();h.announcer.signal();h.announcer.cancelSignal();h.sources[0].onended();
  assert.equal(h.phases.at(-1).enabled,true);assert.deepEqual(h.spoken,[]);
  h.announcer.signal();h.announcer.cancel({all:true});h.alarm.disable();h.sources[1].onended();
  assert.equal(h.phases.at(-1).enabled,false);assert.deepEqual(h.spoken,[]);
});
test('an EEW cancellation does not cancel an unrelated ongoing tsunami notification',async()=>{
  const h=harness();await h.alarm.enable();h.announcer.signal();const stopped=h.sources[0].stopped;
  h.announcer.cancel();assert.equal(h.sources[0].stopped,stopped);h.sources[0].onended();assert.equal(h.spoken.length,0);
});


test('an official cancellation ends the notification episode so a genuinely new issue can alert',()=>{
  const receive=createTsunamiAlarmTracker(),s=snap();assert.equal(receive(s,{now}),true);
  assert.equal(receive({...s,report:{...s.report,id:'CANCEL',status:'cancelled',time:iso(now)}},{now}),false);
  assert.equal(receive({...s,report:{...s.report,id:'NEW-ISSUE',time:iso(now+1000)}},{now:now+1000}),true);
});
test('unknown receipt during a warning does not reset deduplication and cause recovery beeps',()=>{
  const receive=createTsunamiAlarmTracker(),s=snap();assert.equal(receive(s,{now}),true);
  assert.equal(receive({...s,trusted:false},{now}),false);
  assert.equal(receive({...s,validUntil:now+120000},{now:now+1000}),false);
});
