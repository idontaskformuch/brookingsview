/** Broomfield answer pages (Fas 3). broomfield.org read where ViewMediaBot's group / `*` allows the path (owner decision 5, 2026-11-19);
 *  every page below read once through PoliteFetcher on 2026-11-19, evidence in .claude/evidence/city-answers-2026-11/. The content paths are
 *  not disallowed for any AI crawler either; nothing here goes through a model. */
import type { AnswerFacility, AnswerPage } from './types';
import { facilityFaq, hoursLong } from '../../lib/answer-facility';

const B = 'https://www.broomfield.org';
const HAULERS = { name: 'City and County of Broomfield: Licensed Trash Haulers', url: 'https://broomfield.org/1091' };
const BRANCH = { name: 'City and County of Broomfield: Tree Branch Recycling Facility', url: 'https://broomfield.org/2995/Tree-Branch-Recycling' };
const SNOW_ROUTES = { name: 'City and County of Broomfield: Snow and Ice Priority Routes', url: 'https://broomfield.org/1350/Snow-and-Ice-Priority-Routes' };
const SNOW_CONTROL = { name: 'City and County of Broomfield: Snow and Ice Control', url: `${B}/4069/Snow-and-Ice-Control` };
const PAY = { name: 'City and County of Broomfield: Pay a Bill Online', url: `${B}/2348/Pay-Online` };
const TREES = { name: 'City and County of Broomfield: Holiday Tree Recycling', url: 'https://broomfield.org/4401/Holiday-Tree-Recycling' };
const HOW_TO_PAY = { name: 'City and County of Broomfield: How to pay my Utility bill?', url: 'https://broomfield.org/1873/How-to-pay-my-Utility-bill' };
const checked = '2026-11-19';
/** Re-read 2026-12-04 through PoliteFetcher (robots.txt first; /4401/ and /1873/ are not disallowed), evidence in
 *  .claude/evidence/ctr-2026-12-04/ (owner 4 dec 2026, ctr point 6). */
const CHECKED_DEC4 = '2026-12-04';
/** /4401 and /2995 read again 2026-12-23 through PoliteFetcher, evidence in .claude/evidence/gsc-pass-2026-12-23/. */
const CHECKED_DEC23 = '2026-12-23';
/** /2995 read again 2026-12-31 through PoliteFetcher (owner 31 Dec 2026, the year in the titles): word for word the page of Dec 23; its only
 *  closed day in 2027 is Jan 2. Evidence in .claude/evidence/year-change-2026-12-31/. */
const CHECKED_DEC31 = '2026-12-31';

/** The leaf and branch drop-off as data (owner order 2026-11-26 (11)): the page's fact rows, closed days, FAQ sentence, <title> and meta
 *  description are all made from this (lib/answer-facility.ts). Facts as read from the Tree Branch Recycling page on 2026-11-19. */
const LEAF: AnswerFacility = {
  name: 'Leaf & Branch Drop-Off',
  place: 'Tree Branch Recycling Facility',
  street: '2990 W 124th Avenue',
  within: 'the Tree Branch Recycle & RV Wastewater Disposal Facility',
  who: { label: 'Broomfield residents', only: true, detail: 'no contractors or non-residents. Proof of residency is required at the gate.' },
  cost: { label: 'Free', detail: 'Free mulch is available year-round for residents: bring a shovel.' },
  hours: [{ days: [3], from: '13:00', to: '17:00' }, { days: [6], from: '08:00', to: '17:00' }],
  hoursNote: 'year-round, with some exceptions for holidays',
  closed: [
    { date: '2026-11-28', text: 'Saturday, November 28, 2026' },
    { date: '2026-12-23', text: 'Wednesday, December 23, 2026' },
    { date: '2026-12-26', text: 'Saturday, December 26, 2026' },
    { date: '2027-01-02', text: 'Saturday, January 2, 2027' },
  ],
  rules: true,
  // What it takes, in the meta (owner 4 dec 2026, ctr point 6: "vad som tas emot"); the page's own "Yes" list, shortened to fit.
  rulesLine: 'Takes branches, leaves, grass and pumpkins.',
  faqLead: 'Broomfield residents can drop off leaves, branches and yard waste for free',
};

/** The tree page's own dates, and the days the Tree Branch facility is closed inside them: from LEAF, so the two pages cannot differ. */
const TREE_SEASON = { start: '2026-12-18', end: '2027-01-14' };
const LEAF_CLOSED_IN_TREE_SEASON = LEAF.closed!.filter((c) => c.date >= TREE_SEASON.start && c.date <= TREE_SEASON.end)
  .map((c) => new Date(`${c.date}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }));

export const BROOMFIELD_ANSWERS: AnswerPage[] = [
  // B2 (owner: yes; no pickup day or holiday shift, the source has neither).
  {
    slug: 'trash-recycling',
    title: 'Broomfield Trash & Recycling Guide',
    h1: 'Broomfield trash and recycling: who picks it up and where hazardous waste goes',
    description: 'Who collects trash and recycling in Broomfield, who is enrolled in the city program, and where to take paint and other household hazardous waste.',
    about: "Who collects Broomfield's trash and recycling and where household hazardous waste goes, from the City and County of Broomfield's Licensed Trash Haulers page. Your pickup day is not on that page; your hauler or HOA has it.",
    answers: [
      {
        id: 'who', question: 'Who picks up my trash and recycling?', sources: [HAULERS], checked, checkAt: '2027-03-01',
        blocks: [
          { kind: 'p', text: 'The City and County of Broomfield has contracted with **Waste Connections of Colorado** for curbside collection of trash and recycling.' },
          { kind: 'facts', rows: [
            { label: 'Enrolled automatically', value: "Residents who don't live in an HOA, and residents in HOAs without a contracted waste and recycling hauler." },
            { label: 'Opting out', value: 'Residents can opt out of the program for a fee.' },
            { label: 'Recycling', value: 'Included at no additional cost.' },
            { label: 'In an HOA with its own hauler', value: 'Contact your homeowners association about your service.' },
            { label: 'A complaint about a hauler', value: 'Contact that provider directly. If it breaks the Broomfield Municipal Code, contact Code Compliance or the police non-emergency line at 303-438-6400.' },
          ] },
        ],
        actions: [{ label: 'List of licensed trash haulers', href: 'https://docs.google.com/spreadsheets/d/15oRU-IMxtvCadL0scz1YYqyx55zLF6A1oiwcn0RKuxc/edit?usp=sharing' }],
        faq: 'Waste Connections of Colorado collects trash and recycling for residents enrolled in Broomfield\'s program: residents outside an HOA and in HOAs without their own hauler. Recycling is included at no extra cost.',
      },
      {
        id: 'hazardous', question: 'Where do I take paint and other household hazardous waste?', sources: [HAULERS], checked, checkAt: '2027-03-01',
        blocks: [
          { kind: 'p', text: "Broomfield residents can take household hazardous waste to Boulder County's **Hazardous Materials Management Facility, 1901 63rd Street, Boulder**, at no charge. It is open on a regular basis year round." },
          { kind: 'facts', rows: [
            { label: 'Boulder/Broomfield Household Hazardous Waste', value: '303-441-4800' },
            { label: 'Broomfield Recycling Center', value: '303-438-6334' },
          ] },
        ],
        actions: [{ label: 'Household hazardous waste disposal', href: `${B}/1032/Household-Hazardous-Waste-Disposal` }],
        faq: "Broomfield residents can take household hazardous waste to Boulder County's Hazardous Materials Management Facility at 1901 63rd Street, Boulder, at no charge.",
      },
    ],
  },
  // B3 (owner: yes; past closure dates drop off by themselves).
  {
    slug: 'leaf-branch-drop-off',
    // <title> and meta description come from `facility` (lib/answer-facility.ts), like the fact rows, the closed days and the FAQ sentence.
    facility: LEAF,
    h1: 'Broomfield leaf, branch and yard waste drop-off: hours, rules and closed days',
    about: "Broomfield's free drop-off for leaves, branches and yard waste, from the City and County of Broomfield's Tree Branch Recycling Facility page. Closed days drop off this page once they have passed.",
    answers: [
      {
        id: 'where', question: 'Where do I take leaves and branches?', sources: [BRANCH], checked: CHECKED_DEC31, checkAt: '2027-01-15',
        blocks: [
          { kind: 'facility-facts' },
          { kind: 'p', text: 'The site may close if it is extremely muddy or wet. If in doubt, call 303-464-5651.' },
        ],
        faq: facilityFaq(LEAF),
      },
      {
        id: 'what', question: 'What can I bring?', sources: [BRANCH], checked: CHECKED_DEC31, checkAt: '2027-01-15',
        blocks: [
          { kind: 'p', text: '**Yes:** tree and shrub branches (branches more than 18 inches in diameter must be cut into 4-foot lengths), grass clippings, weeds, leaves, pumpkins (separate dumpster) and perennial flower clippings.' },
          { kind: 'p', text: '**No:** paper or plastic bags (empty them into the bin), wire, nails or metal of any kind, and household hazardous waste.' },
        ],
      },
      {
        id: 'closed', question: 'When is it closed?', sources: [BRANCH], checked: CHECKED_DEC31, checkAt: '2027-01-15',
        blocks: [
          { kind: 'facility-closed', intro: 'Closed on these days:', none: 'No closed days are listed for the coming weeks. Call 303-464-5651 if in doubt.' },
        ],
        actions: [{ label: 'Questions about tree branches: 303-464-5651', href: 'tel:+13034645651' }, { label: 'Yard waste questions: 303-438-6329', href: 'tel:+13034386329' }],
      },
    ],
  },
  // B4 (owner: yes).
  {
    slug: 'snow-plowing',
    title: 'Broomfield Snow Plowing: Street Priority & Timing',
    h1: 'Broomfield snow plowing: which streets first, and when yours is plowed',
    description: "When Broomfield plows your street: the priority order, how much snow before residential streets are plowed, and who clears state highways.",
    about: "How Broomfield plows its streets, trails and sidewalks, from the City and County of Broomfield's Snow and Ice Priority Routes and Snow and Ice Control pages.",
    answers: [
      {
        id: 'when', question: 'When will my street be plowed?', sources: [SNOW_ROUTES, SNOW_CONTROL], checked, checkAt: '2027-03-01',
        blocks: [
          { kind: 'table', caption: 'Plowing priority', head: ['Priority', 'Streets', 'Serviced'], rows: [
            { th: 'First', cells: ['Major collectors serving several subdivisions; streets next to schools and in business, commercial and industrial areas', 'Within four hours of the first call'] },
            { th: 'Second', cells: ['Minor collectors serving one subdivision; steep hills and sharp curves depending on the storm', 'Within four hours after the storm subsides'] },
            { th: 'Third', cells: ['Stop sign approaches to first priority streets', 'Within twelve hours after the storm subsides'] },
          ] },
          { kind: 'facts', rows: [
            { label: 'Residential streets', value: 'Plowed by the amount of snowfall: **4+ inches = one lane plowed**, **12+ inches = two lanes plowed**.' },
            { label: 'State highways', value: 'The Colorado Department of Transportation (CDOT) is responsible for state highways such as US 287 and 120th Avenue.' },
          ] },
          { kind: 'p', text: 'Broomfield aims to keep the roads passable and does not perform snow removal services.' },
        ],
        actions: [
          { label: 'Priority map: north half', href: `${B}/DocumentCenter/View/44458/Snow_Priority_11x17_North_2024` },
          { label: 'Priority map: south half', href: `${B}/DocumentCenter/View/44457/Snow_Priority_11x17_South_2024` },
          { label: 'Report a snow or ice concern', href: `${B}/323/Street-Maintenance` },
        ],
        faq: 'Broomfield plows first priority streets within four hours of the first call. Residential streets are plowed one lane at 4 or more inches of snow and two lanes at 12 or more inches.',
      },
      {
        id: 'trails', question: 'When are trails and sidewalks cleared?', sources: [SNOW_ROUTES], checked, checkAt: '2027-03-01',
        blocks: [
          { kind: 'p', text: 'Primary school routes and other high-use sidewalks are plowed as promptly as reasonably possible when there is **one inch of accumulation** on concrete surfaces, followed by recreational and less used sidewalks. Parking lots, sidewalks and entrances at all City and County facilities are cleared during any storm.' },
        ],
      },
    ],
  },
  // B5 (owner: yes). Every way to pay (owner 4 dec 2026, ctr point 6: "/pay-water-bill/ med betalsätt"), from the city's How to pay my
  // Utility bill page read 2026-12-04.
  {
    slug: 'pay-water-bill',
    title: 'Pay Your Broomfield Water Bill: Online, Phone or In Person',
    h1: 'Pay your Broomfield water and sewer bill',
    description: 'Pay the Broomfield water and sewer bill online with no fee, by phone at 1-855-442-6900, by mail, at the drop box or in person. Questions: 303-438-6319.',
    about: "How to pay the water and sewer bill, from the City and County of Broomfield's Pay a Bill Online and How to pay my Utility bill pages.",
    answers: [
      {
        id: 'pay', question: 'How do I pay my water and sewer bill?', sources: [PAY, HOW_TO_PAY], checked: CHECKED_DEC4, checkAt: '2027-03-01',
        blocks: [
          { kind: 'p', text: 'Online, through the city\'s payment portal. Water/sewer bill payment is available online with **no additional fees**.' },
          { kind: 'facts', rows: [
            { label: 'Online', value: 'Paymentus Quick Pay, no account needed: you need a current statement for your customer account number and a credit or debit card (Visa, MasterCard, American Express or Discover) or bank account information.' },
            { label: 'Automated phone payment', value: '**1-855-442-6900**, with a current statement for your utility account number and the same card or bank account information.' },
            { label: 'Drop box', value: 'In the white utility box near the entrance to Motor Vehicle. Checks and money orders only.' },
            { label: 'Mail', value: 'With the remittance stub in the pre-printed return envelope, or to Attn: Utility Billing, City and County of Broomfield, 1 DesCombes Dr, Broomfield, CO 80020.' },
            { label: 'In person', value: 'At the Community Assistance Center in the main lobby of the George Di Ciero City and County Building. Cash is accepted in person there.' },
            { label: 'Questions', value: 'Broomfield Utility Billing Division, **303-438-6319**.' },
          ] },
        ],
        actions: [{ label: 'Pay the water bill', href: 'https://ipn.paymentus.com/cp/brm' }, { label: 'Pay by phone: 1-855-442-6900', href: 'tel:+18554426900' }],
        faq: "Broomfield's water and sewer bill can be paid online through the city's payment portal with no additional fees, by automated phone payment at 1-855-442-6900, by mail, at the drop box near Motor Vehicle or in person at the Community Assistance Center.",
      },
    ],
  },
  // B1 (owner: build, do not publish until the re-read confirms 2026-27 sites and dates). Re-read 2026-12-04 (owner 4 dec 2026, ctr point 6:
  // indexable before 20 Dec with this year's dates and sites from the city's page): dated, eight sites. Published, no longer a draft.
  {
    slug: 'christmas-tree-recycling',
    // {season}: from `seasonal` below (lib/seasonal-errands.ts), "2026–27" while these are the verified dates.
    title: 'Broomfield Christmas Tree Recycling {season}: Drop-Off Sites',
    h1: 'Broomfield Christmas tree recycling {season}: drop-off sites',
    // Owner 13 Dec 2026 (Phase 2): links from /christmas/, /new-year/, /holidays/ and /leaf-branch-drop-off/; front page secondary
    // from Dec 18 to Jan 1 (owner 23 Dec 2026; was Dec 26; the holidays lead then), lead Jan 2 through the last drop-off day, gone the day after. Dates: /4401, read 4 and 11 Dec.
    seasonal: {
      ...TREE_SEASON, source: TREES, linkLabel: 'Christmas tree recycling: drop-off sites',
      nextUpFrom: ['leaf-branch-drop-off'],
      frontPage: { headline: 'Christmas tree recycling', deckLead: 'Eight city drop-off sites take live holiday trees', secondaryFrom: '12-18', leadFrom: '01-02' },
    },
    description: 'Recycle a real Christmas tree in Broomfield Dec 18 to Jan 14, 2027 at eight city drop-off sites, from Bronco Park to the Tree Branch Recycling Facility.',
    about: "Broomfield's holiday tree drop-off, from the City and County of Broomfield's Holiday Tree Recycling page.",
    answers: [
      {
        id: 'when', question: 'When can I drop off my tree?', sources: [TREES], checked: CHECKED_DEC23, checkAt: '2027-01-14',
        blocks: [
          { kind: 'p', text: 'Holiday tree recycling drop-off sites will be available at several locations **between Dec. 18 and Jan. 14, 2027**.' },
          { kind: 'p', text: 'Live holiday trees only; please no wreaths, garland, yard waste, tree branches or other wood products. These trees will be recycled to provide free mulch to residents and used throughout CCOB parks.' },
        ],
        faq: 'Broomfield takes live holiday trees for recycling at eight drop-off sites between Dec. 18 and Jan. 14, 2027. No wreaths, garland, yard waste, tree branches or other wood products.',
      },
      {
        id: 'where', question: 'Where do I recycle my Christmas tree?', sources: [TREES, BRANCH], checked: CHECKED_DEC23, checkAt: '2027-01-14',
        blocks: [
          { kind: 'facts', rows: [
            { label: 'Bronco Park', value: 'Westlake Drive and Grove Circle. The tree drop-off is north of the backstop.' },
            { label: 'Broadlands Park West', value: 'Sheridan Boulevard and Meadow Mountain Drive. The tree drop-off is on the northwest side of the parking lot.' },
            { label: 'Lac Amora Park', value: 'Miramonte Boulevard and Oak Circle North. The tree drop-off is north of the playground.' },
            { label: 'Community Park Ball Fields', value: 'Community Park Drive and Spader Way. The tree drop-off is west of George Hall Field.' },
            { label: 'Broomfield Recycle Center', value: 'Industrial Lane and Commerce Street. The tree drop-off is west of the recycle bins.' },
            { label: 'Meridian Park', value: 'McKay Circle and Park Cove Way in McKay Landing. The tree drop-off is located north of the backstop.' },
            { label: 'Anthem Community Park Parking Lot', value: 'Approximately 1/2 mile east of Lowell Boulevard on Sheridan Parkway (not the small parking lot designated for reservoir access). The tree drop-off is located on the east side of the parking lot.' },
            { label: 'Tree Branch Recycling Facility', value: `2990 W. 124th Avenue. Tree drop-off is located east of the guard shack by the mulch pile. Open ${hoursLong(LEAF.hours!)} Closed ${LEAF_CLOSED_IN_TREE_SEASON.join(', ')}.` },
          ] },
          { kind: 'p', text: 'Wreaths, live garland, yard waste and tree branches can also be dropped off at the [tree branch recycling facility](/leaf-branch-drop-off/).' },
        ],
        actions: [{ label: "The city's holiday tree recycling page and map", href: TREES.url }],
      },
    ],
  },
];
