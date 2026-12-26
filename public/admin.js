(() => {
  const list = document.querySelector('#booking-list');
  const notice = document.querySelector('#notice');
  const statusLabels = {
    pending: 'En attente',
    confirmed: 'Confirmée',
    rejected: 'Refusée',
    cancelled: 'Annulée',
    completed: 'Terminée'
  };
  const typeLabels = { studio: 'Session studio', remote_mix: 'Mix à distance' };

  function showNotice(message, kind = 'error') {
    notice.textContent = message;
    notice.dataset.kind = kind;
    notice.hidden = false;
  }

  async function api(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
      ...options
    });
    const contentType = response.headers.get('content-type') ?? '';
    const result = contentType.includes('application/json') ? await response.json() : {};
    if (!response.ok) throw new Error(result?.error?.message ?? 'La requête a échoué.');
    return result;
  }

  function text(tag, className, value) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = value;
    return element;
  }

  function renderBookings(bookings) {
    list.replaceChildren();
    if (!bookings.length) {
      list.append(text('p', 'empty', 'Aucune réservation ne correspond à ces filtres.'));
      return;
    }

    for (const booking of bookings) {
      const card = document.createElement('article');
      card.className = 'booking-card';
      const main = document.createElement('div');
      main.className = 'booking-main';
      const top = document.createElement('div');
      top.className = 'booking-topline';
      top.append(
        text('h3', '', typeLabels[booking.type]),
        text('span', `badge ${booking.status}`, statusLabels[booking.status])
      );
      main.append(top);
      main.append(text('p', '', booking.client.artistName || booking.client.displayName || booking.client.email));
      main.append(text('p', '', booking.client.email));
      if (booking.client.phone) main.append(text('p', '', booking.client.phone));
      const sessionInfo = booking.type === 'studio'
        ? `${booking.date} à ${booking.startTime} · ${booking.durationHours} h`
        : 'À distance · Paiement Virment (Interac)';
      main.append(text('p', '', sessionInfo));
      if (booking.notes) main.append(text('p', '', `Notes : ${booking.notes}`));
      main.append(text('p', 'price', `${booking.totalPrice} $`));

      const actions = document.createElement('div');
      actions.className = 'booking-actions';
      if (booking.type === 'studio' && ['pending', 'confirmed'].includes(booking.status)) {
        const calendar = document.createElement('a');
        calendar.className = 'calendar-link';
        calendar.href = `/api/bookings/${encodeURIComponent(booking.id)}/ics`;
        calendar.textContent = 'Télécharger .ics';
        actions.append(calendar);
      }

      const transitions = booking.status === 'pending'
        ? [['confirmed', 'Approuver'], ['rejected', 'Refuser'], ['cancelled', 'Annuler']]
        : booking.status === 'confirmed'
          ? [['completed', 'Marquer terminée'], ['cancelled', 'Annuler']]
          : [];
      for (const [status, label] of transitions) {
        const button = text('button', `button${status === 'rejected' || status === 'cancelled' ? ' danger' : ''}`, label);
        button.type = 'button';
        button.addEventListener('click', async () => {
          if (!window.confirm(`${label} cette réservation ?`)) return;
          const actionButtons = [...actions.querySelectorAll('button')];
          actionButtons.forEach((actionButton) => { actionButton.disabled = true; });
          try {
            await api(`/api/admin/bookings/${encodeURIComponent(booking.id)}/status`, {
              method: 'PATCH',
              body: JSON.stringify({ status })
            });
            showNotice('Statut de réservation mis à jour.', 'success');
            await load();
          } catch (error) {
            showNotice(error.message);
          } finally {
            actionButtons.forEach((actionButton) => { actionButton.disabled = false; });
          }
        });
        actions.append(button);
      }
      card.append(main, actions);
      list.append(card);
    }
  }

  async function load() {
    const params = new URLSearchParams();
    const type = document.querySelector('#filter-type').value;
    const status = document.querySelector('#filter-status').value;
    if (type) params.set('type', type);
    if (status) params.set('status', status);
    list.replaceChildren(text('p', 'empty', 'Chargement des réservations…'));
    try {
      const [bookingResult, statsResult] = await Promise.all([
        api(`/api/admin/bookings${params.size ? `?${params}` : ''}`),
        api('/api/admin/stats')
      ]);
      renderBookings(bookingResult.bookings);
      document.querySelector('#stat-pending').textContent = statsResult.stats.pending;
      document.querySelector('#stat-confirmed').textContent = statsResult.stats.confirmed;
      document.querySelector('#stat-revenue').textContent = `${statsResult.stats.confirmedRevenue} $`;
    } catch (error) {
      list.replaceChildren(text('p', 'empty', error.message));
      showNotice(error.message);
    }
  }

  document.querySelector('#filter-type').addEventListener('change', load);
  document.querySelector('#filter-status').addEventListener('change', load);
  document.querySelector('#refresh').addEventListener('click', load);
  void load();
})();
