import test from 'node:test';
import assert from 'node:assert/strict';
import { createTsunamiFeed, TSUNAMI_API, TSUNAMI_SOCKET } from '../js/tsunami-feed.js';
const base=Date.parse('2026-11-30T00:00:00Z'),iso=value=>new Date(value).toISOString();
const raw=()=>({status:'forecast_only',trusted:true,validUntil:iso(base+90000),
  report:{id:'TEST-ONLY',product:'VTSE41',time:iso(base-1000),status:'issued'},
  areas:[{code:'100',name:'模擬区域',level:'forecast',kind:'71'}]});
const flush=()=>new Promise(done=>setImmediate(done));
function harness(t,{fetcher=async()=>({ok:true,json:async()=>raw()}),background}={}) {
  const timers=new Map(),intervals=new Map(),sockets=[],data=[],status=[],calls=[],events=new Map();let id=0,clock=base;
  class Socket {
    constructor(url){assert.equal(url,TSUNAMI_SOCKET);this.sent=[];sockets.push(this);}
    send(value){this.sent.push(value);}
    close(){this.closed=true;this.onclose?.();}
  }
  const document={hidden:false,addEventListener:(k,f)=>events.set(k,f),removeEventListener:k=>events.delete(k)};
  const environment={document,Date:{now:()=>clock},WebSocket:Socket,
    setTimeout(fn,delay){timers.set(++id,{fn,delay});return id;},clearTimeout:key=>timers.delete(key),
    setInterval(fn,delay){intervals.set(++id,{fn,delay});return id;},clearInterval:key=>intervals.delete(key)};
  const feed=createTsunamiFeed({environment,background,fetcher:(url,options)=>{calls.push({url,options});return fetcher(url,options);},
    onData:value=>data.push(value),onStatus:(...args)=>status.push(args)});
  t.after(()=>feed.stop());
  const fire=delay=>{const entry=[...timers].find(([,v])=>v.delay===delay);assert.ok(entry);timers.delete(entry[0]);entry[1].fn();};
  return {feed,environment,document,events,timers,intervals,sockets,data,status,calls,
    advance:ms=>{clock+=ms;},fire,
    message(value,index=0){sockets[index].onmessage({data:typeof value==='string'?value:JSON.stringify(value)});},
    check(){[...intervals.values()].find(v=>v.delay===1000).fn();},
    async tick(){[...intervals.values()].find(v=>v.delay===30000).fn();await flush();}};
}
test('one HTTP snapshot and one socket are reused; cache query and heartbeat match the provider contract',async t=>{
  const h=harness(t);h.feed.start();h.feed.start();await flush();
  assert.equal(h.calls.length,1);assert.equal(h.calls[0].url,TSUNAMI_API);
  assert.equal(h.calls[0].options.cache,'no-store');assert.equal(h.sockets.length,1);
  h.sockets[0].onopen();assert.deepEqual(h.sockets[0].sent,['query_jmatsunami']);
  h.message({type:'heartbeat',timestamp:String(base)});
  assert.deepEqual(h.sockets[0].sent,['query_jmatsunami'],'Wolfx heartbeats need no answer');
  assert.equal(h.data.at(-1).level,'forecast');
  assert.equal([...h.timers.values()].some(v=>v.delay===90000),true);
});
test('the local trust deadline expires without a new packet and without inventing clearance',async t=>{
  const h=harness(t);h.feed.start();await flush();assert.equal(h.data.at(-1).verified,true);
  h.advance(90000);h.check();
  assert.equal(h.data.at(-1).verified,false);assert.equal(h.data.at(-1).level,'unknown');
  assert.match(h.data.at(-1).label,/期限切れ.*解除ではありません/);
  assert.equal(h.calls.length,1);
});
test('WebSocket changes render immediately and older HTTP or socket reports cannot replace a new warning',async t=>{
  const h=harness(t);h.feed.start();await flush();
  const warning=raw();warning.type='jma_tsunami';warning.status='active';warning.areas[0].level='major_warning';
  warning.report.time=iso(base);warning.report.id='NEW-TEST-ONLY';
  h.message(warning);assert.equal(h.data.at(-1).level,'major_warning');
  h.message({...raw(),type:'jma_tsunami'});assert.equal(h.data.at(-1).level,'major_warning');
  h.advance(30000);await h.feed.poll();assert.equal(h.data.at(-1).level,'major_warning');
  assert.equal(h.calls.length,2);
});
test('HTTP is asked only while the socket does not deliver, and again before the last report loses its trust',async t=>{
  const h=harness(t);h.feed.start();await flush();assert.equal(h.calls.length,1);
  h.advance(30000);await h.tick();assert.equal(h.calls.length,2,'nothing was pushed yet');
  h.message({...raw(),type:'jma_tsunami'});
  for(let i=0;i<2;i++){h.advance(30000);await h.tick();}
  assert.equal(h.calls.length,2);
  h.message({type:'heartbeat',timestamp:base+90000});h.advance(30000);await h.tick();
  assert.equal(h.calls.length,3,'a heartbeat alone is not a report');
  h.message({...raw(),type:'jma_tsunami'});h.sockets[0].onerror();await flush();
  h.advance(30000);await h.tick();assert.equal(h.calls.length,4,'a lost connection falls back at once');
});
test('invalid packets preserve the last received warning while reporting errors, then expire normally',async t=>{
  const h=harness(t);h.feed.start();await flush();
  h.message('{');assert.equal(h.status.at(-1)[0],'error');assert.equal(h.data.at(-1).level,'forecast');
  h.message({type:'jma_tsunami',...raw(),areas:[{code:'100',name:'TEST',level:'invalid'}]});
  assert.equal(h.status.at(-1)[0],'error');
  h.advance(90001);h.check();assert.equal(h.data.at(-1).verified,false);
});
test('reconnect is bounded, hidden tabs pause connections, and stopped callbacks cannot publish',async t=>{
  const h=harness(t);h.feed.start();await flush();
  h.sockets[0].onerror();assert.equal(h.calls.length,1);
  assert.equal([...h.timers.values()].some(v=>v.delay===5000),true);
  h.fire(5000);assert.equal(h.sockets.length,2);
  h.document.hidden=true;h.events.get('visibilitychange')();assert.equal(h.sockets[1].closed,true);
  const count=h.sockets.length;h.document.hidden=false;h.events.get('visibilitychange')();
  assert.equal(h.sockets.length,count+1);
  h.feed.stop();const received=h.data.length;h.message({...raw(),type:'jma_tsunami'});
  assert.equal(h.data.length,received);assert.equal(h.intervals.size,0);assert.equal(h.timers.size,0);
});
test('an ignored fetch abort still releases the busy flag and late data after stop is ignored',async t=>{
  let release;const pending=new Promise(done=>{release=done;});
  const h=harness(t,{fetcher:()=>pending});h.feed.start();h.fire(8000);await flush();
  assert.equal(h.status.at(-1)[0],'error');
  h.feed.stop();release({ok:true,json:async()=>raw()});await flush();
  assert.equal(h.data.at(-1).verified,false);assert.equal(h.intervals.size,0);
});
test('an HTTP rate limit does not replace the previous snapshot or cause overlapping retries',async t=>{
  const h=harness(t,{fetcher:async()=>({ok:false,status:429})});h.feed.start();await flush();
  await h.feed.poll();assert.equal(h.calls.length,1);
  assert.equal(h.data.at(-1).verified,false);assert.equal(h.status.at(-1)[0],'error');
});

test('a changed official cancellation is not suppressed by an older trust lease at the same issue time',async t=>{
  const h=harness(t);h.feed.start();await flush();
  const cancelled=raw();cancelled.type='jma_tsunami';cancelled.report.status='cancelled';
  cancelled.validUntil=iso(base+80000);h.message(cancelled);
  assert.equal(h.data.at(-1).verified,false);assert.match(h.data.at(-1).label,/取消/);
});
test('Retry-After is respected by HTTP polling while expiry checks continue',async t=>{
  const h=harness(t,{fetcher:async()=>({ok:false,status:429,headers:{get:()=> '120'}})});
  h.feed.start();await flush();h.advance(30000);await h.feed.poll();
  assert.equal(h.calls.length,1);h.advance(90000);await h.feed.poll();assert.equal(h.calls.length,2);
});
test('the desktop app keeps its tsunami connection and polling while its window is hidden',async t=>{
  const h=harness(t,{background:true});h.feed.start();await flush();
  h.document.hidden=true;h.events.get('visibilitychange')();
  assert.equal(h.sockets.length,1);assert.notEqual(h.sockets[0].closed,true);
  const warning={...raw(),type:'jma_tsunami',status:'active'};warning.areas[0].level='warning';
  warning.report.time=iso(base);warning.report.id='HIDDEN-TEST-ONLY';
  h.message(warning);assert.equal(h.data.at(-1).level,'warning');
  h.advance(30000);await h.feed.poll();assert.equal(h.calls.length,2);
  h.sockets[0].onerror();h.fire(5000);assert.equal(h.sockets.length,2);
});
