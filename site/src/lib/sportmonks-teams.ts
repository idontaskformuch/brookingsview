/** Second guard on Sportmonks rows (owner 2026-12-04, S6 del A p3). The adapter keeps only fixtures where a team in its params.team_ids
 *  plays (sports/adapters/sportmonks.py); a page or export filters on the same ids again, so a row stored before that filter, or by a
 *  wrong config, is never shown. sport_events stores team names, not Sportmonks ids: each id in team_ids belongs to one program
 *  (`sportmonks_team_id`, sports/config.py checks the two lists are the same set), and that program's `name` is what the row carries.
 *  Fail closed: no sportmonks source, or no team_ids, = no Sportmonks row passes. Rows from other sources pass untouched. */

export interface SportmonksSportsBlock {
  programs?: { name?: string; sportmonks_team_id?: number }[];
  sources?: { adapter?: string; params?: { team_ids?: number[] } }[];
}

/** Names of the programs whose Sportmonks team id is listed in a sportmonks source's team_ids. */
export function sportmonksTeamNames(sports: SportmonksSportsBlock | null | undefined): Set<string> {
  const ids = new Set<number>();
  for (const s of sports?.sources ?? []) {
    if (s?.adapter === 'sportmonks') for (const id of s.params?.team_ids ?? []) ids.add(id);
  }
  const names = new Set<string>();
  for (const p of sports?.programs ?? []) {
    if (typeof p?.sportmonks_team_id === 'number' && ids.has(p.sportmonks_team_id) && p.name) names.add(p.name);
  }
  return names;
}

export function keepSportmonksTeams<T extends { source?: string | null; homeName?: string | null; awayName?: string | null }>(
  rows: T[], sports: SportmonksSportsBlock | null | undefined,
): T[] {
  const names = sportmonksTeamNames(sports);
  return rows.filter((r) => r.source !== 'sportmonks'
    || (r.homeName != null && names.has(r.homeName)) || (r.awayName != null && names.has(r.awayName)));
}
