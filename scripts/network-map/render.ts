/**
 * Turns the laid-out network and placed labels into a standalone SVG.
 * Everything is computed in layout units and multiplied by `scale` on output,
 * so the same drawing renders crisply to PNG and PDF at any size.
 */
import type { MapNetwork } from "./network"
import type { Layout, Point } from "./layout"
import type { Box, PlacedLabel, Row, RowItem } from "./labels"
import { itemWidth, rowWidth, textWidth } from "./labels"

export const FONT_STACK = "'Helvetica Neue', Helvetica, Arial, sans-serif"

/** Radius of the rounded corner drawn wherever a line bends. */
export const CORNER_RADIUS = 0.45

export const THEME = {
  background: "#FCF8F2",
  ink: "#141413",
  muted: "#6E6C66",
  faint: "#B9B5AC",
  exo: "#7B5B3A",
  lineWidth: 0.2,
  stationRadius: 0.12,
  stationStroke: 0.06,
  interchangeRadius: 0.2,
  interchangeStroke: 0.065,
  labelSize: 0.33,
}

export interface ZoneMarker {
  center: Point
  /** Unit vector along the transit line, pointing from zone `from` to zone `to`. */
  along: Point
  from: string
  to: string
  /** Which side of the line the letters sit on: +1 or -1 along the normal. */
  side: number
}

export interface Block {
  box: Box
  rows: Array<{ items: RowItem[]; x: number; baseline: number; align: "start" | "middle" | "end" }>
}

export interface LegendEntry {
  symbol: "line" | "dashed" | "interchange" | "transfer" | "exo" | "zone"
  color?: string
  badge?: { label: string; textColor: string }
  text: string
}

export interface LegendLayout {
  box: Box
  entries: Array<LegendEntry & { y: number }>
  notes: Array<{ text: string; y: number; size: number; weight: "regular" | "medium" | "bold"; color: string }>
  symbolX: number
  textX: number
}

export interface RenderInput {
  net: MapNetwork
  layout: Layout
  /** Station marker centres; on a rounded bend they sit on the curve, not the vertex. */
  markerPos: Map<string, Point>
  labels: Map<string, PlacedLabel>
  zoneMarkers: ZoneMarker[]
  title: Block
  legend: LegendLayout
  view: Box
  scale: number
  lang: "en" | "fr"
  titleText: string
  description: string
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const WEIGHT: Record<string, number> = { regular: 400, medium: 500, bold: 700 }

export function zoneMarkerGeometry(m: ZoneMarker) {
  const n = { x: -m.along.y, y: m.along.x }
  const half = 0.42
  const tickA = { x: m.center.x - n.x * half, y: m.center.y - n.y * half }
  const tickB = { x: m.center.x + n.x * half, y: m.center.y + n.y * half }
  const end = m.side > 0 ? tickB : tickA
  const out = 0.3
  const r = 0.17
  const base = { x: end.x + n.x * m.side * out, y: end.y + n.y * m.side * out }
  const fromC = { x: base.x - m.along.x * 0.24, y: base.y - m.along.y * 0.24 }
  const toC = { x: base.x + m.along.x * 0.24, y: base.y + m.along.y * 0.24 }
  const around = (pts: Point[], pad: number): Box => ({
    x0: Math.min(...pts.map((p) => p.x)) - pad,
    y0: Math.min(...pts.map((p) => p.y)) - pad,
    x1: Math.max(...pts.map((p) => p.x)) + pad,
    y1: Math.max(...pts.map((p) => p.y)) + pad,
  })
  // Two boxes rather than one, so a station name can sit right next to the
  // tick on the side without letters.
  const boxes = [around([tickA, tickB], 0.05), around([fromC, toC], r)]
  return { tickA, tickB, fromC, toC, r, box: around([tickA, tickB, fromC, toC], r), boxes }
}

export function renderSvg(input: RenderInput): string {
  const { net, layout, labels, view, scale: S } = input
  const T = THEME
  const X = (x: number) => ((x - view.x0) * S).toFixed(1)
  const Y = (y: number) => ((y - view.y0) * S).toFixed(1)
  const L = (v: number) => (v * S).toFixed(2)
  const W = (view.x1 - view.x0) * S
  const H = (view.y1 - view.y0) * S
  const out: string[] = []
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W)}" height="${Math.round(H)}" viewBox="0 0 ${Math.round(W)} ${Math.round(H)}" lang="${input.lang}" role="img" aria-labelledby="map-title map-desc">`,
  )
  out.push(`<title id="map-title">${esc(input.titleText)}</title>`)
  out.push(`<desc id="map-desc">${esc(input.description)}</desc>`)
  out.push(`<rect width="100%" height="100%" fill="${T.background}"/>`)

  // Lines. A white casing under each path lets a line that crosses another
  // without an interchange (the REM over the orange line downtown) read as
  // passing over it.
  const pathD = (ids: string[]) => {
    const pts = ids.map((id) => layout.pos.get(id)!)
    return roundedPath(pts, CORNER_RADIUS, X, Y)
  }
  const order = ["green", "orange", "blue", "yellow", "rem-airport", "rem-anse-a-l-orme", "rem-deux-montagnes", "rem-trunk"]
  const paths = [...net.paths].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  out.push(`<g fill="none" stroke-linecap="round" stroke-linejoin="round">`)
  for (const p of paths) {
    const d = pathD(p.nodes)
    out.push(`<path d="${d}" stroke="${T.background}" stroke-width="${L(T.lineWidth + 0.16)}"/>`)
    if (p.opens) {
      out.push(`<path d="${d}" stroke="${p.color}" stroke-width="${L(T.lineWidth)}" stroke-dasharray="${L(0.32)} ${L(0.2)}" stroke-linecap="butt"/>`)
    } else {
      out.push(`<path d="${d}" stroke="${p.color}" stroke-width="${L(T.lineWidth)}"/>`)
    }
  }
  out.push(`</g>`)

  // Fare zone boundaries.
  out.push(`<g>`)
  for (const m of input.zoneMarkers) {
    const g = zoneMarkerGeometry(m)
    out.push(
      `<line x1="${X(g.tickA.x)}" y1="${Y(g.tickA.y)}" x2="${X(g.tickB.x)}" y2="${Y(g.tickB.y)}" stroke="${T.ink}" stroke-width="${L(0.06)}" stroke-dasharray="${L(0.09)} ${L(0.07)}"/>`,
    )
    for (const [c, letter] of [[g.fromC, m.from], [g.toC, m.to]] as const) {
      out.push(`<circle cx="${X(c.x)}" cy="${Y(c.y)}" r="${L(g.r)}" fill="${T.background}" stroke="${T.muted}" stroke-width="${L(0.035)}"/>`)
      out.push(
        `<text x="${X(c.x)}" y="${Y(c.y + 0.075)}" font-family="${FONT_STACK}" font-size="${L(0.21)}" font-weight="700" fill="${T.muted}" text-anchor="middle">${letter}</text>`,
      )
    }
  }
  out.push(`</g>`)

  // Walking transfers between two interchange stations.
  for (const t of net.transfers) {
    const a = input.markerPos.get(t.a)!
    const b = input.markerPos.get(t.b)!
    out.push(`<line x1="${X(a.x)}" y1="${Y(a.y)}" x2="${X(b.x)}" y2="${Y(b.y)}" stroke="${T.ink}" stroke-width="${L(0.25)}" stroke-linecap="round"/>`)
    out.push(`<line x1="${X(a.x)}" y1="${Y(a.y)}" x2="${X(b.x)}" y2="${Y(b.y)}" stroke="#ffffff" stroke-width="${L(0.12)}" stroke-linecap="round"/>`)
  }

  // Stations.
  out.push(`<g>`)
  for (const n of net.nodes.values()) {
    const p = input.markerPos.get(n.id)!
    const interchange = n.interchange
    if (interchange) {
      out.push(`<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="${L(T.interchangeRadius)}" fill="#ffffff" stroke="${T.ink}" stroke-width="${L(T.interchangeStroke)}"/>`)
    } else {
      const color = net.paths.find((pa) => pa.nodes.includes(n.id))!.color
      out.push(`<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="${L(T.stationRadius)}" fill="#ffffff" stroke="${color}" stroke-width="${L(T.stationStroke)}"/>`)
    }
  }
  out.push(`</g>`)

  // Station labels.
  out.push(`<g font-family="${FONT_STACK}" fill="${T.ink}">`)
  for (const lab of labels.values()) {
    lab.rows.forEach((row, i) => out.push(renderRow(row, lab.x, lab.baselines[i], lab.align, X, Y, L)))
  }
  out.push(`</g>`)

  // Title block.
  out.push(`<g font-family="${FONT_STACK}" fill="${T.ink}">`)
  for (const r of input.title.rows) out.push(renderRow({ items: r.items }, r.x, r.baseline, r.align, X, Y, L))
  out.push(`</g>`)

  // Legend.
  const lg = input.legend
  out.push(`<g font-family="${FONT_STACK}" fill="${T.ink}">`)
  out.push(
    `<rect x="${X(lg.box.x0)}" y="${Y(lg.box.y0)}" width="${L(lg.box.x1 - lg.box.x0)}" height="${L(lg.box.y1 - lg.box.y0)}" fill="#ffffff" fill-opacity="0.72" stroke="${T.faint}" stroke-width="${L(0.03)}"/>`,
  )
  for (const e of lg.entries) {
    const sx = lg.symbolX
    const cy = e.y
    const x0 = sx
    const x1 = sx + 1.1
    if (e.symbol === "line" || e.symbol === "dashed") {
      const dash = e.symbol === "dashed" ? ` stroke-dasharray="${L(0.32)} ${L(0.2)}" stroke-linecap="butt"` : ` stroke-linecap="round"`
      out.push(`<line x1="${X(x0)}" y1="${Y(cy)}" x2="${X(x1)}" y2="${Y(cy)}" stroke="${e.color}" stroke-width="${L(T.lineWidth)}"${dash}/>`)
      if (e.badge) {
        out.push(`<circle cx="${X((x0 + x1) / 2)}" cy="${Y(cy)}" r="${L(0.2)}" fill="${e.color}" stroke="${T.background}" stroke-width="${L(0.04)}"/>`)
        out.push(
          `<text x="${X((x0 + x1) / 2)}" y="${Y(cy + 0.085)}" font-size="${L(0.25)}" font-weight="700" fill="${e.badge.textColor}" text-anchor="middle">${esc(e.badge.label)}</text>`,
        )
      }
    } else if (e.symbol === "interchange") {
      out.push(`<line x1="${X(x0)}" y1="${Y(cy)}" x2="${X(x1)}" y2="${Y(cy)}" stroke="${T.faint}" stroke-width="${L(T.lineWidth)}" stroke-linecap="round"/>`)
      out.push(`<circle cx="${X((x0 + x1) / 2)}" cy="${Y(cy)}" r="${L(T.interchangeRadius)}" fill="#ffffff" stroke="${T.ink}" stroke-width="${L(T.interchangeStroke)}"/>`)
    } else if (e.symbol === "transfer") {
      out.push(`<line x1="${X(x0 + 0.2)}" y1="${Y(cy)}" x2="${X(x1 - 0.2)}" y2="${Y(cy)}" stroke="${T.ink}" stroke-width="${L(0.25)}" stroke-linecap="round"/>`)
      out.push(`<line x1="${X(x0 + 0.2)}" y1="${Y(cy)}" x2="${X(x1 - 0.2)}" y2="${Y(cy)}" stroke="#ffffff" stroke-width="${L(0.12)}" stroke-linecap="round"/>`)
      for (const cx of [x0 + 0.2, x1 - 0.2]) {
        out.push(`<circle cx="${X(cx)}" cy="${Y(cy)}" r="${L(T.interchangeRadius)}" fill="#ffffff" stroke="${T.ink}" stroke-width="${L(T.interchangeStroke)}"/>`)
      }
    } else if (e.symbol === "exo") {
      out.push(renderRow({ items: [{ kind: "exoBadge", text: "exo", size: 0.22 }] }, (x0 + x1) / 2, cy + 0.08, "middle", X, Y, L))
    } else if (e.symbol === "zone") {
      out.push(
        `<line x1="${X((x0 + x1) / 2)}" y1="${Y(cy - 0.3)}" x2="${X((x0 + x1) / 2)}" y2="${Y(cy + 0.3)}" stroke="${T.ink}" stroke-width="${L(0.06)}" stroke-dasharray="${L(0.09)} ${L(0.07)}"/>`,
      )
      for (const [dx, letter] of [[-0.27, "A"], [0.27, "B"]] as const) {
        const cx = (x0 + x1) / 2 + dx
        out.push(`<circle cx="${X(cx)}" cy="${Y(cy)}" r="${L(0.17)}" fill="${T.background}" stroke="${T.muted}" stroke-width="${L(0.035)}"/>`)
        out.push(`<text x="${X(cx)}" y="${Y(cy + 0.075)}" font-size="${L(0.21)}" font-weight="700" fill="${T.muted}" text-anchor="middle">${letter}</text>`)
      }
    }
    out.push(`<text x="${X(lg.textX)}" y="${Y(cy + 0.11)}" font-size="${L(0.3)}" font-weight="500">${esc(e.text)}</text>`)
  }
  for (const note of lg.notes) {
    out.push(
      `<text x="${X(lg.symbolX)}" y="${Y(note.y)}" font-size="${L(note.size)}" font-weight="${WEIGHT[note.weight]}" fill="${note.color}">${esc(note.text)}</text>`,
    )
  }
  out.push(`</g>`)
  out.push(`</svg>`)
  return out.join("\n")
}

function renderRow(
  row: Row,
  x: number,
  baseline: number,
  align: "start" | "middle" | "end",
  X: (v: number) => string,
  Y: (v: number) => string,
  L: (v: number) => string,
): string {
  const w = rowWidth(row)
  let cx = align === "start" ? x : align === "end" ? x - w : x - w / 2
  const parts: string[] = []
  const size = Math.max(...row.items.map((i) => i.size))
  row.items.forEach((item, i) => {
    if (i > 0) cx += 0.32 * Math.min(size, item.size)
    const iw = itemWidth(item)
    if (item.kind === "text") {
      const style = item.italic ? ` font-style="italic"` : ""
      const fill = item.color ? ` fill="${item.color}"` : ""
      parts.push(`<text x="${X(cx)}" y="${Y(baseline)}" font-size="${L(item.size)}" font-weight="${WEIGHT[item.weight]}"${style}${fill}>${esc(item.text)}</text>`)
    } else if (item.kind === "lineBadge") {
      const r = item.size * 0.59
      const cy = baseline - size * 0.36
      parts.push(`<circle cx="${X(cx + iw / 2)}" cy="${Y(cy)}" r="${L(r)}" fill="${item.color}"/>`)
      parts.push(
        `<text x="${X(cx + iw / 2)}" y="${Y(cy + item.size * 0.36)}" font-size="${L(item.size)}" font-weight="700" fill="${item.textColor}" text-anchor="middle">${esc(item.label)}</text>`,
      )
    } else {
      const h = item.size * 1.5
      const cy = baseline - size * 0.36
      parts.push(
        `<rect x="${X(cx)}" y="${Y(cy - h / 2)}" width="${L(iw)}" height="${L(h)}" rx="${L(h / 2)}" fill="${THEME.exo}"/>`,
      )
      parts.push(
        `<text x="${X(cx + iw / 2)}" y="${Y(cy + item.size * 0.36)}" font-size="${L(item.size)}" font-weight="700" fill="#ffffff" text-anchor="middle">${esc(item.text)}</text>`,
      )
    }
    cx += iw
  })
  return parts.join("")
}

/**
 * The drawn shape of a line as a polyline: straight between stations, with
 * each bend replaced by points sampled along its rounded corner. Used for
 * collision tests so they match what is actually drawn.
 */
export function roundedPolyline(pts: Point[], radius: number): Point[] {
  if (pts.length < 3) return pts.slice()
  const out: Point[] = [pts[0]]
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]
    const a = pts[i - 1]
    const b = pts[i + 1]
    const la = Math.hypot(p.x - a.x, p.y - a.y)
    const lb = Math.hypot(b.x - p.x, b.y - p.y)
    const ua = { x: (p.x - a.x) / la, y: (p.y - a.y) / la }
    const ub = { x: (b.x - p.x) / lb, y: (b.y - p.y) / lb }
    if (Math.abs(ua.x * ub.y - ua.y * ub.x) < 1e-3) {
      out.push(p)
      continue
    }
    const r = Math.min(radius, la / 2.2, lb / 2.2)
    const s = { x: p.x - ua.x * r, y: p.y - ua.y * r }
    const e = { x: p.x + ub.x * r, y: p.y + ub.y * r }
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const u = 1 - t
      out.push({ x: u * u * s.x + 2 * u * t * p.x + t * t * e.x, y: u * u * s.y + 2 * u * t * p.y + t * t * e.y })
    }
  }
  out.push(pts[pts.length - 1])
  return out
}

/** Polyline with rounded corners at every bend, as transit maps draw them. */
function roundedPath(pts: Point[], radius: number, X: (v: number) => string, Y: (v: number) => string): string {
  if (pts.length < 2) return ""
  let d = `M${X(pts[0].x)},${Y(pts[0].y)}`
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]
    const a = pts[i - 1]
    const b = pts[i + 1]
    const la = Math.hypot(p.x - a.x, p.y - a.y)
    const lb = Math.hypot(b.x - p.x, b.y - p.y)
    const ua = { x: (p.x - a.x) / la, y: (p.y - a.y) / la }
    const ub = { x: (b.x - p.x) / lb, y: (b.y - p.y) / lb }
    const turn = Math.abs(ua.x * ub.y - ua.y * ub.x)
    if (turn < 1e-3) {
      d += `L${X(p.x)},${Y(p.y)}`
      continue
    }
    const r = Math.min(radius, la / 2.2, lb / 2.2)
    const s = { x: p.x - ua.x * r, y: p.y - ua.y * r }
    const e = { x: p.x + ub.x * r, y: p.y + ub.y * r }
    d += `L${X(s.x)},${Y(s.y)}Q${X(p.x)},${Y(p.y)} ${X(e.x)},${Y(e.y)}`
  }
  const last = pts[pts.length - 1]
  d += `L${X(last.x)},${Y(last.y)}`
  return d
}

export function measureText(text: string, size: number, weight: "regular" | "medium" | "bold"): number {
  return textWidth(text, size, weight)
}
