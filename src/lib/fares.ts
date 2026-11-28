import type { FareInfo } from './types'

// ARTM regular fares, from the STM fare schedule effective July 1, 2026
// (stm.info, "Regular transit fare schedule" PDF, read 2026-11-28).
// Zone A: agglomeration of Montreal
// Zone B: Laval and the agglomeration of Longueuil
// Zone C: northern and southern suburbs
// Zone D: municipalities outside the ARTM limit
//
// "All Modes" fares (metro, REM, train, bus) exist in four versions only:
// A, AB, ABC and ABCD. Every station this site covers is a rail station, so
// the fare a rider needs is set by the outermost zone the trip touches. ARTM
// states this directly (artm.quebec/tarification/tous-modes): a metro, REM or
// train trip that stays inside Zone B needs the AB fare, one inside B and C or
// only C needs ABC, and one inside B, C and D needs ABCD.

export const FARES_EFFECTIVE = '2026-07-01'

export interface ZoneFare {
  id: 'A' | 'AB' | 'ABC' | 'ABCD'
  single: number
  monthly: number
}

export const ZONE_FARES: ZoneFare[] = [
  { id: 'A', single: 3.75, monthly: 110.0 },
  { id: 'AB', single: 5.0, monthly: 170.0 },
  { id: 'ABC', single: 7.0, monthly: 206.0 },
  { id: 'ABCD', single: 9.5, monthly: 281.0 },
]

// Zone A passes and the reduced single fare, same schedule.
export const ZONE_A_PASSES = {
  twoTrip: 7.0,
  tenTrip: 35.0,
  day: 11.25,
  threeDay: 21.75,
  weekly: 33.25,
  monthly: 110.0,
  reducedSingle: 2.75,
  opusCard: 6.0,
}

const ZONE_ORDER = ['A', 'B', 'C', 'D']

/** The All Modes fare that covers a trip touching the given zones. */
export function fareForZones(zonesTraversed: string[]): ZoneFare {
  let outermost = 0
  for (const z of zonesTraversed) {
    for (const char of z) {
      const idx = ZONE_ORDER.indexOf(char)
      if (idx > outermost) outermost = idx
    }
  }
  return ZONE_FARES[outermost]
}

export function calculateFare(zonesTraversed: string[]): FareInfo {
  // Flatten zone strings (a station might be in zone 'AB')
  const allZones = new Set<string>()
  for (const z of zonesTraversed) {
    for (const char of z) {
      if (ZONE_ORDER.includes(char)) {
        allZones.add(char)
      }
    }
  }
  const sortedZones = [...allZones].sort(
    (a, b) => ZONE_ORDER.indexOf(a) - ZONE_ORDER.indexOf(b)
  )

  const fare = fareForZones(zonesTraversed)

  return {
    zones: sortedZones,
    price: fare.single,
    currency: 'CAD',
    ticketType: `Zone ${fare.id} - All Modes`,
    validityMinutes: 120,
  }
}

export function formatPrice(price: number): string {
  return `$${price.toFixed(2)}`
}
