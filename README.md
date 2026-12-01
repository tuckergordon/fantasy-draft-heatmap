# Draft Heat Map

A static web app that draws a Sleeper fantasy football draft board as a heat map. Each pick is colored by how its player's season points compare with what a pick in that slot normally produces.

Open the page, paste a Sleeper league ID, and the board loads. The address bar updates to a shareable link such as `https://<site>/?league=1392950946014715904`.

## What the page shows

- One row per round and one column per team, in snake order (even rounds run right to left). Column headers use the owner's team name, or their display name if they have no team name.
- Each cell shows the pick label (`1.01`), player, position and NFL team, season points so far, and the difference from expectation (`+34.2`). Hover or tap a cell for actual points, expected points and the difference.
- Blue means the player beat the expectation for that slot. Orange means the player fell short. Gray means on par. The scale runs to plus or minus 60 points and then stops. The number stays in every cell, so color is never the only signal.
- Kickers and defenses show points but get no color, because the curves cover QB, RB, WR and TE only.
- By default each pick is compared with players of the same position at that slot, so a late-round QB is not rated against the average RB or WR. A switch above the board compares against all four positions pooled instead. The choice is kept in the link as `?compare=all`.
- Superflex leagues get a note. The curves come from 1-QB drafts, where QBs go later, so QB picks in superflex leagues face a higher bar and look worse than they are.
- A footer row totals each team's difference over its colored picks.
- Above the board, two lists show the five best and five worst picks by difference from expectation. Picks with no color (kickers, defenses, no weeks scored) are left out, and a pick only counts as best if it beat expectation or worst if it fell short.
- `table.html` lists every pick in one table: pick, player, position, NFL team, who drafted it, points, expected points and difference. Click a heading to sort, filter by position, and switch the comparison. It takes the same `?league=` and `?compare=all` as the board, and the two pages link to each other with them.
- Scoring is half-PPR (`pts_half_ppr` from Sleeper). If the league's `scoring_settings.rec` is not 0.5, a note says the values use standard half-PPR scoring.
- Messages cover: league not found, league has no draft, draft not complete, auction draft (only snake and linear are supported), and network errors.

Expected points for a pick come from a full-season curve at the overall pick number (`pick_no`), not the round. The curve is the one for the pick's position, or the pooled curve if you switch it. In a 14-team league, pick 15 is 2.01 and still reads the 15th value. While a season is in progress, expected points are prorated: `curve[pick] * weeks_scored / 18`. `weeks_scored` is the league's `settings.last_scored_leg` when the league season is the current NFL season, and 18 otherwise. The page says "through week N".

## How the expected-points curve is built

`scripts/build_expected_points.py` builds `expected-points.json` (all positions pooled) and `expected-points-by-position.json` (one curve each for QB, RB, WR and TE) from data:

1. Download Fantasy Football Calculator half-PPR ADP (12 teams) for 2018 to 2025.
2. Drop `DEF` and `PK` rows.
3. Download each season's Sleeper stats and the Sleeper player list. Join ADP rows to Sleeper player ids by lowercase name (punctuation and Jr/Sr/II/III/IV/V removed) and position. This matches 1,303 of 1,321 rows.
4. Take each player's full-season `pts_half_ppr`. Players with no stats count as zero, so holdouts, injuries and busts stay in.
5. Fit a non-increasing step function to points against ADP (isotonic regression), using players with ADP up to 160. Past 170 there are single-digit samples per bin, and the isotonic fit's last block there was noise.
6. Smooth with a Gaussian (sigma 10 picks), then take a running minimum so the curve never rises.
7. Hold the curve flat from pick 160 to pick 400. Picks beyond 400 use the last value.

`expected-points.json` is a JSON array indexed by overall pick number. Index 0 is `null` and unused, so `curve[1]` is pick 1. The pooled curve runs from about 221 at pick 1 to about 100 at pick 160 and after.

`expected-points-by-position.json` is an object with the same kind of array under `QB`, `RB`, `WR` and `TE`. Each is fit with the steps above on that position's players only. QB and TE have fewer players (about 170 and 140), so they use a wider smoothing width (15 picks, against 10 for RB and WR). Left of a position's earliest drafted player the curve is flat at that player's level, so the QB curve at pick 1 is an extrapolation. Players drafted that early are rare. Season points differ a lot by position at the same slot: for picks 37 to 84 the averages are about 276 for QB, 149 for WR, 130 for RB and 123 for TE, against 159 pooled. The script prints a round-by-round comparison with the raw data and a text chart so you can check the fit by eye.

To regenerate it (Python 3, no packages needed):

```bash
python3 scripts/build_expected_points.py            # uses data/cache/ if present
python3 scripts/build_expected_points.py --refresh  # download everything again
```

The Fantasy Football Calculator API sends no CORS header, so this runs offline and the result is committed. The browser never calls it. Downloads are cached in `data/cache/`, which git ignores.

## Develop and test

No build step and no dependencies. The site is plain HTML, CSS and ES modules.

```bash
npm run serve   # http://127.0.0.1:8080/ (serves the source folder, with unfilled placeholders)
npm test        # JS unit tests (node:test) and Python unit tests
```

- `src/logic.js` holds the pure logic: snake layout, expected-points lookup and proration, difference, and color mapping. `src/api.js` loads a league and maps failures to messages. `src/app.js` is the board page and `src/table.js` the table page. `src/shared.js` holds what both use: loading a league and the curves, URLs, and small helpers.
- `tests/` covers all of that without a browser. A test checks that text contrast stays at 4.5:1 or better across the whole color scale in light and dark mode.
- `scripts/check-browser.cjs` builds the site the way the deploy does, serves that build, and drives Chromium through Playwright against the live test league at desktop and phone widths, in light and dark mode, and saves screenshots. It needs the network, so it is not part of `npm test`:

```bash
node scripts/check-browser.cjs test-results
```

## Deploy to GitHub Pages

`.github/workflows/deploy.yml` runs on every push to `main` and on manual dispatch. The `build` job runs the tests, then `scripts/build-site.mjs` assembles `build/`, and the job uploads it. The `deploy` job publishes it.

The build script copies the site files and fills in two placeholders in `index.html` and `table.html`:

- `__SITE_URL__`: the Pages `base_url`, for the absolute URLs in the link preview tags.
- `__BUILD_ID__`: the commit hash. It goes on the stylesheet and the entry script (`src/app.js?v=<hash>`), on the modules it imports (through an import map in each page), and on the data files (`shared.js` copies its own `?v=` onto its `fetch` calls).

Every deploy therefore loads new URLs for every script, style and data file. GitHub Pages and CDNs such as Cloudflare cache these files for a while, and without this a visitor could get a new `index.html` with an old `app.js`. Browsers without import map support (Safari before 16.4) load the unversioned module URLs and still work. When you open `index.html` locally the placeholders stay in place, which does no harm.

One-time setup in the repository on GitHub:

1. Settings, Pages, Source: choose **GitHub Actions**.
2. Merge to `main` (or run the workflow from the Actions tab). The site goes live at `https://tuckergordon.github.io/fantasy-draft-heatmap/`. All paths are relative, so the project subpath works.

### Link previews

`index.html` has Open Graph and Twitter card tags, with `og-image.png` (1200x630) as the preview image and `apple-touch-icon.png` as the small icon. Preview tags need absolute URLs, so the tags hold a `__SITE_URL__` placeholder. The build script replaces it with the Pages `base_url`, which is the custom domain when one is set and `https://tuckergordon.github.io/fantasy-draft-heatmap` otherwise. Opening `index.html` locally leaves the placeholder, which only matters to link scrapers.

Previews are the same for every league, because scrapers do not run JavaScript. To redraw the images after a design change:

```bash
node scripts/make-preview-images.cjs
```

Messaging apps cache previews per URL. If an old preview sticks, share the link with an extra query string, such as `?v=2`.

### Custom domain

The secret-santa site uses `secret-santa.tuckergordon.dev`. For this repo, pick a name such as `draft-heatmap.tuckergordon.dev`:

1. Add a DNS record at the registrar or DNS host for `tuckergordon.dev`: type `CNAME`, name `draft-heatmap`, value `tuckergordon.github.io`.
2. In the repository, go to Settings, Pages, Custom domain. Enter `draft-heatmap.tuckergordon.dev` and save. Because the workflow deploys the site, no `CNAME` file is needed in the repo.
3. When GitHub finishes checking DNS, turn on **Enforce HTTPS**.
