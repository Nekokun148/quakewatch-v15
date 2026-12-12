import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { indexTsunamiCoasts, tsunamiCoastPlan, createTsunamiMap, TSUNAMI_COAST_COLORS } from '../js/tsunami-map.js';
import { tsunamiSnapshot, tsunamiView } from '../js/hazards.js';
import { PUBLIC_FILES } from '../scripts/build.mjs';
const now=Date.parse('2026-11-30T00:00:00Z'),iso=t=>new Date(t).toISOString();
const source=await readFile(new URL('../data/tsunami-coasts.geojson',import.meta.url));
const data=JSON.parse(source),index=indexTsunamiCoasts(data);
const raw=(level='warning',code='101')=>({status:level==='forecast'?'forecast_only':'active',trusted:true,validUntil:iso(now+90000),
  report:{id:'SYNTHETIC-MAP-TEST',product:'VTSE41',status:'issued',time:iso(now-1000)},
  areas:[{code,name:'模擬区域 <img onerror=alert(1)>',level,maxWave:{text:'高い'}}]});
const snapshot=(...args)=>tsunamiSnapshot(raw(...args));

test('all 66 official coastline codes and original disjoint geometry are retained byte-for-byte',()=>{
  assert.equal(index.size,66);assert.equal(createHash('sha256').update(source).digest('hex'),'1acde2b6c6a43843fe171781e8126a8db82ef2dd42a2187db66a3a708fab1dc3');
  assert.ok(index.has('101'));assert.ok(index.has('802'));
  assert.ok(index.get('100').geometry.coordinates.length>1);
  assert.ok(PUBLIC_FILES.includes('data/tsunami-coasts.geojson'));assert.ok(PUBLIC_FILES.includes('js/tsunami-map.js'));
});
for(const level of ['major_warning','warning','advisory','forecast']) {
  test(`only the issued ${level} coastline is drawn with the correct grade color`,()=>{
    const plan=tsunamiCoastPlan(snapshot(level),index,now);
    assert.equal(plan.lines.length,1);assert.equal(plan.lines[0].feature,index.get('101'));
    assert.equal(plan.lines[0].color,TSUNAMI_COAST_COLORS[level]);assert.equal(plan.lines[0].dashed,false);
    assert.deepEqual(plan.missing,[]);
  });
}
test('expired forecasts are removed; untrusted unexpired references remain distinct from clearance',()=>{
  const s=snapshot();let p=tsunamiCoastPlan(s,index,now+90000);
  assert.equal(p.verified,false);assert.deepEqual(p.lines,[]);assert.deepEqual(p.missing,[]);
  s.trusted=false;assert.equal(tsunamiCoastPlan(s,index,now).lines[0].dashed,true);
  s.report.status='cancelled';assert.equal(tsunamiCoastPlan(s,index,now).lines.length,0);
  for(const status of ['cleared','none_reported'])assert.equal(tsunamiCoastPlan({...s,status},index,now).lines.length,0);
});
test('unknown area codes are reported, never approximated with another coast or a whole prefecture',()=>{
  const plan=tsunamiCoastPlan(snapshot('warning','999'),index,now);assert.deepEqual(plan.missing,['999']);assert.equal(plan.lines.length,0);
});
test('malformed coastline features cannot become geographic warning lines',()=>{
  for(const change of [f=>{f.properties.code='unknown'},f=>{f.geometry.type='Polygon'},f=>{f.geometry.coordinates[0][0]=[Infinity,35]},f=>{f.geometry.coordinates[0]=[[140,35]]}]){
    const bad=structuredClone(data);change(bad.features[0]);assert.throws(()=>indexTsunamiCoasts(bad));
  }
  assert.throws(()=>indexTsunamiCoasts({...data,features:[data.features[0],data.features[0]]}));
});
function harness(fetcher=async()=>({ok:true,json:async()=>data})) {
  const layers=[],statuses=[],requests=[];let clock=now;
  const pane={style:{}},map={getPane:()=>null,createPane:()=>pane,attributionControl:{addAttribution(){}}};
  const group={items:[],addTo(){return this},clearLayers(){this.items=[]},remove(){}};
  const L={svg:()=>({addTo(){return this},remove(){}}),layerGroup:()=>group,geoJSON(feature,options){
    const layer={feature,options,addTo(g){g.items.push(this);layers.push(this);return this},bindTooltip(value){this.tooltip=value;return this}};return layer;
  }};
  const controller=createTsunamiMap({getMap:()=>map,getLeaflet:()=>L,document:{createElement:()=>({textContent:''})},now:()=>clock,
    fetcher:(...args)=>{requests.push(args);return fetcher(...args)},onStatus:(...args)=>statuses.push(args)});
  return {controller,layers,statuses,requests,group,pane,setClock:value=>clock=value};
}
test('renderer reuses geometry and removes it immediately on expiry without changing other map layers',async()=>{
  const h=harness(),s=snapshot(),view=tsunamiView(s,now);await h.controller.update(view);
  assert.equal(h.requests.length,1);assert.equal(h.requests[0][0],'data/tsunami-coasts.geojson');assert.equal(h.group.items.length,2);
  assert.equal(h.pane.style.zIndex,'460');assert.equal(h.group.items[1].options.renderer,h.group.items[0].options.renderer);
  assert.ok(h.group.items[1].tooltip.textContent.includes('<img'));assert.ok(h.group.items[1].tooltip.textContent.includes('高い'));
  const count=h.layers.length;await h.controller.update(view);assert.equal(h.layers.length,count);assert.equal(h.requests.length,1);
  h.setClock(now+90001);await h.controller.update(tsunamiView(s,now+90001));
  assert.equal(h.group.items.length,0);assert.equal(h.statuses.at(-1)[0],'expired');
  assert.match(h.statuses.at(-1)[1],/非表示.*解除ではありません/);assert.equal(h.requests.length,1);
});
test('late geometry cannot restore cleared lines or draw an expired lease as a live warning',async()=>{
  let release;const pending=new Promise(done=>release=done);const h=harness(()=>pending);
  const s=snapshot();const first=h.controller.update(tsunamiView(s,now));
  await h.controller.update(tsunamiView({...s,status:'cleared',areas:[]},now));release({ok:true,json:async()=>data});await first;
  assert.equal(h.group.items.length,0);assert.equal(h.requests.length,1);
  const h2=harness();h2.setClock(now+90001);await h2.controller.update(tsunamiView(s,now));
  assert.equal(h2.group.items.length,0);assert.equal(h2.requests.length,0);assert.equal(h2.statuses.at(-1)[0],'expired');
});
test('download failure stays explicit and can recover on a subsequent update',async()=>{
  let failed=true;const h=harness(async()=>({ok:!failed,json:async()=>data}));const view=tsunamiView(snapshot(),now);
  await h.controller.update(view);assert.equal(h.statuses.at(-1)[0],'error');assert.equal(h.group.items.length,0);
  failed=false;await h.controller.update(view);assert.equal(h.statuses.at(-1)[0],'ready');assert.equal(h.group.items.length,2);
});

test('an in-flight coastline download cannot restore lines after the trust deadline',async()=>{
  let release;const h=harness(()=>new Promise(done=>{release=done})),s=snapshot();
  const pending=h.controller.update(tsunamiView(s,now));h.setClock(now+90000);
  release({ok:true,json:async()=>data});await pending;
  assert.equal(h.group.items.length,0);assert.equal(h.statuses.at(-1)[0],'expired');
});
