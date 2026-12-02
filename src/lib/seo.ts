import type { RouteResult, Station, Line } from './types'
import { formatPrice } from './fares'
import { getCTRVariant } from './ctr-variants'
import { formatServiceTime } from './serviceTime'
import {
  getRouteTrainTimes,
  getStationTrainRows,
  routeTrainsAnswer,
  rowHoursValue,
  rowName,
  stationHoursSentence,
} from './trainTimes'

// Weekday first and last departure of the train the route starts on, as a
// sentence, or '' when there is no schedule for it. Same data as the route
// page's first and last train card.
function routeWeekdayHours(route: RouteResult): string {
  const day = getRouteTrainTimes(route).boarding?.row?.days.weekday
  if (!day) return ''
  // English times end in "a.m.", so drop the sentence's own period after one.
  return `On weekdays the first train leaves at ${formatServiceTime(day.first, 'en', true)} and the last at ${formatServiceTime(day.last, 'en', true)}.`.replace(/([ap]\.m\.)\./g, '$1')
}

// Generate metadata for a route page
export function generateRouteMetadata(route: RouteResult, locale: 'en' | 'fr' = 'en') {
  const variant = getCTRVariant(route.from.slug, route.to.slug)
  const title = locale === 'fr' ? generateTitleFr(route) : generateTitle(route, variant)
  const description = locale === 'fr' ? generateDescriptionFr(route) : generateDescription(route, variant)

  return {
    title,
    description,
    canonical: `/route/${route.from.slug}-to-${route.to.slug}`,
    openGraph: {
      title,
      description,
      type: 'website',
      url: `/route/${route.from.slug}-to-${route.to.slug}`,
      siteName: 'MTL Metro',
    },
  }
}

function generateTitle(route: RouteResult, variant: string): string {
  const from = route.from.name
  const to = route.to.name
  const time = route.totalTime
  const stops = route.stops
  const fare = formatPrice(route.fare.price)
  const transfers = route.transfers.length
  const distance = route.distance

  // Each variant keeps its distinct style (CTR experiment preserved), but all
  // now carry the distance, which is the highest-impression query intent.
  switch (variant) {
    case 'A':
      return `${from} to ${to} - ${time} min, ${distance} km, ${stops} stops`
    case 'B':
      return `${from} to ${to} Route & Schedule (${distance} km)`
    case 'C':
      return `How to Get from ${from} to ${to} | ${time} min, ${distance} km`
    case 'D':
      return `${from} to ${to} | ${distance} km, ${fare}, ${transfers} Transfer${transfers !== 1 ? 's' : ''}`
    default:
      return `${from} to ${to} - ${time} min, ${distance} km`
  }
}

function generateDescription(route: RouteResult, variant: string): string {
  const from = route.from.name
  const to = route.to.name
  const time = route.totalTime
  const stops = route.stops
  const fare = formatPrice(route.fare.price)
  const transfers = route.transfers.length
  const distance = route.distance
  // A change between two REM branches is two segments on one line; name it once.
  const lineNames = [...new Set(route.segments.map(s => s.line.name))].join(', ')

  switch (variant) {
    case 'A':
      return `Get from ${from} to ${to} in ${time} minutes. ${stops} stops, ${transfers} transfer(s), ${distance} km. Fare: ${fare}. ${routeWeekdayHours(route)} Montreal Metro route guide.`.replace(/ {2,}/g, ' ')
    case 'B':
      return `Plan your Montreal Metro trip from ${from} to ${to}. ${time}-minute ride (${distance} km) via ${lineNames}. See schedule, distance, fare (${fare}), and step-by-step directions.`
    case 'C':
    default:
      return `${from} to ${to} metro route: ${time} min, ${distance} km, ${fare}. ${stops} stops, ${transfers} transfer(s). Includes distance, ${routeWeekdayHours(route) ? 'first/last train times, ' : ''}fare info, and step-by-step directions.`
  }
}

// French route title/description: targets "trajet métro montréal" + "distance" queries
function generateTitleFr(route: RouteResult): string {
  const transfers = route.transfers.length
  return `${route.from.name} à ${route.to.name} en métro : ${route.totalTime} min, ${route.distance} km${transfers === 0 ? ', direct' : `, ${transfers} corresp.`}`
}

function generateDescriptionFr(route: RouteResult): string {
  const lineNames = [...new Set(route.segments.map(s => s.line.nameFr))].join(', ')
  const transfers = route.transfers.length
  return `Trajet de métro de ${route.from.name} à ${route.to.name} : ${route.totalTime} minutes, ${route.stops} arrêts, ${transfers} correspondance(s), ${route.distance} km. Tarif ${formatPrice(route.fare.price)}. Horaires, distance et itinéraire étape par étape via ${lineNames}.`
}

// Generate station page metadata
export function generateStationMetadata(station: Station, lines: Line[], locale: 'en' | 'fr' = 'en') {
  // A station that has not opened yet has no trains to advertise.
  if (station.opens) {
    const name = locale === 'fr' ? (station.nameFr || station.name) : station.name
    return locale === 'fr'
      ? {
          title: `Station ${name} du REM : ouverture prévue en ${station.opens}`,
          description: `La station ${name} du REM n'est pas encore en service. Son ouverture est prévue en ${station.opens}. Voyez comment faire le trajet d'ici là.`,
          canonical: `/station/${station.slug}`,
        }
      : {
          title: `${name} REM Station: Opening Expected in ${station.opens}`,
          description: `${name} REM station is not in service yet. It is expected to open in ${station.opens}. See how to make the trip until then.`,
          canonical: `/station/${station.slug}`,
        }
  }
  // REM and exo stations are not STM metro stations, so their titles must not
  // say so. Metro titles are left exactly as they were, because they rank.
  if (station.network !== 'metro') {
    const bare = (n: string) => n.replace(/\s*\((REM|Exo|exo)\)$/, '')
    const hours = stationHoursSentence(getStationTrainRows(station.id), locale) ?? ''
    if (locale === 'fr') {
      const lineNames = lines.map(l => l.nameFr).join(', ')
      const name = bare(station.nameFr || station.name)
      return station.network === 'rem'
        ? {
            title: `Station ${name} du REM : horaires, carte et correspondances`,
            description: `Station ${name} du REM, zone ${station.zone}. ${hours} Trouvez vos trajets, horaires et correspondances.`.replace(/ {2,}/g, ' '),
            canonical: `/station/${station.slug}`,
          }
        : {
            title: `Gare ${name} (train ${lineNames}) : horaires et correspondances`,
            description: `Gare ${name} du train de banlieue ${lineNames}, zone ${station.zone}. ${hours} Trouvez vos trajets, horaires et correspondances.`.replace(/ {2,}/g, ' '),
            canonical: `/station/${station.slug}`,
          }
    }
    const lineNames = lines.map(l => l.name).join(', ')
    const name = bare(station.name)
    return station.network === 'rem'
      ? {
          title: `${name} REM Station, Montreal: Schedule, Map & Connections`,
          description: `${name} station on the REM light rail, zone ${station.zone}. ${hours} Find routes, schedules and connections.`.replace(/ {2,}/g, ' '),
          canonical: `/station/${station.slug}`,
        }
      : {
          title: `${name} Train Station (${lineNames}): Schedule & Connections`,
          description: `${name} station on the ${lineNames} commuter train, zone ${station.zone}. ${hours} Find routes, schedules and connections.`.replace(/ {2,}/g, ' '),
          canonical: `/station/${station.slug}`,
        }
  }
  if (locale === 'fr') {
    const lineNames = lines.map(l => l.nameFr).join(', ')
    const stationName = station.nameFr || station.name
    return {
      title: `Station ${stationName} (STM) Métro Montréal : ${lineNames}, Horaires`,
      description: `Station ${stationName}, ${lineNames}. Zone ${station.zone}. ${stationHoursSentence(getStationTrainRows(station.id), 'fr') ?? ''} Trouvez vos trajets, horaires et destinations populaires.`.replace(/ {2,}/g, ' '),
      canonical: `/station/${station.slug}`,
    }
  }
  const lineNames = lines.map(l => l.name).join(', ')
  return {
    title: `STM ${station.name} Station, Montreal Metro: ${lineNames}, Map & Schedule`,
    description: `${station.name} station info: ${lineNames}. Zone ${station.zone}. ${stationHoursSentence(getStationTrainRows(station.id), 'en') ?? ''} Find routes, schedules, and popular destinations.`.replace(/ {2,}/g, ' '),
    canonical: `/station/${station.slug}`,
  }
}

// Generate line page metadata
export function generateLineMetadata(line: Line, stationCount: number, locale: 'en' | 'fr' = 'en') {
  // The REM is light rail and Exo is commuter rail, neither is the STM Metro.
  // Titling them "... Montreal Metro" was both wrong and cost us the map queries
  // ("rem map" ranked a random station page instead of this one).
  if (locale === 'fr') {
    if (line.network === 'rem') {
      return {
        title: `Carte du ${line.nameFr} : les ${stationCount} stations, plan de la ligne et horaires`,
        description: `Carte du ${line.nameFr}, le train léger de Montréal : les ${stationCount} stations dans l'ordre, plan de la ligne, horaires, tarifs et correspondances avec le métro STM et les trains Exo.`,
        canonical: `/line/${line.id}`,
      }
    }
    if (line.network === 'exo') {
      return {
        title: `Train de banlieue ${line.nameFr} : les ${stationCount} gares, carte et horaires`,
        // nameFr already says "exo" and the line number, as in "exo 11 Vaudreuil/Hudson".
        description: `Ligne de train de banlieue ${line.nameFr} à Montréal : les ${stationCount} gares dans l'ordre, carte du trajet, horaires et correspondances avec le métro STM et le REM.`,
        canonical: `/line/${line.id}`,
      }
    }
    return {
      title: `${line.nameFr} Métro Montréal : Liste des ${stationCount} Stations dans l'Ordre`,
      description: `${line.nameFr} : liste complète des ${stationCount} stations dans l'ordre, avec carte du trajet, horaires et correspondances. Guide de la ligne du métro de Montréal.`,
      canonical: `/line/${line.id}`,
    }
  }
  if (line.network === 'rem') {
    return {
      title: `${line.name} Map: All ${stationCount} Stations in Order, Schedule & Connections`,
      description: `${line.name} light rail map for Montreal: all ${stationCount} stations in order, line map, schedules, fares, and connections to the STM Metro and Exo commuter trains.`,
      canonical: `/line/${line.id}`,
    }
  }
  if (line.network === 'exo') {
    return {
      title: `${line.name} Commuter Train: All ${stationCount} Stations, Map & Schedule`,
      // name already says "exo" and the line number, as in "exo 11 Vaudreuil/Hudson".
      description: `${line.name} commuter train in Montreal: all ${stationCount} stations in order, route map, schedules, and connections to the STM Metro and the REM.`,
      canonical: `/line/${line.id}`,
    }
  }
  return {
    title: `${line.name} Montreal Metro: All ${stationCount} Stations in Order, Map & Schedule`,
    description: `${line.name}: full list of all ${stationCount} stations in order, with route map, schedules, transfers, and connections. Montreal Metro line guide.`,
    canonical: `/line/${line.id}`,
  }
}

// Generate bus route page metadata
export function generateBusMetadata(bus: { route: string; name: string; stopCount: number }, locale: 'en' | 'fr' = 'en') {
  if (locale === 'fr') {
    return {
      title: `Bus ${bus.route} ${bus.name} (STM) : arrêts, horaires et trajet`,
      description: `Ligne d'autobus ${bus.route} ${bus.name} de la STM à Montréal : liste des ${bus.stopCount} arrêts dans l'ordre, fréquence, correspondances métro et trajet.`,
      canonical: `/bus/${bus.route}`,
    }
  }
  return {
    title: `STM Bus ${bus.route} ${bus.name}: Route, Stops & Schedule`,
    description: `STM bus route ${bus.route} ${bus.name} in Montreal: all ${bus.stopCount} stops in order, frequency, metro and REM connections, and route map.`,
    canonical: `/bus/${bus.route}`,
  }
}

// TransitStation / TrainStation JSON-LD for AI search and rich results
export function generateStationSchema(station: Station, lines: Line[], locale: 'en' | 'fr' = 'en') {
  const stationName = locale === 'fr' ? (station.nameFr || station.name) : station.name
  const lineLabel = locale === 'fr' ? 'Lignes' : 'Lines'
  return {
    '@context': 'https://schema.org',
    '@type': 'TrainStation',
    name: stationName,
    address: {
      '@type': 'PostalAddress',
      addressLocality: 'Montréal',
      addressRegion: 'QC',
      addressCountry: 'CA',
    },
    geo: {
      '@type': 'GeoCoordinates',
      latitude: station.lat,
      longitude: station.lng,
    },
    publicAccess: true,
    isAccessibleForFree: false,
    additionalProperty: [
      {
        '@type': 'PropertyValue',
        name: lineLabel,
        value: lines.map(l => locale === 'fr' ? l.nameFr : l.name).join(', '),
      },
      {
        '@type': 'PropertyValue',
        name: 'Zone',
        value: station.zone,
      },
      ...(station.opens
        ? [
            {
              '@type': 'PropertyValue',
              name: locale === 'fr' ? 'Ouverture prévue' : 'Expected opening',
              value: station.opens,
            },
          ]
        : // First and last train per line and direction, from the same
          // generated schedule data as the station page.
          getStationTrainRows(station.id).map((row) => ({
            '@type': 'PropertyValue',
            name: rowName(row, locale),
            value: rowHoursValue(row, locale),
          }))),
    ],
  }
}

// Schema.org JSON-LD for route pages
export function generateRouteSchema(route: RouteResult) {
  const steps = route.segments.flatMap((segment, segIndex) => {
    const segmentSteps = []

    // Board instruction
    segmentSteps.push({
      '@type': 'HowToStep',
      name: segIndex === 0
        ? `Board ${segment.line.name} at ${segment.startStation.name}`
        : `Transfer to ${segment.line.name} at ${segment.startStation.name}`,
      text: segIndex === 0
        ? `Board the ${segment.line.name} at ${segment.startStation.name} station heading towards ${segment.endStation.name}.`
        : `Transfer to the ${segment.line.name} at ${segment.startStation.name}. Board heading towards ${segment.endStation.name}.`,
    })

    // Ride instruction
    segmentSteps.push({
      '@type': 'HowToStep',
      name: `Ride ${segment.stops} stop${segment.stops !== 1 ? 's' : ''} (${segment.time} min)`,
      text: `Ride the ${segment.line.name} for ${segment.stops} stop${segment.stops !== 1 ? 's' : ''}, approximately ${segment.time} minutes.`,
    })

    return segmentSteps
  })

  // Add arrival step
  steps.push({
    '@type': 'HowToStep',
    name: `Arrive at ${route.to.name}`,
    text: `Exit at ${route.to.name} station. You have arrived at your destination.`,
  })

  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: `How to get from ${route.from.name} to ${route.to.name} by Metro`,
    description: `Take Montreal transit from ${route.from.name} to ${route.to.name}. ${route.totalTime} minutes, ${route.stops} stops, ${route.transfers.length} transfer(s). Fare: ${formatPrice(route.fare.price)}.`,
    totalTime: `PT${route.totalTime}M`,
    estimatedCost: {
      '@type': 'MonetaryAmount',
      currency: 'CAD',
      value: route.fare.price,
    },
    step: steps,
  }
}

// FAQ schema for route pages
export function generateFAQSchema(route: RouteResult) {
  const faqs = [
    {
      question: `How long does it take from ${route.from.name} to ${route.to.name}?`,
      answer: `The trip from ${route.from.name} to ${route.to.name} takes approximately ${route.totalTime} minutes with ${route.stops} stops and ${route.transfers.length} transfer(s).`,
    },
    {
      question: `How far is ${route.from.name} from ${route.to.name}?`,
      answer: `${route.from.name} is approximately ${route.distance} km from ${route.to.name} by metro, about a ${route.totalTime}-minute ride.`,
    },
    {
      question: `How much does the fare cost from ${route.from.name} to ${route.to.name}?`,
      answer: `The fare is ${formatPrice(route.fare.price)} (${route.fare.ticketType}). The ticket is valid for ${route.fare.validityMinutes} minutes.`,
    },
    {
      question: `How many transfers are needed from ${route.from.name} to ${route.to.name}?`,
      answer: route.transfers.length === 0
        ? `No transfers are needed. This is a direct route on the ${route.segments[0]?.line.name}.`
        : `${route.transfers.length} transfer(s) needed: ${route.transfers.map(t => t.fromLine === t.toLine
            // Two services of one line, such as the REM branches at Bois-Franc.
            ? `at ${t.stationName} (between ${route.segments.find((sg) => sg.line.id === t.fromLine)?.line.name ?? t.fromLine} branches)`
            : `at ${t.stationName} (${t.fromLine} to ${t.toLine})`).join(', ')}.`,
    },
  ]
  // Only when there is a schedule for the train the trip starts on.
  const trainsAnswer = routeTrainsAnswer(getRouteTrainTimes(route), 'en')
  if (trainsAnswer) {
    faqs.push({
      question: `What is the first and last train from ${route.from.name}?`,
      answer: trainsAnswer,
    })
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(faq => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer,
      },
    })),
  }
}

// Breadcrumb schema
export function generateBreadcrumbSchema(items: Array<{ name: string; url: string }>, baseUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: `${baseUrl}${item.url}`,
    })),
  }
}

// ImageObject schema for the static network map on /map. The PNG is the
// primary image; the PDF and SVG are listed as other encodings of the same map.
export function generateMapImageSchema(
  image: {
    png: string
    pngDisplay: string
    pdf: string
    svg: string
    width: number
    height: number
    name: string
    caption: string
    locale: 'en' | 'fr'
    date: string
  },
  baseUrl: string,
) {
  const px = (value: number) => ({ '@type': 'QuantitativeValue', value, unitText: 'px' })
  return {
    '@context': 'https://schema.org',
    '@type': 'ImageObject',
    name: image.name,
    caption: image.caption,
    description: image.caption,
    contentUrl: `${baseUrl}${image.png}`,
    url: `${baseUrl}${image.png}`,
    thumbnailUrl: `${baseUrl}${image.pngDisplay}`,
    encodingFormat: 'image/png',
    width: px(image.width),
    height: px(image.height),
    inLanguage: image.locale === 'fr' ? 'fr-CA' : 'en-CA',
    datePublished: image.date,
    representativeOfPage: true,
    creditText: 'MTL Metro',
    creator: { '@type': 'Organization', name: 'MTL Metro', url: baseUrl },
    encoding: [
      { '@type': 'MediaObject', contentUrl: `${baseUrl}${image.pdf}`, encodingFormat: 'application/pdf' },
      { '@type': 'MediaObject', contentUrl: `${baseUrl}${image.svg}`, encodingFormat: 'image/svg+xml' },
    ],
  }
}

// Website schema (for SERP site name)
export function generateWebsiteSchema(baseUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'MTL Metro',
    url: baseUrl,
    description: 'Montreal Metro route finder. Plan your trip across Metro, REM, and Exo commuter trains.',
    potentialAction: {
      '@type': 'SearchAction',
      target: `${baseUrl}/search?q={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  }
}
