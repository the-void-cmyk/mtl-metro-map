import { createClient, type Client } from '@libsql/client'

let client: Client | null = null

function getClient(): Client {
  if (!client) {
    // Trim to guard against stray whitespace/newlines in the env vars
    // (a trailing newline makes the URL invalid and crashes createClient).
    const url = process.env.TURSO_DATABASE_URL?.trim()
    const authToken = process.env.TURSO_AUTH_TOKEN?.trim()

    if (url) {
      // Production: Turso hosted database
      client = createClient({ url, authToken })
    } else {
      // Development: local SQLite file
      client = createClient({ url: 'file:db/metro.db' })
    }
  }
  return client
}

// Initialize tables on first use
let initialized = false

async function ensureInitialized(): Promise<void> {
  if (initialized) return
  const db = getClient()

  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS route_views (
      from_slug TEXT NOT NULL,
      to_slug TEXT NOT NULL,
      view_count INTEGER DEFAULT 0,
      first_viewed_at TEXT NOT NULL,
      last_viewed_at TEXT NOT NULL,
      in_sitemap INTEGER DEFAULT 0,
      promoted_at TEXT,
      distinct_days INTEGER DEFAULT 0,
      last_view_date TEXT,
      PRIMARY KEY (from_slug, to_slug)
    );

    CREATE TABLE IF NOT EXISTS popular_routes (
      station_slug TEXT PRIMARY KEY,
      routes TEXT NOT NULL,
      computed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sitemap_entries (
      url TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      added_at TEXT NOT NULL,
      last_modified TEXT NOT NULL,
      priority REAL DEFAULT 0.5
    );

    CREATE INDEX IF NOT EXISTS idx_route_views_count
      ON route_views(view_count DESC);

    CREATE INDEX IF NOT EXISTS idx_route_views_sitemap
      ON route_views(in_sitemap, view_count DESC);

    CREATE INDEX IF NOT EXISTS idx_route_views_from
      ON route_views(from_slug, view_count DESC);

    CREATE TABLE IF NOT EXISTS service_status (
      line_id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'normal',
      message TEXT,
      message_fr TEXT,
      source TEXT,
      updated_at TEXT NOT NULL
    );
  `)

  // Migration for databases created before day-spread tracking existed.
  // SQLite has no "ADD COLUMN IF NOT EXISTS", so tolerate the duplicate error.
  for (const column of [
    'distinct_days INTEGER DEFAULT 0',
    'last_view_date TEXT',
  ]) {
    try {
      await db.execute(`ALTER TABLE route_views ADD COLUMN ${column}`)
    } catch {
      // Column already present.
    }
  }

  initialized = true
}

// View tracking
export async function incrementView(fromSlug: string, toSlug: string): Promise<void> {
  await ensureInitialized()
  const db = getClient()
  const now = new Date().toISOString()

  const today = now.slice(0, 10)

  // distinct_days only advances the first time a route is seen on a given day,
  // so a burst of hits from one source cannot look like sustained demand.
  await db.execute({
    sql: `INSERT INTO route_views (from_slug, to_slug, view_count, first_viewed_at, last_viewed_at, distinct_days, last_view_date)
          VALUES (?, ?, 1, ?, ?, 1, ?)
          ON CONFLICT(from_slug, to_slug) DO UPDATE SET
            view_count = view_count + 1,
            last_viewed_at = ?,
            distinct_days = distinct_days + (
              CASE WHEN last_view_date IS NULL OR last_view_date <> ? THEN 1 ELSE 0 END
            ),
            last_view_date = ?`,
    args: [fromSlug, toSlug, now, now, today, now, today, today],
  })
}

// Get view count for a route
export async function getViewCount(fromSlug: string, toSlug: string): Promise<number> {
  await ensureInitialized()
  const db = getClient()
  const result = await db.execute({
    sql: 'SELECT view_count FROM route_views WHERE from_slug = ? AND to_slug = ?',
    args: [fromSlug, toSlug],
  })
  return (result.rows[0]?.view_count as number) ?? 0
}

// Get popular routes from a station
export async function getPopularRoutes(stationSlug: string): Promise<Array<{ toSlug: string; toName: string; views: number }>> {
  await ensureInitialized()
  const db = getClient()
  const result = await db.execute({
    sql: 'SELECT routes FROM popular_routes WHERE station_slug = ?',
    args: [stationSlug],
  })

  if (!result.rows[0]) return []
  return JSON.parse(result.rows[0].routes as string)
}

// Get all sitemap entries
export async function getSitemapEntries(): Promise<Array<{ url: string; type: string; addedAt: string; lastModified: string; priority: number }>> {
  await ensureInitialized()
  const db = getClient()
  const result = await db.execute(
    'SELECT url, type, added_at as addedAt, last_modified as lastModified, priority FROM sitemap_entries ORDER BY priority DESC'
  )
  return result.rows as unknown as Array<{ url: string; type: string; addedAt: string; lastModified: string; priority: number }>
}

/**
 * Promote routes into the sitemap (daily cron).
 *
 * Requires both a view count and a spread across distinct days. The count alone
 * was promoting anything a crawler swept, which is what filled the sitemap with
 * thin pages Google then refused to index.
 */
export async function promoteToSitemap(threshold: number, minDistinctDays = 1): Promise<number> {
  await ensureInitialized()
  const db = getClient()
  const now = new Date().toISOString()

  const qualifying = await db.execute({
    sql: 'SELECT from_slug, to_slug FROM route_views WHERE view_count >= ? AND distinct_days >= ? AND in_sitemap = 0',
    args: [threshold, minDistinctDays],
  })

  if (qualifying.rows.length === 0) return 0

  const transaction = qualifying.rows.map((route) => [
    {
      sql: `INSERT OR IGNORE INTO sitemap_entries (url, type, added_at, last_modified, priority)
            VALUES (?, 'route', ?, ?, 0.6)`,
      args: [`/route/${route.from_slug}-to-${route.to_slug}`, now, now],
    },
    {
      sql: 'UPDATE route_views SET in_sitemap = 1, promoted_at = ? WHERE from_slug = ? AND to_slug = ?',
      args: [now, route.from_slug as string, route.to_slug as string],
    },
  ]).flat()

  await db.batch(transaction)
  return qualifying.rows.length
}

/**
 * Remove route pages from the sitemap, keeping only the slugs passed in.
 *
 * This does not delete or noindex anything: the pages stay live, linked and
 * crawlable. It only stops us actively submitting pages Google has already
 * looked at and declined, so crawl budget goes to the pages that do rank.
 *
 * Reversible: route_views keeps every row and its counters, so a demoted route
 * is re-promoted by the normal cron as soon as it earns the thresholds again.
 * Pass dryRun to see what would go without touching anything.
 */
export async function demoteFromSitemap(
  keepSlugs: string[],
  { dryRun = false }: { dryRun?: boolean } = {}
): Promise<{ kept: number; removed: number; removedUrls: string[] }> {
  await ensureInitialized()
  const db = getClient()

  const keep = new Set(keepSlugs.map((s) => (s.startsWith('/route/') ? s : `/route/${s}`)))

  const existing = await db.execute(
    "SELECT url FROM sitemap_entries WHERE type = 'route'"
  )
  const urls = existing.rows.map((r) => r.url as string)
  const removedUrls = urls.filter((u) => !keep.has(u))

  if (dryRun || removedUrls.length === 0) {
    return { kept: urls.length - removedUrls.length, removed: removedUrls.length, removedUrls }
  }

  // Chunked so a large prune stays well inside statement limits.
  const CHUNK = 200
  for (let i = 0; i < removedUrls.length; i += CHUNK) {
    const slice = removedUrls.slice(i, i + CHUNK)
    const placeholders = slice.map(() => '?').join(',')
    await db.batch([
      {
        sql: `DELETE FROM sitemap_entries WHERE url IN (${placeholders})`,
        args: slice,
      },
      {
        // Clear the flag so these routes are eligible for promotion again if
        // real demand shows up later.
        sql: `UPDATE route_views SET in_sitemap = 0, promoted_at = NULL
              WHERE '/route/' || from_slug || '-to-' || to_slug IN (${placeholders})`,
        args: slice,
      },
    ])
  }

  return { kept: urls.length - removedUrls.length, removed: removedUrls.length, removedUrls }
}

// Service status
export interface ServiceStatusRow {
  lineId: string
  status: 'normal' | 'delayed' | 'interrupted' | 'planned'
  message: string | null
  messageFr: string | null
  source: string | null
  updatedAt: string
}

export async function getServiceStatus(): Promise<ServiceStatusRow[]> {
  await ensureInitialized()
  const db = getClient()
  const result = await db.execute(
    'SELECT line_id as lineId, status, message, message_fr as messageFr, source, updated_at as updatedAt FROM service_status ORDER BY line_id'
  )
  return result.rows as unknown as ServiceStatusRow[]
}

export async function upsertServiceStatus(
  lineId: string,
  status: string,
  message: string | null,
  messageFr: string | null,
  source: string | null
): Promise<void> {
  await ensureInitialized()
  const db = getClient()
  const now = new Date().toISOString()

  await db.execute({
    sql: `INSERT INTO service_status (line_id, status, message, message_fr, source, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(line_id) DO UPDATE SET
            status = ?, message = ?, message_fr = ?, source = ?, updated_at = ?`,
    args: [lineId, status, message, messageFr, source, now, status, message, messageFr, source, now],
  })
}

export async function clearServiceStatus(): Promise<void> {
  await ensureInitialized()
  const db = getClient()
  await db.execute('DELETE FROM service_status')
}

// Update popular routes for a station (used by weekly cron)
export async function updatePopularRoutes(stationSlug: string, limit: number = 10): Promise<void> {
  await ensureInitialized()
  const db = getClient()
  const now = new Date().toISOString()

  const popular = await db.execute({
    sql: 'SELECT to_slug as toSlug, view_count as views FROM route_views WHERE from_slug = ? ORDER BY view_count DESC LIMIT ?',
    args: [stationSlug, limit],
  })

  const routesJson = JSON.stringify(popular.rows)

  await db.execute({
    sql: `INSERT INTO popular_routes (station_slug, routes, computed_at)
          VALUES (?, ?, ?)
          ON CONFLICT(station_slug) DO UPDATE SET
            routes = ?,
            computed_at = ?`,
    args: [stationSlug, routesJson, now, routesJson, now],
  })
}
