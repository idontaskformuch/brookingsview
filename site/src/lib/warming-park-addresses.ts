/** Park addresses the city's warming center list has with another house number, direction or street than the Chicago Park District (owner 26 Dec
 *  2026): the Park District's address is shown. Compared 26 Dec, all 155 parks of the list against ejsh-fztr (rows of 19 Dec 2026, unbuilt and
 *  nameless parks included). Only the way of writing differs ("St.", "N"/"North") = not here. Not a park of the Park District's data = the
 *  city's address stays: Haines, Lincoln PCC (a building in Lincoln Park), Margate, NTA, Senka/Solorio Academy (a school), Sumner, Tarkington.
 *
 *  Key: the address as the list has it, so a row the city corrects is shown as corrected. `area` only where it is not the area of the list's
 *  address: the area where the park lies in the Park District's own boundaries (as on /area/). Only for site_type "Parks" and the named park. */
export interface ParkAddress { park: string; address: string; name?: string; area?: string }
export const PARK_ADDRESSES: Record<string, ParkAddress> = {
  '3718 S. Prairie': { park: 'Anderson', address: '3748 S Prairie Ave' },
  '3259 N ELSt.ON': { park: 'Brands', address: '3285 N Elston Ave' },
  '7100 N Harlem': { park: 'Brooks', address: '7046 N Harlem Ave' },
  '4701 N ASHLAND': { park: 'Chase', address: '4725 N Ashland Ave' },
  '11712 S Ada': { park: 'Cooper', address: '1332 W 117th St' },
  '3402 W 77th St.': { park: 'Dooley', address: '3426 W 77th St' },
  '4638 N Melvina': { park: 'Dunham', address: '4640 N Melvina Ave' },
  '8445 S Kolin': { park: 'Durkin', address: '8441 S Kolin Ave' },
  '3520 S Cottage Grove': { park: 'Ellis', address: '600 E 37th St' },
  '1312 S Racine': { park: 'Fosco', address: '1313 S Throop St' },
  '2411 W. 55th St.': { park: 'Gage', address: '2415 W 55th St' },
  '6258 W 62nd St.': { park: 'Hale', address: '6140 S Melvina Ave' },
  '3559 W Arthington': { park: 'Homan Sq.', address: '3517 W Arthington St' },
  '1440 N Sacremento': { park: 'Humboldt', address: '1400 N Humboldt Dr' },
  '4650 N. Lawndale': { park: 'Jensen', address: '4600 N Lawndale Ave' },
  '8800 S Clyde St.': { park: 'Jesse Owens', address: '2100 E 88th St' },
  '4134 W Hirsh': { park: 'Kedvale', address: '4140 W Hirsch St' },
  '5120 W. 44th St.': { park: 'Leclaire Ct.', address: '5116 W 44th St' },
  '3858 S Cottage Grove': { park: 'Mandrake', address: '900 E Pershing Rd' },
  '13000 S Carondolet': { park: 'Mann', address: '3035 E 130th St' },
  '5941 N Richmond': { park: 'Mather', address: '5835 N Lincoln Ave' },
  '1130 Midway Plaisance': { park: 'Midway Plaisance', address: '5950 S Woodlawn Ave' },
  '3721 W 111th St.': { park: 'Mt. Greenwood', address: '3724 W 111th St' },
  '1355 E. 53rd St.': { park: 'Nichols', address: '1342 E 54th St' },
  '4800 S WestERN': { park: 'Park 596', address: '4830 S Western Ave' },
  '1700 S Wentworth': { park: 'Ping Tom', address: '300 W 18th St', area: 'armour-square' },
  '4247 W 31St.': { park: 'Piotrowski', address: '4200 W 31st St' },
  '3111 E 77th St.': { park: 'Rainbow Beach', address: '2873 E 75th St' },
  '7547 S Euclid': { park: 'Rosenblum', address: '2000 E 75th St' },
  '11545 S Ave. L': { park: 'Rowan', address: '11546 S Avenue L' },
  '4637 W 83rd St.': { park: 'Scottsdale', address: '4620 W 83rd Pl' },
  '1301 W 52nd St.': { park: 'Sherman', address: '1307 W 52nd St' },
  '1331 W ADamS': { park: 'SKINNER', address: '1331 W Monroe St' },
  '618 W .Scott': { park: 'St.anton', address: '640 W Scott St' },
  '47 W. 47th St.': { park: 'Taylor', address: '100 W 47th St' },
  '704 W 42nd St.': { park: 'Taylor-Lauridsen', address: '647 W Root St' },
  '230 N KOLMAR': { park: 'TILTON', address: '305 N Kostner' },
  '5010 W 50th St.': { park: 'Vittum', address: '5014 W 50th St' },
  '6601 N WestERN': { park: 'WARREN', address: '6621 N Western Ave' },
  '501 N LEAVITT': { park: 'WINNEMAC', address: '5001 N Leavitt St' },
  // Owner 26 Dec 2026: 1610 W. Howard St. (the list has "White", "1610 N Howard"); not Jesse White, not Ed White. The Park District's data has 7631 N Ashland Ave.
  '1610 N Howard': { park: 'White', name: 'Willye B. White', address: '1610 W Howard St', area: 'rogers-park' },
};
