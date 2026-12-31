/** Who gets live warnings, and from where. Mirrors configs/<town>.json (data_sources.weather_alerts.area + .counties for NWS, `coordinates` for the
 *  Met Office point test); test/alerts.test.ts fails when they drift apart. */
export type AlertTown =
  | { townId: string; kind: 'nws'; zones: string[]; counties: string[] }
  | { townId: string; kind: 'metoffice'; lat: number; lon: number };

export const ALERT_TOWNS: AlertTown[] = [
  { townId: 'brookings_sd', kind: 'nws', zones: ['SDZ040'], counties: ['SDC011'] },
  { townId: 'moreno_valley_ca', kind: 'nws', zones: ['CAZ048', 'CAZ248'], counties: ['CAC065'] },
  { townId: 'broomfield_co', kind: 'nws', zones: ['COZ039', 'COZ040', 'COZ239', 'COZ240'], counties: ['COC014'] },
  { townId: 'chicago_il', kind: 'nws', zones: ['ILZ104', 'ILZ014'], counties: ['ILC031'] },
  { townId: 'glasgow', kind: 'metoffice', lat: 55.8642, lon: -4.2518 },
  { townId: 'greater_manchester', kind: 'metoffice', lat: 53.478, lon: -2.2445 },
];

/** Cron expression registered in wrangler.jsonc for this job. */
export const ALERTS_CRON = '*/15 * * * *';
