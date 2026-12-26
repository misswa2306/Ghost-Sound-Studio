/* Fonctions communes aux pages du site. */
import { lang, locale, t } from './i18n.js';

export const INSTAGRAM_URL = 'https://www.instagram.com/mixedbyvoid/';
export const STUDIO_ADDRESS = '243, boulevard des Laurentides, Laval (Québec) H7G 2T7';

export const statusLabels = {
  pending: t('En attente'),
  confirmed: t('Confirmée'),
  rejected: t('Refusée'),
  cancelled: t('Annulée'),
  completed: t('Terminée')
};
export const typeLabels = { studio: t('Session studio'), remote_mix: t('Mix à distance') };

export function el(tag, properties = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(properties)) {
    if (name.startsWith('aria-')) element.setAttribute(name, value);
    else element[name] = value;
  }
  element.append(...children.filter((child) => child !== null && child !== undefined));
  return element;
}

export async function api(url, { json, ...options } = {}) {
  let response;
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      headers: { Accept: 'application/json', ...(json ? { 'Content-Type': 'application/json' } : {}) },
      ...(json ? { body: JSON.stringify(json) } : {})
    });
  } catch {
    throw new Error(t('Connexion impossible. Vérifie ton accès à Internet et réessaie.'));
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result?.error?.message ? t(result.error.message) : t('Une erreur est survenue. Réessaie dans un instant.'));
    error.status = response.status;
    error.code = result?.error?.code;
    throw error;
  }
  return result;
}

export function authenticatedUser(result) {
  return result?.authenticated === true && result.user?.id && result.user.email ? result.user : null;
}

export function goToLogin(next) {
  window.location.replace(`/auth?mode=login${next ? `&next=${encodeURIComponent(next)}` : ''}`);
}

export function avatarSource(url) {
  const allowed = ['/avatars/', '/uploads/avatars/', 'data:image/webp;base64,'];
  return typeof url === 'string' && allowed.some((prefix) => url.startsWith(prefix)) ? url : '/avatars/orbit.svg';
}

export function setNotice(element, message = '', isError = false) {
  element.textContent = t(message);
  element.classList.toggle('is-error', isError);
  element.hidden = !message;
}

// Les dates du site sont des dates de Laval (AAAA-MM-JJ) : midi UTC évite tout décalage de jour.
const atNoon = (date) => new Date(`${date}T12:00:00.000Z`);
const longDate = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const longDateYear = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthName = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });

export const formatDate = (date, withYear = false) => (withYear ? longDateYear : longDate).format(atNoon(date));
export const formatMonth = (month) => monthName.format(atNoon(`${month}-01`));
export const formatTime = (time) => {
  const [hours, minutes] = time.split(':');
  if (lang === 'en') {
    const hour = Number(hours) % 12 || 12;
    return `${hour}${minutes === '00' ? '' : `:${minutes}`} ${Number(hours) < 12 ? 'am' : 'pm'}`;
  }
  return `${Number(hours)}\u00a0h${minutes === '00' ? '' : `\u00a0${minutes}`}`;
};
export const formatPrice = (amount) => (lang === 'en' ? `$${amount}` : `${amount}\u00a0$`);

export function studioNow() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export function sessionEnd({ date, startTime, durationHours }) {
  const end = new Date(`${date}T${startTime}:00.000Z`);
  end.setUTCHours(end.getUTCHours() + durationHours);
  return { date: end.toISOString().slice(0, 10), time: end.toISOString().slice(11, 16) };
}

export function describeSession(booking) {
  const end = sessionEnd(booking);
  const values = { start: formatTime(booking.startTime), end: formatTime(end.time), hours: booking.durationHours };
  return end.date === booking.date
    ? t('De {start} à {end} · {hours} h', values)
    : t('De {start} à {end} le lendemain · {hours} h', values);
}

export function googleCalendarUrl(booking) {
  const end = sessionEnd(booking);
  const compact = (date, time) => `${date.replaceAll('-', '')}T${time.replace(':', '')}00`;
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: 'TEMPLATE',
    text: t('Session studio, Ghost Sound Studio'),
    dates: `${compact(booking.date, booking.startTime)}/${compact(end.date, end.time)}`,
    ctz: 'America/Toronto',
    location: STUDIO_ADDRESS,
    details: booking.status === 'confirmed' ? t('Session confirmée.') : t('Demande en attente de confirmation.')
  })}`;
}

/** Demande une confirmation dans une fenêtre du site. Renvoie true si la personne accepte. */
export function confirmAction({ title, message, confirmLabel, danger = false }) {
  return new Promise((resolve) => {
    const dialog = el('dialog', { className: 'dialog dialog-small', 'aria-label': title });
    const cancel = el('button', { className: 'btn btn-outline', type: 'button', textContent: t('Retour') });
    const accept = el('button', { className: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'button', textContent: confirmLabel });
    dialog.append(
      el('div', { className: 'dialog-head' }, el('h2', { textContent: title })),
      el('div', { className: 'dialog-body' }, el('p', { className: 'muted', textContent: message }), el('div', { className: 'actions' }, accept, cancel))
    );
    let accepted = false;
    cancel.addEventListener('click', () => dialog.close());
    accept.addEventListener('click', () => { accepted = true; dialog.close(); });
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => { dialog.remove(); resolve(accepted); });
    document.body.append(dialog);
    dialog.showModal();
  });
}

export const icsUrl = (booking) => `/api/bookings/${encodeURIComponent(booking.id)}/ics${lang === 'en' ? '?lang=en' : ''}`;
