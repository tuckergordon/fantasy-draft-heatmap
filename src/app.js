// Browser UI: reads ?league=, loads the board, draws it, and shows tooltips.
import { loadBoard, BoardError } from './api.js';
import { formatSigned, heatColors, parseLeagueId, HEAT_CLAMP } from './logic.js';

const $ = (id) => document.getElementById(id);
const form = $('league-form');
const input = $('league-id');
const statusEl = $('status');
const resultEl = $('result');
const boardEl = $('board');
const tip = $('tip');

let curvesPromise;
let runId = 0;
let comparison = new URLSearchParams(location.search).get('compare') === 'all' ? 'all' : 'position';
let current = null; // the loaded league, kept so the comparison can change without refetching
let currentWeeks = 0; // weeks scored for the board on screen, used by the tooltip

// index.html loads this file as app.js?v=<build id>. Pass the same id on data files so a new
// deploy never reads an old cached copy of them.
const buildId = new URL(import.meta.url).searchParams.get('v');
const versioned = (url) => (buildId ? `${url}?v=${encodeURIComponent(buildId)}` : url);

const getJson = (url) => fetch(versioned(url)).then((r) => {
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
});

// The pooled curve is required. Without the per-position file the page still works, pooled only.
function getCurves() {
  curvesPromise ??= Promise.all([
    getJson('expected-points.json'),
    getJson('expected-points-by-position.json').catch(() => null),
  ]).then(([curve, positionCurves]) => ({ curve, positionCurves }));
  return curvesPromise;
}

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', isError);
  statusEl.setAttribute('role', isError ? 'alert' : 'status');
}

function colorVars(diff, clamp) {
  const c = heatColors(diff, clamp);
  return `--bg-l:${c.light.bg};--fg-l:${c.light.fg};--bg-d:${c.dark.bg};--fg-d:${c.dark.fg}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const fmt1 = (n) => n.toFixed(1);

const baselineText = (c) => (c.baseline === 'all' ? 'all positions' : `${c.baseline} picks`) + ' at this slot';

function cellSummary(c, weeks) {
  const who = `${c.name}, ${c.position ?? 'unknown position'}${c.team ? ` ${c.team}` : ''}`;
  if (!c.heat) return `${c.label} ${who}: ${fmt1(c.points)} points. No expectation for this position.`;
  if (c.diff == null) return `${c.label} ${who}: ${fmt1(c.points)} points. No weeks scored yet.`;
  return `${c.label} ${who}: ${fmt1(c.points)} points, expected ${fmt1(c.expected)} through week ${weeks} (${baselineText(c)}), difference ${formatSigned(c.diff)}.`;
}

function renderBoard(board, weeks) {
  boardEl.replaceChildren();
  boardEl.style.setProperty('--cols', board.numTeams);

  const thead = el('thead');
  const hr = el('tr');
  hr.append(el('th', 'round'));
  for (const col of board.columns) {
    const th = el('th');
    th.scope = 'col';
    th.append(document.createTextNode(col.name), el('span', 'slot', `Slot ${col.slot}`));
    hr.append(th);
  }
  thead.append(hr);

  const tbody = el('tbody');
  for (const row of board.rows) {
    const tr = el('tr');
    const rh = el('th', 'round', `R${row.round}`);
    rh.scope = 'row';
    tr.append(rh);
    for (const c of row.cells) {
      if (!c) { tr.append(el('td', 'cell empty')); continue; }
      const td = el('td', `cell ${c.diff != null ? 'heat' : 'plain'}`);
      td.tabIndex = 0;
      td.dataset.pick = c.pickNo;
      td.setAttribute('aria-label', cellSummary(c, weeks));
      if (c.diff != null) td.setAttribute('style', colorVars(c.diff));
      td.append(
        el('span', 'pick', c.label),
        el('span', 'name', c.name),
        el('span', 'meta', [c.position, c.team].filter(Boolean).join(' · ')),
        el('span', 'pts', `${fmt1(c.points)} pts`),
        el('span', 'diff', c.diff != null ? formatSigned(c.diff) : ' '),
      );
      td.cellData = c;
      tr.append(td);
    }
    tbody.append(tr);
  }

  const tfoot = el('tfoot');
  const fr = el('tr');
  const fh = el('th', 'round', 'Total');
  fh.scope = 'row';
  fr.append(fh);
  for (const t of board.totals) fr.append(el('td', null, t == null ? '' : formatSigned(t)));
  tfoot.append(fr);

  boardEl.append(thead, tbody, tfoot);
}

function renderLegend() {
  const box = $('legend-swatches');
  box.replaceChildren();
  for (const d of [-60, -40, -20, 0, 20, 40, 60]) {
    const s = el('span', 'swatch', d === 0 ? '0' : formatSigned(d).replace('.0', ''));
    s.setAttribute('style', colorVars(d, HEAT_CLAMP));
    box.append(s);
  }
}

function renderComparison(data) {
  const fieldset = $('compare');
  fieldset.hidden = !data.hasPositionCurves;
  for (const r of fieldset.querySelectorAll('input')) r.checked = r.value === data.comparison;
  $('legend-key').textContent = (data.comparison === 'position'
    ? 'Gray: on par with the usual points for that position at that pick. '
    : 'Gray: on par with the usual points for any QB, RB, WR or TE at that pick. ')
    + 'Kickers and defenses have no color.';
}

function render(data) {
  current = data;
  currentWeeks = data.weeks;
  $('league-title').textContent = data.leagueName;
  $('league-sub').textContent = data.weeks >= 18
    ? `${data.season} season, final. Half-PPR points.`
    : data.weeks === 0
      ? `${data.season} season. No weeks scored yet.`
      : `${data.season} season, through week ${data.weeks}. Half-PPR points.`;
  const note = $('rec-note');
  note.hidden = !data.recNote;
  note.textContent = data.recNote ?? '';
  const sf = $('sf-note');
  sf.hidden = !data.superflexNote;
  sf.textContent = data.superflexNote ?? '';
  renderComparison(data);
  renderLegend();
  renderBoard(data.board, data.weeks);
  document.title = `${data.leagueName} draft heat map`;
  resultEl.hidden = false;
  hideTip();
}

async function show(leagueId) {
  const id = ++runId;
  resultEl.hidden = true;
  hideTip();
  setStatus('Loading league…');
  try {
    const { curve, positionCurves } = await getCurves();
    const data = await loadBoard(leagueId, { curve, positionCurves, comparison: positionCurves ? comparison : 'all' });
    data.hasPositionCurves = Boolean(positionCurves);
    if (id !== runId) return;
    setStatus('');
    render(data);
  } catch (err) {
    if (id !== runId) return;
    if (err instanceof BoardError) setStatus(err.message, true);
    else setStatus('Something went wrong loading the page data. Reload and try again.', true);
    document.title = 'Draft Heat Map for Sleeper';
  }
}

// ---- tooltip ----
let tipCell = null;

function tipContent(c, weeks) {
  const frag = document.createDocumentFragment();
  frag.append(el('strong', null, c.name));
  frag.append(el('div', null, `${[c.position, c.team].filter(Boolean).join(' · ')}  ·  pick ${c.label} (#${c.pickNo} overall)`));
  const dl = el('dl');
  const add = (k, v) => dl.append(el('dt', null, k), el('dd', null, v));
  add('Actual', `${fmt1(c.points)} pts`);
  if (c.heat && c.expected != null) {
    add(`Expected thru wk ${weeks}`, `${fmt1(c.expected)} pts`);
    if (c.diff != null) add('Difference', formatSigned(c.diff));
    frag.append(dl);
    frag.append(el('div', 'tip-basis', `Based on the average for ${baselineText(c)}.`));
    return frag;
  } else if (!c.heat) {
    frag.append(el('div', null, 'No expectation curve for this position.'));
  }
  frag.append(dl);
  return frag;
}

function showTip(td) {
  const c = td.cellData;
  if (!c) return;
  if (tipCell && tipCell !== td) tipCell.removeAttribute('data-open');
  tipCell = td;
  td.dataset.open = 'true';
  tip.replaceChildren(tipContent(c, currentWeeks));
  tip.hidden = false;
  const r = td.getBoundingClientRect();
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
  const below = r.bottom + 8;
  const top = below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 8) : below;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function hideTip() {
  tip.hidden = true;
  if (tipCell) tipCell.removeAttribute('data-open');
  tipCell = null;
}

const cellOf = (e) => e.target.closest?.('td.cell');

boardEl.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse') return;
  const td = cellOf(e);
  if (td) showTip(td);
});
boardEl.addEventListener('pointerout', (e) => {
  if (e.pointerType === 'mouse' && cellOf(e)) hideTip();
});
boardEl.addEventListener('click', (e) => {
  const td = cellOf(e);
  if (!td || e.pointerType === 'mouse') return;
  if (tipCell === td) hideTip(); else showTip(td);
});
boardEl.addEventListener('focusin', (e) => {
  const td = cellOf(e);
  if (td && td.matches(':focus-visible')) showTip(td);
});
boardEl.addEventListener('focusout', hideTip);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
document.addEventListener('click', (e) => { if (!e.target.closest?.('#board')) hideTip(); });
$('board-wrap').addEventListener('scroll', hideTip, { passive: true });

// ---- wiring ----
function writeUrl(leagueId) {
  const url = new URL(location.href);
  url.searchParams.set('league', leagueId);
  if (comparison === 'all') url.searchParams.set('compare', 'all');
  else url.searchParams.delete('compare');
  history.replaceState(null, '', url);
}

$('compare').addEventListener('change', (e) => {
  if (!current || e.target.name !== 'compare') return;
  comparison = e.target.value;
  current.comparison = comparison;
  current.board = current.rebuild(comparison);
  renderComparison(current);
  renderBoard(current.board, current.weeks);
  hideTip();
  writeUrl(current.leagueId);
});

function submit(raw) {
  const id = parseLeagueId(raw);
  if (!id) {
    setStatus('Enter a Sleeper league ID: a long number such as 1392950946014715904.', true);
    resultEl.hidden = true;
    return;
  }
  input.value = id;
  writeUrl(id);
  show(id);
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  submit(input.value);
});

const initial = new URLSearchParams(location.search).get('league');
if (initial) {
  input.value = initial;
  submit(initial);
}
