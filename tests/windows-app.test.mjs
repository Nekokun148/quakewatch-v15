import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { APP_FILES, appPage, prepareWeb } from '../apps/windows/prepare-web.mjs';
import { PUBLIC_FILES } from '../scripts/build.mjs';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('the Windows app ships every module its page imports, without the map library or map data', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'quakewatch-app-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  assert.equal(await prepareWeb(folder), APP_FILES.length);
  const html = await readFile(join(folder, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /unpkg\.com|rel="manifest"/);
  assert.match(html, /<script src="js\/app\.js" type="module"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="css\/style\.css">/);
  for (const path of ['data/basemap.geojson', 'sw.js']) await assert.rejects(stat(join(folder, path)));
  const seen = new Set(), queue = ['js/app.js'];
  while (queue.length) {
    const path = queue.pop(); if (seen.has(path)) continue; seen.add(path);
    const source = await readFile(join(folder, path), 'utf8');
    for (const [, name] of source.matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+\.js)'/g)) queue.push(join(dirname(path), name).replaceAll('\\', '/'));
  }
  assert.ok(seen.size > 15);
});

test('removing the CDN lines leaves the rest of the page unchanged', async () => {
  const html = await read('index.html'), page = appPage(html);
  assert.equal(html.split('\n').length - page.split('\n').length, 3);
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

test('the app opens the map page in its own muted window, and the web version never shows that button', async () => {
  const [source, html, css] = await Promise.all(['apps/windows/QuakeWatch.cs', 'index.html', 'css/style.css'].map(read));
  const site = source.match(/PublicSite = "([^"]+)"/)[1];
  assert.ok(html.includes(`<a id="appMap" class="app-map" href="${site}" target="_blank"`));
  assert.match(source, /if \(e\.Uri == PublicSite\) ShowMap\(\); else OpenExternal\(e\.Uri\);/);
  assert.match(source, /core\.IsMuted = true;/);
  assert.match(css, /\[data-qw-app="false"\] \.app-map \{ display: none; \}/);
});

test('only live reports reach the app notification, not restored history', async () => {
  const app = await read('js/app.js');
  const calls = [...app.matchAll(/^(.*)\r?\n(.*showToast\(text\);)/gm)].map(match => match[1]);
  assert.equal(calls.length, 3);
  assert.ok(app.includes('if (text === state.lastAnnouncement) announceToHost(text);'));
  assert.ok(app.includes('if (!receiveTsunamiAlarm(view.snapshot)) return;'));
});
