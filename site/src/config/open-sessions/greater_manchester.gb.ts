/** Greater Manchester's leisure centres in the OpenActive feeds (lib/open-sessions.ts; owner 1 Jan 2027). `venues`: by the feed's own name.
 *  Oldham's and Manchester's addresses are the feeds'; Trafford's and Wigan's feeds have none, theirs were read on the operators' pages
 *  (twmove.co.uk, bewellwigan.org) on 1 Jan 2027. `borough` is the slug of SiteConfig.areas. */
import type { OpenSessionsConfig } from '../../lib/open-sessions';

const wigan = (code: string) => `https://bewellwigan.org/timetable/?filterByLocation=${code},${code}`; // the link of the centre's own page
const move = (page: string) => `https://twmove.co.uk/locations/${page}/`;
const oldham = (page: string) => `https://www.oldhamactive.co.uk/venue/${page}/`;
const BE_WELL_PARKS = 'https://bewellwigan.org/timetable/';
const INCLUSIVE = 'https://bewellwigan.org/inclusive-activities/';

export const GREATER_MANCHESTER_SESSIONS: OpenSessionsConfig = {
  operators: {
    trafford: { name: 'Trafford Community Leisure Trust', href: 'https://twmove.co.uk/' },
    wigan: { name: 'Wigan Leisure and Culture Trust', href: 'https://bewellwigan.org/' },
    oldham: { name: 'Oldham Community Leisure', href: 'https://www.oldhamactive.co.uk/' },
    better: { name: 'Better', href: 'https://www.better.org.uk/' },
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
    'Debdale Outdoor Centre': { name: 'Debdale Outdoor Centre', borough: 'manchester', address: '1073 Hyde Road, Gorton, M18 7LJ', href: 'https://www.better.org.uk/leisure-centre/manchester/debdale-outdoor-centre' },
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
