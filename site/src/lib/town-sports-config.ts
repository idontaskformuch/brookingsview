/** Each town's raw `sports` config block (configs/<town>.json), for the libs that must follow it exactly: footer credits, the Sportmonks
 *  team guard (lib/sportmonks-teams.ts) and Glasgow's sports pages. One import list so they cannot read different files. */
import brookingsConfig from '../../../configs/brookings_sd.json';
import morenoValleyConfig from '../../../configs/moreno_valley_ca.json';
import broomfieldConfig from '../../../configs/broomfield_co.json';
import glasgowConfig from '../../../configs/glasgow.json';

export const TOWN_CONFIGS: Record<string, any> = {
  brookings_sd: brookingsConfig,
  moreno_valley_ca: morenoValleyConfig,
  broomfield_co: broomfieldConfig,
  glasgow: glasgowConfig,
};

export function townSportsBlock(townId: string, configs: Record<string, any> = TOWN_CONFIGS): any | null {
  return configs[townId]?.sports ?? null;
}
