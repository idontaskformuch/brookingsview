/** Greater Manchester's leisure centres in the OpenActive feeds (lib/open-sessions.ts; owner 1 Jan 2027). `venues`: by the feed's own name.
 *  Oldham's and Manchester's addresses are the feeds'; Trafford's and Wigan's feeds have none, theirs were read on the operators' pages
 *  (twmove.co.uk, bewellwigan.org) on 1 Jan 2027. `borough` is the slug of SiteConfig.areas. */
import type { OpenSessionsConfig } from '../../lib/open-sessions';

const wigan = (code: string) => `https://bewellwigan.org/timetable/?filterByLocation=${code},${code}`; // the link of the centre's own page
const move = (page: string) => `https://twmove.co.uk/locations/${page}/`;
const oldham = (page: string) => `https://www.oldhamactive.co.uk/venue/${page}/`;
const BE_WELL_PARKS = 'https://bewellwigan.org/timetable/';
/** Manchester City Council's page of a centre. Typed in by the owner (2 Jan 2027): the council's site answers our reader 403, nothing is read there.
 *  Nothing links to GLL (Better): its terms allow no links without consent. */
const council = (page: string, under = 'dance-gyms-exercise-classes-or-workouts') =>
  `https://www.manchester.gov.uk/online-directories/parks-leisure-and-the-arts-directories/sport-activities-and-fitness-directories/leisure-centres/find-an-activity/${under}/${page}`;
const NETBALL = 'https://www.englandnetball.co.uk/'; // only for a date without a page of its own
const INCLUSIVE = 'https://bewellwigan.org/inclusive-activities/';
const BALL = 'basketball-baseball-or-softball';
const HALLS = ['abraham-moss', 'ardwick', 'belle-vue', 'denmark-road', 'moss-side', 'national-cycling', 'sugden'];

export const GREATER_MANCHESTER_SESSIONS: OpenSessionsConfig = {
  operators: {
    trafford: { name: 'Trafford Community Leisure Trust', href: 'https://twmove.co.uk/' },
    wigan: { name: 'Wigan Leisure and Culture Trust', href: 'https://bewellwigan.org/' },
    oldham: { name: 'Oldham Community Leisure', href: 'https://www.oldhamactive.co.uk/' },
    better: { name: 'Better' }, // no link: GLL's terms
    netball: { name: 'England Netball', href: NETBALL },
  },
  venues: {
    'Move Altrincham': { name: 'Move Altrincham', borough: 'trafford', address: 'Oakfield Road, Altrincham, WA15 8EW', href: move('move-altrincham') },
    'Move Urmston': { name: 'Move Urmston', borough: 'trafford', address: 'Bowfell Road, Urmston, M41 5RR', href: move('move-urmston') },
    'Move Partington': { name: 'Partington Sports Village', borough: 'trafford', address: 'Chapel Lane, Partington, M31 4ES', href: move('partington-sports-village') },
    'Sale Leisure Centre': { name: 'Sale Leisure Centre', borough: 'trafford', address: 'Broad Road, Sale, M33 2AL', href: move('sale-leisure-centre') },
    'Stretford Village Chester': { name: 'Stretford Sports Village, Chester Centre', borough: 'trafford', href: move('stretford-sports-village') },
    'Stretford Village Talbot': { name: 'Stretford Sports Village, Talbot Centre', borough: 'trafford', href: move('stretford-sports-village') },
    'Stretford Sports Barn': { name: 'Stretford Sports Barn', borough: 'trafford', href: move('stretford-sports-village') },
    'Ashton Leisure Centre': { name: 'Ashton Leisure Centre', borough: 'wigan', address: 'Old Road, Ashton-in-Makerfield, WN4 9TP', href: wigan('ALC') },
    'Hindley Leisure Centre': { name: 'Hindley Leisure Centre', borough: 'wigan', address: 'Mornington Road, Hindley, WN2 4LG', href: wigan('HLC') },
    'Hindley Pool': { name: 'Hindley Pool', borough: 'wigan', address: 'Borsdane Avenue, Hindley, WN2 3QN', href: wigan('HPL') },
    'Howe Bridge': { name: 'Howe Bridge Leisure Centre', borough: 'wigan', address: 'Eckersley Fold Lane, Atherton, M46 0PJ', href: wigan('HBL') },
    'Leigh Leisure Centre': { name: 'Leigh Leisure Centre', borough: 'wigan', address: 'Sale Way, Leigh Sports Village, Leigh, WN7 4JY', href: wigan('LLC') },
    'Robin Park Leisure Centre': { name: 'Robin Park Leisure Centre', borough: 'wigan', address: 'Loire Drive, Newtown, Wigan, WN5 0UL', href: wigan('RPL') },
    'Standish Leisure Centre': { name: 'Standish Leisure Centre', borough: 'wigan', address: 'Rectory Lane, Standish, WN6 0XB', href: wigan('SLC') },
    'Wigan Life Centre': { name: 'Wigan Life Centre', borough: 'wigan', address: 'College Avenue, Wigan, WN1 1NJ', href: wigan('WLC') },
    'Scotmans Flash': { name: "Scotman's Flash", borough: 'wigan', href: 'https://bewellwigan.org/location/attractions/scotmans-flash/' },
    'Oldham Leisure Centre': { name: 'Oldham Leisure Centre', borough: 'oldham', address: 'Middleton Road, Oldham, OL9 6AF', href: oldham('oldham-leisure-centre') },
    'Royton Leisure Centre': { name: 'Royton Leisure Centre', borough: 'oldham', address: 'Byron Street, Royton, OL2 6QZ', href: oldham('royton-leisure-centre') },
    'Saddleworth Pool & Leisure Centre': { name: 'Saddleworth Pool & Leisure Centre', borough: 'oldham', address: 'Station Road, Uppermill, OL3 6HQ', href: oldham('saddleworth-leisure-centre') },
    'Chadderton Wellbeing': { name: 'Chadderton Wellbeing Centre', borough: 'oldham', address: 'Burnley Street, Chadderton, OL9 0JW', href: oldham('chadderton-wellbeing-centre') },
    'Failsworth Sports Centre': { name: 'Failsworth Sports Centre', borough: 'oldham', address: 'Brierley Avenue, Failsworth, M35 9HA', href: oldham('failsworth-sports-centre') },
    'Radclyffe Track': { name: 'Radclyffe Athletics Track', borough: 'oldham', address: 'Hunt Lane, Chadderton, OL9 0LS', href: oldham('radclyffe-leisure-centre') },
    // England Netball's (2 Jan 2027): the postcodes are the feed's, the streets Better's feed's. Robin Park stands above.
    'National Cycling Centre': { name: 'National Cycling Centre', borough: 'manchester', address: 'Stuart Street, M11 4DQ', href: NETBALL },
    'Denmark Road Sports Centre': { name: 'Denmark Road Sports Centre', borough: 'manchester', address: '120 Denmark Road, M15 6FG', href: NETBALL },
    'Woodhouse Park Lifestyle Centre': { name: 'Woodhouse Park Lifestyle Centre', borough: 'manchester', address: 'Woodhouse Park, M22 1QW', href: NETBALL },
    'BeActive Urmston': { name: 'BeActive Urmston', borough: 'trafford', address: 'Urmston, M41 7FJ', href: NETBALL },
    'The Oldham Academy North': { name: 'The Oldham Academy North', borough: 'oldham', address: 'Royton, OL2 5BF', href: NETBALL },
    'Heywood Sports Village': { name: 'Heywood Sports Village', borough: 'rochdale', address: 'Heywood, OL10 4TW', href: NETBALL },
    'Leigh Sports Village': { name: 'Leigh Sports Village', borough: 'wigan', address: 'Leigh, WN7 4JY', href: NETBALL },
    'St Thomas More RC College': { name: 'St Thomas More RC College', borough: 'tameside', address: 'Denton, M34 6AF', href: NETBALL },
    'Debdale Outdoor Centre': { name: 'Debdale Outdoor Centre', borough: 'manchester', address: '1073 Hyde Road, Gorton, M18 7LJ' },
  },
  /** Owner 2 Jan 2027. A sport only where the council's page of the centre names it, as the owner read it; Denmark Road and Sugden are not in the council's
   *  directory and stand without a link, from Better's FacilityUse feed (read 1 Jan 2027, CC BY 4.0) and what the owner saw of them. Addresses: that feed's. */
  courts: {
    borough: 'manchester', operator: 'better', pages: ['squash', 'basketball'],
    venues: {
      'abraham-moss': { name: 'Abraham Moss Leisure Centre', borough: 'manchester', address: 'Crescent Road, Crumpsall, M8 5UF', href: council('abraham-moss-leisure-centre') },
      ardwick: { name: 'Ardwick Sports Hall', borough: 'manchester', address: 'Stockport Road, M12 4DY', href: council('ardwick-sports-hall', BALL) },
      'belle-vue': { name: 'Belle Vue Sports Village', borough: 'manchester', address: 'Kirkmanshulme Lane, M12 4TF', href: council('belle-vue-sports-village') },
      'denmark-road': { name: 'Denmark Road Sports Centre', borough: 'manchester', address: '120 Denmark Road, M15 6FG' },
      'hough-end': { name: 'Hough End Leisure Centre', borough: 'manchester', address: '480 Princess Road, Withington, M20 1HD', href: council('hough-end-leisure-centre') },
      'moss-side': { name: 'Moss Side Leisure Centre', borough: 'manchester', address: 'Moss Lane East, Hulme, M15 5NN', href: council('moss-side-leisure-centre') },
      'national-cycling': { name: 'National Cycling Centre', borough: 'manchester', address: 'Stuart Street, M11 4DQ', href: council('national-cycling-centre', BALL) },
      'national-squash': { name: 'National Squash Centre', borough: 'manchester', address: 'Gate 13, Rowsley Street, Beswick, M11 3FF', href: council('national-squash-centre') },
      sugden: { name: 'Sugden Sports Centre', borough: 'manchester', address: '114 Grosvenor Street, M1 7HL' },
    },
    sports: {
      squash: ['abraham-moss', 'hough-end', 'moss-side', 'national-squash', 'sugden'],
      basketball: HALLS, badminton: HALLS, netball: HALLS,
      pickleball: ['sugden'],
    },
  },
  /** The eight pools of the council's page "Swimming in Manchester", and who swims free, as the owner read them on 2 Jan 2027. Addresses: Better's feed;
   *  Wythenshawe Forum's from Everyone Active's page, 2 Jan 2027. */
  pools: {
    borough: 'manchester', operator: 'better',
    councilHref: 'https://www.manchester.gov.uk/parks-leisure-and-the-arts/sport-activities-and-fitness/swimming-in-manchester',
    list: [
      { name: 'Abraham Moss Leisure Centre', borough: 'manchester', address: 'Crescent Road, Crumpsall, M8 5UF', href: council('abraham-moss-leisure-centre') },
      { name: 'Arcadia Library and Leisure Centre', borough: 'manchester', address: 'Yew Tree Avenue, Levenshulme, M19 3PH', href: council('arcadia-library-and-leisure-centre') },
      { name: 'East Manchester Leisure Centre', borough: 'manchester', address: '189 Grey Mare Lane, Beswick, M11 3ND', href: council('east-manchester-leisure-centre') },
      { name: 'Hough End Leisure Centre', borough: 'manchester', address: '480 Princess Road, Withington, M20 1HD', href: council('hough-end-leisure-centre') },
      { name: 'Manchester Aquatics Centre', borough: 'manchester', address: '2 Booth Street East, M13 9SS', href: council('manchester-aquatics-centre') },
      { name: 'Moss Side Leisure Centre', borough: 'manchester', address: 'Moss Lane East, Hulme, M15 5NN', href: council('moss-side-leisure-centre') },
      { name: 'North City Family and Fitness Centre', borough: 'manchester', address: 'Upper Conran Street, Harpurhey, M9 4DA', href: council('north-city-family-and-fitness-centre') },
      { name: 'Wythenshawe Forum', borough: 'manchester', address: 'Simonsway, M22 5RX', href: council('wythenshawe-forum-leisure-centre') },
    ],
  },
  /** "Community Venues" is no place: the place stands first in the session's text. The first match is shown; a session with none is not shown
   *  (1 Jan 2027: pickleball on Thursdays at 7pm and 8pm, whose place is neither in the feed nor on bewellwigan.org/activity/pickleball/).
   *  Wheels for All names none: bewellwigan.org/inclusive-activities/, read 1 Jan 2027, gives the places by day and time, the same as the feed's. */
  places: [
    { match: /^W F A\b/, weekday: 2, hours: ['14:30', '16:00'], name: 'Robin Park Arena', address: 'Athletics Track, Wigan, WN5 0UH', href: INCLUSIVE },
    { match: /^W F A\b/, weekday: 4, hours: ['17:30', '18:30'], name: 'Robin Park Arena', address: 'Athletics Track, Wigan, WN5 0UH', href: INCLUSIVE },
    { match: /^W F A\b/, weekday: 4, hours: ['10:30', '12:30'], name: 'Leigh Harriers Athletics Track', href: INCLUSIVE },
    { match: /\bMesnes Park\b/, name: 'Mesnes Park', address: 'Wigan, WN1 1TU' },
    { match: /\bOrrell Water Park\b/, name: 'Orrell Water Park' },
    { match: /\bAmberswood Nature Reserve\b/, name: 'Amberswood Nature Reserve' },
    { match: /\bAspull Playing Fields\b/, name: 'Aspull Playing Fields', address: 'Car park, Woods Road, WN2 1PL' },
    { match: /\bAlexandra Park\b/, name: 'Alexandra Park', address: 'Mitchell Street, Newtown, Wigan, WN5 9BY' },
    { match: /\bWilliam Foster Hub\b/, name: 'William Foster Hub' },
    { match: /\bLeyland Park\b/, name: 'Leyland Park' },
  ],
  /** Women's walking football, Move Urmston: £2.50 in the feed, no price under £2.75 on the trust's own page (owner 1 Jan 2027). */
  noPrice: ['U3CLWWF19000123'],
  hideHoliday: ['wigan'],
  elsewhere: { venue: 'Community Venues', borough: 'wigan', href: BE_WELL_PARKS },
};
