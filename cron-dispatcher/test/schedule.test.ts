import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALERTS_CRON } from '../src/alerts/towns';
import { CHICAGO_CHECK_WORKFLOW, CHICAGO_CRON, CHICAGO_WORKFLOW, FACILITY_HOURS_WORKFLOW, GLASGOW_SPORTS_WORKFLOW, MORNING_BUILDS, MORNING_CRON, OSM_RETRY_UTC_HOUR, OSM_WORKFLOW, REGISTER_WORKFLOW, SCRAPE_CRON, SCRAPE_WORKFLOWS, SPORTS_UTC_HOUR, SPORTS_WORKFLOW, TRAFFIC_UTC_HOURS, TRAFFIC_WORKFLOW, QA_DAILY_WORKFLOW, QA_DAILY_UTC_HOUR, STALENESS_WORKFLOW, dueWorkflows } from '../src/schedule';

const dueWorkflowsAll = dueWorkflows;

const at = (iso: string) => Date.parse(iso);

describe('wrangler.jsonc', () => {
  it('registers exactly the crons schedule.ts dispatches on', () => {
    const cfg = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
    expect(cfg).toContain(`"crons": ["${SCRAPE_CRON}", "${MORNING_CRON}", "${ALERTS_CRON}", "${CHICAGO_CRON}"]`);
  });
});

describe('scrape cron', () => {
  it('dispatches every scrape workflow (Glasgow and Manchester included)', () => {
    expect(dueWorkflowsAll(SCRAPE_CRON, at('2026-10-21T06:00:00Z'))).toEqual(SCRAPE_WORKFLOWS);
  });
  it('adds the OpenStreetMap snapshot on Monday and Thursday 11:00 UTC, the venue register on Monday only', () => {
    expect(dueWorkflowsAll(SCRAPE_CRON, at('2026-11-02T11:00:00Z'))).toEqual([...SCRAPE_WORKFLOWS, OSM_WORKFLOW, REGISTER_WORKFLOW, FACILITY_HOURS_WORKFLOW]);
    expect(dueWorkflowsAll(SCRAPE_CRON, at('2026-11-02T23:00:00Z'))).toEqual(SCRAPE_WORKFLOWS);
    expect(dueWorkflowsAll(SCRAPE_CRON, at('2026-11-03T11:00:00Z'))).toEqual(SCRAPE_WORKFLOWS);
    expect(dueWorkflowsAll(SCRAPE_CRON, at('2026-11-05T11:00:00Z'))).toEqual([...SCRAPE_WORKFLOWS, OSM_WORKFLOW]);
    expect(dueWorkflowsAll(SCRAPE_CRON, at('2026-11-05T23:00:00Z'))).toEqual(SCRAPE_WORKFLOWS);
  });
  it('the OpenStreetMap workflow file exists and can be dispatched', () => {
    const yml = readFileSync(new URL(`../../.github/workflows/${OSM_WORKFLOW}`, import.meta.url), 'utf8');
    expect(yml).toContain('workflow_dispatch');
  });
  it('the venue register workflow file exists and can be dispatched', () => {
    const yml = readFileSync(new URL(`../../.github/workflows/${REGISTER_WORKFLOW}`, import.meta.url), 'utf8');
    expect(yml).toContain('workflow_dispatch');
    expect(yml).toContain('ANTHROPIC_API_KEY');
  });
  it('the facility-hours workflow exists, can be dispatched and never gets a model key (llm_excluded sources)', () => {
    const yml = readFileSync(new URL(`../../.github/workflows/${FACILITY_HOURS_WORKFLOW}`, import.meta.url), 'utf8');
    expect(yml).toContain('workflow_dispatch');
    expect(yml).not.toContain('ANTHROPIC_API_KEY');
  });
  it('unknown cron dispatches nothing', () => {
    expect(dueWorkflowsAll('* * * * *', at('2026-10-21T06:00:00Z'))).toEqual([]);
  });
});

describe('Chicago and the staleness check (owner 28 Dec 2026)', () => {
  it('Chicago at 00:17 and 12:17 UTC, the staleness check at 09:00, the check of Chicago at 14:00, once each', () => {
    const day: Record<string, string[]> = {};
    for (let m = 0; m < 24 * 60; m++) {
      const t = at('2026-12-29T00:00:00Z') + m * 60_000, d = new Date(t), hhmm = d.toISOString().slice(11, 16);
      const due = [...(m % 15 === 0 ? dueWorkflowsAll(ALERTS_CRON, t) : []), ...(d.getUTCMinutes() === 17 && [0, 12].includes(d.getUTCHours()) ? dueWorkflowsAll(CHICAGO_CRON, t) : [])];
      for (const w of due) (day[w] ??= []).push(hhmm);
    }
    expect(day[CHICAGO_WORKFLOW]).toEqual(['00:17', '12:17']);
    expect(day[STALENESS_WORKFLOW]).toEqual(['09:00']);
    expect(day[CHICAGO_CHECK_WORKFLOW]).toEqual(['14:00']);
  });
  it('the two moved workflows have no schedule of their own left, so nothing runs twice; all three can be dispatched', () => {
    for (const w of [CHICAGO_WORKFLOW, STALENESS_WORKFLOW, CHICAGO_CHECK_WORKFLOW]) {
      const yml = readFileSync(new URL(`../../.github/workflows/${w}`, import.meta.url), 'utf8');
      expect(yml, w).toMatch(/^ {2}workflow_dispatch/m);
      expect(yml, w).not.toMatch(/^ {2}schedule:/m);
    }
  });
});

describe('morning closure-watch', () => {
  const CHI = 'closure-watch-morning.yml';
  const LA = 'moval-closure-watch-morning.yml';
  // The forced builds (own describe below) share the cron; these tests are about the closure-watch runs only.
  const dueWorkflows = (cron: string, t: number) => dueWorkflowsAll(cron, t).filter((w) => w.includes('closure-watch'));

  it('summer (DST): Central fires 10:30Z, Pacific 12:30Z', () => {
    expect(dueWorkflows(MORNING_CRON, at('2026-07-15T10:30:00Z'))).toEqual([CHI]);
    expect(dueWorkflows(MORNING_CRON, at('2026-07-15T11:30:00Z'))).toEqual([]);
    expect(dueWorkflows(MORNING_CRON, at('2026-07-15T12:30:00Z'))).toEqual([LA]);
    expect(dueWorkflows(MORNING_CRON, at('2026-07-15T13:30:00Z'))).toEqual([]);
  });

  it('winter (standard time): Central fires 11:30Z, Pacific 13:30Z', () => {
    expect(dueWorkflows(MORNING_CRON, at('2026-12-15T10:30:00Z'))).toEqual([]);
    expect(dueWorkflows(MORNING_CRON, at('2026-12-15T11:30:00Z'))).toEqual([CHI]);
    expect(dueWorkflows(MORNING_CRON, at('2026-12-15T12:30:00Z'))).toEqual([]);
    expect(dueWorkflows(MORNING_CRON, at('2026-12-15T13:30:00Z'))).toEqual([LA]);
  });

  it('each town fires exactly once per weekday across the four UTC slots, all year', () => {
    for (const day of ['2026-03-09', '2026-03-10', '2026-11-02', '2026-11-03', '2026-10-21']) {
      const fired = ['10', '11', '12', '13'].flatMap((h) => dueWorkflows(MORNING_CRON, at(`${day}T${h}:30:00Z`)));
      expect(fired.sort()).toEqual([CHI, LA]);
    }
  });

  it('DST changeover days still fire once (US spring forward 2026-03-08, fall back 2026-11-01 are Sundays; Mon after)', () => {
    for (const day of ['2026-03-09', '2026-11-02']) {
      const fired = ['10', '11', '12', '13'].flatMap((h) => dueWorkflows(MORNING_CRON, at(`${day}T${h}:30:00Z`)));
      expect(fired).toHaveLength(2);
    }
  });

  it('never fires on a local weekend even if the cron slot is a UTC weekday', () => {
    // Sat 2026-10-24 05:30 CDT = 10:30Z Saturday; the cron's MON-FRI filter would
    // normally stop this, the weekday check is a second guard.
    expect(dueWorkflows(MORNING_CRON, at('2026-10-24T10:30:00Z'))).toEqual([]);
    expect(dueWorkflows(MORNING_CRON, at('2026-10-25T10:30:00Z'))).toEqual([]);
  });

  it('tolerates a few minutes of skew but not an hour', () => {
    expect(dueWorkflows(MORNING_CRON, at('2026-10-21T10:33:00Z'))).toEqual([CHI]);
    expect(dueWorkflows(MORNING_CRON, at('2026-10-21T10:00:00Z'))).toEqual([]);
  });

  it('Broomfield has no closure-watch workflow (school_alerts sources disabled)', () => {
    const all = ['10', '11', '12', '13'].flatMap((h) => dueWorkflows(MORNING_CRON, at(`2026-10-21T${h}:30:00Z`)));
    expect(all.some((w) => w.includes('broomfield'))).toBe(false);
  });
});

describe('forced morning build (owner 2026-11-24)', () => {
  const MOVAL = 'moval-deploy.yml';
  const BROOM = 'broomfield-deploy.yml';
  const GLA = 'glasgow-deploy.yml';
  const MAN = 'manchester-deploy.yml';
  const BROOK = 'deploy.yml';
  const builds = (day: string) =>
    ['04', '05', '06', '10', '11', '12', '13'].flatMap((h) => dueWorkflowsAll(MORNING_CRON, at(`${day}T${h}:30:00Z`)).filter((w) => !w.includes('closure-watch')).map((w) => `${h}:${w}`));

  it('every dispatched workflow exists and can be dispatched', () => {
    for (const { workflow } of MORNING_BUILDS) {
      expect(readFileSync(new URL(`../../.github/workflows/${workflow}`, import.meta.url), 'utf8')).toContain('workflow_dispatch');
    }
  });
  it('summer (DST): Glasgow and Manchester 04:30Z (BST), Broomfield 11:30Z (MDT), Moreno 12:30Z (PDT) on a Saturday', () => {
    expect(builds('2026-07-18')).toEqual([`04:${GLA}`, `04:${MAN}`, `10:${BROOK}`, `11:${BROOM}`, `12:${MOVAL}`]);
  });
  it('winter: Glasgow and Manchester 05:30Z (GMT), Broomfield 12:30Z (MST), Moreno 13:30Z (PST) on a Sunday', () => {
    expect(builds('2026-12-20')).toEqual([`05:${GLA}`, `05:${MAN}`, `11:${BROOK}`, `12:${BROOM}`, `13:${MOVAL}`]);
  });
  it('on a weekday Moreno is covered by moval-closure-watch-morning.yml, never also by moval-deploy.yml (no double deploy)', () => {
    expect(builds('2026-07-15')).toEqual([`04:${GLA}`, `04:${MAN}`, `11:${BROOM}`]);
    expect(builds('2026-12-16')).toEqual([`05:${GLA}`, `05:${MAN}`, `12:${BROOM}`]);
    expect(dueWorkflowsAll(MORNING_CRON, at('2026-12-16T13:30:00Z'))).toEqual(['moval-closure-watch-morning.yml']);
  });
  it('on a weekday Brookings is covered by closure-watch-morning.yml, never also by deploy.yml (no double deploy)', () => {
    expect(dueWorkflowsAll(MORNING_CRON, at('2026-07-15T10:30:00Z'))).toEqual(['closure-watch-morning.yml']);
    expect(dueWorkflowsAll(MORNING_CRON, at('2026-12-16T11:30:00Z'))).toEqual(['closure-watch-morning.yml']);
  });
});

describe('Brookings sports fetch', () => {
  it('fires once a day, on the first alerts tick of 17:00 UTC', () => {
    const fired = [];
    for (let h = 0; h < 24; h++) for (const m of ['00', '15', '30', '45']) fired.push(...dueWorkflows(ALERTS_CRON, at(`2026-11-09T${String(h).padStart(2, '0')}:${m}:00Z`)));
    expect(fired.filter((w) => w !== TRAFFIC_WORKFLOW && w !== QA_DAILY_WORKFLOW && w !== OSM_WORKFLOW && w !== STALENESS_WORKFLOW && w !== CHICAGO_CHECK_WORKFLOW)).toEqual([SPORTS_WORKFLOW, GLASGOW_SPORTS_WORKFLOW]);
    expect(dueWorkflows(ALERTS_CRON, at('2026-11-09T17:00:00Z'))).toEqual([SPORTS_WORKFLOW, GLASGOW_SPORTS_WORKFLOW, TRAFFIC_WORKFLOW]);
  });
  it('never shares an hour with the scrape ticks (a sports run never overlaps a scrape)', () => {
    const scrapeHours = SCRAPE_CRON.split(' ')[1].split(',').map(Number);
    expect(scrapeHours).not.toContain(SPORTS_UTC_HOUR);
  });
  it('the workflow file exists, is dispatchable, and does not use --even-if-disabled', () => {
    const yml = readFileSync(new URL(`../../.github/workflows/${SPORTS_WORKFLOW}`, import.meta.url), 'utf8');
    expect(yml).toContain('workflow_dispatch');
    expect(yml).toContain('python -m sports.runner --town brookings_sd');
    expect(yml).not.toContain('even-if-disabled');
  });
  it('the Glasgow sports workflow is dispatchable, runs the runner for glasgow, takes the key from the secret and never prints it', () => {
    const yml = readFileSync(new URL(`../../.github/workflows/${GLASGOW_SPORTS_WORKFLOW}`, import.meta.url), 'utf8');
    expect(yml).toContain('workflow_dispatch');
    expect(yml).toContain('python -m sports.runner --town glasgow');
    expect(yml).toContain('SPORTMONKS_API_KEY: ${{ secrets.SPORTMONKS_API_KEY }}');
    expect(yml).not.toContain('even-if-disabled');
    expect(yml).not.toMatch(/--dry-run|set -x|echo[^\n]*SPORTMONKS/);
    expect(yml).not.toMatch(/run:[^\n]*\$\{\{\s*secrets/); // a secret is only ever passed through env:, never spliced into a command line
  });
});

describe('Traffic read (owner Beslut 10, 2026-11-19)', () => {
  it('fires twice a day, on the first alerts tick of 05:00 and 17:00 UTC, and nowhere else', () => {
    const fired: string[] = [];
    for (let h = 0; h < 24; h++) for (const m of ['00', '15', '30', '45']) {
      if (dueWorkflows(ALERTS_CRON, at(`2026-11-09T${String(h).padStart(2, '0')}:${m}:00Z`)).includes(TRAFFIC_WORKFLOW)) fired.push(`${h}:${m}`);
    }
    expect(fired).toEqual(['5:00', '17:00']);
  });
  it('together with the scrape ticks the feeds are read every 6 hours, and never in a scrape hour', () => {
    const scrapeHours = SCRAPE_CRON.split(' ')[1].split(',').map(Number);
    for (const h of TRAFFIC_UTC_HOURS) expect(scrapeHours).not.toContain(h);
    expect([...scrapeHours, ...TRAFFIC_UTC_HOURS].sort((a, b) => a - b)).toEqual([5, 11, 17, 23]);
  });
  it('the workflow reads traffic only, for Moreno Valley and Broomfield, with no publish, build or deploy', () => {
    const yml = readFileSync(new URL(`../../.github/workflows/${TRAFFIC_WORKFLOW}`, import.meta.url), 'utf8');
    expect(yml).toContain('workflow_dispatch');
    expect(yml).toContain('--only traffic');
    expect(yml).toContain('town: moreno_valley_ca');
    expect(yml).toContain('town: broomfield_co');
    expect(yml).not.toMatch(/ai_pipeline|astro build|wrangler|npm ci/);
    expect(yml).not.toMatch(/run:[^\n]*\$\{\{\s*secrets/);
  });
});

describe('OpenStreetMap same-day retry (owner 2026-12-18; Overpass 502 for broomfield_co + moreno_valley_ca, run 50037393189)', () => {
  const firedOn = (day: string) => {
    const fired: string[] = [];
    for (let h = 0; h < 24; h++) for (const m of ['00', '15', '30', '45']) {
      const ts = at(`${day}T${String(h).padStart(2, '0')}:${m}:00Z`);
      if (dueWorkflows(ALERTS_CRON, ts).includes(OSM_WORKFLOW)) fired.push(`alerts ${h}:${m}`);
      if (m === '00' && [11, 23].includes(h) && dueWorkflows(SCRAPE_CRON, ts).includes(OSM_WORKFLOW)) fired.push(`scrape ${h}:${m}`);
    }
    return fired;
  };
  it('Thursday 17 Dec 2026 (the failed day): the 11:00 run, then exactly one retry at 12:00, nothing after', () => {
    expect(firedOn('2026-12-17')).toEqual(['scrape 11:00', 'alerts 12:00']);
    expect(OSM_RETRY_UTC_HOUR).toBe(12);
  });
  it('Monday likewise; never on the other days', () => {
    expect(firedOn('2026-12-21')).toEqual(['scrape 11:00', 'alerts 12:00']);
    for (const d of ['2026-12-15', '2026-12-16', '2026-12-18', '2026-12-19', '2026-12-20']) expect(firedOn(d)).toEqual([]);
  });
  it('the workflow queues a second run instead of overlapping (one request per town even if 11:00 is slow)', () => {
    const yml = readFileSync(new URL(`../../.github/workflows/${OSM_WORKFLOW}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    expect(yml).toMatch(/concurrency:\n  group: osm-open-late\n  cancel-in-progress: false/);
  });
});

describe("qa-daily (owner 2026-12-08: GitHub's schedule started it 9-13 h late)", () => {
  it('fires once a day, on the first alerts tick of 06:00 UTC, and nowhere else', () => {
    const fired: string[] = [];
    for (let h = 0; h < 24; h++) for (const m of ['00', '15', '30', '45']) {
      if (dueWorkflows(ALERTS_CRON, at(`2026-12-09T${String(h).padStart(2, '0')}:${m}:00Z`)).includes(QA_DAILY_WORKFLOW)) fired.push(`${h}:${m}`);
    }
    expect(fired).toEqual(['6:00']);
    expect(QA_DAILY_UTC_HOUR).toBe(6);
  });
  it("the workflow keeps GitHub's schedule as the reserve, guarded so a day is never swept twice; it never deploys", () => {
    const yml = readFileSync(new URL(`../../.github/workflows/${QA_DAILY_WORKFLOW}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    expect(yml).toContain('workflow_dispatch');
    expect(yml).toContain('cron: "23 6 * * *"');
    expect(yml).toMatch(/guard:[\s\S]*event=workflow_dispatch&created=%3E%3D\$\{today\}[\s\S]*select\(\.conclusion == "success"\)/);
    for (const job of ['sweep', 'index-snapshot']) expect(yml).toContain(`  ${job}:\n    needs: guard\n    if: needs.guard.outputs.skip != 'true'`);
    expect(yml).not.toMatch(/wrangler|astro build/);
  });
});
