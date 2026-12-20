import { describe, expect, it } from 'vitest'
import { formatWon, wonPerReply } from './format'

describe('formatWon', () => {
  it('shows whole won, and one decimal under ₩10', () => {
    expect(formatWon(10500)).toBe('₩10,500')
    expect(formatWon(0)).toBe('₩0')
    expect(formatWon(0.84)).toBe('₩0.8')
    expect(formatWon(-3.2)).toBe('-₩3.2')
    expect(formatWon(-1234.4)).toBe('-₩1,234')
  })
})

describe('wonPerReply', () => {
  it('prices a typical reply', () => {
    // 3,000 in × $2/M + 300 out × $10/M = $0.009
    expect(wonPerReply({ input: 2, output: 10 }, 1000)).toBeCloseTo(9)
  })
})
