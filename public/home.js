(() => {
  const targets = [...document.querySelectorAll('.reveal, .card')];
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const hero = document.querySelector('.hero');
  if (!reducedMotion && hero) {
    let frame = 0;
    const clamp = (value) => Math.min(1, Math.max(0, value));
    const segment = (progress, start, end) => {
      const value = clamp((progress - start) / (end - start));
      return value * value * (3 - 2 * value);
    };
    const updateHero = () => {
      frame = 0;
      const progress = clamp(window.scrollY / Math.max(hero.offsetHeight, window.innerHeight));
      hero.style.setProperty('--hero-light', .55 + .65 * segment(progress, 0, .25));
      hero.style.setProperty('--hero-shift', `${75 - 60 * segment(progress, .15, .85)}%`);
      hero.style.setProperty('--hero-zoom', 1.12 - .12 * segment(progress, 0, .4) + .06 * segment(progress, .8, 1));
    };
    const scheduleHeroUpdate = () => {
      if (!frame) frame = requestAnimationFrame(updateHero);
    };

    updateHero();
    window.addEventListener('scroll', scheduleHeroUpdate, { passive: true });
    window.addEventListener('resize', scheduleHeroUpdate, { passive: true });
  }

  if (reducedMotion || !targets.length || !('IntersectionObserver' in window)) return;

  let observer;
  try {
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.08, rootMargin: '0px 0px -6% 0px' });

    for (const target of targets) {
      target.classList.add('reveal-pending');
      observer.observe(target);
    }
    document.body.classList.add('reveal-ready');
  } catch (error) {
    observer?.disconnect();
    targets.forEach((target) => target.classList.remove('reveal-pending', 'is-visible'));
    document.body.classList.remove('reveal-ready');
    console.warn('Animations de défilement indisponibles; contenu laissé visible.', error);
  }
})();

(() => {
  const dialog = document.querySelector('#booking-dialog');
  if (!dialog) return;

  const selectionForm = document.querySelector('#booking-select-form');
  const selectStep = document.querySelector('#booking-select-step');
  const studioForm = document.querySelector('#booking-studio-form');
  const errorMessage = document.querySelector('#booking-error');
  const hoursGroup = document.querySelector('#booking-hours');
  const hoursInput = document.querySelector('#booking-hours-input');
  const total = document.querySelector('#booking-total');
  const studioTotal = document.querySelector('#booking-studio-total');
  const radios = [...document.querySelectorAll('input[name="booking-service"]')];
  const continueButton = document.querySelector('#booking-continue');
  const historyMessage = document.querySelector('#booking-history-message');
  const historyList = document.querySelector('#booking-history-list');
  const successMessage = document.querySelector('#booking-success');
  const confirmationActions = document.querySelector('#booking-confirmation-actions');
  const studioDate = document.querySelector('#booking-studio-date');
  const instagramUrl = 'https://www.instagram.com/mixedbyvoid/?utm_source=ig_web_button_share_sheet';
  const accountMenu = document.querySelector('[data-account-menu]');
  const accountMenuMessage = document.querySelector('[data-account-menu-message]');
  const accountLogoutButton = document.querySelector('[data-account-logout]');
  const bookingPathTabs = document.querySelector('.booking-path-tabs');
  const newBookingPanel = document.querySelector('#booking-new');
  const returningBookingPanel = document.querySelector('#booking-returning');
  const bookingIntro = document.querySelector('.booking-intro');
  const returningBookingSteps = [...returningBookingPanel.querySelectorAll('.booking-steps li > span:last-child')];
  const returningBookingLink = returningBookingPanel.querySelector('[data-booking-trigger]');
  const returningSessionsLink = returningBookingPanel.querySelector('.section-actions .btn-outline');
  const defaultBookingIntro = bookingIntro.textContent;
  const defaultReturningStepText = returningBookingSteps.map((step) => step.textContent);
  const defaultReturningLink = {
    text: returningBookingLink.textContent,
    href: returningBookingLink.getAttribute('href')
  };
  const defaultSessionsLink = {
    text: returningSessionsLink.textContent,
    href: returningSessionsLink.getAttribute('href')
  };
  let bookingRefreshTimer;

  function getAuthenticatedUser(result) {
    const user = result?.authenticated === true ? result.user : null;
    return user
      && typeof user === 'object'
      && typeof user.id === 'string'
      && user.id.length > 0
      && typeof user.email === 'string'
      && user.email.length > 0
      ? user
      : null;
  }

  function updateNavigationUser(result) {
    const user = getAuthenticatedUser(result);
    const authenticated = Boolean(user);
    document.querySelectorAll('[data-admin-link]').forEach((link) => {
      link.hidden = user?.role !== 'admin';
    });
    document.querySelectorAll('[data-login-link]').forEach((link) => {
      link.hidden = authenticated;
    });
    accountMenu.hidden = !authenticated;
    bookingPathTabs.hidden = authenticated;
    newBookingPanel.hidden = authenticated;
    returningBookingPanel.hidden = !authenticated;
    if (authenticated) {
      bookingIntro.textContent = 'Ton compte est connecté. Tu peux réserver ta prochaine session.';
      returningBookingSteps.forEach((step, index) => {
        step.textContent = [
          'Ton compte est prêt pour une nouvelle réservation.',
          'Choisis une session studio ou un mix à distance.',
          'Suis ensuite ta demande dans Mes sessions.'
        ][index];
      });
      returningBookingPanel.setAttribute('role', 'region');
      returningBookingPanel.removeAttribute('aria-labelledby');
      returningBookingPanel.setAttribute('aria-label', 'Réserver avec ton compte connecté');
      returningBookingLink.textContent = 'Réserver une séance';
      returningBookingLink.href = '/?openBooking=1';
      returningBookingLink.classList.remove('btn-login');
      returningBookingLink.classList.add('btn-primary');
      returningSessionsLink.textContent = 'Mes sessions';
      returningSessionsLink.href = '/mes-sessions';
    } else {
      bookingIntro.textContent = defaultBookingIntro;
      returningBookingSteps.forEach((step, index) => {
        step.textContent = defaultReturningStepText[index];
      });
      returningBookingPanel.setAttribute('role', 'tabpanel');
      returningBookingPanel.setAttribute('aria-labelledby', 'booking-returning-tab');
      returningBookingPanel.removeAttribute('aria-label');
      returningBookingLink.textContent = defaultReturningLink.text;
      returningBookingLink.href = defaultReturningLink.href;
      returningBookingLink.classList.remove('btn-primary');
      returningBookingLink.classList.add('btn-login');
      returningSessionsLink.textContent = defaultSessionsLink.text;
      returningSessionsLink.href = defaultSessionsLink.href;
    }
    if (user) {
      const avatar = document.querySelector('[data-user-avatar]');
      const avatarUrl = user.avatarUrl;
      avatar.src = typeof avatarUrl === 'string'
        && (avatarUrl.startsWith('/avatars/') || avatarUrl.startsWith('/uploads/avatars/')
          || avatarUrl.startsWith('data:image/webp;base64,'))
        ? avatarUrl
        : '/avatars/orbit.svg';
      avatar.alt = `Avatar de ${user.artistName || user.displayName || user.email}`;
    }
  }

  function selectedService() {
    return radios.find((radio) => radio.checked)?.value ?? 'studio';
  }

  function localDateValue() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  function updateEstimate() {
    const studio = selectedService() === 'studio';
    hoursGroup.hidden = !studio;
    hoursInput.disabled = !studio;
    hoursInput.required = studio;
    continueButton.firstChild.textContent = studio ? 'Continuer' : 'Enregistrer et contacter Void sur Instagram ';
    const hours = hoursInput.valueAsNumber;
    total.textContent = studio
      ? Number.isInteger(hours) && hours >= 2 && hours <= 10
        ? `Estimation : ${hours * 60} $ pour ${hours} h (minimum 120 $).`
        : 'Session studio : 60 $/h, de 2 à 10 h (120 $ minimum).'
      : 'Mix à distance : 80 $ par Virment (Interac).';
    studioTotal.textContent = studio
      ? Number.isInteger(hours) && hours >= 2 && hours <= 10
        ? `Total calculé : ${hours * 60} $.`
        : 'Choisis une durée entre 2 et 10 heures.'
      : '';
  }

  function resetDialog() {
    selectionForm.reset();
    studioForm.reset();
    selectStep.hidden = false;
    studioForm.hidden = true;
    errorMessage.hidden = true;
    errorMessage.textContent = '';
    successMessage.hidden = true;
    successMessage.textContent = '';
    confirmationActions.hidden = true;
    document.querySelector('#booking-account').textContent = '';
    studioDate.min = localDateValue();
    updateEstimate();
  }

  function renderBookings(bookings) {
    historyList.replaceChildren();
    historyMessage.hidden = bookings.length > 0;
    historyMessage.textContent = bookings.length ? '' : 'Aucune réservation pour le moment.';
    const statusLabels = {
      pending: 'En attente',
      confirmed: 'Confirmée',
      rejected: 'Refusée',
      cancelled: 'Annulée',
      completed: 'Terminée'
    };

    for (const booking of bookings) {
      const item = document.createElement('li');
      item.className = 'booking-history-item';
      const title = document.createElement('strong');
      title.textContent = booking.type === 'studio' ? 'Session studio' : 'Mix à distance';
      const details = document.createElement('p');
      const date = booking.date
        ? new Date(`${booking.date}T00:00:00`).toLocaleDateString('fr-CA')
        : 'Date à convenir';
      const time = booking.startTime ? ` à ${booking.startTime}` : '';
      const duration = booking.durationHours ? ` · ${booking.durationHours} h` : '';
      details.textContent = booking.type === 'remote_mix'
        ? `80 $ · Stems à envoyer par courriel après contact Instagram`
        : `${date}${time}${duration} · ${booking.totalPrice} $`;
      const status = document.createElement('p');
      status.className = 'booking-status';
      status.textContent = statusLabels[booking.status] ?? booking.status;
      item.append(title, details, status);
      if (booking.type === 'studio' && ['pending', 'confirmed'].includes(booking.status)) {
        const calendar = document.createElement('a');
        calendar.className = 'booking-history-action';
        calendar.href = `/api/bookings/${encodeURIComponent(booking.id)}/ics`;
        calendar.textContent = 'Ajouter au calendrier (.ics)';
        item.append(calendar);
      }
      if (booking.status === 'pending') {
        const cancel = document.createElement('button');
        cancel.className = 'booking-history-action booking-cancel-action';
        cancel.type = 'button';
        cancel.textContent = 'Annuler';
        cancel.addEventListener('click', async () => {
          if (!window.confirm('Annuler cette demande de réservation ?')) return;
          cancel.disabled = true;
          try {
            const response = await fetch(`/api/bookings/${encodeURIComponent(booking.id)}/cancel`, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { Accept: 'application/json' }
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result?.error?.message ?? 'Impossible d’annuler la demande.');
            await loadBookings();
          } catch (error) {
            showFormError(error);
          } finally {
            cancel.disabled = false;
          }
        });
        item.append(cancel);
      }
      historyList.append(item);
    }
  }

  async function loadBookings() {
    historyMessage.textContent = 'Chargement…';
    historyMessage.hidden = false;
    historyList.replaceChildren();
    try {
      const response = await fetch('/api/bookings/me', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' }
      });
      const result = await response.json();
      if (response.status === 401) {
        window.location.assign('/auth?mode=login&next=booking');
        return;
      }
      if (!response.ok) throw new Error(result?.error?.message ?? 'Impossible de charger tes réservations.');
      renderBookings(result.bookings);
    } catch (error) {
      historyMessage.textContent = error.message || 'Impossible de charger tes réservations.';
    }
  }

  function showFormError(error) {
    errorMessage.textContent = error.message || 'La demande n’a pas pu être enregistrée.';
    errorMessage.hidden = false;
  }

  async function submitBooking(endpoint, submitButton, body, { redirectToInstagram = false } = {}) {
    errorMessage.hidden = true;
    submitButton.disabled = true;
    submitButton.setAttribute('aria-busy', 'true');
    try {
      const requestHeaders = body instanceof FormData ? {} : { 'Content-Type': 'application/json' };
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        body,
        headers: { Accept: 'application/json', ...requestHeaders }
      });
      const result = await response.json();
      if (response.status === 401) {
        window.location.assign('/auth?mode=login&next=booking');
        return;
      }
      if (!response.ok) throw new Error(result?.error?.message ?? 'La demande n’a pas pu être enregistrée.');

      const booking = result.booking;
      const label = booking.type === 'studio' ? 'Session studio' : 'Mix à distance';
      successMessage.textContent = `${label} enregistrée (demande ${booking.id.slice(0, 8)}). Total : ${booking.totalPrice} $. Statut : en attente de confirmation.`;
      successMessage.hidden = false;
      selectStep.hidden = true;
      studioForm.hidden = true;
      confirmationActions.hidden = false;
      await loadBookings();
      if (redirectToInstagram) window.location.assign(instagramUrl);
    } catch (error) {
      showFormError(error);
    } finally {
      submitButton.disabled = false;
      submitButton.removeAttribute('aria-busy');
    }
  }

  async function beginBooking(unauthenticatedMode = 'register', requestedService = selectedService()) {
    const service = radios.some((radio) => radio.value === requestedService) ? requestedService : 'studio';
    try {
      const response = await fetch('/api/auth/me', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) throw new Error('Session non vérifiable.');
      const result = await response.json();
      document.querySelectorAll('[data-admin-link]').forEach((link) => {
        link.hidden = getAuthenticatedUser(result)?.role !== 'admin';
      });

      const user = getAuthenticatedUser(result);
      if (!user) {
        window.location.assign(`/auth?mode=login&next=booking&service=${service}`);
        return;
      }
      if (!user.profileSetupCompleted) {
        window.location.assign(`/auth?mode=profile&next=booking&service=${service}`);
        return;
      }

      resetDialog();
      radios.find((radio) => radio.value === service).checked = true;
      updateEstimate();
      document.querySelector('#booking-account').textContent = `Connecté avec ${result.user.email}`;
      dialog.showModal();
      void loadBookings();
      clearInterval(bookingRefreshTimer);
      bookingRefreshTimer = setInterval(() => void loadBookings(), 15000);
    } catch {
      resetDialog();
      selectionForm.hidden = false;
      errorMessage.textContent = 'Impossible de vérifier ta session. Réessaie dans un instant.';
      errorMessage.hidden = false;
      dialog.showModal();
    }
  }

  selectionForm.addEventListener('change', updateEstimate);
  hoursInput.addEventListener('input', updateEstimate);
  selectionForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (selectedService() === 'studio' && !hoursInput.reportValidity()) return;
    errorMessage.hidden = true;
    if (selectedService() === 'studio') {
      selectStep.hidden = true;
      studioForm.hidden = false;
    } else {
      void submitBooking(
        '/api/bookings/remote-mix',
        continueButton,
        JSON.stringify({ notes: '' }),
        { redirectToInstagram: true }
      );
    }
  });

  studioForm.addEventListener('input', updateEstimate);
  studioForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!studioForm.reportValidity()) return;
    const bookingData = new FormData(studioForm);
    bookingData.set('durationHours', String(hoursInput.value));
    void submitBooking(
      '/api/bookings/studio',
      studioForm.querySelector('button[type="submit"]'),
      bookingData
    );
  });

  document.querySelector('#booking-close').addEventListener('click', () => dialog.close());
  document.querySelector('#booking-cancel').addEventListener('click', () => dialog.close());
  document.querySelectorAll('.booking-back-selection').forEach((button) => {
    button.addEventListener('click', () => {
      studioForm.hidden = true;
      selectStep.hidden = false;
      errorMessage.hidden = true;
    });
  });
  document.querySelector('#booking-new-request').addEventListener('click', () => {
    resetDialog();
    void loadBookings();
  });
  document.querySelector('#booking-done').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    clearInterval(bookingRefreshTimer);
    resetDialog();
  });

  accountLogoutButton.addEventListener('click', async () => {
    accountLogoutButton.disabled = true;
    accountMenuMessage.hidden = true;
    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: '{}'
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result?.error?.message ?? 'Impossible de te déconnecter.');
      window.location.assign('/');
    } catch (error) {
      accountMenuMessage.textContent = error.message || 'Impossible de te déconnecter.';
      accountMenuMessage.hidden = false;
    } finally {
      accountLogoutButton.disabled = false;
    }
  });
  document.addEventListener('click', (event) => {
    if (!accountMenu.contains(event.target)) accountMenu.open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') accountMenu.open = false;
  });

  document.querySelectorAll('a[href^="/auth?mode=login"][href*="next=booking"]:not([data-booking-trigger])')
    .forEach((trigger) => {
      trigger.dataset.bookingTrigger = '';
      trigger.dataset.unauthMode = 'login';
    });
  document.querySelectorAll('[data-booking-trigger]').forEach((trigger) => {
    trigger.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      void beginBooking(trigger.dataset.unauthMode);
    });
  });

  updateEstimate();
  const bookingParams = new URLSearchParams(window.location.search);
  if (bookingParams.get('openBooking') === '1') {
    const requestedService = radios.some((radio) => radio.value === bookingParams.get('service'))
      ? bookingParams.get('service')
      : 'studio';
    window.history.replaceState(null, '', window.location.pathname);
    void beginBooking('register', requestedService);
  }
  fetch('/api/auth/me', {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/json' }
  })
    .then(async (response) => {
      if (!response.ok) throw new Error('Impossible de vérifier le rôle du compte.');
      const result = await response.json();
      updateNavigationUser(result);
    })
    .catch((error) => {
      updateNavigationUser(null);
      console.warn(error.message);
    });
})();
