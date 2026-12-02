// Core types for the Montreal Metro route finder

export interface Station {
  id: string
  name: string
  nameFr: string
  slug: string
  lineIds: string[]
  network: 'metro' | 'rem' | 'exo'
  zone: 'A' | 'B' | 'C' | 'D' | 'AB' | 'ABC' | 'ABCD'
  lat: number
  lng: number
  accessible: boolean
  // First and last train times are not stored here. They are generated per
  // line and direction from the operators' schedule feeds into
  // data/train-times.json (see src/lib/trainTimes.ts).
  exoLine?: string // for Exo commuter trains
  // Year the station is expected to enter service. Set only while the station
  // is still closed to riders; remove the field the day it opens.
  opens?: string
}

export interface Line {
  id: string
  name: string
  nameFr: string
  color: string // hex color
  textColor: string // text color for contrast
  network: 'metro' | 'rem' | 'exo'
  stations: string[] // ordered station IDs
  // For a branched line (the REM): a station listed here starts a branch and
  // is not joined to the station before it in `stations`. The value is the
  // station the branch leaves from, or null when that is not published yet.
  branchStarts?: Record<string, string | null>
  // For a line that runs several services over shared track (the REM): the
  // minutes the route finder charges for changing from one service to another
  // at a junction, in place of the usual transfer penalty.
  serviceChangeMinutes?: number
}

export interface Connection {
  from: string // station ID
  to: string // station ID
  lineId: string
  travelTime: number // minutes
  type: 'rail' | 'walk'
  distance?: number // meters, for walking connections
  // For a line that runs several services over shared track (the REM): the
  // services that run over this link. The route finder treats each service as
  // its own route, so a trip that needs two services shows a change of train.
  services?: string[]
}

export interface Transfer {
  stationId: string
  stationName: string
  fromLine: string
  toLine: string
  walkTime: number // minutes
}

export interface Segment {
  line: Line
  stations: Station[]
  startStation: Station
  endStation: Station
  stops: number
  time: number // minutes
}

export interface FareInfo {
  zones: string[]
  price: number
  currency: string
  ticketType: string
  validityMinutes: number
}

export type RouteLabel = 'fastest' | 'fewest-transfers' | 'alternative'

export interface RouteResult {
  from: Station
  to: Station
  totalTime: number // minutes
  stops: number
  transfers: Transfer[]
  segments: Segment[]
  fare: FareInfo
  distance: number // approximate km
  path: Station[] // ordered list of all stations
  label?: RouteLabel
}

export interface RouteComparison {
  primary: RouteResult
  alternatives: RouteResult[]
}

export interface PopularRoute {
  toSlug: string
  toName: string
  views: number
  time: number // minutes
  stops: number
}

export interface SitemapEntry {
  url: string
  type: 'route' | 'station' | 'line' | 'static'
  addedAt: string
  lastModified: string
  priority: number
}

export type CTRVariant = 'A' | 'B' | 'C' | 'D'

export interface Landmark {
  id: string
  name: string
  nameFr: string
  nearestStation: string
  category: 'sports' | 'tourism' | 'parks' | 'education' | 'shopping' | 'culture' | 'transport'
  description: string
  descriptionFr: string
  walkNote?: string
  walkNoteFr?: string
}
