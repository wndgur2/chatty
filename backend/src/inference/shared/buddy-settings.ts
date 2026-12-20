import type { DecodingOptions } from '../ports/chat-completion.port';

export const REPLY_LENGTHS = ['short', 'normal', 'long'] as const;
export type ReplyLength = (typeof REPLY_LENGTHS)[number];

export const MIN_CREATIVITY = 0;
export const MAX_CREATIVITY = 1.5;

/** Prompt line for a reply length; normal adds nothing. */
export function replyLengthInstruction(
  length: string | null | undefined,
): string {
  if (length === 'short')
    return 'Keep replies short: one to three sentences unless the user asks for more.';
  if (length === 'long')
    return 'Give thorough, detailed replies with examples when they help.';
  return '';
}

/** Buddy creativity overrides the default temperature. */
export function applyCreativity(
  decoding: DecodingOptions,
  creativity: number | null | undefined,
): DecodingOptions {
  if (creativity === null || creativity === undefined) return decoding;
  const temperature = Math.min(
    MAX_CREATIVITY,
    Math.max(MIN_CREATIVITY, creativity),
  );
  return { ...decoding, temperature };
}
