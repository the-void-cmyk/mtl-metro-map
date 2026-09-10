import keepList from "../../data/route-sitemap-keep.json"

/**
 * Quality filter for auto-generated /route/ pages in the sitemap.
 *
 * Background: the old promotion gate (5 raw views, no bot filtering) published
 * 722 route slugs. Google crawled them, judged the set near-duplicate and moved
 * ~700 pages into "crawled, currently not indexed" in early August 2026.
 *
 * data/route-sitemap-keep.json is the 326 of those 722 slugs that earned at
 * least 10 Search Console impressions (EN and FR combined) over the 90 days to
 * 2026-08-24. Everything else is dropped from the sitemap.
 *
 * Dropping is not deleting: those pages stay live, linked and crawlable. We
 * simply stop submitting pages Google has already looked at and declined, so
 * crawl budget goes to the ones that rank.
 *
 * Entries promoted after the cutoff passed the new stricter gate (dwell-gated,
 * bot-filtered views spread over distinct days), so they are trusted without
 * needing to appear in the list.
 *
 * The cutoff is the moment the new gate went LIVE, not the day it was written.
 * This commit sat unshipped for two weeks while the old bot-driven gate kept
 * running, and it promoted another 111 slugs (833 route URLs live vs the 722 in
 * the snapshot, none of the 111 in the keep list). Dating the cutoff to the
 * authoring day would have trusted all of them on an assumption that was not
 * yet true, waving through exactly the thin pages this filter exists to stop.
 * If this ever ships late again, move the cutoff to the deploy date.
 */
const PRUNE_CUTOFF = "2026-09-10T16:09:41.000Z"

const keep = new Set(keepList as string[])

function slugFromUrl(url: string): string {
  return url.replace(/^\/route\//, "")
}

export function isRouteEntryAllowed(entry: { url: string; addedAt: string }): boolean {
  if (keep.has(slugFromUrl(entry.url))) return true
  return entry.addedAt > PRUNE_CUTOFF
}

export const keepListSize = keep.size
