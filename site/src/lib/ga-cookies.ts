/** The two cookies GA4 sets: _ga and _ga_<id>, where <id> is the measurement id without its "G-" prefix (the same naming
 *  Glasgow's cookies page uses). For the US privacy and cookies pages (owner 3 dec (10), C). */
export function gaCookieNames(measurementId: string): string {
  return `_ga and _ga_${measurementId.replace(/^G-/, '')}`;
}
