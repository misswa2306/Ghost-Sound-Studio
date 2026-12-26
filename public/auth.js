import { prepareAvatarFile } from './avatar-image.js';

const $ = (selector) => document.querySelector(selector);
const params = new URLSearchParams(window.location.search);
const requestedMode = ['login', 'register', 'profile'].includes(params.get('mode'))
  ? params.get('mode')
  : 'login';
const requestedNext = params.get('next');
const continueToBooking = requestedNext === 'booking';
const requestedBookingService = ['studio', 'remote'].includes(params.get('service'))
  ? params.get('service')
  : '';
const returnTo = ['/profil', '/mes-sessions', '/changer-mot-de-passe'].includes(requestedNext) ? requestedNext : '';
const profileEditRequested = params.get('edit') === '1';
const bookingReturnUrl = () => `/?openBooking=1${requestedBookingService ? `&service=${requestedBookingService}` : ''}`;

const elements = {
  title: $('#panel-title'),
  subtitle: $('#panel-subtitle'),
  track: $('#step-track'),
  account: $('#account-step'),
  login: $('#login-form'),
  register: $('#register-form'),
  registerPassword: $('#register-password'),
  registerConfirmPassword: $('#register-confirm-password'),
  passwordMatchError: $('#password-match-error'),
  createLink: $('#create-account-link'),
  loginLink: $('#login-link'),
  profile: $('#profile-step'),
  notice: $('#auth-notice'),
  security: $('#security-note'),
  loginButton: $('#login-form button[type="submit"]'),
  registerButton: $('#register-form button[type="submit"]'),
  profileButton: $('#profile-form button[type="submit"]'),
  profileSubmit: $('#profile-submit'),
  profileEditCancel: $('#profile-edit-cancel')
};

const authReturn = continueToBooking
  ? `&next=booking${requestedBookingService ? `&service=${requestedBookingService}` : ''}`
  : returnTo
    ? `&next=${encodeURIComponent(returnTo)}`
    : '';
elements.createLink.href = `/auth?mode=register${authReturn}`;
elements.loginLink.href = `/auth?mode=login${authReturn}`;

let previewUrl = '';
let registrationSubmitAttempted = false;
let selectedAvatarFile = null;
let avatarPreparing = false;

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...options.headers
    }
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result?.error?.message ?? 'Une erreur est survenue.');
    error.code = result?.error?.code;
    error.retryAfter = result?.error?.details?.retryAfter;
    throw error;
  }
  return result;
}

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

function setNotice(message = '', isError = false) {
  elements.notice.textContent = message;
  elements.notice.hidden = !message;
  elements.notice.classList.toggle('is-error', isError);
}

function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) {
    button.dataset.originalText = button.firstChild.textContent;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.firstChild.textContent = label;
    return;
  }
  button.disabled = false;
  button.removeAttribute('aria-busy');
  if (button.dataset.originalText) button.firstChild.textContent = button.dataset.originalText;
}

function hideAllScreens() {
  elements.account.hidden = true;
  elements.profile.hidden = true;
  elements.security.hidden = true;
  elements.track.hidden = true;
}

function updateStepTrack(step) {
  const order = ['account', 'profile'];
  const activeIndex = order.indexOf(step);
  document.querySelectorAll('[data-step-indicator]').forEach((indicator) => {
    const index = order.indexOf(indicator.dataset.stepIndicator);
    indicator.classList.toggle('is-current', index === activeIndex);
    indicator.classList.toggle('is-complete', index < activeIndex);
  });
}

function setRegisterStep(step) {
  hideAllScreens();
  elements.track.hidden = false;
  elements.security.hidden = false;
  elements.title.textContent = 'Créer ton compte';
  elements.subtitle.textContent = 'Ton profil, en quelques étapes.';
  updateStepTrack(step);

  if (step === 'account') {
    elements.account.hidden = false;
    elements.login.hidden = true;
    elements.register.hidden = false;
    elements.createLink.hidden = true;
    elements.loginLink.hidden = false;
  } else {
    elements.profile.hidden = false;
    elements.loginLink.hidden = true;
  }
  setNotice();
}

function setLoginScreen() {
  hideAllScreens();
  elements.account.hidden = false;
  elements.login.hidden = false;
  elements.register.hidden = true;
  elements.createLink.hidden = false;
  elements.loginLink.hidden = true;
  elements.title.textContent = 'Connexion';
  elements.subtitle.textContent = 'Connecte-toi pour réserver tes sessions.';
  elements.security.hidden = true;
  setNotice();
}

function showProfileEdit(user) {
  hideAllScreens();
  populateProfileForm(user);
  elements.profile.hidden = false;
  elements.profileEditCancel.hidden = false;
  elements.profileSubmit.firstChild.textContent = 'Enregistrer les modifications ';
  elements.security.hidden = false;
  elements.title.textContent = 'Modifier mon profil';
  elements.subtitle.textContent = 'Mets à jour ton nom et ton avatar.';
  $('#profile-step h3').textContent = 'Modifier mon profil';
  $('#profile-step .step-copy p').textContent = 'Modifie ton nom, ton nom d’artiste ou ton avatar.';
  setNotice();
}

function clearRegistrationState() {
  sessionStorage.removeItem('gss-register-step');
}

document.querySelectorAll('.password-toggle').forEach((toggle) => {
  toggle.addEventListener('click', () => {
    const password = document.getElementById(toggle.getAttribute('aria-controls'));
    const visible = password.type === 'password';
    password.type = visible ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(visible));
    toggle.setAttribute('aria-label', `${visible ? 'Masquer' : 'Afficher'} le mot de passe`);
    toggle.querySelector('svg').innerHTML = visible
      ? '<path d="m3 3 18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a14.6 14.6 0 0 1-3.1 3.8"/><path d="M6.6 6.6C3.6 8.5 2 12 2 12s3.6 7 10 7c1 0 2-.2 2.9-.5"/>'
      : '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>';
  });
});

function validateRegistrationPasswords() {
  const password = elements.registerPassword.value;
  const confirmation = elements.registerConfirmPassword.value;
  const mismatch = confirmation !== password;
  const shouldShowError = mismatch && (confirmation.length > 0 || registrationSubmitAttempted);

  elements.passwordMatchError.textContent = confirmation
    ? 'Les mots de passe ne correspondent pas.'
    : 'Confirme ton mot de passe.';
  elements.passwordMatchError.hidden = !shouldShowError;
  elements.registerConfirmPassword.setAttribute('aria-invalid', String(shouldShowError));
  return !mismatch;
}

elements.registerPassword.addEventListener('input', validateRegistrationPasswords);
elements.registerConfirmPassword.addEventListener('input', validateRegistrationPasswords);

elements.login.addEventListener('submit', async (event) => {
  event.preventDefault();
  setNotice();
  setBusy(elements.loginButton, true, 'Connexion…');
  try {
    const form = new FormData(elements.login);
    await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: form.get('email'), password: form.get('password') })
    });
    window.location.assign(continueToBooking ? bookingReturnUrl() : returnTo || '/');
  } catch (error) {
    setNotice(error.message, true);
  } finally {
    setBusy(elements.loginButton, false);
  }
});

elements.register.addEventListener('submit', async (event) => {
  event.preventDefault();
  registrationSubmitAttempted = true;
  if (!validateRegistrationPasswords()) {
    elements.registerConfirmPassword.focus();
    return;
  }
  setNotice();
  setBusy(elements.registerButton, true, 'Création…');
  try {
    const form = new FormData(elements.register);
    await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: String(form.get('email')).trim().toLowerCase(),
        password: form.get('password'),
        confirmPassword: form.get('confirmPassword')
      })
    });
    sessionStorage.setItem('gss-register-step', 'profile');
    setRegisterStep('profile');
    $('#display-name').focus();
  } catch (error) {
    setNotice(error.message, true);
  } finally {
    setBusy(elements.registerButton, false);
  }
});

const avatarFile = $('#avatar-file');
const avatarPreview = $('#avatar-preview');
const avatarUploadLabel = $('#avatar-upload-label');
const avatarChoices = [...document.querySelectorAll('input[name="avatarChoice"]')];
let selectedAvatarChoice = avatarChoices.find((choice) => choice.checked) ?? avatarChoices[0];

function showAvatarChoice(choice) {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = '';
  selectedAvatarFile = null;
  avatarFile.value = '';
  selectedAvatarChoice = choice;
  choice.checked = true;
  avatarPreview.src = choice.parentElement.querySelector('img').src;
  avatarUploadLabel.classList.remove('is-custom');
}

function populateProfileForm(user) {
  $('#display-name').value = user.displayName ?? '';
  $('#artist-name').value = user.artistName ?? '';
  $('#phone').value = user.phone ?? '';
  document.querySelectorAll('input[name="preferences"]').forEach((input) => {
    input.checked = user.preferences?.includes(input.value) ?? false;
  });

  const matchingChoice = avatarChoices.find((choice) => user.avatarUrl?.endsWith(`/${choice.value}.svg`));
  if (matchingChoice) {
    showAvatarChoice(matchingChoice);
  } else {
    avatarChoices.forEach((choice) => { choice.checked = false; });
    selectedAvatarChoice = avatarChoices[0];
    selectedAvatarFile = null;
    avatarFile.value = '';
    avatarPreview.src = user.avatarUrl || '/avatars/orbit.svg';
    avatarUploadLabel.classList.add('is-custom');
  }
}

avatarChoices.forEach((choice) => {
  choice.addEventListener('change', () => {
    if (choice.checked) showAvatarChoice(choice);
  });
});

avatarFile.addEventListener('change', async () => {
  const file = avatarFile.files?.[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    showAvatarChoice(selectedAvatarChoice);
    setNotice('L’image dépasse 5 Mo. Choisis un fichier plus léger.', true);
    return;
  }
  avatarPreparing = true;
  avatarFile.disabled = true;
  elements.profileButton.disabled = true;
  setNotice();
  try {
    selectedAvatarFile = await prepareAvatarFile(file);
  } catch (error) {
    avatarFile.value = '';
    selectedAvatarFile = null;
    setNotice(error.message, true);
    return;
  } finally {
    avatarPreparing = false;
    avatarFile.disabled = false;
    elements.profileButton.disabled = false;
  }
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(selectedAvatarFile);
  avatarPreview.src = previewUrl;
  avatarChoices.forEach((choice) => {
    choice.checked = false;
  });
  avatarUploadLabel.classList.add('is-custom');
  setNotice();
});

elements.profile.addEventListener('submit', async (event) => {
  if (event.target.id !== 'profile-form') return;
  event.preventDefault();
  if (avatarPreparing) {
    setNotice('Patiente un instant avant de continuer.', true);
    return;
  }
  setNotice();
  setBusy(elements.profileButton, true, 'Enregistrement…');
  try {
    const data = new FormData(event.target);
    if (selectedAvatarFile) data.set('avatar', selectedAvatarFile);
    else data.delete('avatar');
    await api('/api/profile/setup', { method: 'POST', body: data });
    clearRegistrationState();
    if (continueToBooking) {
      window.location.assign(bookingReturnUrl());
    } else {
      window.location.assign(returnTo || '/');
    }
  } catch (error) {
    setNotice(error.message, true);
  } finally {
    setBusy(elements.profileButton, false);
  }
});

elements.profileEditCancel.addEventListener('click', () => {
  window.location.assign('/');
});

async function initialize() {
  if (requestedMode === 'login') {
    setLoginScreen();
    try {
      const result = await api('/api/auth/me');
      const user = getAuthenticatedUser(result);
      if (user && continueToBooking) {
        window.location.replace(user?.profileSetupCompleted
          ? bookingReturnUrl()
          : `/auth?mode=profile&next=booking${requestedBookingService ? `&service=${requestedBookingService}` : ''}`);
      } else if (user && returnTo) {
        window.location.replace(returnTo);
      } else if (user) {
        window.location.replace('/');
      }
    } catch (error) {
      setNotice(error.message, true);
    }
    return;
  }

  if (requestedMode === 'profile') {
    hideAllScreens();
    elements.subtitle.textContent = 'Vérification de ta session…';
    try {
      const result = await api('/api/auth/me');
      const user = getAuthenticatedUser(result);
      if (!user) {
        window.location.replace('/auth?mode=login');
        return;
      }
      if (params.get('tab') === 'sessions') {
        window.location.replace('/sessions');
        return;
      }
      if (!user.profileSetupCompleted) {
        hideAllScreens();
        elements.profile.hidden = false;
        elements.security.hidden = false;
        elements.title.textContent = 'Configure ton profil';
        elements.subtitle.textContent = 'Complète les informations de ton profil.';
      } else if (profileEditRequested) {
        showProfileEdit(user);
      } else if (continueToBooking) {
        window.location.replace(bookingReturnUrl());
      } else {
        window.location.replace('/');
      }
    } catch (error) {
      setLoginScreen();
      setNotice(error.message, true);
    }
    return;
  }

  if (sessionStorage.getItem('gss-register-step') === 'profile') {
    try {
      const result = await api('/api/auth/me');
      if (getAuthenticatedUser(result)) {
        setRegisterStep('profile');
        return;
      }
    } catch (error) {
      setNotice(error.message, true);
    }
    clearRegistrationState();
    setRegisterStep('account');
    return;
  }
  setRegisterStep('account');
}

initialize();
