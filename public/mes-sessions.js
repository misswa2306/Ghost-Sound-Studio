import { t } from './i18n.js';
import {
  api, confirmAction, describeSession, el, formatDate, formatPrice, goToLogin, googleCalendarUrl, icsUrl,
  sessionEnd, setNotice, statusLabels, studioNow, typeLabels
} from './ui.js';

const upcomingList = document.querySelector('#upcoming-list');
const pastList = document.querySelector('#past-list');
const pageMessage = document.querySelector('#page-message');
const cancelHelp = document.querySelector('#cancel-help');
let bookings = [];

function isUpcoming(booking) {
  if (!['pending', 'confirmed'].includes(booking.status)) return false;
  if (booking.type !== 'studio') return true;
  const now = studioNow();
  const end = sessionEnd(booking);
  return `${end.date} ${end.time}` > `${now.date} ${now.time}`;
}

function createCard(booking, upcoming) {
  const isStudio = booking.type === 'studio';
  const actions = el('div', { className: 'actions' });
  if (upcoming && isStudio) {
    actions.append(
      el('a', { className: 'link', href: googleCalendarUrl(booking), target: '_blank', rel: 'noopener noreferrer', textContent: t('Ajouter à Google Agenda') }),
      el('a', { className: 'link', href: icsUrl(booking), textContent: t('Autre agenda (.ics)') })
    );
  }
  if (upcoming && !isStudio) {
    actions.append(el('a', { className: 'link', href: 'https://www.instagram.com/mixedbyvoid/', target: '_blank', rel: 'noopener noreferrer', textContent: t('Écrire à Void pour envoyer tes pistes') }));
  }
  if (upcoming && booking.status === 'pending') {
    const cancel = el('button', { type: 'button', className: 'btn btn-danger btn-small', textContent: t('Annuler la demande') });
    cancel.addEventListener('click', () => void cancelBooking(booking, cancel));
    actions.append(cancel);
  }
  return el('article', { className: 'booking' },
    el('div', {},
      el('h3', { textContent: isStudio ? formatDate(booking.date, true) : typeLabels.remote_mix }),
      el('p', { textContent: isStudio ? `${typeLabels.studio} · ${describeSession(booking)}` : t('Paiement par virement Interac') }),
      el('p', { textContent: t('Total : {price}', { price: formatPrice(booking.totalPrice) }) }),
      booking.notes ? el('p', { textContent: t('Notes : {notes}', { notes: booking.notes }) }) : null),
    el('span', { className: `status status-${booking.status}`, textContent: statusLabels[booking.status] ?? booking.status }),
    actions.childElementCount ? actions : null);
}

function render() {
  const sortKey = (booking) => `${booking.date ?? '9999-12-31'} ${booking.startTime ?? ''}`;
  const upcoming = bookings.filter(isUpcoming).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const past = bookings.filter((booking) => !isUpcoming(booking));
  const fill = (list, items, isUpcomingList, emptyText) => list.replaceChildren(...(items.length
    ? items.map((booking) => createCard(booking, isUpcomingList))
    : [el('p', { className: 'empty', textContent: emptyText })]));
  fill(upcomingList, upcoming, true, t('Aucune session prévue pour le moment.'));
  fill(pastList, past, false, t('Tes sessions passées et tes demandes annulées apparaîtront ici.'));
  cancelHelp.hidden = !upcoming.some((booking) => booking.status === 'confirmed');
}

async function cancelBooking(booking, button) {
  const accepted = await confirmAction({
    title: t('Annuler la demande'),
    message: t('L’heure redeviendra libre pour les autres. Tu pourras faire une nouvelle demande.'),
    confirmLabel: t('Annuler la demande'),
    danger: true
  });
  if (!accepted) return;
  button.disabled = true;
  try {
    const result = await api(`/api/bookings/${encodeURIComponent(booking.id)}/cancel`, { method: 'POST' });
    booking.status = result.booking.status;
    render();
    setNotice(pageMessage, 'Ta demande est annulée.');
  } catch (error) {
    if (error.status === 401) {
      goToLogin('/mes-sessions');
      return;
    }
    setNotice(pageMessage, error.message, true);
    button.disabled = false;
  }
}

try {
  bookings = (await api('/api/bookings/me')).bookings;
  setNotice(pageMessage);
  render();
} catch (error) {
  if (error.status === 401) goToLogin('/mes-sessions');
  else setNotice(pageMessage, error.message, true);
}
