// Pure logic for the draft heat map. No DOM and no network, so it runs in Node tests.

export const SEASON_WEEKS = 18;
export const HEAT_CLAMP = 60; // points of difference at which the colour scale saturates
const HEAT_POSITIONS = new Set(['QB', 'RB', 'WR', 'TE']);

/** Pull a Sleeper league id (a long run of digits) out of what the user typed or pasted. */
export function parseLeagueId(input) {
  if (typeof input !== 'string') return null;
  const m = input.match(/\d{6,}/);
  return m ? m[0] : null;
}

/** Weeks of scoring to prorate by: last_scored_leg during the current season, 18 once it is over. */
export function weeksScored({ leagueSeason, currentSeason, lastScoredLeg }) {
  const league = Number(leagueSeason);
  const current = Number(currentSeason);
  if (league > current) return 0;
  if (league < current) return SEASON_WEEKS;
  const n = Number(lastScoredLeg);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, SEASON_WEEKS);
}

/** Full-season expected points at an overall pick. The curve is indexed by pick number. */
export function expectedFullSeason(curve, pickNo) {
  if (!Array.isArray(curve) || !Number.isFinite(pickNo) || pickNo < 1) return null;
  const i = Math.min(Math.floor(pickNo), curve.length - 1);
  return curve[i];
}

/** Expected points through `weeks` scored weeks. */
export function expectedThroughWeek(curve, pickNo, weeks) {
  const full = expectedFullSeason(curve, pickNo);
  return full == null ? null : (full * weeks) / SEASON_WEEKS;
}

export function pointsDifference(actual, expected) {
  return actual - expected;
}

/** The curve covers QB, RB, WR and TE only. */
export function hasHeat(position) {
  return HEAT_POSITIONS.has(position);
}

/** Column (1-based draft slot) of an overall pick. Even snake rounds run right to left. */
export function slotForPick(pickNo, numTeams, type) {
  const round = Math.ceil(pickNo / numTeams);
  const idx = (pickNo - 1) % numTeams;
  return type === 'snake' && round % 2 === 0 ? numTeams - idx : idx + 1;
}

/** Position within the round, 1-based. */
export function pickInRound(pickNo, numTeams) {
  return ((pickNo - 1) % numTeams) + 1;
}

export function pickLabel(round, inRound) {
  return `${round}.${String(inRound).padStart(2, '0')}`;
}

export function formatSigned(n) {
  const v = Math.round(n * 10) / 10;
  return `${v < 0 ? '-' : '+'}${Math.abs(v).toFixed(1)}`;
}

// ---- colour ----
// Diverging scale: blue = outscored the slot's expectation, orange = fell short, gray = on par.
// Light mode runs from light gray to a mid blue/orange with dark text; dark mode runs from dark
// gray to a deep blue/orange with white text. Text is picked for contrast at every step.
const PALETTE = {
  light: { neutral: '#ebebeb', over: '#3f8ad8', under: '#f28e2b' },
  dark: { neutral: '#3a3d42', over: '#1d6fc4', under: '#b4530a' },
};
const TEXT = { dark: '#000000', light: '#ffffff' };

const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbToHex = (rgb) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two #rrggbb colours. */
export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function mix(from, to, t) {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  return rgbToHex(a.map((v, i) => v + (b[i] - v) * t));
}

/** Background and text colours for a difference, in both colour schemes. */
export function heatColors(diff, clamp = HEAT_CLAMP) {
  const t = Math.min(Math.abs(diff) / clamp, 1);
  const out = {};
  for (const mode of ['light', 'dark']) {
    const p = PALETTE[mode];
    const bg = mix(p.neutral, diff >= 0 ? p.over : p.under, t);
    const fg = contrastRatio(bg, TEXT.dark) >= contrastRatio(bg, TEXT.light) ? TEXT.dark : TEXT.light;
    out[mode] = { bg, fg };
  }
  return out;
}

// ---- league and draft ----

export function teamName(user, rosterId) {
  const custom = user?.metadata?.team_name?.trim();
  return custom || user?.display_name || `Team ${rosterId}`;
}

/** The draft for this season, preferring a complete one. Falls back to the first listed draft. */
export function chooseDraft(drafts, season) {
  if (!Array.isArray(drafts) || drafts.length === 0) return null;
  const same = drafts.filter((d) => String(d.season) === String(season));
  return same.find((d) => d.status === 'complete') ?? same[0] ?? drafts[0];
}

/** null when the draft can be drawn, otherwise { code, message }. */
export function checkDraft(draft) {
  if (draft.type === 'auction') {
    return { code: 'auction', message: 'This league used an auction draft. Only snake and linear drafts are supported.' };
  }
  if (draft.type !== 'snake' && draft.type !== 'linear') {
    return { code: 'unsupported', message: `Draft type "${draft.type}" is not supported. Only snake and linear drafts are.` };
  }
  if (draft.status !== 'complete') {
    return { code: 'incomplete', message: 'This draft is not complete yet. Come back once all picks are made.' };
  }
  return null;
}

/** True when the league starts a second QB-capable player. The ADP data behind the curves is 1-QB. */
export function isSuperflex(league) {
  const slots = league?.roster_positions;
  if (!Array.isArray(slots)) return false;
  return slots.includes('SUPER_FLEX') || slots.filter((s) => s === 'QB').length >= 2;
}

/**
 * Build the board grid.
 * rows[r].cells[c] is the pick in round r+1 for the team in draft slot c+1, or null if missing.
 *
 * `comparison` picks the expectation: 'position' compares a pick with the curve for its own
 * position (QB, RB, WR or TE), 'all' with the pooled curve. 'position' is the default when
 * `positionCurves` is given, and a position with no curve of its own falls back to the pooled one.
 * Each cell's `baseline` says which curve was used.
 */
export function buildBoard({ draft, picks, users, rosters, stats, curve, positionCurves, comparison, weeks, numTeams }) {
  const useAll = (comparison ?? (positionCurves ? 'position' : 'all')) === 'all';
  const teams = Number(draft.settings?.teams) || numTeams || Math.max(0, ...picks.map((p) => p.draft_slot || 0));
  const rounds = Math.max(Number(draft.settings?.rounds) || 0, ...picks.map((p) => p.round || 0));
  const userById = new Map(users.map((u) => [u.user_id, u]));
  const ownerByRoster = new Map(rosters.map((r) => [r.roster_id, r.owner_id]));

  const rows = Array.from({ length: rounds }, (_, i) => ({ round: i + 1, cells: Array(teams).fill(null) }));
  const rosterBySlot = new Array(teams).fill(null);
  const totals = new Array(teams).fill(null);

  for (const p of picks) {
    const slot = p.draft_slot || slotForPick(p.pick_no, teams, draft.type);
    const round = p.round || Math.ceil(p.pick_no / teams);
    const md = p.metadata || {};
    const heat = hasHeat(md.position);
    const points = stats?.[p.player_id]?.pts_half_ppr ?? 0;
    const own = !useAll && heat ? positionCurves?.[md.position] : null;
    const expected = heat ? expectedThroughWeek(own ?? curve, p.pick_no, weeks) : null;
    const diff = heat && weeks > 0 && expected != null ? pointsDifference(points, expected) : null;
    rosterBySlot[slot - 1] ??= p.roster_id;
    rows[round - 1].cells[slot - 1] = {
      pickNo: p.pick_no, round, slot,
      label: pickLabel(round, pickInRound(p.pick_no, teams)),
      rosterId: p.roster_id, playerId: p.player_id,
      name: `${md.first_name ?? ''} ${md.last_name ?? ''}`.trim() || String(p.player_id),
      position: md.position, team: md.team,
      points, expected, diff, heat, baseline: own ? md.position : 'all',
    };
    if (diff != null) totals[slot - 1] = (totals[slot - 1] ?? 0) + diff;
  }

  const slotToRoster = draft.slot_to_roster_id || {};
  const columns = rosterBySlot.map((fromPicks, i) => {
    const rosterId = slotToRoster[i + 1] ?? fromPicks;
    const user = userById.get(ownerByRoster.get(rosterId));
    return { slot: i + 1, rosterId, name: teamName(user, rosterId ?? i + 1) };
  });

  return { numTeams: teams, rounds, columns, rows, totals };
}

// ---- pick lists ----

/** Every drawn pick in draft order, each with the name of the team that made it. */
export function flattenPicks(board) {
  const out = [];
  for (const row of board.rows) {
    for (const c of row.cells) {
      if (c) out.push({ ...c, teamName: board.columns[c.slot - 1]?.name ?? `Slot ${c.slot}` });
    }
  }
  return out.sort((a, b) => a.pickNo - b.pickNo);
}

/**
 * The `n` picks furthest above expectation and the `n` furthest below it.
 * Picks with no expectation (kickers, defenses, unscored weeks) are left out, and a pick
 * is "best" only if it beat expectation and "worst" only if it fell short.
 */
export function bestAndWorst(picks, n = 5) {
  const rated = picks.filter((p) => p.diff != null);
  const byDiff = [...rated].sort((a, b) => b.diff - a.diff || a.pickNo - b.pickNo);
  return {
    best: byDiff.filter((p) => p.diff > 0).slice(0, n),
    worst: byDiff.filter((p) => p.diff < 0).reverse().slice(0, n),
  };
}

const SORT_KEYS = new Set(['pickNo', 'name', 'position', 'team', 'teamName', 'points', 'expected', 'diff']);

/** A sorted copy. Blank values go last in either direction; ties keep draft order. */
export function sortPicks(picks, key = 'pickNo', dir = 'asc') {
  if (!SORT_KEYS.has(key)) key = 'pickNo';
  const sign = dir === 'desc' ? -1 : 1;
  const blank = (v) => v == null || v === '';
  return [...picks].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    if (blank(x) || blank(y)) return blank(x) === blank(y) ? a.pickNo - b.pickNo : blank(x) ? 1 : -1;
    const c = typeof x === 'string' ? x.localeCompare(y, undefined, { sensitivity: 'base' }) : x - y;
    return c * sign || a.pickNo - b.pickNo;
  });
}
