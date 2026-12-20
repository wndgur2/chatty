/** Guesses a language code from the writing system of the text (en if Latin or unknown). */
export function scriptLanguage(text: string): string {
  if (/[\uac00-\ud7a3\u3131-\u318e]/.test(text)) return 'ko';
  if (/[\u3040-\u30ff]/.test(text)) return 'ja';
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh';
  if (/[\u0400-\u04ff]/.test(text)) return 'ru';
  if (/[\u0600-\u06ff]/.test(text)) return 'ar';
  if (/[\u0e00-\u0e7f]/.test(text)) return 'th';
  if (/[\u0590-\u05ff]/.test(text)) return 'he';
  if (/[\u0370-\u03ff]/.test(text)) return 'el';
  return 'en';
}

const LANGUAGE_NAMES: Record<string, string> = {
  ko: 'Korean (한국어)',
  ja: 'Japanese (日本語)',
  zh: 'Chinese (中文)',
  ru: 'Russian',
  ar: 'Arabic',
  th: 'Thai',
  he: 'Hebrew',
  el: 'Greek',
};

/** Name of a non-Latin language the text is written in, if any. */
export function scriptLanguageName(text: string): string | undefined {
  return LANGUAGE_NAMES[scriptLanguage(text)];
}
