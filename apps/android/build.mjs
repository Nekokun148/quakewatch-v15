// Builds the Android app with the official SDK tools only: no Gradle, no app libraries.
//   node apps/android/build.mjs [--release] [--test-feed ws://10.0.2.2:9148]
// apps/release.ps1 makes the release key and passes it on.
import { spawnSync } from 'node:child_process';
import { copyFile, cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareWeb } from '../windows/prepare-web.mjs';

const PLATFORM = 36, BUILD_TOOLS = '36.0.0', MIN_API = 26;
const here = fileURLToPath(new URL('./', import.meta.url)), root = resolve(here, '../..');

/** The web version synthesizes this sound (js/tsunami-alarm.js); a notification needs it as a file. */
export function tsunamiTone(rate = 24000) {
  const pattern = '1111000110010010', length = rate * 4, wav = Buffer.alloc(44 + length * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + length * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(length * 2, 40);
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const seconds = i / rate, edge = Math.min(1, seconds / .008, (4 - seconds) / .012);
    phase += 2 * Math.PI * (pattern[Math.floor(seconds * 64) % pattern.length] === '1' ? 1024 : 640) / rate;
    wav.writeInt16LE(Math.round(Math.sin(phase) * edge * .5 * 32767), 44 + i * 2);
  }
  return wav;
}

/** 15.0.93 becomes 15000093, so every release counts as newer than the last. */
export const versionCode = version => version.split('.').reduce((code, part) => code * 1000 + Number(part), 0);

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (result.error || result.status !== 0) throw new Error(`${command} ${args[0]}\n${result.error || ''}${result.stdout || ''}${result.stderr || ''}`);
  return result.stdout;
}

// Windows installers put only java and javac on PATH, so take the other tools from the JDK itself.
let jdk;
function jdkTool(name) {
  if (!jdk) {
    const settings = spawnSync('java', ['-XshowSettings:properties', '-version'], { encoding: 'utf8' });
    jdk = /java\.home = (.+)/.exec(settings.stderr || '')?.[1].trim();
    if (!jdk) throw new Error('A Java development kit (17 or newer) is needed.');
  }
  return join(jdk, 'bin', name);
}

const exists = path => stat(path).then(() => true, () => false);

async function findSdk() {
  for (const path of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, join(homedir(), 'Android', 'Sdk'), process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk')]) {
    if (path && await exists(join(path, 'platforms', `android-${PLATFORM}`, 'android.jar')) && await exists(join(path, 'build-tools', BUILD_TOOLS))) return path;
  }
  throw new Error(`Android SDK not found. Install platforms;android-${PLATFORM} and build-tools;${BUILD_TOOLS}, then set ANDROID_HOME.`);
}

async function signingKey(release) {
  if (process.env.QUAKEWATCH_KEYSTORE) {
    if (!process.env.QUAKEWATCH_KEYSTORE_PASS) throw new Error('Set QUAKEWATCH_KEYSTORE_PASS for the release key.');
    return { path: process.env.QUAKEWATCH_KEYSTORE, pass: 'env:QUAKEWATCH_KEYSTORE_PASS', kind: 'release key' };
  }
  if (release) throw new Error('A release needs QUAKEWATCH_KEYSTORE: a debug key is different on every computer, so nobody could update the app.');
  // The standard debug key: fine for trying the app, not for giving it to other people.
  const path = join(homedir(), '.android', 'debug.keystore');
  if (!await exists(path)) {
    await mkdir(join(homedir(), '.android'), { recursive: true });
    run(jdkTool('keytool'), ['-genkeypair', '-keystore', path, '-storetype', 'PKCS12', '-storepass', 'android', '-keypass', 'android', '-alias', 'androiddebugkey',
      '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=Android Debug,O=Android,C=US']);
  }
  return { path, pass: 'pass:android', kind: 'debug key' };
}

export async function buildApp({ testFeed = '', release = false } = {}) {
  if (testFeed && !/^wss?:\/\/[\w.:-]+$/.test(testFeed)) throw new Error('Invalid test feed');
  const key = await signingKey(release), sdk = await findSdk(), tools = join(sdk, 'build-tools', BUILD_TOOLS), jar = join(sdk, 'platforms', `android-${PLATFORM}`, 'android.jar');
  const tool = name => join(tools, process.platform === 'win32' ? name + '.exe' : name);
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const dist = join(here, 'dist'), work = join(dist, testFeed ? 'work-test' : 'work');
  await rm(work, { recursive: true, force: true });
  for (const folder of ['assets', 'gen', 'classes', 'dex', 'res']) await mkdir(join(work, folder), { recursive: true });

  const files = await prepareWeb(join(work, 'assets', 'web'));
  // The page gets this sound from res/raw, where the notifications need it anyway.
  await rm(join(work, 'assets', 'web', 'audio'), { recursive: true });
  await cp(join(here, 'res'), join(work, 'res'), { recursive: true });
  await mkdir(join(work, 'res', 'raw'), { recursive: true });
  await copyFile(join(root, 'audio', 'eew-chime.wav'), join(work, 'res', 'raw', 'eew_chime.wav'));
  await writeFile(join(work, 'res', 'raw', 'tsunami_tone.wav'), tsunamiTone());
  if (testFeed) {
    const feeds = join(work, 'res', 'values', 'feeds.xml'), names = join(work, 'res', 'values', 'strings.xml');
    await writeFile(feeds, (await readFile(feeds, 'utf8')).replaceAll('wss://ws-api.wolfx.jp', testFeed));
    await writeFile(names, (await readFile(names, 'utf8')).replace('>QuakeWatch<', '>QuakeWatch 試験用<'));
  }

  const base = join(work, 'base.apk');
  run(tool('aapt2'), ['compile', '--dir', join(work, 'res'), '-o', join(work, 'res.zip')]);
  run(tool('aapt2'), ['link', '-I', jar, '--manifest', join(here, 'AndroidManifest.xml'), '--java', join(work, 'gen'),
    '--min-sdk-version', String(MIN_API), '--target-sdk-version', String(PLATFORM), '--version-code', String(versionCode(version)), '--version-name', version,
    ...(testFeed ? ['--rename-manifest-package', 'io.github.nekokun148.quakewatch.test'] : []), '-o', base, join(work, 'res.zip')]);

  const list = async folder => (await readdir(folder, { recursive: true, withFileTypes: true })).filter(item => item.isFile()).map(item => join(item.parentPath, item.name));
  const sources = [...await list(join(here, 'src')), ...await list(join(work, 'gen'))].filter(path => path.endsWith('.java'));
  // Compiled against android.jar itself, so using a Java class that phones lack is an error here.
  run(jdkTool('javac'), ['-J-Duser.language=en', '-source', '8', '-target', '8', '-bootclasspath', [jar, join(tools, 'core-lambda-stubs.jar')].join(delimiter), '-encoding', 'UTF-8', '-Xlint:all,-options', '-Werror', '-d', join(work, 'classes'), ...sources]);
  run(jdkTool('java'), ['-cp', join(tools, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--release', '--min-api', String(MIN_API), '--lib', jar,
    '--output', join(work, 'dex'), ...(await list(join(work, 'classes'))).filter(path => path.endsWith('.class'))]);
  // aapt2 would store the page's paths with backslashes on Windows, where phones could not find them.
  run(jdkTool('jar'), ['--update', '--no-manifest', '--file', base, '-C', join(work, 'dex'), 'classes.dex', '-C', work, 'assets']);

  const name = testFeed ? 'QuakeWatch-Android-test.apk' : `QuakeWatch-Android-${version}.apk`, output = join(dist, name);
  run(tool('zipalign'), ['-f', '-P', '16', '4', base, join(work, 'aligned.apk')]);
  run(jdkTool('java'), ['-jar', join(tools, 'lib', 'apksigner.jar'), 'sign', '--v4-signing-enabled', 'false', '--ks', key.path, '--ks-pass', key.pass, '--out', output, join(work, 'aligned.apk')]);
  run(jdkTool('java'), ['-jar', join(tools, 'lib', 'apksigner.jar'), 'verify', '--min-sdk-version', String(MIN_API), output]);
  const certificate = run(jdkTool('java'), ['-jar', join(tools, 'lib', 'apksigner.jar'), 'verify', '--print-certs', output]);
  if (release && /CN=Android Debug/.test(certificate)) throw new Error('This is a debug key, not a release key.');
  return { output, files, key: key.kind, fingerprint: /certificate SHA-256 digest: (\w+)/.exec(certificate)[1], size: (await stat(output)).size };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const at = process.argv.indexOf('--test-feed');
  const result = await buildApp({ testFeed: at > 0 ? process.argv[at + 1] || '' : '', release: process.argv.includes('--release') });
  console.log(`Android app: ${result.output} (${(result.size / 1e6).toFixed(1)} MB, ${result.files} web files, ${result.key})\nSigning certificate SHA-256: ${result.fingerprint}`);
}
