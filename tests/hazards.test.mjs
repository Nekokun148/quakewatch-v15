import test from 'node:test';
import assert from 'node:assert/strict';
import { tsunamiSnapshot, tsunamiView, forecastHeight, parseDistantQuake, createDistantFeed } from '../js/hazards.js';
import { createObservationFeed, JMA_QUAKE_BASE } from '../js/observations.js';
const now = Date.parse('2026-11-30T00:00:00Z');
const iso = ms => new Date(ms).toISOString();
const area = (level = 'forecast') => ({ code: '100', name: 'テスト区域（模擬）', level, kind: '71',
  maxWave: { height: .2, text: '0.2m未満' }, firstWave: { condition: '津波到達中と推測' } });
const raw = (level = 'forecast') => ({
  status: level === 'forecast' ? 'forecast_only' : ['cleared','none'].includes(level) ? level === 'cleared' ? 'cleared' : 'none_reported' : 'active',
  trusted: true, validUntil: iso(now + 90000),
  report: { id: 'SYNTHETIC-TEST', product: 'VTSE41', status: 'issued', time: iso(now - 1000) },
  areas: [area(level)], comments: { warning: '試験用の説明文です。実際の警報ではありません。' }
});
for (const [level,label] of [['major_warning','大津波警報'],['warning','津波警報'],['advisory','津波注意報'],['forecast','津波予報']]) {
  test(`the received ${label} stays distinct and requires a current trust lease`, () => {
    const data = tsunamiSnapshot(raw(level)), view = tsunamiView(data,now);
    assert.equal(view.level, level); assert.equal(view.label,label); assert.equal(view.verified,true);
    assert.equal(view.snapshot.areas[0].firstWave.condition,'津波到達中と推測');
    assert.equal(tsunamiView(data,now+90000).verified,false);
    assert.match(tsunamiView(data,now+90000).label,/期限切れ.*解除ではありません/);
  });
}
test('loss of trust, missing deadlines, cancellations and unknown states never imply clearance', () => {
  for (const extra of [{ trusted:false },{ validUntil:null },{ validUntil:'invalid' },
    { report:{ ...raw().report,status:'cancelled' } },{ status:'expired',areas:[] },
    { status:'unknown',areas:[] },{ status:'uninitialized',areas:[],report:null }]) {
    const view=tsunamiView(tsunamiSnapshot({ ...raw(),...extra }),now);
    assert.equal(view.verified,false); assert.equal(view.level,'unknown');
    assert.notEqual(view.state,'cleared'); assert.notEqual(view.state,'none_reported');
  }
  assert.equal(tsunamiView(null,now).verified,false);
  const future=raw(); future.report.time=iso(now+20000);
  assert.equal(tsunamiView(tsunamiSnapshot(future),now).verified,false);
});
test('official clearance, none-reported and expired forecast remain different states', () => {
  assert.equal(tsunamiView(tsunamiSnapshot(raw('cleared')),now).state,'cleared');
  assert.equal(tsunamiView(tsunamiSnapshot(raw('none')),now).state,'none_reported');
  const expired=raw(); expired.report.validUntil=iso(now-1);
  assert.equal(tsunamiView(tsunamiSnapshot(expired),now).verified,false);
});
test('forecast qualifiers, zero, and unknown heights cannot turn into exact invented measurements', () => {
  assert.equal(forecastHeight(tsunamiSnapshot(raw()).areas[0].maxWave),'0.2m未満');
  for (const text of ['巨大','高い','10m超','1m以上']) {
    assert.equal(forecastHeight({ height:10,text }),text);
  }
  assert.equal(forecastHeight({ height:0,text:'',heightCondition:'' }),'0m');
  assert.equal(forecastHeight({ height:null,text:'',heightCondition:'不明' }),'不明');
  assert.equal(forecastHeight(null),'不明');
});
test('malformed roots, unknown grades, duplicate codes and inconsistent global grades fail closed', () => {
  for (const data of [null,[],{}, { ...raw(),areas:[area('bad')] },
    { ...raw(),areas:[area(),area()] }, { ...raw(),status:'active' },
    { ...raw('major_warning'),status:'cleared' }, { ...raw(),report:null }]) {
    assert.throws(()=>tsunamiSnapshot(data));
  }
  const data=raw('major_warning');
  data.areas.push({ ...area('forecast'),code:'200' },{ ...area('warning'),code:'201' });
  assert.deepEqual(tsunamiSnapshot(data).areas.map(a=>a.level),['major_warning','warning','forecast']);
});
const distant = () => ({ Control:{ Status:'通常',DateTime:iso(now+1000) },
  Head:{ Title:'遠地地震に関する情報',InfoType:'発表',EventID:'SYNTHETIC-ONLY',ReportDateTime:iso(now) },
  Body:{ Earthquake:{ OriginTime:iso(now-60000),Magnitude:'7.5',
    Hypocenter:{ Area:{ Name:'テスト遠地震源（模擬）',Coordinate:'+51.6+177.0/' } } },
    Comments:{ ForecastComment:{ Text:'試験用の津波の説明' } } } });
test('distant earthquake classification is official, with unknown depth/intensity left unknown', () => {
  const report=parseDistantQuake(distant());
  assert.equal(report.issued,iso(now)); assert.equal(report.depth,null); assert.equal(report.magnitude,7.5);
  assert.deepEqual(report.position,{lat:51.6,lng:177});
  assert.equal(report.maxScale,undefined); assert.match(report.comment,/試験/);
  const invalid=distant(); invalid.Body.Earthquake.Hypocenter.Area.Coordinate='+95.0+177.0/';
  invalid.Body.Earthquake.Magnitude='不明';
  assert.equal(parseDistantQuake(invalid).position,null); assert.equal(parseDistantQuake(invalid).magnitude,null);
  for(const status of ['訓練','試験']) assert.throws(()=>parseDistantQuake({ ...distant(),Control:{Status:status} }));
  assert.throws(()=>parseDistantQuake({ ...distant(),Head:{...distant().Head,Title:'震源・震度情報'} }));
  const cancel=distant(); cancel.Head.InfoType='取消'; delete cancel.Body.Earthquake;
  assert.equal(parseDistantQuake(cancel).cancelled,true);
});
test('distant updates use the latest allowed bulletin, retry failures, deduplicate and process cancellation', async () => {
  let failure=true, calls=0, data=distant(); const reports=[],states=[];
  const feed=createDistantFeed({ fetcher:async url=>{calls++;assert.ok(url.startsWith(JMA_QUAKE_BASE));return failure?{ok:false}:{ok:true,json:async()=>data};},
    onData:r=>reports.push(r),onStatus:state=>states.push(state) });
  const list=[{ttl:'遠地地震に関する情報',rdt:iso(now),json:'20261130000000_20261130000000_VXSE5e_1.json'}];
  await feed.update(list); assert.equal(states.at(-1),'error'); assert.equal(reports.length,0);
  failure=false; await feed.update(list); await feed.update(list);
  assert.equal(calls,2); assert.equal(reports.length,1);
  data={...data,Head:{...data.Head,InfoType:'取消'}};
  await feed.update([{...list[0],ift:'取消',json:'20261130000000_20261130000000_VXSE5e_2.json'}]);
  assert.equal(reports.at(-1).cancelled,true);
  await feed.update([{...list[0],json:'https://invalid.example/data.json'}]);
  assert.equal(calls,3); assert.equal(states.at(-1),'empty');
});
test('existing observation list is shared with distant updates without extra list requests',async()=>{
  const calls=[], lists=[], errors=[];
  let failed=false;
  const feed=createObservationFeed({fetcher:async url=>{calls.push(url);return failed?{ok:false}:{ok:true,json:async()=>[]};},
    onBulletins:value=>lists.push(value),onListError:()=>errors.push(true)});
  await feed.poll(); assert.equal(calls.length,1); assert.deepEqual(lists,[[]]);
  failed=true; await feed.poll(); assert.equal(errors.length,1); assert.equal(lists.length,1);
});


test('an invalid bulletin validity deadline cannot be silently ignored',()=>{
  const data=raw();data.report.validUntil='invalid';assert.throws(()=>tsunamiSnapshot(data));
});

test('lease expiry, bulletin expiry and upstream expired status request hiding without implying official clearance',()=>{
  const s=tsunamiSnapshot(raw());assert.equal(tsunamiView(s,now+89999).expired,false);
  for(const [value,at] of [[s,now+90000],[{...s,report:{...s.report,validUntil:now+5000}},now+5000],[{...s,status:'expired'},now]]) {
    const view=tsunamiView(value,at);assert.equal(view.expired,true);assert.equal(view.state,'expired');
    assert.equal(view.verified,false);assert.match(view.label,/期限切れ.*解除ではありません/);
  }
  assert.equal(tsunamiView({...s,trusted:false},now).expired,false);
  assert.equal(tsunamiView(null,now).expired,false);
});
