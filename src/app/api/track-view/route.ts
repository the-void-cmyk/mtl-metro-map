import { NextRequest, NextResponse } from "next/server"
import { incrementView } from "@/lib/db"
import { isLikelyBot } from "@/lib/botFilter"

export async function POST(request: NextRequest) {
  try {
    // Crawlers and scripted POSTs are answered normally but never counted, so
    // they cannot promote a route page into the sitemap. See lib/botFilter.
    if (isLikelyBot(request)) {
      return NextResponse.json({ ok: true, counted: false })
    }

    const { fromSlug, toSlug } = await request.json()

    if (!fromSlug || !toSlug || typeof fromSlug !== "string" || typeof toSlug !== "string") {
      return NextResponse.json({ error: "Invalid input" }, { status: 400 })
    }

    // Basic sanitization
    const cleanFrom = fromSlug.replace(/[^a-z0-9-]/g, "").slice(0, 100)
    const cleanTo = toSlug.replace(/[^a-z0-9-]/g, "").slice(0, 100)

    await incrementView(cleanFrom, cleanTo)

    return NextResponse.json({ ok: true, counted: true })
  } catch {
    return NextResponse.json({ error: "Internal error" }, { status: 500 })
  }
}
