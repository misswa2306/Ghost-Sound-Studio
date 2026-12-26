import { english, englishPatterns } from './translations.js';

export const lang = document.documentElement.lang.startsWith('en') ? 'en' : 'fr';
export const locale = lang === 'en' ? 'en-CA' : 'fr-CA';

const normalize = (text) => text.replace(/\s+/g, ' ').trim();

/** Traduit un texte français. `values` remplace les {noms} dans la phrase. */
export function t(text = '', values = {}) {
  let result = text;
  if (lang === 'en') {
    const key = normalize(text);
    result = english[key];
    if (result === undefined) {
      const pattern = englishPatterns.find(([expression]) => expression.test(key));
      result = pattern ? key.replace(pattern[0], pattern[1]) : text;
    }
  }
  return result.replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match);
}

/** Remplit les phrases qui contiennent un tarif ou une durée. */
export function fillTemplates(values) {
  for (const element of document.querySelectorAll('[data-template]')) {
    element.textContent = t(element.dataset.template, values);
  }
}

function translatePage() {
  document.title = t(document.title);
  for (const meta of document.querySelectorAll('meta[name="description"], meta[property="og:title"], meta[property="og:description"]')) {
    meta.content = t(meta.content);
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.data.trim() || node.parentElement.closest('script, style, [data-template], [data-lang-switch]')) continue;
    const [, before, after] = /^(\s*)[\s\S]*?(\s*)$/.exec(node.data);
    node.data = before + t(node.data) + after;
  }
  for (const name of ['aria-label', 'alt', 'placeholder', 'title']) {
    for (const element of document.querySelectorAll(`[${name}]`)) element.setAttribute(name, t(element.getAttribute(name)));
  }
}

if (lang === 'en') translatePage();
document.documentElement.classList.remove('is-translating');

for (const button of document.querySelectorAll('[data-lang-switch]')) {
  const next = lang === 'en' ? 'fr' : 'en';
  button.textContent = next.toUpperCase();
  button.lang = next;
  button.setAttribute('aria-label', next === 'en' ? 'View this site in English' : 'Voir ce site en français');
  button.addEventListener('click', () => {
    const url = new URL(window.location.href);
    url.searchParams.set('lang', next);
    window.location.replace(url);
  });
}
// Le choix est enregistré : l'adresse redevient courte.
const address = new URL(window.location.href);
if (address.searchParams.has('lang')) {
  address.searchParams.delete('lang');
  window.history.replaceState(null, '', address);
}
