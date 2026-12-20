import { scriptLanguage, scriptLanguageName } from '../script-language';

describe('scriptLanguage', () => {
  it.each([
    ['위키에서 코모도 왕 도마뱀 찾아줘', 'ko'],
    ['東京タワーについて', 'ja'],
    ['北京', 'zh'],
    ['Москва', 'ru'],
    ['look up the Komodo dragon', 'en'],
    ['', 'en'],
  ])('%s → %s', (text, lang) => {
    expect(scriptLanguage(text)).toBe(lang);
  });

  it('names non-Latin languages only', () => {
    expect(scriptLanguageName('한글로 답해')).toBe('Korean (한국어)');
    expect(scriptLanguageName('hello')).toBeUndefined();
  });
});
