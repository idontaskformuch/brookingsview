/** British words in the site's own standing copy (page headings, menus, descriptions): "Council", not "City hall"; "theatre"; no "ordinance" and no
 *  "commission" (owner 31 Dec 2026, Manchester). Only the site's own sentences go through here, never a title or a venue name from a source.
 *  A town is in the list once the owner has seen its pages; Glasgow has the same words in the same places and is not in it yet. */
export const BRITISH_COPY_TOWNS: readonly string[] = ['greater_manchester'];
export const hasBritishCopy = (townId: string): boolean => BRITISH_COPY_TOWNS.includes(townId);

const WORDS: [RegExp, string][] = [
  [/\bCity council, county commission and committee meetings\b/g, 'Council and committee meetings'],
  [/\bevery city hall meeting\b/gi, 'Every council meeting'],
  [/\bactive city hall projects\b/g, 'active projects'],
  [/\bcouncil and commission\b/g, 'council and committee'], [/\bCouncil and Commission\b/g, 'Council and Committee'],
  [/\b(development|project) or ordinance\b/g, '$1'],
  [/\bdevelopments, ordinances and civic projects\b/g, 'developments and civic projects'],
  [/\blibrary programs, city events and community happenings\b/g, 'shows, library events and community events'],
  [/\blibrary, park and community-cent(?:er|re) programs\b/g, 'library, park and community centre events'], // gb-spelling
  [/\bcity hall and other public facilities\b/g, 'council offices and other public facilities'],
  [/\bCity [Hh]all\b/g, 'Council'], [/\bcity hall\b/g, 'council'],
  [/\bTheater/g, 'Theatre'], [/\btheater/g, 'theatre'],
];
export function localCopy(text: string, townId: string): string {
  return hasBritishCopy(townId) ? WORDS.reduce((t, [from, to]) => t.replace(from, to), text) : text;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
type Day = { y: number; m: number; d: number };
/** The label of a week page, day first: "24–30 August 2026", "28 December 2026 – 3 January 2027". */
export function localWeekLabel(week: { label: string; monday: Day; sunday: Day }, townId: string): string {
  if (!hasBritishCopy(townId)) return week.label;
  const { monday: a, sunday: b } = week;
  const end = `${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
  if (a.y !== b.y) return `${a.d} ${MONTHS[a.m - 1]} ${a.y} – ${end}`;
  return a.m === b.m ? `${a.d}–${end}` : `${a.d} ${MONTHS[a.m - 1]} – ${end}`;
}
