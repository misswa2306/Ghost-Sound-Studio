import { createCalendar, shiftMonth } from './calendar.js';
import { t } from './i18n.js';
import {
  api, confirmAction, describeSession, el, formatDate, formatPrice, goToLogin, icsUrl, sessionEnd, setNotice, statusLabels, studioNow, typeLabels
} from './ui.js';

const $ = (selector) => document.querySelector(selector);
const list = $('#booking-list');
const notice = $('#notice');
const { date: today } = studioNow();
let month = today.slice(0, 7);
let selectedDay = '';
let firstLoad = true;
let bookings = [];

// Une demande dont la date est passée ne peut plus être confirmée.
const isOver = (booking) => {
  if (booking.type !== 'studio') return false;
  const now = studioNow();
  const end = sessionEnd(booking);
  return `${end.date} ${end.time}` <= `${now.date} ${now.time}`;
};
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
    const { booking: updated } = await api(`/api/admin/bookings/${encodeURIComponent(booking.id)}/status`, { method: 'PATCH', json: { status: action.status } });
    if (await load()) {
      if (!updated?.googleFailed) setNotice(notice, 'La réservation est à jour.');
      else if (action.status === 'cancelled') setNotice(notice, 'La réservation est annulée, mais elle est encore dans Google Agenda. Supprime-la dans Google.', true);
      else setNotice(notice, 'La réservation est confirmée, mais Google Agenda ne l’a pas reçue. Regarde « Ton agenda » plus bas.', true);
    }
  } catch (error) {
    setNotice(notice, error.message, true);
    for (const button of buttons) button.disabled = false;
  }
}

function createCard(booking) {
  const isStudio = booking.type === 'studio';
  const { client } = booking;
  const actions = el('div', { className: 'actions' });
  const buttons = (transitions[booking.status] ?? []).filter(({ status }) => status !== 'confirmed' || !isOver(booking)).map((action, index) => {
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
    if (firstLoad) {
      // Le calendrier s'ouvre sur la prochaine session, même si elle est dans un autre mois.
      const next = bookings.filter((booking) => booking.date >= today && ['pending', 'confirmed'].includes(booking.status)).map(({ date }) => date).sort()[0];
      if (next) month = next.slice(0, 7);
      firstLoad = false;
    }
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

/* Agenda du studio */
const agendaNotice = $('#agenda-notice');
const googleStates = {
  connected: ['status-confirmed', t('Google Agenda est connecté'), t('Une session confirmée s’ajoute tout de suite à ton agenda, et ce que tu y bloques n’est plus réservable. Pour annuler une session, passe par cette page.')],
  off: ['', t('Google Agenda n’est pas connecté'), t('L’abonnement ci-dessus fonctionne quand même. La connexion directe permet aussi de bloquer des heures depuis Google. Les étapes sont dans le fichier README.')],
  incomplete: ['status-pending', t('Google Agenda : réglage incomplet'), t('Il manque une des trois variables GOOGLE dans Vercel.')],
  key_format: ['status-pending', t('La clé Google est mal copiée'), t('Dans Vercel, remplace GOOGLE_PRIVATE_KEY par toute la valeur de « private_key » du fichier JSON, de BEGIN PRIVATE KEY à END PRIVATE KEY, puis redéploie.')],
  key: ['status-pending', t('Google refuse la clé'), t('La clé a peut-être été supprimée, ou elle vient d’un autre compte de service. Crée une nouvelle clé JSON, remplace GOOGLE_PRIVATE_KEY dans Vercel, puis redéploie.')],
  account: ['status-pending', t('Google ne trouve pas le compte de service'), t('Dans Vercel, GOOGLE_SERVICE_ACCOUNT_EMAIL doit être l’adresse « client_email » du fichier JSON. Elle finit par gserviceaccount.com. Corrige-la, puis redéploie.')],
  api: ['status-pending', t('Google Calendar API n’est pas activée'), t('Dans Google Cloud, ouvre le projet du compte de service et active « Google Calendar API ». Attends quelques minutes, puis recharge cette page.')],
  not_found: ['status-pending', t('Agenda introuvable ou non partagé'), t('Partage l’agenda du studio avec l’adresse du compte de service. Vérifie aussi que GOOGLE_CALENDAR_ID est bien l’identifiant de cet agenda.')],
  read_only: ['status-pending', t('Il manque le droit de modification'), t('Dans les réglages de partage de l’agenda Google, donne au compte de service le droit d’apporter des modifications aux événements.')],
  error: ['status-pending', t('Google Agenda ne répond pas'), t('Recharge cette page dans quelques minutes. Si ça continue, vérifie les trois variables GOOGLE dans Vercel.')]
};
let feedUrl = '';

async function loadAgenda() {
  try {
    const { google, feedPath } = await api('/api/admin/calendar');
    const [className, title, help] = googleStates[google] ?? googleStates.error;
    feedUrl = new URL(feedPath, window.location.origin).href;
    const webcal = feedUrl.replace(/^https?:/, 'webcal:');
    $('#feed-apple').href = webcal;
    $('#feed-google').href = `https://calendar.google.com/calendar/render?${new URLSearchParams({ cid: webcal })}`;
    $('#google-status').className = `status ${className}`;
    $('#google-status').textContent = title;
    const isBroken = !['connected', 'off'].includes(google);
    $('#google-help').textContent = isBroken ? `${help} ${t('En attendant, tes clients peuvent quand même réserver.')}` : help;
    $('#google-sync').hidden = google !== 'connected';
  } catch (error) {
    setNotice(agendaNotice, error.message, true);
  }
}

$('#feed-copy').addEventListener('click', async () => {
  if (!feedUrl) return;
  try {
    await navigator.clipboard.writeText(feedUrl);
    setNotice(agendaNotice, 'Adresse copiée. Colle-la dans ton application d’agenda.');
  } catch {
    // Certains navigateurs refusent la copie : l'adresse reste visible pour la copier à la main.
    setNotice(agendaNotice, feedUrl);
  }
});
$('#google-sync').addEventListener('click', async ({ currentTarget: button }) => {
  button.disabled = true;
  try {
    const { added } = await api('/api/admin/calendar/sync', { method: 'POST', json: {} });
    setNotice(agendaNotice, added ? t('Sessions ajoutées à Google Agenda : {added}.', { added }) : t('Google Agenda est déjà à jour.'));
  } catch (error) {
    setNotice(agendaNotice, error.message, true);
  }
  button.disabled = false;
});

$('#filter-type').addEventListener('change', render);
$('#filter-status').addEventListener('change', render);
$('#clear-day').addEventListener('click', () => { selectedDay = ''; render(); });
$('#refresh').addEventListener('click', () => void load());
render();
void load();
void loadAgenda();
// L'écran reste à jour quand on revient sur l'onglet ou sur l'application.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !document.querySelector('dialog[open]')) void load();
});
