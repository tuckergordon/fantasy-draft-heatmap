// Renders og-image.png (1200x630 link preview) and apple-touch-icon.png (180x180).
//   node scripts/make-preview-images.cjs
// The cells use the app's own color scale. Values are made up (seeded), not from a real league.
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');

function seeded(seed) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

(async () => {
  const { heatColors, formatSigned } = await import(path.join(root, 'src/logic.js'));
  const rand = seeded(7);
  const gauss = () => (rand() + rand() + rand() + rand() - 2) * 1.35 * 60; // bell shaped, sd about 47

  const cols = 8, rows = 10;
  let cells = '';
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const d = Math.max(-80, Math.min(80, gauss()));
      const { light } = heatColors(d);
      const label = formatSigned(d).replace(/\.\d$/, '');
      cells += `<div class="c" style="background:${light.bg};color:${light.fg}">${label}</div>`;
    }
  }

  const swatches = [-60, -30, 0, 30, 60].map((d) => `<i style="background:${heatColors(d).light.bg}"></i>`).join('');

  const card = `<!doctype html><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; }
    body { width: 1200px; height: 630px; overflow: hidden; background: #111215; color: #f2f2f0;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; position: relative; }
    .grid { position: absolute; left: 560px; top: -26px; display: grid; grid-template-columns: repeat(${cols}, 84px);
      gap: 6px; transform: rotate(-4deg); transform-origin: 0 0; }
    .c { height: 62px; border-radius: 8px; display: flex; align-items: center; justify-content: center;
      font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .fade { position: absolute; inset: 0; background: linear-gradient(90deg, #111215 0%, #111215 40%, rgba(17,18,21,0) 62%); }
    .text { position: absolute; left: 72px; top: 0; bottom: 0; width: 560px; display: flex; flex-direction: column; justify-content: center; }
    h1 { font-size: 92px; line-height: 0.98; letter-spacing: -0.03em; font-weight: 800; }
    p { margin-top: 28px; font-size: 31px; line-height: 1.3; color: #b9bcc2; max-width: 470px; }
    .legend { margin-top: 36px; display: flex; align-items: center; gap: 14px; font-size: 22px; color: #b9bcc2; }
    .legend span.sw { display: inline-flex; border-radius: 6px; overflow: hidden; }
    .legend i { width: 44px; height: 26px; display: block; }
  </style>
  <div class="grid">${cells}</div><div class="fade"></div>
  <div class="text"><h1>Draft<br>Heat Map</h1>
    <p>Every pick in your Sleeper draft, colored by points against what its slot normally produces.</p>
    <div class="legend">Behind <span class="sw">${swatches}</span> Ahead</div></div>`;

  const iconCell = (d) => `<i style="background:${heatColors(d).light.bg}"></i>`;
  const icon = `<!doctype html><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; } body { width: 180px; height: 180px; background: #111215; padding: 24px; }
    .g { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; width: 132px; height: 132px; }
    i { border-radius: 8px; display: block; }
  </style><div class="g">${[60, 20, -50, 0, 60, -20, -60, 30, 60].map(iconCell).join('')}</div>`;

  const browser = await chromium.launch();
  for (const [html, file, w, h] of [[card, 'og-image.png', 1200, 630], [icon, 'apple-touch-icon.png', 180, 180]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.setContent(html);
    await page.screenshot({ path: path.join(root, file) });
    await page.close();
  }
  await browser.close();
  console.log('wrote og-image.png and apple-touch-icon.png');
})();
