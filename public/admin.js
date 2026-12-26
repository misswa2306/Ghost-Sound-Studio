import { createCalendar, shiftMonth } from './calendar.js';
import { t } from './i18n.js';
import {
  api, confirmAction, describeSession, el, formatDate, formatPrice, goToLogin, icsUrl, setNotice, statusLabels, studioNow, typeLabels
} from './ui.js';

const $ = (selector) => document.querySelector(selector);
const list = $('#booking-list');
const notice = $('#notice');
const { date: today } = studioNow();
let month = today.slice(0, 7);
let selectedDay = '';
let bookings = [];

const activeOn = (date) => bookings.filter((booking) => booking.date === date && ['pending', 'confirmed', 'completed'].includes(booking.status));

const calendar = createCalendar($('#admin-calendar'), {
  describeDay(date) {
    const count = activeOn(date).length;
    const pending = activeOn(date).some((booking) => booking.status === 'pending');
    return {
      disabled: !count,
      className: pending ? 'has-pending' : '',
      badge: count ? String(count) : '',
      label: count > 1 ? t('{count} sessions', { count }) : t(count ? '1 session' : 'aucune session')
    };
  },
  onSelect(date) {
    selectedDay = date === selectedDay ? '' : date;
    render();
  },
  onMonth(offset) {
    month = shiftMonth(month, offset);
    render();
  }
});

const transitions = {
  pending: [
    { status: 'confirmed', label: t('Confirmer'), message: t('Le client verra que sa demande est confirmée.') },
    { status: 'rejected', label: t('Refuser'), message: t('Le client verra ta réponse dans Mes sessions.'), danger: true }
  ],
  confirmed: [
    { status: 'completed', label: t('Marquer terminée'), message: t('Elle passera dans l’historique du client.') },
    { status: 'cancelled', label: t('Annuler la réservation'), message: t('Le client verra ta réponse dans Mes sessions.'), danger: true }
  ]
};

async function changeStatus(booking, action, buttons) {
  const client = booking.client.artistName || booking.client.displayName || booking.client.email;
  const accepted = await confirmAction({
    title: action.label,
    message: t('{service} de {client}. {message}', { service: typeLabels[booking.type], client, message: action.message }),
    confirmLabel: action.label,
    danger: action.danger
  });
  if (!accepted) return;
  for (const button of buttons) button.disabled = true;
  try {
    await api(`/api/admin/bookings/${encodeURIComponent(booking.id)}/status`, { method: 'PATCH', json: { status: action.status } });
    if (await load()) setNotice(notice, 'La réservation est à jour.');
  } catch (error) {
    setNotice(notice, error.message, true);
    for (const button of buttons) button.disabled = false;
  }
}

function createCard(booking) {
  const isStudio = booking.type === 'studio';
  const { client } = booking;
  const actions = el('div', { className: 'actions' });
  const buttons = (transitions[booking.status] ?? []).map((action, index) => {
    const style = action.danger ? 'btn-danger' : index === 0 ? 'btn-primary' : '';
    const button = el('button', { type: 'button', className: `btn btn-small ${style}`, textContent: action.label });
    button.addEventListener('click', () => void changeStatus(booking, action, buttons));
    return button;
  });
  actions.append(...buttons);
  if (isStudio && transitions[booking.status]) {
    actions.append(el('a', { className: 'link', href: icsUrl(booking), textContent: t('Fichier d’agenda (.ics)') }));
  }
  const contact = el('p', {}, el('a', { href: `mailto:${client.email}`, textContent: client.email }));
  if (client.phone) contact.append(' · ', el('a', { href: `tel:${client.phone.replace(/[^\d+]/g, '')}`, textContent: client.phone }));
  return el('article', { className: 'booking' },
    el('div', {},
      el('h3', { textContent: isStudio ? formatDate(booking.date, true) : typeLabels.remote_mix }),
      el('p', { textContent: isStudio ? `${describeSession(booking)} · ${formatPrice(booking.totalPrice)}` : t('Virement Interac · {price}', { price: formatPrice(booking.totalPrice) }) }),
      el('p', { textContent: client.artistName || client.displayName || t('Client sans nom') }),
      contact,
      booking.notes ? el('p', { textContent: t('Notes : {notes}', { notes: booking.notes }) }) : null),
    el('span', { className: `status status-${booking.status}`, textContent: statusLabels[booking.status] }),
    actions.childElementCount ? actions : null);
}

function render() {
  const type = $('#filter-type').value;
  const status = $('#filter-status').value;
  const shown = bookings.filter((booking) => (!type || booking.type === type)
    && (!status || booking.status === status)
    && (!selectedDay || booking.date === selectedDay));
  // Les demandes à traiter passent en premier, le reste garde l'ordre du serveur (plus récentes d'abord).
  shown.sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending'));
  $('#list-title').textContent = selectedDay ? t('Le {date}', { date: formatDate(selectedDay) }) : t('Toutes les réservations');
  $('#clear-day').hidden = !selectedDay;
  list.replaceChildren(...(shown.length
    ? shown.map(createCard)
    : [el('p', { className: 'empty', textContent: bookings.length ? t('Aucune réservation ne correspond à ces choix.') : t('Aucune réservation pour le moment.') })]));
  calendar.render({ month, today, selected: selectedDay });
}

async function load() {
  calendar.setLoading(true);
  try {
    const [bookingResult, { stats }] = await Promise.all([api('/api/admin/bookings'), api('/api/admin/stats')]);
    bookings = bookingResult.bookings;
    $('#stat-pending').textContent = stats.pending;
    $('#stat-confirmed').textContent = stats.confirmed;
    $('#stat-revenue').textContent = formatPrice(stats.confirmedRevenue);
    setNotice(notice);
    render();
    return true;
  } catch (error) {
    if (error.status === 401) goToLogin('/admin');
    setNotice(notice, error.message, true);
    return false;
  } finally {
    calendar.setLoading(false);
  }
}

$('#filter-type').addEventListener('change', render);
$('#filter-status').addEventListener('change', render);
$('#clear-day').addEventListener('click', () => { selectedDay = ''; render(); });
$('#refresh').addEventListener('click', () => void load());
render();
void load();
