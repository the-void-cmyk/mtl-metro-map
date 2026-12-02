/**
 * Schematic layout. Every edge between two stations is given one of the eight
 * transit-map directions (horizontal, vertical, diagonal), chosen per line by
 * dynamic programming so it stays close to the real heading while avoiding
 * needless bends. Station positions then come from a least-squares solve that
 * makes each edge follow its direction, gives every straight run evenly spaced
 * stations, and closes the loops formed by lines that meet twice.
 *
 * The real geography only sets directions, never distances, which is what lets
 * the dense downtown core open up while long suburban branches shrink.
 */
import type { MapNetwork, MapNode } from "./network"

export interface Point {
  x: number
  y: number
}

export interface LayoutEdge {
  path: string
  u: string
  v: string
  dir: number
  run: number
}

export interface Layout {
  pos: Map<string, Point>
  edges: LayoutEdge[]
  /** Unit vector for each of the eight directions, in screen space (y down). */
  dirs: Point[]
  report: string[]
}

const DIRS: Point[] = Array.from({ length: 8 }, (_, k) => {
  const a = (k * Math.PI) / 4
  return { x: Math.round(Math.cos(a) * 1e9) / 1e9, y: -Math.round(Math.sin(a) * 1e9) / 1e9 }
})

export interface LayoutOptions {
  /** Map rotation in degrees, clockwise, so the city's street grid reads square. */
  rotationDeg: number
  /** Optional per-edge direction hints, keyed "u>v", used where geography is ambiguous. */
  hints?: Record<string, number>
  /** Shortest allowed distance between consecutive stations, by run direction. */
  minEdge?: { horizontal: number; diagonal: number; vertical: number }
  /** Shortest allowed distance between two unrelated stations. */
  minNodeGap?: number
  /** Shortest allowed distance between a station and a line it is not on. */
  minEdgeGap?: number
}

function project(n: MapNode, rotationRad: number): Point {
  const lat0 = 45.505
  const lng0 = -73.57
  const east = (n.lng - lng0) * 111.32 * Math.cos(lat0 * (Math.PI / 180))
  const north = (n.lat - lat0) * 110.57
  const c = Math.cos(rotationRad)
  const s = Math.sin(rotationRad)
  return { x: east * c - north * s, y: -(east * s + north * c) }
}

function angleOf(dx: number, dy: number): number {
  return Math.atan2(-dy, dx)
}

function angDiff(a: number, b: number): number {
  let d = Math.abs(a - b) % (2 * Math.PI)
  if (d > Math.PI) d = 2 * Math.PI - d
  return d
}

const BEND_COST = [0, 0.55, 1.6, 6, 1e6]

function assignDirections(points: Point[], hints: Array<number | undefined>, forbid: Array<Set<number> | undefined>): { dirs: number[]; cost: number } {
  const m = points.length - 1
  const cost: number[][] = []
  for (let e = 0; e < m; e++) {
    const a = points[e]
    const b = points[e + 1]
    const local = angleOf(b.x - a.x, b.y - a.y)
    const pa = points[Math.max(0, e - 1)]
    const pb = points[Math.min(points.length - 1, e + 2)]
    const smooth = angleOf(pb.x - pa.x, pb.y - pa.y)
    const row: number[] = []
    for (let k = 0; k < 8; k++) {
      const target = (k * Math.PI) / 4
      const c1 = (angDiff(local, target) / (Math.PI / 4)) ** 2
      const c2 = (angDiff(smooth, target) / (Math.PI / 4)) ** 2
      let c = 0.55 * c1 + 0.45 * c2
      const hint = hints[e]
      if (hint !== undefined) c = k === hint ? 0 : 1e5
      if (forbid[e]?.has(k)) c += 1e6
      row.push(c)
    }
    cost.push(row)
  }
  const best: number[][] = [cost[0].slice()]
  const from: number[][] = [new Array(8).fill(-1)]
  for (let e = 1; e < m; e++) {
    const row: number[] = []
    const back: number[] = []
    for (let k = 0; k < 8; k++) {
      let bv = Infinity
      let bk = -1
      for (let j = 0; j < 8; j++) {
        const turn = Math.min(Math.abs(j - k), 8 - Math.abs(j - k))
        const v = best[e - 1][j] + BEND_COST[turn]
        if (v < bv) {
          bv = v
          bk = j
        }
      }
      row.push(bv + cost[e][k])
      back.push(bk)
    }
    best.push(row)
    from.push(back)
  }
  const out = new Array<number>(m)
  const total = Math.min(...best[m - 1])
  let k = best[m - 1].indexOf(total)
  for (let e = m - 1; e >= 0; e--) {
    out[e] = k
    k = from[e][k]
  }
  return { dirs: out, cost: total }
}

/** Dense symmetric solve by Gaussian elimination with partial pivoting. */
function solve(a: Float64Array[], b: Float64Array): Float64Array {
  const n = b.length
  for (let col = 0; col < n; col++) {
    let piv = col
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[piv][col])) piv = r
    if (Math.abs(a[piv][col]) < 1e-12) throw new Error(`Singular layout system at column ${col}`)
    if (piv !== col) {
      ;[a[piv], a[col]] = [a[col], a[piv]]
      ;[b[piv], b[col]] = [b[col], b[piv]]
    }
    for (let r = col + 1; r < n; r++) {
      const f = a[r][col] / a[col][col]
      if (f === 0) continue
      for (let c = col; c < n; c++) a[r][c] -= f * a[col][c]
      b[r] -= f * b[col]
    }
  }
  const x = new Float64Array(n)
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r]
    for (let c = r + 1; c < n; c++) s -= a[r][c] * x[c]
    x[r] = s / a[r][r]
  }
  return x
}

interface Row {
  idx: number[]
  coef: number[]
  rhs: number
  w: number
}

export function computeLayout(net: MapNetwork, opts: LayoutOptions): Layout {
  // project() rotates counterclockwise, so negate for a clockwise map rotation.
  const rot = (-opts.rotationDeg * Math.PI) / 180
  const geo = new Map<string, Point>()
  for (const n of net.nodes.values()) geo.set(n.id, project(n, rot))

  // Directions per line, then repair stations where two lines would leave in
  // the same direction (they would be drawn on top of each other). The line
  // that loses least by taking its next-best direction there gives way.
  const forbid = new Map<string, Array<Set<number> | undefined>>()
  const assigned = new Map<string, { dirs: number[]; cost: number }>()
  const pathPoints = new Map(net.paths.map((p) => [p.id, p.nodes.map((id) => geo.get(id)!)]))
  const pathHints = new Map(net.paths.map((p) => [p.id, p.nodes.slice(0, -1).map((u, i) => opts.hints?.[`${u}>${p.nodes[i + 1]}`])]))
  const run = (id: string, extra?: { edge: number; dir: number }) => {
    const f = [...(forbid.get(id) ?? new Array<Set<number> | undefined>(pathPoints.get(id)!.length - 1))]
    if (extra) f[extra.edge] = new Set([...(f[extra.edge] ?? []), extra.dir])
    return { result: assignDirections(pathPoints.get(id)!, pathHints.get(id)!, f), forbid: f }
  }
  for (const p of net.paths) assigned.set(p.id, run(p.id).result)
  for (let round = 0; round < 60; round++) {
    const leaving = new Map<string, Array<{ path: string; edge: number; out: number; dir: number }>>()
    for (const p of net.paths) {
      const dirs = assigned.get(p.id)!.dirs
      dirs.forEach((d, i) => {
        const add = (node: string, out: number) => {
          if (!leaving.has(node)) leaving.set(node, [])
          leaving.get(node)!.push({ path: p.id, edge: i, out, dir: d })
        }
        add(p.nodes[i], d)
        add(p.nodes[i + 1], (d + 4) % 8)
      })
    }
    let conflict: [{ path: string; edge: number; dir: number }, { path: string; edge: number; dir: number }] | null = null
    for (const list of leaving.values()) {
      for (let i = 0; i < list.length && !conflict; i++) {
        for (let j = i + 1; j < list.length && !conflict; j++) {
          if (list[i].out === list[j].out && list[i].path !== list[j].path) conflict = [list[i], list[j]]
        }
      }
      if (conflict) break
    }
    if (!conflict) break
    const options = conflict.map((c) => {
      const r = run(c.path, { edge: c.edge, dir: c.dir })
      return { c, r, delta: r.result.cost - assigned.get(c.path)!.cost }
    })
    const pick = options[0].delta <= options[1].delta ? options[0] : options[1]
    forbid.set(pick.c.path, pick.r.forbid)
    assigned.set(pick.c.path, pick.r.result)
  }

  const edges: LayoutEdge[] = []
  let runCount = 0
  const geoLen: number[] = []
  for (const p of net.paths) {
    const pts = pathPoints.get(p.id)!
    const dirs = assigned.get(p.id)!.dirs
    for (let i = 0; i < dirs.length; i++) {
      if (i === 0 || dirs[i] !== dirs[i - 1]) runCount++
      edges.push({ path: p.id, u: p.nodes[i], v: p.nodes[i + 1], dir: dirs[i], run: runCount - 1 })
      const a = pts[i]
      const b = pts[i + 1]
      geoLen.push(Math.hypot(b.x - a.x, b.y - a.y))
    }
  }

  // Horizontal runs carry their labels above or below, so they need the most
  // room; vertical runs stack labels and can be tight. Long suburban edges get
  // a little extra length so the map keeps some sense of distance.
  const minByDir = opts.minEdge ?? { horizontal: 1.5, diagonal: 1.1, vertical: 0.85 }
  const minFor = (dir: number) => (dir % 4 === 0 ? minByDir.horizontal : dir % 4 === 2 ? minByDir.vertical : minByDir.diagonal)
  const sorted = [...geoLen].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  const runTarget = new Array<number>(runCount).fill(0)
  const runEdges = new Array<number>(runCount).fill(0)
  const runMin = new Array<number>(runCount).fill(0)
  edges.forEach((e, i) => {
    const f = Math.min(2.1, Math.max(1, (geoLen[i] / median) ** 0.45))
    runTarget[e.run] += f * minFor(e.dir)
    runEdges[e.run]++
    runMin[e.run] = minFor(e.dir)
  })
  for (let r = 0; r < runCount; r++) runTarget[r] /= runEdges[r]

  const ids = [...net.nodes.keys()]
  const index = new Map(ids.map((id, i) => [id, i]))
  const nVars = ids.length * 2 + runCount
  const X = (id: string) => index.get(id)! * 2
  const Y = (id: string) => index.get(id)! * 2 + 1
  const L = (r: number) => ids.length * 2 + r

  const baseRows: Row[] = []
  for (const e of edges) {
    const t = DIRS[e.dir]
    const n = { x: -t.y, y: t.x }
    baseRows.push({ idx: [X(e.v), X(e.u), Y(e.v), Y(e.u)], coef: [n.x, -n.x, n.y, -n.y], rhs: 0, w: 3000 })
    baseRows.push({ idx: [X(e.v), X(e.u), Y(e.v), Y(e.u), L(e.run)], coef: [t.x, -t.x, t.y, -t.y, -1], rhs: 0, w: 300 })
  }
  for (const tr of net.transfers) {
    const a = geo.get(tr.a)!
    const b = geo.get(tr.b)!
    const ang = angleOf(b.x - a.x, b.y - a.y)
    const k = ((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8
    const d = DIRS[k]
    baseRows.push({ idx: [X(tr.b), X(tr.a)], coef: [1, -1], rhs: d.x * 0.7, w: 8 })
    baseRows.push({ idx: [Y(tr.b), Y(tr.a)], coef: [1, -1], rhs: d.y * 0.7, w: 8 })
  }
  baseRows.push({ idx: [X("berri-uqam")], coef: [1], rhs: 0, w: 1 })
  baseRows.push({ idx: [Y("berri-uqam")], coef: [1], rhs: 0, w: 1 })

  const minNode = opts.minNodeGap ?? 1.1
  const minEdgeGap = opts.minEdgeGap ?? 0.75
  const pinned = new Map<number, number>()
  const contacts = new Map<string, Row>()
  const adjacent = new Set(edges.flatMap((e) => [`${e.u}|${e.v}`, `${e.v}|${e.u}`]))
  for (const tr of net.transfers) {
    adjacent.add(`${tr.a}|${tr.b}`)
    adjacent.add(`${tr.b}|${tr.a}`)
  }
  let sol: Float64Array = new Float64Array(nVars)
  const P = (id: string): Point => ({ x: sol[X(id)], y: sol[Y(id)] })
  const value = (row: Row) => row.idx.reduce((s, k, i) => s + row.coef[i] * sol[k], 0)
  // Minimum lengths and separations are inequalities, handled with an active
  // set: a constraint is enforced while the layout pushes against it and is
  // released as soon as the rest of the system would hold it open by itself.
  let iterations = 0
  for (let iter = 0; iter < 150; iter++) {
    iterations = iter + 1
    const rows = [...baseRows, ...contacts.values()]
    for (let r = 0; r < runCount; r++) {
      const fixed = pinned.get(r)
      rows.push({ idx: [L(r)], coef: [1], rhs: fixed ?? runTarget[r], w: fixed !== undefined ? 400 : 1 })
    }
    const ata = Array.from({ length: nVars }, () => new Float64Array(nVars))
    const atb = new Float64Array(nVars)
    for (const row of rows) {
      for (let i = 0; i < row.idx.length; i++) {
        const ci = row.coef[i] * row.w
        atb[row.idx[i]] += ci * row.rhs
        for (let j = 0; j < row.idx.length; j++) ata[row.idx[i]][row.idx[j]] += ci * row.coef[j]
      }
    }
    sol = solve(ata, atb)
    let changed = false
    for (let r = 0; r < runCount; r++) {
      const fixed = pinned.get(r)
      if (fixed === undefined && sol[L(r)] < runMin[r] - 1e-3) {
        pinned.set(r, runMin[r])
        changed = true
      } else if (fixed !== undefined && sol[L(r)] > fixed + 2e-3) {
        pinned.delete(r)
        changed = true
      }
    }
    for (const [key, row] of contacts) {
      if (value(row) > row.rhs + 2e-3) {
        contacts.delete(key)
        changed = true
      }
    }
    // Settle edge lengths first; separation constraints read positions, so
    // they are only added once the layout no longer has collapsed runs.
    if (changed) continue
    // Keep unrelated stations apart, and stations off lines they are not on.
    // Each violation becomes a standing separation constraint along the
    // current direction of separation, then the system is solved again.
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i]
        const b = ids[j]
        if (adjacent.has(`${a}|${b}`)) continue
        const pa = P(a)
        const pb = P(b)
        const d = Math.hypot(pb.x - pa.x, pb.y - pa.y)
        const key = `n:${a}|${b}`
        if (d < minNode - 1e-3 && !contacts.has(key)) {
          const g1 = geo.get(a)!
          const g2 = geo.get(b)!
          let ux = d > 1e-6 ? (pb.x - pa.x) / d : g2.x - g1.x
          let uy = d > 1e-6 ? (pb.y - pa.y) / d : g2.y - g1.y
          const ul = Math.hypot(ux, uy) || 1
          ux /= ul
          uy /= ul
          contacts.set(key, { idx: [X(b), X(a), Y(b), Y(a)], coef: [ux, -ux, uy, -uy], rhs: minNode, w: 150 })
          changed = true
        }
      }
    }
    for (const id of ids) {
      const p = P(id)
      for (const e of edges) {
        if (e.u === id || e.v === id) continue
        const a = P(e.u)
        const b = P(e.v)
        const dx = b.x - a.x
        const dy = b.y - a.y
        const l2 = dx * dx + dy * dy
        if (l2 < 1e-9) continue
        const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2
        if (t <= 0.02 || t >= 0.98) continue
        const dir = DIRS[e.dir]
        const n = { x: -dir.y, y: dir.x }
        const side = n.x * (p.x - a.x) + n.y * (p.y - a.y)
        const key = `e:${id}|${e.u}|${e.v}`
        if (Math.abs(side) < minEdgeGap - 1e-3 && !contacts.has(key)) {
          // Which side of the line the station belongs on comes from the real
          // geography, so the layout cannot flip a station across a line.
          const g = geo.get(id)!
          const ga = geo.get(e.u)!
          const gb = geo.get(e.v)!
          const gdx = gb.x - ga.x
          const gdy = gb.y - ga.y
          const cross = gdx * (g.y - ga.y) - gdy * (g.x - ga.x)
          const geoSide = Math.sign(cross * (dir.x * n.y - dir.y * n.x))
          const s = geoSide || Math.sign(side) || 1
          contacts.set(key, {
            idx: [X(id), X(e.u), Y(id), Y(e.u)],
            coef: [n.x * s, -n.x * s, n.y * s, -n.y * s],
            rhs: minEdgeGap,
            w: 150,
          })
          changed = true
        }
      }
    }
    // A line that ends just short of another line, pointing at it, reads as
    // if the two connect. Keep other stations off the extension of each
    // terminus for a couple of station spacings.
    for (const p of net.paths) {
      for (const [end, prev] of [[p.nodes[0], p.nodes[1]], [p.nodes[p.nodes.length - 1], p.nodes[p.nodes.length - 2]]]) {
        const pe = P(end)
        const pp = P(prev)
        const len = Math.hypot(pe.x - pp.x, pe.y - pp.y)
        if (len < 1e-6) continue
        const t = { x: (pe.x - pp.x) / len, y: (pe.y - pp.y) / len }
        const n = { x: -t.y, y: t.x }
        for (const id of ids) {
          if (id === end || adjacent.has(`${end}|${id}`)) continue
          const q = P(id)
          const along = t.x * (q.x - pe.x) + t.y * (q.y - pe.y)
          const side = n.x * (q.x - pe.x) + n.y * (q.y - pe.y)
          const key = `x:${end}|${id}`
          if (along > 0 && along < 2.5 && Math.abs(side) < minEdgeGap * 1.4 - 1e-3 && !contacts.has(key)) {
            const s = Math.sign(side) || 1
            contacts.set(key, {
              idx: [X(id), X(end), Y(id), Y(end)],
              coef: [n.x * s, -n.x * s, n.y * s, -n.y * s],
              rhs: minEdgeGap * 1.4,
              w: 150,
            })
            changed = true
          }
        }
      }
    }
    if (!changed) break
  }

  const pos = new Map<string, Point>()
  for (const id of ids) pos.set(id, P(id))

  const report: string[] = [`solver iterations: ${iterations}, pinned runs: ${pinned.size}, contacts: ${contacts.size}`]
  for (const e of edges) {
    const a = pos.get(e.u)!
    const b = pos.get(e.v)!
    const got = angleOf(b.x - a.x, b.y - a.y)
    const err = (angDiff(got, (e.dir * Math.PI) / 4) * 180) / Math.PI
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    if (err > 4 || len < 0.6) report.push(`edge ${e.u}>${e.v} dir ${e.dir * 45}deg off by ${err.toFixed(1)}deg, length ${len.toFixed(2)}`)
  }
  return { pos, edges, dirs: DIRS, report }
}

/** Geometry checks used to report problems after layout. */
export function proximityReport(layout: Layout, minNode: number, minEdge: number): string[] {
  const out: string[] = []
  const ids = [...layout.pos.keys()]
  const adjacent = new Set(layout.edges.map((e) => `${e.u}|${e.v}`))
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = layout.pos.get(ids[i])!
      const b = layout.pos.get(ids[j])!
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      if (d < minNode && !adjacent.has(`${ids[i]}|${ids[j]}`) && !adjacent.has(`${ids[j]}|${ids[i]}`)) {
        out.push(`nodes close: ${ids[i]} ${ids[j]} ${d.toFixed(2)}`)
      }
    }
  }
  for (const id of ids) {
    const p = layout.pos.get(id)!
    for (const e of layout.edges) {
      if (e.u === id || e.v === id) continue
      const d = pointSegmentDistance(p, layout.pos.get(e.u)!, layout.pos.get(e.v)!)
      if (d < minEdge) out.push(`node ${id} near edge ${e.u}>${e.v} ${d.toFixed(2)}`)
    }
  }
  for (let i = 0; i < layout.edges.length; i++) {
    for (let j = i + 1; j < layout.edges.length; j++) {
      const a = layout.edges[i]
      const b = layout.edges[j]
      if (a.u === b.u || a.u === b.v || a.v === b.u || a.v === b.v) continue
      if (segmentsCross(layout.pos.get(a.u)!, layout.pos.get(a.v)!, layout.pos.get(b.u)!, layout.pos.get(b.v)!)) {
        out.push(`crossing: ${a.u}>${a.v} x ${b.u}>${b.v}`)
      }
    }
  }
  return out
}

export function pointSegmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const l2 = dx * dx + dy * dy
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

export function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const o = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  const d1 = o(c, d, a)
  const d2 = o(c, d, b)
  const d3 = o(a, b, c)
  const d4 = o(a, b, d)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}
