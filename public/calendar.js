import { t } from './i18n.js';
import { el, formatDate, formatMonth } from './ui.js';

export function shiftMonth(month, offset) {
  const date = new Date(`${month}-01T12:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

/**
 * Calendrier d'un mois, semaine du dimanche au samedi.
 * `describeDay(date)` renvoie { disabled, className, badge, label } pour chaque jour.
 */
export function createCalendar(container, { minMonth, maxMonth, describeDay, onSelect, onMonth }) {
  const title = el('strong', { 'aria-live': 'polite' });
  const previous = el('button', { type: 'button', textContent: '‹', 'aria-label': t('Mois précédent') });
  const next = el('button', { type: 'button', textContent: '›', 'aria-label': t('Mois suivant') });
  const grid = el('div', { className: 'calendar-grid' });
  const week = el('div', { className: 'calendar-week', 'aria-hidden': 'true' }, ...['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam']
    .map((name) => el('span', { textContent: t(name) })));
  container.classList.add('calendar');
  container.replaceChildren(el('div', { className: 'calendar-head' }, previous, title, next), week, grid);

  previous.addEventListener('click', () => onMonth(-1));
  next.addEventListener('click', () => onMonth(1));

  return {
    setLoading(loading) {
      container.classList.toggle('is-loading', loading);
      container.setAttribute('aria-busy', String(loading));
    },
    render({ month, today, selected }) {
      title.textContent = formatMonth(month);
      previous.disabled = Boolean(minMonth && month <= minMonth);
      next.disabled = Boolean(maxMonth && month >= maxMonth);
      const [year, monthNumber] = month.split('-').map(Number);
      const count = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
      const offset = new Date(`${month}-01T12:00:00.000Z`).getUTCDay();
      const hadFocus = grid.contains(document.activeElement);
      grid.replaceChildren(...Array.from({ length: count }, (_, index) => {
        const date = `${month}-${String(index + 1).padStart(2, '0')}`;
        const { disabled = false, className = '', badge = '', label = '' } = describeDay(date);
        const day = el('button', {
          type: 'button',
          className: `calendar-day ${className}${date === today ? ' is-today' : ''}`,
          disabled,
          'aria-pressed': String(date === selected),
          'aria-label': `${formatDate(date)}${label ? `, ${label}` : ''}`
        }, String(index + 1), badge ? el('small', { textContent: badge }) : null);
        if (index === 0) day.style.gridColumnStart = String(offset + 1);
        day.addEventListener('click', () => onSelect(date));
        return day;
      }));
      if (hadFocus) grid.querySelector('[aria-pressed="true"]')?.focus();
    }
  };
}
