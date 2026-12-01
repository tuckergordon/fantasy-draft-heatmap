// Browser code used by both pages (the board and the pick table): data loading, URLs, small helpers.
import { loadBoard, BoardError } from './api.js';
import { formatSigned, heatColors } from './logic.js';

// The pages load their scripts through an import map that adds ?v=<build id> to this file's URL.
// Pass the same id on data files so a new deploy never reads an old cached copy of them.
const buildId = new URL(import.meta.url).searchParams.get('v');
const versioned = (url) => (buildId ? `${url}?v=${encodeURIComponent(buildId)}` : url);

const getJson = (url) => fetch(versioned(url)).then((r) => {
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
});

let curvesPromise;
// The pooled curve is required. Without the per-position file the pages still work, pooled only.
function getCurves() {
  curvesPromise ??= Promise.all([
    getJson('expected-points.json'),
    getJson('expected-points-by-position.json').catch(() => null),
  ]).then(([curve, positionCurves]) => ({ curve, positionCurves }));
  return curvesPromise;
}

/** Load a league for either page. Throws BoardError for problems the user can act on. */
export async function loadLeague(leagueId, comparison) {
  const { curve, positionCurves } = await getCurves();
  const data = await loadBoard(leagueId, { curve, positionCurves, comparison: positionCurves ? comparison : 'all' });
  data.hasPositionCurves = Boolean(positionCurves);
  return data;
}

export function errorText(err) {
  return err instanceof BoardError ? err.message : 'Something went wrong loading the page data. Reload and try again.';
}

export const comparisonFromUrl = () => (new URLSearchParams(location.search).get('compare') === 'all' ? 'all' : 'position');

/** Query string that carries the league and comparison from one page to the other. */
export function leagueQuery(leagueId, comparison) {
  const q = new URLSearchParams({ league: leagueId });
  if (comparison === 'all') q.set('compare', 'all');
  return `?${q}`;
}

/** Update the address bar of the current page without adding a history entry. */
export function writeUrl(leagueId, comparison) {
  const url = new URL(location.href);
  url.search = leagueQuery(leagueId, comparison);
  history.replaceState(null, '', url);
}

export function setStatus(statusEl, text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', isError);
  statusEl.setAttribute('role', isError ? 'alert' : 'status');
}

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export const fmt1 = (n) => n.toFixed(1);

export const baselineText = (c) => (c.baseline === 'all' ? 'all positions' : `${c.baseline} picks`) + ' at this slot';

/** Inline CSS variables that colour an element for a difference, in both colour schemes. */
export function colorVars(diff, clamp) {
  const c = heatColors(diff, clamp);
  return `--bg-l:${c.light.bg};--fg-l:${c.light.fg};--bg-d:${c.dark.bg};--fg-d:${c.dark.fg}`;
}

export function leagueSubtitle(data) {
  if (data.weeks >= 18) return `${data.season} season, final. Half-PPR points.`;
  if (data.weeks === 0) return `${data.season} season. No weeks scored yet.`;
  return `${data.season} season, through week ${data.weeks}. Half-PPR points.`;
}

export function setNote(node, text) {
  node.hidden = !text;
  node.textContent = text ?? '';
}

/** Sync the "compare with" radios and the legend key with the chosen comparison. */
export function renderComparison(data, fieldset, legendKey) {
  fieldset.hidden = !data.hasPositionCurves;
  for (const r of fieldset.querySelectorAll('input')) r.checked = r.value === data.comparison;
  if (legendKey) {
    legendKey.textContent = (data.comparison === 'position'
      ? 'Gray: on par with the usual points for that position at that pick. '
      : 'Gray: on par with the usual points for any QB, RB, WR or TE at that pick. ')
      + 'Kickers and defenses have no color.';
  }
}

export { formatSigned };
