import type { ScheduleRepeat } from '../../../types/api'

export const REPEAT_LABELS: Record<ScheduleRepeat, string> = {
  none: "Doesn't repeat",
  daily: 'Every day',
  weekdays: 'Every weekday',
  weekly: 'Every week',
}

/** Value for <input type="datetime-local"> in the browser's zone. */
export function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`
}

export function fromLocalInputValue(value: string): Date | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function atNine(date: Date) {
  const d = new Date(date)
  d.setHours(9, 0, 0, 0)
  return d
}

export interface QuickPick {
  label: string
  date: Date
}

/** Common times to pick with one click. */
export function quickPicks(now = new Date()): QuickPick[] {
  const inOneHour = new Date(now)
  inOneHour.setMinutes(0, 0, 0)
  inOneHour.setHours(inOneHour.getHours() + 1)
  if (inOneHour.getTime() - now.getTime() < 30 * 60_000) {
    inOneHour.setHours(inOneHour.getHours() + 1)
  }

  const tomorrow = atNine(now)
  tomorrow.setDate(tomorrow.getDate() + 1)

  const monday = atNine(now)
  const daysToMonday = (8 - monday.getDay()) % 7 || 7
  monday.setDate(monday.getDate() + daysToMonday)

  const picks = [inOneHour, tomorrow, monday].map((date) => ({
    label: formatWhen(date, now),
    date,
  }))
  // Late at night the next hour can be tomorrow, and tomorrow can be Monday.
  return picks.filter(
    (pick, i) => picks.findIndex((p) => p.date.getTime() === pick.date.getTime()) === i,
  )
}

export function formatTime(date: Date) {
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

/** "Today 3:00 PM", "Tomorrow 9:00 AM" or "Mon, Dec 28, 9:00 AM". */
export function formatWhen(date: Date, now = new Date()) {
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOfDay(date) - startOfDay(now)) / 86_400_000)
  if (days === 0) return `Today ${formatTime(date)}`
  if (days === 1) return `Tomorrow ${formatTime(date)}`
  return date.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function describeSchedule(sendAt: Date, repeat: ScheduleRepeat, now = new Date()) {
  const when = formatWhen(sendAt, now)
  return repeat === 'none' ? when : `${when} · ${REPEAT_LABELS[repeat]}`
}

export function browserTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}
