export type Language = 'uk' | 'en';
export const languageEvent = 'pymaster:language';

const key = 'pymaster.language.v1';
function chooseLanguage(): Language {
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'uk' || saved === 'en') return saved;
    if (localStorage.getItem('pymaster.progress.v1') !== null || localStorage.getItem('pymaster.workspace.v1') !== null) return 'uk';
  } catch {
    // Browser locale remains available when storage is restricted.
  }
  if (typeof navigator === 'undefined') return 'uk';
  return /^uk(?:-|$)/i.test(navigator.language) ? 'uk' : 'en';
}

let current = chooseLanguage();
export const language = () => current;
export const t = (uk: string, en: string): string => current === 'uk' ? uk : en;

export function setLanguage(next: Language) {
  if (next === current) return;
  current = next;
  document.documentElement.lang = next;
  try { localStorage.setItem(key, next); } catch { /* Keep the current tab usable. */ }
  window.dispatchEvent(new Event(languageEvent));
}

if (typeof document !== 'undefined') document.documentElement.lang = current;
