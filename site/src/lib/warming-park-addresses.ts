/** The park addresses the city's warming center list has wrong, each one confirmed with the Chicago Park District (owner 26 Dec 2026). Every other
 *  park keeps the city's address, also where the Park District's dataset (ejsh-fztr) has another: the city's is the building that opens, the
 *  dataset's is often the park (Ping Tom, Ellis, Mandrake ...: 109-330 m apart). Never add a row from the dataset alone.
 *
 *  Key: the address as the list has it, so a row the city corrects is shown as corrected. `area` only where it is not the area of the list's
 *  address. Only for site_type "Parks" and the named park. */
export interface ParkAddress { park: string; address: string; name?: string; area?: string }
export const PARK_ADDRESSES: Record<string, ParkAddress> = {
  '3718 S. Prairie': { park: 'Anderson', address: '3748 S Prairie Ave' },
  '4650 N. Lawndale': { park: 'Jensen', address: '4600 N Lawndale Ave' },
  '13000 S Carondolet': { park: 'Mann', address: '3035 E 130th St' },
  '3721 W 111th St.': { park: 'Mt. Greenwood', address: '3724 W 111th St' },
  '4800 S WestERN': { park: 'Park 596', address: '4830 S Western Ave' },
  '11545 S Ave. L': { park: 'Rowan', address: '11546 S Avenue L' },
  '47 W. 47th St.': { park: 'Taylor', address: '39 W 47th St' },
  '501 N LEAVITT': { park: 'WINNEMAC', address: '5001 N Leavitt St' },
  // The list has "White", "1610 N Howard". Not Jesse White, not Ed White.
  '1610 N Howard': { park: 'White', name: 'Willye B. White', address: '1610 W Howard St', area: 'rogers-park' },
};
