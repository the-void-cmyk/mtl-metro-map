/**
 * Builds the network that the static map draws: the four STM metro lines and
 * the REM, plus exo connections shown as badges at interchange stations.
 *
 * Metro lines, station coordinates and transfers come straight from data/*.json.
 * The REM is the exception. data/lines.json models it as one station list whose
 * order, stations and zones do not match the network in service (checked against
 * rem.info/en/travelling/stations on 2026-11-28), and data/*.json must not be
 * edited from here. So the REM branches are declared below, reusing the data's
 * station ids and coordinates wherever the station exists, and the differences
 * are listed in REM_NOTES so they can be fixed in the data later.
 */
import linesJson from "../../data/lines.json"
import stationsJson from "../../data/stations.json"
import connectionsJson from "../../data/connections.json"

interface DataStation {
  id: string
  name: string
  nameFr: string
  lineIds: string[]
  network: string
  zone: string
  lat: number
  lng: number
}

interface DataLine {
  id: string
  name: string
  nameFr: string
  color: string
  network: string
  stations: string[]
}

interface DataConnection {
  from: string
  to: string
  lineId: string
  type: string
}

const dataStations = stationsJson as DataStation[]
const dataLines = linesJson as DataLine[]
const dataConnections = connectionsJson as DataConnection[]
const stationById = new Map(dataStations.map((s) => [s.id, s]))

export type LineKey = "green" | "orange" | "yellow" | "blue" | "rem"

export interface MapNode {
  id: string
  name: string
  lat: number
  lng: number
  zone: string
  lines: LineKey[]
  /** exo commuter line numbers reachable by a short walk from this station. */
  exo: number[]
  /** True for the REM airport branch stations, which are not open yet. */
  unopened: boolean
  /**
   * Drawn with the interchange symbol: served by more than one line, linked to
   * another station by a walking transfer, or a junction where branches split
   * (Bois-Franc, where rem.info tells riders to change between REM branches).
   */
  interchange: boolean
}

export interface MapPath {
  id: string
  line: LineKey
  color: string
  nodes: string[]
  /** Drawn dashed and labelled with an opening year. */
  opens?: number
}

export interface TransferLink {
  a: string
  b: string
}

export interface MapNetwork {
  nodes: Map<string, MapNode>
  paths: MapPath[]
  transfers: TransferLink[]
  /** Station ids at the end of a path that is in service, labelled in bold. */
  termini: Set<string>
}

/**
 * Official station names with their accents, as written by the STM
 * (stm.info/horaires-et-trajets/metro) and the REM (rem.info). The data files
 * store most names without accents, which is fine for slugs but not for a map
 * people will print. Names are identical in English and French.
 */
const OFFICIAL_NAMES: Record<string, string> = {
  "de-l-eglise": "De l’Église",
  prefontaine: "Préfontaine",
  "honore-beaugrand": "Honoré-Beaugrand",
  "cote-vertu": "Côte-Vertu",
  "du-college": "Du Collège",
  "cote-sainte-catherine": "Côte-Sainte-Catherine",
  vendome: "Vendôme",
  "lucien-l-allier": "Lucien-L’Allier",
  "square-victoria-oaci": "Square-Victoria–OACI",
  "place-d-armes": "Place-d’Armes",
  cremazie: "Crémazie",
  sauve: "Sauvé",
  "cote-des-neiges": "Côte-des-Neiges",
  "universite-de-montreal": "Université-de-Montréal",
  "edouard-montpetit": "Édouard-Montpetit",
  "d-iberville": "D’Iberville",
  "longueuil-universite-de-sherbrooke": "Longueuil–Université-de-Sherbrooke",
  "ile-des-soeurs": "Île-des-Sœurs",
  "gare-centrale-rem": "Gare Centrale",
  "cote-de-liesse-rem": "Côte-de-Liesse",
  "ile-bigras-rem": "Île-Bigras",
  "sainte-dorothee-rem": "Sainte-Dorothée",
  "anse-a-l-orme": "Anse-à-l’Orme",
  "yul-aeroport-de-montreal": "YUL-Aéroport-Montréal-Trudeau",
}

/** Stations of the REM in service that data/stations.json does not contain. */
const REM_ADDED_STATIONS: Record<string, { name: string; zone: string }> = {
  brossard: { name: "Brossard", zone: "B" },
  "du-quartier": { name: "Du Quartier", zone: "B" },
  "fairview-pointe-claire": { name: "Fairview–Pointe-Claire", zone: "A" },
  kirkland: { name: "Kirkland", zone: "A" },
}

/**
 * REM branches in service order, from rem.info. Bois-Franc is where the three
 * western branches meet: rem.info lists departures towards Deux-Montagnes,
 * Anse-à-l'Orme and Brossard there, and the Marie-Curie page says riders
 * transfer at Bois-Franc to reach Anse-à-l'Orme or Deux-Montagnes.
 */
const REM_PATHS: Array<{ id: string; nodes: string[]; opens?: number }> = [
  {
    id: "rem-trunk",
    nodes: [
      "brossard", "du-quartier", "panama", "ile-des-soeurs", "gare-centrale-rem",
      "mcgill-rem", "edouard-montpetit-rem", "canora", "ville-de-mont-royal",
      "cote-de-liesse-rem", "montpellier", "du-ruisseau", "bois-franc",
    ],
  },
  {
    id: "rem-deux-montagnes",
    nodes: [
      "bois-franc", "sunnybrooke", "pierrefonds-roxboro", "ile-bigras-rem",
      "sainte-dorothee-rem", "grand-moulin", "deux-montagnes",
    ],
  },
  {
    id: "rem-anse-a-l-orme",
    nodes: ["bois-franc", "des-sources", "fairview-pointe-claire", "kirkland", "anse-a-l-orme"],
  },
  // rem.info work schedule: "Airport Branch - In 2027". Its two stations,
  // Marie-Curie and YUL-Aéroport-Montréal-Trudeau, are listed "In construction".
  { id: "rem-airport", nodes: ["bois-franc", "marie-curie", "yul-aeroport-de-montreal"], opens: 2027 },
]

/** Zones published by rem.info where they differ from data/stations.json. */
const REM_ZONES: Record<string, string> = {
  "grand-moulin": "C",
  "deux-montagnes": "C",
}

/**
 * The schematic layout only needs a rough position for each station to decide
 * which way a line heads. These stations have no usable coordinates in the
 * data (missing, or placed out of their order along the line), so they are
 * positioned between, or beyond, their neighbours on the same branch.
 */
const REM_POSITION_RULES: Record<string, { between: [string, string]; t: number }> = {
  // Missing from the data. Extends the Île-des-Sœurs to Panama direction.
  "du-quartier": { between: ["ile-des-soeurs", "panama"], t: 2 },
  brossard: { between: ["ile-des-soeurs", "panama"], t: 3 },
  // Missing from the data (the data has "Pointe-Claire" and "Cedar Park" here).
  "fairview-pointe-claire": { between: ["des-sources", "anse-a-l-orme"], t: 1 / 3 },
  kirkland: { between: ["des-sources", "anse-a-l-orme"], t: 2 / 3 },
  // In the data, but west of Bois-Franc although it sits between Côte-de-Liesse and Du Ruisseau.
  montpellier: { between: ["cote-de-liesse-rem", "du-ruisseau"], t: 0.5 },
  // In the data, but near Pointe-Claire although it is in the Technoparc, between Bois-Franc and the airport.
  "marie-curie": { between: ["bois-franc", "yul-aeroport-de-montreal"], t: 0.5 },
}

/** Human-readable summary of every REM correction, printed by the generator. */
export const REM_NOTES: string[] = [
  "Brossard and Du Quartier (South Shore branch, in service) are missing from data/stations.json; the map adds them.",
  "Kirkland and Fairview–Pointe-Claire are missing; the data has REM stations named Pointe-Claire, Cedar Park, A-40 and Sainte-Anne-de-Bellevue, which rem.info does not list. The map uses rem.info's four Anse-à-l'Orme branch stations.",
  "Du Canal (REM) is not a rem.info station (the planned Griffintown–Bernard-Landry station is not open), so the map leaves it out.",
  "The data orders Du Ruisseau before Montpellier and leaves Bois-Franc as a dead end; rem.info's order is Côte-de-Liesse, Montpellier, Du Ruisseau, Bois-Franc, where the branches split.",
  "data/connections.json does not connect Gare Centrale to Île-des-Sœurs, so the South Shore branch is cut off from the rest of the REM in the data.",
  "rem.info puts Grand-Moulin and Deux-Montagnes in zone C; the data says B.",
  "The airport branch (Marie-Curie, YUL-Aéroport-Montréal-Trudeau) is modelled as open in the data; rem.info says it opens in 2027.",
]

const METRO_KEYS: Record<string, LineKey> = { green: "green", orange: "orange", yellow: "yellow", blue: "blue" }

function cleanName(s: DataStation): string {
  return OFFICIAL_NAMES[s.id] ?? s.name.replace(/ \((REM|Exo)\)$/, "")
}

function sameName(a: string, b: string): boolean {
  const key = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  return key(a) === key(b)
}

/**
 * exo's public line numbers, as printed on its signs and listed at
 * exo.quebec/en/trip-planner/train (checked 2026-11-28): 11 Vaudreuil/Hudson,
 * 12 Saint-Jérôme, 13 Mont-Saint-Hilaire, 14 Candiac, 15 Mascouche. The data
 * ids exo1 to exo5 are internal and must not be shown to riders as numbers.
 */
const EXO_LINE_NUMBERS: Record<string, number> = { exo1: 11, exo2: 12, exo3: 13, exo4: 14, exo5: 15 }

function exoNumber(lineId: string): number | null {
  return EXO_LINE_NUMBERS[lineId] ?? null
}

function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const kx = 111.32 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180))
  return Math.hypot((a.lng - b.lng) * kx, (a.lat - b.lat) * 110.57)
}

export function buildNetwork(): MapNetwork {
  const nodes = new Map<string, MapNode>()
  const paths: MapPath[] = []

  const ensureNode = (id: string, line: LineKey): MapNode => {
    let node = nodes.get(id)
    if (!node) {
      const s = stationById.get(id)
      const added = REM_ADDED_STATIONS[id]
      if (!s && !added) throw new Error(`Unknown station ${id}`)
      node = {
        id,
        name: s ? cleanName(s) : added.name,
        lat: s ? s.lat : NaN,
        lng: s ? s.lng : NaN,
        zone: REM_ZONES[id] ?? (s ? s.zone : added.zone),
        lines: [],
        exo: [],
        unopened: false,
        interchange: false,
      }
      nodes.set(id, node)
    }
    if (!node.lines.includes(line)) node.lines.push(line)
    return node
  }

  for (const line of dataLines) {
    const key = METRO_KEYS[line.id]
    if (!key) continue
    for (const id of line.stations) ensureNode(id, key)
    paths.push({ id: line.id, line: key, color: line.color, nodes: [...line.stations] })
  }

  const remColor = dataLines.find((l) => l.network === "rem")?.color ?? "#00B2A9"
  for (const p of REM_PATHS) {
    for (const id of p.nodes) ensureNode(id, "rem")
    paths.push({ id: p.id, line: "rem", color: remColor, nodes: [...p.nodes], opens: p.opens })
  }
  const airport = REM_PATHS.find((p) => p.opens)
  if (airport) for (const id of airport.nodes.slice(1)) nodes.get(id)!.unopened = true

  for (const [id, rule] of Object.entries(REM_POSITION_RULES)) {
    const a = nodes.get(rule.between[0])!
    const b = nodes.get(rule.between[1])!
    const n = nodes.get(id)!
    n.lat = a.lat + (b.lat - a.lat) * rule.t
    n.lng = a.lng + (b.lng - a.lng) * rule.t
  }

  // Walking transfers from the data. A REM station and a metro station with the
  // same name and the same coordinates are one interchange on the map (McGill,
  // Édouard-Montpetit). A link longer than 1 km by the data's own coordinates is
  // not drawn: data/connections.json lists Longueuil-Université-de-Sherbrooke to
  // Panama as a 700 m walk, but the two stations are about 7 km apart.
  const merge = new Map<string, string>()
  const transfers: TransferLink[] = []
  for (const c of dataConnections) {
    if (c.type !== "walk") continue
    const a = nodes.get(c.from)
    const b = nodes.get(c.to)
    if (!a || !b) continue
    if (distanceKm(a, b) > 1) continue
    if (sameName(a.name, b.name) && distanceKm(a, b) < 0.05) {
      const [keep, drop] = a.lines.includes("rem") ? [b, a] : [a, b]
      merge.set(drop.id, keep.id)
    } else {
      transfers.push({ a: a.id, b: b.id })
    }
  }
  for (const [drop, keep] of merge) {
    const d = nodes.get(drop)!
    const k = nodes.get(keep)!
    for (const l of d.lines) if (!k.lines.includes(l)) k.lines.push(l)
    nodes.delete(drop)
    for (const p of paths) p.nodes = p.nodes.map((id) => (id === drop ? keep : id))
  }

  // exo badges: a station on the map that has a walking transfer to an exo station.
  for (const c of dataConnections) {
    if (c.type !== "walk") continue
    for (const [mine, other] of [[c.from, c.to], [c.to, c.from]] as const) {
      const id = merge.get(mine) ?? mine
      const node = nodes.get(id)
      const exoStation = stationById.get(other)
      if (!node || !exoStation || exoStation.network !== "exo") continue
      if (distanceKm(node, exoStation) > 1) continue
      for (const lid of exoStation.lineIds) {
        const n = exoNumber(lid)
        if (n !== null && !node.exo.includes(n)) node.exo.push(n)
      }
    }
  }
  // Exo trains to Mont-Saint-Hilaire leave from Gare Centrale itself; the data
  // links them to both Bonaventure and Gare Centrale, so keep the badge on one.
  const bonaventure = nodes.get("bonaventure")
  const gareCentrale = nodes.get("gare-centrale-rem")
  if (bonaventure && gareCentrale) {
    bonaventure.exo = bonaventure.exo.filter((n) => !gareCentrale.exo.includes(n))
  }
  for (const n of nodes.values()) n.exo.sort((x, y) => x - y)

  const termini = new Set<string>()
  const degree = new Map<string, number>()
  for (const p of paths) {
    for (let i = 0; i + 1 < p.nodes.length; i++) {
      for (const id of [p.nodes[i], p.nodes[i + 1]]) degree.set(id, (degree.get(id) ?? 0) + 1)
    }
  }
  for (const p of paths) {
    for (const id of [p.nodes[0], p.nodes[p.nodes.length - 1]]) {
      if (degree.get(id) === 1 && !nodes.get(id)!.unopened) termini.add(id)
    }
  }

  const linked = new Set(transfers.flatMap((t) => [t.a, t.b]))
  for (const n of nodes.values()) {
    n.interchange = n.lines.length > 1 || linked.has(n.id) || (degree.get(n.id) ?? 0) >= 3
    if (!Number.isFinite(n.lat) || !Number.isFinite(n.lng)) throw new Error(`No position for ${n.id}`)
  }
  return { nodes, paths, transfers, termini }
}
