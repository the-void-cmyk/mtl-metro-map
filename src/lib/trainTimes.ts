// First and last trains per station, line and direction, read from
// data/train-times.json. That file is generated from the STM, REM and exo GTFS
// schedule feeds by scripts/extract-train-times.py; never edit it by hand.
//
// Server-side only: it imports the whole generated file. Client components
// must receive the few values they need as props (see RouteTimePlan).

import data from '../../data/train-times.json'
import { getLineById } from './stations'
import { DAY_TYPES, formatIsoDate, formatServiceTime, isAfterMidnight } from './serviceTime'
import type { DayType, ServiceDays } from './serviceTime'
import type { Locale } from './i18n'
import type { Line, RouteResult, Segment, Station } from './types'

export interface DayCell {
  first: string
  last: string
  /** Number of departures that day. */
  n: number
  /** exo only: where that particular train ends. */
  firstTo?: string
  lastTo?: string
}

export interface Toward {
  /** Official spelling, from the feed. */
  name: string
  /** Repo station id, or null when the station is not in data/stations.json. */
  id: string | null
}

export interface TrainRow {
  key: string
  line: string
  toward: Toward[]
  days: Record<DayType, DayCell | null>
  /**
   * Only when this station's trains follow more than one stop pattern (short
   * trips, express trains, REM branches): the same times split by pattern.
   * `p` indexes the row's patterns, `patterns[key]` in the data file.
   */
  groups?: Array<{ p: number; days: Record<DayType, DayCell | null> }>
}

type FeedKey = 'stm' | 'rem' | 'exo'

interface FeedStamp {
  operator: string
  source: string
  version: string
  validFrom: string
  validUntil: string
}

interface TrainTimesFile {
  generated: {
    on: string
    publishedWeek: { from: string; to: string }
    feeds: Record<FeedKey, FeedStamp>
  }
  unmatched: string[]
  stations: Record<string, TrainRow[]>
  /** Per row key, the distinct stop patterns (station ids in order) of its trains. */
  patterns: Record<string, string[][]>
}

const file = data as unknown as TrainTimesFile

const FEED_OF_NETWORK: Record<Station['network'], FeedKey> = { metro: 'stm', rem: 'rem', exo: 'exo' }

// ---------------------------------------------------------------------------
// Data access
// ---------------------------------------------------------------------------

export function getStationTrainRows(stationId: string): TrainRow[] {
  return file.stations[stationId] ?? []
}

/** The station is open but could not be matched to the operator's feed by name. */
export function isUnmatchedStation(stationId: string): boolean {
  return file.unmatched.includes(stationId)
}

export function getScheduleStamp(network: Station['network']) {
  const feed = file.generated.feeds[FEED_OF_NETWORK[network]]
  return { operator: feed.operator, source: feed.source, validUntil: feed.validUntil, readOn: file.generated.on }
}

export function toServiceDays(row: TrainRow): ServiceDays {
  const days = {} as ServiceDays
  for (const d of DAY_TYPES) {
    const c = row.days[d]
    days[d] = c ? { first: c.first, last: c.last } : null
  }
  return days
}

/** Every station the operator's data knows on a line, from the row patterns. */
function knownStationsOfLine(lineId: string): Set<string> {
  const known = new Set<string>()
  for (const [key, seqs] of Object.entries(file.patterns)) {
    if (key.startsWith(`${lineId}:`)) for (const seq of seqs) for (const id of seq) known.add(id)
  }
  return known
}

/** Indexes of the row's stop patterns that call at the start and later at the end. */
function patternsServing(row: TrainRow, startId: string, endId: string): number[] {
  return (file.patterns[row.key] ?? []).flatMap((seq, i) => {
    const a = seq.indexOf(startId)
    const b = seq.indexOf(endId)
    return a >= 0 && b > a ? [i] : []
  })
}

/**
 * The trains a rider can take for one leg of a route, as a row: the first
 * and last departure from the leg's first station of the trains whose stop
 * pattern also calls at the leg's last station (the last one the operator's
 * data knows).
 *
 * - Metro: one row matches, the direction of travel.
 * - REM: the route finder already splits a trip between the two western
 *   branches at Bois-Franc. On the trunk, trains to both branches serve the
 *   leg (Brossard to McGill), so the matching rows are merged and each time
 *   says which branch that train is going to.
 * - exo: only the stop patterns that serve both ends count, so an express
 *   train that skips the rider's stop, or a Saturday train that ends at De la
 *   Concorde before reaching Vendome, is never offered.
 *
 * If no train in the data makes the leg, the result is null rather than a guess.
 */
export function getSegmentRow(segment: Segment): TrainRow | null {
  const startId = segment.startStation.id
  const following = segment.stations.slice(1).map((s) => s.id)
  const known = knownStationsOfLine(segment.line.id)
  const end = [...following].reverse().find((id) => known.has(id))
  if (!end) return null

  const legRows: TrainRow[] = []
  for (const row of getStationTrainRows(startId)) {
    if (row.line !== segment.line.id) continue
    const serving = patternsServing(row, startId, end)
    if (!serving.length) continue
    // Without groups, every train of this row at this station follows the
    // one pattern, and it serves the leg.
    legRows.push(row.groups ? keepPatterns(row, serving) : row)
  }
  if (legRows.length === 0) return null
  return legRows.length === 1 ? legRows[0] : mergeRows(legRows)
}

function combine(cells: Array<DayCell & { to?: string }>): DayCell | null {
  if (!cells.length) return null
  const first = cells.reduce((a, c) => (c.first < a.first ? c : a))
  const last = cells.reduce((a, c) => (c.last > a.last ? c : a))
  return {
    first: first.first,
    last: last.last,
    // Each train follows exactly one pattern and goes to one terminus, so
    // the counts add up.
    n: cells.reduce((sum, c) => sum + c.n, 0),
    firstTo: first.firstTo ?? first.to,
    lastTo: last.lastTo ?? last.to,
  }
}

/** The row restricted to the trains of the given stop patterns. */
function keepPatterns(row: TrainRow, serving: number[]): TrainRow {
  const groups = (row.groups ?? []).filter((g) => serving.includes(g.p))
  const days = {} as Record<DayType, DayCell | null>
  for (const d of DAY_TYPES) days[d] = combine(groups.map((g) => g.days[d]).filter((c): c is DayCell => !!c))
  // A direction row lists several destinations; keep those the patterns end at.
  const seqs = file.patterns[row.key] ?? []
  const ends = new Set(serving.map((i) => seqs[i][seqs[i].length - 1]))
  const toward = row.toward.length > 1 ? row.toward.filter((t) => t.id && ends.has(t.id)) : row.toward
  return { key: row.key, line: row.line, toward: toward.length ? toward : row.toward, days }
}

/** Several terminus rows serving the same leg (REM trunk): merged, each time naming its branch. */
function mergeRows(rows: TrainRow[]): TrainRow {
  const days = {} as Record<DayType, DayCell | null>
  for (const d of DAY_TYPES) {
    days[d] = combine(rows.flatMap((r) => (r.days[d] ? [{ ...r.days[d]!, to: r.toward[0]?.name }] : [])))
  }
  return { key: rows[0].key, line: rows[0].line, toward: rows.flatMap((r) => r.toward), days }
}

export interface LegTimes {
  station: Station
  line: Line
  row: TrainRow | null
}

export interface RouteTrainTimes {
  /** The first train boarded. */
  boarding: LegTimes | null
  /** Each later train, boarded at a transfer station. */
  connections: LegTimes[]
}

export function getRouteTrainTimes(route: RouteResult): RouteTrainTimes {
  const legs = route.segments.map((segment) => ({
    station: segment.startStation,
    line: segment.line,
    row: getSegmentRow(segment),
  }))
  return { boarding: legs[0] ?? null, connections: legs.slice(1) }
}

// ---------------------------------------------------------------------------
// Wording, shared by the pages, the FAQ, meta descriptions and JSON-LD so they
// all state the same values.
// ---------------------------------------------------------------------------

const DAY_LABEL: Record<Locale, Record<DayType, string>> = {
  en: { weekday: 'Weekdays', saturday: 'Saturday', sunday: 'Sunday' },
  fr: { weekday: 'Semaine', saturday: 'Samedi', sunday: 'Dimanche' },
}

export function dayLabel(day: DayType, locale: Locale): string {
  return DAY_LABEL[locale][day]
}

/**
 * "on weekdays", "on Saturdays and Sundays", "every day". With `night`, for a
 * time after midnight: "on weekday and Sunday nights", "every night". French:
 * "en semaine", "la fin de semaine", "tous les jours", and at night "les soirs
 * de semaine et le dimanche soir", "tous les soirs".
 */
function whenPhrase(days: DayType[], locale: Locale, night = false): string {
  const has = (d: DayType) => days.includes(d)
  if (locale === 'fr') {
    if (night) {
      if (days.length === 3) return 'tous les soirs'
      if (has('saturday') && has('sunday') && !has('weekday')) return 'le samedi et le dimanche soir'
      return days.map((d) => (d === 'weekday' ? 'les soirs de semaine' : d === 'saturday' ? 'le samedi soir' : 'le dimanche soir')).join(' et ')
    }
    if (days.length === 3) return 'tous les jours'
    if (has('saturday') && has('sunday')) return 'la fin de semaine'
    return days.map((d) => (d === 'weekday' ? 'en semaine' : d === 'saturday' ? 'le samedi' : 'le dimanche')).join(' et ')
  }
  if (night) {
    if (days.length === 3) return 'every night'
    return `on ${days.map((d) => (d === 'weekday' ? 'weekday' : d === 'saturday' ? 'Saturday' : 'Sunday')).join(' and ')} nights`
  }
  if (days.length === 3) return 'every day'
  return `on ${days.map((d) => (d === 'weekday' ? 'weekdays' : d === 'saturday' ? 'Saturdays' : 'Sundays')).join(' and ')}`
}

/** Group the days that share a value, in weekday, Saturday, Sunday order. */
function groupDays(row: TrainRow, pick: (c: DayCell) => string): Array<{ value: string; days: DayType[] }> {
  const groups: Array<{ value: string; days: DayType[] }> = []
  for (const d of DAY_TYPES) {
    const c = row.days[d]
    if (!c) continue
    const value = pick(c)
    const g = groups.find((x) => x.value === value)
    if (g) g.days.push(d)
    else groups.push({ value, days: [d] })
  }
  return groups
}

/**
 * Joins groups that may already contain "and": "A, and B" / "A, et B" for two,
 * "A, B, and C" / "A, B et C" for three.
 */
function joinGroups(items: string[], locale: Locale): string {
  if (items.length <= 1) return items.join('')
  if (items.length === 2) return `${items[0]}, ${locale === 'fr' ? 'et' : 'and'} ${items[1]}`
  return `${items.slice(0, -1).join(', ')}${locale === 'fr' ? ' et ' : ', and '}${items[items.length - 1]}`
}

/** "at 12:35 a.m. on weekday and Sunday nights, and at 1:05 a.m. on Saturday nights". */
function timesPhrase(row: TrainRow, pick: (c: DayCell) => string, locale: Locale): string {
  const at = locale === 'fr' ? 'à' : 'at'
  return joinGroups(
    groupDays(row, pick).map((g) => `${at} ${formatServiceTime(g.value, locale, true)} ${whenPhrase(g.days, locale, isAfterMidnight(g.value))}`),
    locale
  )
}

export function towardText(row: TrainRow, locale: Locale): string {
  const names = row.toward.map((t) => t.name).join(' / ')
  return locale === 'fr' ? `vers ${names}` : `toward ${names}`
}

/** "de la station Angrignon" / "de la gare Sainte-Thérèse", which also avoids elision. */
export function fromStationFr(station: Station): string {
  return `de la ${station.network === 'exo' ? 'gare' : 'station'} ${station.name}`
}

/** "Green Line train" / "train de la ligne verte", "REM train", "exo train". */
function trainOf(lineId: string, locale: Locale): string {
  const line = getLineById(lineId)
  if (!line || line.network === 'exo') return locale === 'fr' ? "train d'exo" : 'exo train'
  if (line.network === 'rem') return locale === 'fr' ? 'train du REM' : 'REM train'
  return locale === 'fr' ? `train de la ${line.nameFr.charAt(0).toLowerCase()}${line.nameFr.slice(1)}` : `${line.name} train`
}

function noServiceDays(row: TrainRow): DayType[] {
  return DAY_TYPES.filter((d) => !row.days[d])
}

/**
 * Full sentence for one direction at one station, for FAQ answers:
 * "From Angrignon, the first Green Line train toward Honoré-Beaugrand leaves
 * at 5:30 a.m. every day. The last one leaves at ..."
 */
export function legSentence(station: Station, row: TrainRow, locale: Locale): string {
  const fr = locale === 'fr'
  const train = trainOf(row.line, locale)
  const toward = towardText(row, locale)
  const first = timesPhrase(row, (c) => c.first, locale)
  const last = timesPhrase(row, (c) => c.last, locale)
  const missing = noServiceDays(row)
  const parts: string[] = []
  if (fr) {
    parts.push(`Au départ ${fromStationFr(station)}, le premier ${train} ${toward} part ${first}.`)
    parts.push(`Le dernier part ${last}.`)
    if (missing.length) parts.push(`Aucun train ne part dans cette direction ${whenPhrase(missing, locale)}.`)
  } else {
    parts.push(`From ${station.name}, the first ${train} ${toward} leaves ${first}.`)
    parts.push(`The last one leaves ${last}.`)
    if (missing.length) parts.push(`No train leaves in this direction ${whenPhrase(missing, locale)}.`)
  }
  return parts.join(' ').replace(/([ap]\.m\.)\./g, '$1')
}

/** The FAQ answer about first and last trains on a route page. */
export function routeTrainsAnswer(times: RouteTrainTimes, locale: Locale): string | null {
  const fr = locale === 'fr'
  const b = times.boarding
  if (!b || !b.row) return null
  const parts = [legSentence(b.station, b.row, locale)]
  for (const c of times.connections) {
    if (c.row) {
      const last = timesPhrase(c.row, (x) => x.last, locale)
      parts.push(fr
        ? `Ce trajet comprend une correspondance à ${c.station.name}, où le dernier ${trainOf(c.row.line, locale)} ${towardText(c.row, locale)} part ${last}. Pour un trajet tard le soir, assurez-vous d'y arriver avant ce départ.`
        : `This trip includes a change at ${c.station.name}, where the last ${trainOf(c.row.line, locale)} ${towardText(c.row, locale)} leaves ${last}. On a late trip, make sure you get there before it leaves.`)
    } else {
      parts.push(fr
        ? `Ce trajet comprend une correspondance à ${c.station.name}. Nous n'avons pas l'horaire de ce train, alors vérifiez-le auprès de l'exploitant avant un trajet tard le soir.`
        : `This trip includes a change at ${c.station.name}. We do not have that train's schedule, so check it with the operator before a late trip.`)
    }
  }
  return parts.join(' ').replace(/([ap]\.m\.)\./g, '$1')
}

/** Earliest first and latest last departure of the station on weekdays, or null. */
function weekdaySpan(rows: TrainRow[]): { first: string; last: string; single: TrainRow | null } | null {
  const cells = rows.map((r) => r.days.weekday).filter((c): c is DayCell => !!c)
  if (!cells.length) return null
  const first = cells.reduce((a, c) => (c.first < a ? c.first : a), cells[0].first)
  const last = cells.reduce((a, c) => (c.last > a ? c.last : a), cells[0].last)
  return { first, last, single: rows.length === 1 ? rows[0] : null }
}

/**
 * One sentence for a station's meta description, or null when there is
 * nothing true and short to say.
 */
export function stationHoursSentence(rows: TrainRow[], locale: Locale): string | null {
  const span = weekdaySpan(rows)
  if (!span) return null
  const fr = locale === 'fr'
  const f = formatServiceTime(span.first, locale, true)
  const l = formatServiceTime(span.last, locale, true)
  const noWeekend = rows.every((r) => !r.days.saturday && !r.days.sunday)
  let s: string
  if (span.single) {
    const toward = towardText(span.single, locale)
    s = fr
      ? `En semaine, le premier train ${toward} part à ${f} et le dernier à ${l}.`
      : `On weekdays, the first train ${toward} leaves at ${f} and the last at ${l}.`
  } else {
    s = fr
      ? `En semaine, les trains partent de ${f} à ${l} selon la direction.`
      : `On weekdays, trains leave from ${f} to ${l}, depending on the direction.`
  }
  if (noWeekend) s += fr ? ' Aucun train la fin de semaine.' : ' No trains on weekends.'
  return s.replace(/([ap]\.m\.)\./g, '$1')
}

/** "Weekdays 5:40 a.m. to 12:45 a.m.; Saturday ...; Sunday no service" for JSON-LD. */
export function rowHoursValue(row: TrainRow, locale: Locale): string {
  return DAY_TYPES.map((d) => {
    const c = row.days[d]
    const label = dayLabel(d, locale)
    if (!c) return `${label} ${locale === 'fr' ? 'aucun service' : 'no service'}`
    const range = `${formatServiceTime(c.first, locale, true)} ${locale === 'fr' ? 'à' : 'to'} ${formatServiceTime(c.last, locale, true)}`
    return `${label} ${range}`
  }).join('; ')
}

export function rowName(row: TrainRow, locale: Locale): string {
  const line = getLineById(row.line)
  const lineName = line ? (locale === 'fr' ? line.nameFr : line.name) : row.line
  return `${lineName} ${towardText(row, locale)}`
}

/** Freshness line for the schedule card. */
export function scheduleSourceText(network: Station['network'], locale: Locale, today = new Date()): string {
  const stamp = getScheduleStamp(network)
  const until = formatIsoDate(stamp.validUntil, locale)
  const read = formatIsoDate(stamp.readOn, locale)
  const expired = today.toISOString().slice(0, 10) > stamp.validUntil
  const fr = locale === 'fr'
  const who = fr
    ? { STM: 'la STM', REM: 'le REM', exo: 'exo' }[stamp.operator] ?? stamp.operator
    : { STM: 'the STM', REM: 'the REM', exo: 'exo' }[stamp.operator] ?? stamp.operator
  if (expired) {
    return fr
      ? `Heures régulières tirées des données d'horaire publiées par ${who}, qui étaient valides jusqu'au ${until}. Cette période est terminée, alors vérifiez l'horaire actuel auprès de l'exploitant.`
      : `Regular times from the schedule data published by ${who}, which was valid until ${until}. That period has ended, so check the current schedule with the operator.`
  }
  return fr
    ? `Heures régulières tirées des données d'horaire publiées par ${who}, consultées le ${read} et valides jusqu'au ${until}. Les jours fériés, les travaux et les incidents peuvent modifier le service.`
    : `Regular times from the schedule data published by ${who}, read on ${read}, and valid until ${until}. Holidays, works and incidents can change service.`
}
