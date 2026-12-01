import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseLeagueId, weeksScored, expectedFullSeason, expectedThroughWeek, pointsDifference,
  hasHeat, slotForPick, pickInRound, pickLabel, heatColors, contrastRatio, formatSigned,
  teamName, chooseDraft, checkDraft, buildBoard, isSuperflex, flattenPicks, bestAndWorst, sortPicks,
} from '../src/logic.js';

// A tiny curve: index = overall pick, index 0 unused. Pick 1 = 200 ... pick 6 = 150, then flat.
const curve = [null, 200, 190, 180, 170, 160, 150];

test('parseLeagueId accepts digits, trims, and pulls the id out of a pasted URL', () => {
  assert.equal(parseLeagueId(' 1392950946014715904 '), '1392950946014715904');
  assert.equal(parseLeagueId('https://sleeper.com/leagues/1392950946014715904/team'), '1392950946014715904');
  assert.equal(parseLeagueId('abc'), null);
  assert.equal(parseLeagueId(''), null);
  assert.equal(parseLeagueId(null), null);
});

test('weeksScored uses last_scored_leg in the current season and 18 for a finished season', () => {
  assert.equal(weeksScored({ leagueSeason: '2026', currentSeason: '2026', lastScoredLeg: 12 }), 12);
  assert.equal(weeksScored({ leagueSeason: '2025', currentSeason: '2026', lastScoredLeg: 3 }), 18);
  assert.equal(weeksScored({ leagueSeason: '2027', currentSeason: '2026', lastScoredLeg: 0 }), 0);
  assert.equal(weeksScored({ leagueSeason: '2026', currentSeason: '2026', lastScoredLeg: 25 }), 18);
  assert.equal(weeksScored({ leagueSeason: '2026', currentSeason: '2026', lastScoredLeg: undefined }), 0);
});

test('expectedFullSeason indexes by overall pick and holds the last value past the end', () => {
  assert.equal(expectedFullSeason(curve, 1), 200);
  assert.equal(expectedFullSeason(curve, 15), 160 - 10); // pick 15 reads index 15 -> clamped to last (150)
  assert.equal(expectedFullSeason(curve, 500), 150);
  assert.equal(expectedFullSeason(curve, 0), null);
  assert.equal(expectedFullSeason(curve, NaN), null);
});

test('expectedThroughWeek prorates the full-season value by weeks / 18', () => {
  assert.equal(expectedThroughWeek(curve, 1, 12), 200 * 12 / 18);
  assert.equal(expectedThroughWeek(curve, 1, 18), 200);
  assert.equal(expectedThroughWeek(curve, 1, 0), 0);
});

test('expected points use the overall pick, not the round', () => {
  // In a 14-team league pick 15 is 2.01 but is still the 15th value on the curve.
  const long = [null, ...Array.from({ length: 30 }, (_, i) => 300 - i * 2)];
  assert.equal(expectedFullSeason(long, 15), long[15]);
});

test('pointsDifference is actual minus expected', () => {
  assert.equal(pointsDifference(304.4, 200 * 12 / 18), 304.4 - 200 * 12 / 18);
});

test('hasHeat is true only for QB, RB, WR, TE', () => {
  for (const p of ['QB', 'RB', 'WR', 'TE']) assert.equal(hasHeat(p), true);
  for (const p of ['K', 'DEF', 'FB', undefined]) assert.equal(hasHeat(p), false);
});

test('slotForPick runs left to right in odd rounds and right to left in even rounds of a snake', () => {
  assert.equal(slotForPick(1, 12, 'snake'), 1);
  assert.equal(slotForPick(12, 12, 'snake'), 12);
  assert.equal(slotForPick(13, 12, 'snake'), 12);
  assert.equal(slotForPick(24, 12, 'snake'), 1);
  assert.equal(slotForPick(25, 12, 'snake'), 1);
  assert.equal(slotForPick(13, 12, 'linear'), 1);
});

test('pickInRound and pickLabel give 1.01 style labels', () => {
  assert.equal(pickInRound(15, 14), 1);
  assert.equal(pickLabel(2, pickInRound(15, 14)), '2.01');
  assert.equal(pickLabel(1, 1), '1.01');
  assert.equal(pickLabel(10, 14), '10.14');
});

test('formatSigned prints one decimal and an explicit sign', () => {
  assert.equal(formatSigned(34.24), '+34.2');
  assert.equal(formatSigned(-12.36), '-12.4');
  assert.equal(formatSigned(0), '+0.0');
  assert.equal(formatSigned(-0.04), '+0.0');
});

test('heatColors is neutral at zero, blue for positive, orange for negative, symmetric, and clamped', () => {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  for (const mode of ['light', 'dark']) {
    const zero = heatColors(0)[mode].bg;
    const [zr, zg, zb] = rgb(zero);
    assert.ok(Math.abs(zr - zg) < 8 && Math.abs(zg - zb) < 8, `${mode} zero is gray: ${zero}`);
    const [pr, , pb] = rgb(heatColors(60)[mode].bg);
    assert.ok(pb > pr, `${mode} positive is blue`);
    const [nr, , nb] = rgb(heatColors(-60)[mode].bg);
    assert.ok(nr > nb, `${mode} negative is orange`);
    assert.deepEqual(heatColors(200)[mode], heatColors(60)[mode]);
    assert.deepEqual(heatColors(-200)[mode], heatColors(-60)[mode]);
    assert.notDeepEqual(heatColors(30)[mode].bg, heatColors(60)[mode].bg);
  }
});

test('heatColors keeps text readable (WCAG AA 4.5:1) across the whole scale in light and dark mode', () => {
  for (let d = -70; d <= 70; d += 1) {
    const c = heatColors(d);
    for (const mode of ['light', 'dark']) {
      const ratio = contrastRatio(c[mode].bg, c[mode].fg);
      assert.ok(ratio >= 4.5, `${mode} diff ${d}: ${c[mode].bg} on ${c[mode].fg} = ${ratio.toFixed(2)}`);
    }
  }
});

test('teamName prefers metadata.team_name, then display_name, then a roster label', () => {
  assert.equal(teamName({ display_name: 'tucker', metadata: { team_name: 'Gordon Gekkos' } }, 3), 'Gordon Gekkos');
  assert.equal(teamName({ display_name: 'tucker', metadata: {} }, 3), 'tucker');
  assert.equal(teamName({ display_name: 'tucker' }, 3), 'tucker');
  assert.equal(teamName({ display_name: 'tucker', metadata: { team_name: '  ' } }, 3), 'tucker');
  assert.equal(teamName(undefined, 3), 'Team 3');
});

test('chooseDraft prefers a complete draft for the league season', () => {
  const drafts = [
    { draft_id: 'a', season: '2025', status: 'complete' },
    { draft_id: 'b', season: '2026', status: 'pre_draft' },
    { draft_id: 'c', season: '2026', status: 'complete' },
  ];
  assert.equal(chooseDraft(drafts, '2026').draft_id, 'c');
  assert.equal(chooseDraft(drafts.slice(0, 2), '2026').draft_id, 'b');
  assert.equal(chooseDraft([drafts[0]], '2026').draft_id, 'a'); // no match for the season: fall back to the first
  assert.equal(chooseDraft([], '2026'), null);
  assert.equal(chooseDraft(null, '2026'), null);
});

test('checkDraft rejects incomplete, auction and unknown draft types', () => {
  assert.equal(checkDraft({ type: 'snake', status: 'complete' }), null);
  assert.equal(checkDraft({ type: 'linear', status: 'complete' }), null);
  assert.equal(checkDraft({ type: 'auction', status: 'complete' }).code, 'auction');
  assert.equal(checkDraft({ type: 'snake', status: 'drafting' }).code, 'incomplete');
  assert.equal(checkDraft({ type: 'snake', status: 'pre_draft' }).code, 'incomplete');
  assert.equal(checkDraft({ type: 'mock', status: 'complete' }).code, 'unsupported');
});

// --- buildBoard ---
const draft = { type: 'snake', status: 'complete', settings: { teams: 2, rounds: 3 } };
const mkPick = (pick_no, round, draft_slot, roster_id, player_id, first, last, position, team) => ({
  pick_no, round, draft_slot, roster_id, player_id, metadata: { first_name: first, last_name: last, position, team },
});
const picks = [
  mkPick(1, 1, 1, 10, 'p1', 'Jahmyr', 'Gibbs', 'RB', 'DET'),
  mkPick(2, 1, 2, 20, 'p2', 'Ja\'Marr', 'Chase', 'WR', 'CIN'),
  mkPick(3, 2, 2, 20, 'p3', 'Brock', 'Bowers', 'TE', 'LV'),
  mkPick(4, 2, 1, 10, 'PIT', 'Pittsburgh', '', 'DEF', 'PIT'),
  mkPick(5, 3, 1, 10, 'k1', 'Some', 'Kicker', 'K', 'BAL'),
  mkPick(6, 3, 2, 20, 'p4', 'Rookie', 'Nobody', 'WR', 'NYJ'),
];
const users = [
  { user_id: 'u1', display_name: 'alice', metadata: { team_name: 'Alice FC' } },
  { user_id: 'u2', display_name: 'bob', metadata: {} },
];
const rosters = [{ roster_id: 10, owner_id: 'u1' }, { roster_id: 20, owner_id: 'u2' }];
const stats = {
  p1: { pts_half_ppr: 200, gp: 12 }, p2: { pts_half_ppr: 100, gp: 12 }, p3: { pts_half_ppr: 90, gp: 12 },
  PIT: { pts_half_ppr: 80, gp: 12 }, k1: { pts_half_ppr: 70, gp: 12 },
};

test('buildBoard lays out rounds as rows and draft slots as columns with names and 1.01 labels', () => {
  const b = buildBoard({ draft, picks, users, rosters, stats, curve, weeks: 18 });
  assert.equal(b.rows.length, 3);
  assert.deepEqual(b.columns.map((c) => c.name), ['Alice FC', 'bob']);
  assert.equal(b.rows[0].cells[0].label, '1.01');
  assert.equal(b.rows[0].cells[1].label, '1.02');
  // Round 2 runs right to left: slot 2 picks first (2.01), slot 1 second (2.02).
  assert.equal(b.rows[1].cells[1].label, '2.01');
  assert.equal(b.rows[1].cells[0].label, '2.02');
  assert.equal(b.rows[0].cells[0].name, 'Jahmyr Gibbs');
  assert.equal(b.rows[0].cells[0].position, 'RB');
  assert.equal(b.rows[0].cells[0].team, 'DET');
});

test('buildBoard computes points, prorated expectation and difference, and none for K/DEF', () => {
  const b = buildBoard({ draft, picks, users, rosters, stats, curve, weeks: 9 });
  const gibbs = b.rows[0].cells[0];
  assert.equal(gibbs.points, 200);
  assert.equal(gibbs.expected, 200 * 9 / 18);
  assert.equal(gibbs.diff, 200 - 100);
  assert.equal(gibbs.heat, true);
  const def = b.rows[1].cells[0];
  assert.equal(def.points, 80);
  assert.equal(def.heat, false);
  assert.equal(def.expected, null);
  assert.equal(def.diff, null);
  assert.equal(b.rows[2].cells[0].diff, null); // kicker
});

test('buildBoard treats a player with no stats as zero points', () => {
  const b = buildBoard({ draft, picks, users, rosters, stats, curve, weeks: 18 });
  const nobody = b.rows[2].cells[1];
  assert.equal(nobody.points, 0);
  assert.equal(nobody.diff, 0 - expectedFullSeason(curve, 6));
});

test('buildBoard totals each team\'s difference over heat-eligible picks', () => {
  const b = buildBoard({ draft, picks, users, rosters, stats, curve, weeks: 18 });
  // slot 1: Gibbs (200-200) only; DEF and K excluded.
  assert.equal(b.totals[0], 0);
  // slot 2: Chase (100-190) + Bowers (90-180) + Nobody (0-150)
  assert.equal(b.totals[1], (100 - 190) + (90 - 180) + (0 - 150));
});

test('buildBoard gives no difference when no weeks have been scored', () => {
  const b = buildBoard({ draft, picks, users, rosters, stats, curve, weeks: 0 });
  assert.equal(b.rows[0].cells[0].diff, null);
  assert.equal(b.totals[0], null);
});

test('buildBoard leaves a missing pick as an empty cell and falls back to snake math without draft_slot', () => {
  const partial = picks.slice(0, 3).map((p) => ({ ...p, draft_slot: undefined }));
  const b = buildBoard({ draft, picks: partial, users, rosters, stats, curve, weeks: 18 });
  assert.equal(b.rows[0].cells[0].pickNo, 1);
  assert.equal(b.rows[1].cells[1].pickNo, 3);
  assert.equal(b.rows[1].cells[0], null);
});

// --- position-specific curves ---
// Picks 1-6 from the board above: RB, WR, TE, DEF, K, WR. QBs score more at every slot, RBs less.
const positionCurves = {
  RB: [null, 180, 170, 160, 150, 140, 130],
  WR: [null, 190, 180, 170, 160, 150, 140],
  TE: [null, 150, 140, 130, 120, 110, 100],
  QB: [null, 300, 290, 280, 270, 260, 250],
};

test('buildBoard compares each pick with the curve for its own position by default', () => {
  const b = buildBoard({ draft, picks, users, rosters, stats, curve, positionCurves, weeks: 18 });
  const gibbs = b.rows[0].cells[0]; // pick 1, RB
  assert.equal(gibbs.expected, 180);
  assert.equal(gibbs.diff, 200 - 180);
  assert.equal(gibbs.baseline, 'RB');
  const chase = b.rows[0].cells[1]; // pick 2, WR
  assert.equal(chase.expected, 180);
  assert.equal(chase.baseline, 'WR');
  const bowers = b.rows[1].cells[1]; // pick 3, TE
  assert.equal(bowers.expected, 130);
});

test('buildBoard prorates position curves by weeks scored too', () => {
  const b = buildBoard({ draft, picks, users, rosters, stats, curve, positionCurves, weeks: 9 });
  assert.equal(b.rows[0].cells[0].expected, 180 * 9 / 18);
});

test('buildBoard with comparison "all" uses the pooled curve for every position', () => {
  const b = buildBoard({ draft, picks, users, rosters, stats, curve, positionCurves, comparison: 'all', weeks: 18 });
  assert.equal(b.rows[0].cells[0].expected, 200);
  assert.equal(b.rows[0].cells[0].baseline, 'all');
});

test('buildBoard falls back to the pooled curve when a position has no curve of its own', () => {
  const b = buildBoard({ draft, picks, users, rosters, stats, curve, positionCurves: { WR: positionCurves.WR }, weeks: 18 });
  assert.equal(b.rows[0].cells[0].expected, 200); // RB has no curve
  assert.equal(b.rows[0].cells[0].baseline, 'all');
  assert.equal(b.rows[0].cells[1].expected, 180); // WR does
});

test('team totals follow the chosen comparison', () => {
  const b = buildBoard({ draft, picks, users, rosters, stats, curve, positionCurves, weeks: 18 });
  assert.equal(b.totals[0], 200 - 180); // Gibbs only
  assert.equal(b.totals[1], (100 - 180) + (90 - 130) + (0 - 140)); // Chase, Bowers, Nobody (WR, pick 6)
});

test('isSuperflex spots a second QB-capable starter slot', () => {
  assert.equal(isSuperflex({ roster_positions: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'SUPER_FLEX', 'BN'] }), true);
  assert.equal(isSuperflex({ roster_positions: ['QB', 'QB', 'RB', 'WR', 'BN'] }), true);
  assert.equal(isSuperflex({ roster_positions: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF', 'BN'] }), false);
  assert.equal(isSuperflex({}), false);
  assert.equal(isSuperflex(undefined), false);
});

// --- pick lists ---

test('flattenPicks lists every pick in draft order with its team name', () => {
  const b = buildBoard({ draft, picks, users, rosters, stats, curve, positionCurves, weeks: 18 });
  const all = flattenPicks(b);
  assert.deepEqual(all.map((p) => p.pickNo), [1, 2, 3, 4, 5, 6]);
  assert.equal(all[0].teamName, 'Alice FC');
  assert.equal(all[1].teamName, 'bob');
});

test('bestAndWorst ranks by difference and drops picks with no expectation', () => {
  const mk = (pickNo, diff) => ({ pickNo, diff });
  const list = [mk(1, 10), mk(2, -30), mk(3, null), mk(4, 25), mk(5, -5), mk(6, 0), mk(7, 3)];
  const { best, worst } = bestAndWorst(list, 2);
  assert.deepEqual(best.map((p) => p.pickNo), [4, 1]);
  assert.deepEqual(worst.map((p) => p.pickNo), [2, 5]);
});

test('bestAndWorst never puts a pick in the wrong list or in both', () => {
  const only = [{ pickNo: 1, diff: 5 }, { pickNo: 2, diff: 8 }];
  const r = bestAndWorst(only, 5);
  assert.deepEqual(r.best.map((p) => p.pickNo), [2, 1]);
  assert.deepEqual(r.worst, []);
  assert.deepEqual(bestAndWorst([], 5), { best: [], worst: [] });
});

test('bestAndWorst breaks ties by earlier pick', () => {
  const r = bestAndWorst([{ pickNo: 9, diff: 4 }, { pickNo: 3, diff: 4 }], 5);
  assert.deepEqual(r.best.map((p) => p.pickNo), [3, 9]);
});

test('sortPicks sorts numbers and text both ways and keeps blanks last', () => {
  const list = [
    { pickNo: 1, name: 'b', diff: 5 },
    { pickNo: 2, name: 'A', diff: null },
    { pickNo: 3, name: 'c', diff: -2 },
  ];
  assert.deepEqual(sortPicks(list, 'diff', 'desc').map((p) => p.pickNo), [1, 3, 2]);
  assert.deepEqual(sortPicks(list, 'diff', 'asc').map((p) => p.pickNo), [3, 1, 2]);
  assert.deepEqual(sortPicks(list, 'name', 'asc').map((p) => p.name), ['A', 'b', 'c']);
  assert.deepEqual(sortPicks(list, 'bogus', 'asc').map((p) => p.pickNo), [1, 2, 3]);
  assert.deepEqual(list.map((p) => p.pickNo), [1, 2, 3]); // input not changed
});
