/**
 * Station label placement. Each station gets a set of candidate label boxes
 * (eight positions around the station, a few alignments, and the name wrapped
 * at hyphens), each candidate is scored against everything it could hide
 * (lines, station markers, other labels, the title and legend), and the
 * combination is improved by local search with simulated annealing.
 * Text widths come from the real advance widths of Helvetica Neue.
 */
import metrics from "./helvetica-neue-metrics.json"
import type { Point } from "./layout"

export type Weight = "regular" | "medium" | "bold"

const FACES = metrics.faces as Record<Weight, Record<string, number>>

export function textWidth(text: string, size: number, weight: Weight): number {
  const table = FACES[weight]
  let w = 0
  for (const ch of text) w += table[ch] ?? table["n"] ?? 556
  return (w / 1000) * size
}

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export type RowItem =
  | { kind: "text"; text: string; size: number; weight: Weight; italic?: boolean; color?: string }
  | { kind: "lineBadge"; label: string; color: string; textColor: string; size: number }
  | { kind: "exoBadge"; text: string; size: number }

export interface Row {
  items: RowItem[]
}

export interface LabelOption {
  rows: Row[]
  penalty: number
}

export interface LabelRequest {
  id: string
  anchor: Point
  /** Radius of the station marker, so labels clear it. */
  radius: number
  /** Directions (0..7, 0 = east, counterclockwise) in which lines leave the station. */
  lineDirs: number[]
  options: LabelOption[]
  /** Neighbouring stations on the same line, for consistent sides. */
  neighbours: string[]
}

export interface PlacedLabel {
  id: string
  box: Box
  rows: Row[]
  align: "start" | "middle" | "end"
  /** Baseline y of each row and its x origin (left, centre or right per align). */
  baselines: number[]
  x: number
}

export interface Segment {
  a: Point
  b: Point
  halfWidth: number
}

export interface Obstacles {
  segments: Segment[]
  circles: Array<{ c: Point; r: number; id: string }>
  boxes: Box[]
  bounds: Box
}

const ROW_GAP = 1.14
const ITEM_GAP = 0.32

export function itemWidth(item: RowItem): number {
  if (item.kind === "text") return textWidth(item.text, item.size, item.weight)
  if (item.kind === "lineBadge") return item.size * 1.18
  return textWidth(item.text, item.size, "bold") + item.size * 0.9
}

function rowSize(row: Row): number {
  return Math.max(...row.items.map((i) => i.size))
}

export function rowWidth(row: Row): number {
  let w = 0
  row.items.forEach((item, i) => {
    w += itemWidth(item)
    if (i > 0) w += ITEM_GAP * Math.min(rowSize(row), item.size)
  })
  return w
}

/** Block metrics: width, height, and baseline offsets from the block top. */
function blockMetrics(rows: Row[]): { w: number; h: number; baselines: number[] } {
  let y = 0
  const baselines: number[] = []
  rows.forEach((row, i) => {
    const s = rowSize(row)
    y += i === 0 ? s * 0.78 : s * ROW_GAP
    baselines.push(y)
  })
  const last = rowSize(rows[rows.length - 1])
  return { w: Math.max(...rows.map(rowWidth)), h: y + last * 0.24, baselines }
}

interface Candidate {
  box: Box
  rows: Row[]
  align: "start" | "middle" | "end"
  x: number
  baselines: number[]
  base: number
  /** Unit vector from the station to the label centre. */
  dir: Point
}

const POSITIONS: Array<{ k: number; dx: number; dy: number; align: "start" | "middle" | "end"; extra: number }> = [
  { k: 0, dx: 1, dy: 0, align: "start", extra: 0 },
  { k: 4, dx: -1, dy: 0, align: "end", extra: 0 },
  { k: 2, dx: 0, dy: -1, align: "middle", extra: 0 },
  { k: 6, dx: 0, dy: 1, align: "middle", extra: 0 },
  { k: 1, dx: 1, dy: -1, align: "start", extra: 0 },
  { k: 3, dx: -1, dy: -1, align: "end", extra: 0 },
  { k: 5, dx: -1, dy: 1, align: "end", extra: 0 },
  { k: 7, dx: 1, dy: 1, align: "start", extra: 0 },
  // Above or below, shifted so the label starts or ends at the station.
  { k: 2, dx: 0.35, dy: -1, align: "start", extra: 0.25 },
  { k: 2, dx: -0.35, dy: -1, align: "end", extra: 0.25 },
  { k: 6, dx: 0.35, dy: 1, align: "start", extra: 0.25 },
  { k: 6, dx: -0.35, dy: 1, align: "end", extra: 0.25 },
]

function positionCost(k: number, lineDirs: number[]): number {
  if (lineDirs.length === 0) return 0
  let worst = 0
  let nearest = 8
  for (const d of lineDirs) {
    const diff = Math.min(Math.abs(d - k), 8 - Math.abs(d - k))
    nearest = Math.min(nearest, diff)
    worst = Math.max(worst, diff)
  }
  // Perpendicular to the line is best; sitting on the line is never wanted.
  if (nearest === 0) return 6
  if (nearest === 1) return lineDirs.length === 1 && worst >= 3 ? 0.25 : 0.7
  if (nearest === 2) return 0
  return 0.15
}

function buildCandidates(req: LabelRequest): Candidate[] {
  const out: Candidate[] = []
  for (const opt of req.options) {
    const m = blockMetrics(opt.rows)
    for (const p of POSITIONS) {
      const gap = req.radius + 0.11
      const diag = p.dx !== 0 && p.dy !== 0 && Math.abs(p.dx) === 1
      const ox = req.anchor.x + p.dx * gap * (diag ? 0.72 : 1)
      const oy = req.anchor.y + p.dy * gap * (diag ? 0.72 : 1)
      // Beside the station the label starts (or ends) at the offset point;
      // the shifted above/below variants start (or end) just past the station.
      const shifted = Math.abs(p.dx) < 1
      let x0: number
      if (p.align === "start") x0 = shifted ? req.anchor.x - 0.18 : ox
      else if (p.align === "end") x0 = (shifted ? req.anchor.x + 0.18 : ox) - m.w
      else x0 = req.anchor.x - m.w / 2
      let y0: number
      if (p.dy === 0) {
        // A single row has its capitals centred on the station; a wrapped
        // block is centred as a whole.
        const firstCenter = m.baselines[0] - rowSize(opt.rows[0]) * 0.36
        y0 = opt.rows.length > 1 ? req.anchor.y - m.h / 2 : req.anchor.y - firstCenter
      } else if (p.dy < 0) y0 = oy - m.h
      else y0 = oy
      const box = { x0, y0, x1: x0 + m.w, y1: y0 + m.h }
      const x = p.align === "start" ? x0 : p.align === "end" ? x0 + m.w : x0 + m.w / 2
      const cx = (box.x0 + box.x1) / 2 - req.anchor.x
      const cy = (box.y0 + box.y1) / 2 - req.anchor.y
      const cl = Math.hypot(cx, cy) || 1
      out.push({
        box,
        rows: opt.rows,
        align: p.align,
        x,
        baselines: m.baselines.map((b) => y0 + b),
        base: positionCost(p.k, req.lineDirs) + opt.penalty + p.extra,
        dir: { x: cx / cl, y: cy / cl },
      })
    }
  }
  return out
}

function boxesOverlap(a: Box, b: Box, padX = 0, padY = padX): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + padX
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + padY
  return w > 0 && h > 0 ? w * h : 0
}

function segmentHitsBox(s: Segment, b: Box): boolean {
  const x0 = b.x0 - s.halfWidth
  const y0 = b.y0 - s.halfWidth
  const x1 = b.x1 + s.halfWidth
  const y1 = b.y1 + s.halfWidth
  let t0 = 0
  let t1 = 1
  const dx = s.b.x - s.a.x
  const dy = s.b.y - s.a.y
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
    return true
  }
  return clip(-dx, s.a.x - x0) && clip(dx, x1 - s.a.x) && clip(-dy, s.a.y - y0) && clip(dy, y1 - s.a.y) && t0 <= t1
}

function circleHitsBox(c: Point, r: number, b: Box): boolean {
  const nx = Math.max(b.x0, Math.min(c.x, b.x1))
  const ny = Math.max(b.y0, Math.min(c.y, b.y1))
  return Math.hypot(c.x - nx, c.y - ny) < r
}

function staticCost(c: Candidate, req: LabelRequest, obs: Obstacles): number {
  let cost = c.base
  const b = { x0: c.box.x0 - 0.04, y0: c.box.y0 - 0.03, x1: c.box.x1 + 0.04, y1: c.box.y1 + 0.03 }
  for (const s of obs.segments) if (segmentHitsBox(s, b)) cost += 40
  // The station's own marker is cleared by the candidate offset itself.
  for (const circle of obs.circles) if (circle.id !== req.id && circleHitsBox(circle.c, circle.r + 0.04, b)) cost += 40
  for (const f of obs.boxes) if (boxesOverlap(b, f) > 0) cost += 80
  if (b.x0 < obs.bounds.x0 || b.y0 < obs.bounds.y0 || b.x1 > obs.bounds.x1 || b.y1 > obs.bounds.y1) cost += 200
  return cost
}

export interface PlacementResult {
  labels: Map<string, PlacedLabel>
  problems: string[]
}

export function placeLabels(requests: LabelRequest[], obs: Obstacles, seed = 7): PlacementResult {
  const cands = requests.map(buildCandidates)
  const stat = cands.map((list, i) => list.map((c) => staticCost(c, requests[i], obs)))
  const index = new Map(requests.map((r, i) => [r.id, i]))
  const neighbours = requests.map((r) => r.neighbours.map((n) => index.get(n)).filter((n): n is number => n !== undefined))
  const choice = stat.map((list) => list.indexOf(Math.min(...list)))

  const pairCost = (i: number, ci: number, j: number, cj: number): number => {
    const a = cands[i][ci]
    const b = cands[j][cj]
    // Side by side, two names need a clear gap or they read as one name.
    const o = boxesOverlap(a.box, b.box, 0.24, 0.07)
    return o > 0 ? 100 + o * 200 : 0
  }
  const sideCost = (i: number, ci: number, j: number, cj: number): number => {
    // Labels of neighbouring stations on the same line read best on the same side.
    const a = cands[i][ci].dir
    const b = cands[j][cj].dir
    return a.x * b.x + a.y * b.y < 0.3 ? 0.35 : 0
  }
  const near: number[][] = requests.map((ri, i) =>
    requests
      .map((rj, j) => ({ j, d: Math.hypot(ri.anchor.x - rj.anchor.x, ri.anchor.y - rj.anchor.y) }))
      .filter((o) => o.j !== i && o.d < 9)
      .map((o) => o.j),
  )
  const localCost = (i: number, ci: number): number => {
    let c = stat[i][ci]
    for (const j of near[i]) c += pairCost(i, ci, j, choice[j])
    for (const j of neighbours[i]) c += sideCost(i, ci, j, choice[j])
    return c
  }

  let rng = seed
  const rand = () => {
    rng = (rng * 1103515245 + 12345) & 0x7fffffff
    return rng / 0x7fffffff
  }
  const n = requests.length
  const greedyPass = () => {
    let improved = false
    for (let i = 0; i < n; i++) {
      let best = choice[i]
      let bestCost = localCost(i, best)
      for (let c = 0; c < cands[i].length; c++) {
        const v = localCost(i, c)
        if (v < bestCost - 1e-9) {
          bestCost = v
          best = c
        }
      }
      if (best !== choice[i]) {
        choice[i] = best
        improved = true
      }
    }
    return improved
  }
  for (let pass = 0; pass < 30 && greedyPass(); pass++);
  const steps = 60000
  for (let s = 0; s < steps; s++) {
    const temp = 3 * (1 - s / steps) + 0.02
    const i = Math.floor(rand() * n)
    const c = Math.floor(rand() * cands[i].length)
    const before = localCost(i, choice[i])
    const after = localCost(i, c)
    if (after < before || rand() < Math.exp((before - after) / temp)) choice[i] = c
  }
  for (let pass = 0; pass < 30 && greedyPass(); pass++);
  // MAP_DEBUG_LABEL=<station id> prints every candidate for that station with its cost.
  const debugId = process.env.MAP_DEBUG_LABEL
  if (debugId && index.has(debugId)) {
    const i = index.get(debugId)!
    cands[i].forEach((c, ci) => {
      console.log(`${ci === choice[i] ? "*" : " "} ${c.align} rows=${c.rows.length} box=${[c.box.x0, c.box.y0, c.box.x1, c.box.y1].map((v) => v.toFixed(2)).join(",")} base=${c.base.toFixed(2)} static=${stat[i][ci].toFixed(1)} local=${localCost(i, ci).toFixed(1)}`)
    })
  }

  const labels = new Map<string, PlacedLabel>()
  const problems: string[] = []
  requests.forEach((r, i) => {
    const c = cands[i][choice[i]]
    labels.set(r.id, { id: r.id, box: c.box, rows: c.rows, align: c.align, baselines: c.baselines, x: c.x })
    const sc = stat[i][choice[i]] - c.base
    if (sc >= 40) problems.push(`label ${r.id} touches a line, station or frame (cost ${sc.toFixed(0)})`)
    for (const j of near[i]) {
      if (j > i && pairCost(i, choice[i], j, choice[j]) > 0) problems.push(`labels overlap: ${r.id} / ${requests[j].id}`)
    }
  })
  return { labels, problems }
}
