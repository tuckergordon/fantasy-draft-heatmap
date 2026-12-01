// Loads a league from the Sleeper API and turns it into a board. `fetchFn` is injectable for tests.
import { buildBoard, checkDraft, chooseDraft, isSuperflex, weeksScored } from './logic.js';

const BASE = 'https://api.sleeper.app/v1';

export class BoardError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BoardError';
    this.code = code;
  }
}

const NETWORK_MESSAGE = 'Could not reach Sleeper. Check your connection and try again.';

async function getJson(fetchFn, path, { notFound } = {}) {
  let res;
  try {
    res = await fetchFn(BASE + path);
  } catch {
    throw new BoardError('network', NETWORK_MESSAGE);
  }
  if (!res.ok) {
    if (res.status === 404 && notFound) throw notFound();
    throw new BoardError('network', `Sleeper answered with an error (HTTP ${res.status}). Try again in a moment.`);
  }
  try {
    return await res.json();
  } catch {
    throw new BoardError('network', NETWORK_MESSAGE);
  }
}

/**
 * `curve` is the pooled expected-points curve and `positionCurves` the per-position ones.
 * The result's `rebuild(comparison)` redraws the board for 'position' or 'all' without refetching.
 */
export async function loadBoard(leagueId, { fetchFn = (u) => fetch(u), curve, positionCurves, comparison }) {
  const leagueNotFound = () => new BoardError('league_not_found', `League ${leagueId} was not found on Sleeper. Check the ID and try again.`);
  const league = await getJson(fetchFn, `/league/${leagueId}`, { notFound: leagueNotFound });
  if (!league || typeof league !== 'object') throw leagueNotFound();

  const [drafts, users, rosters, state] = await Promise.all([
    getJson(fetchFn, `/league/${leagueId}/drafts`),
    getJson(fetchFn, `/league/${leagueId}/users`),
    getJson(fetchFn, `/league/${leagueId}/rosters`),
    getJson(fetchFn, '/state/nfl'),
  ]);

  const listed = chooseDraft(drafts, league.season);
  if (!listed) throw new BoardError('no_draft', 'This league has no draft yet.');

  // The draft endpoint is the source of truth for type, status, teams and rounds.
  const draft = await getJson(fetchFn, `/draft/${listed.draft_id}`);
  const problem = checkDraft(draft);
  if (problem) throw new BoardError(problem.code, problem.message);

  const [picks, stats] = await Promise.all([
    getJson(fetchFn, `/draft/${draft.draft_id}/picks`),
    getJson(fetchFn, `/stats/nfl/regular/${league.season}`),
  ]);

  const weeks = weeksScored({
    leagueSeason: league.season,
    currentSeason: state?.season,
    lastScoredLeg: league.settings?.last_scored_leg,
  });
  const rebuild = (mode) => buildBoard({
    draft, picks, users, rosters, stats, curve, positionCurves, comparison: mode, weeks,
    numTeams: league.settings?.num_teams,
  });
  const chosen = comparison ?? (positionCurves ? 'position' : 'all');

  const rec = league.scoring_settings?.rec;
  const recNote = rec === 0.5
    ? null
    : `This league scores ${rec ?? 0} per reception. Values here use standard half-PPR scoring (0.5 per reception).`;

  const superflexNote = isSuperflex(league)
    ? 'This league starts a second QB (superflex). The curves come from 1-QB drafts, where QBs go later, '
      + 'so QB picks here face a higher bar and will look worse than they are.'
    : null;

  return {
    leagueId, leagueName: league.name, season: String(league.season), weeks,
    comparison: chosen, board: rebuild(chosen), rebuild, recNote, superflexNote,
  };
}
