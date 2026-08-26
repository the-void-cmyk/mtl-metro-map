import { NextRequest, NextResponse } from "next/server"
import { promoteToSitemap, getSitemapEntries } from "@/lib/db"
import { isRouteEntryAllowed } from "@/lib/routeSitemap"

/**
 * Promotion gate for auto-generated /route/ pages.
 *
 * These numbers exist because the old gate (5 raw views, no day spread, no bot
 * filtering) published 722 route slugs. Google crawled them, judged them
 * near-duplicate and moved ~700 pages to "crawled, currently not indexed".
 *
 * A view now only counts after 10s of visible dwell from a non-bot client
 * (see components/ViewTracker and lib/botFilter), so these are humans who
 * actually read the page, spread over separate days.
 */
const THRESHOLD = 15
const MIN_DISTINCT_DAYS = 3

// Hard ceiling on auto-generated route pages in the sitemap. Thin pages are a
// volume problem: past a point Google stops trusting the whole set, so the
// corpus is capped rather than allowed to creep back up.
const MAX_ROUTE_ENTRIES = 600

export async function GET(request: NextRequest) {
  // Verify cron secret in production
  const authHeader = request.headers.get("authorization")
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const entries = await getSitemapEntries()
  // Count what we actually submit, not what the table holds, so the pruned
  // backlog does not permanently pin us at the cap.
  const routeCount = entries.filter((e) => e.type === "route" && isRouteEntryAllowed(e)).length

  if (routeCount >= MAX_ROUTE_ENTRIES) {
    return NextResponse.json({
      ok: true,
      promoted: 0,
      skipped: "at capacity",
      routeCount,
      cap: MAX_ROUTE_ENTRIES,
      timestamp: new Date().toISOString(),
    })
  }

  const promoted = await promoteToSitemap(THRESHOLD, MIN_DISTINCT_DAYS)

  return NextResponse.json({
    ok: true,
    promoted,
    threshold: THRESHOLD,
    minDistinctDays: MIN_DISTINCT_DAYS,
    routeCount: routeCount + promoted,
    cap: MAX_ROUTE_ENTRIES,
    timestamp: new Date().toISOString(),
  })
}
