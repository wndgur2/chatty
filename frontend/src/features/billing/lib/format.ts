/** "₩10,500"; amounts under ₩10 keep one decimal so small charges show. */
export function formatWon(won: number): string {
  const abs = Math.abs(won)
  const digits = abs > 0 && abs < 10 ? 1 : 0
  const text = abs.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
  return `${won < 0 ? '-' : ''}₩${text}`
}

/** Tokens a typical buddy reply sends and receives, for the price shown. */
export const TYPICAL_REPLY_TOKENS = { input: 3000, output: 300 }

/** Approximate won for one typical reply with this model. */
export function wonPerReply(
  pricePerMillion: { input: number; output: number },
  wonPerUsd: number,
): number {
  const usd =
    (TYPICAL_REPLY_TOKENS.input * pricePerMillion.input +
      TYPICAL_REPLY_TOKENS.output * pricePerMillion.output) /
    1e6
  return usd * wonPerUsd
}
