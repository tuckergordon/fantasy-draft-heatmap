// Assemble the deployable site and stamp it for this deploy.
//   node scripts/build-site.mjs <outDir> <siteUrl> <buildId>
//
// - Copies the site files into <outDir>.
// - Replaces __SITE_URL__ (absolute URL for link previews) and __BUILD_ID__ in index.html and table.html.
//   The build id goes on the stylesheet, the entry script and, through an import map, the modules
//   it imports. Each deploy therefore loads new URLs, so a cache cannot serve a mix of old and new files.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [
  'index.html', 'table.html', 'style.css', 'expected-points.json', 'expected-points-by-position.json',
  'og-image.png', 'apple-touch-icon.png',
];

export async function buildSite({ outDir, siteUrl, buildId }) {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  for (const f of FILES) await cp(path.join(root, f), path.join(outDir, f));
  await cp(path.join(root, 'src'), path.join(outDir, 'src'), { recursive: true });

  for (const page of ['index.html', 'table.html']) {
    const pagePath = path.join(outDir, page);
    const html = (await readFile(pagePath, 'utf8'))
      .replaceAll('__SITE_URL__', siteUrl.replace(/\/+$/, ''))
      .replaceAll('__BUILD_ID__', encodeURIComponent(buildId));
    if (/__SITE_URL__|__BUILD_ID__/.test(html)) throw new Error(`a placeholder was left in ${page}`);
    await writeFile(pagePath, html);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [outDir, siteUrl, buildId] = process.argv.slice(2);
  if (!outDir || !siteUrl || !buildId) {
    console.error('usage: build-site.mjs <outDir> <siteUrl> <buildId>');
    process.exit(1);
  }
  await buildSite({ outDir: path.resolve(outDir), siteUrl, buildId });
  console.log(`built ${outDir} for ${siteUrl} (build ${buildId})`);
}
