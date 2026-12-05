import { describe, expect, it } from 'vitest';
import { footerCredits } from './footer-credits';
import glasgow from '../../../configs/glasgow.json';

const sm = (enabled?: boolean) => ({ x: { sports: { ...(enabled === undefined ? {} : { enabled }), sources: [{ adapter: 'sportmonks' }] } } });

describe('footerCredits', () => {
  it('Glasgow credits Sportmonks since S7 (sports.enabled true, owner 2026-12-05); the other towns show nothing', () => {
    expect(glasgow.sports.enabled).toBe(true);
    expect(footerCredits('glasgow')).toEqual(['Data provided by Sportmonks']);
    for (const town of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co']) expect(footerCredits(town)).toEqual([]);
    // with the switch off again (rollback), no credit
    expect(footerCredits('glasgow', { glasgow: { ...glasgow, sports: { ...glasgow.sports, enabled: false } } })).toEqual([]);
  });
  it('credits Sportmonks (text only) once sports.enabled is true and the town has a sportmonks source', () => {
    expect(footerCredits('x', sm(true))).toEqual(['Data provided by Sportmonks']);
    expect(footerCredits('glasgow', { glasgow: { ...glasgow, sports: { ...glasgow.sports, enabled: true } } })).toEqual(['Data provided by Sportmonks']);
  });
  it('enabled false, missing or not exactly true = no credit', () => {
    expect(footerCredits('x', sm(false))).toEqual([]);
    expect(footerCredits('x', sm())).toEqual([]);
    expect(footerCredits('x', { x: { sports: { enabled: 'yes', sources: [{ adapter: 'sportmonks' }] } } })).toEqual([]);
  });
  it('follows the config: no sportmonks source, no credit; two sources, one line', () => {
    expect(footerCredits('x', { x: { sports: { enabled: true, sources: [{ adapter: 'internal' }] } } })).toEqual([]);
    expect(footerCredits('x', { x: { sports: { enabled: true, sources: [{ adapter: 'sportmonks' }, { adapter: 'sportmonks' }] } } })).toEqual(['Data provided by Sportmonks']);
    expect(footerCredits('unknown')).toEqual([]);
  });
});
