import type { AreaRecord } from '../../lib/site-config';
import type { BinFinder } from '../council-bins';

/** Greater Manchester's ten councils as areas (M2, 20 Dec 2026). Names, GSS codes and authority ids from the recon
 *  (.claude/specs/multi-authority-a8-recon.md sections 1-2: ids gm_<slug>, the councils' own short names). meetingsUrl = each
 *  council's ModernGov meetings calendar, LINK-ONLY (403s/timeouts to our fetcher 13 Dec, never fetched; owner checks them by hand
 *  in the M8 preview). GMCA (E47000001) is not an area: its meetings belong on /city-hall/. */
const GM_COUNCILS: ReadonlyArray<Omit<AreaRecord, 'binFinder'>> = [
  { slug: 'bolton', name: 'Bolton', council: 'Bolton Council', authorityId: 'gm_bolton', gss: 'E08000001', meetingsUrl: 'https://bolton.moderngov.co.uk/mgCalendarMonthView.aspx' },
  { slug: 'bury', name: 'Bury', council: 'Bury Council', authorityId: 'gm_bury', gss: 'E08000002', meetingsUrl: 'https://councildecisions.bury.gov.uk/mgCalendarMonthView.aspx' },
  { slug: 'manchester', name: 'Manchester', council: 'Manchester City Council', authorityId: 'gm_manchester', gss: 'E08000003', meetingsUrl: 'https://democracy.manchester.gov.uk/mgCalendarMonthView.aspx' },
  { slug: 'oldham', name: 'Oldham', council: 'Oldham Council', authorityId: 'gm_oldham', gss: 'E08000004', meetingsUrl: 'https://committees.oldham.gov.uk/mgCalendarMonthView.aspx' },
  { slug: 'rochdale', name: 'Rochdale', council: 'Rochdale Borough Council', authorityId: 'gm_rochdale', gss: 'E08000005', meetingsUrl: 'https://democracy.rochdale.gov.uk/mgCalendarMonthView.aspx' },
  { slug: 'salford', name: 'Salford', council: 'Salford City Council', authorityId: 'gm_salford', gss: 'E08000006', meetingsUrl: 'https://sccdemocracy.salford.gov.uk/mgCalendarMonthView.aspx' },
  { slug: 'stockport', name: 'Stockport', council: 'Stockport Council', authorityId: 'gm_stockport', gss: 'E08000007', meetingsUrl: 'https://democracy.stockport.gov.uk/mgCalendarMonthView.aspx' },
  { slug: 'tameside', name: 'Tameside', council: 'Tameside Council', authorityId: 'gm_tameside', gss: 'E08000008', meetingsUrl: 'https://tameside.moderngov.co.uk/mgCalendarMonthView.aspx' },
  { slug: 'trafford', name: 'Trafford', council: 'Trafford Council', authorityId: 'gm_trafford', gss: 'E08000009', meetingsUrl: 'https://democratic.trafford.gov.uk/mgCalendarMonthView.aspx' },
  { slug: 'wigan', name: 'Wigan', council: 'Wigan Council', authorityId: 'gm_wigan', gss: 'E08000010', meetingsUrl: 'https://democracy.wigan.gov.uk/mgCalendarMonthView.aspx' },
];

export function gmAreaRecords(bins: Record<string, BinFinder>): AreaRecord[] {
  return GM_COUNCILS.map((c) => ({ ...c, binFinder: bins[c.slug] }));
}
