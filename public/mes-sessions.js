const upcomingList = document.querySelector('#upcoming-list');
const pastList = document.querySelector('#past-list');
const pageMessage = document.querySelector('#page-message');
const upcomingEmpty = document.querySelector('#upcoming-empty');
const pastEmpty = document.querySelector('#past-empty');
const emptyCta = document.querySelector('#empty-cta');
const operationMessage = document.querySelector('#operation-message');
const labels = {
  pending: 'En attente',
  confirmed: 'Confirmée',
  rejected: 'Refusée',
  cancelled: 'Annulée',
  completed: 'Terminée'
};
let bookings = [];

function createText(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  return element;
}

function createCard(booking, upcoming) {
  const card = document.createElement('article');
  card.className = 'booking-card';
  const heading = document.createElement('div');
  heading.className = 'booking-heading';
  heading.append(
    createText('h3', '', booking.type === 'studio' ? 'Session studio' : 'Mix à distance'),
    createText('span', `status-badge status-${booking.status}`, labels[booking.status] ?? booking.status)
  );
  const details = document.createElement('div');
  details.className = 'booking-details';
  if (booking.type === 'studio') {
    details.append(
      createText('span', '', `${booking.date} à ${booking.startTime}`),
      createText('span', '', `Durée : ${booking.durationHours} h`),
      createText('span', '', `Prix : ${booking.totalPrice} $`)
    );
  } else {
    details.append(createText('span', '', 'Date à convenir · Pas de durée'), createText('span', '', `Prix : ${booking.totalPrice} $`));
  }
  card.append(heading, details);

  const actions = document.createElement('div');
  actions.className = 'booking-actions';
  if (booking.type === 'studio') {
    const calendar = document.createElement('a');
    calendar.className = 'calendar-link';
    calendar.href = `/api/bookings/${encodeURIComponent(booking.id)}/ics`;
    calendar.textContent = 'Ajouter au calendrier (.ics)';
    actions.append(calendar);
  }
  if (upcoming && booking.status === 'pending') {
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'cancel-button';
    cancel.textContent = 'Annuler';
    cancel.addEventListener('click', () => void cancelBooking(booking, cancel));
    actions.append(cancel);
  }
  if (actions.childElementCount) card.append(actions);
  return card;
}

function render() {
  const upcoming = bookings.filter((booking) => ['pending', 'confirmed'].includes(booking.status));
  const past = bookings.filter((booking) => ['completed', 'cancelled', 'rejected'].includes(booking.status));
  upcomingList.replaceChildren(...upcoming.map((booking) => createCard(booking, true)));
  pastList.replaceChildren(...past.map((booking) => createCard(booking, false)));
  upcomingEmpty.hidden = upcoming.length > 0;
  pastEmpty.hidden = past.length > 0;
  emptyCta.hidden = bookings.length > 0;
  pageMessage.hidden = true;
}

async function cancelBooking(booking, button) {
  if (!window.confirm('Annuler cette demande de réservation ?')) return;
  button.disabled = true;
  operationMessage.hidden = true;
  try {
    const response = await fetch(`/api/bookings/${encodeURIComponent(booking.id)}/cancel`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    const result = await response.json();
    if (response.status === 401) {
      window.location.replace('/auth?mode=login');
      return;
    }
    if (!response.ok) throw new Error(result?.error?.message ?? 'Impossible d’annuler cette demande.');
    booking.status = result.booking.status;
    operationMessage.textContent = 'Demande annulée. Elle apparaît dans les sessions passées.';
    operationMessage.classList.remove('is-error');
    operationMessage.hidden = false;
    render();
  } catch (error) {
    operationMessage.textContent = error.message || 'Impossible d’annuler cette demande.';
    operationMessage.classList.add('is-error');
    operationMessage.hidden = false;
    button.disabled = false;
  }
}

async function loadSessions() {
  try {
    const sessionResponse = await fetch('/api/auth/me', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    const session = await sessionResponse.json();
    if (sessionResponse.status === 401) {
      window.location.replace('/auth?mode=login');
      return;
    }
    if (!sessionResponse.ok) throw new Error(session?.error?.message ?? 'Impossible de vérifier ta session.');
    const user = session?.authenticated === true
      && typeof session.user?.id === 'string'
      && session.user.id.length > 0
      && typeof session.user.email === 'string'
      && session.user.email.length > 0
      ? session.user
      : null;
    if (!user) {
      window.location.replace('/auth?mode=login');
      return;
    }

    const response = await fetch('/api/bookings/me', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    const result = await response.json();
    if (response.status === 401) {
      window.location.replace('/auth?mode=login');
      return;
    }
    if (!response.ok) throw new Error(result?.error?.message ?? 'Impossible de charger tes sessions.');
    bookings = result.bookings;
    render();
  } catch (error) {
    pageMessage.textContent = error.message || 'Impossible de charger tes sessions.';
    pageMessage.classList.add('is-error');
  }
}

loadSessions();
