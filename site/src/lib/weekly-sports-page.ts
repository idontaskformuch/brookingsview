/** The route side of lib/weekly-sports.ts: SiteConfig.weeklySports -> pages/sports/[team].astro. */
import { siteConfig } from './site-config';
import { weeklyOpen, weeklySportsHtml, weeklySportsList } from './weekly-sports';
import type { HubPage } from './sports-hub-page';

export const weeklySportPaths = (): { params: { team: string }; props: { weeklySport: string } }[] =>
  (siteConfig.weeklySports ?? []).map((p) => ({ params: { team: p.slug }, props: { weeklySport: p.slug } }));

export const weeklySportsListHtml = (): string => weeklySportsList(siteConfig.weeklySports ?? []);

export function weeklySportPage(slug: string): HubPage {
  const page = siteConfig.weeklySports!.find((p) => p.slug === slug)!;
  return { title: page.h1, h1: page.h1, meta: null, noindex: !weeklyOpen(page), description: page.description, html: weeklySportsHtml(page), aboutHtml: '', sources: [page.source] };
}
