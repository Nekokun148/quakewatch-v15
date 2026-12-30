import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWolfxFeed, wolfxReport } from '../js/wolfx.js';
import { createEEWTracker, eewInfo } from '../js/eew.js';
import { tsunamiSnapshot, tsunamiView } from '../js/hazards.js';
import { createTsunamiAlarmTracker } from '../js/tsunami-alarm.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = join(root, 'apps/android/src/io/github/nekokun148/quakewatch');
const CORE = ['Json', 'Eew', 'Tsunami', 'WebSocket', 'Feed'].map(name => join(source, name + '.java'));
const java = !spawnSync('javac', ['-version']).error && !spawnSync('java', ['-version']).error;
const now = Date.UTC(2026, 11, 27, 3, 0, 0);
const jst = time => new Date(time + 32400000).toISOString().slice(0, 19).replaceAll('-', '/').replace('T', ' ');

const eew = (change = {}) => ({ type: 'jma_eew', Title: '緊急地震速報（予報）', CodeType: 'Ｍ、最大予測震度及び主要動到達予測時刻の緊急地震速報',
  Issue: { Source: '東京', Status: '通常' }, EventID: '20261227120000', Serial: 1, AnnouncedTime: jst(now - 2000), OriginTime: jst(now - 12000),
  Hypocenter: '石川県能登地方', Latitude: 37.5, Longitude: 137.2, Magnitude: 5.1, Depth: 10, MaxIntensity: '4',
  Accuracy: { Epicenter: 'IPF 法（5 点以上）', Depth: 'IPF 法（5 点以上）', Magnitude: '全点（最大5点）' },
  isTraining: false, isAssumption: false, isWarn: false, isFinal: false, isCancel: false, WarnArea: [], ...change });
const area = (Chiiki, Shindo1, Shindo2 = Shindo1, change = {}) => ({ Chiiki, Shindo1, Shindo2, Time: '120020', Type: '警報', Arrive: '未到達', ...change });
const eewCases = [
  eew(), eew(), eew({ Serial: 2, MaxIntensity: '5弱' }), eew({ Serial: 3, MaxIntensity: '5強', isWarn: true, WarnArea: [area('石川県能登', '5強', '5弱'), area('新潟県上越', '4')] }),
  eew({ Serial: 2 }), eew({ Serial: 4, MaxIntensity: '5強', isWarn: true, isFinal: true }), eew({ Serial: 5, isCancel: true, Issue: { Source: '東京', Status: '取り消し' } }),
  eew({ EventID: 'none', isCancel: true }),
  eew({ EventID: 'level', CodeType: '最大予測震度のみの緊急地震速報', MaxIntensity: '5弱', OriginTime: '', isWarn: true, WarnArea: [area('宮城県北部', '5弱')] }),
  eew({ EventID: 'level', Serial: 2, OriginTime: jst(now - 9000), MaxIntensity: '6弱', isWarn: true }),
  eew({ EventID: 'assumed', isAssumption: true, OriginTime: jst(now - 7000), MaxIntensity: '5弱', WarnArea: [area('千葉県北西部', '5弱', '不明', { Arrive: 'PLUM 法による予測' })] }),
  eew({ EventID: 'training', isTraining: true, MaxIntensity: '7', OriginTime: jst(now - 6000) }), eew({ EventID: 'exercise', Issue: { Source: '東京', Status: '訓練' }, MaxIntensity: '7' }),
  eew({ EventID: 'deep', MaxIntensity: '不明', OriginTime: jst(now - 5000) }), eew({ EventID: 'zero', MaxIntensity: '0', OriginTime: jst(now - 4000) }),
  eew({ EventID: 'old', AnnouncedTime: jst(now - 121000) }), eew({ EventID: 'edge', AnnouncedTime: jst(now - 120000), OriginTime: jst(now - 130000), MaxIntensity: '7' }),
  eew({ EventID: 'future', AnnouncedTime: jst(now + 11000) }), eew({ EventID: 'twin', OriginTime: jst(now - 5000), MaxIntensity: '3' }),
  eew({ EventID: 'bad', MaxIntensity: '8' }), eew({ EventID: 'bad', Serial: 0 }), eew({ EventID: 'bad', Serial: 1.5 }), eew({ EventID: '' }), eew({ EventID: 'bad', isWarn: 'true' }),
  eew({ EventID: 'bad', OriginTime: '' }), eew({ EventID: 'bad', Hypocenter: null }), eew({ EventID: 'bad', AnnouncedTime: '2026/13/01 00:00:00' }), eew({ EventID: 'bad', Issue: null }),
  eew({ EventID: 'odd', OriginTime: jst(now - 3000), WarnArea: [null, 'x', area('', '5弱'), area('福島県浜通り', '8'), area('茨城県北部', '不明', '4'), area('茨城県北部', '6強')] }),
  eew({ EventID: 'nolist', OriginTime: jst(now - 2500), WarnArea: 'none' })
];

const iso = time => new Date(time).toISOString();
const wave = (id, status, areas, change = {}) => ({ type: 'jma_tsunami', status, trusted: true, validUntil: iso(now + 120000), areas: areas.map(([code, level]) => ({ code, name: '区域' + code, level })),
  report: { id, time: iso(now - 5000), status: 'issued', product: 'VTSE41', eventIds: ['e1'], ...change.report }, ...change.top });
const tsunamiCases = [
  wave('a', 'active', [['201', 'advisory']]), wave('b', 'active', [['201', 'warning'], ['100', 'advisory']], { report: { time: iso(now - 4000) } }),
  wave('b', 'active', [['201', 'warning'], ['100', 'advisory']], { report: { time: iso(now - 4000) } }),
  wave('b2', 'active', [['201', 'warning'], ['100', 'advisory'], ['400', 'advisory']], { report: { time: iso(now - 3800) } }),
  wave('a', 'active', [['201', 'major_warning']]), wave('c', 'active', [['201', 'warning'], ['100', 'advisory']], { report: { time: iso(now - 3500), eventIds: ['e1', 'e2'] } }),
  wave('d', 'active', [['201', 'major_warning'], ['100', 'advisory']], { report: { time: iso(now - 3000), eventIds: ['e1', 'e2'] } }),
  wave('d', 'active', [['201', 'major_warning'], ['100', 'advisory']], { report: { time: iso(now - 3000) }, top: { validUntil: iso(now + 60000) } }),
  wave('e', 'active', [['300', 'major_warning']], { report: { time: iso(now - 2500) }, top: { test: true } }),
  wave('f', 'forecast_only', [['201', 'forecast']], { report: { time: iso(now - 2400) } }), wave('g', 'cleared', [['201', 'cleared']], { report: { time: iso(now - 2300) } }),
  wave('h', 'active', [['201', 'warning']], { report: { time: iso(now - 2200), status: 'cancelled' } }), wave('i', 'active', [['201', 'warning']], { report: { time: iso(now - 2100) } }),
  wave('j', 'expired', [], { report: { time: iso(now - 2000) } }), wave('k', 'none_reported', [], { report: { time: iso(now - 1900) } }),
  wave('l', 'active', [['500', 'warning']], { report: { time: iso(now - 1800) }, top: { trusted: false } }), wave('m', 'active', [['600', 'warning']], { report: { time: iso(now - 1700) }, top: { validUntil: iso(now - 1) } }),
  wave('bad', 'active', [['201', 'forecast']]), wave('bad', 'cleared', [['201', 'warning']]), wave('bad', 'active', []), wave('bad', 'active', [['201', 'warning'], ['201', 'advisory']]),
  wave('bad', 'active', [['20', 'warning']]), wave('bad', 'active', [['201', 'huge']]), wave('bad', 'soon', [['201', 'warning']]), wave('', 'active', [['201', 'warning']]),
  wave('bad', 'active', [['201', 'warning']], { report: { time: '2026-12-27 12:00' } }), wave('bad', 'active', [['201', 'warning']], { top: { report: null } }), wave('bad', 'active', [['201', 'warning']], { top: { areas: null } })
];
// An old warning found right after connecting is shown as current but never sounds.
const oldWarning = wave('old', 'active', [['201', 'warning']], { report: { time: iso(now - 200000) } });

let classes;
async function core(requests) {
  const answer = spawnSync('java', ['-Dfile.encoding=UTF-8', '-cp', classes, 'io.github.nekokun148.quakewatch.CoreCheck'],
    { input: requests.map(request => JSON.stringify(request)).join('\n') + '\n', encoding: 'utf8' });
  assert.equal(answer.status, 0, answer.stderr);
  return answer.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
}

test('Android receiving rules', { skip: java ? false : 'Java is not installed' }, async t => {
  classes = await mkdtemp(join(tmpdir(), 'quakewatch-core-'));
  t.after(() => rm(classes, { recursive: true, force: true }));
  const built = spawnSync('javac', ['--release', '11', '-encoding', 'UTF-8', '-d', classes, ...CORE, join(root, 'tests/android/CoreCheck.java')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);

  await t.test('judge early warnings exactly like the web version', async () => {
    const track = createEEWTracker(), received = new Set();
    const expected = eewCases.map(data => {
      let parsed;
      try { parsed = wolfxReport(data, now); } catch { return 'error'; }
      const { report, stale, training } = parsed;
      if (stale) return null;
      const key = `${report.issue.eventId}/${training}`, unmatched = report.cancelled && !received.has(key);
      if (!report.cancelled) received.add(key);
      const result = track(report, { silent: training, now });
      if (!result.accepted || training || unmatched) return null;
      const info = eewInfo(report);
      return { stage: info.stage, place: report.earthquake?.hypocenter.name ?? '', maxScale: info.maxScale, alarm: Boolean(result.sound), cancelled: info.cancelled, plum: info.plum,
        strong: new Set(report.areas.filter(item => item.scaleTo >= 30 && item.name).map(item => item.name)).size };
    });
    const actual = (await core(eewCases.map(data => ({ kind: 'eew', now, data })))).map(item => {
      if (!item?.key) return item;
      const { key, title, details, ...rest } = item;
      return rest;
    });
    assert.deepEqual(actual, expected);
    assert.equal(expected.filter(item => item === 'error').length, 9);
    assert.ok(expected.filter(item => item?.alarm).length >= 5 && expected.filter(item => item && !item.alarm).length >= 5);
  });

  await t.test('never present an uncertain epicenter as confirmed', async () => {
    const [level, assumed, normal] = await core([eewCases[8], eewCases[10], eewCases[0]].map(data => ({ kind: 'eew', now, data })));
    assert.match(level.details, /^予想最大震度 5弱 \/ 検知地域：石川県能登地方\nレベル法による発表です。震源と発生時刻は未確定です。/);
    assert.match(assumed.details, /^予想最大震度 5弱 \/ 震源：石川県能登地方（仮定）\n仮定震源要素による発表です。震源は未確定です。\nPLUM法による予想を含みます。/);
    assert.equal(normal.details, '予想最大震度 4 / 震源：石川県能登地方\n続報に注意してください。');
    assert.equal(normal.title, '緊急地震速報 予報・第1報');
  });

  await t.test('judge tsunami reports exactly like the web version', async () => {
    for (const cases of [tsunamiCases, [oldWarning]]) {
      const track = createTsunamiAlarmTracker();
      let last = null;
      const time = data => Date.parse(data?.report?.time) || 0;
      const expected = cases.map(data => {
        let next;
        try { next = tsunamiSnapshot(data); } catch { return 'error'; }
        if (last && (time(next) < time(last) || (time(next) === time(last) && next.report.id === last.report.id && next.report.status === last.report.status
          && next.status === last.status && next.trusted && last.trusted && next.validUntil < last.validUntil))) return null;
        last = next;
        const view = tsunamiView(next, now);
        return { alarm: track(next, { now }), label: view.label, verified: view.verified };
      });
      const actual = (await core(cases.map(data => ({ kind: 'tsunami', now, data })))).map(item => item?.label ? { alarm: item.alarm, label: item.label, verified: item.verified } : item);
      assert.deepEqual(actual, expected);
    }
    const [first, later] = await core([{ kind: 'tsunami', now, data: tsunamiCases[1] }, { kind: 'view', now: now + 121000 }]);
    assert.equal(first.details, '津波警報：区域201\n津波注意報：区域100');
    assert.equal(first.warning, true);
    assert.equal(later, '津波情報の期限切れ・現況未確認（解除ではありません）');
  });

  await t.test('keep one connection: pings, split messages, replies and a retry after it drops', async t => {
    const got = [], frame = (first, body) => Buffer.concat([Buffer.from([first, body.length]), body]);
    let connections = 0;
    const server = createServer().on('upgrade', (request, socket) => {
      connections++;
      const accept = createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      const beat = Buffer.from(JSON.stringify({ type: 'heartbeat', timestamp: Date.now() }));
      socket.write(Buffer.concat([frame(0x89, Buffer.from('p')), frame(0x01, beat.subarray(0, 9)), frame(0x89, Buffer.from('q')), frame(0x80, beat.subarray(9)), frame(0x81, Buffer.from('{"type":"jma_eew"}'))]));
      socket.on('error', () => {}).on('data', data => {
        for (let at = 0; at + 6 <= data.length;) {
          const length = data[at + 1] & 127, mask = data.subarray(at + 2, at + 6);
          got.push((data[at] & 15) + ':' + Buffer.from(data.subarray(at + 6, at + 6 + length)).map((byte, i) => byte ^ mask[i % 4]).toString());
          at += 6 + length;
          if (got.length === 3) setTimeout(() => socket.destroy(), 100);
        }
      });
    });
    await new Promise(ready => server.listen(0, '127.0.0.1', ready));
    t.after(() => server.close());
    const app = spawn('java', ['-cp', classes, 'io.github.nekokun148.quakewatch.CoreCheck', `ws://127.0.0.1:${server.address().port}/jma_eew`, 'jma_eew', 'query_jmaeew', '3']);
    let output = '';
    app.stdout.on('data', data => { output += data; });
    await new Promise(done => app.on('close', done));
    assert.deepEqual(got, ['1:query_jmaeew', '10:p', '10:q'], 'Wolfx heartbeats need no answer');
    assert.deepEqual(output.trim().split(/\r?\n/).map(line => Object.values(JSON.parse(line))[0]), ['CONNECTING', 'LIVE', 'jma_eew', 'RETRY', 'STOPPED']);
    assert.equal(connections, 1);
  });

  await t.test('read JSON as strictly as JavaScript', async () => {
    const texts = ['{}', '[1,-0.5,1e3,"\\u3042\\n"]', ' {"a":{"b":[true,false,null]}} ', '', '{', '{"a":1,}', '[1,]', '01', '1.', '+1', '"\t"', '"\\x"', 'nul', '{"a":1}x', "{'a':1}", '-', '[1 2]'];
    const expected = texts.map(text => { try { JSON.parse(text); return true; } catch { return false; } });
    assert.deepEqual(await core(texts.map(text => ({ kind: 'json', text }))), expected);
  });
});

test('the Android app keeps its safety rules', async () => {
  const wolfx = await readFile(join(root, 'js/wolfx.js'), 'utf8'), feeds = await readFile(join(root, 'apps/android/res/values/feeds.xml'), 'utf8');
  assert.ok(typeof createWolfxFeed === 'function' && wolfx.includes("WOLFX_EEW_SOCKET = 'wss://ws-api.wolfx.jp/jma_eew'"));
  assert.deepEqual([...feeds.matchAll(/>(wss?:[^<]+)</g)].map(match => match[1]), ['wss://ws-api.wolfx.jp/jma_eew', 'wss://ws-api.wolfx.jp/jma_tsunami']);
  const code = Object.fromEntries(await Promise.all((await readdir(source)).map(async name => [name, await readFile(join(source, name), 'utf8')])));
  for (const text of Object.values(code)) assert.doesNotMatch(text, /addJavascriptInterface|setHostnameVerifier|X509TrustManager|setWebContentsDebuggingEnabled/);
  assert.match(code['WebSocket.java'], /setEndpointIdentificationAlgorithm\("HTTPS"\)/);
  // Closing an encrypted socket on Android's main thread ends the app, so other threads may only abort it.
  assert.match(code['Feed.java'], /if \(old != null\) old\.abort\(\);/);
  // Android 16 silences the second ungrouped notification: every alert goes through the one grouped path.
  assert.equal(code['Alerts.java'].match(/manager\.notify\(/g).length, 3);
  assert.equal(code['Alerts.java'].match(/setGroup\(GROUP\)/g).length, 2);
  // The warning sound is packaged once, and the page's own process ends when the app leaves the screen.
  const build = await readFile(join(root, 'apps/android/build.mjs'), 'utf8');
  assert.match(build, /await rm\(join\(work, 'assets', 'web', 'audio'\), \{ recursive: true \}\);/);
  assert.match(code['MainActivity.java'], /CHIME\.equals\(path\) \? getResources\(\)\.openRawResource\(R\.raw\.eew_chime\)/);
  assert.match(code['MainActivity.java'], /level < TRIM_MEMORY_UI_HIDDEN[^;]*return;[\s\S]*?renderer\.terminate\(\);/);
  assert.match(code['MainActivity.java'], /removePage\(\);\s*if \(visible\) recreate\(\);/);
  assert.match(code['MapActivity.java'], /loadUrl\(Screens\.PUBLIC_SITE \+ "\?view=map"\);/);
  const manifest = await readFile(join(root, 'apps/android/AndroidManifest.xml'), 'utf8');
  assert.equal(manifest.match(/android:exported="true"/g).length, 1);
  assert.match(manifest, /ReceiverService" android:process=":receiver" android:exported="false" android:directBootAware="true" android:foregroundServiceType="specialUse"/);
  assert.match(manifest, /android:allowBackup="false" android:usesCleartextTraffic="false"/);
  assert.doesNotMatch(manifest, /LOCATION|CAMERA|RECORD_AUDIO|READ_|EXTERNAL_STORAGE/);
});

test('Android version codes grow with every release and the tsunami sound is a complete file', async () => {
  const { tsunamiTone, versionCode } = await import('../apps/android/build.mjs');
  assert.ok(versionCode('15.0.93') === 15000093 && versionCode('15.0.100') > versionCode('15.0.99') && versionCode('15.1.0') > versionCode('15.0.100'));
  const wav = tsunamiTone(8000);
  assert.equal(wav.length, 44 + 8000 * 4 * 2);
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.readInt16LE(44), 0);
});
