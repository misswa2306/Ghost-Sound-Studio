/* Effets de l'accueil : la photo du haut suit le défilement et les sections apparaissent. */
const clamp = (value) => Math.min(1, Math.max(0, value));
const ease = (progress, start, end) => {
  const value = clamp((progress - start) / (end - start));
  return value * value * (3 - 2 * value);
};

if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const hero = document.querySelector('.hero');
  let frame = 0;
  const updateHero = () => {
    frame = 0;
    const progress = clamp(window.scrollY / hero.offsetHeight);
    hero.style.setProperty('--hero-light', 0.68 + 0.52 * ease(progress, 0, 0.25));
    hero.style.setProperty('--hero-shift', `${75 - 60 * ease(progress, 0.15, 0.85)}%`);
    hero.style.setProperty('--hero-zoom', 1.12 - 0.12 * ease(progress, 0, 0.4) + 0.06 * ease(progress, 0.8, 1));
  };
  const schedule = () => { if (!frame) frame = window.requestAnimationFrame(updateHero); };
  updateHero();
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        target.classList.remove('is-waiting');
        observer.unobserve(target);
      }
    }, { threshold: 0.08, rootMargin: '0px 0px -6% 0px' });
    for (const target of document.querySelectorAll('.reveal')) {
      target.classList.add('is-waiting');
      observer.observe(target);
    }
  }
}
