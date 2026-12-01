import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBoard, BoardError } from '../src/api.js';

const curve = [null, 200, 190, 180, 170, 160, 150];
const BASE = 'https://api.sleeper.app/v1';

const league = (over = {}) => ({
  league_id: '1', name: 'Test League', season: '2026',
  scoring_settings: { rec: 0.5 }, settings: { last_scored_leg: 9, num_teams: 2, draft_rounds: 99 }, ...over,
});
const draftObj = (over = {}) => ({
  draft_id: 'd1', season: '2026', type: 'snake', status: 'complete', settings: { teams: 2, rounds: 2 }, ...over,
});
const picks = [
  { pick_no: 1, round: 1, draft_slot: 1, roster_id: 1, player_id: 'p1', metadata: { first_name: 'A', last_name: 'One', position: 'RB', team: 'DET' } },
  { pick_no: 2, round: 1, draft_slot: 2, roster_id: 2, player_id: 'p2', metadata: { first_name: 'B', last_name: 'Two', position: 'WR', team: 'CIN' } },
];

// Build a fake fetch from a map of path -> body (or Error / {status}).
function fakeFetch(routes) {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    const path = url.replace(BASE, '');
    if (!(path in routes)) throw new Error(`unexpected request ${path}`);
    const r = routes[path];
    if (r instanceof Error) throw r;
    if (r && r.__status) return { ok: false, status: r.__status, json: async () => null };
    return { ok: true, status: 200, json: async () => r };
  };
  f.calls = calls;
  return f;
}

const happy = (over = {}) => ({
  '/league/1': league(),
  '/league/1/drafts': [draftObj()],
  '/draft/d1': draftObj(),
  '/draft/d1/picks': picks,
  '/league/1/users': [{ user_id: 'u1', display_name: 'alice', metadata: { team_name: 'Alice FC' } }, { user_id: 'u2', display_name: 'bob' }],
  '/league/1/rosters': [{ roster_id: 1, owner_id: 'u1' }, { roster_id: 2, owner_id: 'u2' }],
  '/stats/nfl/regular/2026': { p1: { pts_half_ppr: 150, gp: 9 }, p2: { pts_half_ppr: 50, gp: 9 } },
  '/state/nfl': { season: '2026', week: 10 },
  ...over,
});

const rejectsWith = (promise, code) =>
  assert.rejects(promise, (e) => e instanceof BoardError && e.code === code, `expected BoardError ${code}`);

test('loadBoard returns a board, weeks scored and league details for a complete snake draft', async () => {
  const r = await loadBoard('1', { fetchFn: fakeFetch(happy()), curve });
  assert.equal(r.leagueName, 'Test League');
  assert.equal(r.season, '2026');
  assert.equal(r.weeks, 9);
  assert.equal(r.recNote, null);
  assert.equal(r.board.columns[0].name, 'Alice FC');
  assert.equal(r.board.rows[0].cells[0].diff, 150 - 200 * 9 / 18);
});

test('loadBoard uses the draft\'s own rounds, not the league\'s draft_rounds', async () => {
  const r = await loadBoard('1', { fetchFn: fakeFetch(happy()), curve });
  assert.equal(r.board.rounds, 2);
});

test('loadBoard uses 18 weeks for a finished season', async () => {
  const r = await loadBoard('1', { fetchFn: fakeFetch(happy({ '/state/nfl': { season: '2027', week: 3 } })), curve });
  assert.equal(r.weeks, 18);
});

test('loadBoard adds a note when the league does not score 0.5 per reception', async () => {
  const r = await loadBoard('1', { fetchFn: fakeFetch(happy({ '/league/1': league({ scoring_settings: { rec: 1 } }) })), curve });
  assert.match(r.recNote, /half-PPR/);
  assert.match(r.recNote, /1/);
});

test('unknown league: Sleeper answers null (or 404) -> league_not_found', async () => {
  await rejectsWith(loadBoard('1', { fetchFn: fakeFetch({ '/league/1': null }), curve }), 'league_not_found');
  await rejectsWith(loadBoard('1', { fetchFn: fakeFetch({ '/league/1': { __status: 404 } }), curve }), 'league_not_found');
});

test('league without drafts -> no_draft', async () => {
  await rejectsWith(loadBoard('1', { fetchFn: fakeFetch(happy({ '/league/1/drafts': [] })), curve }), 'no_draft');
  await rejectsWith(loadBoard('1', { fetchFn: fakeFetch(happy({ '/league/1/drafts': null })), curve }), 'no_draft');
});

test('auction draft -> auction, and stats are never downloaded', async () => {
  const f = fakeFetch(happy({ '/draft/d1': draftObj({ type: 'auction' }) }));
  await rejectsWith(loadBoard('1', { fetchFn: f, curve }), 'auction');
  assert.ok(!f.calls.some((u) => u.includes('/stats/')));
});

test('draft still running -> incomplete', async () => {
  await rejectsWith(loadBoard('1', { fetchFn: fakeFetch(happy({ '/draft/d1': draftObj({ status: 'drafting' }) })), curve }), 'incomplete');
});

test('network failure and server errors -> network', async () => {
  await rejectsWith(loadBoard('1', { fetchFn: fakeFetch({ '/league/1': new TypeError('Failed to fetch') }), curve }), 'network');
  await rejectsWith(loadBoard('1', { fetchFn: fakeFetch(happy({ '/draft/d1/picks': { __status: 500 } })), curve }), 'network');
});

test('every BoardError carries a readable message', async () => {
  await assert.rejects(loadBoard('1', { fetchFn: fakeFetch({ '/league/1': null }), curve }), (e) => /not found/i.test(e.message));
});

const positionCurves = {
  RB: [null, 180, 170, 160], WR: [null, 190, 180, 170], TE: [null, 150, 140, 130], QB: [null, 300, 290, 280],
};

test('loadBoard compares by position by default and can rebuild against the pooled curve', async () => {
  const r = await loadBoard('1', { fetchFn: fakeFetch(happy()), curve, positionCurves });
  assert.equal(r.comparison, 'position');
  assert.equal(r.board.rows[0].cells[0].expected, 180 * 9 / 18); // RB curve
  const all = r.rebuild('all');
  assert.equal(all.rows[0].cells[0].expected, 200 * 9 / 18);
});

test('loadBoard honours a requested comparison', async () => {
  const r = await loadBoard('1', { fetchFn: fakeFetch(happy()), curve, positionCurves, comparison: 'all' });
  assert.equal(r.comparison, 'all');
  assert.equal(r.board.rows[0].cells[0].expected, 200 * 9 / 18);
});

test('loadBoard warns about superflex leagues, whose ADP data does not match the curves', async () => {
  const sf = league({ roster_positions: ['QB', 'RB', 'WR', 'SUPER_FLEX', 'BN'] });
  const r = await loadBoard('1', { fetchFn: fakeFetch(happy({ '/league/1': sf })), curve, positionCurves });
  assert.match(r.superflexNote, /superflex/i);
  assert.match(r.superflexNote, /QB/);
  const plain = await loadBoard('1', { fetchFn: fakeFetch(happy()), curve, positionCurves });
  assert.equal(plain.superflexNote, null);
});
