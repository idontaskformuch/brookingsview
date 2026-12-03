/**
 * IAB ads.txt: a seller record only for a town with siteConfig.ads.enabled and a client id (owner 3 dec (10), C: off in
 * all four towns). The record declares a seller relationship for that one AdSense account, so it is never a static file
 * under public/. Everywhere else the placeholder body is removed after the build (astro.config.mjs), so the host answers
 * a real 404, and the build fails if a seller record is in dist/ while ads are off (lib/ad-code-check.mjs).
 */
import type { APIRoute } from 'astro';
import { siteConfig } from '../lib/site-config';

export const GET: APIRoute = () => {
  const client = siteConfig.ads.enabled ? siteConfig.ads.client : undefined;
  if (!client) return new Response('Not found', { status: 404 });
  return new Response(`google.com, ${client.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0
`, {
    headers: { 'Content-Type': 'text/plain' },
  });
};
