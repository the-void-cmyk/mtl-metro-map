import type { NextConfig } from "next"

// Station ids removed when the REM data was corrected against rem.info
// (2026-11-28). Their station and route URLs were live and indexed, so each one
// redirects permanently to the station it was, or to the only real station
// with that name.
//
// From REM's official station names (rem.info/en/newsrelease/official-names-stations):
// "A40", "Pointe-Claire" and "Sainte-Anne-de-Bellevue" were the 2016 names of
// Cote-de-Liesse, Fairview-Pointe-Claire and Anse-a-l'Orme.
//
// "Cedar Park" and "Du Canal" were never REM stations. The only stations with
// those names are on the exo network, and the old "cedar-park" entry had the
// same coordinates as the repo's exo Cedar Park station.
//
// "saint-hubert" was renamed on 2026-12-02 to exo's name for the station,
// Longueuil-Saint-Hubert (exo's station page, line 13 page and train feed).
const RETIRED_STATIONS: Record<string, string> = {
  "a-40": "cote-de-liesse-rem",
  "pointe-claire": "fairview-pointe-claire",
  "sainte-anne-de-bellevue": "anse-a-l-orme",
  "cedar-park": "cedar-park-exo",
  "du-canal": "du-canal-exo",
  "saint-hubert": "longueuil-saint-hubert",
}

type Redirect = { source: string; destination: string; permanent: boolean }

/**
 * Station pages, and route pages with a retired id at either end, in one hop.
 * Rules are tried in order, so the specific ones come first: both ends
 * retired, then a route that collapses into one station (it goes to that
 * station's page), then one retired end.
 */
function retiredStationRedirects(): Redirect[] {
  const L = "/:locale(en|fr)"
  const rules: Redirect[] = []
  const add = (source: string, destination: string) => rules.push({ source, destination, permanent: true })
  const entries = Object.entries(RETIRED_STATIONS)

  for (const [oldId, newId] of entries) add(`${L}/station/${oldId}`, `/:locale/station/${newId}`)

  for (const [a, a2] of entries) {
    for (const [b, b2] of entries) {
      if (a === b) continue
      add(`${L}/route/${a}-to-${b}`, a2 === b2 ? `/:locale/station/${a2}` : `/:locale/route/${a2}-to-${b2}`)
    }
  }
  for (const [oldId, newId] of entries) {
    add(`${L}/route/${oldId}-to-${newId}`, `/:locale/station/${newId}`)
    add(`${L}/route/${newId}-to-${oldId}`, `/:locale/station/${newId}`)
  }
  for (const [oldId, newId] of entries) {
    add(`${L}/route/${oldId}-to-:to`, `/:locale/route/${newId}-to-:to`)
    add(`${L}/route/:from-to-${oldId}`, `/:locale/route/:from-to-${newId}`)
  }
  return rules
}

const nextConfig: NextConfig = {
  async redirects() {
    return retiredStationRedirects()
  },
}

export default nextConfig
