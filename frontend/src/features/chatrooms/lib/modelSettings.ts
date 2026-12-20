import type { BuddyModelSettings, ReplyLength } from '../../../types/api'

export type CreativityLevel = 'precise' | 'balanced' | 'creative'

export const CREATIVITY: Record<CreativityLevel, number | null> = {
  precise: 0.2,
  balanced: null,
  creative: 1.2,
}

export function creativityLevel(value: number | null | undefined): CreativityLevel {
  if (value === null || value === undefined) return 'balanced'
  if (value < 0.5) return 'precise'
  if (value > 1) return 'creative'
  return 'balanced'
}

export const DEFAULT_MODEL_SETTINGS: BuddyModelSettings = {
  chatModel: null,
  creativity: null,
  replyLength: null,
}

export function modelSettingsOf(
  chatroom: {
    chatModel?: string | null
    creativity?: number | null
    replyLength?: ReplyLength | null
  } | null,
): BuddyModelSettings {
  return {
    chatModel: chatroom?.chatModel ?? null,
    creativity: chatroom?.creativity ?? null,
    replyLength: chatroom?.replyLength ?? null,
  }
}

export function sameModelSettings(a: BuddyModelSettings, b: BuddyModelSettings) {
  return (
    a.chatModel === b.chatModel &&
    a.creativity === b.creativity &&
    (a.replyLength ?? 'normal') === (b.replyLength ?? 'normal')
  )
}
