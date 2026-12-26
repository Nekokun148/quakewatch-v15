// Copies the web app into the Windows app without the parts its light view never uses.
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUBLIC_FILES } from '../../scripts/build.mjs';

const MAP_ONLY = ['data/basemap.geojson', 'data/monitor-points.json', 'data/tsunami-coasts.geojson', 'sw.js', 'manifest.json'];
export const APP_FILES = PUBLIC_FILES.filter(path => !MAP_ONLY.includes(path));

// The app must not load the map library from a CDN, or offer web-only installation.
export const appPage = html => html.split(/(?<=\n)/)
  .filter(line => !line.includes('https://unpkg.com/') && !line.includes('rel="manifest"')).join('');

export async function prepareWeb(target) {
  const root = new URL('../../', import.meta.url);
  for (const path of APP_FILES) {
    const destination = resolve(target, path);
    await mkdir(dirname(destination), { recursive: true });
    if (path === 'index.html') await writeFile(destination, appPage(await readFile(new URL(path, root), 'utf8')));
    else await copyFile(new URL(path, root), destination);
  }
  return APP_FILES.length;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (!process.argv[2]) throw new Error('Usage: node prepare-web.mjs <folder>');
  console.log(`Windows app: ${await prepareWeb(process.argv[2])} web files`);
}
