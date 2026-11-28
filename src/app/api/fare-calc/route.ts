import { NextRequest, NextResponse } from "next/server"
import { findRoute } from "@/lib/router"
import { fareForZones } from "@/lib/fares"

export async function GET(request: NextRequest) {
  const from = request.nextUrl.searchParams.get("from")
  const to = request.nextUrl.searchParams.get("to")

  if (!from || !to) {
    return NextResponse.json(
      { error: "Missing from or to parameter" },
      { status: 400 }
    )
  }

  const route = findRoute(from, to)

  if (!route) {
    return NextResponse.json(
      { error: "Route not found" },
      { status: 404 }
    )
  }

  // The pass a rider needs is the All Modes pass for the outermost zone touched.
  const fare = fareForZones(route.fare.zones)
  const zoneKey = fare.id
  const monthlyPrice = fare.monthly

  return NextResponse.json({
    zones: route.fare.zones,
    zoneKey,
    singleTrip: route.fare.price,
    monthlyPass: monthlyPrice,
    ticketType: route.fare.ticketType,
  })
}
