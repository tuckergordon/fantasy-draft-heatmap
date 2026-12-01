// Table page: reads ?league=, loads the draft, and lists every pick in a sortable, filterable table.
import { flattenPicks, parseLeagueId, sortPicks, HEAT_CLAMP } from './logic.js';
import {
  colorVars, comparisonFromUrl, el, errorText, fmt1, formatSigned, leagueQuery, leagueSubtitle,
  loadLeague, renderComparison, setNote, setStatus as setStatusOn, writeUrl as writeUrlOn,
} from './shared.js';

const $ = (id) => document.getElementById(id);
const form = $('league-form');
const input = $('league-id');
const statusEl = $('status');
const resultEl = $('result');
const tableEl = $('picks');
const filterEl = $('position-filter');

const COLUMNS = [
  { key: 'pickNo', label: 'Pick', numeric: true },
  { key: 'name', label: 'Player' },
  { key: 'position', label: 'Pos' },
  { key: 'team', label: 'NFL team' },
  { key: 'teamName', label: 'Drafted by' },
  { key: 'points', label: 'Points', numeric: true },
  { key: 'expected', label: 'Expected', numeric: true },
  { key: 'diff', label: 'Difference', numeric: true },
];
// Numbers read best largest first; text reads best A to Z.
const firstDirection = (col) => (col.numeric && col.key !== 'pickNo' ? 'desc' : 'asc');

let runId = 0;
let comparison = comparisonFromUrl();
let current = null;
let picks = [];
let sort = { key: 'pickNo', dir: 'asc' };
let position = '';

const setStatus = (text, isError) => setStatusOn(statusEl, text, isError);

function renderTable() {
  const shown = sortPicks(position ? picks.filter((p) => p.position === position) : picks, sort.key, sort.dir);

  const hr = el('tr');
  for (const col of COLUMNS) {
    const th = el('th');
    th.scope = 'col';
    if (col.numeric) th.className = 'num';
    const active = sort.key === col.key;
    th.setAttribute('aria-sort', active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    const btn = el('button', 'sort', col.label);
    btn.type = 'button';
    btn.dataset.key = col.key;
    if (active) btn.append(el('span', 'arrow', sort.dir === 'asc' ? ' ▲' : ' ▼'));
    th.append(btn);
    hr.append(th);
  }
  const thead = el('thead');
  thead.append(hr);

  const tbody = el('tbody');
  for (const p of shown) {
    const tr = el('tr');
    const cells = [
      [`${p.label} (#${p.pickNo})`, 'num'],
      [p.name, 'player'],
      [p.position ?? '', ''],
      [p.team ?? '', ''],
      [p.teamName, ''],
      [fmt1(p.points), 'num'],
      [p.expected == null ? '' : fmt1(p.expected), 'num'],
    ];
    for (const [text, cls] of cells) tr.append(el('td', cls || null, text));
    const diff = el('td', p.diff == null ? 'num' : 'num heat', p.diff == null ? '' : formatSigned(p.diff));
    if (p.diff != null) diff.setAttribute('style', colorVars(p.diff, HEAT_CLAMP));
    tr.append(diff);
    tbody.append(tr);
  }

  tableEl.replaceChildren(thead, tbody);
  $('count').textContent = position
    ? `${shown.length} of ${picks.length} picks (${position} only).`
    : `${picks.length} picks.`;
}

function renderFilter() {
  const positions = [...new Set(picks.map((p) => p.position).filter(Boolean))].sort();
  filterEl.replaceChildren(el('option', null, 'All'), ...positions.map((pos) => el('option', null, pos)));
  filterEl.firstChild.value = '';
  if (!positions.includes(position)) position = '';
  filterEl.value = position;
}

function updateBoardLink() {
  $('board-link').href = `index.html${leagueQuery(current.leagueId, comparison)}`;
}

function render(data) {
  current = data;
  picks = flattenPicks(data.board);
  $('league-title').textContent = data.leagueName;
  $('league-sub').textContent = leagueSubtitle(data);
  setNote($('rec-note'), data.recNote);
  setNote($('sf-note'), data.superflexNote);
  renderComparison(data, $('compare'));
  renderFilter();
  renderTable();
  updateBoardLink();
  document.title = `${data.leagueName} picks`;
  resultEl.hidden = false;
}

async function show(leagueId) {
  const id = ++runId;
  resultEl.hidden = true;
  setStatus('Loading league…');
  try {
    const data = await loadLeague(leagueId, comparison);
    if (id !== runId) return;
    setStatus('');
    render(data);
  } catch (err) {
    if (id !== runId) return;
    setStatus(errorText(err), true);
    document.title = 'All picks | Draft Heat Map for Sleeper';
  }
}

tableEl.addEventListener('click', (e) => {
  const btn = e.target.closest?.('button.sort');
  if (!btn) return;
  const col = COLUMNS.find((c) => c.key === btn.dataset.key);
  sort = sort.key === col.key
    ? { key: col.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
    : { key: col.key, dir: firstDirection(col) };
  renderTable();
  // The header was rebuilt, so put focus back on the same button for keyboard users.
  tableEl.querySelector(`button.sort[data-key="${col.key}"]`)?.focus();
});

filterEl.addEventListener('change', () => {
  position = filterEl.value;
  renderTable();
});

$('compare').addEventListener('change', (e) => {
  if (!current || e.target.name !== 'compare') return;
  comparison = e.target.value;
  current.comparison = comparison;
  current.board = current.rebuild(comparison);
  picks = flattenPicks(current.board);
  renderComparison(current, $('compare'));
  renderTable();
  updateBoardLink();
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
