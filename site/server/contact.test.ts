/** POST /api/contact when the notification email fails (owner 23 Dec 2026): the message is still stored, and the log says why without
 *  anything about the visitor. Resend's error shape {statusCode, name, message} is from its API reference (no failed answer was kept). */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rows: unknown[][] = [];
vi.mock('@neondatabase/serverless', () => ({
  neon: () => async (strings: TemplateStringsArray, ...values: unknown[]) => {
    if (/INSERT INTO contact_messages/.test(strings.join('?'))) rows.push(values);
    return [{ n: 0 }];
  },
}));
import { handleContact, logMailFailure } from './contact';
import type { Env } from './_shared';

const VISITOR = { name: 'Vera Visitor', email: 'vera@example.org', message: 'My secret message' };
const env = { DATABASE_URL: 'postgresql://x', IP_HASH_SALT: 's', TURNSTILE_SECRET_KEY: 't', RESEND_API_KEY: 're_key', CONTACT_TO_ADDRESS: 'owner@example.org' } as unknown as Env;
const TOWNS: [string, string][] = [['brookingsview.com', 'brookings_sd'], ['morenovalleyview.com', 'moreno_valley_ca'], ['broomfieldview.com', 'broomfield_co'],
  ['glasgowloop.co.uk', 'glasgow'], ['thechicagoview.com', 'chicago_il'], ['manchesterview.co.uk', 'greater_manchester']];

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => { rows.length = 0; log = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function post(host: string, resend: () => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('turnstile') ? Response.json({ success: true }) : resend())));
  return handleContact(new Request(`https://${host}/api/contact`, { method: 'POST', body: JSON.stringify({ ...VISITOR, turnstile_token: 'tok' }) }), env);
}
const logged = () => log.mock.calls.map((c: unknown[]) => c.join(' ')).join('\n');

describe('a failed notification email', () => {
  it.each(TOWNS)('%s: status and error name are logged, never the visitor, and the row is stored as failed', async (host, town) => {
    const r = await post(host, async () => Response.json({ statusCode: 403, name: 'validation_error', message: `not allowed: ${Object.values(VISITOR).join(' ')} owner@example.org` }, { status: 403 }));
    expect(r.status).toBe(200);
    expect(logged()).toBe(`[contact] email failed: town=${town} status=403 error=validation_error`);
    for (const v of [...Object.values(VISITOR), 'owner@example.org', 're_key']) expect(logged()).not.toContain(v);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain('failed');
  });
  it('an answer that is not JSON, or no answer at all, still leaves a line', async () => {
    await post('manchesterview.co.uk', async () => new Response('<html>', { status: 502 }));
    await post('manchesterview.co.uk', async () => { throw new TypeError('fetch failed for vera@example.org'); });
    expect(logged()).toBe('[contact] email failed: town=greater_manchester status=502 error=unknown\n[contact] email failed: town=greater_manchester status=none error=TypeError');
  });
  it('free text never passes as an error name', () => {
    for (const n of ['vera@example.org', 'two words', '', 7, null, 'x'.repeat(61)]) logMailFailure('glasgow', 400, n);
    expect(log.mock.calls.every((c: unknown[]) => String(c[0]).endsWith('error=unknown'))).toBe(true);
  });
  it('a sent email logs nothing', async () => {
    await post('manchesterview.co.uk', async () => Response.json({ id: 'x' }));
    expect(log).not.toHaveBeenCalled();
    expect(rows[0]).toContain('sent');
  });
  it('the Worker keeps its own log lines and no per-request ones', () => {
    const cfg = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
    expect(cfg).toMatch(/"observability": \{ "enabled": true, "logs": \{ "enabled": true, "invocation_logs": false \} \}/);
  });
});
