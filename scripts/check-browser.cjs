// Browser check against the live test league. Not part of `npm test` because it needs the network.
//   node scripts/check-browser.cjs [screenshot-dir]
// Uses the pre-installed Chromium via Playwright.
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const LEAGUE = '1392950946014715904';
const outDir = process.argv[2] || path.join(__dirname, '..', 'test-results');

(async () => {
  // Test what ships: build the site the way the deploy does, then serve that.
  const { serve } = await import('./serve.mjs');
  const { buildSite } = await import('./build-site.mjs');
  const buildDir = path.join(require('node:fs').mkdtempSync(path.join(os.tmpdir(), 'heatmap-')), 'build');
  const BUILD_ID = 'testbuild123';
  await buildSite({ outDir: buildDir, siteUrl: 'https://example.test', buildId: BUILD_ID });
  const server = await serve(0, buildDir);
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const errors = [];
  const assetRequests = [];

  const open = async (viewport, colorScheme, hasTouch = false) => {
    const ctx = await browser.newContext({ viewport, colorScheme, hasTouch, isMobile: hasTouch });
    const page = await ctx.newPage();
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.origin === base.replace(/\/$/, '')) assetRequests.push(u);
    });
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    return page;
  };

  for (const [name, viewport, touch] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 390, height: 844 }, true]]) {
    for (const scheme of ['light', 'dark']) {
      const page = await open(viewport, scheme, touch);
      await page.goto(`${base}?league=${LEAGUE}`);
      await page.waitForSelector('td.cell', { timeout: 60000 });

      // Content checks
      assert.equal(await page.locator('td.cell').count(), 210);
      assert.equal(await page.locator('thead th').count(), 15); // round column + 14 teams
      assert.match(await page.locator('#league-sub').innerText(), /through week 12/);
      const first = page.locator('td.cell[data-pick="1"]');
      const text = await first.innerText();
      assert.match(text, /1\.01/);
      assert.match(text, /Jahmyr Gibbs/);
      assert.match(text, /RB · DET/);
      assert.match(text, /304\.4 pts/);
      assert.match(text, /\+\d+\.\d/);
      // Snake: pick 15 (2.01) sits in the same column as pick 14 (1.14), the last column.
      const col = async (n) => page.locator(`td.cell[data-pick="${n}"]`).evaluate((td) => td.cellIndex);
      assert.equal(await col(14), await col(15));
      assert.equal(await col(1), 1);
      assert.match(await page.locator('td.cell[data-pick="15"]').innerText(), /2\.01/);
      // Kickers and defenses: points but no heat color and no difference
      const plain = page.locator('td.cell.plain').first();
      assert.match(await plain.innerText(), /pts/);
      assert.ok(await page.locator('td.cell.plain').count() > 0);
      assert.equal(await page.locator('td.cell.plain .diff').first().innerText(), ' ');
      // Layout: only the board scrolls sideways
      const sizes = await page.evaluate(() => ({
        wrap: [document.getElementById('board-wrap').scrollWidth, document.getElementById('board-wrap').clientWidth],
        doc: [document.documentElement.scrollWidth, window.innerWidth],
      }));
      assert.ok(sizes.wrap[0] > sizes.wrap[1], `board scrolls inside its container (${sizes.wrap})`);
      assert.ok(sizes.doc[0] <= sizes.doc[1], `page does not scroll sideways (${sizes.doc})`);

      // Tooltip: hover on desktop, tap on phone
      if (touch) await first.tap(); else await first.hover();
      await page.waitForSelector('#tip:not([hidden])');
      const tip = await page.locator('#tip').innerText();
      assert.match(tip, /Actual/);
      assert.match(tip, /Expected thru wk 12/);
      assert.match(tip, /Difference/);
      assert.match(tip, /Based on the average for RB picks at this slot/);

      await page.screenshot({ path: path.join(outDir, `${name}-${scheme}.png`) });
      if (name === 'desktop' && scheme === 'light') {
        await page.screenshot({ path: path.join(outDir, 'desktop-light-full.png'), fullPage: true });
      }
      await page.context().close();
    }
  }

  // Submit flow: URL updates, errors show messages
  const page = await open({ width: 900, height: 700 }, 'light');
  await page.goto(base);
  assert.equal(await page.locator('#result').isHidden(), true);
  await page.fill('#league-id', '123456789012');
  await page.click('button[type=submit]');
  await page.waitForSelector('#status.error', { timeout: 60000 });
  assert.match(await page.locator('#status').innerText(), /not found/i);
  assert.match(page.url(), /\?league=123456789012$/);
  await page.fill('#league-id', 'abc');
  await page.click('button[type=submit]');
  assert.match(await page.locator('#status').innerText(), /Enter a Sleeper league ID/);
  await page.fill('#league-id', LEAGUE);
  await page.click('button[type=submit]');
  await page.waitForSelector('td.cell', { timeout: 60000 });
  assert.match(page.url(), new RegExp(`\\?league=${LEAGUE}$`));
  await page.screenshot({ path: path.join(outDir, 'submit-flow.png') });

  // Comparison toggle: position-specific by default, pooled on request, kept in the URL
  const diffOf = async (n) => Number((await page.locator(`td.cell[data-pick="${n}"] .diff`).innerText()).replace('\u2212', '-'));
  const QB_PICK = 63; // 5.07 Drake Maye, QB (round 5 starts at pick 57, slot 7)
  assert.equal(await page.locator('input[name=compare][value=position]').isChecked(), true);
  assert.doesNotMatch(page.url(), /compare=/);
  const qbByPosition = await diffOf(QB_PICK);
  await page.check('input[name=compare][value=all]');
  assert.match(page.url(), /compare=all/);
  assert.match(page.url(), new RegExp(`league=${LEAGUE}`));
  const qbPooled = await diffOf(QB_PICK);
  assert.ok(qbPooled - qbByPosition > 60, `QB looks much better against the pooled curve (${qbPooled} vs ${qbByPosition})`);
  assert.match(await page.locator('#legend-key').innerText(), /any QB, RB, WR or TE/);
  await page.locator(`td.cell[data-pick="${QB_PICK}"]`).hover();
  assert.match(await page.locator('#tip').innerText(), /all positions at this slot/);
  await page.screenshot({ path: path.join(outDir, 'compare-all.png') });
  await page.check('input[name=compare][value=position]');
  assert.doesNotMatch(page.url(), /compare=/);
  assert.equal(await diffOf(QB_PICK), qbByPosition);
  await page.locator(`td.cell[data-pick="${QB_PICK}"]`).hover();
  assert.match(await page.locator('#tip').innerText(), /QB picks at this slot/);
  // A link with compare=all opens in that mode
  await page.goto(`${base}?league=${LEAGUE}&compare=all`);
  await page.waitForSelector('td.cell', { timeout: 60000 });
  assert.equal(await page.locator('input[name=compare][value=all]').isChecked(), true);
  assert.equal(await diffOf(QB_PICK), qbPooled);

  // Network failure
  await page.route('https://api.sleeper.app/**', (r) => r.abort());
  await page.fill('#league-id', LEAGUE);
  await page.click('button[type=submit]');
  await page.waitForSelector('#status.error');
  assert.match(await page.locator('#status').innerText(), /Could not reach Sleeper/);

  // Every script, stylesheet and data file is requested with the build id, so a new deploy
  // cannot be served old cached copies. The page itself and images are not versioned.
  const versionedKinds = assetRequests.filter((u) => /\.(js|css|json)$/.test(u.pathname));
  const names = new Set(versionedKinds.map((u) => u.pathname));
  for (const f of ['/src/app.js', '/src/api.js', '/src/logic.js', '/style.css', '/expected-points.json', '/expected-points-by-position.json']) {
    assert.ok(names.has(f), `${f} was requested`);
  }
  for (const u of versionedKinds) assert.equal(u.searchParams.get('v'), BUILD_ID, `${u.pathname} carries the build id`);

  await browser.close();
  server.close();
  const real = errors.filter((e) => !/Failed to load resource|net::ERR/.test(e));
  assert.deepEqual(real, [], 'no page errors');
  console.log('browser checks passed; screenshots in', outDir);
})().catch((e) => { console.error(e); process.exit(1); });
