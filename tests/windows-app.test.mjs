import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { APP_FILES, appPage, prepareWeb } from '../apps/windows/prepare-web.mjs';
import { PUBLIC_FILES } from '../scripts/build.mjs';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('the apps ship every module their page imports, without the map library or map data', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'quakewatch-app-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  assert.equal(await prepareWeb(folder), APP_FILES.length);
  const html = await readFile(join(folder, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /unpkg\.com|rel="manifest"/);
  assert.match(html, /<script src="js\/app\.js" type="module"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="css\/style\.css">/);
  for (const path of ['data/basemap.geojson', 'js/stations.js', 'sw.js']) await assert.rejects(stat(join(folder, path)));
  const seen = new Set(), queue = ['js/app.js'];
  while (queue.length) {
    const path = queue.pop(); if (seen.has(path)) continue; seen.add(path);
    const source = await readFile(join(folder, path), 'utf8');
    for (const [, name] of source.matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+\.js)'/g)) queue.push(join(dirname(path), name).replaceAll('\\', '/'));
  }
  assert.ok(seen.size > 15);
  assert.doesNotMatch(html, /stations\.js/);
  const app = await readFile(join(folder, 'js/app.js'), 'utf8');
  // Only the map draws these points, so the apps carry an empty list instead of 45 KB.
  assert.equal(await readFile(join(folder, 'js/seafloor-stations.js'), 'utf8'), 'export const SEAFLOOR_STATIONS = [];\n');
  assert.equal(app.split('OBSERVATION_STATIONS').length, 2);
  // Its own definition, the two map renderers and the monitor image mapping: none runs in the light view.
  assert.equal(app.split('buildObservationStations()').length, 5);
});

test('removing the CDN lines leaves the rest of the page unchanged', async () => {
  const html = await read('index.html'), page = appPage(html);
  assert.equal(html.split('\n').length - page.split('\n').length, 4);
  assert.equal(PUBLIC_FILES.some(path => path.startsWith('apps/')), false);
});

test('the Windows app only trusts its own page and keeps receiving after its window closes', async () => {
  const [source, app] = await Promise.all([read('apps/windows/QuakeWatch.cs'), read('js/app.js')]);
  assert.match(source, /StartPage = Origin \+ "\/index\.html\?app=1"/);
  assert.match(source, /if \(!IsAppPage\(e\.Source\)\) return;/);
  assert.match(source, /var allowed = IsAppPage\(e\.Uri\) &&/);
  assert.doesNotMatch(source, /PermissionKind\.(?:Geolocation|Microphone|Camera|ClipboardRead)/);
  assert.match(source, /AreHostObjectsAllowed = false/);
  assert.match(source, /e\.CloseReason != CloseReason\.WindowsShutDown/);
  assert.ok(source.includes("addEventListener('qw-announcement'") && app.includes("new CustomEvent('qw-announcement'"));
});

test('the Windows app is one file that carries its page, libraries and licences', async () => {
  const [source, script] = await Promise.all(['apps/windows/QuakeWatch.cs', 'apps/windows/build.ps1'].map(read));
  assert.match(script, /"\/resource:\$work\\app\.zip,app\.zip"/);
  assert.match(source, /GetManifestResourceStream\("app\.zip"\)/);
  assert.match(source, /Package\.Open\(\);\s*Run\(args\);/);
  assert.match(source, /MethodImplOptions\.NoInlining\)\]\s*private static void Run\(/);
  // The page only ever comes from the program itself, including its error answers.
  assert.match(source, /AddWebResourceRequestedFilter\(Origin \+ "\/\*", CoreWebView2WebResourceContext\.All\)/);
  assert.match(source, /Package\.Find\("web\/" \+ path\)/);
  assert.doesNotMatch(source, /SetVirtualHostNameToFolderMapping/);
  // Native code has to be a file; it is compared with the packaged copy before every use.
  assert.match(source, /!File\.ReadAllBytes\(file\)\.SequenceEqual\(content\)/);
  for (const name of ['WebView2-LICENSE.txt', 'WebView2-NOTICE.txt']) assert.ok(source.includes(name) && script.includes(name));
});

test('both apps say where their information comes from, and hide the feed that only answers the website', async () => {
  const [about, windows, android, html, css] = await Promise.all(['apps/ABOUT.md', 'apps/windows/QuakeWatch.cs',
    'apps/android/src/io/github/nekokun148/quakewatch/OptionsActivity.java', 'index.html', 'css/style.css'].map(read));
  for (const text of ['Wolfx Project', 'https://wolfx.jp/', '気象庁', 'YDITS', '防災科研', 'tts.quest']) assert.ok(about.includes(text), text);
  assert.match(windows, /new\[\] \{ "web\/ABOUT\.md", "WebView2-LICENSE\.txt", "WebView2-NOTICE\.txt", "web\/THIRD_PARTY_NOTICES\.md" \}/);
  assert.ok(android.includes('asset("ABOUT.md")') && android.includes('asset("THIRD_PARTY_NOTICES.md")'));
  assert.ok(html.includes('id="taiwanSummary"') && css.includes('[data-qw-app="true"] :is(#taiwanReports, #taiwanSummary) { display: none; }'));
});

test('a release is signed with a kept key whose password is never stored', async () => {
  const [script, build, ignore] = await Promise.all(['apps/release.ps1', 'apps/android/build.mjs', '.gitignore'].map(read));
  // Windows PowerShell reads Japanese correctly only when the file starts with a byte order mark.
  assert.equal(script.codePointAt(0), 0xfeff);
  assert.match(script, /Read-Host \$Prompt -AsSecureString/);
  assert.match(script, /finally \{\s*\$env:QUAKEWATCH_KEYSTORE_PASS = \$given/);
  assert.match(script, /if \(-not \(Test-Path \$key\)\) \{/, 'an existing key is never replaced');
  assert.match(script, /build\.mjs" --release/);
  assert.match(build, /if \(release\) throw new Error\(/);
  for (const text of ['release/', '*.p12']) assert.ok(ignore.split(/\r?\n/).includes(text), text);
});

test('the app opens the map page in its own muted window, and the web version never shows that button', async () => {
  const [source, html, css] = await Promise.all(['apps/windows/QuakeWatch.cs', 'index.html', 'css/style.css'].map(read));
  const site = source.match(/PublicSite = "([^"]+)"/)[1];
  assert.ok(html.includes(`<a id="appMap" class="app-map" href="${site}" target="_blank"`));
  assert.match(source, /if \(e\.Uri == PublicSite\) ShowMap\(\); else OpenExternal\(e\.Uri\);/);
  assert.match(source, /core\.IsMuted = true;/);
  assert.match(source, /core\.Navigate\(MainWindow\.PublicSite \+ "\?view=map"\);/);
  assert.match(css, /\[data-qw-app="false"\] \.app-map \{ display: none; \}/);
});

test('only live reports reach the app notification, not restored history', async () => {
  const app = await read('js/app.js');
  const calls = [...app.matchAll(/^(.*)\r?\n(.*showToast\(text\);)/gm)].map(match => match[1]);
  assert.equal(calls.length, 3);
  assert.ok(app.includes('if (text === state.lastAnnouncement) announceToHost(text);'));
  assert.ok(app.includes('if (!receiveTsunamiAlarm(view.snapshot)) return;'));
});
