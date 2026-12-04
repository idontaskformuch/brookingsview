// Real rows (CLAUDE.md #15), live sport_events read 2026-12-04: 255 (Rangers v Dundee United, Ibrox, 2 Dec), 259 (Dundee v Celtic,
// Dens Park, 2 Dec), 211 (Aberdeen v St. Johnstone, Pittodrie, 11 Oct; deleted 2026-12-04, backup .claude/backups/2026-12-04_delete_
// sportmonks_other_teams.json), 1377 (queens-park v Arbroath FC, sportspress_calendar, 5 Dec).
import { describe, expect, it } from 'vitest';
import { keepSportmonksTeams, sportmonksTeamNames } from './sportmonks-teams';
import { townSportsBlock } from './town-sports-config';

const rows = [
  { id: 255, source: 'sportmonks', homeName: 'Rangers', awayName: 'Dundee United' },
  { id: 259, source: 'sportmonks', homeName: 'Dundee', awayName: 'Celtic' },
  { id: 211, source: 'sportmonks', homeName: 'Aberdeen', awayName: 'St. Johnstone' },
  { id: 1377, source: 'sportspress_calendar', homeName: null, awayName: 'Arbroath FC' },
];
const glasgow = townSportsBlock('glasgow');

describe('Sportmonks team guard (owner 2026-12-04, S6 del A p3)', () => {
  it('Glasgow config: team_ids [53, 62] are Celtic and Rangers', () => {
    expect([...sportmonksTeamNames(glasgow)].sort()).toEqual(['Celtic', 'Rangers']);
  });
  it('keeps Celtic/Rangers games and other sources, drops another club\'s Sportmonks game', () => {
    expect(keepSportmonksTeams(rows, glasgow).map((r) => r.id)).toEqual([255, 259, 1377]);
  });
  it('fails closed: no team_ids, or an id no program carries, = no Sportmonks row', () => {
    const noIds = { ...glasgow, sources: glasgow.sources.map((s: any) => (s.adapter === 'sportmonks' ? { ...s, params: { ...s.params, team_ids: [] } } : s)) };
    expect(keepSportmonksTeams(rows, noIds).map((r) => r.id)).toEqual([1377]);
    const otherId = { ...glasgow, sources: glasgow.sources.map((s: any) => (s.adapter === 'sportmonks' ? { ...s, params: { ...s.params, team_ids: [999] } } : s)) };
    expect(keepSportmonksTeams(rows, otherId).map((r) => r.id)).toEqual([1377]);
    expect(keepSportmonksTeams(rows, null).map((r) => r.id)).toEqual([1377]);
  });
});
