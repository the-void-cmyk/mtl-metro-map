import type { NextRequest } from "next/server"

/**
 * Traffic filtering for the route-view counter.
 *
 * The counter decides which /route/ pages get promoted into the sitemap, so
 * anything that inflates it eventually publishes a page Google has to judge.
 * Between crawlers, headless scrapers and the old viewport prefetching, the
 * counter was measuring machines rather than demand, which is how ~700 thin
 * route pages ended up submitted and then dropped as "crawled, not indexed".
 */

// Matched against a lowercased user-agent. Deliberately broad: a missed human
// view costs nothing (the page still exists), a counted bot view costs an
// indexation slot.
const BOT_PATTERNS = [
  "bot", "crawl", "spider", "slurp", "scrap", "fetcher", "monitor", "preview",
  "headless", "phantom", "puppeteer", "playwright", "selenium", "webdriver",
  "curl", "wget", "python", "java/", "go-http", "okhttp", "axios", "node-fetch",
  "libwww", "httpclient", "lighthouse", "pagespeed", "gtmetrix", "pingdom",
  "ahrefs", "semrush", "mj12", "dotbot", "dataforseo", "petal", "blex",
  "seznam", "bytespider", "imagesift", "amazonbot", "applebot",
]

export function isLikelyBot(request: NextRequest): boolean {
  const ua = (request.headers.get("user-agent") ?? "").toLowerCase()

  // No UA at all is a script, not a browser.
  if (!ua) return true
  if (BOT_PATTERNS.some((p) => ua.includes(p))) return true

  // A real ViewTracker call is a same-origin fetch from our own page. Browsers
  // set these automatically and they cannot be spoofed from a normal page, so a
  // bare POST from a script fails here even with a copied user-agent.
  const site = request.headers.get("sec-fetch-site")
  const mode = request.headers.get("sec-fetch-mode")
  if (site && site !== "same-origin") return true
  if (mode && mode !== "cors") return true

  return false
}
