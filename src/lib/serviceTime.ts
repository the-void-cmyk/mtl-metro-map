// Time helpers for first and last train times. No data imports, so client
// components can use this module without pulling the schedule into the
// browser bundle.
//
// Times are service-day times written the GTFS way: "24:35" is 12:35 a.m. at
// the end of the service day that started the evening before. A service day
// ends at 4:00, so a departure at 00:30 on a Sunday belongs to Saturday's
// service.

import type { Locale } from './i18n'

export type DayType = 'weekday' | 'saturday' | 'sunday'
export const DAY_TYPES: DayType[] = ['weekday', 'saturday', 'sunday']

/** First and last departure of one direction on one day type. */
export interface ServiceSpan {
  first: string
  last: string
}

/** null means no train in that direction on that day type. */
export type ServiceDays = Record<DayType, ServiceSpan | null>

const NB = ' '
const SERVICE_DAY_START = 4 * 60

/** "24:35" -> 1475 minutes after the start of the service day's calendar date. */
export function serviceMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

/**
 * "05:30" -> "5:30 a.m." / "5 h 30"; "24:35" -> "12:35 a.m." / "0 h 35".
 * `prose` drops ":00" in running text ("1 a.m.", "1 h"), as the schedule page
 * does; tables keep the full form.
 */
export function formatServiceTime(time: string, locale: Locale, prose = false): string {
  const [rawH, m] = time.split(':').map(Number)
  const h = rawH % 24
  const mm = String(m).padStart(2, '0')
  if (locale === 'fr') return prose && m === 0 ? `${h}${NB}h` : `${h}${NB}h${NB}${mm}`
  const h12 = h % 12 === 0 ? 12 : h % 12
  const suffix = h < 12 ? 'a.m.' : 'p.m.'
  return prose && m === 0 ? `${h12}${NB}${suffix}` : `${h12}:${mm}${NB}${suffix}`
}

/** True when the time falls after midnight, in the night that follows the day. */
export function isAfterMidnight(time: string): boolean {
  return serviceMinutes(time) >= 24 * 60
}

export function dayTypeOfWeekday(weekday: number): DayType {
  // 0 = Sunday ... 6 = Saturday, as Date.getDay() returns.
  return weekday === 0 ? 'sunday' : weekday === 6 ? 'saturday' : 'weekday'
}

/**
 * Which service day a clock time on a calendar weekday belongs to, and its
 * minute in that service day. 00:30 on a Sunday is minute 1470 of Saturday.
 */
export function toServiceDay(clock: string, weekday: number): { dayType: DayType; minutes: number } {
  const [h, m] = clock.split(':').map(Number)
  const minutes = h * 60 + m
  if (minutes < SERVICE_DAY_START) {
    return { dayType: dayTypeOfWeekday((weekday + 6) % 7), minutes: minutes + 24 * 60 }
  }
  return { dayType: dayTypeOfWeekday(weekday), minutes }
}

/** Whether a departure at `clock` on `weekday` has no train in this direction. */
export function isOutsideService(clock: string, weekday: number, days: ServiceDays): boolean {
  const { dayType, minutes } = toServiceDay(clock, weekday)
  const span = days[dayType]
  if (!span) return true
  return minutes < serviceMinutes(span.first) || minutes > serviceMinutes(span.last)
}

/** Day of the week (0 = Sunday) in Montreal, offset by `addDays`. */
export function montrealWeekday(now: Date, addDays = 0): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Montreal', weekday: 'short' }).format(now)
  const index = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name)
  return (((index + addDays) % 7) + 7) % 7
}

/** "January 3, 2027" / "3 janvier 2027" from "2027-01-03". */
export function formatIsoDate(iso: string, locale: Locale): string {
  const [y, m, d] = iso.split('-').map(Number)
  const text = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-CA' : 'en-CA', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)))
  // French writes the first of the month as "1er".
  return locale === 'fr' ? text.replace(/^1 /, '1er ') : text
}
