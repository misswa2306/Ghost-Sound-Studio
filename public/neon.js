/* Effets néon de l'accueil : égaliseur et titres qui s'allument à l'écran. */
const equalizer = document.querySelector('[data-equalizer]');
const colours = ['#9a5cff', '#c94dff', '#ff3fb4', '#ff6ac6', '#8be02a'];
const barCount = 60;
equalizer.append(...Array.from({ length: barCount }, (_, index) => {
  const bar = document.createElement('span');
  const wave = Math.abs(Math.sin(index * 0.55) * Math.cos(index * 0.21));
  bar.style.setProperty('--bar', colours[Math.floor((index / barCount) * colours.length)]);
  bar.style.setProperty('--rest', (0.14 + wave * 0.7).toFixed(2));
  bar.style.setProperty('--speed', `${(1.3 + ((index * 7) % 11) / 8).toFixed(2)}s`);
  bar.style.setProperty('--delay', `${(-((index * 13) % 17) / 7).toFixed(2)}s`);
  return bar;
}));

if ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
  // L'animation s'arrête dès que l'égaliseur sort de l'écran.
  new IntersectionObserver(([entry]) => equalizer.classList.toggle('is-playing', entry.isIntersecting)).observe(equalizer);

  const signs = document.querySelectorAll('.wordmark, main h2, .site-footer h2, .neon-frame');
  const light = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      light.unobserve(target);
      target.classList.remove('neon-wait');
      target.classList.add('neon-lit');
    }
  }, { threshold: 0.25 });
  for (const sign of signs) {
    if (!sign.matches('.neon-frame')) sign.classList.add('neon-wait');
    light.observe(sign);
  }
}
