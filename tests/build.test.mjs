import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const script = new URL('../scripts/build-site.mjs', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;

function build(siteUrl = 'https://example.com/heatmap/', buildId = 'abc1234def') {
  const out = path.join(mkdtempSync(path.join(tmpdir(), 'site-')), 'build');
  execFileSync('node', [script, out, siteUrl, buildId], { stdio: 'pipe' });
  return out;
}
const read = (out, f) => readFileSync(path.join(out, f), 'utf8');
function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

test('the built site contains everything the page loads', () => {
  const out = build();
  for (const f of [
    'index.html', 'table.html', 'style.css', 'expected-points.json', 'expected-points-by-position.json',
    'og-image.png', 'apple-touch-icon.png', 'src/app.js', 'src/table.js', 'src/shared.js', 'src/api.js', 'src/logic.js',
  ]) assert.ok(existsSync(path.join(out, f)), `${f} is in the build`);
  // Every curve file the app fetches must be shipped.
  for (const f of new Set(readFileSync(path.join(root, 'src/shared.js'), 'utf8').match(/expected-points[\w-]*\.json/g))) {
    assert.ok(existsSync(path.join(out, f)), `${f} is in the build`);
  }
});

test('no placeholder is left in any text file of the build', () => {
  const out = build();
  for (const f of walk(out).filter((p) => /\.(html|js|css|json)$/.test(p))) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /__SITE_URL__|__BUILD_ID__/, `${f} has no placeholder`);
  }
});

test('preview tags get the absolute site URL, without a doubled slash', () => {
  const html = read(build('https://example.com/heatmap/'), 'index.html');
  assert.match(html, /property="og:image" content="https:\/\/example\.com\/heatmap\/og-image\.png"/);
  assert.match(html, /property="og:url" content="https:\/\/example\.com\/heatmap\/"/);
  assert.match(html, /name="twitter:image" content="https:\/\/example\.com\/heatmap\/og-image\.png"/);
});

test('stylesheet, entry script and imported modules carry the build id', () => {
  const html = read(build('https://example.com', 'abc1234def'), 'index.html');
  assert.match(html, /href="style\.css\?v=abc1234def"/);
  assert.match(html, /src="src\/app\.js\?v=abc1234def"/);
  const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  assert.equal(map.imports['./src/api.js'], './src/api.js?v=abc1234def');
  assert.equal(map.imports['./src/logic.js'], './src/logic.js?v=abc1234def');
  // The import map must come before the module script that uses it.
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('type="module"'));
});

test('both pages version their stylesheet, entry script and every module they import', () => {
  const out = build('https://example.com', 'abc1234def');
  const html = read(out, 'table.html');
  assert.match(html, /href="style\.css\?v=abc1234def"/);
  assert.match(html, /src="src\/table\.js\?v=abc1234def"/);
  for (const page of ['index.html', 'table.html']) {
    const map = JSON.parse(read(out, page).match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
    for (const m of ['api', 'logic', 'shared']) assert.equal(map.imports[`./src/${m}.js`], `./src/${m}.js?v=abc1234def`, `${page} maps ${m}.js`);
  }
});

test('every module a page imports is in its import map', () => {
  for (const [page, entry] of [['index.html', 'src/app.js'], ['table.html', 'src/table.js']]) {
    const html = readFileSync(path.join(root, page), 'utf8');
    const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
    const seen = new Set();
    const visit = (file) => {
      for (const m of readFileSync(path.join(root, file), 'utf8').matchAll(/from '(\.\/[^']+)'/g)) {
        const key = `./src/${m[1].slice(2)}`;
        assert.ok(map[key], `${page} import map has ${key}`);
        if (!seen.has(key)) { seen.add(key); visit(key.slice(2)); }
      }
    };
    visit(entry);
  }
});

test('the source modules import each other without a version, so a new build id changes every URL', () => {
  for (const f of ['src/app.js', 'src/table.js', 'src/shared.js', 'src/api.js']) {
    const src = readFileSync(path.join(root, f), 'utf8');
    for (const m of src.matchAll(/from '(\.\/[^']+)'/g)) assert.doesNotMatch(m[1], /\?/, `${f} imports ${m[1]}`);
  }
});

test('the build fails without a site URL or build id', () => {
  const out = path.join(mkdtempSync(path.join(tmpdir(), 'site-')), 'build');
  for (const args of [[out], [out, 'https://example.com'], [out, '', 'abc']]) {
    const r = spawnSync('node', [script, ...args], { stdio: 'pipe', encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /usage: build-site/i);
  }
});

test('the deploy workflow runs the build script with the Pages URL and the commit', () => {
  const wf = readFileSync(path.join(root, '.github/workflows/deploy.yml'), 'utf8');
  assert.match(wf, /id: pages/);
  assert.match(wf, /scripts\/build-site\.mjs/);
  assert.match(wf, /steps\.pages\.outputs\.base_url/);
  assert.match(wf, /github\.sha/);
  assert.match(wf, /path: build/);
});
