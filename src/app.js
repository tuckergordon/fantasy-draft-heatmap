// Board page: reads ?league=, loads the board, draws it with the best and worst picks, and shows tooltips.
import { bestAndWorst, flattenPicks, parseLeagueId, HEAT_CLAMP } from './logic.js';
import {
  baselineText, colorVars, comparisonFromUrl, el, errorText, fmt1, formatSigned, leagueQuery, leagueSubtitle,
  loadLeague, renderComparison, setNote, setStatus as setStatusOn, writeUrl as writeUrlOn,
} from './shared.js';

const $ = (id) => document.getElementById(id);
const form = $('league-form');
const input = $('league-id');
const statusEl = $('status');
const resultEl = $('result');
const boardEl = $('board');
const tip = $('tip');

let runId = 0;
let comparison = comparisonFromUrl();
let current = null; // the loaded league, kept so the comparison can change without refetching
let currentWeeks = 0; // weeks scored for the board on screen, used by the tooltip

const setStatus = (text, isError) => setStatusOn(statusEl, text, isError);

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

const PICK_LIST_SIZE = 5;

function pickItem(p) {
  const li = el('li', 'extreme');
  li.setAttribute('style', colorVars(p.diff, HEAT_CLAMP));
  const who = el('span', 'extreme-who');
  who.append(
    el('span', 'extreme-name', p.name),
    el('span', 'extreme-meta', [p.position, p.team].filter(Boolean).join(' · ')),
    el('span', 'extreme-meta', `${p.label} · ${p.teamName}`),
  );
  const nums = el('span', 'extreme-nums');
  nums.append(
    el('span', 'extreme-diff', formatSigned(p.diff)),
    el('span', 'extreme-meta', `${fmt1(p.points)} vs ${fmt1(p.expected)}`),
  );
  li.append(who, nums);
  return li;
}

function renderExtremes(board) {
  const { best, worst } = bestAndWorst(flattenPicks(board), PICK_LIST_SIZE);
  const box = $('extremes');
  box.hidden = best.length === 0 && worst.length === 0;
  for (const [id, list] of [['best-list', best], ['worst-list', worst]]) {
    const ol = $(id);
    ol.replaceChildren(...list.map(pickItem));
    if (list.length === 0) ol.append(el('li', 'extreme-none', 'None'));
  }
}

function render(data) {
  current = data;
  currentWeeks = data.weeks;
  $('league-title').textContent = data.leagueName;
  $('league-sub').textContent = leagueSubtitle(data);
  setNote($('rec-note'), data.recNote);
  setNote($('sf-note'), data.superflexNote);
  renderComparison(data, $('compare'), $('legend-key'));
  renderLegend();
  renderExtremes(data.board);
  renderBoard(data.board, data.weeks);
  updateTableLink();
  document.title = `${data.leagueName} draft heat map`;
  resultEl.hidden = false;
  hideTip();
}

function updateTableLink() {
  $('table-link').href = `table.html${leagueQuery(current.leagueId, comparison)}`;
}

async function show(leagueId) {
  const id = ++runId;
  resultEl.hidden = true;
  hideTip();
  setStatus('Loading league…');
  try {
    const data = await loadLeague(leagueId, comparison);
    if (id !== runId) return;
    setStatus('');
    render(data);
  } catch (err) {
    if (id !== runId) return;
    setStatus(errorText(err), true);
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
$('compare').addEventListener('change', (e) => {
  if (!current || e.target.name !== 'compare') return;
  comparison = e.target.value;
  current.comparison = comparison;
  current.board = current.rebuild(comparison);
  renderComparison(current, $('compare'), $('legend-key'));
  renderExtremes(current.board);
  renderBoard(current.board, current.weeks);
  updateTableLink();
  hideTip();
  writeUrlOn(current.leagueId, comparison);
});

function submit(raw) {
  const id = parseLeagueId(raw);
  if (!id) {
    setStatus('Enter a Sleeper league ID: a long number such as 1392950946014715904.', true);
    resultEl.hidden = true;
    return;
  }
  input.value = id;
  writeUrlOn(id, comparison);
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
