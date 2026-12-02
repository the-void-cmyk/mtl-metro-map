import { Fragment } from "react"
import { notFound } from "next/navigation"
import type { Metadata } from "next"
import Link from "next/link"
import { getLineById, getAllLines } from "@/lib/stations"
import { generateLineMetadata } from "@/lib/seo"
import { getTranslations, locales } from "@/lib/i18n"
import type { Locale } from "@/lib/i18n"
import Breadcrumbs from "@/components/Breadcrumbs"
import type { Station } from "@/lib/types"
import stations from "../../../../../data/stations.json"

const allStations = stations as Station[]

interface LinePageProps {
  params: Promise<{ slug: string; locale: string }>
}

export async function generateStaticParams() {
  return locales.flatMap((locale) =>
    getAllLines().map((l) => ({ locale, slug: l.id }))
  )
}

export async function generateMetadata({ params }: LinePageProps): Promise<Metadata> {
  const { slug, locale } = await params
  const line = getLineById(slug)
  if (!line) return { title: "Line Not Found" }

  const meta = generateLineMetadata(line, line.stations.length, locale as Locale)
  const altLocale = locale === 'en' ? 'fr' : 'en'

  return {
    title: { absolute: meta.title },
    description: meta.description,
    alternates: {
      canonical: `/${locale}/line/${slug}`,
      languages: {
        [locale]: `/${locale}/line/${slug}`,
        [altLocale]: `/${altLocale}/line/${slug}`,
        'x-default': `/en/line/${slug}`,
      },
    },
    openGraph: {
      title: meta.title,
      description: meta.description,
      locale: locale === 'fr' ? 'fr_CA' : 'en_CA',
      type: 'website',
    },
  }
}

export default async function LinePage({ params }: LinePageProps) {
  const { slug, locale } = await params
  const line = getLineById(slug)
  if (!line) notFound()

  const t = getTranslations(locale as Locale)
  const lineStations = line.stations.map((id) => allStations.find((s) => s.id === id)).filter(Boolean) as Station[]
  const networkLabel = line.network === "metro" ? t.stmLabel : line.network === "rem" ? t.remLabel : t.exoLabel
  const lineName = locale === 'fr' ? line.nameFr : line.name
  // Where trains end today: the last station of each branch that is open. On
  // the REM that is Deux-Montagnes and Anse-a-l'Orme, not the airport.
  const branchEnds = lineStations.filter((s, i) => {
    const next = lineStations[i + 1]
    return i > 0 && !s.opens && (!next || line.branchStarts?.[next.id] !== undefined || !!next.opens)
  })
  // The REM page is our target for the "rem map" / "carte rem" queries, so the
  // heading says so. Metro and Exo keep the plain line name.
  const heading = line.network === 'rem'
    ? (locale === 'fr' ? `Carte du ${lineName}` : `${lineName} Map`)
    : lineName

  return (
    <div className="max-w-6xl mx-auto px-5 py-6 sm:py-8">
      <Breadcrumbs
        items={[
          // The map page lists every line, so it is the parent of each line
          // page. This crumb used to say "Lines" and point at the home page,
          // which told search engines the home page was the map hub.
          { name: locale === 'fr' ? 'Carte du métro' : 'Metro Map', url: `/${locale}/map` },
          { name: lineName, url: `/${locale}/line/${line.id}` },
        ]}
        locale={locale as Locale}
      />

      <div className="flex items-center gap-3.5 mt-5 mb-8">
        <div className="w-5 h-5 rounded-full flex-shrink-0" style={{ backgroundColor: line.color }} />
        <div>
          <h1 className="font-heading text-2xl sm:text-[32px] font-bold tracking-tight leading-tight">{heading}</h1>
          <p className="text-[var(--text-secondary)] text-[15px] mt-0.5">
            {networkLabel} {t.lineWith(lineStations.length)}.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6">
        <div className="info-card">
          <div className="info-card-header">{t.allStations(lineStations.length)}</div>
          <div className="info-card-body py-4">
            <div className="space-y-0">
              {lineStations.map((station, i) => {
                // A branched line (the REM) lists each branch after the
                // trunk; a branch start is not joined to the station above it.
                const startsBranch = (s?: Station) => !!s && line.branchStarts?.[s.id] !== undefined
                const branchFrom = line.branchStarts?.[station.id]
                const joinedAbove = i > 0 && !startsBranch(station)
                const joinedBelow = i < lineStations.length - 1 && !startsBranch(lineStations[i + 1])
                const isTerminal = !joinedBelow || i === 0
                const fromName = branchFrom ? allStations.find((s) => s.id === branchFrom)?.name : undefined
                const branchLabel = locale === 'fr'
                  ? (fromName ? `Antenne à partir de ${fromName}` : station.opens ? 'Antenne en construction' : 'Antenne distincte')
                  : (fromName ? `Branch from ${fromName}` : station.opens ? 'Branch under construction' : 'Separate branch')
                return (
                  <Fragment key={station.id}>
                  {startsBranch(station) && (
                    <div className="ml-[34px] pt-4 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">{branchLabel}</div>
                  )}
                  <div className="flex items-stretch">
                    <div className="flex flex-col items-center w-[18px] flex-shrink-0">
                      {joinedAbove ? <div className="route-line flex-1" style={{ backgroundColor: line.color }} /> : <div className="flex-1" />}
                      <div className={`route-station-dot ${isTerminal ? "route-station-dot-terminal" : "route-station-dot-intermediate"}`} style={isTerminal ? {} : { backgroundColor: line.color }} />
                      {joinedBelow ? <div className="route-line flex-1" style={{ backgroundColor: line.color }} /> : <div className="flex-1" />}
                    </div>
                    <Link href={`/${locale}/station/${station.slug}`} className="flex-1 ml-4 py-2 flex items-center justify-between hover:bg-[var(--surface-inset)] -mx-2 px-2 rounded-md transition-colors">
                      <div>
                        <span className={`text-[14px] ${isTerminal ? "font-semibold font-heading" : ""}`}>{station.name}</span>
                        {station.opens && (
                          <span className="ml-2 text-[11px] font-medium text-[var(--text-muted)] border border-[var(--border)] rounded px-1.5 py-0.5 align-middle">
                            {locale === 'fr' ? `Ouverture en ${station.opens}` : `Opens ${station.opens}`}
                          </span>
                        )}
                        {station.lineIds.length > 1 && (
                          <div className="flex gap-1 mt-0.5">
                            {station.lineIds.filter((lid) => lid !== line.id).map((lid) => {
                              const otherLine = getAllLines().find((l) => l.id === lid)
                              return otherLine ? <span key={lid} className="w-2 h-2 rounded-full" style={{ backgroundColor: otherLine.color }} title={locale === 'fr' ? otherLine.nameFr : otherLine.name} /> : null
                            })}
                          </div>
                        )}
                      </div>
                      <span className="text-[11px] text-[var(--text-muted)] uppercase tracking-wider">Zone {station.zone}</span>
                    </Link>
                  </div>
                  </Fragment>
                )
              })}
            </div>
          </div>
        </div>

        <div className="space-y-5">
          <div className="info-card">
            <div className="info-card-header">{t.lineDetails}</div>
            <div className="info-card-body">
              <dl className="space-y-3 text-[14px]">
                <div className="flex justify-between items-center">
                  <dt className="text-[var(--text-muted)]">{t.network}</dt>
                  <dd className="font-medium">{networkLabel}</dd>
                </div>
                <div className="flex justify-between items-center">
                  <dt className="text-[var(--text-muted)]">{t.stops}</dt>
                  <dd className="font-heading font-medium">{lineStations.length}</dd>
                </div>
                <div className="h-px bg-[var(--border)]" />
                <div className="flex justify-between items-center">
                  <dt className="text-[var(--text-muted)]">{t.fromStation}</dt>
                  <dd className="font-medium">{lineStations[0]?.name}</dd>
                </div>
                <div className="flex justify-between items-center">
                  <dt className="text-[var(--text-muted)]">{t.toStation}</dt>
                  <dd className="font-medium text-right">{(branchEnds.length ? branchEnds : lineStations.slice(-1)).map((s) => s.name).join(' / ')}</dd>
                </div>
              </dl>
            </div>
          </div>
          {(line.network === 'metro' || line.network === 'rem') && (
            <Link
              href={`/${locale}/schedule#${line.network === 'rem' ? 'rem' : line.id}`}
              className="info-card block group hover:border-[var(--accent)] transition-colors"
            >
              <div className="info-card-body">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-[var(--surface-inset)] flex items-center justify-center flex-shrink-0 group-hover:bg-[var(--accent)]/10 transition-colors">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" className="text-[var(--text-secondary)] group-hover:text-[var(--accent)] transition-colors" aria-hidden="true">
                      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
                      <path d="M12 7v5l3 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </div>
                  <div>
                    <p className="font-heading font-semibold text-[14px] group-hover:text-[var(--accent)] transition-colors">
                      {line.network === 'rem'
                        ? (locale === 'fr' ? 'Horaire du REM' : 'REM hours')
                        : (locale === 'fr' ? `Horaire de la ${line.nameFr.toLowerCase()}` : `${line.name} hours`)}
                    </p>
                    <p className="text-[12px] text-[var(--text-muted)] mt-0.5 leading-relaxed">
                      {locale === 'fr'
                        ? (line.network === 'rem' ? 'Premier et dernier départ à chaque terminus' : 'Premier et dernier métro, en semaine et la fin de semaine')
                        : (line.network === 'rem' ? 'First and last departure at each terminus' : 'First and last train on weekdays and weekends')}
                    </p>
                  </div>
                </div>
              </div>
            </Link>
          )}
          <div className="info-card">
            <div className="info-card-header">{t.allLines}</div>
            <div className="info-card-body p-2">
              <div className="space-y-0.5">
                {getAllLines().map((l) => (
                  <Link key={l.id} href={`/${locale}/line/${l.id}`} className={`flex items-center gap-2.5 text-[14px] px-3 py-2.5 rounded-lg transition-colors ${l.id === line.id ? "bg-[var(--surface-inset)] font-medium" : "hover:bg-[var(--surface-inset)]"}`}>
                    <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: l.color }} />
                    {locale === 'fr' ? l.nameFr : l.name}
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
