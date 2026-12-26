/* Choisit la langue avant l'affichage : lien ?lang=, puis choix enregistré, puis langue du navigateur. */
(() => {
  const root = document.documentElement;
  const supported = (value) => (value === 'fr' || value === 'en' ? value : '');
  let saved = '';
  const asked = supported(new URLSearchParams(window.location.search).get('lang'));
  try {
    if (asked) window.localStorage.setItem('gss-lang', asked);
    saved = supported(window.localStorage.getItem('gss-lang'));
  } catch { /* Stockage bloqué : on garde la langue du navigateur. */ }
  const lang = asked || saved || ((navigator.language || 'fr').toLowerCase().startsWith('fr') ? 'fr' : 'en');
  root.lang = lang === 'en' ? 'en-CA' : 'fr-CA';
  root.classList.add('js');
  if (lang === 'en') {
    // La page reste cachée le temps de la traduire, jamais plus de 1,5 s.
    root.classList.add('is-translating');
    window.setTimeout(() => root.classList.remove('is-translating'), 1500);
  }
})();
