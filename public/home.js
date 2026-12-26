import { createCalendar, shiftMonth } from './calendar.js';
import {
  api, authenticatedUser, avatarSource, el, formatDate, formatPrice, formatTime, googleCalendarUrl,
  sessionEnd, setNotice, studioNow
} from './ui.js';

const $ = (selector) => document.querySelector(selector);
const all = (selector) => [...document.querySelectorAll(selector)];

/* Tarifs et horaire : le serveur fournit les valeurs de src/studio-settings.mjs. */
let studio = { minimumHours: 2, maximumHours: 10, hourlyRate: 60, remoteMixPrice: 80 };

function describeHours(openingHours) {
  const open = openingHours.filter(Boolean);
  const same = open.every((day) => day.open === open[0].open && day.close === open[0].close);
  if (!open.length || !same) return 'Voir le calendrier';
  if (open[0].open === '00:00' && open[0].close === '24:00') return open.length === 7 ? '24 h sur 24' : 'Voir le calendrier';
  const close = open[0].close === '24:00' ? 'minuit' : formatTime(open[0].close);
  return `De ${formatTime(open[0].open)} à ${close}`;
}

async function loadStudio() {
  try {
    studio = (await api('/api/studio')).studio;
  } catch {
    return; // La page contient déjà des valeurs de départ.
  }
  const values = {
    ...studio,
    minimumPrice: studio.minimumHours * studio.hourlyRate,
    hours: describeHours(studio.openingHours)
  };
  for (const element of all('[data-setting]')) element.textContent = values[element.dataset.setting];
  hours = Math.min(studio.maximumHours, Math.max(studio.minimumHours, hours));
  updateEstimate();
}

/* En-tête et menu du compte */
const header = $('[data-header]');
const updateHeader = () => header.classList.toggle('is-scrolled', window.scrollY > 40);
window.addEventListener('scroll', updateHeader, { passive: true });
updateHeader();

const accountMenu = $('[data-account-menu]');

function showUser(user) {
  for (const link of all('[data-admin-link]')) link.hidden = user?.role !== 'admin';
  for (const link of all('[data-login-link], [data-guest]')) link.hidden = Boolean(user);
  for (const link of all('[data-member]')) link.hidden = !user;
  accountMenu.hidden = !user;
  if (!user) return;
  $('[data-reserve-text]').textContent = 'Ton compte est connecté. Choisis une date et envoie ta demande.';
  const avatar = $('[data-user-avatar]');
  avatar.src = avatarSource(user.avatarUrl);
  avatar.alt = `Avatar de ${user.artistName || user.displayName || user.email}`;
}

$('[data-account-logout]').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const message = $('[data-account-menu-message]');
  button.disabled = true;
  message.hidden = true;
  try {
    await api('/api/auth/logout', { method: 'POST', json: {} });
    window.location.assign('/');
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
    button.disabled = false;
  }
});
document.addEventListener('click', (event) => {
  if (!accountMenu.contains(event.target)) accountMenu.open = false;
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') accountMenu.open = false;
});

/* Réservation */
const dialog = $('#booking-dialog');
const errorMessage = $('#booking-error');
const serviceStep = $('#booking-service-step');
const dateStep = $('#booking-date-step');
const doneStep = $('#booking-done-step');
const submitButton = $('#booking-submit');
const continueButton = $('#booking-continue');
const calendarNote = $('#booking-calendar-note');
const defaultCalendarNote = calendarNote.textContent;
const thisMonth = studioNow().date.slice(0, 7);
const periods = [
  { name: 'Nuit', from: '00:00', to: '06:00' },
  { name: 'Matin', from: '06:00', to: '12:00' },
  { name: 'Après-midi', from: '12:00', to: '18:00' },
  { name: 'Soir', from: '18:00', to: '24:00' }
];
let hours = 2;
let month = thisMonth;
let days = new Map();
let today = studioNow().date;
let selectedDate = '';
let selectedTime = '';
let selectedPeriod = '';
let calendarRequest = 0;

const selectedService = () => serviceStep.elements.service.value;
const showError = (message = '') => {
  setNotice(errorMessage, message, true);
  if (message) errorMessage.scrollIntoView({ block: 'nearest' });
};

const dayLabels = { past: 'passé', closed: 'fermé', full: 'complet' };
const calendar = createCalendar($('#booking-calendar'), {
  minMonth: thisMonth,
  maxMonth: shiftMonth(thisMonth, 12),
  describeDay(date) {
    const status = days.get(date)?.status ?? 'closed';
    return { disabled: status !== 'open', className: `is-${status}`, label: dayLabels[status] ?? 'heures libres' };
  },
  onSelect(date) {
    selectedDate = date;
    selectedTime = '';
    selectedPeriod = '';
    renderPlanner();
  },
  onMonth(offset) {
    month = shiftMonth(month, offset);
    selectedDate = '';
    selectedTime = '';
    void loadMonth();
  }
});

function updateEstimate() {
  const isStudio = selectedService() === 'studio';
  $('#booking-duration').hidden = !isStudio;
  $('#booking-remote-notes-field').hidden = isStudio;
  $('#booking-hours').textContent = `${hours} h`;
  $('[data-step="-1"]').disabled = hours <= studio.minimumHours;
  $('[data-step="1"]').disabled = hours >= studio.maximumHours;
  continueButton.textContent = isStudio ? 'Choisir la date' : 'Envoyer la demande';
  for (const total of all('[data-total]')) {
    total.textContent = formatPrice(isStudio ? hours * studio.hourlyRate : studio.remoteMixPrice);
  }
}

function renderPlanner() {
  calendar.render({ month, today, selected: selectedDate });
  const slots = days.get(selectedDate)?.slots ?? [];
  $('#booking-day-title').textContent = selectedDate ? formatDate(selectedDate) : 'Choisis un jour';
  $('#booking-slots-content').hidden = !slots.length;

  const inPeriod = (period) => slots.filter((slot) => slot >= period.from && slot < period.to);
  if (!inPeriod(periods.find(({ name }) => name === selectedPeriod) ?? { from: '', to: '' }).length) {
    selectedPeriod = [periods[2], periods[3], periods[1], periods[0]].find((period) => inPeriod(period).length)?.name ?? '';
  }
  $('#booking-periods').replaceChildren(...periods.map((period) => {
    const button = el('button', {
      type: 'button', textContent: period.name, disabled: !inPeriod(period).length, 'aria-pressed': String(period.name === selectedPeriod)
    });
    button.addEventListener('click', () => {
      selectedPeriod = period.name;
      renderPlanner();
      $('#booking-periods [aria-pressed="true"]').focus();
    });
    return button;
  }));
  const period = periods.find(({ name }) => name === selectedPeriod);
  $('#booking-slots').replaceChildren(...(period ? inPeriod(period) : []).map((slot) => {
    const button = el('button', { type: 'button', textContent: formatTime(slot), 'aria-pressed': String(slot === selectedTime) });
    button.addEventListener('click', () => {
      selectedTime = slot;
      renderPlanner();
      $('#booking-slots [aria-pressed="true"]').focus();
    });
    return button;
  }));

  submitButton.disabled = !selectedTime;
  $('#booking-summary').textContent = selectedTime ? describeSelection() : 'Choisis une date et une heure.';
}

function describeSelection() {
  const end = sessionEnd({ date: selectedDate, startTime: selectedTime, durationHours: hours });
  return `${formatDate(selectedDate)}, de ${formatTime(selectedTime)} à ${formatTime(end.time)}${end.date === selectedDate ? '' : ' le lendemain'}`;
}

async function loadMonth() {
  const request = ++calendarRequest;
  calendar.setLoading(true);
  days = new Map();
  renderPlanner();
  calendarNote.textContent = 'Recherche des heures libres…';
  try {
    const result = await api(`/api/bookings/calendar?month=${month}&durationHours=${hours}`);
    if (request !== calendarRequest) return;
    days = new Map(result.days.map((day) => [day.date, day]));
    today = result.today;
    if (!days.get(selectedDate)?.slots.includes(selectedTime)) selectedTime = '';
    if (days.get(selectedDate)?.status !== 'open') selectedDate = '';
    const hasOpening = result.days.some((day) => day.status === 'open');
    calendarNote.textContent = hasOpening ? defaultCalendarNote : 'Aucune heure libre ce mois-ci. Regarde le mois suivant.';
  } catch (error) {
    if (request !== calendarRequest) return;
    if (error.status === 401) {
      window.location.assign('/auth?mode=login&next=booking');
      return;
    }
    calendarNote.textContent = '';
    showError(error.message);
  }
  calendar.setLoading(false);
  renderPlanner();
}

function showStep(step) {
  for (const element of [serviceStep, dateStep, doneStep]) element.hidden = element !== step;
  showError();
  dialog.scrollTop = 0;
}

function showDone(booking) {
  const isStudio = booking.type === 'studio';
  $('#booking-done-text').textContent = isStudio
    ? `${describeSelection()}. Total : ${formatPrice(booking.totalPrice)}.`
    : `Mix à distance. Total : ${formatPrice(booking.totalPrice)}, par virement Interac.`;
  $('#booking-done-next').textContent = isStudio
    ? 'Void doit encore la confirmer. Tu peux suivre sa réponse dans Mes sessions.'
    : 'Écris maintenant à Void sur Instagram pour savoir où envoyer tes pistes.';
  $('#booking-instagram').hidden = isStudio;
  $('#booking-google').hidden = !isStudio;
  if (isStudio) $('#booking-google').href = googleCalendarUrl(booking);
  showStep(doneStep);
  doneStep.focus();
}

async function submitBooking(url, json, button) {
  showError();
  button.disabled = true;
  try {
    showDone((await api(url, { method: 'POST', json })).booking);
  } catch (error) {
    if (error.status === 401) {
      window.location.assign('/auth?mode=login&next=booking');
      return;
    }
    if (error.code === 'booking_slot_taken') {
      await loadMonth();
      showError('Cette heure vient d’être prise. Choisis-en une autre.');
      return;
    }
    showError(error.message);
  } finally {
    button.disabled = button === submitButton && !selectedTime;
  }
}

async function openBooking(service = 'studio') {
  let user;
  try {
    user = authenticatedUser(await api('/api/auth/me'));
  } catch (error) {
    showStep(serviceStep);
    showError(error.message);
    dialog.showModal();
    return;
  }
  const next = `next=booking&service=${service}`;
  if (!user) {
    window.location.assign(`/auth?mode=login&${next}`);
    return;
  }
  if (!user.profileSetupCompleted) {
    window.location.assign(`/auth?mode=profile&${next}`);
    return;
  }
  serviceStep.reset();
  dateStep.reset();
  serviceStep.elements.service.value = service;
  hours = studio.minimumHours;
  month = thisMonth;
  selectedDate = '';
  selectedTime = '';
  updateEstimate();
  showStep(serviceStep);
  dialog.showModal();
}

serviceStep.addEventListener('change', updateEstimate);
for (const button of all('[data-step]')) {
  button.addEventListener('click', () => {
    hours = Math.min(studio.maximumHours, Math.max(studio.minimumHours, hours + Number(button.dataset.step)));
    updateEstimate();
  });
}
serviceStep.addEventListener('submit', (event) => {
  event.preventDefault();
  if (selectedService() === 'studio') {
    showStep(dateStep);
    void loadMonth();
    return;
  }
  void submitBooking('/api/bookings/remote-mix', { notes: $('#booking-remote-notes').value }, continueButton);
});
dateStep.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!selectedTime) return;
  void submitBooking('/api/bookings/studio', {
    date: selectedDate, startTime: selectedTime, durationHours: hours, notes: $('#booking-notes').value
  }, submitButton);
});
$('#booking-back').addEventListener('click', () => showStep(serviceStep));
$('#booking-close').addEventListener('click', () => dialog.close());

for (const trigger of all('[data-booking]')) {
  trigger.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void openBooking(trigger.dataset.booking || 'studio');
  });
}

updateEstimate();
await loadStudio();
const query = new URLSearchParams(window.location.search);
if (query.get('openBooking') === '1') {
  window.history.replaceState(null, '', window.location.pathname);
  void openBooking(query.get('service') === 'remote' ? 'remote' : 'studio');
}
try {
  showUser(authenticatedUser(await api('/api/auth/me')));
} catch {
  showUser(null);
}
