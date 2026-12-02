import Link from "next/link"
import type { ReactNode } from "react"
import { getLineById } from "@/lib/stations"
import { getTranslations } from "@/lib/i18n"
import type { Locale } from "@/lib/i18n"
import { DAY_TYPES, formatServiceTime, isAfterMidnight } from "@/lib/serviceTime"
import {
  dayLabel,
  fromStationFr,
  getStationTrainRows,
  isUnmatchedStation,
  scheduleSourceText,
  towardText,
} from "@/lib/trainTimes"
import type { RouteTrainTimes, TrainRow } from "@/lib/trainTimes"
import type { Line, Station } from "@/lib/types"

// First and last train tables for station and route pages. Same visual
// language as the tables on /[locale]/schedule: info-card, small uppercase
// column heads, right-aligned tabular times.

const thClass = "px-3 sm:px-4 py-2 text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider"
const tdTimeClass = "px-3 sm:px-4 py-2 text-right font-heading font-semibold tabular-nums whitespace-nowrap align-top"

const REM_HOURS = {
  en: "https://rem.info/en/travelling/hours-of-service",
  fr: "https://rem.info/fr/se-deplacer/horaire-de-service",
}

function copy(locale: Locale) {
  const fr = locale === "fr"
  return {
    day: fr ? "Jour" : "Day",
    trains: fr ? "Trains" : "Trains",
    noService: fr ? "Aucun service" : "No service",
    endsAt: (name: string) => (fr ? `jusqu'à ${name}` : `to ${name}`),
    afterMidnight: fr
      ? "Une heure après minuit tombe dans la nuit qui suit le jour indiqué\u00A0: le dernier train du samedi part dans la nuit du samedi au dimanche."
      : "A time after midnight falls in the night that follows the day shown, so the Saturday last train leaves during the night from Saturday to Sunday.",
    scheduleLink: fr ? "Horaire du métro et du REM, par ligne" : "Metro and REM hours, by line",
  }
}

function lineLabel(line: Line, locale: Locale): string {
  return locale === "fr" ? line.nameFr : line.name
}

/** One direction: days down the side, first and last train across. */
export function TrainDirectionTable({ row, locale, heading }: { row: TrainRow; locale: Locale; heading: ReactNode }) {
  const t = getTranslations(locale)
  const c = copy(locale)
  const isExo = getLineById(row.line)?.network === "exo"
  // Name each train's destination only when the direction has several.
  const showEnds = row.toward.length > 1
  const cols = isExo ? 3 : 2

  return (
    <div className="min-w-0">
      <div className="px-3 sm:px-4 pt-3 pb-1 text-[14px] font-semibold leading-snug">{heading}</div>
      <table className="w-full text-[14px]">
        <thead>
          <tr className="border-b border-[var(--border)]">
            <th scope="col" className={`text-left ${thClass}`}><span className="sr-only">{c.day}</span></th>
            <th scope="col" className={`text-right ${thClass}`}>{t.firstTrain}</th>
            <th scope="col" className={`text-right ${thClass}`}>{t.lastTrain}</th>
            {isExo && <th scope="col" className={`text-right ${thClass}`}>{c.trains}</th>}
          </tr>
        </thead>
        <tbody>
          {DAY_TYPES.map((day) => {
            const cell = row.days[day]
            return (
              <tr key={day} className="border-b border-[var(--border-subtle)] last:border-0">
                <th scope="row" className="text-left font-medium text-[13px] text-[var(--text-secondary)] px-3 sm:px-4 py-2 align-top whitespace-nowrap">
                  {dayLabel(day, locale)}
                </th>
                {cell ? (
                  <>
                    <td className={tdTimeClass}>
                      {formatServiceTime(cell.first, locale)}
                      {showEnds && cell.firstTo && (
                        <span className="block text-[11px] font-normal font-body text-[var(--text-muted)]">{c.endsAt(cell.firstTo)}</span>
                      )}
                    </td>
                    <td className={tdTimeClass}>
                      {formatServiceTime(cell.last, locale)}
                      {showEnds && cell.lastTo && (
                        <span className="block text-[11px] font-normal font-body text-[var(--text-muted)]">{c.endsAt(cell.lastTo)}</span>
                      )}
                    </td>
                    {isExo && <td className={`${tdTimeClass} font-normal text-[var(--text-secondary)]`}>{cell.n}</td>}
                  </>
                ) : (
                  <td colSpan={cols} className="px-3 sm:px-4 py-2 text-right text-[13px] text-[var(--text-muted)] whitespace-nowrap">
                    {c.noService}
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function hasAfterMidnight(rows: TrainRow[]): boolean {
  return rows.some((r) => DAY_TYPES.some((d) => {
    const cell = r.days[d]
    return !!cell && isAfterMidnight(cell.last)
  }))
}

function CardFooter({ rows, networks, locale }: { rows: TrainRow[]; networks: Station["network"][]; locale: Locale }) {
  const c = copy(locale)
  const unique = [...new Set(networks)]
  return (
    <div className="px-3 sm:px-4 py-3 border-t border-[var(--border-subtle)] text-[12px] text-[var(--text-muted)] leading-relaxed space-y-1.5">
      {hasAfterMidnight(rows) && <p>{c.afterMidnight}</p>}
      {unique.map((n) => (
        <p key={n}>{scheduleSourceText(n, locale)}</p>
      ))}
      <p>
        <Link href={`/${locale}/schedule`} className="text-[var(--accent)] font-medium hover:underline">
          {c.scheduleLink} &rarr;
        </Link>
      </p>
    </div>
  )
}

/** Station page card: every line and direction that leaves from this station. */
export function StationTrainTimes({ station, locale }: { station: Station; locale: Locale }) {
  const fr = locale === "fr"
  const rows = getStationTrainRows(station.id)
  const title = fr ? "Premiers et derniers départs" : "First and last departures"

  if (rows.length === 0) {
    const unmatched = isUnmatchedStation(station.id)
    return (
      <section className="info-card" aria-labelledby="first-last-trains">
        <h2 id="first-last-trains" className="info-card-header">{title}</h2>
        <div className="info-card-body text-[14px] text-[var(--text-secondary)] leading-relaxed space-y-3">
          <p>
            {unmatched
              ? fr
                ? `Nous n'avons pas trouvé ${station.name} sous ce nom dans les données d'horaire publiées par l'exploitant, alors cette page n'affiche pas l'heure du premier et du dernier train.`
                : `We could not find ${station.name} under this name in the operator's published schedule data, so this page does not show first and last train times.`
              : fr
                ? `Nous n'avons pas d'horaire pour ${station.name}, alors cette page n'affiche pas l'heure du premier et du dernier train.`
                : `We do not have a schedule for ${station.name}, so this page does not show first and last train times.`}
          </p>
          {station.network === "rem" && (
            <p>
              <a href={REM_HOURS[locale]} target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] font-medium hover:underline">
                {fr ? "Heures de service du REM sur rem.info" : "REM hours of service on rem.info"} &rarr;
              </a>
            </p>
          )}
        </div>
      </section>
    )
  }

  const byLine = new Map<string, TrainRow[]>()
  for (const r of rows) byLine.set(r.line, [...(byLine.get(r.line) ?? []), r])

  return (
    <section className="info-card" aria-labelledby="first-last-trains">
      <h2 id="first-last-trains" className="info-card-header">{title}</h2>
      {[...byLine.entries()].map(([lineId, lineRows], i) => {
        const line = getLineById(lineId)
        return (
          <div key={lineId} className={i > 0 ? "border-t border-[var(--border)]" : undefined}>
            {line && (
              <div className="flex items-center gap-2.5 px-3 sm:px-4 pt-3.5">
                <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: line.color }} />
                <Link href={`/${locale}/line/${line.id}`} className="font-heading font-semibold text-[15px] tracking-tight hover:underline">
                  {lineLabel(line, locale)}
                </Link>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-2 pb-2">
              {lineRows.map((r) => (
                <TrainDirectionTable
                  key={r.key}
                  row={r}
                  locale={locale}
                  heading={capitalize(towardText(r, locale))}
                />
              ))}
            </div>
          </div>
        )
      })}
      <CardFooter rows={rows} networks={[station.network]} locale={locale} />
    </section>
  )
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function LegHeading({ station, line, row, locale }: { station: Station; line: Line; row: TrainRow; locale: Locale }) {
  const fr = locale === "fr"
  return (
    <span className="inline-flex items-start gap-2">
      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0 mt-1" style={{ backgroundColor: line.color }} />
      <span>
        {lineLabel(line, locale)}
        <span className="font-normal text-[var(--text-secondary)]">
          {fr ? `, au départ ${fromStationFr(station)} ${towardText(row, locale)}` : `, from ${station.name} ${towardText(row, locale)}`}
        </span>
      </span>
    </span>
  )
}

/**
 * Route page card. It states the first and last departure of the train the
 * trip starts on, in its direction of travel. For a trip with a change, it
 * also shows the connecting train's times at the transfer station, and says
 * plainly that the connection can be the limit. It never computes a "last
 * train for this trip".
 */
export function RouteTrainTimesCard({ times, locale }: { times: RouteTrainTimes; locale: Locale }) {
  const fr = locale === "fr"
  const { boarding, connections } = times
  const title = fr ? "Premier et dernier train" : "First and last train"
  const rows = [boarding?.row, ...connections.map((c) => c.row)].filter((r): r is TrainRow => !!r)
  const networks = [boarding, ...connections].filter((l) => !!l && !!l.row).map((l) => l!.station.network)

  return (
    <section className="info-card" aria-labelledby="route-first-last">
      <h2 id="route-first-last" className="info-card-header">{title}</h2>
      {boarding && boarding.row ? (
        <TrainDirectionTable
          row={boarding.row}
          locale={locale}
          heading={<LegHeading station={boarding.station} line={boarding.line} row={boarding.row} locale={locale} />}
        />
      ) : (
        <p className="px-3 sm:px-4 py-3 text-[14px] text-[var(--text-secondary)] leading-relaxed">
          {boarding && getStationTrainRows(boarding.station.id).length > 0
            ? // The station has a schedule, but no single train covers this
              // leg: the route finder joins REM branches into one line and
              // does not show the change at Bois-Franc.
              fr
              ? `Aucun train de l'horaire de l'exploitant ne fait d'une traite ce trajet au départ ${fromStationFr(boarding.station)}. Il faut probablement changer de train en cours de route, ce que cette page n'indique pas encore, alors nous n'indiquons pas d'heure.`
              : `No single train in the operator's schedule makes this trip from ${boarding.station.name}. It probably needs a change of train that this page does not show yet, so we do not give a time.`
            : fr
              ? `Nous n'avons pas l'horaire du premier train de ce trajet${boarding ? `, au départ ${fromStationFr(boarding.station)}` : ""}, alors nous n'indiquons pas d'heure.`
              : `We do not have the schedule of the first train on this trip${boarding ? `, from ${boarding.station.name}` : ""}, so we do not give a time.`}
        </p>
      )}
      {connections.map((leg, i) => (
        <div key={`${leg.station.id}-${i}`} className="border-t border-[var(--border-subtle)]">
          <p className="px-3 sm:px-4 pt-3 text-[13px] text-[var(--text-secondary)] leading-relaxed">
            {leg.row
              ? fr
                ? `Ce trajet comprend une correspondance à ${leg.station.name}. Le train suivant peut cesser de rouler avant celui du départ, alors vérifiez aussi son horaire.`
                : `This trip includes a change at ${leg.station.name}. The connecting train can stop running before the first one does, so check its times too.`
              : fr
                ? `Ce trajet comprend une correspondance à ${leg.station.name}. Nous n'avons pas l'horaire de ce train, alors vérifiez-le auprès de l'exploitant avant un trajet tard le soir.`
                : `This trip includes a change at ${leg.station.name}. We do not have that train's schedule, so check it with the operator before a late trip.`}
          </p>
          {leg.row && (
            <TrainDirectionTable
              row={leg.row}
              locale={locale}
              heading={<LegHeading station={leg.station} line={leg.line} row={leg.row} locale={locale} />}
            />
          )}
        </div>
      ))}
      {rows.length > 0 && <CardFooter rows={rows} networks={networks} locale={locale} />}
    </section>
  )
}
