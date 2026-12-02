import type { Metadata } from "next"
import Link from "next/link"
import { locales } from "@/lib/i18n"
import type { Locale } from "@/lib/i18n"
import { getLineById } from "@/lib/stations"
import { generateBreadcrumbSchema } from "@/lib/seo"
import Breadcrumbs from "@/components/Breadcrumbs"
import SchemaMarkup from "@/components/SchemaMarkup"
import type { Line } from "@/lib/types"

// ---------------------------------------------------------------------------
// Metro, REM and night bus hours.
//
// Every time and frequency below was copied by hand from the official pages
// on 2026-11-28:
//   - STM station pages, "First and last passages" and "Frequency of
//     departures" (https://www.stm.info/en/schedules-and-routes/metro-<Station>)
//     for the eight terminus stations, plus Berri-UQAM and Snowdon.
//   - STM night network guide
//     (https://www.stm.info/en/network-guide/bus/guide-to-the-night-bus-network).
//   - rem.info hours of service (https://rem.info/en/travelling/hours-of-service)
//     and work schedule (https://rem.info/en/under-construction/work-schedule).
//
// The per-station firstTrain / lastTrain values in data/stations.json are a
// flat 05:30 / 01:00 for every metro station and 05:00 / 01:00 for every REM
// station, which does not match the STM or REM schedules, so this page does not
// read them. It does read line names, colours and terminus ids from the repo
// data, and the guard further down fails the build if a terminus listed here
// stops matching the repo's line definition.
// ---------------------------------------------------------------------------

const BASE = "https://mtlmetromap.com"
const NB = "\u00A0"

type Day = "weekday" | "saturday" | "sunday"
const DAYS: Day[] = ["weekday", "saturday", "sunday"]
type DayTimes = Record<Day, string>

const everyDay = (time: string): DayTimes => ({ weekday: time, saturday: time, sunday: time })

interface Departure {
  /** Repo station id, used to link the station page. */
  fromId?: string
  /** Official spelling, with accents (the repo's names have none). */
  from: string
  to: string
  first: DayTimes
  last: DayTimes
}

type MinuteRange = [number, number]

interface MetroLineSchedule {
  lineId: "green" | "orange" | "blue" | "yellow"
  departures: Departure[]
  frequency: { peak: MinuteRange; offPeak: MinuteRange; weekend: MinuteRange; station: string }
}

// STM terminus pages list the same first departure on weekdays, Saturday and
// Sunday, hence everyDay() for every metro "first" value.
const METRO: MetroLineSchedule[] = [
  {
    lineId: "green",
    departures: [
      { fromId: "angrignon", from: "Angrignon", to: "Honoré-Beaugrand", first: everyDay("05:30"), last: { weekday: "00:35", saturday: "01:05", sunday: "00:35" } },
      { fromId: "honore-beaugrand", from: "Honoré-Beaugrand", to: "Angrignon", first: everyDay("05:30"), last: { weekday: "00:38", saturday: "01:08", sunday: "00:38" } },
    ],
    frequency: { peak: [2, 4], offPeak: [3, 8], weekend: [6, 10], station: "Berri-UQAM" },
  },
  {
    lineId: "orange",
    departures: [
      { fromId: "cote-vertu", from: "Côte-Vertu", to: "Montmorency", first: everyDay("05:30"), last: { weekday: "00:30", saturday: "01:00", sunday: "00:30" } },
      { fromId: "montmorency", from: "Montmorency", to: "Côte-Vertu", first: everyDay("05:24"), last: { weekday: "00:33", saturday: "01:03", sunday: "00:33" } },
    ],
    frequency: { peak: [2, 4], offPeak: [3, 8], weekend: [6, 10], station: "Berri-UQAM" },
  },
  {
    lineId: "blue",
    departures: [
      { fromId: "snowdon", from: "Snowdon", to: "Saint-Michel", first: everyDay("05:30"), last: { weekday: "00:45", saturday: "01:15", sunday: "00:45" } },
      { fromId: "saint-michel", from: "Saint-Michel", to: "Snowdon", first: everyDay("05:30"), last: { weekday: "00:45", saturday: "01:15", sunday: "00:45" } },
    ],
    frequency: { peak: [3, 5], offPeak: [4, 8], weekend: [8, 10], station: "Snowdon" },
  },
  {
    lineId: "yellow",
    departures: [
      { fromId: "berri-uqam", from: "Berri-UQAM", to: "Longueuil-Université de Sherbrooke", first: everyDay("05:30"), last: { weekday: "01:00", saturday: "01:30", sunday: "01:00" } },
      { fromId: "longueuil-universite-de-sherbrooke", from: "Longueuil-Université de Sherbrooke", to: "Berri-UQAM", first: everyDay("05:30"), last: { weekday: "01:00", saturday: "01:30", sunday: "01:00" } },
    ],
    frequency: { peak: [4, 6], offPeak: [4, 10], weekend: [10, 10], station: "Berri-UQAM" },
  },
]

// Berri-UQAM page: the last Green and Orange line trains leave at the same
// time in all four directions.
const BERRI_LAST_GREEN_ORANGE: DayTimes = { weekday: "00:58", saturday: "01:28", sunday: "00:58" }

// rem.info hours of service. Its third column is labelled "Sunday and
// holidays", but the same page also says holidays follow the regular hours of
// that day, so this page labels the column "Sunday" and leaves holiday hours
// to rem.info.
const REM_DEPARTURES: Departure[] = [
  { from: "Brossard", to: "Deux-Montagnes", first: { weekday: "05:37", saturday: "05:30", sunday: "05:30" }, last: { weekday: "00:51", saturday: "01:21", sunday: "00:51" } },
  { from: "Brossard", to: "Anse-à-l'Orme", first: { weekday: "05:30", saturday: "05:37", sunday: "05:37" }, last: { weekday: "00:36", saturday: "01:06", sunday: "00:36" } },
  { from: "Deux-Montagnes", to: "Brossard", first: everyDay("05:30"), last: { weekday: "00:32", saturday: "00:58", sunday: "00:28" } },
  // rem.info's hours summary says 5:37, 1:06 and 0:36 on weekends, but REM's
  // own Anse-à-l'Orme station page and its GTFS feed both give 5:36, 1:03 and
  // 0:33 (re-read 2026-12-02). The station pages use the feed, so this row does too.
  { from: "Anse-à-l'Orme", to: "Brossard", first: everyDay("05:36"), last: { weekday: "00:34", saturday: "01:03", sunday: "00:33" } },
]

// Planned frequency, in seconds, from the same rem.info page.
const REM_FREQUENCY = [
  { fr: "Entre Brossard et Bois-Franc", en: "Brossard to Bois-Franc", peak: 210, offPeak: 420 },
  { fr: "Entre Bois-Franc et Deux-Montagnes", en: "Bois-Franc to Deux-Montagnes", peak: 420, offPeak: 900 },
  { fr: "Entre Anse-à-l'Orme et Bois-Franc", en: "Anse-à-l'Orme to Bois-Franc", peak: 840, offPeak: 900 },
]

const SOURCES = {
  fr: {
    metro: "https://www.stm.info/horaires-et-trajets/metro",
    night: "https://www.stm.info/guide-reseau/bus/reseau-nuit",
    remHours: "https://rem.info/fr/se-deplacer/horaire-de-service",
    remWork: "https://rem.info/fr/en-construction/calendrier-travaux",
  },
  en: {
    metro: "https://www.stm.info/en/schedules-and-routes/metro",
    night: "https://www.stm.info/en/network-guide/bus/guide-to-the-night-bus-network",
    remHours: "https://rem.info/en/travelling/hours-of-service",
    remWork: "https://rem.info/en/under-construction/work-schedule",
  },
}

// ---------------------------------------------------------------------------
// Repo guard: the termini above must be the two ends of each line in
// data/lines.json. If the repo's line data changes, the build fails here
// instead of the page silently pairing times with the wrong stations.
// ---------------------------------------------------------------------------

const METRO_LINES: Array<{ line: Line; schedule: MetroLineSchedule }> = METRO.map((schedule) => {
  const line = getLineById(schedule.lineId)
  if (!line) throw new Error(`schedule page: line "${schedule.lineId}" is missing from data/lines.json`)
  const ends = [line.stations[0], line.stations[line.stations.length - 1]].sort().join("|")
  const listed = schedule.departures.map((d) => d.fromId ?? "").sort().join("|")
  if (ends !== listed) {
    throw new Error(`schedule page: termini for "${line.id}" are ${ends} in data/lines.json but ${listed} here`)
  }
  return { line, schedule }
})
const REM_LINE = getLineById("rem-a")

// ---------------------------------------------------------------------------
// Time helpers. Times are "HH:MM" on the 24-hour clock; anything before 4:00
// belongs to the previous service day, so 00:35 sorts after 23:00.
// ---------------------------------------------------------------------------

function serviceMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number)
  return (h < 4 ? h + 24 : h) * 60 + m
}

/** "0 h 35" in French, "12:35 a.m." in English. `prose` drops ":00" ("1 h", "1 a.m."). */
function fmt(time: string, locale: Locale, prose = false): string {
  const [h, m] = time.split(":").map(Number)
  const mm = String(m).padStart(2, "0")
  if (locale === "fr") return prose && m === 0 ? `${h}${NB}h` : `${h}${NB}h${NB}${mm}`
  const h12 = h % 12 === 0 ? 12 : h % 12
  const suffix = h < 12 ? "a.m." : "p.m."
  return prose && m === 0 ? `${h12}${NB}${suffix}` : `${h12}:${mm}${NB}${suffix}`
}

function span(times: string[]): [string, string] {
  const sorted = [...times].sort((a, b) => serviceMinutes(a) - serviceMinutes(b))
  return [sorted[0], sorted[sorted.length - 1]]
}

function fmtSpan([a, b]: [string, string], locale: Locale): string {
  if (a === b) return fmt(a, locale, true)
  return locale === "fr" ? `${fmt(a, locale, true)} à ${fmt(b, locale, true)}` : `${fmt(a, locale, true)} to ${fmt(b, locale, true)}`
}

function between([a, b]: [string, string], locale: Locale): string {
  if (a === b) return locale === "fr" ? `à ${fmt(a, locale, true)}` : `at ${fmt(a, locale, true)}`
  return locale === "fr" ? `entre ${fmt(a, locale, true)} et ${fmt(b, locale, true)}` : `between ${fmt(a, locale, true)} and ${fmt(b, locale, true)}`
}

function fmtMinutes([a, b]: MinuteRange, locale: Locale): string {
  if (a === b) return `${a}${NB}min`
  return locale === "fr" ? `${a} à ${b}${NB}min` : `${a} to ${b}${NB}min`
}

function fmtSeconds(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return s === 0 ? `${m}${NB}min` : `${m}${NB}min${NB}${s}${NB}s`
}

const isEveryDay = (t: DayTimes) => t.weekday === t.saturday && t.weekday === t.sunday

// ---------------------------------------------------------------------------
// Figures derived from the tables, so the summary, intro and FAQ can never
// disagree with the tables they summarise.
// ---------------------------------------------------------------------------

const metroDepartures = METRO.flatMap((l) => l.departures)

const firstCounts = new Map<string, number>()
for (const d of metroDepartures) for (const day of DAYS) firstCounts.set(d.first[day], (firstCounts.get(d.first[day]) ?? 0) + 1)
const FIRST_USUAL = [...firstCounts.entries()].sort((a, b) => b[1] - a[1])[0][0]
const FIRST_EXCEPTIONS = metroDepartures.filter((d) => DAYS.some((day) => d.first[day] !== FIRST_USUAL))

const LAST_SPAN: Record<Day, [string, string]> = {
  weekday: span(metroDepartures.map((d) => d.last.weekday)),
  saturday: span(metroDepartures.map((d) => d.last.saturday)),
  sunday: span(metroDepartures.map((d) => d.last.sunday)),
}
const SUNDAY_LIKE_WEEKDAY = LAST_SPAN.sunday[0] === LAST_SPAN.weekday[0] && LAST_SPAN.sunday[1] === LAST_SPAN.weekday[1]

// How much later the Saturday last train leaves, if it is the same everywhere.
const saturdayShifts = new Set(metroDepartures.map((d) => serviceMinutes(d.last.saturday) - serviceMinutes(d.last.weekday)))
const SATURDAY_SHIFT = saturdayShifts.size === 1 ? [...saturdayShifts][0] : null

const LATEST_SATURDAY_LINES = METRO_LINES.filter(({ schedule }) =>
  schedule.departures.some((d) => d.last.saturday === LAST_SPAN.saturday[1])
)

const WEEKEND_FREQ: MinuteRange = [
  Math.min(...METRO.map((l) => l.frequency.weekend[0])),
  Math.max(...METRO.map((l) => l.frequency.weekend[1])),
]

const remFirstSpan = span(REM_DEPARTURES.flatMap((d) => DAYS.map((day) => d.first[day])))
const remLastSpan = {
  weekday: span(REM_DEPARTURES.map((d) => d.last.weekday)),
  saturday: span(REM_DEPARTURES.map((d) => d.last.saturday)),
}

const BERRI_SUNDAY_LIKE_WEEKDAY = BERRI_LAST_GREEN_ORANGE.sunday === BERRI_LAST_GREEN_ORANGE.weekday
const YELLOW_FROM_BERRI: Departure = (() => {
  const d = METRO.find((l) => l.lineId === "yellow")?.departures.find((dep) => dep.fromId === "berri-uqam")
  if (!d) throw new Error("schedule page: Yellow line departure from Berri-UQAM is missing")
  return d
})()

const lineNameFr = (line: Line) => line.nameFr.charAt(0).toLowerCase() + line.nameFr.slice(1)
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** French "de" with elision before a vowel: "de Montmorency", "d'Angrignon". */
const deFr = (name: string) => (/^[aeiouyàâéèêîôû]/i.test(name) ? `d'${name}` : `de ${name}`)

function listFr(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} et ${items[items.length - 1]}`
}
/**
 * English times end in "a.m.", so a sentence that ends on a time would get a
 * second period ("1:30 a.m.."). Collapse it. Usable as a plain call or as a
 * template tag.
 */
function endSentence(text: string | TemplateStringsArray, ...values: unknown[]): string {
  const s = typeof text === "string"
    ? text
    : text.reduce((acc, part, i) => acc + part + (i < values.length ? String(values[i]) : ""), "")
  return s.replace(/([ap]\.m\.)\./g, "$1")
}

function listEn(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`
}

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

function getCopy(locale: Locale) {
  const fr = locale === "fr"
  const t = (time: string) => fmt(time, locale, true)

  const firstExceptionText = FIRST_EXCEPTIONS.map((d) =>
    fr ? `${t(d.first.weekday)} au départ ${deFr(d.from)}` : `${t(d.first.weekday)} from ${d.from}`
  )
  const berriWhen = fr
    ? BERRI_SUNDAY_LIKE_WEEKDAY ? "en semaine et le dimanche" : "en semaine"
    : BERRI_SUNDAY_LIKE_WEEKDAY ? "on weekdays and Sundays" : "on weekdays"
  const weekdayAndSunday = fr
    ? SUNDAY_LIKE_WEEKDAY ? "en semaine et le dimanche" : "en semaine"
    : SUNDAY_LIKE_WEEKDAY ? "on weekdays and Sundays" : "on weekdays"

  const peakHours = fr ? "de 7\u00A0h à 9\u00A0h et de 16\u00A0h à 18\u00A0h" : "7 to 9 a.m. and 4 to 6 p.m."

  const latestSatLines = LATEST_SATURDAY_LINES.map(({ line }) => (fr ? lineNameFr(line) : line.name))
  const latestSatStations = LATEST_SATURDAY_LINES.flatMap(({ schedule }) =>
    schedule.departures.filter((d) => d.last.saturday === LAST_SPAN.saturday[1]).map((d) => d.from)
  )

  const peakByLine = METRO_LINES.map(({ line, schedule }) =>
    fr
      ? `${fmtMinutes(schedule.frequency.peak, locale).replace(`${NB}min`, " minutes")} sur la ${lineNameFr(line)}`
      : `${fmtMinutes(schedule.frequency.peak, locale).replace(`${NB}min`, " minutes")} on the ${line.name}`
  )

  const faqs = (fr
    ? [
        {
          q: `À quelle heure ferme le métro de Montréal${NB}?`,
          a: `${capitalize(weekdayAndSunday)}, les derniers métros quittent leur terminus ${between(LAST_SPAN.weekday, locale)}, selon la ligne. Le samedi, ils partent ${SATURDAY_SHIFT ? `${SATURDAY_SHIFT} minutes plus tard, ` : ""}${between(LAST_SPAN.saturday, locale)}. Ce sont les heures de départ au bout de la ligne${NB}: plus loin sur le parcours, le dernier train passe un peu plus tard.`,
        },
        {
          q: `À quelle heure est le dernier métro le samedi${NB}?`,
          a: `Le samedi, les derniers trains quittent leur terminus ${between(LAST_SPAN.saturday, locale)}, dans la nuit du samedi au dimanche. La ${listFr(latestSatLines)} ferme en dernier, avec un départ à ${t(LAST_SPAN.saturday[1])} ${listFr(latestSatStations.map(deFr))}. À Berri-UQAM, les derniers trains des lignes verte et orange partent à ${t(BERRI_LAST_GREEN_ORANGE.saturday)}.`,
        },
        {
          q: `À quelle heure ouvre le métro de Montréal${NB}?`,
          a: `Les premiers métros quittent leur terminus à ${t(FIRST_USUAL)} tous les jours${FIRST_EXCEPTIONS.length ? `, sauf ${listFr(FIRST_EXCEPTIONS.map((d) => `au départ ${deFr(d.from)}, où le premier train part à ${t(d.first.weekday)}`))}` : ""}.`,
        },
        {
          q: `À quelle fréquence passe le métro${NB}?`,
          a: `Aux heures de pointe en semaine (${peakHours}), un train passe toutes les ${listFr(peakByLine)}. La fin de semaine, comptez de ${WEEKEND_FREQ[0]} à ${WEEKEND_FREQ[1]} minutes entre deux trains, selon la ligne.`,
        },
        {
          q: `Comment se déplacer après la fermeture du métro${NB}?`,
          a: `Le réseau de bus de nuit de la STM prend le relais. Ses principales lignes, numérotées dans la série 300, circulent de 1${NB}h à 5${NB}h, 7 nuits sur 7, et desservent la majorité de l'île de Montréal, avec un passage toutes les 4 à 45 minutes selon le secteur.`,
        },
        {
          q: `Quel est l'horaire du REM${NB}?`,
          a: `Les premiers trains du REM quittent les terminus ${between(remFirstSpan, locale)}. Les derniers départs ont lieu ${between(remLastSpan.weekday, locale)} en semaine, et jusqu'à ${t(remLastSpan.saturday[1])} le samedi. Trois antennes sont en service, soit la Rive-Sud, Deux-Montagnes et Anse-à-l'Orme. L'antenne de l'aéroport est prévue pour 2027 selon le calendrier du REM.`,
        },
        {
          q: `Le bus 747 vers l'aéroport roule-t-il la nuit${NB}?`,
          a: `Oui. La ligne 747 YUL Aéroport / Centre-Ville circule 24 heures sur 24, 7 jours sur 7, et les lignes de nuit 356 et 378 se rendent aussi à l'aéroport.`,
        },
      ]
    : [
        {
          q: "What time does the Montreal metro close?",
          a: `${capitalize(weekdayAndSunday)}, the last metro trains leave their terminus ${between(LAST_SPAN.weekday, locale)}, depending on the line. On Saturdays they leave ${SATURDAY_SHIFT ? `${SATURDAY_SHIFT} minutes later, ` : ""}${between(LAST_SPAN.saturday, locale)}. These are departure times at the end of the line, so the last train reaches stations further along a little later.`,
        },
        {
          q: "What time is the last metro on Saturday?",
          a: `On Saturdays the last trains leave their terminus ${between(LAST_SPAN.saturday, locale)}, overnight into Sunday. The ${listEn(latestSatLines)} runs latest, with a last departure at ${t(LAST_SPAN.saturday[1])} from ${listEn(latestSatStations)}. At Berri-UQAM, the last Green and Orange line trains leave at ${t(BERRI_LAST_GREEN_ORANGE.saturday)}.`,
        },
        {
          q: "What time does the Montreal metro open?",
          a: `The first metro trains leave their terminus at ${t(FIRST_USUAL)} every day${FIRST_EXCEPTIONS.length ? `, except ${listEn(FIRST_EXCEPTIONS.map((d) => `from ${d.from}, where the first train leaves at ${t(d.first.weekday)}`))}` : ""}.`,
        },
        {
          q: "How often does the metro run?",
          a: `During weekday peak hours (${peakHours}), a train comes every ${listEn(peakByLine)}. On weekends, expect ${WEEKEND_FREQ[0]} to ${WEEKEND_FREQ[1]} minutes between trains, depending on the line.`,
        },
        {
          q: "How can I get around after the metro closes?",
          a: "The STM night bus network takes over. Its core routes, numbered in the 300s, run from 1 a.m. to 5 a.m. seven nights a week and cover most of the Island of Montréal, with a bus every 4 to 45 minutes depending on the area.",
        },
        {
          q: "What are the REM hours?",
          a: `The first REM trains leave their terminus ${between(remFirstSpan, locale)}. The last departures are ${between(remLastSpan.weekday, locale)} on weekdays, and as late as ${t(remLastSpan.saturday[1])} on Saturdays. Three branches are in service: the South Shore, Deux-Montagnes and Anse-à-l'Orme. The REM's schedule puts the airport branch in 2027.`,
        },
        {
          q: "Does the 747 airport bus run at night?",
          a: "Yes. The 747 YUL Airport / Downtown bus runs 24 hours a day, seven days a week, and night routes 356 and 378 also go to the airport.",
        },
      ]).map((f) => ({ q: f.q, a: endSentence(f.a) }))

  if (fr) {
    return {
      breadcrumb: "Horaire du métro",
      h1: `Horaire du métro de Montréal${NB}: premier et dernier métro`,
      intro: `Le métro de Montréal roule tous les jours. Les premiers trains quittent les terminus vers ${t(FIRST_USUAL)} et les derniers partent ${between(LAST_SPAN.weekday, locale)} ${weekdayAndSunday}, et ${between(LAST_SPAN.saturday, locale)} le samedi. Cette page donne l'heure exacte du premier et du dernier métro à chaque terminus, la fréquence des trains, l'horaire du REM et les bus de nuit qui prennent le relais après la fermeture.`,
      jump: "Sur cette page",
      nightChip: "Bus de nuit",
      faqChip: "FAQ",
      facts: [
        { label: "Premier métro", value: t(FIRST_USUAL), note: FIRST_EXCEPTIONS.length ? `Tous les jours (${listFr(firstExceptionText)})` : "Tous les jours" },
        { label: "Dernier métro en semaine", value: fmtSpan(LAST_SPAN.weekday, locale), note: SUNDAY_LIKE_WEEKDAY ? "Selon la ligne, et à la même heure le dimanche" : "Selon la ligne" },
        { label: "Dernier métro le samedi", value: fmtSpan(LAST_SPAN.saturday, locale), note: "Dans la nuit du samedi au dimanche" },
      ],
      byLineTitle: "Premier et dernier métro par ligne",
      byLineIntro: "Heures de départ aux terminus selon les horaires publiés par la STM. Plus loin sur la ligne, chaque train passe plus tard que l'heure affichée à son terminus de départ.",
      lastTrain: "Dernier métro",
      firstTrain: "Premier métro",
      from: "Départ de",
      towards: (to: string) => `vers ${to}`,
      days: { weekday: "Semaine", saturday: "Samedi", sunday: "Dimanche" } as Record<Day, string>,
      firstNote: (deps: Departure[]) => {
        if (deps.every((d) => isEveryDay(d.first)) && deps.every((d) => d.first.weekday === deps[0].first.weekday)) {
          return `Premier métro${NB}: ${fmt(deps[0].first.weekday, locale)} tous les jours, dans les deux directions.`
        }
        return `Premier métro, tous les jours${NB}: ${listFr(deps.map((d) => `${fmt(d.first.weekday, locale)} au départ ${deFr(d.from)}`))}.`
      },
      berriTitle: "Dernier métro au centre-ville",
      berri: `À Berri-UQAM, où se croisent les lignes verte, orange et jaune, les derniers trains des lignes verte et orange partent à ${t(BERRI_LAST_GREEN_ORANGE.weekday)} dans les quatre directions ${berriWhen}, et à ${t(BERRI_LAST_GREEN_ORANGE.saturday)} le samedi. Sur la ligne jaune, le dernier départ vers ${YELLOW_FROM_BERRI.to} a lieu à ${t(YELLOW_FROM_BERRI.last.weekday)} (${t(YELLOW_FROM_BERRI.last.saturday)} le samedi).`,
      freqTitle: "Fréquence des trains",
      freqHead: { line: "Ligne", peak: "Pointe", offPeak: "Hors pointe", weekend: "Fin de semaine" },
      freqNote: `Les heures de pointe vont ${peakHours}, en semaine. Fréquences publiées par la STM pour la station Berri-UQAM (Snowdon pour la ligne bleue). Elles varient un peu d'une station à l'autre.`,
      lineShort: (line: Line) => capitalize(line.nameFr.replace("Ligne ", "")),
      remTitle: "Horaire du REM",
      remIntro: `Le Réseau express métropolitain (REM) compte trois antennes en service${NB}: la Rive-Sud jusqu'à Brossard, Deux-Montagnes et Anse-à-l'Orme. L'antenne de l'aéroport Montréal-Trudeau n'est pas encore ouverte, et le REM prévoit sa mise en service en 2027.`,
      remFirst: "Premier départ",
      remLast: "Dernier départ",
      remFreqTitle: "Fréquence prévue",
      remFreqHead: { segment: "Tronçon", peak: "Pointe", offPeak: "Hors pointe" },
      remLink: "Voir la carte du REM",
      remNote: "Selon l'horaire de service publié par le REM.",
      nightTitle: `Après le métro${NB}: les bus de nuit`,
      night: [
        `Quand le métro ferme, le réseau de nuit de la STM prend le relais. Ses principales lignes circulent de 1${NB}h à 5${NB}h, 7 nuits sur 7, et desservent la majorité de l'île de Montréal. Selon le secteur, un bus passe toutes les 4 à 45 minutes. Les lignes de nuit portent un numéro de la série 300 et sont affichées en noir aux arrêts.`,
        "Pour l'aéroport, la ligne 747 YUL Aéroport / Centre-Ville circule 24 heures sur 24, 7 jours sur 7, et les lignes de nuit 356 et 378 s'y rendent aussi.",
        `De 19${NB}h${NB}30 à 5${NB}h${NB}30, toute personne seule ou accompagnée d'un enfant peut demander au chauffeur de descendre entre deux arrêts, en le prévenant un arrêt à l'avance.`,
      ],
      nightStm: "Lignes et plan du réseau de nuit sur stm.info",
      nightBuses: "Lignes d'autobus de la STM",
      holidaysTitle: "Jours fériés et horaires spéciaux",
      holidays: "Les heures de cette page correspondent aux horaires réguliers publiés par la STM et le REM. Un jour férié, lors d'un événement ou pendant des travaux, le service peut changer. Vérifiez l'état du service avant un départ tôt le matin ou tard le soir. Le REM publie la liste de ses jours fériés et l'horaire qui s'y applique sur sa page d'horaire de service.",
      holidaysStatus: "État du service en temps réel",
      holidaysRem: "Horaire de service du REM",
      faqTitle: "Questions fréquentes sur l'horaire du métro",
      faqs,
      planTitle: "Planifier votre déplacement",
      plan: [
        { href: "/trip", label: "Planifier un trajet STM" },
        { href: "/status", label: "État du service en temps réel" },
        { href: "/map", label: "Carte du métro de Montréal" },
        { href: "/buses", label: "Lignes d'autobus STM" },
        { href: "/fares", label: "Tarifs et zones" },
      ],
      linesTitle: "Les lignes",
      sourcesLabel: "Sources",
      sources: [
        { href: SOURCES.fr.metro, label: "premiers et derniers passages et fréquences des stations de métro (stm.info)" },
        { href: SOURCES.fr.night, label: "réseau de nuit de la STM (stm.info)" },
        { href: SOURCES.fr.remHours, label: "horaire de service du REM (rem.info)" },
        { href: SOURCES.fr.remWork, label: "calendrier des travaux du REM (rem.info)" },
      ],
      checked: "Horaires vérifiés le 28 novembre 2026. La STM et le REM peuvent les modifier en tout temps.",
    }
  }

  return {
    breadcrumb: "Metro hours",
    h1: "Montreal Metro Hours: First and Last Train",
    intro: endSentence`The Montreal metro runs every day. The first trains leave the end-of-line stations at around ${t(FIRST_USUAL)}, and the last ones leave ${between(LAST_SPAN.weekday, locale)} ${weekdayAndSunday}, and ${between(LAST_SPAN.saturday, locale)} on Saturdays. This page gives the exact time of the first and last train at every terminus, how often trains run, REM hours, and the night buses that take over once the metro closes.`,
    jump: "On this page",
    nightChip: "Night buses",
    faqChip: "FAQ",
    facts: [
      { label: "First train", value: t(FIRST_USUAL), note: FIRST_EXCEPTIONS.length ? `Every day (${listEn(firstExceptionText)})` : "Every day" },
      { label: "Last train, weekdays", value: fmtSpan(LAST_SPAN.weekday, locale), note: SUNDAY_LIKE_WEEKDAY ? "Depends on the line, and the same on Sundays" : "Depends on the line" },
      { label: "Last train, Saturday", value: fmtSpan(LAST_SPAN.saturday, locale), note: "Overnight from Saturday into Sunday" },
    ],
    byLineTitle: "First and last train by line",
    byLineIntro: "Departure times at each terminus, from the schedules the STM publishes. Further along the line, each train passes later than the time shown at the terminus it left from.",
    lastTrain: "Last train",
    firstTrain: "First train",
    from: "From",
    towards: (to: string) => `toward ${to}`,
    days: { weekday: "Weekdays", saturday: "Saturday", sunday: "Sunday" } as Record<Day, string>,
    firstNote: (deps: Departure[]) => {
      if (deps.every((d) => isEveryDay(d.first)) && deps.every((d) => d.first.weekday === deps[0].first.weekday)) {
        return `First train: ${fmt(deps[0].first.weekday, locale)} every day, in both directions.`
      }
      return `First train, every day: ${listEn(deps.map((d) => `${fmt(d.first.weekday, locale)} from ${d.from}`))}.`
    },
    berriTitle: "Last metro downtown",
    berri: `At Berri-UQAM, where the Green, Orange and Yellow lines meet, the last Green and Orange line trains leave at ${t(BERRI_LAST_GREEN_ORANGE.weekday)} in all four directions ${berriWhen}, and at ${t(BERRI_LAST_GREEN_ORANGE.saturday)} on Saturdays. On the Yellow Line, the last departure toward ${YELLOW_FROM_BERRI.to} is at ${t(YELLOW_FROM_BERRI.last.weekday)} (${t(YELLOW_FROM_BERRI.last.saturday)} on Saturdays).`,
    freqTitle: "How often trains run",
    freqHead: { line: "Line", peak: "Peak", offPeak: "Off-peak", weekend: "Weekends" },
    freqNote: `Peak hours are ${peakHours} on weekdays. These are the frequencies the STM publishes for Berri-UQAM station (Snowdon for the Blue Line), and they vary slightly from one station to another.`,
    lineShort: (line: Line) => line.name.replace(" Line", ""),
    remTitle: "REM hours",
    remIntro: "The Réseau express métropolitain (REM) has three branches in service: the South Shore branch to Brossard, the Deux-Montagnes branch and the Anse-à-l'Orme branch. The branch to Montréal-Trudeau airport is not open yet, and the REM expects to open it in 2027.",
    remFirst: "First departure",
    remLast: "Last departure",
    remFreqTitle: "Planned frequency",
    remFreqHead: { segment: "Section", peak: "Peak", offPeak: "Off-peak" },
    remLink: "See the REM map",
    remNote: "From the hours of service the REM publishes.",
    nightTitle: "After the metro closes: night buses",
    night: [
      "Once the metro closes, the STM night network takes over. Its core routes run from 1 a.m. to 5 a.m. seven nights a week and cover most of the Island of Montréal. Depending on the area, a bus comes every 4 to 45 minutes. Night routes are numbered in the 300s and shown in black on bus stop signs.",
      "For the airport, the 747 YUL Airport / Downtown bus runs 24 hours a day, seven days a week, and night routes 356 and 378 also go there.",
      "From 7:30 p.m. to 5:30 a.m., anyone travelling alone or with children can ask the driver to let them off between two stops, as long as they ask one stop ahead.",
    ],
    nightStm: "Night routes and map on stm.info",
    nightBuses: "STM bus routes",
    holidaysTitle: "Holidays and special schedules",
    holidays: "The times on this page are the regular schedules published by the STM and the REM. On a holiday, during an event or while work is under way, service can change, so check the service status before an early or late trip. The REM lists its holidays and the schedule that applies on them on its hours of service page.",
    holidaysStatus: "Live service status",
    holidaysRem: "REM hours of service",
    faqTitle: "Montreal metro hours FAQ",
    faqs,
    planTitle: "Plan your trip",
    plan: [
      { href: "/trip", label: "Plan an STM trip" },
      { href: "/status", label: "Live service status" },
      { href: "/map", label: "Montreal metro map" },
      { href: "/buses", label: "STM bus routes" },
      { href: "/fares", label: "Fares and zones" },
    ],
    linesTitle: "Lines",
    sourcesLabel: "Sources",
    sources: [
      { href: SOURCES.en.metro, label: "first and last passages and frequencies for metro stations (stm.info)" },
      { href: SOURCES.en.night, label: "STM night bus network (stm.info)" },
      { href: SOURCES.en.remHours, label: "REM hours of service (rem.info)" },
      { href: SOURCES.en.remWork, label: "REM work schedule (rem.info)" },
    ],
    checked: "Schedules checked on November 28, 2026. The STM and the REM can change them at any time.",
  }
}

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

interface SchedulePageProps {
  params: Promise<{ locale: string }>
}

export async function generateStaticParams() {
  return locales.map((locale) => ({ locale }))
}

export async function generateMetadata({ params }: SchedulePageProps): Promise<Metadata> {
  const { locale } = await params
  const isFr = locale === "fr"
  const altLocale = isFr ? "en" : "fr"
  // This page owns the schedule queries ("horaire metro montreal", "dernier
  // metro", "montreal metro hours") that were landing on the home page.
  const title = isFr
    ? "Horaire du métro de Montréal (STM) : premier et dernier métro"
    : "Montreal Metro Hours & Schedule: First and Last Train by Line"
  const description = isFr
    ? "Heures du premier et du dernier métro de la STM sur chaque ligne, en semaine, le samedi et le dimanche, avec la fréquence des trains, l'horaire du REM et les bus de nuit."
    : "Montreal metro hours by line: first and last train times on weekdays, Saturday and Sunday, how often trains run, REM hours, and the night buses that run after the metro closes."
  return {
    title: { absolute: title },
    description,
    alternates: {
      canonical: `/${locale}/schedule`,
      languages: {
        [locale]: `/${locale}/schedule`,
        [altLocale]: `/${altLocale}/schedule`,
        "x-default": "/en/schedule",
      },
    },
    openGraph: { title, description, locale: isFr ? "fr_CA" : "en_CA", type: "website" },
  }
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

const thClass = "px-3 sm:px-4 py-2.5 text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider"
const tdTimeClass = "px-3 sm:px-4 py-3 text-right font-heading font-semibold tabular-nums whitespace-nowrap"

type Copy = ReturnType<typeof getCopy>

function DepartureTable({
  departures,
  kind,
  caption,
  locale,
  c,
  linkStations,
}: {
  departures: Departure[]
  kind: "first" | "last"
  caption: string
  locale: Locale
  c: Copy
  linkStations: boolean
}) {
  return (
    <table className="w-full text-[14px]">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="border-b border-[var(--border)]">
          <th scope="col" className={`text-left ${thClass}`}>{c.from}</th>
          {DAYS.map((day) => (
            <th key={day} scope="col" className={`text-right ${thClass}`}>{c.days[day]}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {departures.map((d) => (
          <tr key={`${d.from}-${d.to}`} className="border-b border-[var(--border-subtle)] last:border-0">
            <th scope="row" className="text-left font-normal px-3 sm:px-4 py-3 align-top">
              {linkStations && d.fromId ? (
                <Link href={`/${locale}/station/${d.fromId}`} className="font-semibold hover:underline">{d.from}</Link>
              ) : (
                <span className="font-semibold">{d.from}</span>
              )}
              <span className="block text-[12px] text-[var(--text-muted)] mt-0.5">{c.towards(d.to)}</span>
            </th>
            {DAYS.map((day) => (
              <td key={day} className={tdTimeClass}>{fmt(d[kind][day], locale)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default async function SchedulePage({ params }: SchedulePageProps) {
  const { locale: rawLocale } = await params
  const locale = rawLocale as Locale
  const c = getCopy(locale)
  const isFr = locale === "fr"

  const breadcrumbItems = [{ name: c.breadcrumb, url: `/${locale}/schedule` }]

  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: c.faqs.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  }

  const chipClass =
    "flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[#bbb] transition-colors whitespace-nowrap"
  const nightId = isFr ? "bus-de-nuit" : "night-buses"
  const linkClass = "text-[var(--accent)] font-medium hover:underline"

  return (
    <div className="max-w-6xl mx-auto px-5 py-6 sm:py-8">
      <SchemaMarkup data={[generateBreadcrumbSchema(breadcrumbItems, BASE), faqSchema]} />
      <Breadcrumbs items={breadcrumbItems} locale={locale} />

      <h1 className="font-heading text-2xl sm:text-[32px] font-bold tracking-tight mt-5 mb-2">{c.h1}</h1>
      <p className="text-[var(--text-secondary)] text-[15px] leading-relaxed max-w-3xl mb-6">{c.intro}</p>

      {/* Jump links */}
      <nav aria-label={c.jump} className="flex flex-wrap gap-2 mb-8">
        {METRO_LINES.map(({ line }) => (
          <a key={line.id} href={`#${line.id}`} className={chipClass}>
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: line.color }} />
            {c.lineShort(line)}
          </a>
        ))}
        <a href="#rem" className={chipClass}>
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: "var(--rem-line)" }} />
          REM
        </a>
        <a href={`#${nightId}`} className={chipClass}>{c.nightChip}</a>
        <a href="#faq" className={chipClass}>{c.faqChip}</a>
      </nav>

      {/* At a glance */}
      <div className="info-card mb-8">
        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-subtle)]">
          {c.facts.map((f) => (
            <div key={f.label} className="px-5 py-4">
              <div className="flex items-baseline justify-between gap-4 sm:block">
                <p className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">{f.label}</p>
                <p className="font-heading text-xl sm:text-2xl font-bold tabular-nums sm:mt-1.5 whitespace-nowrap">{f.value}</p>
              </div>
              <p className="text-[12px] text-[var(--text-muted)] mt-1 leading-relaxed">{f.note}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6">
        <div className="space-y-8 min-w-0">
          {/* Metro, by line */}
          <section>
            <h2 className="font-heading text-xl font-bold tracking-tight">{c.byLineTitle}</h2>
            <p className="text-[var(--text-secondary)] text-[14px] leading-relaxed mt-1.5 mb-4">{c.byLineIntro}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              {METRO_LINES.map(({ line, schedule }) => (
                <div key={line.id} id={line.id} className="info-card scroll-mt-24">
                  <div className="flex items-center gap-2.5 px-4 py-3.5 border-b border-[var(--border)]">
                    <span className="w-3.5 h-3.5 rounded-full flex-shrink-0" style={{ backgroundColor: line.color }} />
                    <Link href={`/${locale}/line/${line.id}`} className="font-heading font-semibold text-[15px] tracking-tight hover:underline">
                      {isFr ? line.nameFr : line.name}
                    </Link>
                  </div>
                  <p className="px-3 sm:px-4 pt-3 text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider">{c.lastTrain}</p>
                  <DepartureTable
                    departures={schedule.departures}
                    kind="last"
                    caption={`${c.lastTrain}, ${isFr ? line.nameFr : line.name}`}
                    locale={locale}
                    c={c}
                    linkStations
                  />
                  {schedule.departures.every((d) => isEveryDay(d.first)) ? (
                    <p className="px-3 sm:px-4 py-3 border-t border-[var(--border-subtle)] text-[13px] text-[var(--text-secondary)]">
                      {c.firstNote(schedule.departures)}
                    </p>
                  ) : (
                    <div className="border-t border-[var(--border-subtle)]">
                      <p className="px-3 sm:px-4 pt-3 text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider">{c.firstTrain}</p>
                      <DepartureTable departures={schedule.departures} kind="first" caption={c.firstTrain} locale={locale} c={c} linkStations />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Downtown last trains */}
          <div className="info-card">
            <div className="info-card-header">{c.berriTitle}</div>
            <div className="info-card-body text-[14px] text-[var(--text-secondary)] leading-relaxed">{c.berri}</div>
          </div>

          {/* Frequency */}
          <div className="info-card">
            <div className="info-card-header">{c.freqTitle}</div>
            <div className="overflow-x-auto">
              <table className="w-full text-[14px]">
                <thead>
                  <tr className="border-b border-[var(--border)]">
                    <th scope="col" className={`text-left ${thClass}`}>{c.freqHead.line}</th>
                    <th scope="col" className={`text-right ${thClass}`}>{c.freqHead.peak}</th>
                    <th scope="col" className={`text-right ${thClass}`}>{c.freqHead.offPeak}</th>
                    <th scope="col" className={`text-right ${thClass}`}>{c.freqHead.weekend}</th>
                  </tr>
                </thead>
                <tbody>
                  {METRO_LINES.map(({ line, schedule }) => (
                    <tr key={line.id} className="border-b border-[var(--border-subtle)] last:border-0">
                      <th scope="row" className="text-left font-medium px-3 sm:px-4 py-3">
                        <span className="inline-flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: line.color }} />
                          {c.lineShort(line)}
                        </span>
                      </th>
                      <td className={tdTimeClass}>{fmtMinutes(schedule.frequency.peak, locale)}</td>
                      <td className={tdTimeClass}>{fmtMinutes(schedule.frequency.offPeak, locale)}</td>
                      <td className={tdTimeClass}>{fmtMinutes(schedule.frequency.weekend, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="px-3 sm:px-4 py-3 border-t border-[var(--border-subtle)] text-[12px] text-[var(--text-muted)] leading-relaxed">{c.freqNote}</p>
          </div>

          {/* REM */}
          <section id="rem" className="info-card scroll-mt-24">
            <h2 className="info-card-header flex items-center gap-2.5">
              <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: "var(--rem-line)" }} />
              {c.remTitle}
              {REM_LINE && (
                <Link href={`/${locale}/line/${REM_LINE.id}`} className="ml-auto normal-case tracking-normal font-normal text-[13px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:underline">
                  {c.remLink}
                </Link>
              )}
            </h2>
            <p className="px-3 sm:px-4 py-3 text-[14px] text-[var(--text-secondary)] leading-relaxed">{c.remIntro}</p>
            <div className="border-t border-[var(--border-subtle)]">
              <p className="px-3 sm:px-4 pt-3 text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider">{c.remFirst}</p>
              <DepartureTable departures={REM_DEPARTURES} kind="first" caption={`${c.remTitle}, ${c.remFirst}`} locale={locale} c={c} linkStations={false} />
            </div>
            <div className="border-t border-[var(--border-subtle)]">
              <p className="px-3 sm:px-4 pt-3 text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider">{c.remLast}</p>
              <DepartureTable departures={REM_DEPARTURES} kind="last" caption={`${c.remTitle}, ${c.remLast}`} locale={locale} c={c} linkStations={false} />
            </div>
            <div className="border-t border-[var(--border-subtle)]">
              <p className="px-3 sm:px-4 pt-3 text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider">{c.remFreqTitle}</p>
              <table className="w-full text-[14px]">
                <thead>
                  <tr className="border-b border-[var(--border)]">
                    <th scope="col" className={`text-left ${thClass}`}>{c.remFreqHead.segment}</th>
                    <th scope="col" className={`text-right ${thClass}`}>{c.remFreqHead.peak}</th>
                    <th scope="col" className={`text-right ${thClass}`}>{c.remFreqHead.offPeak}</th>
                  </tr>
                </thead>
                <tbody>
                  {REM_FREQUENCY.map((f) => (
                    <tr key={f.en} className="border-b border-[var(--border-subtle)] last:border-0">
                      <th scope="row" className="text-left font-normal px-3 sm:px-4 py-3">{isFr ? f.fr : f.en}</th>
                      <td className={tdTimeClass}>{fmtSeconds(f.peak)}</td>
                      <td className={tdTimeClass}>{fmtSeconds(f.offPeak)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="px-3 sm:px-4 py-3 border-t border-[var(--border-subtle)] text-[12px] text-[var(--text-muted)]">{c.remNote}</p>
          </section>

          {/* Night buses */}
          <section id={nightId} className="info-card scroll-mt-24">
            <h2 className="info-card-header">{c.nightTitle}</h2>
            <div className="info-card-body text-[14px] text-[var(--text-secondary)] leading-relaxed space-y-3">
              {c.night.map((p) => (
                <p key={p.slice(0, 24)}>{p}</p>
              ))}
              <div className="flex flex-wrap gap-x-5 gap-y-2 pt-1">
                <a href={isFr ? SOURCES.fr.night : SOURCES.en.night} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  {c.nightStm} &rarr;
                </a>
                <Link href={`/${locale}/buses`} className={linkClass}>{c.nightBuses} &rarr;</Link>
              </div>
            </div>
          </section>

          {/* Holidays */}
          <section className="info-card">
            <h2 className="info-card-header">{c.holidaysTitle}</h2>
            <div className="info-card-body text-[14px] text-[var(--text-secondary)] leading-relaxed space-y-3">
              <p>{c.holidays}</p>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                <Link href={`/${locale}/status`} className={linkClass}>{c.holidaysStatus} &rarr;</Link>
                <a href={isFr ? SOURCES.fr.remHours : SOURCES.en.remHours} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  {c.holidaysRem} &rarr;
                </a>
              </div>
            </div>
          </section>

          {/* FAQ: same markup as src/components/FAQ.tsx */}
          <section id="faq" className="scroll-mt-24">
            <h2 className="font-heading text-lg font-semibold tracking-tight mb-3">{c.faqTitle}</h2>
            <div className="space-y-2">
              {c.faqs.map((faq) => (
                <details key={faq.q} className="faq-item group">
                  <summary>
                    {faq.q}
                    <svg className="w-4 h-4 text-[var(--text-muted)] group-open:rotate-180 transition-transform flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </summary>
                  <div className="faq-answer">{faq.a}</div>
                </details>
              ))}
            </div>
          </section>

          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
            {c.sourcesLabel}
            {isFr ? "\u00A0: " : ": "}
            {c.sources.map((s, i) => (
              <span key={s.href}>
                <a href={s.href} target="_blank" rel="noopener noreferrer" className="underline hover:text-[var(--text-primary)]">{s.label}</a>
                {i < c.sources.length - 1 ? ", " : ". "}
              </span>
            ))}
            {c.checked}
          </p>
        </div>

        {/* Sidebar */}
        <aside className="space-y-5">
          <div className="info-card">
            <div className="info-card-header">{c.planTitle}</div>
            <div className="info-card-body p-2">
              <div className="space-y-0.5">
                {c.plan.map((p) => (
                  <Link
                    key={p.href}
                    href={`/${locale}${p.href}`}
                    className="flex items-center justify-between gap-2 text-[14px] px-3 py-2.5 rounded-lg hover:bg-[var(--surface-inset)] transition-colors"
                  >
                    <span>{p.label}</span>
                    <span aria-hidden="true" className="text-[var(--text-muted)]">&rarr;</span>
                  </Link>
                ))}
              </div>
            </div>
          </div>
          <div className="info-card">
            <div className="info-card-header">{c.linesTitle}</div>
            <div className="info-card-body p-2">
              <div className="space-y-0.5">
                {[...METRO_LINES.map(({ line }) => line), ...(REM_LINE ? [REM_LINE] : [])].map((l) => (
                  <Link
                    key={l.id}
                    href={`/${locale}/line/${l.id}`}
                    className="flex items-center gap-2.5 text-[14px] px-3 py-2.5 rounded-lg hover:bg-[var(--surface-inset)] transition-colors"
                  >
                    <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: l.color }} />
                    {isFr ? l.nameFr : l.name}
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}
