import test from 'node:test';
import assert from 'node:assert/strict';
import { mountHazards } from '../js/hazards-ui.js';
const base=Date.parse('2026-12-01T00:00:00Z'),iso=ms=>new Date(ms).toISOString();
const raw=(level='forecast')=>({status:level==='forecast'?'forecast_only':'active',trusted:true,validUntil:iso(base+10000),
  report:{id:'SYNTHETIC-EXPIRY-UI',product:'VTSE41',status:'issued',time:iso(base-1000)},
  areas:[{code:'101',name:'模擬区域・実際の警報ではありません',level,maxWave:{text:'高い'}}],comments:{warning:'模擬発表文'}});
function harness(t,data) {
  const nodes=new Map(),intervals=new Map(),timers=new Map(),sockets=[],views=[];let seq=0,clock=base,calls=0;
  const element=()=>({textContent:'',dataset:{},hidden:false,open:false,children:[],addEventListener(){},appendChild(x){this.children.push(x)},replaceChildren(...xs){this.children=xs}});
  const document={body:{dataset:{}},hidden:false,getElementById(id){if(!nodes.has(id))nodes.set(id,element());return nodes.get(id)},createElement:element,addEventListener(){},removeEventListener(){}};
  class Socket {constructor(){sockets.push(this)}send(){}close(){}}
  const environment={document,Date:{now:()=>clock},WebSocket:Socket,addEventListener(){},
    setInterval(fn,delay){intervals.set(++seq,{fn,delay});return seq},clearInterval:k=>intervals.delete(k),
    setTimeout(fn,delay){timers.set(++seq,{fn,delay});return seq},clearTimeout:k=>timers.delete(k)};
  const ui=mountHazards({environment,document,fetcher:async()=>{calls++;return {ok:true,json:async()=>data}},onTsunamiChange:view=>views.push(view)});
  t.after(()=>{for(const x of timers.keys())timers.delete(x);for(const x of intervals.keys())intervals.delete(x)});
  return {ui,document,nodes,views,get calls(){return calls},get:id=>document.getElementById(id),
    advance(ms){clock+=ms;[...intervals.values()].find(x=>x.delay===1000).fn()},
    receive(data){sockets[0].onmessage({data:JSON.stringify({type:'jma_tsunami',...data})})}};
}
const flush=()=>new Promise(done=>setImmediate(done));
for(const grade of ['major_warning','warning','advisory','forecast'])test(`${grade} display disappears at the deadline without a new packet, then returns only with a valid lease`,async t=>{
  const data=raw(grade),h=harness(t,data);await flush();
  assert.equal(h.get('tsunamiBanner').hidden,false);assert.equal(h.get('tsunamiAreas').children.length,1);
  assert.equal(h.get('tsunamiOfficialText').textContent,'模擬発表文');h.get('tsunamiOfficialDetails').open=true;
  h.advance(10000);
  assert.equal(h.get('tsunamiBanner').hidden,true);assert.equal(h.get('tsunamiAreas').children.length,0);
  assert.equal(h.get('tsunamiOfficialText').textContent,'');assert.equal(h.get('tsunamiOfficialDetails').hidden,true);
  assert.equal(h.get('tsunamiOfficialDetails').open,false);assert.equal(h.get('tsunamiReportTime').hidden,true);
  assert.equal(h.document.body.dataset.qwTsunami,'expired');assert.match(h.get('tsunamiTitle').textContent,/期限切れ.*解除ではありません/);
  assert.equal(h.get('tsunamiCard').dataset.expired,'true');assert.equal(h.views.at(-1).expired,true);assert.equal(h.calls,1);
  h.receive(data);assert.equal(h.get('tsunamiAreas').children.length,0);
  h.receive({...data,validUntil:iso(base+30000)});
  assert.equal(h.get('tsunamiBanner').hidden,false);assert.equal(h.get('tsunamiAreas').children.length,1);
  assert.equal(h.get('tsunamiReportTime').hidden,false);assert.equal(h.get('tsunamiOfficialDetails').hidden,false);
  assert.equal(h.get('tsunamiOfficialText').textContent,'模擬発表文');assert.equal(h.get('tsunamiCard').dataset.expired,'false');
});
test('bulletin expiry and upstream expired packets hide details even while the transport lease is still valid',async t=>{
  const data=raw(),h=harness(t,{...data,report:{...data.report,validUntil:iso(base+2000)}});await flush();
  h.advance(2000);assert.equal(h.get('tsunamiAreas').children.length,0);assert.equal(h.get('tsunamiBanner').hidden,true);
  h.receive({...data,status:'expired'});assert.equal(h.get('tsunamiAreas').children.length,0);
  assert.equal(h.document.body.dataset.qwTsunami,'expired');
});
