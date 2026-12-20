import { describe, expect, it } from 'vitest'
import {
  describeSchedule,
  formatWhen,
  fromLocalInputValue,
  quickPicks,
  toLocalInputValue,
} from './schedule'

describe('schedule helpers', () => {
  const now = new Date(2026, 11, 20, 22, 40) // Sun Dec 20, 10:40 PM local

  it('offers the next hour, tomorrow and Monday at 9 without duplicates', () => {
    // 11 PM is under 30 minutes away, so the first pick is midnight (tomorrow);
    // tomorrow is Monday, so Monday 9 AM appears once.
    const picks = quickPicks(now)
    expect(picks.map((p) => p.date)).toEqual([
      new Date(2026, 11, 21, 0, 0),
      new Date(2026, 11, 21, 9, 0),
    ])
    expect(picks[0].label).toMatch(/^Tomorrow /)
  })

  it('offers next Monday from mid-week', () => {
    const wednesday = new Date(2026, 11, 23, 10, 5)
    expect(quickPicks(wednesday).map((p) => p.date)).toEqual([
      new Date(2026, 11, 23, 11, 0),
      new Date(2026, 11, 24, 9, 0),
      new Date(2026, 11, 28, 9, 0),
    ])
  })

  it('round-trips the datetime-local value', () => {
    const date = new Date(2026, 0, 5, 7, 3)
    expect(toLocalInputValue(date)).toBe('2026-01-05T07:03')
    expect(fromLocalInputValue('2026-01-05T07:03')).toEqual(date)
    expect(fromLocalInputValue('')).toBeNull()
  })

  it('says today and tomorrow in words', () => {
    expect(formatWhen(new Date(2026, 11, 20, 23, 0), now)).toMatch(/^Today /)
    expect(formatWhen(new Date(2026, 11, 21, 9, 0), now)).toMatch(/^Tomorrow /)
    expect(describeSchedule(new Date(2026, 11, 21, 9, 0), 'weekdays', now)).toMatch(
      /^Tomorrow .* · Every weekday$/,
    )
  })
})
