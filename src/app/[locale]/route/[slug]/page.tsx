import { Suspense } from "react"
import { notFound } from "next/navigation"
import type { Metadata } from "next"
import Link from "next/link"
import { findRoute, findRoutes } from "@/lib/router"
import { getAllLines, getAllStations, getStationBySlug, isStationOpen } from "@/lib/stations"
import { generateRouteMetadata, generateRouteSchema, generateFAQSchema, generateBreadcrumbSchema } from "@/lib/seo"
import { formatPrice } from "@/lib/fares"
import { getTranslations } from "@/lib/i18n"
import type { Locale } from "@/lib/i18n"
import RouteComparisonTabs from "@/components/RouteComparisonTabs"
import FAQ from "@/components/FAQ"
import Breadcrumbs from "@/components/Breadcrumbs"
import SchemaMarkup from "@/components/SchemaMarkup"
import SearchBar from "@/components/SearchBar"
import ViewTracker from "@/components/ViewTracker"
import PopularRoutes from "@/components/PopularRoutes"
import RouteTimePlan from "@/components/RouteTimePlan"
import ShareButton from "@/components/ShareButton"
import stations from "../../../../../data/stations.json"
import type { Station } from "@/lib/types"

const allStations = stations as Station[]

interface RoutePageProps {
  params: Promise<{ slug: string; locale: string }>
}

// Route data (timetables, fares, distances) only changes when we ship new data,
// so serve these from the ISR cache and rebuild them once a day.
export const revalidate = 86400

function parseSlug(slug: string): { from: string; to: string } | null {
  const decoded = decodeURIComponent(slug)
  const match = decoded.match(/^(.+)-to-(.+)$/)
  if (!match) return null
  return { from: match[1], to: match[2] }
}

/**
 * Prerender the pairs people and crawlers actually land on: every metro
 * terminus, every metro interchange, and the airport.
 *
 * The other ~9,000 possible pairs stay on `dynamicParams` (the default) and are
 * rendered on first request, then cached by the `revalidate` above. Before this,
 * the page had no generateStaticParams and awaited searchParams, so it was
 * dynamic and every crawler hit paid for a full render.
 */
export async function generateStaticParams() {
  const hubs = new Set<string>(["yul-aeroport-de-montreal"])

  for (const line of getAllLines()) {
    if (line.network !== "metro") continue
    hubs.add(line.stations[0])
    hubs.add(line.stations[line.stations.length - 1])
  }
  for (const station of getAllStations()) {
    if (station.network === "metro" && station.lineIds.length > 1) hubs.add(station.id)
  }

  const params: Array<{ slug: string }> = []
  for (const from of hubs) {
    for (const to of hubs) {
      // Skip pairs the router can't actually solve, they would prerender a 404.
      // Pairs with a station that is not open yet render the "not in service"
      // page instead of a route, so they are kept.
      if (from === to) continue
      if (findRoute(from, to) || unopenedEnd(from, to)) params.push({ slug: `${from}-to-${to}` })
    }
  }
  return params
}

/**
 * When one end of the pair is a station that has not opened, there is no train
 * to describe. Returns that station together with the other end.
 */
function unopenedEnd(from: string, to: string): { closed: Station; other: Station; closedIsOrigin: boolean } | null {
  const a = getStationBySlug(from)
  const b = getStationBySlug(to)
  if (!a || !b) return null
  if (!isStationOpen(a)) return { closed: a, other: b, closedIsOrigin: true }
  if (!isStationOpen(b)) return { closed: b, other: a, closedIsOrigin: false }
  return null
}

export async function generateMetadata({ params }: RoutePageProps): Promise<Metadata> {
  const { slug, locale } = await params
  const parsed = parseSlug(slug)
  if (!parsed) return { title: "Route Not Found" }

  const pending = unopenedEnd(parsed.from, parsed.to)
  if (pending) {
    const fromName = pending.closedIsOrigin ? pending.closed.name : pending.other.name
    const toName = pending.closedIsOrigin ? pending.other.name : pending.closed.name
    const altLocale = locale === 'en' ? 'fr' : 'en'
    return {
      title: locale === 'fr'
        ? `${fromName} à ${toName} : le REM ouvre en ${pending.closed.opens}`
        : `${fromName} to ${toName}: REM Opens in ${pending.closed.opens}`,
      description: locale === 'fr'
        ? `La station ${pending.closed.name} du REM n'est pas encore en service (ouverture prévue en ${pending.closed.opens}). Voici comment faire le trajet entre ${fromName} et ${toName} aujourd'hui.`
        : `${pending.closed.name} REM station is not in service yet (expected to open in ${pending.closed.opens}). Here is how to travel between ${fromName} and ${toName} today.`,
      alternates: {
        canonical: `/${locale}/route/${slug}`,
        languages: {
          [locale]: `/${locale}/route/${slug}`,
          [altLocale]: `/${altLocale}/route/${slug}`,
        },
      },
    }
  }

  const route = findRoute(parsed.from, parsed.to)
  if (!route) return { title: "Route Not Found" }

  const meta = generateRouteMetadata(route, locale as Locale)
  const altLocale = locale === 'en' ? 'fr' : 'en'

  return {
    title: meta.title,
    description: meta.description,
    alternates: {
      canonical: `/${locale}/route/${slug}`,
      languages: {
        [locale]: `/${locale}/route/${slug}`,
        [altLocale]: `/${altLocale}/route/${slug}`,
      },
    },
    openGraph: meta.openGraph,
  }
}

/**
 * Page shown for a pair that includes a station not yet in service. It says so
 * plainly and points to what runs today, instead of inventing a train.
 */
function NotInServiceRoute({ slug, locale, pending }: {
  slug: string
  locale: Locale
  pending: { closed: Station; other: Station; closedIsOrigin: boolean }
}) {
  const t = getTranslations(locale)
  const isFr = locale === 'fr'
  const baseUrl = "https://mtlmetromap.com"
  const altLocale = locale === 'en' ? 'fr' : 'en'
  const { closed, other, closedIsOrigin } = pending
  const from = closedIsOrigin ? closed : other
  const to = closedIsOrigin ? other : closed
  const isAirport = closed.id === 'yul-aeroport-de-montreal'

  // The 747 stops at these two metro stations, so the rest of the trip is an
  // ordinary route between one of them and the other end of the pair.
  const busStops = ['lionel-groulx', 'berri-uqam']
  // When the other end is itself a 747 stop, the bus is the whole trip.
  const otherIsBusStop = busStops.includes(other.id)
  const onward = isAirport && !otherIsBusStop
    ? busStops
        .filter(() => isStationOpen(other))
        .map((hub) => {
          const route = closedIsOrigin ? findRoute(hub, other.id) : findRoute(other.id, hub)
          if (!route) return null
          const hubStation = closedIsOrigin ? route.from : route.to
          return {
            hubName: hubStation.name,
            minutes: route.totalTime,
            href: closedIsOrigin
              ? `/${locale}/route/${hub}-to-${other.slug}`
              : `/${locale}/route/${other.slug}-to-${hub}`,
          }
        })
        .filter((x): x is { hubName: string; minutes: number; href: string } => x !== null)
    : []

  const crumbs = [
    { name: from.name, url: `/${locale}/station/${from.slug}` },
    { name: t.routeTo(to.name), url: `/${locale}/route/${slug}` },
  ]

  return (
    <>
      <SchemaMarkup data={[generateBreadcrumbSchema(crumbs, baseUrl)]} />

      {/* hreflang */}
      <link rel="alternate" hrefLang={locale} href={`${baseUrl}/${locale}/route/${slug}`} />
      <link rel="alternate" hrefLang={altLocale} href={`${baseUrl}/${altLocale}/route/${slug}`} />

      <div className="max-w-6xl mx-auto px-5 py-6 sm:py-8">
        <Breadcrumbs items={crumbs} locale={locale} />

        <div className="mt-5 mb-8">
          <h1 className="font-heading text-2xl sm:text-[32px] font-bold tracking-tight leading-tight break-words">
            {from.name}
            <span className="text-[var(--text-muted)] mx-2 font-normal">&rarr;</span>
            {to.name}
          </h1>
          <p className="text-[var(--text-secondary)] text-[15px] mt-2 leading-relaxed">
            {isFr
              ? `La station ${closed.name} du REM n'est pas encore en service. Son ouverture est prévue en ${closed.opens}, alors aucun train ne fait ce trajet pour le moment.`
              : `${closed.name} REM station is not in service yet. It is expected to open in ${closed.opens}, so no train makes this trip for now.`}
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6">
          <div className="space-y-6">
            {isAirport ? (
              <div className="info-card">
                <div className="info-card-header">
                  {isFr ? `Comment faire ce trajet aujourd'hui` : `How to make this trip today`}
                </div>
                <div className="info-card-body text-[14px] text-[var(--text-secondary)] leading-relaxed space-y-3">
                  <p>
                    {isFr
                      ? `La navette 747 de la STM relie l'aéroport au centre-ville 24 heures sur 24, sept jours sur sept. Elle s'arrête aux stations de métro Lionel-Groulx et Berri-UQAM, et le jour elle passe toutes les 10 à 15 minutes.`
                      : `The STM 747 bus links the airport and downtown 24 hours a day, seven days a week. It stops at Lionel-Groulx and Berri-UQAM metro stations, and during the day it leaves every 10 to 15 minutes.`}
                  </p>
                  {otherIsBusStop && (
                    <p>
                      {isFr
                        ? `La navette s'arrête à ${other.name}, alors elle fait ce trajet sans correspondance.`
                        : `The bus stops at ${other.name}, so it covers this trip without a transfer.`}
                    </p>
                  )}
                  {onward.length > 0 && (
                    <>
                      <p>
                        {closedIsOrigin
                          ? (isFr
                              ? `Depuis l'un de ces deux arrêts, poursuivez jusqu'à ${other.name} :`
                              : `From either of those stops, continue to ${other.name}:`)
                          : (isFr
                              ? `Depuis ${other.name}, rendez-vous à l'un de ces deux arrêts pour prendre la navette :`
                              : `From ${other.name}, travel to either of those stops to board the bus:`)}
                      </p>
                      <ul className="space-y-2">
                        {onward.map((o) => (
                          <li key={o.href}>
                            <Link href={o.href} className="text-[var(--accent)] hover:underline font-medium">
                              {closedIsOrigin ? `${o.hubName} → ${other.name}` : `${other.name} → ${o.hubName}`}
                            </Link>
                            <span className="text-[var(--text-muted)]"> · {o.minutes} min</span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  <p className="flex flex-wrap gap-x-5 gap-y-2 pt-1">
                    <Link href={`/${locale}/guide/yul-airport-to-downtown`} className="text-[var(--accent)] hover:underline font-medium">
                      {isFr ? `Guide de l'aéroport au centre-ville` : `Airport to downtown guide`}
                    </Link>
                    <Link href={`/${locale}/bus/747`} className="text-[var(--accent)] hover:underline font-medium">
                      {isFr ? `Arrêts de la navette 747` : `747 bus stops`}
                    </Link>
                  </p>
                </div>
              </div>
            ) : (
              <div className="info-card">
                <div className="info-card-header">
                  {isFr ? `En attendant l'ouverture` : `Until the station opens`}
                </div>
                <div className="info-card-body text-[14px] text-[var(--text-secondary)] leading-relaxed space-y-3">
                  <p>
                    {isFr
                      ? `${closed.name} ouvrira avec l'antenne de l'aéroport du REM. D'ici là, cherchez un trajet à partir d'une station déjà en service.`
                      : `${closed.name} will open with the REM airport branch. Until then, look up a trip from a station that is already in service.`}
                  </p>
                  <p>
                    <Link href={`/${locale}/station/${closed.slug}`} className="text-[var(--accent)] hover:underline font-medium">
                      {isFr ? `Voir la station ${closed.name}` : `See ${closed.name} station`}
                    </Link>
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-5">
            <div className="info-card">
              <div className="info-card-header">{t.findAnotherRoute}</div>
              <div className="info-card-body">
                <SearchBar stations={allStations} compact locale={locale} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

export default async function RoutePage({ params }: RoutePageProps) {
  const { slug, locale } = await params
  const parsed = parseSlug(slug)
  if (!parsed) notFound()

  const pending = unopenedEnd(parsed.from, parsed.to)
  if (pending) return <NotInServiceRoute slug={slug} locale={locale as Locale} pending={pending} />

  const route = findRoute(parsed.from, parsed.to)
  if (!route) notFound()

  const comparison = findRoutes(parsed.from, parsed.to)

  const t = getTranslations(locale as Locale)
  const baseUrl = "https://mtlmetromap.com"
  const altLocale = locale === 'en' ? 'fr' : 'en'

  const schemas = [
    generateRouteSchema(route),
    generateFAQSchema(route),
    generateBreadcrumbSchema(
      [
        { name: route.from.name, url: `/${locale}/station/${route.from.slug}` },
        { name: t.routeTo(route.to.name), url: `/${locale}/route/${slug}` },
      ],
      baseUrl
    ),
  ]

  return (
    <>
      <SchemaMarkup data={schemas} />
      <ViewTracker fromSlug={route.from.slug} toSlug={route.to.slug} />

      {/* hreflang */}
      <link rel="alternate" hrefLang={locale} href={`${baseUrl}/${locale}/route/${slug}`} />
      <link rel="alternate" hrefLang={altLocale} href={`${baseUrl}/${altLocale}/route/${slug}`} />

      <div className="max-w-6xl mx-auto px-5 py-6 sm:py-8">
        <Breadcrumbs
          items={[
            { name: route.from.name, url: `/${locale}/station/${route.from.slug}` },
            { name: t.routeTo(route.to.name), url: `/${locale}/route/${slug}` },
          ]}
          locale={locale as Locale}
        />

        <div className="mt-5 mb-8">
          <div className="flex items-center gap-2">
            <h1 className="font-heading text-2xl sm:text-[32px] font-bold tracking-tight leading-tight break-words">
              {route.from.name}
              <span className="text-[var(--text-muted)] mx-2 font-normal">&rarr;</span>
              {route.to.name}
            </h1>
            <ShareButton
              url={`${baseUrl}/${locale}/route/${slug}`}
              title={`${route.from.name} \u2192 ${route.to.name}`}
              copiedLabel={t.copied}
              shareLabel={t.shareRoute}
            />
          </div>
          <p className="text-[var(--text-secondary)] text-[15px] mt-2 leading-relaxed">
            {t.routeDescription(route.totalTime, route.stops, route.transfers.length, formatPrice(route.fare.price), route.distance)}
          </p>

          <Suspense fallback={null}>
            <RouteTimePlan
              locale={locale as Locale}
              totalTime={route.totalTime}
              firstTrain={route.firstTrain}
              lastTrain={route.lastTrain}
              variant="banner"
            />
          </Suspense>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6">
          <div className="space-y-6">
            <RouteComparisonTabs comparison={comparison ?? { primary: route, alternatives: [] }} locale={locale as Locale} />

            <FAQ route={route} locale={locale as Locale} />
          </div>

          <div className="space-y-5">
            <div className="info-card">
              <div className="info-card-header">{t.routeDetails}</div>
              <div className="info-card-body">
                <dl className="space-y-3 text-[14px]">
                  <div className="flex justify-between items-center">
                    <dt className="text-[var(--text-muted)]">{t.distance}</dt>
                    <dd className="font-medium">{route.distance} km</dd>
                  </div>
                  <div className="flex justify-between items-center">
                    <dt className="text-[var(--text-muted)]">{t.lines}</dt>
                    <dd className="flex gap-1.5">
                      {route.segments.map((seg) => (
                        <span key={seg.line.id} className="line-badge" style={{ backgroundColor: seg.line.color, color: seg.line.textColor }}>
                          {locale === 'fr' ? seg.line.nameFr.replace('Ligne ', '') : seg.line.name.replace(' Line', '')}
                        </span>
                      ))}
                    </dd>
                  </div>
                  <div className="h-px bg-[var(--border)]" />
                  <div className="flex justify-between items-center">
                    <dt className="text-[var(--text-muted)]">{t.fareZone}</dt>
                    <dd className="font-medium">Zone {route.fare.zones.join("")}</dd>
                  </div>
                  <div className="flex justify-between items-center">
                    <dt className="text-[var(--text-muted)]">{t.ticketValid}</dt>
                    <dd className="font-medium">{route.fare.validityMinutes} min</dd>
                  </div>
                  <div className="h-px bg-[var(--border)]" />
                  <div className="flex justify-between items-center">
                    <dt className="text-[var(--text-muted)]">{t.firstTrain}</dt>
                    <dd className="font-medium font-heading tabular-nums">{route.firstTrain}</dd>
                  </div>
                  <div className="flex justify-between items-center">
                    <dt className="text-[var(--text-muted)]">{t.lastTrain}</dt>
                    <dd className="font-medium font-heading tabular-nums">{route.lastTrain}</dd>
                  </div>
                  <Suspense fallback={null}>
                    <RouteTimePlan
                      locale={locale as Locale}
                      totalTime={route.totalTime}
                      firstTrain={route.firstTrain}
                      lastTrain={route.lastTrain}
                      variant="details"
                    />
                  </Suspense>
                  <div className="flex justify-between items-center">
                    <dt className="text-[var(--text-muted)]">{t.accessible}</dt>
                    <dd className="font-medium">{route.from.accessible && route.to.accessible ? t.yes : t.partial}</dd>
                  </div>
                </dl>
              </div>
            </div>

            <PopularRoutes stationSlug={route.from.slug} locale={locale as Locale} />

            <Link href={`/${locale}/route/${route.to.slug}-to-${route.from.slug}`} className="info-card block hover:border-[#bbb] transition-colors group">
              <div className="p-4 text-center">
                <span className="text-[14px] font-medium text-[var(--accent)] group-hover:underline">
                  {route.to.name} &rarr; {route.from.name}
                </span>
                <span className="block text-[12px] text-[var(--text-muted)] mt-0.5">{t.viewReverseRoute}</span>
              </div>
            </Link>

            <div className="info-card">
              <div className="info-card-header">{t.findAnotherRoute}</div>
              <div className="info-card-body">
                <SearchBar stations={allStations} compact locale={locale as Locale} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
