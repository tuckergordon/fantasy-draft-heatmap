import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const meta = (attr, name) => {
  const m = html.match(new RegExp(`<meta[^>]*${attr}="${name}"[^>]*content="([^"]*)"`));
  return m ? m[1] : null;
};
const png = (file) => {
  const b = readFileSync(new URL(`../${file}`, import.meta.url));
  assert.equal(b.subarray(1, 4).toString(), 'PNG', `${file} is a PNG`);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b.length };
};

test('Open Graph tags are complete and point at an absolute image URL', () => {
  for (const p of ['og:title', 'og:description', 'og:type', 'og:url', 'og:image', 'og:image:width', 'og:image:height', 'og:image:alt']) {
    assert.ok(meta('property', p), `${p} is set`);
  }
  assert.match(meta('property', 'og:image'), /^__SITE_URL__\/og-image\.png$/);
  assert.match(meta('property', 'og:url'), /^__SITE_URL__\/$/);
  assert.equal(meta('property', 'og:image:width'), '1200');
  assert.equal(meta('property', 'og:image:height'), '630');
});

test('Twitter card uses the large image layout', () => {
  assert.equal(meta('name', 'twitter:card'), 'summary_large_image');
  assert.match(meta('name', 'twitter:image'), /^__SITE_URL__\/og-image\.png$/);
  assert.ok(meta('name', 'twitter:title'));
  assert.ok(meta('name', 'twitter:description'));
  assert.ok(meta('name', 'twitter:image:alt'));
});

test('the preview image is 1200x630 and small enough for link unfurlers', () => {
  assert.ok(existsSync(new URL('../og-image.png', import.meta.url)));
  const { width, height, bytes } = png('og-image.png');
  assert.deepEqual([width, height], [1200, 630]);
  assert.ok(bytes < 600 * 1024, `og-image.png is ${bytes} bytes`);
});

test('an apple-touch-icon exists at 180x180 and is linked', () => {
  assert.match(html, /<link rel="apple-touch-icon" href="apple-touch-icon\.png">/);
  const { width, height } = png('apple-touch-icon.png');
  assert.deepEqual([width, height], [180, 180]);
});

test('the deploy workflow fills in the site URL and ships the images', () => {
  const wf = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  assert.match(wf, /id: pages/);
  assert.match(wf, /steps\.pages\.outputs\.base_url/);
  assert.match(wf, /__SITE_URL__/);
  assert.match(wf, /og-image\.png/);
  assert.match(wf, /apple-touch-icon\.png/);
});

test('the deploy workflow ships both expected-points files the page fetches', () => {
  const wf = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  for (const file of app.match(/expected-points[\w-]*\.json/g)) assert.ok(wf.includes(file), `${file} is copied into build/`);
});
