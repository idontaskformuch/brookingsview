import { describe, expect, it } from 'vitest';
import { venueMatchingVerdict } from './build-checks';

// Counts read live 19 Dec 2026: stories with a non-empty venue_raw -- chicago_il 0 (no stories at all),
// broomfield_co 21 of 126, glasgow 137 of 189. Chicago's 82 CPL branch pages are facilities without name_aliases.
describe('venue-image matching check (owner 19 Dec: skip for towns with zero stories that have a venue)', () => {
  it('skips a town where no story has a venue (chicago_il)', () => {
    expect(venueMatchingVerdict({ facilities: 82, anyAliased: false, hasVenueRaw: false })).toBe('skip-no-venues');
  });
  it('still fails when stories carry a venue but no facility has an alias', () => {
    expect(venueMatchingVerdict({ facilities: 82, anyAliased: false, hasVenueRaw: true })).toBe('problems');
  });
  it('passes when stories carry a venue and facilities have aliases', () => {
    expect(venueMatchingVerdict({ facilities: 82, anyAliased: true, hasVenueRaw: true })).toBe('ok');
  });
  it('a town with no facilities is not this check\'s job', () => {
    expect(venueMatchingVerdict({ facilities: 0, anyAliased: false, hasVenueRaw: false })).toBe('ok');
  });
});
