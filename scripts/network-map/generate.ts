/**
 * Generates the static Montreal metro and REM map in English and French:
 * an SVG, a large PNG for print and image search, a smaller PNG for the page,
 * and a tabloid PDF, all written to public/maps/.
 *
 * Run: npm run generate:map   (requires rsvg-convert, e.g. brew install librsvg)
 *
 * The drawing is generated from data/*.json (see network.ts for the REM
 * exceptions), so re-run this after changing stations or lines.
 */
import { execFileSync } from "child_process"
import { mkdirSync, statSync, writeFileSync } from "fs"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { buildNetwork, REM_NOTES } from "./network"
import type { LineKey, MapNetwork } from "./network"
import { computeLayout, proximityReport } from "./layout"
import type { Layout, Point } from "./layout"
import { placeLabels, textWidth } from "./labels"
import type { Box, LabelOption, LabelRequest, Obstacles, Row, RowItem } from "./labels"
import { CORNER_RADIUS, renderSvg, roundedPolyline, THEME, zoneMarkerGeometry } from "./render"
import type { Block, LegendEntry, LegendLayout, ZoneMarker } from "./render"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const OUT_DIR = resolve(ROOT, "public/maps")
/** Read by the map page, so it always points at the files generated last. */
const MANIFEST = resolve(ROOT, "src/lib/network-map-assets.json")
const RSVG = process.env.RSVG_CONVERT ?? "rsvg-convert"

/** Pixels per layout unit in the full-size PNG and SVG. */
const SCALE = 72
const DISPLAY_WIDTH = 1600

const LINE_NUMBERS: Partial<Record<LineKey, string>> = { green: "1", orange: "2", yellow: "4", blue: "5" }

interface Strings {
  file: string
  title: string
  subtitle: string
  description: string
  opens: string
  lines: Record<"green" | "orange" | "yellow" | "blue", string>
  rem: string
  remAirport: string
  interchange: string
  transfer: string
  exo: string
  zones: string
  zonesDetail: string
  schematic: string
  site: string
}

/** Month and year of generation, as each language writes it ("November 2026", "novembre 2026"). */
function monthYear(lang: "en" | "fr", date: Date): string {
  return new Intl.DateTimeFormat(lang === "fr" ? "fr-CA" : "en-CA", { month: "long", year: "numeric", timeZone: "America/Toronto" }).format(date)
}

function strings(lang: "en" | "fr", date: Date): Strings {
  const year = date.getFullYear()
  const when = monthYear(lang, date)
  if (lang === "fr") {
    return {
      file: `carte-metro-montreal-${year}`,
      title: "Carte du m\u00e9tro de Montr\u00e9al",
      subtitle: `M\u00e9tro de la STM et REM, ${when}`,
      description:
        "Plan sch\u00e9matique du m\u00e9tro de Montr\u00e9al (lignes verte, orange, jaune et bleue de la STM) et du REM, avec toutes les stations, les correspondances, les liens avec les trains de banlieue exo et les limites des zones tarifaires. L\u2019antenne de l\u2019a\u00e9roport du REM est en pointill\u00e9 parce qu\u2019elle ouvrira en 2027.",
      opens: "Ouverture en 2027",
      lines: { green: "Ligne verte", orange: "Ligne orange", yellow: "Ligne jaune", blue: "Ligne bleue" },
      rem: "REM, train l\u00e9ger",
      remAirport: "Antenne de l\u2019a\u00e9roport du REM, ouverture en 2027",
      interchange: "Station de correspondance",
      transfer: "Correspondance \u00e0 pied entre deux stations",
      exo: "Correspondance avec les trains exo (num\u00e9ros de ligne)",
      zones: "Limite de zone tarifaire",
      zonesDetail: "La zone A couvre Montr\u00e9al, la zone B Laval et l\u2019agglom\u00e9ration de Longueuil, et la zone C les couronnes.",
      schematic: `Ce plan sch\u00e9matique n\u2019est pas \u00e0 l\u2019\u00e9chelle et a \u00e9t\u00e9 mis \u00e0 jour en ${when}.`,
      site: "MTL Metro \u00b7 mtlmetromap.com",
    }
  }
  return {
    file: `montreal-metro-map-${year}`,
    title: "Montreal Metro Map",
    subtitle: `STM metro and REM light rail, ${when}`,
    description:
      "Schematic map of the Montreal metro (STM green, orange, yellow and blue lines) and the REM light rail, with every station, interchanges, exo commuter train connections and fare zone boundaries. The REM airport branch is shown dashed because it opens in 2027.",
    opens: "Opens 2027",
    lines: { green: "Green Line", orange: "Orange Line", yellow: "Yellow Line", blue: "Blue Line" },
    rem: "REM light rail",
    remAirport: "REM airport branch, opens 2027",
    interchange: "Interchange station",
    transfer: "Walking transfer between stations",
    exo: "Connection to exo commuter trains (line numbers)",
    zones: "Fare zone boundary",
    zonesDetail: "Zone A is Montr\u00e9al, zone B is Laval and the Longueuil area, and zone C covers the outer suburbs.",
    schematic: `This schematic map is not drawn to scale and was updated in ${when}.`,
    site: "MTL Metro \u00b7 mtlmetromap.com",
  }
}

// Where the real geography leaves the choice open, these fix the directions in
// which the three western REM branches leave Bois-Franc, so they fan out
// instead of overlapping: Deux-Montagnes up, Anse-à-l'Orme west, airport down.
const LAYOUT_HINTS: Record<string, number> = {
  "bois-franc>sunnybrooke": 3,
  "bois-franc>des-sources": 4,
  "bois-franc>marie-curie": 5,
}

function lineColor(net: MapNetwork, key: LineKey): string {
  return net.paths.find((p) => p.line === key)!.color
}

/** Splits a station name at hyphens, dashes and spaces into 1, 2 or 3 rows. */
function wrapOptions(name: string): Array<{ rows: string[]; penalty: number }> {
  const parts: string[] = []
  let cur = ""
  for (const ch of name) {
    cur += ch
    if (ch === "-" || ch === "–" || ch === " ") {
      parts.push(cur)
      cur = ""
    }
  }
  if (cur) parts.push(cur)
  const clean = (s: string) => s.replace(/ $/, "")
  const out: Array<{ rows: string[]; penalty: number }> = [{ rows: [name], penalty: 0 }]
  if (parts.length >= 2) {
    for (let i = 1; i < parts.length; i++) {
      const a = clean(parts.slice(0, i).join(""))
      const b = parts.slice(i).join("")
      // Never leave a one- or two-letter fragment alone on a row.
      if (a.replace(/[-–]$/, "").length < 3 || b.length < 3) continue
      // Short names look broken when wrapped, so they only wrap as a last resort.
      out.push({ rows: [a, b], penalty: name.length <= 13 ? 1.6 : 0.45 })
    }
  }
  if (parts.length >= 3) {
    for (let i = 1; i < parts.length - 1; i++) {
      for (let j = i + 1; j < parts.length; j++) {
        const rows = [clean(parts.slice(0, i).join("")), clean(parts.slice(i, j).join("")), parts.slice(j).join("")]
        if (rows.some((r) => r.replace(/[-–]$/, "").length < 3)) continue
        out.push({ rows, penalty: 1.1 })
      }
    }
  }
  return out
}

function buildLabelRequests(net: MapNetwork, layout: Layout, markerPos: Map<string, Point>, s: Strings): LabelRequest[] {
  const dirs = new Map<string, number[]>()
  const neighbours = new Map<string, Set<string>>()
  const push = (id: string, d: number) => {
    if (!dirs.has(id)) dirs.set(id, [])
    dirs.get(id)!.push(d)
  }
  for (const e of layout.edges) {
    push(e.u, e.dir)
    push(e.v, (e.dir + 4) % 8)
    if (!neighbours.has(e.u)) neighbours.set(e.u, new Set())
    if (!neighbours.has(e.v)) neighbours.set(e.v, new Set())
    neighbours.get(e.u)!.add(e.v)
    neighbours.get(e.v)!.add(e.u)
  }
  for (const t of net.transfers) {
    const a = layout.pos.get(t.a)!
    const b = layout.pos.get(t.b)!
    const k = ((Math.round(Math.atan2(-(b.y - a.y), b.x - a.x) / (Math.PI / 4)) % 8) + 8) % 8
    push(t.a, k)
    push(t.b, (k + 4) % 8)
  }

  const size = THEME.labelSize
  const requests: LabelRequest[] = []
  for (const n of net.nodes.values()) {
    const interchange = n.interchange
    const terminus = net.termini.has(n.id) || net.paths.some((p) => p.line !== "rem" && (p.nodes[0] === n.id || p.nodes[p.nodes.length - 1] === n.id))
    const weight = interchange || terminus ? "bold" : "medium"
    const badges: RowItem[] = []
    for (const p of net.paths) {
      const num = LINE_NUMBERS[p.line]
      if (!num) continue
      if (p.nodes[0] === n.id || p.nodes[p.nodes.length - 1] === n.id) {
        badges.push({ kind: "lineBadge", label: num, color: p.color, textColor: p.line === "yellow" ? THEME.ink : "#ffffff", size: size * 0.82 })
      }
    }
    const exo: RowItem | null = n.exo.length ? { kind: "exoBadge", text: `exo ${n.exo.join("·")}`, size: size * 0.7 } : null
    const textItem = (t: string): RowItem =>
      n.unopened ? { kind: "text", text: t, size, weight, italic: true, color: THEME.muted } : { kind: "text", text: t, size, weight }

    const options: LabelOption[] = []
    for (const wrap of wrapOptions(n.name)) {
      const rows: Row[] = wrap.rows.map((t, i) => ({ items: i === 0 ? [...badges, textItem(t)] : [textItem(t)] }))
      if (n.id === "yul-aeroport-de-montreal") {
        rows.push({ items: [{ kind: "text", text: s.opens, size: size * 0.9, weight: "bold", italic: true, color: lineColor(net, "rem") }] })
      }
      if (exo) {
        const inline = rows.map((r) => ({ items: [...r.items] }))
        inline[inline.length - 1].items.push(exo)
        options.push({ rows: inline, penalty: wrap.penalty })
        options.push({ rows: [...rows, { items: [exo] }], penalty: wrap.penalty + 0.3 })
      } else {
        options.push({ rows, penalty: wrap.penalty })
      }
    }
    requests.push({
      id: n.id,
      anchor: markerPos.get(n.id)!,
      radius: interchange ? THEME.interchangeRadius + THEME.interchangeStroke / 2 : THEME.stationRadius + THEME.stationStroke / 2,
      lineDirs: dirs.get(n.id) ?? [],
      options,
      neighbours: [...(neighbours.get(n.id) ?? [])],
    })
  }
  return requests
}

/**
 * Lines are drawn with rounded corners, so at a bend the line passes slightly
 * inside the vertex. Markers for stations that sit on a bend move onto the
 * curve so they stay centred on the line.
 */
function computeMarkerPositions(net: MapNetwork, layout: Layout, radius: number): Map<string, Point> {
  const out = new Map(layout.pos)
  for (const n of net.nodes.values()) {
    const onPaths = net.paths.filter((p) => p.nodes.includes(n.id))
    if (onPaths.length !== 1) continue
    const p = onPaths[0]
    const i = p.nodes.indexOf(n.id)
    if (i === 0 || i === p.nodes.length - 1) continue
    const a = layout.pos.get(p.nodes[i - 1])!
    const v = layout.pos.get(n.id)!
    const b = layout.pos.get(p.nodes[i + 1])!
    const la = Math.hypot(v.x - a.x, v.y - a.y)
    const lb = Math.hypot(b.x - v.x, b.y - v.y)
    const ua = { x: (v.x - a.x) / la, y: (v.y - a.y) / la }
    const ub = { x: (b.x - v.x) / lb, y: (b.y - v.y) / lb }
    if (Math.abs(ua.x * ub.y - ua.y * ub.x) < 1e-3) continue
    const r = Math.min(radius, la / 2.2, lb / 2.2)
    const s = { x: v.x - ua.x * r, y: v.y - ua.y * r }
    const e = { x: v.x + ub.x * r, y: v.y + ub.y * r }
    out.set(n.id, { x: (s.x + 2 * v.x + e.x) / 4, y: (s.y + 2 * v.y + e.y) / 4 })
  }
  return out
}

function hitsObstacles(box: Box, segs: Obstacles["segments"], circles: Obstacles["circles"], segPad: number, circlePad: number): number {
  let hits = 0
  for (const s of segs) {
    const minX = Math.min(s.a.x, s.b.x) - segPad
    const maxX = Math.max(s.a.x, s.b.x) + segPad
    const minY = Math.min(s.a.y, s.b.y) - segPad
    const maxY = Math.max(s.a.y, s.b.y) + segPad
    if (maxX < box.x0 || minX > box.x1 || maxY < box.y0 || minY > box.y1) continue
    // Sample the segment; boxes here are large relative to the padding.
    for (let t = 0; t <= 1; t += 0.05) {
      const x = s.a.x + (s.b.x - s.a.x) * t
      const y = s.a.y + (s.b.y - s.a.y) * t
      if (x > box.x0 - segPad && x < box.x1 + segPad && y > box.y0 - segPad && y < box.y1 + segPad) {
        hits++
        break
      }
    }
  }
  for (const c of circles) {
    if (c.c.x > box.x0 - circlePad && c.c.x < box.x1 + circlePad && c.c.y > box.y0 - circlePad && c.c.y < box.y1 + circlePad) hits++
  }
  return hits
}

/** Finds the free spot for a w×h block closest to one of the preferred corners. */
function placeBlock(w: number, h: number, bounds: Box, obs: Obstacles, corners: Array<"tl" | "tr" | "bl" | "br">, taken: Box[]): Box {
  let best: Box | null = null
  let bestScore = Infinity
  corners.forEach((corner, rank) => {
    for (let dx = 0; dx <= bounds.x1 - bounds.x0 - w; dx += 0.25) {
      for (let dy = 0; dy <= bounds.y1 - bounds.y0 - h; dy += 0.25) {
        const x0 = corner === "tl" || corner === "bl" ? bounds.x0 + dx : bounds.x1 - w - dx
        const y0 = corner === "tl" || corner === "tr" ? bounds.y0 + dy : bounds.y1 - h - dy
        const box = { x0, y0, x1: x0 + w, y1: y0 + h }
        if (taken.some((t) => !(t.x1 < box.x0 || t.x0 > box.x1 || t.y1 < box.y0 || t.y0 > box.y1))) continue
        const hits = hitsObstacles(box, obs.segments, obs.circles, 0.7, 1.6)
        const score = hits * 1000 + rank * 4 + Math.hypot(dx, dy)
        if (score < bestScore) {
          bestScore = score
          best = box
        }
      }
    }
  })
  if (!best || bestScore >= 1000) throw new Error(`No free space for a ${w.toFixed(1)}x${h.toFixed(1)} block`)
  return best
}

function buildTitle(s: Strings, at: Box): Block {
  const titleSize = 1.15
  const subSize = 0.46
  return {
    box: at,
    rows: [
      { items: [{ kind: "text", text: s.title, size: titleSize, weight: "bold" }], x: at.x0, baseline: at.y0 + titleSize * 0.8, align: "start" },
      { items: [{ kind: "text", text: s.subtitle, size: subSize, weight: "medium", color: THEME.muted }], x: at.x0, baseline: at.y0 + titleSize * 0.8 + subSize * 1.75, align: "start" },
    ],
  }
}

function titleSize(s: Strings): { w: number; h: number } {
  return { w: Math.max(textWidth(s.title, 1.15, "bold"), textWidth(s.subtitle, 0.46, "medium")), h: 1.15 * 0.8 + 0.46 * 1.75 + 0.2 }
}

function legendEntries(net: MapNetwork, s: Strings): LegendEntry[] {
  const metro: Array<"green" | "orange" | "yellow" | "blue"> = ["green", "orange", "yellow", "blue"]
  return [
    ...metro.map((k) => ({
      symbol: "line" as const,
      color: lineColor(net, k),
      badge: { label: LINE_NUMBERS[k]!, textColor: k === "yellow" ? THEME.ink : "#ffffff" },
      text: s.lines[k],
    })),
    { symbol: "line", color: lineColor(net, "rem"), text: s.rem },
    { symbol: "dashed", color: lineColor(net, "rem"), text: s.remAirport },
    { symbol: "interchange", text: s.interchange },
    { symbol: "transfer", text: s.transfer },
    { symbol: "exo", text: s.exo },
    { symbol: "zone", text: s.zones },
  ]
}

const LEGEND_PAD = 0.45
const LEGEND_ROW = 0.62

function legendSize(net: MapNetwork, s: Strings): { w: number; h: number } {
  const entries = legendEntries(net, s)
  const textW = Math.max(...entries.map((e) => textWidth(e.text, 0.3, "medium")))
  const notesW = Math.max(textWidth(s.zonesDetail, 0.26, "regular"), textWidth(s.schematic, 0.26, "regular"), textWidth(s.site, 0.28, "bold"))
  const w = LEGEND_PAD * 2 + Math.max(1.1 + 0.4 + textW, notesW)
  const h = LEGEND_PAD * 2 + entries.length * LEGEND_ROW + 0.25 + 3 * 0.42
  return { w, h }
}

function buildLegend(net: MapNetwork, s: Strings, box: Box): LegendLayout {
  const entries = legendEntries(net, s)
  const symbolX = box.x0 + LEGEND_PAD
  const startY = box.y0 + LEGEND_PAD + LEGEND_ROW / 2
  const placed = entries.map((e, i) => ({ ...e, y: startY + i * LEGEND_ROW }))
  const notesY = startY + entries.length * LEGEND_ROW + 0.05
  return {
    box,
    entries: placed,
    symbolX,
    textX: symbolX + 1.5,
    notes: [
      { text: s.zonesDetail, y: notesY, size: 0.26, weight: "regular", color: THEME.muted },
      { text: s.schematic, y: notesY + 0.42, size: 0.26, weight: "regular", color: THEME.muted },
      { text: s.site, y: notesY + 0.84, size: 0.28, weight: "bold", color: THEME.ink },
    ],
  }
}

/**
 * A marker on every edge where the fare zone changes. Its letters go on the
 * side of the line with the fewest station labels and lines in the way.
 */
function zoneMarkers(net: MapNetwork, layout: Layout, obs: Obstacles, labelBoxes: Box[]): ZoneMarker[] {
  const out: ZoneMarker[] = []
  for (const e of layout.edges) {
    const zu = net.nodes.get(e.u)!.zone
    const zv = net.nodes.get(e.v)!.zone
    if (zu === zv) continue
    const a = layout.pos.get(e.u)!
    const b = layout.pos.get(e.v)!
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    const along = { x: (b.x - a.x) / len, y: (b.y - a.y) / len }
    const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const options = [1, -1].map((side) => {
      const m: ZoneMarker = { center, along, from: zu, to: zv, side }
      const g = zoneMarkerGeometry(m)
      const letters = g.boxes[1]
      const labelHits = labelBoxes.filter((l) => !(l.x1 < letters.x0 || l.x0 > letters.x1 || l.y1 < letters.y0 || l.y0 > letters.y1)).length
      const others = obs.segments.filter((sg) => !onEdge(sg, a, b))
      return { m, hits: labelHits * 2 + hitsObstacles(g.box, others, obs.circles, 0.15, 0.5) }
    })
    options.sort((x, y) => x.hits - y.hits)
    out.push(options[0].m)
  }
  return out
}

/** True when a collision segment lies along the straight edge a-b. */
function onEdge(sg: Obstacles["segments"][number], a: Point, b: Point): boolean {
  const d = (p: Point) => {
    const dx = b.x - a.x
    const dy = b.y - a.y
    return Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / Math.hypot(dx, dy)
  }
  return d(sg.a) < 1e-3 && d(sg.b) < 1e-3
}

function run(cmd: string, args: string[]) {
  execFileSync(cmd, args, { stdio: ["ignore", "inherit", "inherit"] })
}

function main() {
  const net = buildNetwork()
  const layout = computeLayout(net, { rotationDeg: 45, hints: LAYOUT_HINTS })
  const markerPos = computeMarkerPositions(net, layout, CORNER_RADIUS)
  const report = [...layout.report, ...proximityReport(layout, 0.9, 0.5)]
  console.log("Layout report:\n  " + report.join("\n  "))
  console.log("REM corrections applied:\n  " + REM_NOTES.join("\n  "))

  const xs = [...layout.pos.values()].map((p) => p.x)
  const ys = [...layout.pos.values()].map((p) => p.y)
  const bounds: Box = { x0: Math.min(...xs) - 3.2, y0: Math.min(...ys) - 1.6, x1: Math.max(...xs) + 4.2, y1: Math.max(...ys) + 1.6 }

  const segments: Obstacles["segments"] = []
  for (const p of net.paths) {
    const poly = roundedPolyline(p.nodes.map((id) => layout.pos.get(id)!), CORNER_RADIUS)
    for (let i = 0; i + 1 < poly.length; i++) segments.push({ a: poly[i], b: poly[i + 1], halfWidth: THEME.lineWidth / 2 + 0.02 })
  }
  for (const t of net.transfers) segments.push({ a: layout.pos.get(t.a)!, b: layout.pos.get(t.b)!, halfWidth: 0.14 })
  const circles: Obstacles["circles"] = [...net.nodes.values()].map((n) => ({
    id: n.id,
    c: markerPos.get(n.id)!,
    r: n.interchange ? THEME.interchangeRadius + THEME.interchangeStroke / 2 : THEME.stationRadius + THEME.stationStroke / 2,
  }))
  const baseObs: Obstacles = { segments, circles, boxes: [], bounds }

  mkdirSync(OUT_DIR, { recursive: true })
  const now = new Date()
  const manifest: Record<string, unknown> = { generated: now.toISOString().slice(0, 10) }
  for (const lang of ["en", "fr"] as const) {
    const s = strings(lang, now)
    const ts = titleSize(s)
    const ls = legendSize(net, s)
    const titleBox = placeBlock(ts.w, ts.h, bounds, baseObs, ["tr", "tl"], [])
    const legendBox = placeBlock(ls.w, ls.h, bounds, baseObs, ["br", "bl"], [titleBox])
    const requests = buildLabelRequests(net, layout, markerPos, s)
    // First pass without zone markers tells where station names want to go;
    // the markers then take the quieter side and the labels are placed again.
    const draft = placeLabels(requests, { segments, circles, boxes: [titleBox, legendBox], bounds })
    const zones = zoneMarkers(net, layout, baseObs, [...draft.labels.values()].map((l) => l.box))
    const zoneBoxes = zones.flatMap((m) => zoneMarkerGeometry(m).boxes)
    const obs: Obstacles = { segments, circles, boxes: [...zoneBoxes, titleBox, legendBox], bounds }
    const placed = placeLabels(requests, obs)
    if (placed.problems.length) console.log(`[${lang}] label problems:\n  ` + placed.problems.join("\n  "))
    else console.log(`[${lang}] labels: no overlaps`)

    // Crop to the drawing plus a margin.
    const boxes: Box[] = [titleBox, legendBox, ...zoneBoxes, ...[...placed.labels.values()].map((l) => l.box)]
    const pad = 0.8
    const view: Box = {
      x0: Math.min(...xs, ...boxes.map((b) => b.x0)) - pad,
      y0: Math.min(...ys, ...boxes.map((b) => b.y0)) - pad,
      x1: Math.max(...xs, ...boxes.map((b) => b.x1)) + pad,
      y1: Math.max(...ys, ...boxes.map((b) => b.y1)) + pad,
    }
    const svg = renderSvg({
      net,
      layout: { ...layout, pos: markerPos.size ? layout.pos : layout.pos },
      markerPos,
      labels: placed.labels,
      zoneMarkers: zones,
      title: buildTitle(s, titleBox),
      legend: buildLegend(net, s, legendBox),
      view,
      scale: SCALE,
      lang,
      titleText: `${s.title} 2026`,
      description: s.description,
    })
    const base = resolve(OUT_DIR, s.file)
    writeFileSync(`${base}.svg`, svg)
    run(RSVG, ["-f", "png", "-o", `${base}.png`, `${base}.svg`])
    run(RSVG, ["-f", "png", "-w", String(DISPLAY_WIDTH), "-o", `${base}-${DISPLAY_WIDTH}.png`, `${base}.svg`])
    // Tabloid (11 x 17 in) landscape PDF, the drawing centred with a margin.
    const W = (view.x1 - view.x0) * SCALE
    const H = (view.y1 - view.y0) * SCALE
    const pageW = 17
    const pageH = 11
    const fit = Math.min((pageW - 0.7) / W, (pageH - 0.7) / H)
    const w = W * fit
    const h = H * fit
    run(RSVG, [
      "-f", "pdf",
      "--page-width", `${pageW}in`, "--page-height", `${pageH}in`,
      "-w", `${w.toFixed(3)}in`, "-h", `${h.toFixed(3)}in`,
      "--left", `${((pageW - w) / 2).toFixed(3)}in`, "--top", `${((pageH - h) / 2).toFixed(3)}in`,
      "-o", `${base}.pdf`, `${base}.svg`,
    ])
    const width = Math.round(W)
    const height = Math.round(H)
    manifest[lang] = {
      png: `/maps/${s.file}.png`,
      pngDisplay: `/maps/${s.file}-${DISPLAY_WIDTH}.png`,
      pdf: `/maps/${s.file}.pdf`,
      svg: `/maps/${s.file}.svg`,
      width,
      height,
      displayWidth: DISPLAY_WIDTH,
      displayHeight: Math.round((DISPLAY_WIDTH * height) / width),
      pngBytes: statSync(`${base}.png`).size,
      pdfBytes: statSync(`${base}.pdf`).size,
      pdfPage: `${pageW} x ${pageH} in`,
    }
    console.log(`[${lang}] wrote ${s.file}.svg/.png/-${DISPLAY_WIDTH}.png/.pdf (${width}x${height} px)`)
  }
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n")
  console.log(`wrote ${MANIFEST}`)
}

main()
