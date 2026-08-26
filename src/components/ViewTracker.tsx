"use client"

import { useEffect } from "react"

interface ViewTrackerProps {
  fromSlug: string
  toSlug: string
}

// A view only counts once the tab has been visible for this long. Crawlers,
// prefetches and instant bounces never reach it, so the counter measures
// people who actually read the page.
const DWELL_MS = 10_000

export default function ViewTracker({ fromSlug, toSlug }: ViewTrackerProps) {
  useEffect(() => {
    // Headless automation identifies itself here; skip it outright.
    if (typeof navigator !== "undefined" && navigator.webdriver) return

    const key = `rv:${fromSlug}:${toSlug}`

    // One count per route per browser session, so reloads and back-navigation
    // cannot inflate a single person into a promotion-worthy signal.
    try {
      if (sessionStorage.getItem(key)) return
    } catch {
      // Private mode or blocked storage: fall through and count once.
    }

    let timer: ReturnType<typeof setTimeout> | undefined

    const send = () => {
      try {
        sessionStorage.setItem(key, "1")
      } catch {
        // Non-fatal: worst case this view is counted again next navigation.
      }
      fetch("/api/track-view", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fromSlug, toSlug }),
      }).catch(() => {
        // Silent fail - view tracking is non-critical
      })
    }

    const start = () => {
      if (timer) return
      timer = setTimeout(send, DWELL_MS)
    }

    const stop = () => {
      if (timer) {
        clearTimeout(timer)
        timer = undefined
      }
    }

    const onVisibility = () => {
      if (document.visibilityState === "visible") start()
      else stop()
    }

    onVisibility()
    document.addEventListener("visibilitychange", onVisibility)

    return () => {
      stop()
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [fromSlug, toSlug])

  return null
}
