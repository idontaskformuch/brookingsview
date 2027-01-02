/** NBA House, from the organiser's own page (owner 2 Jan 2027), and the game Ticketmaster calls "NBA Manchester Game 2027". */
import { describe, expect, it } from 'vitest';
import { withVenueShows } from './venue-shows';
import { cleanTicketmasterTitle } from './ticketmaster-titles';

const town = { townId: 'greater_manchester', timezone: 'Europe/London', center: { latitude: 53.478, longitude: -2.2445 } };
const at = (iso: string, t = town) => withVenueShows([], t, new Date(iso)).map((i) => [i.occurs_at, i.ticketmasterEvent.sets!.endsAt, i.ticketmasterEvent.venueName]);

describe('events from the organiser', () => {
  it('a listing for each day, gone when it has closed', () => {
    expect(at('2027-01-02T08:00:00Z')).toEqual([
      ['2027-01-15T10:00:00Z', '2027-01-15T20:00:00.000Z', 'Aviva Studios'],
      ['2027-01-16T12:00:00Z', '2027-01-16T20:00:00.000Z', 'Aviva Studios'],
      ['2027-01-17T10:00:00Z', '2027-01-17T18:00:00.000Z', 'Aviva Studios'],
    ]);
    expect(at('2027-01-16T20:30:00Z')).toHaveLength(1);
    expect(at('2027-01-17T18:00:00Z')).toEqual([]);
  });
  it('only in its own town', () => expect(at('2027-01-02T08:00:00Z', { ...town, townId: 'glasgow' })).toEqual([]));
  it('the game names its teams', () => expect(cleanTicketmasterTitle('NBA Manchester Game 2027')).toBe('NBA: New Orleans Pelicans v San Antonio Spurs'));
});
